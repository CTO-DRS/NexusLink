import 'package:flutter/services.dart';
import 'shell_gateway.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// بث الشاشة العتادي (عقد §47) — إيقاف افتراضي صريح: لا يبدأ إلا
/// بتمكين المستخدم الخيار ثم أمر بدء، ولا يمس بث WebRTC الحالي.
/// المفتاح يشتقه SecChannel داخليًا في Kotlin ولا يمر هنا إطلاقًا؛
/// بلا مصافحة أمان يرفض البدء.
class HwStreamService {
  static const MethodChannel _ch = ShellGateway.method;
  static const String _prefKey = 'hw_stream_enabled';

  static Future<bool> enabled() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getBool(_prefKey) ?? false;
  }

  static Future<void> setEnabled(bool value) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_prefKey, value);
    if (!value) await stop();
  }

  static Future<bool> start({
    required String host,
    int port = 3013,
    int width = 1280,
    int height = 720,
    int fps = 60,
    int bitrate = 8000000,
    bool hevc = false,
    bool audio = false,
  }) async {
    if (!await enabled()) return false;
    try {
      return await _ch.invokeMethod<bool>('startHwStream', {
            'host': host,
            'port': port,
            'width': width,
            'height': height,
            'fps': fps,
            'bitrate': bitrate,
            'hevc': hevc,
            'audio': audio,
          }) ??
          false;
    } catch (_) {
      return false;
    }
  }

  static Future<void> stop() async {
    try {
      await _ch.invokeMethod<bool>('stopHwStream');
    } catch (_) {}
  }

  static Future<bool> running() async {
    try {
      return await _ch.invokeMethod<bool>('hwStreamRunning') ?? false;
    } catch (_) {
      return false;
    }
  }
}
