import 'dart:async';

import 'package:flutter/services.dart';
import 'package:sensors_plus/sensors_plus.dart';
import 'package:socket_io_client/socket_io_client.dart' as sio;

import '../core/protocol.dart';
import 'clipboard_guard.dart';
import 'live_channel.dart';

/// طور الجسر — مرآة لسلوك media_service.
enum RcBridgePhase { offline, connecting, online }

/// لقطة حالة طبقة التحكم — يستهلكها مزوّد Riverpod وشاشة جهاز التحكم.
class RcUiState {
  final RcBridgePhase phase;
  final String desktopName;
  final String desktopMac;
  final String desktopPower; // on | sleeping | off | ...

  final String? lastRejected; // سبب آخر رفض (rc:rejected)
  final String? lastEvent; // آخر حدث ارتُد لنا (ev)

  final String? lastPcClipboard; // آخر نص وصل من الكمبيوتر
  final int? lastPcClipboardAt;

  final bool clipboardWatch; // المراقبة نشطة (استقصاء أثناء فتح الشاشة)
  final bool clipboardAuto; // إرسال تلقائي عند النسخ
  final int clipPushes; // عدد دفعات الحافظة المرسلة

  final bool airmouseOn;
  final List<double> gyro; // [x,y,z] آخر قراءة
  final int airmouseMoves;

  final int handoffSent;
  final int latencyMs;
  final String? lastError;

  // FA-input (عقد §13) — جلسة التحكم الموثوقة بالكمبيوتر
  final bool sessionActive; // الجلسة مقبولة من السيرفر (جهاز موثوق)
  final String? sessionEndReason; // سبب آخر إنهاء (phone-stop/desktop-stop/timeout/disconnected/untrusted/busy)
  final int sessionHeartbeats; // عدد النبضات المرسلة

  // الجولة 4 (عقد §18) — القناة الحية NexusLive (UDP)
  final bool liveOpening; // طلب فتح أُرسل (بانتظار rc:live-ready)
  final bool liveReady; // التدفق نشط (pong حي)
  final int liveRttMs; // EMA لزمن الذهاب والعودة
  final int liveSent; // حزم أُرسلت فوق UDP

  // PERF (عقد §29) — أداء التحكم المقيس: نافذة إقرارات الأوامر المتقطعة
  final int ctrlP95Ms; // الشريط المئيني 95 لأزمنة التحكم (ذهاب-إياب عبر المسار كاملًا)
  final int ctrlP50Ms; // الوسيط
  final int ctrlSamples; // حجم النافذة الحالية (سقف 240)
  final int ctrlLastMs; // آخر قياس
  final int pingP95Ms; // p95 نبض القناة (صدى الخدمة بلا كمبيوتر)

  // الجولة 4 مرحلة ② (عقد §20) — لوحة الرسم: حالة الكمبيوتر (rc:tablet:state)
  final Map<String, dynamic>? tabletState;

  // الجولة 4 مرحلة ③ (عقد §21) — التحكم المتقدم: حالة الكمبيوتر (rc:gyro:state)
  final Map<String, dynamic>? gyroState;

  const RcUiState({
    this.phase = RcBridgePhase.offline,
    this.desktopName = '',
    this.desktopMac = '',
    this.desktopPower = 'on',
    this.lastRejected,
    this.lastEvent,
    this.lastPcClipboard,
    this.lastPcClipboardAt,
    this.clipboardWatch = false,
    this.clipboardAuto = true,
    this.clipPushes = 0,
    this.airmouseOn = false,
    this.gyro = const [0, 0, 0],
    this.airmouseMoves = 0,
    this.handoffSent = 0,
    this.latencyMs = 0,
    this.lastError,
    this.sessionActive = false,
    this.sessionEndReason,
    this.sessionHeartbeats = 0,
    this.liveOpening = false,
    this.tabletState,
    this.gyroState,
    this.liveReady = false,
    this.liveRttMs = 0,
    this.liveSent = 0,
    this.ctrlP95Ms = 0,
    this.ctrlP50Ms = 0,
    this.ctrlSamples = 0,
    this.ctrlLastMs = 0,
    this.pingP95Ms = 0,
  });

  RcUiState copyWith({
    RcBridgePhase? phase,
    String? desktopName,
    String? desktopMac,
    String? desktopPower,
    String? lastRejected,
    String? lastEvent,
    String? lastPcClipboard,
    int? lastPcClipboardAt,
    bool? clipboardWatch,
    bool? clipboardAuto,
    int? clipPushes,
    bool? airmouseOn,
    List<double>? gyro,
    int? airmouseMoves,
    int? handoffSent,
    int? latencyMs,
    String? lastError,
    bool clearError = false,
    bool? sessionActive,
    String? sessionEndReason,
    bool clearSessionEnd = false,
    int? sessionHeartbeats,
    bool? liveOpening,
    Map<String, dynamic>? tabletState,
    Map<String, dynamic>? gyroState,
    bool? liveReady,
    int? liveRttMs,
    int? liveSent,
    int? ctrlP95Ms,
    int? ctrlP50Ms,
    int? ctrlSamples,
    int? ctrlLastMs,
    int? pingP95Ms,
  }) =>
      RcUiState(
        phase: phase ?? this.phase,
        desktopName: desktopName ?? this.desktopName,
        desktopMac: desktopMac ?? this.desktopMac,
        desktopPower: desktopPower ?? this.desktopPower,
        lastRejected: lastRejected ?? this.lastRejected,
        lastEvent: lastEvent ?? this.lastEvent,
        lastPcClipboard: lastPcClipboard ?? this.lastPcClipboard,
        lastPcClipboardAt: lastPcClipboardAt ?? this.lastPcClipboardAt,
        clipboardWatch: clipboardWatch ?? this.clipboardWatch,
        clipboardAuto: clipboardAuto ?? this.clipboardAuto,
        clipPushes: clipPushes ?? this.clipPushes,
        airmouseOn: airmouseOn ?? this.airmouseOn,
        gyro: gyro ?? this.gyro,
        airmouseMoves: airmouseMoves ?? this.airmouseMoves,
        handoffSent: handoffSent ?? this.handoffSent,
        latencyMs: latencyMs ?? this.latencyMs,
        lastError: clearError ? null : (lastError ?? this.lastError),
        sessionActive: sessionActive ?? this.sessionActive,
        sessionEndReason: clearSessionEnd ? null : (sessionEndReason ?? this.sessionEndReason),
        sessionHeartbeats: sessionHeartbeats ?? this.sessionHeartbeats,
        liveOpening: liveOpening ?? this.liveOpening,
        tabletState: tabletState ?? this.tabletState,
        gyroState: gyroState ?? this.gyroState,
        liveReady: liveReady ?? this.liveReady,
        liveRttMs: liveRttMs ?? this.liveRttMs,
        liveSent: liveSent ?? this.liveSent,
      );
}

/// FA-9 — خدمة التحكم بالكمبيوتر عبر جسر 3004 (عقد §4.2 + §4.9).
///
/// الهاتف يسجل نفسه `rc:hello-controller` ويستخدم أحداث rc:* لإدارة مؤشر
/// الكمبيوتر: لوحة لمس/كيبورد/ماوس هوائي (جيروسكوب)/وسائط/طاقة+Wake-on-LAN/
/// حافظة موحدة/تسليم روابط. بوابة الطاقة على الجسر ترفض الإدخال عندما يكون
/// الكمبيوتر مطفأ، وتوقظه إن كان ساكنًا.
class ControllerService {
  final String deviceName;
  /// FA-input — هوية الجهاز الثابتة (androidId) لحاجز الثقة على الجسر (عقد §13):
  /// الجلسة لا تبدأ إلا لجهاز موثوق في سجل الأجهزة.
  final String deviceId;

  ControllerService({required this.deviceName, this.deviceId = ''}) {
    // الجولة 4 (عقد §18) — القناة الحية: طلب فتح التدفق عبر السوكِت التعاقدي
    live = LiveChannel(_requestLiveHello);
    // حالة القناة الحية → حالة الواجهة (على النبض/انتقالات الحالة — بلا إغراق)
    live.statsStream.listen((ls) {
      _patch((s) => s.copyWith(
            liveOpening: ls.phase == LivePhase.opening,
            liveReady: ls.phase == LivePhase.ready,
            liveRttMs: ls.rttMs.round(),
            liveSent: ls.sent,
          ));
    });
  }

  sio.Socket? _socket;
  StreamSubscription<GyroscopeEvent>? _gyroSub;
  Timer? _clipTimer;
  Timer? _pingTimer;
  Timer? _hbTimer; // نبض جلسة التحكم (FA-input)
  bool _sessionWanted = false; // الشاشة تريد جلسة نشطة (بدء تلقائي عند الاتصال)

  // PERF (عقد §29) — نافذة القياس: إقرارات الأوامر المتقطعة + نبض القناة
  static const int _perfWindow = 240; // سقف العينات (مطابق للويب)
  static const int _perfTargetMs = 80; // العتبة التعاقدية M1.3
  final List<int> _ctrlWindow = [];
  final List<int> _pingWindow = [];
  final Map<String, int> _pendingAck = {}; // mid → t0
  int _midSeq = 0;

  /// ختم قياس لأمر متقطع + تسجيله بانتظار الإقرار (سقف المعلّق 64 — الأقدم يُطرح)
  Map<String, dynamic> _stampMid(String ev) {
    final mid = 'm-${DateNow.now().toRadixString(36)}-${(++_midSeq).toRadixString(36)}';
    if (_pendingAck.length >= 64) {
      _pendingAck.remove(_pendingAck.keys.first);
    }
    _pendingAck[mid] = DateNow.now();
    return {'mid': mid, 'mt': DateNow.now(), 'ev': ev};
  }

  /// مئين بأقرب رتبة (nearest-rank) — مرآة للويب (عقد §29)
  static int? _pct(List<int> samples, int p) {
    if (samples.isEmpty) return null;
    final s = [...samples]..sort();
    final rank = ((p / 100) * s.length).ceil().clamp(1, s.length);
    return s[rank - 1];
  }

  void _recordCtrl(int dt) {
    if (dt < 0 || dt >= 60000) return;
    _ctrlWindow.add(dt);
    if (_ctrlWindow.length > _perfWindow) _ctrlWindow.removeAt(0);
    _patch((s) => s.copyWith(
          ctrlLastMs: dt,
          ctrlP50Ms: _pct(_ctrlWindow, 50) ?? 0,
          ctrlP95Ms: _pct(_ctrlWindow, 95) ?? 0,
          ctrlSamples: _ctrlWindow.length,
        ));
  }

  void _onAck(dynamic raw) {
    final m = _map(raw);
    final mid = '${m?['mid'] ?? ''}';
    if (mid.isEmpty) return;
    final t0 = _pendingAck.remove(mid);
    if (t0 == null) return;
    _recordCtrl(DateNow.now() - t0);
  }
  // الجولة 4 (عقد §18) — القناة الحية: مضيف الكمبيوتر (UDP مباشر) + العميل
  String? _host;
  late final LiveChannel live;

  /// هل الإدخال الحي جاهز فوق UDP؟ جلسة نشطة + تدفق مفتاحه صالح
  bool get _sessionReadyForLive => _cur.sessionActive && live.isActive;

  /// تحويل إجراء pointer النصي إلى قيمة التعاقد (نفس الترتيب)
  LiveAction _liveAction(String a) => switch (a) {
        'down' => LiveAction.down,
        'up' => LiveAction.up,
        'click' => LiveAction.click,
        'dblclick' => LiveAction.dblclick,
        'rclick' => LiveAction.rclick,
        _ => LiveAction.move,
      };

  /// طلب فتح/إعادة فتح التدفق الحي (callback القناة — فوق socket.io حصرًا)
  void _requestLiveHello() {
    final sk = _socket;
    if (sk == null || !sk.connected || !_cur.sessionActive) return;
    sk.emit(RcEvents.liveHello);
  }

  /// rc:live-ready — المفتاح والمنفذ: فتح القناة الحية نحو مضيف الكمبيوتر
  void _onLiveReady(dynamic raw) {
    final m = _map(raw);
    if (m == null) return;
    final host = _host;
    final port = (m['port'] as num?)?.toInt() ?? 0;
    final key = '${m['key'] ?? ''}';
    if (host == null || port <= 0 || key.length != 16) return;
    live.activate(host: host, port: port, keyHex: key);
    _patch((s) => s.copyWith(liveOpening: true));
  }

  /// rc:tablet:state — مصدر الحقيقة للوضع والفرشاة (من دور pc حصرًا — الجسر ينقّي)
  void _onTabletState(dynamic raw) {
    final m = _map(raw);
    if (m == null) return;
    _patch((s) => s.copyWith(tabletState: m));
  }

  /// rc:tablet:cmd — get/set إعدادات اللوحة (الجسر يبوّبها بالجلسة §20.ج)
  void tabletCmd(Map<String, dynamic> payload) {
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    sk.emit(RcEvents.tabletCmd, payload);
  }

  // -------------------------------------------------------------------
  // الجولة 4 مرحلة ③ (عقد §21) — التحكم المتقدم: جيمباد الحساسات/الماوس
  // الهوائي المعاير/عارض العروض — الحالة من الكمبيوتر، والبث 100Hz فوق
  // UDP (حزمة gyro §18/§21) نشط حصرًا (وضع مفعل + جلسة + قناة حية).
  // -------------------------------------------------------------------

  /// rc:gyro:state — مصدر الحقيقة للوضع والخريطة (من دور pc حصرًا)
  void _onGyroState(dynamic raw) {
    final m = _map(raw);
    if (m == null) return;
    _patch((s) => s.copyWith(gyroState: m));
  }

  /// rc:gyro:cmd — get/set إعدادات التحكم المتقدم (الجسر يبوّبها بالجلسة §21.ج)
  void gyroCmd(Map<String, dynamic> payload) {
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    sk.emit(RcEvents.gyroCmd, payload);
  }

  /// عينة حساسات خام فوق UDP — الوضع النشط حصرًا (المستهلك gyro.rs على
  /// الكمبيوتر). passFlags أزرار الجيمباد/الإمساك (تعاقد §21.ب).
  void sendGyroRaw(List<double> accel, List<double> gyro, {int flags = 0}) {
    if (!_sessionReadyForLive) return;
    live.sendGyro(accel, gyro, flags: flags);
  }

  /// تركيبة مفاتيح (مؤشر الليزر للعرض: Ctrl+L عبر rc:key القائم — عقد §21.ج)
  void keyCombo(String ch, List<String> modifiers) {
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    if (ch.length != 1) return;
    sk.emit(RcEvents.key, {'ch': ch, 'modifiers': modifiers, '__m': _stampMid('rc:key')});
  }

  final _state = StreamController<RcUiState>.broadcast();
  RcUiState _cur = const RcUiState();
  RcUiState get state => _cur;

  /// PERF (عقد §29) — هل العتبة التعاقدية مستوفاة حاليًا؟
  /// (p95 تحكم أقل من 80ms بعدد عينات كافٍ — التوقيع نفسه للويب)
  bool get ctrlTargetOk =>
      _cur.ctrlSamples >= 5 && _cur.ctrlP95Ms > 0 && _cur.ctrlP95Ms < _perfTargetMs;

  /// تدفق الحالة للواجهة.
  Stream<RcUiState> get stateStream => _state.stream;

  // الماوس الهوائي
  final List<double> _smooth = [0, 0]; // [dx مُنعّم, dy مُنعّم]
  static const double _airGain = 220.0; // معامل تحويل rad/s → بكسل/ث
  static const double _deadzone = 0.02; // عتبة ميتة rad/s
  static const double _alpha = 0.55; // تنعيم أُسي

  // الحافظة الموحدة
  String? _lastPhoneClip; // آخر قيمة حافظة هاتف شوهدت

  Future<String?> _readPhoneClipboard() =>
      ClipboardGuard.readTextIfNotSensitive();

  void _patch(RcUiState Function(RcUiState) fn) {
    _cur = fn(_cur);
    if (!_state.isClosed) _state.add(_cur);
  }

  static Map<String, dynamic>? _map(dynamic data) {
    if (data is List) {
      for (final item in data) {
        if (item is Map && item.isNotEmpty) return Map<String, dynamic>.from(item);
      }
      return null;
    }
    if (data is Map) return Map<String, dynamic>.from(data);
    return null;
  }

  // ------------------------------------------------------------------
  // الاتصال بقناة 3004
  // ------------------------------------------------------------------

  bool connect({
    required String host,
    required int port,
    required String mode, // gateway | direct
    String? pairToken, // G1 — رمز البوابة الإلزامي (gateway حصرًا)
  }) {
    disconnect();
    try {
      const bridgePort = NexusPorts.remote;
      _host = host;
      final url = mode == 'gateway' ? 'http://$host:$port' : 'http://$host:$bridgePort';
      final builder = sio.OptionBuilder()
          .enableReconnection()
          .setReconnectionDelay(2000)
          .setReconnectionDelayMax(15000)
          .setTimeout(Timeouts.socketConnect.inMilliseconds);
      if (mode == 'gateway') builder.setQuery({'XTransformPort': '$bridgePort', if (pairToken != null && pairToken.isNotEmpty) 'pair': pairToken});
      final socket = sio.io(url, builder.build());

      void bind(String event, void Function(dynamic) fn) => socket.on(event, fn);

      socket.onConnect((_) {
        socket.emit(RcEvents.helloController, {'name': deviceName, 'deviceId': deviceId});
        _patch((s) => s.copyWith(phase: RcBridgePhase.online, clearError: true));
        // FA-input — إعادة بدء الجلسة تلقائيًا بعد كل اتصال إن كانت الشاشة تطلبها
        if (_sessionWanted) {
          Future<void>.delayed(const Duration(milliseconds: 300), _requestSessionStart);
        }
      });
      socket.onDisconnect((_) {
        _patch((s) => s.copyWith(phase: RcBridgePhase.connecting, sessionActive: false));
        _startAirmouse(false);
        _hbTimer?.cancel();
        _hbTimer = null;
        live.deactivate(reason: 'انقطاع السوكِت');
      });

      bind(RcEvents.hello, _onHello);
      bind(RcEvents.desktopClipboard, _onDesktopClipboard);
      bind(RcEvents.rejected, _onRejected);
      bind(RcEvents.pong, _onPong);
      // PERF (عقد §29) — إقرارات قياس استجابة التحكم
      bind(RcEvents.ack, _onAck);
      bind(RcEvents.session, _onSession);
      // الجولة 4 (عقد §18) — دورة حياة القناة الحية
      bind(RcEvents.liveReady, _onLiveReady);
      // الجولة 4 مرحلة ② (عقد §20) — حالة لوحة الرسم من الكمبيوتر
      bind(RcEvents.tabletState, _onTabletState);
      // الجولة 4 مرحلة ③ (عقد §21) — حالة التحكم المتقدم من الكمبيوتر
      bind(RcEvents.gyroState, _onGyroState);

      socket.connect();
      _socket = socket;
      _pingTimer = Timer.periodic(const Duration(seconds: 6), (_) => ping());
      return true;
    } catch (_) {
      return false;
    }
  }

  void disconnect() {
    _pingTimer?.cancel();
    _pingTimer = null;
    _clipTimer?.cancel();
    _clipTimer = null;
    _hbTimer?.cancel();
    _hbTimer = null;
    _startAirmouse(false);
    live.deactivate(reason: 'إغلاق الاتصال');
    try {
      _socket?.clearListeners();
      _socket?.disconnect();
    } catch (_) {}
    _socket = null;
    _patch((s) => RcUiState(clipboardAuto: s.clipboardAuto));
  }

  // ------------------------------------------------------------------
  // الاستقبال
  // ------------------------------------------------------------------

  void _onHello(dynamic raw) {
    final m = _map(raw);
    if (m == null) return;
    final d = (m['desktop'] is Map) ? (m['desktop'] as Map).cast<Object?, Object?>() : null;
    if (d == null) return;
    _patch((s) => s.copyWith(
          desktopName: '${d['name'] ?? ''}',
          desktopMac: '${d['mac'] ?? ''}',
          desktopPower: '${d['power'] ?? 'on'}',
        ));
  }

  void _onDesktopClipboard(dynamic raw) {
    final m = _map(raw);
    if (m == null) return;
    final text = '${m['text'] ?? ''}';
    if (text.isEmpty) return;
    // منع الصدى: النص نفسه أرسلناه من الهاتف للتو
    if (text == _lastPhoneClip) return;
    _patch((s) => s.copyWith(lastPcClipboard: text, lastPcClipboardAt: DateNow.now()));
  }

  void _onRejected(dynamic raw) {
    final m = _map(raw);
    if (m == null) return;
    _patch((s) => s.copyWith(
          lastRejected: '${m['reason'] ?? '?'}',
          lastEvent: '${m['ev'] ?? '?'}',
        ));
  }

  void _onPong(dynamic raw) {
    final m = _map(raw);
    final t = (m?['t'] as num?)?.toInt();
    if (t == null) return;
    final dt = DateNow.now() - t;
    if (dt >= 0 && dt < 60000) {
      // PERF (عقد §29) — نبض القناة يغذي سلسلته الثانوية أيضًا
      _pingWindow.add(dt);
      if (_pingWindow.length > _perfWindow) _pingWindow.removeAt(0);
      _patch((s) => s.copyWith(
            latencyMs: dt,
            pingP95Ms: _pct(_pingWindow, 95) ?? 0,
          ));
    }
  }

  // ------------------------------------------------------------------
  // جلسة التحكم الموثوقة (FA-input — عقد §13)
  // ------------------------------------------------------------------

  /// استقبال حالة الجلسة من الجسر: قبول (جهاز موثوق) أو إنهاء من أي طرف
  void _onSession(dynamic raw) {
    final m = _map(raw);
    if (m == null) return;
    final active = m['active'] == true;
    if (active) {
      _hbTimer?.cancel();
      _hbTimer = Timer.periodic(const Duration(seconds: 2), (_) => _heartbeat());
      // الجولة 4 (عقد §18) — الجلسة نشطة: افتح التدفق الحي تلقائيًا (الإدخال
      // الحي ينتقل فوق UDP فور جاهزية rc:live-ready)
      Future<void>.delayed(const Duration(milliseconds: 150), _requestLiveHello);
      _patch((s) => s.copyWith(
            sessionActive: true,
            clearSessionEnd: true,
            lastError: null,
            clearError: true,
          ));
    } else {
      _hbTimer?.cancel();
      _hbTimer = null;
      _sessionWanted = false;
      // الجولة 4 (عقد §18) — القناة الحية ترث عمر الجلسة
      live.deactivate(reason: 'انتهت الجلسة');
      final reason = '${m['reason'] ?? 'phone-stop'}';
      _patch((s) => s.copyWith(sessionActive: false, sessionEndReason: reason));
    }
  }

  void _requestSessionStart() {
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    sk.emit(RcEvents.session, {
      'action': 'start',
      'deviceId': deviceId,
      'name': deviceName,
    });
  }

  void _heartbeat() {
    final sk = _socket;
    if (sk == null || !sk.connected || !_cur.sessionActive) return;
    sk.emit(RcEvents.session, {'action': 'hb'});
    _patch((s) => s.copyWith(sessionHeartbeats: s.sessionHeartbeats + 1));
  }

  /// بدء جلسة التحكم (تستدعيها الشاشة عند فتحها) — إن كان الاتصال جاهزًا
  /// يبدأ فورًا وإلا سيبدأ تلقائيًا فور نجاح الاتصال (onConnect).
  void startControlSession() {
    _sessionWanted = true;
    _requestSessionStart();
  }

  /// إنهاء الجلسة — القطع الفوري من الهاتف (بند 7)
  void stopControlSession() {
    _sessionWanted = false;
    _hbTimer?.cancel();
    _hbTimer = null;
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    sk.emit(RcEvents.session, {'action': 'stop'});
    _patch((s) => s.copyWith(sessionActive: false, sessionEndReason: 'phone-stop'));
  }

  bool get _ready {
    final sk = _socket;
    return sk != null && sk.connected && _cur.desktopPower != 'off' && _cur.desktopPower != 'shutting-down';
  }

  // ------------------------------------------------------------------
  // الإرسال — إدخال المؤشر والكيبورد
  // ------------------------------------------------------------------

  /// حركة نسبية للمؤشر (نسبية إلى ارتفاع لوحة اللمس على الشاشة).
  /// الجولة 4 (عقد §18) — عند نشاط القناة الحية تمر فوق UDP (حزمة mouse
  /// نسبية flags bit0 — دلالة السحب الذاتية التصحيح عبر bit0 الأزرار) —
  /// هدف الكمون: ماوس هوائي <30ms (لا TCP للإدخال الحي).
  void move(double dx, double dy, {String source = 'touchpad', bool drag = false}) {
    if (_sessionReadyForLive && (source == 'touchpad' || source == 'airmouse')) {
      live.sendMouseRel(dx, dy, leftDown: drag);
      return;
    }
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    if (dx == 0 && dy == 0) return;
    final data = <String, dynamic>{
      'dx': _clamp(dx), 'dy': _clamp(dy), 'source': source,
    };
    if (drag) data['drag'] = true;
    sk.emit(RcEvents.move, data);
  }

  void click({String button = 'left', String type = 'tap'}) {
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    sk.emit(RcEvents.click, {'button': button, 'type': type, '__m': _stampMid('rc:click')});
  }

  void scroll(double dy) {
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    if (dy == 0) return;
    sk.emit(RcEvents.scroll, {'dy': _clamp(dy)});
  }

  void pinch(double scale) {
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    sk.emit(RcEvents.pinch, {'scale': _clamp(scale, hi: 8)});
  }

  /// FA-media (عقد §15) — لمس على الشاشة المعروضة: مؤشر مطلق بإحداثيات
  /// مُطبّعة (0..1) + إجراء (move|down|up|click|dblclick|rclick).
  /// الجسر ينقّيها ويحقن __src، والكمبيوتر يحوّلها إلى بكسل مطلق خلال جلسة.
  /// الجولة 4 (عقد §18) — عند نشاط القناة الحية يمرر فوق UDP حصرًا (نفس
  /// الإجراءات — حزمة touch ≡ rc:pointer تعاقديًا) وإلا socket.io كما كان.
  void sendPointer(double nx, double ny, {String action = 'move'}) {
    if (_sessionReadyForLive) {
      live.sendTouch(nx, ny, action: _liveAction(action));
      return;
    }
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    sk.emit(RcEvents.pointer, {
      'nx': nx.clamp(0.0, 1.0),
      'ny': ny.clamp(0.0, 1.0),
      'action': action,
    });
  }

  /// الجولة 4 (عقد §18) — قلم حي فوق UDP (لوحة الرسم): ضغط وميل كاملان
  /// الجولة 4 مرحلة ② (عقد §20) — + أداة (قلم/ممحاة/إصبع — flags bits1-2)
  void sendPen(double nx, double ny, double pressure,
      {int tiltX = 0, int tiltY = 0, required PenPhase phase, int buttons = 0, int tool = LiveChannel.penToolPen}) {
    if (_sessionReadyForLive) {
      live.sendPen(nx, ny, pressure, tiltX: tiltX, tiltY: tiltY, phase: phase, buttons: buttons, tool: tool);
    }
  }

  void key(String ch) {
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    if (ch.isEmpty) return;
    sk.emit(RcEvents.key, {'ch': ch, '__m': _stampMid('rc:key')});
  }

  void keySpecial(String special) {
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    const allowed = {'backspace', 'enter', 'space', 'up', 'down', 'left', 'right', 'esc', 'tab'};
    if (!allowed.contains(special)) return;
    sk.emit(RcEvents.key, {'special': special, '__m': _stampMid('rc:key')});
  }

  /// FA-input (عقد §13) — العرض التقديمي: تقليب شرائح PowerPoint/Keynote/Google
  /// Slides. next/prev = PageDown/PageUp · start = بدء العرض (F5) ·
  /// stop = إنهاء العرض (Esc) · black = شاشة سوداء (b).
  void presenter(String action) {
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    const allowed = {'next', 'prev', 'start', 'stop', 'black'};
    if (!allowed.contains(action)) return;
    sk.emit(RcEvents.presenter, {'action': action, '__m': _stampMid('rc:presenter')});
  }

  void media(String action, {double? value}) {
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    final data = <String, dynamic>{'action': action, '__m': _stampMid('rc:media')};
    if (value != null) data['value'] = _clamp(value, hi: 100);
    sk.emit(RcEvents.media, data);
  }

  void power(String action) {
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    // FA-power (عقد §12): logout أمر نظام معتمد (تأكيد أمان 10ث في الطبقة الأصلية)
    const allowed = {'shutdown', 'restart', 'sleep', 'hibernate', 'lock', 'unlock', 'logout'};
    if (!allowed.contains(action)) return;
    sk.emit(RcEvents.power, {'action': action, '__m': _stampMid('rc:power')});
  }

  void wakeLan(String mac) {
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    final norm = mac.trim().replaceAll('-', ':').toUpperCase();
    sk.emit(RcEvents.wol, {'mac': norm});
  }

  /// دفع نص حافظة الهاتف إلى الكمبيوتر (اختبار النجاح: Ctrl+V هناك).
  Future<void> pushClipboard([String? explicit]) async {
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    var text = explicit;
    if (text == null || text.isEmpty) {
      // قراءة محروسة: الموسوم حساساً لا يُدفع حتى يدوياً.
      text = await _readPhoneClipboard();
    }
    if (text == null || text.isEmpty) return;
    _lastPhoneClip = text;
    sk.emit(RcEvents.clipboard, {'direction': 'toPc', 'text': text, '__m': _stampMid('rc:clipboard')});
    _patch((s) => s.copyWith(clipPushes: s.clipPushes + 1));
  }

  /// طلب حافظة الكمبيوتر (يرد الكمبيوتر بـ desktop:clipboard).
  void pullPcClipboard() {
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    sk.emit(RcEvents.clipboard, {'direction': 'pull', '__m': _stampMid('rc:clipboard')});
  }

  /// FA-clipboard-sync — نص خارجي وضعه غيرنا في حافظة الهاتف (من الكمبيوتر عبر
  /// الخدمة الأصلية، أو من النسخ التلقائي للنصوص الواردة): تحديث الحرس كي
  /// لا تعيده مراقبة الشاشة المفتوحة إلى الكمبيوتر (حرس الحلقة، عقد §11.ج).
  void markExternal(String text) {
    if (text.isEmpty) return;
    _lastPhoneClip = text;
  }

  /// تسليم رابط «أكمل من حيث توقفت» إلى الكمبيوتر.
  void handoff(String url, {String? title}) {
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    final u = url.trim();
    if (u.isEmpty) return;
    if (!(u.startsWith('http://') || u.startsWith('https://'))) {
      _patch((s) => s.copyWith(lastError: 'التسليم يقبل روابط http/https فقط'));
      return;
    }
    if (u.length > 2048) {
      _patch((s) => s.copyWith(lastError: 'الرابط أطول من الحد (2048)'));
      return;
    }
    sk.emit(RcEvents.handoff, {'url': u, 'title': title?.trim(), '__m': _stampMid('rc:handoff')});
    _patch((s) => s.copyWith(handoffSent: s.handoffSent + 1, clearError: true));
  }

  void ping() {
    final sk = _socket;
    if (sk == null || !sk.connected) return;
    sk.emit(RcEvents.ping, {'t': DateNow.now()});
  }

  static double _clamp(double v, {double hi = 200}) =>
      v.isFinite ? (v < -hi ? -hi : (v > hi ? hi : v)) : 0;

  // ------------------------------------------------------------------
  // الماوس الهوائي (البند 3) — جيروسكوب → حركة مؤشر
  // ------------------------------------------------------------------

  /// إيماءة التفعيل: الزر أو 3 نقرات سريعة (تديرها الشاشة) — هنا التشغيل الفعلي.
  void _startAirmouse(bool on) {
    if (on == _cur.airmouseOn) return;
    if (on) {
      _smooth[0] = 0;
      _smooth[1] = 0;
      _gyroSub = gyroscopeEventStream(samplingPeriod: const Duration(milliseconds: 50)).listen(
        (e) {
          // التدوير حول Y = أفقي، حول X = عمودي (بيان الهاتف رأسيًا)
          final rx = e.y.clamp(-8.0, 8.0);
          final ry = -e.x.clamp(-8.0, 8.0);
          _smooth[0] = _smooth[0] * (1 - _alpha) + rx * _alpha;
          _smooth[1] = _smooth[1] * (1 - _alpha) + ry * _alpha;
          final dx = _smooth[0] * _airGain * 0.05; // 50ms عينة
          final dy = _smooth[1] * _airGain * 0.05;
          if (_smooth[0].abs() > _deadzone || _smooth[1].abs() > _deadzone) {
            move(dx, dy, source: 'airmouse');
            _patch((s) => s.copyWith(
                  gyro: [e.x, e.y, e.z],
                  airmouseMoves: s.airmouseMoves + 1,
                ));
          }
        },
        onError: (_) => _startAirmouse(false),
      );
      _patch((s) => s.copyWith(airmouseOn: true));
    } else {
      _gyroSub?.cancel();
      _gyroSub = null;
      _patch((s) => s.copyWith(airmouseOn: false));
    }
  }

  void setAirmouse(bool on) => _startAirmouse(on);

  // ------------------------------------------------------------------
  // الحافظة الموحدة (البند 5) — مراقبة حافظة الهاتف أثناء فتح الشاشة
  // ------------------------------------------------------------------

  /// تشغيل/إيقاف المراقبة — استقصاء كل 1.5 ثانية (بلا خدمات خلفية: قيد Android 10+).
  void setClipboardWatch(bool on) {
    if (on == _cur.clipboardWatch) return;
    _clipTimer?.cancel();
    _clipTimer = null;
    if (on) {
      _clipTimer = Timer.periodic(const Duration(milliseconds: 1500), (_) => _checkClipboard());
      _checkClipboard();
    }
    _patch((s) => s.copyWith(clipboardWatch: on));
  }

  void setClipboardAuto(bool on) {
    _patch((s) => s.copyWith(clipboardAuto: on));
  }

  Future<void> _checkClipboard() async {
    if (!_ready) return;
    try {
      final text = await _readPhoneClipboard();
      if (text == null || text.isEmpty) return;
      if (text == _lastPhoneClip) return;
      _lastPhoneClip = text;
      if (_cur.clipboardAuto) {
        final sk = _socket;
        if (sk == null || !sk.connected) return;
        sk.emit(RcEvents.clipboard, {'direction': 'toPc', 'text': text});
        _patch((s) => s.copyWith(clipPushes: s.clipPushes + 1));
      }
    } catch (_) {}
  }

  /// نسخ نص الكمبيوتر الوارد إلى حافظة الهاتف.
  Future<void> copyPcToPhone() async {
    final t = _cur.lastPcClipboard;
    if (t == null || t.isEmpty) return;
    try {
      await Clipboard.setData(ClipboardData(text: t));
      _lastPhoneClip = t; // منع الإرسال المترجع
    } catch (_) {}
  }

  void dispose() {
    disconnect();
    _state.close();
  }
}

/// غلاف صغير لجمع الزمن بالملي ثانية (يسهل الاستبدال في الاختبارات).
class DateNow {
  static int now() => DateTime.now().millisecondsSinceEpoch;
}
