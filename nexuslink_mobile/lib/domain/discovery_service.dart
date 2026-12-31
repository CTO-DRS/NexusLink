import 'package:bonsoir/bonsoir.dart';
import 'package:flutter/foundation.dart';

import 'models.dart';

/// اكتشاف سيرفرات NexusLink تلقائيًا عبر mDNS (خدمة _nexuslink._tcp).
/// السيرفر يعلن عن نفسه من comms-service (bonjour-service) بنفس النوع.
class DiscoveryService {
  static const String serviceType = '_nexuslink._tcp';

  static const int maxFound = 32;
  static const int maxRestarts = 5;
  BonsoirDiscovery? _discovery;
  int _restarts = 0;
  bool _wanted = false;
  final List<DiscoveredServer> _found = [];
  final List<void Function(DiscoveredServer)> _onFound = [];

  List<DiscoveredServer> get found => List.unmodifiable(_found);
  bool get isActive => _discovery != null;

  /// تسجيل مستمع قبل أو بعد بدء البحث (يستدعى فورًا إن وُجدت نتائج).
  void addListener(void Function(DiscoveredServer) cb) {
    _onFound.add(cb);
    for (final s in _found) {
      cb(s);
    }
  }

  /// إضافة خادم من مصدر آخر (منارة UDP — P1) بنفس منطق إزالة التكرار.
  void ingest(DiscoveredServer server) {
    // §50: حدود اكتشاف — منفذ صالح وسقف نتائج، فإعلان غريب لا يغرق القائمة.
    if (server.port < 1 || server.port > 65535 || server.host.isEmpty) return;
    if (_found.length >= maxFound) return;
    final exists = _found.any((s) => s.host == server.host && s.port == server.port);
    if (exists) return;
    _found.add(server);
    for (final cb in List.of(_onFound)) {
      cb(server);
    }
  }

  Future<void> start() async {
    _wanted = true;
    if (_discovery != null) return;
    try {
      final discovery = BonsoirDiscovery(type: serviceType);
      // bonsoir 5: ready = Future<void> — يكتمل عند الجاهزية أو يرمي خطأ
      await discovery.ready;
      _discovery = discovery;
      await discovery.start();
      discovery.eventStream?.listen(_onEvent, onError: (Object e) {
        debugPrint('[mdns] stream error: $e');
        _discovery = null;
        _restartWithBackoff();
      });
      debugPrint('[mdns] searching $serviceType …');
    } catch (e) {
      debugPrint('[mdns] فشل بدء الاكتشاف: $e');
      _discovery = null;
    }
  }

  void _onEvent(BonsoirDiscoveryEvent event) {
    switch (event.type) {
      case BonsoirDiscoveryEventType.discoveryServiceResolved:
        final svc = event.service;
        if (svc == null) return;
        // bonsoir 5: العنوان يأتي فقط على ResolvedBonsoirService
        final host = (svc is ResolvedBonsoirService ? svc.host : null) ?? '';
        if (host.isEmpty) return;
        final attrs = <String, String>{
          for (final e in svc.attributes.entries) e.key: e.value,
        };
        // §50: إعلان بلا بروتوكول Nexus المعلن يُرفض؛ الاسم يُنظَّف ويُسقَّف.
        final proto = attrs['proto'] ?? '';
        if (!proto.startsWith('Nexus/')) return;
        final cleanName = svc.name
            .replaceAll(RegExp(r'[\u0000-\u001f]'), '')
            .trim();
        if (cleanName.isEmpty) return;
        // تجاهل خدماتنا السابقة بنفس الاسم+العنوان
        final server = DiscoveredServer(
          name: cleanName.length > 64 ? cleanName.substring(0, 64) : cleanName,
          host: host,
          port: svc.port,
          txt: attrs,
        );
        ingest(server);
      case BonsoirDiscoveryEventType.discoveryServiceLost:
        final svc = event.service;
        if (svc == null) return;
        _found.removeWhere((s) => s.name == svc.name && s.port == svc.port);
      default:
        break;
    }
  }

  /// إعادة بدء بتراجع أُسي 1s→16s وبسقف محاولات، لا حلقة مسح حارة.
  void _restartWithBackoff() {
    if (!_wanted || _restarts >= maxRestarts) return;
    final delay = Duration(seconds: 1 << _restarts);
    _restarts++;
    Future<void>.delayed(delay, () {
      if (_wanted && _discovery == null) start();
    });
  }

  Future<void> stop() async {
    _wanted = false;
    _restarts = 0;
    try {
      await _discovery?.stop();
    } catch (_) {/* تجاهل */}
    _discovery = null;
  }
}
