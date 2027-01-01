import 'package:flutter/services.dart';

/// عقد القشرة §61 — البوابة الوحيدة بين واجهة Flutter والطبقة الأصلية.
/// اليوم القشرة Flutter وقناتاها؛ غدًا أي قشرة تنفذ الاسمين نفسيهما
/// (أو تُستبدل البوابة) بلا لمس خدمة واحدة. أسماء الأساليب والأحداث
/// عقد مع MainActivity.kt كما هي حرفيًا.
///
/// §62 بقايا: قائمة سماح صريحة — القناة كانت تمرر أي اسم أسلوب.
/// القائمة هي المستعمل فعليًا في lib (جُردت بالبحث)؛ أسلوب جديد
/// يُضاف هنا بوعي، وغير المسموح يرمي PlatformException لا يمر.
class ShellGateway {
  static const MethodChannel method = _GuardedMethodChannel('nexuslink/agent');
  static const EventChannel events = EventChannel('nexuslink/agent/events');

  static const Set<String> allowedMethods = {
    'accessibilityStatus', 'babyWake', 'bleBeaconConsent',
    'cancelNotif', 'clipBinaryConsent', 'closeAllAppWindows',
    'closeAppWindow', 'coreWireStatus', 'ctlDecision', 'ctlSnapshot',
    'ctlStop', 'deviceInfo', 'drainShare',
    'emergencyStatus', 'hwStreamRunning', 'lastState',
    'lostStop', 'mediaNotify', 'notifAccessStatus',
    'notifReplyConsent', 'openAccessibilitySettings', 'openAppDetails',
    'openNotifAccessSettings', 'openPath', 'openSetupPage',
    'openUrl', 'p2pConsent', 'pbkdf2Hash',
    'pbkdf2Verify', 'publishDownload', 'queryNewPhotos',
    'readClipboardTextIfNotSensitive', 'recordUnlockFail', 'requestRuntimePerms',
    'resetUnlockFails', 'restrictedSettingsStatus', 'scanQr',
    'secListFiles', 'secLockNow', 'secSnapshot',
    'secUnlock', 'secWipe', 'setAutoStart',
    'setBleBeaconConsent', 'setClipBinaryConsent', 'setCoreWireConsent', 'setCtlConfirm',
    'setLockConfig', 'setLocked', 'setMediaEndpoint',
    'setMediaState', 'setNotifReplyConsent', 'setP2pConsent',
    'setSecFeature', 'setUiAlive', 'setVdriveLiveConsent',
    'setupStatus', 'startAgent', 'startHwStream',
    'startScreenShareService', 'stopAgent', 'stopHwStream',
    'stopScreenShareService', 'vdriveLiveConsent',
  };
}

class _GuardedMethodChannel extends MethodChannel {
  const _GuardedMethodChannel(super.name);

  @override
  Future<T?> invokeMethod<T>(String method, [dynamic arguments]) {
    if (!ShellGateway.allowedMethods.contains(method)) {
      throw PlatformException(
        code: 'shell-method-not-allowed',
        message: 'أسلوب قشرة غير مسموح: $method',
      );
    }
    return super.invokeMethod<T>(method, arguments);
  }
}
