import 'package:flutter/services.dart';
import 'shell_gateway.dart';

/// قراءة حافظة الهاتف محروسة بحجب المحتوى الحساس.
///
/// الفحص في الطبقة الأصلية (ClipboardSensitivity.kt) يقرأ وصف المحتوى
/// قبل محتواه: الموسوم بـ EXTRA_IS_SENSITIVE — كلمة مرور من مدير كلمات
/// مرور — يعيد null فلا يصل إلى Dart ولا يُرسَل ولا يُحفَظ ولا يُسجَّل.
/// فشل القناة = حجب، لا إرسال بلا فحص.
/// حدّ صريح: العلامة تلميح من التطبيق المصدر، لا قفل.
class ClipboardGuard {
  static const MethodChannel _ch = ShellGateway.method;

  static Future<String?> readTextIfNotSensitive() async {
    try {
      return await _ch.invokeMethod<String>('readClipboardTextIfNotSensitive');
    } catch (_) {
      return null;
    }
  }
}
