import 'package:flutter/services.dart';
import 'shell_gateway.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// نوافذ تطبيقات الهاتف على الكمبيوتر (عقد §48) — إيقاف افتراضي:
/// لا فتح إلا بتمكين المستخدم ثم موافقة MediaProjection في Kotlin.
/// حد صريح: تطبيق آمن/DRM أو غير قابل لتعدد النوافذ قد يرفضه
/// النظام على الشاشة الافتراضية أو يعرضه أسود؛ لا تجاوز يُدّعى.
class AppWindowsService {
  static const MethodChannel _ch = ShellGateway.method;
  static const String _prefKey = 'app_windows_enabled';

  static Future<bool> enabled() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getBool(_prefKey) ?? false;
  }

  static Future<void> setEnabled(bool value) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_prefKey, value);
    if (!value) await closeAll();
  }

  static Future<List<Map<String, String>>> launchableApps() async {
    try {
      final raw = await _ch.invokeListMethod<dynamic>('launchableApps') ?? [];
      return raw
          .whereType<Map<dynamic, dynamic>>()
          .map((m) => {
                'pkg': '${m['pkg'] ?? ''}',
                'name': '${m['name'] ?? ''}',
              })
          .where((m) => m['pkg']!.isNotEmpty)
          .toList();
    } catch (_) {
      return [];
    }
  }

  /// يعيد سبب الرفض، أو فارغًا عند بدء محاولة الإطلاق.
  static Future<String> open(String pkg, String name) async {
    if (!await enabled()) return 'feature-off';
    try {
      final r = await _ch.invokeMapMethod<String, dynamic>('openAppWindow', {
        'pkg': pkg,
        'name': name,
        'host': '',
        'width': 1280,
        'height': 720,
      });
      if (r?['ok'] == true) return '';
      return '${r?['reason'] ?? 'open-failed'}';
    } catch (_) {
      return 'open-failed';
    }
  }

  static Future<bool> close(String id) async {
    try {
      return await _ch.invokeMethod<bool>('closeAppWindow', {'id': id}) ??
          false;
    } catch (_) {
      return false;
    }
  }

  static Future<void> closeAll() async {
    try {
      await _ch.invokeMethod<int>('closeAllAppWindows');
    } catch (_) {}
  }

  static Future<List<dynamic>> windows() async {
    try {
      return await _ch.invokeListMethod<dynamic>('appWindows') ?? [];
    } catch (_) {
      return [];
    }
  }
}
