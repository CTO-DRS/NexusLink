import 'dart:async';

import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/protocol.dart';
import '../data/device_identity.dart';
import '../data/nexus_api.dart';
import '../data/qr_scanner.dart';
import '../domain/models.dart';
import '../domain/network_hint.dart';
import '../state/control_providers.dart';
import '../state/providers.dart';
import 'setup_after_pair_screen.dart';

/// شاشة «الاتصال بالسيرفر»: اكتشاف تلقائي mDNS + مسح QR + إدخال يدوي.
/// اختبار النجاح: مسح QR من الويب ← ظهور الجهاز فورًا في قائمة أجهزة الويب.
class ConnectScreen extends ConsumerStatefulWidget {
  const ConnectScreen({super.key});

  @override
  ConsumerState<ConnectScreen> createState() => _ConnectScreenState();
}

class _ConnectScreenState extends ConsumerState<ConnectScreen> {
  final _ipCtrl = TextEditingController();
  final _portCtrl = TextEditingController(text: '${NexusPorts.gateway}');
  final _codeCtrl = TextEditingController();
  bool _manualBusy = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(discoveryProvider.notifier).start();
    });
  }

  @override
  void dispose() {
    _ipCtrl.dispose();
    _portCtrl.dispose();
    _codeCtrl.dispose();
    super.dispose();
  }

  Future<bool> _connect(ServerEndpoint ep, String name, {String? secret}) async {
    await ref.read(connectionProvider.notifier).connect(endpoint: ep, serverName: name, qrSecret: secret);
    final state = ref.read(connectionProvider).value;
    final ok = state?.phase == ConnectPhase.online;
    if (ok && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('connect.done'.tr())),
      );
      // بعد الاقتران مباشرة: كل الأذونات في شاشة واحدة (إن نقص شيء)
      unawaited(SetupAfterPairScreen.showIfNeeded(context, ref));
    }
    return ok;
  }

  Future<void> _connectFromQr(QrPayload qr) async {
    final mode = qr.port == NexusPorts.rest ? AccessMode.direct : AccessMode.gateway;
    // العنوان الأساسي ثم البدائل (محولات أخرى للكمبيوتر نفسه — VPN/افتراضي)
    for (final host in [qr.host, ...qr.altHosts]) {
      final ok = await _connect(
        // G1 — رمز البوابة الإلزامي يصل مع QR ويُرسل بكل طلب
        ServerEndpoint(host: host, port: qr.port, mode: mode, pairToken: qr.pairToken),
        qr.name,
        secret: qr.secret,
      );
      if (ok || !mounted) return;
    }
    await _showNetHint(qr.host);
  }

  /// بعد فشل كل المحاولات: تلميح الشبكة الصادق (بيانات الجوال / Wi-Fi آخر).
  /// يعيد true إن عرض تلميحًا.
  Future<bool> _showNetHint(String host) async {
    final key = netHintKey(await currentNetHint(host));
    if (key == null || !mounted) return false;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(key.tr()), duration: const Duration(seconds: 8)),
    );
    return true;
  }

  void _connectDiscovered(DiscoveredServer s) {
    _connect(
      ServerEndpoint(host: s.host, port: s.port, mode: AccessMode.gateway),
      s.name,
    );
  }

  Future<void> _scanQr() async {
    // G3: ماسح ZXing أصلي على الجهاز (بلا ML Kit/Firebase) — انظر QrScanner
    final raw = await QrScanner.scan(prompt: 'connect.qrHint'.tr());
    if (raw == null || !mounted) return;
    final qr = QrPayload.tryParse(raw);
    if (qr == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('connect.qrInvalid'.tr())),
      );
      return;
    }
    await _connectFromQr(qr);
  }

  Future<void> _connectManual() async {
    final host = _ipCtrl.text.trim();
    final port = int.tryParse(_portCtrl.text.trim()) ?? 0;
    if (host.isEmpty || port <= 0 || port > 65535) return;
    FocusScope.of(context).unfocus();
    setState(() => _manualBusy = true);

    // §46.و — رمز المساعدة (6 أرقام) بدل QR: موافقة المالك على الكمبيوتر تسلّم رمز البوابة
    final code = _codeCtrl.text.trim();
    if (code.isNotEmpty) {
      await _connectWithAssistCode(host, port, code);
      if (mounted) setState(() => _manualBusy = false);
      return;
    }

    // اكتشاف النمط تلقائيًا: جرّب المنفذ المُدخل كبوابة، وإن فشل جرّب 3000 مباشرة
    final candidates = <ServerEndpoint>[
      ServerEndpoint(host: host, port: port, mode: port == NexusPorts.rest ? AccessMode.direct : AccessMode.gateway),
      if (port != NexusPorts.rest)
        ServerEndpoint(host: host, port: NexusPorts.rest, mode: AccessMode.direct),
    ];
    for (final ep in candidates) {
      final ok = await _connect(ep, host, secret: null);
      if (ok) {
        setState(() => _manualBusy = false);
        return;
      }
      // البوابة ردّت وتطلب الرمز: لا معنى لتجربة 3000 (مغلق على الشبكة أصلًا)
      if ((ref.read(connectionProvider).value?.error ?? '').contains('QR')) break;
    }
    setState(() => _manualBusy = false);
    if (mounted) {
      // G1 — الكمبيوتر رد لكنه يطلب رمز الاقتران: الرسالة الصادقة «امسح QR»
      // بدل «لم يستجب السيرفر» المضللة (الشبكة سليمة، الناقص هو الرمز).
      final err = ref.read(connectionProvider).value?.error ?? '';
      final tokenWall = err.contains('QR');
      if (!tokenWall && await _showNetHint(host)) return;
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(tokenWall ? err : 'connect.healthFail'.tr())),
      );
    }
  }

  Future<void> _connectWithAssistCode(String host, int port, String code) async {
    void say(String msg) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(msg)));
    }

    if (!RegExp(r'^\d{6}$').hasMatch(code)) {
      say('connect.assistBadCode'.tr());
      return;
    }
    final api = NexusApi(ServerEndpoint(host: host, port: port, mode: AccessMode.gateway));
    final me = await DeviceIdentity.load();
    final String pendingId;
    try {
      pendingId = await api.assistRequest(code: code, name: me.name, model: me.model);
    } on ApiException catch (e) {
      say(e.message);
      return;
    } catch (_) {
      say('connect.healthFail'.tr());
      return;
    }
    say('connect.assistWaiting'.tr());
    final deadline = DateTime.now().add(const Duration(minutes: 2));
    while (mounted && DateTime.now().isBefore(deadline)) {
      await Future<void>.delayed(const Duration(milliseconds: 1500));
      final ({String state, String? pairToken}) st;
      try {
        st = await api.assistStatus(pendingId);
      } catch (_) {
        continue; // انقطاع لحظي — نعيد المحاولة حتى المهلة
      }
      if (st.state == 'pending') continue;
      if (st.state == 'accepted' && st.pairToken != null) {
        _codeCtrl.clear();
        await _connect(
          ServerEndpoint(host: host, port: port, mode: AccessMode.gateway, pairToken: st.pairToken),
          host,
        );
        return;
      }
      say(st.state == 'denied' ? 'connect.assistDenied'.tr() : 'connect.assistExpired'.tr());
      return;
    }
    say('connect.assistExpired'.tr());
  }

  @override
  Widget build(BuildContext context) {
    final conn = ref.watch(connectionProvider);
    final connModel = conn.value ?? const ConnectionStateModel();
    final agentState = ref.watch(agentStateProvider);
    final discovered = ref.watch(discoveryProvider);
    final servers = ref.watch(trustedServersProvider).value ?? const [];
    final cs = Theme.of(context).colorScheme;

    return Scaffold(
      appBar: AppBar(title: Text('connect.title'.tr())),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
        children: [
          _StatusBanner(model: connModel, agentState: agentState),
          const _CtlActiveBanner(),
          const SizedBox(height: 16),

          Text('connect.subtitle'.tr(), style: TextStyle(color: cs.onSurface.withOpacity(.65))),
          const SizedBox(height: 16),

          // ==== 1) اكتشاف تلقائي mDNS ====
          _SectionCard(
            title: 'connect.auto'.tr(),
            icon: Icons.wifi_find_rounded,
            child: discovered.isEmpty
                ? Row(children: [
                    const SizedBox(
                      width: 16, height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    ),
                    const SizedBox(width: 10),
                    Expanded(child: Text('connect.nothingFound'.tr(),
                        style: const TextStyle(fontSize: 13))),
                  ])
                : Column(
                    children: [
                      for (final s in discovered)
                        ListTile(
                          contentPadding: EdgeInsets.zero,
                          dense: true,
                          leading: const Icon(Icons.computer_rounded),
                          title: Text(s.name, style: const TextStyle(fontWeight: FontWeight.w700)),
                          subtitle: Text('${s.host}:${s.port} · ${s.proto}'),
                          trailing: FilledButton.tonal(
                            onPressed: connModel.isOnline ? null : () => _connectDiscovered(s),
                            child: Text('connect.use'.tr()),
                          ),
                        ),
                    ],
                  ),
          ),
          const SizedBox(height: 12),

          // ==== 2) مسح QR ====
          _SectionCard(
            title: 'connect.qr'.tr(),
            icon: Icons.qr_code_scanner_rounded,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('connect.qrHint'.tr(), style: const TextStyle(fontSize: 13)),
                const SizedBox(height: 10),
                FilledButton.icon(
                  onPressed: _scanQr,
                  icon: const Icon(Icons.qr_code_scanner_rounded),
                  label: Text('connect.qr'.tr()),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),

          // ==== 3) إدخال يدوي ====
          _SectionCard(
            title: 'connect.manual'.tr(),
            icon: Icons.edit_location_alt_rounded,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(
                      flex: 3,
                      child: TextField(
                        controller: _ipCtrl,
                        keyboardType: const TextInputType.numberWithOptions(decimal: true),
                        decoration: InputDecoration(labelText: 'connect.ip'.tr(), hintText: '192.168.1.2'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextField(
                        controller: _portCtrl,
                        keyboardType: TextInputType.number,
                        decoration: InputDecoration(labelText: 'connect.port'.tr(), hintText: 'connect.portHint'.tr()),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _codeCtrl,
                  keyboardType: TextInputType.number,
                  maxLength: 6,
                  decoration: InputDecoration(
                    labelText: 'connect.assistCode'.tr(),
                    helperText: 'connect.assistHint'.tr(),
                    helperMaxLines: 2,
                    counterText: '',
                  ),
                ),
                const SizedBox(height: 10),
                FilledButton.icon(
                  onPressed: _manualBusy ? null : _connectManual,
                  icon: _manualBusy
                      ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                      : const Icon(Icons.link_rounded),
                  label: Text('connect.connect'.tr()),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),

          // ==== الخوادم الموثوقة (SQLite) ====
          if (servers.isNotEmpty) ...[
            Row(
              children: [
                Text('connect.trustedServers'.tr(),
                    style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                const Spacer(),
                Text('${servers.length}', style: TextStyle(color: cs.onSurface.withOpacity(.6))),
              ],
            ),
            const SizedBox(height: 8),
            for (final s in servers)
              Card(
                child: ListTile(
                  leading: Icon(
                    s.isLastUsed ? Icons.verified_rounded : Icons.dns_rounded,
                    color: s.isLastUsed ? cs.primary : null,
                  ),
                  title: Text(s.name, style: const TextStyle(fontWeight: FontWeight.w700)),
                  subtitle: Text('${s.serverKey} · ${'connect.pairedAt'.tr()}: ${_fmt(s.pairedAt)}'),
                  trailing: Wrap(spacing: 4, children: [
                    IconButton(
                      tooltip: 'connect.use'.tr(),
                      icon: const Icon(Icons.swap_horiz_rounded),
                      onPressed: connModel.isOnline
                          ? null
                          : () => ref.read(connectionProvider.notifier).switchTo(s),
                    ),
                    IconButton(
                      tooltip: 'connect.forget'.tr(),
                      icon: Icon(Icons.delete_outline_rounded, color: cs.error),
                      onPressed: () => ref.read(connectionProvider.notifier).disconnect(forgetRow: false).then(
                            (_) => ref.read(nexusDbProvider).forget(s.id).then(
                                  (_) => ref.invalidate(trustedServersProvider),
                                ),
                          ),
                    ),
                  ]),
                ),
              ),
          ],
        ],
      ),
    );
  }

  String _fmt(DateTime d) => '${d.year}/${d.month.toString().padLeft(2, '0')}/${d.day.toString().padLeft(2, '0')}';
}

// ---------------------------------------------------------------------------
// FA-7 — مؤشر حالة التحكم عن بعد (البند 6): «التحكم مفعّل من: [جهاز]» + قطع فوري
// يظهر أعلى الشاشة الرئيسية طوال مدة الجلسة النشطة.
// ---------------------------------------------------------------------------

class _CtlActiveBanner extends ConsumerWidget {
  const _CtlActiveBanner();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final ctl = ref.watch(controlControllerProvider);
    if (!ctl.isActive) return const SizedBox.shrink();
    final cs = Theme.of(context).colorScheme;

    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: cs.errorContainer,
          borderRadius: BorderRadius.circular(12),
        ),
        child: Row(
          children: [
            Icon(Icons.touch_app_rounded, color: cs.onErrorContainer),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                'ctl.activeFrom'.tr(args: [ctl.session.name.isEmpty ? 'PC' : ctl.session.name]),
                style: TextStyle(color: cs.onErrorContainer, fontWeight: FontWeight.w700, fontSize: 13),
              ),
            ),
            const SizedBox(width: 8),
            FilledButton.tonal(
              style: FilledButton.styleFrom(
                visualDensity: VisualDensity.compact,
                backgroundColor: cs.error,
                foregroundColor: cs.onError,
              ),
              onPressed: () => ref.read(controlControllerProvider.notifier).stopNow(),
              child: Text('ctl.cutNow'.tr()),
            ),
          ],
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// شريط الحالة العلوي
// ---------------------------------------------------------------------------

class _StatusBanner extends ConsumerWidget {
  final ConnectionStateModel model;
  final AgentLinkState agentState;
  const _StatusBanner({required this.model, required this.agentState});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final cs = Theme.of(context).colorScheme;
    final (Color bg, Color fg, String label, IconData icon) = switch (agentState) {
      AgentLinkState.online => (cs.primary, cs.onPrimary, 'status.online'.tr(), Icons.check_circle_rounded),
      AgentLinkState.connecting || AgentLinkState.reconnecting => (
          Colors.orange.shade700, Colors.white, 'status.reconnecting'.tr(), Icons.sync_rounded
        ),
      AgentLinkState.offline => (Colors.red.shade700, Colors.white, 'status.offline'.tr(), Icons.error_rounded),
      AgentLinkState.stopped => (
          Theme.of(context).colorScheme.secondary,
          Theme.of(context).colorScheme.onSecondary,
          'status.offline'.tr(),
          Icons.lan_outlined
        ),
    };

    return AnimatedContainer(
      duration: const Duration(milliseconds: 250),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          Icon(icon, color: fg),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label,
                    style: TextStyle(color: fg, fontWeight: FontWeight.w800, fontSize: 14)),
                const SizedBox(height: 2),
                Text(
                  model.serverName != null
                      ? '${model.serverName} · ${model.endpoint?.key ?? ''}${model.rttMs != null ? ' · ${model.rttMs}ms' : ''}'
                      : 'app.tagline'.tr(),
                  style: TextStyle(color: fg.withOpacity(.85), fontSize: 12),
                  maxLines: 1, overflow: TextOverflow.ellipsis,
                ),
              ],
            ),
          ),
          if (model.isOnline)
            TextButton(
              onPressed: () => ref.read(connectionProvider.notifier).disconnect(),
              style: TextButton.styleFrom(foregroundColor: fg),
              child: Text('connect.disconnect'.tr()),
            ),
        ],
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// بطاقة قسم
// ---------------------------------------------------------------------------

class _SectionCard extends StatelessWidget {
  final String title;
  final IconData icon;
  final Widget child;
  const _SectionCard({required this.title, required this.icon, required this.child});

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(icon, size: 18, color: cs.primary),
                const SizedBox(width: 8),
                Text(title, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
              ],
            ),
            const SizedBox(height: 10),
            child,
          ],
        ),
      ),
    );
  }
}
