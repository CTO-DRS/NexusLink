import 'dart:async';

import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../state/transfer_providers.dart' show nativeBridgeProvider;
import 'unblock_center_screen.dart';
import '../core/theme.dart' show NexusColors;
import '../state/providers.dart' show connectionProvider;

/// إعداد ما بعد الاقتران — كل ما يحتاجه «الهاتف داخل الكمبيوتر» في شاشة واحدة:
/// كل إذن بحالته الحية وزر يفتح صفحته، و«منح الكل» يمر عليها بالترتيب.
/// تظهر تلقائيًا بعد أول اقتران ناجح إن كان أي إذن ناقصًا.
class SetupAfterPairScreen extends ConsumerStatefulWidget {
  const SetupAfterPairScreen({super.key, this.guest = false});

  /// جهاز ضيف (ملفات فقط): يطلب أذونات الملفات والصور فقط

  /// يُستدعى بعد الاقتران: يعرض الشاشة فقط إن نقص إذن أساسي.
  static Future<void> showIfNeeded(BuildContext context, WidgetRef ref) async {
    final st = await ref.read(nativeBridgeProvider).setupStatus();
    if (st.isEmpty) return;
    final guest = ref.read(connectionProvider).value?.me?.isGuest ?? false;
    final missing = _stepsFor(guest).where((s) => s.essential && st[s.key] != true);
    if (missing.isEmpty || !context.mounted) return;
    await Navigator.of(context).push(
      MaterialPageRoute(builder: (_) => SetupAfterPairScreen(guest: guest)),
    );
  }

  final bool guest;

  @override
  ConsumerState<SetupAfterPairScreen> createState() => _SetupAfterPairScreenState();
}

class _Step {
  const _Step(this.key, this.icon, {this.essential = true, this.runtime = false});
  final String key;
  final IconData icon;
  final bool essential;
  final bool runtime; // تُمنح بحوار التطبيق لا بصفحة إعدادات
}

const _steps = <_Step>[
  _Step('notifications', Icons.notifications_active_outlined, runtime: true),
  _Step('camera', Icons.videocam_outlined, runtime: true),
  _Step('mic', Icons.mic_none_outlined, runtime: true),
  _Step('photos', Icons.photo_library_outlined, runtime: true),
  _Step('allFiles', Icons.folder_open_outlined),
  _Step('accessibility', Icons.touch_app_outlined),
  _Step('notifAccess', Icons.mark_chat_unread_outlined),
  _Step('battery', Icons.battery_charging_full_outlined),
  _Step('overlay', Icons.layers_outlined, essential: false),
  _Step('writeSettings', Icons.brightness_6_outlined, essential: false),
  _Step('dnd', Icons.do_not_disturb_on_outlined, essential: false),
];

/// الضيف = ملفات فقط: لا شاشة/تحكم/إشعارات، فلا داعي لطلب أذوناتها
const _guestKeys = {'photos', 'allFiles', 'battery'};
List<_Step> _stepsFor(bool guest) => guest ? _steps.where((s) => _guestKeys.contains(s.key)).toList() : _steps;

class _SetupAfterPairScreenState extends ConsumerState<SetupAfterPairScreen> with WidgetsBindingObserver {
  List<_Step> get _active => _stepsFor(widget.guest);
  Map<String, bool> _st = const {};
  Timer? _poll;
  bool _walking = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refresh();
    _poll = Timer.periodic(const Duration(seconds: 2), (_) => _refresh());
  }

  @override
  void dispose() {
    _poll?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.resumed) {
      _refresh();
      if (_walking) _next();
    }
  }

  Future<void> _refresh() async {
    final st = await ref.read(nativeBridgeProvider).setupStatus();
    if (mounted) setState(() => _st = st);
  }

  Future<void> _grant(_Step s) async {
    final nb = ref.read(nativeBridgeProvider);
    if (s.runtime) {
      await nb.requestRuntimePerms();
    } else if (s.key == 'accessibility') {
      final r = await nb.restrictedSettingsStatus();
      if (r.restricted && mounted) {
        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const UnblockCenterScreen()));
      } else {
        await nb.openSetupPage('accessibility');
      }
    } else {
      await nb.openSetupPage(s.key);
    }
  }

  /// «منح الكل»: يفتح أول إذن ناقص، وعند العودة للتطبيق ينتقل للذي بعده.
  Future<void> _next() async {
    await _refresh();
    final runtimeMissing = _active.any((s) => s.runtime && _st[s.key] != true);
    final pending = _active.where((s) => _st[s.key] != true && (!s.runtime || runtimeMissing)).toList();
    if (!mounted) return;
    if (pending.isEmpty) {
      setState(() => _walking = false);
      return;
    }
    await _grant(pending.first);
  }

  @override
  Widget build(BuildContext context) {
    final done = _active.where((s) => _st[s.key] == true).length;
    final allEssential = _active.where((s) => s.essential).every((s) => _st[s.key] == true);
    return Scaffold(
      appBar: AppBar(title: Text('setup.title'.tr())),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text((widget.guest ? 'setup.guestIntro' : 'setup.intro').tr(), style: Theme.of(context).textTheme.bodyMedium),
          const SizedBox(height: 8),
          LinearProgressIndicator(value: _active.isEmpty ? 0 : done / _active.length),
          const SizedBox(height: 4),
          Text('setup.progress'.tr(args: ['$done', '${_active.length}']), style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 12),
          FilledButton.icon(
            onPressed: allEssential && done == _active.length
                ? null
                : () {
                    setState(() => _walking = true);
                    _next();
                  },
            icon: const Icon(Icons.bolt),
            label: Text('setup.grantAll'.tr()),
          ),
          const SizedBox(height: 12),
          for (final s in _active)
            Card(
              child: ListTile(
                leading: Icon(s.icon),
                title: Text('setup.${s.key}.t'.tr()),
                subtitle: Text('setup.${s.key}.d'.tr()),
                trailing: _st[s.key] == true
                    ? Icon(Icons.check_circle,
                        color: Theme.of(context).brightness == Brightness.dark
                            ? NexusColors.darkSuccess
                            : NexusColors.lightSuccess)
                    : TextButton(onPressed: () => _grant(s), child: Text('setup.grant'.tr())),
              ),
            ),
          const SizedBox(height: 8),
          Text('setup.screenNote'.tr(), style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 16),
          OutlinedButton(
            onPressed: () => Navigator.of(context).maybePop(),
            child: Text(allEssential ? 'setup.done'.tr() : 'setup.later'.tr()),
          ),
        ],
      ),
    );
  }
}
