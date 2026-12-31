import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nexuslink_mobile/data/clipboard_guard.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const ch = MethodChannel('nexuslink/agent');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  tearDown(() => messenger.setMockMethodCallHandler(ch, null));

  test('محتوى موسوم حساساً: الطبقة الأصلية تعيد null فلا يصل شيء', () async {
    messenger.setMockMethodCallHandler(ch, (call) async {
      expect(call.method, 'readClipboardTextIfNotSensitive');
      return null; // حساس: الوصف فُحص قبل المحتوى في Kotlin
    });
    expect(await ClipboardGuard.readTextIfNotSensitive(), isNull);
  });

  test('نص عادي يمر كما هو', () async {
    messenger.setMockMethodCallHandler(ch, (_) async => 'مرحباً بالكمبيوتر');
    expect(await ClipboardGuard.readTextIfNotSensitive(), 'مرحباً بالكمبيوتر');
  });

  test('فشل القناة يحجب ولا يرسل بلا فحص', () async {
    messenger.setMockMethodCallHandler(ch, (_) async {
      throw PlatformException(code: 'boom');
    });
    expect(await ClipboardGuard.readTextIfNotSensitive(), isNull);
  });
}
