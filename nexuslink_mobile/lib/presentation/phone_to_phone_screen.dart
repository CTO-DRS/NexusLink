import 'dart:async';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:qr_flutter/qr_flutter.dart';

import '../state/transfer_providers.dart';

/// §51 — هاتف-لهاتف: مركز مصغر مؤقت عبر Wi-Fi Direct بلا كمبيوتر.
/// مضيف يعرض رمزاً وQR ويوافق على الضيف بعينه؛ ضيف يكتشف ويدخل الرمز.
/// لا ملف ولا حافظة ولا تحكم قبل موافقة الطرفين.
class PhoneToPhoneScreen extends ConsumerStatefulWidget {
  const PhoneToPhoneScreen({super.key});

  @override
  ConsumerState<PhoneToPhoneScreen> createState() =>
      _PhoneToPhoneScreenState();
}

class _PhoneToPhoneScreenState extends ConsumerState<PhoneToPhoneScreen> {
  Map<String, dynamic> _status = const {};
  final _code = TextEditingController();
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    _refresh();
    _poll = Timer.periodic(const Duration(seconds: 2), (_) => _refresh());
  }

  @override
  void dispose() {
    _poll?.cancel();
    _code.dispose();
    super.dispose();
  }

  Future<void> _refresh() async {
    final s = await ref.read(nativeBridgeProvider).p2pStatus();
    if (mounted) setState(() => _status = s);
  }

  Future<void> _act(Future<Map<String, dynamic>> future) async {
    final s = await future;
    if (mounted) setState(() => _status = s);
  }

  String get _phase => '${_status['phase'] ?? 'idle'}';

  String get _phaseText => switch (_phase) {
        'hosting' => 'بانتظار ضيف يدخل الرمز',
        'joining' => 'جارٍ الاتصال بالمضيف',
        'awaitingLocalApproval' =>
          'وصل ضيف: ${_status['peer'] ?? ''} — وافق أو ارفض',
        'awaitingPeerApproval' => 'بانتظار موافقة المضيف',
        'active' => 'جلسة نشطة مع ${_status['peer'] ?? ''}',
        'expired' => 'انتهت الجلسة ونُظّفت',
        'closed' => 'أُغلقت الجلسة',
        _ => 'لا جلسة',
      };

  @override
  Widget build(BuildContext context) {
    final bridge = ref.read(nativeBridgeProvider);
    final peers = (_status['peers'] as List?) ?? const [];
    final active = _phase == 'active';
    return Scaffold(
      appBar: AppBar(title: const Text('هاتف لهاتف')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(_phaseText, style: Theme.of(context).textTheme.titleMedium),
          if (_status['error'] != null)
            Text('خطأ: ${_status['error']}',
                style: TextStyle(color: Theme.of(context).colorScheme.error)),
          const SizedBox(height: 16),
          if (_status['code'] != null) ...[
            Text('رمز الاقتران: ${_status['code']}',
                style: Theme.of(context).textTheme.headlineMedium),
            if (_status['qr'] != null)
              Center(
                child: QrImageView(
                  data: '${_status['qr']}',
                  size: 180,
                  backgroundColor: Colors.white,
                ),
              ),
            const Text('الرمز يعيش 5 دقائق. لا جلسة قبل موافقتك على الضيف.'),
            const SizedBox(height: 16),
          ],
          if (_phase == 'awaitingLocalApproval')
            Row(
              children: [
                Expanded(
                  child: FilledButton(
                    onPressed: () => _act(bridge.p2pApprove()),
                    child: const Text('أوافق على هذا الضيف'),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: OutlinedButton(
                    onPressed: () => _act(bridge.p2pReject()),
                    child: const Text('ارفض'),
                  ),
                ),
              ],
            ),
          const SizedBox(height: 16),
          FilledButton.tonal(
            onPressed: () => _act(bridge.p2pStartHost()),
            child: const Text('أنا المضيف: أنشئ مجموعة ورمزاً'),
          ),
          const SizedBox(height: 12),
          OutlinedButton(
            onPressed: () => _act(bridge.p2pDiscover()),
            child: const Text('ابحث عن مضيف قريب'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _code,
            keyboardType: TextInputType.number,
            maxLength: 6,
            decoration: const InputDecoration(
              labelText: 'رمز الاقتران من المضيف',
              border: OutlineInputBorder(),
            ),
          ),
          for (final peer in peers.whereType<Map>())
            ListTile(
              leading: const Icon(Icons.phone_android_rounded),
              title: Text('${peer['name'] ?? ''}'),
              subtitle: Text('${peer['address'] ?? ''}'),
              trailing: FilledButton(
                onPressed: () => _act(bridge.p2pJoin(
                    '${peer['address']}', _code.text.trim())),
                child: const Text('انضم'),
              ),
            ),
          const SizedBox(height: 16),
          if (active) ...[
            FilledButton(
              onPressed: () async {
                final picked = await FilePicker.platform.pickFiles();
                final path = picked?.files.single.path;
                if (path != null) await _act(bridge.p2pSendFile(path));
              },
              child: const Text('أرسل ملفاً (حتى 512MB)'),
            ),
            const SizedBox(height: 12),
            OutlinedButton(
              onPressed: () => _act(bridge.p2pSendClipboard()),
              child: const Text('أرسل الحافظة النصية (الحساس محجوب)'),
            ),
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              children: [
                for (final (action, label) in const [
                  ('back', 'رجوع'),
                  ('home', 'رئيسية'),
                  ('recents', 'حديثة'),
                  ('notifications', 'إشعارات'),
                ])
                  ActionChip(
                    label: Text(label),
                    onPressed: () => _act(bridge.p2pControl(action)),
                  ),
              ],
            ),
            const SizedBox(height: 12),
          ],
          OutlinedButton(
            onPressed: () => _act(bridge.p2pStop()),
            child: const Text('إيقاف وتنظيف الجلسة'),
          ),
          const SizedBox(height: 16),
          const Text(
            'حدود: Wi-Fi Direct قد يقطع Wi-Fi العادي أثناء الجلسة، '
            'ويحتاج إذن أجهزة قريبة. الجلسة 30 دقيقة كحد أقصى '
            'وتنتهي بعد 5 دقائق خمول، ثم تُحذف المفاتيح والمجموعة.',
          ),
        ],
      ),
    );
  }
}
