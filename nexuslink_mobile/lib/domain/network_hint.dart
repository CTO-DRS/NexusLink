import 'dart:io';

/// تلميح الشبكة حين يفشل الاتصال بالكمبيوتر — بلا أذونات ولا حزم إضافية.
///
/// بلاغ المالك 2026-12-30: الهاتف كان على بيانات الجوال (5G) والكمبيوتر على
/// Wi-Fi المنزل، فرسالة «لم يستجب السيرفر» لم تقل له السبب الحقيقي.
/// نقرأ عناوين الهاتف المحلية: لا عنوان خاص على Wi-Fi ⇐ «اتصل بنفس Wi-Fi»؛
/// عنوان خاص في شبكة أخرى غير شبكة الكمبيوتر ⇐ «شبكة مختلفة».
enum NetHint { none, noWifi, otherSubnet }

/// عنوان على واجهة من واجهات الهاتف.
class IfaceIp {
  final String name;
  final String address;
  const IfaceIp(this.name, this.address);
}

/// واجهات بيانات الجوال/الأنفاق في أندرويد — ليست شبكة محلية يصلها الكمبيوتر.
final RegExp _cellularOrTunnel =
    RegExp(r'^(rmnet|ccmni|pdp|v4-|clat|ppp|tun|dummy|ifb|seth|usb)', caseSensitive: false);

List<int>? _ipv4(String s) {
  final p = s.split('.');
  if (p.length != 4) return null;
  final out = <int>[];
  for (final x in p) {
    final n = int.tryParse(x);
    if (n == null || n < 0 || n > 255) return null;
    out.add(n);
  }
  return out;
}

bool _isPrivate(List<int> ip) =>
    ip[0] == 10 || (ip[0] == 192 && ip[1] == 168) || (ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31);

/// نفس الشبكة تقريبيًا: 192.168.x.* بالثلاثة الأولى، وغيرها بالاثنين الأوليين
/// (شبكات 10/172 كثيرًا ما تكون أوسع من /24 — نتجنب الإنذار الكاذب).
bool _sameNet(List<int> a, List<int> b) {
  if (a[0] != b[0] || a[1] != b[1]) return false;
  if (a[0] == 192 && a[1] == 168) return a[2] == b[2];
  return true;
}

/// منطق خالص قابل للاختبار. [targetHost] عنوان الكمبيوتر (أو اسم مضيف).
NetHint diagnoseNetwork(List<IfaceIp> ifaces, String targetHost) {
  final local = <List<int>>[];
  for (final i in ifaces) {
    if (_cellularOrTunnel.hasMatch(i.name)) continue;
    final ip = _ipv4(i.address);
    if (ip != null && _isPrivate(ip)) local.add(ip);
  }
  if (local.isEmpty) return NetHint.noWifi;
  final target = _ipv4(targetHost);
  if (target == null || !_isPrivate(target)) return NetHint.none;
  return local.any((l) => _sameNet(l, target)) ? NetHint.none : NetHint.otherSubnet;
}

/// يقرأ واجهات الهاتف الحالية. أي خطأ ⇐ none (لا نخمّن).
Future<NetHint> currentNetHint(String targetHost) async {
  try {
    final list = await NetworkInterface.list(includeLoopback: false, type: InternetAddressType.IPv4);
    final ips = <IfaceIp>[
      for (final n in list)
        for (final a in n.addresses) IfaceIp(n.name, a.address),
    ];
    return diagnoseNetwork(ips, targetHost);
  } catch (_) {
    return NetHint.none;
  }
}

/// مفتاح الترجمة للتلميح، أو null.
String? netHintKey(NetHint h) => switch (h) {
      NetHint.noWifi => 'connect.netNoWifi',
      NetHint.otherSubnet => 'connect.netOtherSubnet',
      NetHint.none => null,
    };
