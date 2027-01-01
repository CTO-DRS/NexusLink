import 'dart:ui' as ui;

import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/protocol.dart';
import '../domain/models.dart';
import '../state/control_providers.dart';
import '../state/providers.dart';
import '../state/transfer_providers.dart';
import 'control_screen.dart';
import 'phone_remote_screen.dart';
import 'phone_to_phone_screen.dart';
import 'unblock_center_screen.dart';
import 'cloud_mode_card.dart';
import 'developer_card.dart';
import 'language_chips.dart';

/// الإعدادات: المظهر (داكن/فاتح/نظام)، اللغة (ar/en)، معلومات الهوية، حالة الخدمة.
class SettingsScreen extends ConsumerWidget {
  const SettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final themeMode = ref.watch(themeModePrefsProvider);
    final identity = ref.watch(deviceIdentityProvider);
    final conn = ref.watch(connectionProvider).value;
    final agentState = ref.watch(agentStateProvider);
    final tx = ref.watch(txSettingsProvider);
    final cs = Theme.of(context).colorScheme;
    final lastScanLabel = tx.photoLastSyncSec <= 0
        ? '—'
        : DateTime.fromMillisecondsSinceEpoch(tx.photoLastSyncSec * 1000)
            .toIso8601String()
            .substring(0, 16)
            .replaceFirst('T', ' ');

    return Scaffold(
      appBar: AppBar(title: Text('settings.title'.tr())),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
        children: [
          // ==== المظهر ====
          _Header('settings.appearance'.tr()),
          Card(
            child: Column(children: [
              RadioListTile<ThemeMode>(
                value: ThemeMode.system,
                groupValue: themeMode,
                onChanged: (m) => ref.read(themeModePrefsProvider.notifier).set(m!),
                title: Text('settings.themeSystem'.tr()),
              ),
              RadioListTile<ThemeMode>(
                value: ThemeMode.light,
                groupValue: themeMode,
                onChanged: (m) => ref.read(themeModePrefsProvider.notifier).set(m!),
                title: Text('settings.themeLight'.tr()),
              ),
              RadioListTile<ThemeMode>(
                value: ThemeMode.dark,
                groupValue: themeMode,
                onChanged: (m) => ref.read(themeModePrefsProvider.notifier).set(m!),
                title: Text('settings.themeDark'.tr()),
              ),
            ]),
          ),
          const SizedBox(height: 14),

          // ==== اللغة ====
          _Header('settings.language'.tr()),
          Card(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(children: [
                    const Icon(Icons.translate_rounded, size: 20),
                    const SizedBox(width: 10),
                    // M1.4 (عقد §31.ب.5): اللغات الست بأسمائها الأصلية
                    Text(LanguageChips.nativeName(context.locale.languageCode), style: const TextStyle(fontWeight: FontWeight.w600)),
                  ]),
                  const SizedBox(height: 10),
                  LanguageChips(
                    current: context.locale,
                    onSelect: (l) async => await context.setLocale(l),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),

          // ==== نقل الملفات (إعدادات المرحلة الجديدة) ====
          _Header('settings.transfers'.tr()),
          Card(
            child: Column(children: [
              SwitchListTile(
                secondary: const Icon(Icons.verified_user_rounded),
                title: Text('tx.autoAcceptTitle'.tr()),
                subtitle: Text('tx.autoAcceptSubtitle'.tr(), style: const TextStyle(fontSize: 12)),
                value: tx.autoAcceptTrusted,
                onChanged: (v) => ref
                    .read(txSettingsProvider.notifier)
                    .update(tx.copyWith(autoAcceptTrusted: v)),
              ),
              SwitchListTile(
                secondary: const Icon(Icons.content_copy_rounded),
                title: Text('tx.autoCopyTitle'.tr()),
                subtitle: Text('tx.autoCopySubtitle'.tr(), style: const TextStyle(fontSize: 12)),
                value: tx.autoCopyText,
                onChanged: (v) =>
                    ref.read(txSettingsProvider.notifier).update(tx.copyWith(autoCopyText: v)),
              ),
              SwitchListTile(
                secondary: const Icon(Icons.photo_camera_back_rounded),
                title: Text('tx.photoSyncTitle'.tr()),
                subtitle: Text('tx.photoSyncSubtitle'.tr(), style: const TextStyle(fontSize: 12)),
                value: tx.photoSyncEnabled,
                onChanged: (v) async {
                  await ref
                      .read(txSettingsProvider.notifier)
                      .update(tx.copyWith(photoSyncEnabled: v));
                  if (v) {
                    // امسح فورًا عند التفعيل (إلا فلا يُمسح إلا عند الاتصال التالي)
                    ref.read(photoSyncControllerProvider.notifier).scanNow();
                  }
                },
              ),
              ListTile(
                dense: true,
                leading: const Icon(Icons.schedule_rounded),
                title: Text('tx.photoLastScan'.tr()),
                subtitle: Text(lastScanLabel, style: const TextStyle(fontSize: 12)),
                trailing: TextButton(
                  onPressed: tx.photoSyncEnabled
                      ? () => ref.read(photoSyncControllerProvider.notifier).scanNow()
                      : null,
                  child: Text('tx.scanNow'.tr()),
                ),
              ),
            ]),
          ),
          const SizedBox(height: 14),

          // ==== التحكم عن بعد (FA-7) ====
          _Header('settings.remote'.tr()),
          Builder(builder: (context) {
            final ctl = ref.watch(controlControllerProvider);
            return Card(
              child: Column(children: [
                ListTile(
                  leading: Icon(
                    Icons.touch_app_rounded,
                    color: ctl.isActive ? cs.error : cs.primary,
                  ),
                  title: Text(
                    ctl.isActive
                        ? 'ctl.activeFrom'.tr(args: [ctl.session.name.isEmpty ? 'PC' : ctl.session.name])
                        : 'settings.remoteEntry'.tr(),
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  subtitle: Text(
                    ctl.isActive ? 'settings.remoteActiveHint'.tr() : 'settings.remoteHint'.tr(),
                    style: const TextStyle(fontSize: 12),
                  ),
                  trailing: const Icon(Icons.chevron_right_rounded),
                  onTap: () => Navigator.of(context).push(
                    MaterialPageRoute(builder: (_) => const ControlScreen()),
                  ),
                ),
                // الجولة 5 (عقد §24): التحكم بهاتف من هاتف آخر
                const Divider(height: 1),
                ListTile(
                  leading: Icon(Icons.phonelink_rounded, color: cs.primary),
                  title: Text(
                    'settings.p2pEntry'.tr(),
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  subtitle: Text(
                    'settings.p2pHint'.tr(),
                    style: const TextStyle(fontSize: 12),
                  ),
                  trailing: const Icon(Icons.chevron_right_rounded),
                  onTap: () => Navigator.of(context).push(
                    MaterialPageRoute(builder: (_) => const PhoneRemoteScreen()),
                  ),
                ),
                // الجولة 5 (عقد §25): مركز رفع القيود
                const Divider(height: 1),
                ListTile(
                  leading: Icon(Icons.lock_open_rounded, color: cs.tertiary),
                  title: Text(
                    'unblock.title'.tr(),
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  subtitle: Text(
                    'unblock.entryHint'.tr(),
                    style: const TextStyle(fontSize: 12),
                  ),
                  trailing: const Icon(Icons.chevron_right_rounded),
                  onTap: () => Navigator.of(context).push(
                    MaterialPageRoute(builder: (_) => const UnblockCenterScreen()),
                  ),
                ),
              ]),
            );
          }),
          const SizedBox(height: 14),

          // ==== حالة الخدمة الخلفية ====
          _Header('status.service'.tr()),
          Card(
            child: ListTile(
              leading: Icon(
                agentState == AgentLinkState.online ? Icons.cloud_done_rounded : Icons.cloud_off_rounded,
                color: agentState == AgentLinkState.online ? cs.primary : cs.onSurface.withOpacity(.5),
              ),
              title: Text(agentState == AgentLinkState.online
                  ? 'settings.serviceRunning'.tr()
                  : 'settings.serviceStopped'.tr()),
              subtitle: Text(
                conn?.endpoint != null
                    ? '${conn!.serverName} · ${conn.endpoint!.key} · جسر ${NexusPorts.guard}'
                    : '—',
              ),
            ),
          ),
          const SizedBox(height: 14),

          // ==== §45 مرآة الإشعارات ====
          const _NotifMirrorCard(),
          const _NotifReplyCard(),
          const _ClipBinaryCard(),
          const _BleBeaconCard(),
          const _CoreWireCard(),
          const _PhoneToPhoneCard(),
          const _VDriveLiveCard(),
          const SizedBox(height: 14),

          // ==== هوية الجهاز ====
          _Header('settings.deviceInfo'.tr()),
          Card(
            child: identity.when(
              loading: () => const Padding(
                padding: EdgeInsets.all(16),
                child: LinearProgressIndicator(),
              ),
              error: (e, _) => ListTile(leading: const Icon(Icons.error_outline), title: Text('$e')),
              data: (id) => Column(children: [
                ListTile(
                  leading: const Icon(Icons.badge_rounded),
                  title: Text('settings.deviceName'.tr()),
                  subtitle: Text(id.name, textDirection: ui.TextDirection.ltr),
                ),
                ListTile(
                  leading: const Icon(Icons.fingerprint_rounded),
                  title: Text('settings.deviceId'.tr()),
                  subtitle: Text(id.stableId.isEmpty ? '—' : id.stableId, textDirection: ui.TextDirection.ltr),
                ),
                ListTile(
                  leading: const Icon(Icons.android_rounded),
                  title: const Text('OS'),
                  subtitle: Text(id.os, textDirection: ui.TextDirection.ltr),
                ),
              ]),
            ),
          ),
          const SizedBox(height: 14),

          // ==== حول ====
          _Header('settings.about'.tr()),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Text(
                'settings.aboutBody'.tr(),
                style: TextStyle(fontSize: 13, color: cs.onSurface.withOpacity(.75), height: 1.6),
              ),
            ),
          ),
          const SizedBox(height: 14),
          const CloudModeCard(),
          const SizedBox(height: 14),
          const DeveloperCard(),
        ],
      ),
    );
  }
}

class _Header extends StatelessWidget {
  final String text;
  const _Header(this.text);

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Text(text, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
    );
  }
}

/// §45 — مرآة الإشعارات: حالة «الوصول إلى الإشعارات» + فتح إعدادات النظام.
class _NotifMirrorCard extends ConsumerStatefulWidget {
  const _NotifMirrorCard();

  @override
  ConsumerState<_NotifMirrorCard> createState() => _NotifMirrorCardState();
}

class _NotifMirrorCardState extends ConsumerState<_NotifMirrorCard> with WidgetsBindingObserver {
  bool _on = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refresh();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  // العودة من إعدادات النظام: أعد فحص المنح
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refresh();
  }

  Future<void> _refresh() async {
    final on = await ref.read(nativeBridgeProvider).notifAccessStatus();
    if (mounted) setState(() => _on = on);
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Card(
      child: ListTile(
        leading: Icon(
          _on ? Icons.notifications_active_rounded : Icons.notifications_off_rounded,
          color: _on ? cs.primary : cs.onSurface.withOpacity(.5),
        ),
        title: Text('settings.notifMirror'.tr()),
        subtitle: Text(_on ? 'settings.notifMirrorOn'.tr() : 'settings.notifMirrorSub'.tr()),
        trailing: const Icon(Icons.open_in_new_rounded, size: 18),
        onTap: () => ref.read(nativeBridgeProvider).openNotifAccessSettings(),
      ),
    );
  }
}

class _NotifReplyCard extends ConsumerStatefulWidget {
  const _NotifReplyCard();
  @override
  ConsumerState<_NotifReplyCard> createState() => _NotifReplyCardState();
}

class _NotifReplyCardState extends ConsumerState<_NotifReplyCard> {
  bool _on = false;
  @override
  void initState() {
    super.initState();
    ref.read(nativeBridgeProvider).notifReplyConsent().then((v) {
      if (mounted) setState(() => _on = v);
    });
  }
  @override
  Widget build(BuildContext context) {
    return Card(
      child: SwitchListTile(
        secondary: const Icon(Icons.reply_rounded),
        title: const Text('الرد السريع والصور من الكمبيوتر'),
        subtitle: const Text('مغلق افتراضياً. عند التفعيل تُرسل صورة الإشعار المصغرة ويُتاح الرد عليه من الكمبيوتر لعشر دقائق، دون حفظ محتواه.'),
        value: _on,
        onChanged: (v) async {
          await ref.read(nativeBridgeProvider).setNotifReplyConsent(v);
          if (mounted) setState(() => _on = v);
        },
      ),
    );
  }
}


class _ClipBinaryCard extends ConsumerStatefulWidget {
  const _ClipBinaryCard();
  @override
  ConsumerState<_ClipBinaryCard> createState() => _ClipBinaryCardState();
}

class _ClipBinaryCardState extends ConsumerState<_ClipBinaryCard> {
  bool _on = false;
  @override
  void initState() {
    super.initState();
    ref.read(nativeBridgeProvider).clipBinaryConsent().then((v) {
      if (mounted) setState(() => _on = v);
    });
  }
  @override
  Widget build(BuildContext context) {
    return Card(
      child: SwitchListTile(
        secondary: const Icon(Icons.content_paste_rounded),
        title: const Text('صور وملفات الحافظة'),
        subtitle: const Text('مغلق افتراضياً. عند التفعيل تُزامَن الصور والملفات الصغيرة المنسوخة عابرة بلا حفظ، والمحتوى الحساس محجوب دائماً.'),
        value: _on,
        onChanged: (v) async {
          await ref.read(nativeBridgeProvider).setClipBinaryConsent(v);
          if (mounted) setState(() => _on = v);
        },
      ),
    );
  }
}


class _BleBeaconCard extends ConsumerStatefulWidget {
  const _BleBeaconCard();
  @override
  ConsumerState<_BleBeaconCard> createState() => _BleBeaconCardState();
}

class _BleBeaconCardState extends ConsumerState<_BleBeaconCard> {
  bool _on = false;
  @override
  void initState() {
    super.initState();
    ref.read(nativeBridgeProvider).bleBeaconConsent().then((v) {
      if (mounted) setState(() => _on = v);
    });
  }
  @override
  Widget build(BuildContext context) {
    return Card(
      child: SwitchListTile(
        secondary: const Icon(Icons.bluetooth_searching_rounded),
        title: const Text('إيقاظ BLE وإعادة الاتصال'),
        subtitle: const Text('مغلق افتراضياً. عند التفعيل يُطلب إذن مسح البلوتوث، ويوقظ النظام الوكيل عند رصد منارة كمبيوترك المقترن بمعرّف دوّار لا يكشف هوية ولا موقعاً.'),
        value: _on,
        onChanged: (v) async {
          await ref.read(nativeBridgeProvider).setBleBeaconConsent(v);
          if (mounted) setState(() => _on = v);
        },
      ),
    );
  }
}
/// D3-1: تشغيل رابط NexusWire فوق النواة المملوكة (Rust) بجانب socket.io — للتجربة والقياس.
class _CoreWireCard extends ConsumerStatefulWidget {
  const _CoreWireCard();
  @override
  ConsumerState<_CoreWireCard> createState() => _CoreWireCardState();
}

class _CoreWireCardState extends ConsumerState<_CoreWireCard> {
  bool _on = false;
  bool _available = false;
  String _state = 'off';

  Future<void> _load() async {
    final s = await ref.read(nativeBridgeProvider).coreWireStatus();
    if (!mounted) return;
    setState(() {
      _on = s['enabled'] == true;
      _available = s['available'] == true;
      _state = (s['state'] ?? 'off').toString();
    });
  }

  @override
  void initState() {
    super.initState();
    _load();
  }

  String get _stateLabel => switch (_state) {
        'connected' => 'متصل عبر النواة',
        'failed' => 'فشل الاتصال',
        'handshake-failed' => 'فشلت المصافحة',
        'tamper-close' => 'أُغلق لعبث',
        'closed' => 'مغلق',
        'core-unavailable' => 'النواة غير متاحة',
        _ => 'يبدأ مع اتصال الوكيل القادم',
      };

  @override
  Widget build(BuildContext context) {
    return Card(
      child: SwitchListTile(
        secondary: const Icon(Icons.memory_rounded),
        title: const Text('النواة المملوكة (تجريبي)'),
        subtitle: Text(_available
            ? 'مغلق افتراضياً. يفتح رابط NexusWire مشفراً تنفذه نواة Rust بجانب المسار الحالي، للتجربة والقياس فقط.${_on ? ' الحالة: $_stateLabel' : ''}'
            : 'النواة غير مضمّنة في هذا الإصدار.'),
        value: _on && _available,
        onChanged: _available
            ? (v) async {
                await ref.read(nativeBridgeProvider).setCoreWireConsent(v);
                await _load();
              }
            : null,
      ),
    );
  }
}

class _PhoneToPhoneCard extends ConsumerStatefulWidget {
  const _PhoneToPhoneCard();
  @override
  ConsumerState<_PhoneToPhoneCard> createState() => _PhoneToPhoneCardState();
}

class _PhoneToPhoneCardState extends ConsumerState<_PhoneToPhoneCard> {
  bool _on = false;
  @override
  void initState() {
    super.initState();
    ref.read(nativeBridgeProvider).p2pConsent().then((v) {
      if (mounted) setState(() => _on = v);
    });
  }
  @override
  Widget build(BuildContext context) {
    return Card(
      child: Column(
        children: [
          SwitchListTile(
            secondary: const Icon(Icons.wifi_tethering_rounded),
            title: const Text('هاتف لهاتف بلا كمبيوتر'),
            subtitle: const Text('مغلق افتراضياً. مركز مصغر مؤقت عبر Wi-Fi Direct: ملفات وحافظة وتحكم بين هاتفين، برمز اقتران وموافقة الطرفين وتشفير جلسة.'),
            value: _on,
            onChanged: (v) async {
              await ref.read(nativeBridgeProvider).setP2pConsent(v);
              if (mounted) setState(() => _on = v);
            },
          ),
          if (_on)
            ListTile(
              leading: const Icon(Icons.phone_android_rounded),
              title: const Text('فتح هاتف لهاتف'),
              trailing: const Icon(Icons.chevron_left_rounded),
              onTap: () => Navigator.of(context).push(
                MaterialPageRoute(
                    builder: (_) => const PhoneToPhoneScreen()),
              ),
            ),
        ],
      ),
    );
  }
}

class _VDriveLiveCard extends ConsumerStatefulWidget {
  const _VDriveLiveCard();
  @override
  ConsumerState<_VDriveLiveCard> createState() => _VDriveLiveCardState();
}

class _VDriveLiveCardState extends ConsumerState<_VDriveLiveCard> {
  bool _on = false;
  bool _readOnly = true;
  bool _full = false;
  @override
  void initState() {
    super.initState();
    ref.read(nativeBridgeProvider).vdriveLiveConsent().then((v) {
      if (mounted) setState(() => _on = v);
    });
  }
  Future<void> _apply() async {
    await ref.read(nativeBridgeProvider)
        .setVdriveLiveConsent(_on, readOnly: _readOnly, fullStorage: _full);
  }
  @override
  Widget build(BuildContext context) {
    return Card(
      child: Column(
        children: [
          SwitchListTile(
            secondary: const Icon(Icons.folder_shared_rounded),
            title: const Text('قرص افتراضي حي على الكمبيوتر'),
            subtitle: const Text('مغلق افتراضياً وبمهلة 12 ساعة. يظهر مجلد NexusLinkDrive على هاتفك قرصاً على كمبيوترك المقترن، بلا سحابة.'),
            value: _on,
            onChanged: (v) async {
              setState(() => _on = v);
              await _apply();
            },
          ),
          SwitchListTile(
            title: const Text('قراءة فقط'),
            subtitle: const Text('الكمبيوتر يتصفح ويفتح، ولا يكتب ولا يحذف.'),
            value: _readOnly,
            onChanged: _on
                ? (v) async {
                    setState(() => _readOnly = v);
                    await _apply();
                  }
                : null,
          ),
          SwitchListTile(
            title: const Text('التخزين الخارجي كله'),
            subtitle: const Text('بدل مجلد NexusLinkDrive وحده. يعمل فقط إن منحت التطبيق صلاحية إدارة التخزين.'),
            value: _full,
            onChanged: _on
                ? (v) async {
                    setState(() => _full = v);
                    await _apply();
                  }
                : null,
          ),
        ],
      ),
    );
  }
}
