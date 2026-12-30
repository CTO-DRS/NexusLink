import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:nexuslink_mobile/core/protocol.dart';
import 'package:nexuslink_mobile/domain/models.dart';

Map<String, dynamic> _base() => {
      'v': NexusQr.version,
      'proto': NexusQr.proto,
      'host': '26.214.87.132',
      'port': 81,
      'secret': 'abc',
      'pair': 'tok',
    };

void main() {
  test('QR متعدد العناوين: البدائل مرتبة بلا تكرار للأساسي وبحد 4', () {
    final j = _base()
      ..['hosts'] = ['192.168.1.23', '26.214.87.132', '10.0.0.5', '192.168.1.23', '172.20.0.1', '100.64.0.2', '9.9.9.9'];
    final q = QrPayload.tryParse(jsonEncode(j))!;
    expect(q.host, '26.214.87.132');
    expect(q.altHosts, ['192.168.1.23', '10.0.0.5', '172.20.0.1', '100.64.0.2']);
    expect(q.pairToken, 'tok');
  });

  test('QR قديم بلا hosts ⇐ بلا بدائل', () {
    final q = QrPayload.tryParse(jsonEncode(_base()))!;
    expect(q.altHosts, isEmpty);
  });

  test('hosts بنوع خاطئ يُتجاهل', () {
    final q = QrPayload.tryParse(jsonEncode(_base()..['hosts'] = 'x'))!;
    expect(q.altHosts, isEmpty);
    final q2 = QrPayload.tryParse(jsonEncode(_base()..['hosts'] = [1, '', null, '10.0.0.9']))!;
    expect(q2.altHosts, ['10.0.0.9']);
  });

  test('بروتوكول آخر يُرفض', () {
    expect(QrPayload.tryParse(jsonEncode(_base()..['proto'] = 'X/9')), isNull);
  });
}
