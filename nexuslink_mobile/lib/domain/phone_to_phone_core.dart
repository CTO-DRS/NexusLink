/// §51 — نواة هاتف-لهاتف النقية: اقتران برمز/QR، موافقة الطرفين،
/// انتهاء جلسة وحدود حجم ومعدل. مرآة حرفية في PhoneToPhone.kt.
/// لا شبكة ولا حالة نظام هنا — قرارات فقط، لتُختبر وحدوياً.
library;

/// حدود الجلسة الواحدة. أرقام صريحة، لا ادعاء سرعة.
abstract final class P2pLimits {
  static const int port = 3014;
  static const int codeDigits = 6;
  static const int codeTtlMs = 5 * 60 * 1000; // رمز الاقتران يعيش 5 دقائق
  static const int sessionTtlMs = 30 * 60 * 1000; // جلسة 30 دقيقة كحد أقصى
  static const int idleTtlMs = 5 * 60 * 1000; // خمول 5 دقائق ينهي الجلسة
  static const int maxFileBytes = 512 * 1024 * 1024;
  static const int chunkBytes = 256 * 1024;
  static const int maxClipChars = 20000;
  static const int maxFrameBytes = 512 * 1024;
  static const int maxControlPerMinute = 120;
  static const int maxPairAttempts = 5; // محاولات رمز خاطئ ثم إغلاق
  static const Set<String> controlActions = {
    'back',
    'home',
    'recents',
    'notifications',
  };
}

/// رمز اقتران من 6 أرقام. يُعرض على المضيف ويُدخل أو يُمسح QR على الضيف.
bool p2pCodeValid(String code) =>
    code.length == P2pLimits.codeDigits &&
    code.codeUnits.every((c) => c >= 0x30 && c <= 0x39);

/// حمولة QR: nexuslink-p2p://join?code=123456&fp=<بصمة مفتاح المضيف>
/// البصمة تربط المسح بالمضيف المقصود؛ الرمز وحده لا يكفي بلا موافقة.
String p2pQrPayload(String code, String hostFingerprint) =>
    'nexuslink-p2p://join?code=$code&fp=$hostFingerprint';

({String code, String fp})? p2pParseQr(String raw) {
  final uri = Uri.tryParse(raw.trim());
  if (uri == null || uri.scheme != 'nexuslink-p2p' || uri.host != 'join') {
    return null;
  }
  final code = uri.queryParameters['code'] ?? '';
  final fp = uri.queryParameters['fp'] ?? '';
  if (!p2pCodeValid(code) || fp.length < 8 || fp.length > 64) return null;
  return (code: code, fp: fp);
}

enum P2pPhase {
  idle, // مغلق أو لم يبدأ
  hosting, // مجموعة Wi-Fi Direct قائمة، بانتظار ضيف
  joining, // اتصال بالمضيف جارٍ
  awaitingLocalApproval, // وصل ضيف؛ قرار صاحب هذا الهاتف لم يصدر
  awaitingPeerApproval, // أُرسل الطلب؛ قرار الطرف الآخر لم يصدر
  active, // موافقة الطرفين صدرت والجلسة مشفرة
  expired, // انتهت مهلة رمز أو جلسة أو خمول
  closed, // أُغلقت بتنظيف كامل
}

/// بوابة جلسة: لا نشاط قبل موافقة الطرفين، ولا بقاء بعد الانتهاء.
/// كل انتقال غير مشروع يُرفض ويرجع false دون تغيير الحالة.
class P2pSessionGate {
  P2pPhase phase = P2pPhase.idle;
  int _codeIssuedAtMs = 0;
  int _startedAtMs = 0;
  int _lastActivityMs = 0;
  int _pairAttempts = 0;
  bool _localApproved = false;
  bool _peerApproved = false;

  bool get isActive => phase == P2pPhase.active;
  int get pairAttempts => _pairAttempts;

  bool startHosting(int nowMs) {
    if (phase != P2pPhase.idle && phase != P2pPhase.closed) return false;
    phase = P2pPhase.hosting;
    _codeIssuedAtMs = nowMs;
    _pairAttempts = 0;
    _localApproved = false;
    _peerApproved = false;
    return true;
  }

  bool startJoining(int nowMs) {
    if (phase != P2pPhase.idle && phase != P2pPhase.closed) return false;
    phase = P2pPhase.joining;
    _codeIssuedAtMs = nowMs;
    _pairAttempts = 0;
    _localApproved = false;
    _peerApproved = false;
    return true;
  }

  /// رمز صحيح داخل مهلته؟ الخاطئ يُعدّ، وبعد السقف تُغلق البوابة.
  bool acceptCode(String expected, String given, int nowMs) {
    if (phase != P2pPhase.hosting) return false;
    if (nowMs - _codeIssuedAtMs > P2pLimits.codeTtlMs) {
      phase = P2pPhase.expired;
      return false;
    }
    if (!p2pCodeValid(given) || given != expected) {
      _pairAttempts++;
      if (_pairAttempts >= P2pLimits.maxPairAttempts) {
        phase = P2pPhase.closed;
      }
      return false;
    }
    phase = P2pPhase.awaitingLocalApproval;
    return true;
  }

  /// موافقة صاحب هذا الهاتف (المضيف على الضيف، أو الضيف قبل الإرسال).
  bool approveLocal(int nowMs) {
    if (phase == P2pPhase.awaitingLocalApproval) {
      _localApproved = true;
      _maybeActivate(nowMs);
      return true;
    }
    if (phase == P2pPhase.joining) {
      _localApproved = true;
      phase = P2pPhase.awaitingPeerApproval;
      return true;
    }
    return false;
  }

  /// موافقة الطرف الآخر وصلت عبر القناة المشفرة.
  bool approvePeer(int nowMs) {
    if (phase != P2pPhase.awaitingPeerApproval &&
        phase != P2pPhase.awaitingLocalApproval) {
      return false;
    }
    _peerApproved = true;
    _maybeActivate(nowMs);
    return true;
  }

  void _maybeActivate(int nowMs) {
    if (_localApproved && _peerApproved) {
      phase = P2pPhase.active;
      _startedAtMs = nowMs;
      _lastActivityMs = nowMs;
    }
  }

  bool reject() {
    if (phase == P2pPhase.idle || phase == P2pPhase.closed) return false;
    phase = P2pPhase.closed;
    _localApproved = false;
    _peerApproved = false;
    return true;
  }

  /// نشاط مشروع داخل جلسة حية فقط؛ الانتهاء يغلق ولا يُحيى.
  bool touch(int nowMs) {
    if (phase != P2pPhase.active) return false;
    if (nowMs - _startedAtMs > P2pLimits.sessionTtlMs ||
        nowMs - _lastActivityMs > P2pLimits.idleTtlMs) {
      phase = P2pPhase.expired;
      return false;
    }
    _lastActivityMs = nowMs;
    return true;
  }

  void close() {
    phase = P2pPhase.closed;
    _localApproved = false;
    _peerApproved = false;
  }
}

/// فحوص حدود الرسائل. الرفض صريح بسبب، لا قصّ صامت.
String? p2pFileReject(int sizeBytes) {
  if (sizeBytes <= 0) return 'empty-file';
  if (sizeBytes > P2pLimits.maxFileBytes) return 'file-too-large';
  return null;
}

String? p2pClipReject(String text, {required bool sensitive}) {
  if (sensitive) return 'sensitive-clipboard';
  if (text.isEmpty) return 'empty-clipboard';
  if (text.length > P2pLimits.maxClipChars) return 'clipboard-too-large';
  return null;
}

String? p2pControlReject(String action) =>
    P2pLimits.controlActions.contains(action) ? null : 'unknown-action';

/// دلو معدل بسيط لأوامر التحكم: سقف في الدقيقة، بلا تراكم.
class P2pRateBucket {
  int _windowStartMs = 0;
  int _count = 0;

  bool allow(int nowMs, {int limit = P2pLimits.maxControlPerMinute}) {
    if (nowMs - _windowStartMs >= 60000) {
      _windowStartMs = nowMs;
      _count = 0;
    }
    if (_count >= limit) return false;
    _count++;
    return true;
  }
}
