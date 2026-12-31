import 'package:flutter_test/flutter_test.dart';
import 'package:nexuslink_mobile/domain/phone_to_phone_core.dart';

void main() {
  group('رمز الاقتران وQR', () {
    test('رمز صحيح وQR يرتد', () {
      expect(p2pCodeValid('123456'), isTrue);
      expect(p2pCodeValid('12345'), isFalse);
      expect(p2pCodeValid('12a456'), isFalse);
      final parsed = p2pParseQr(p2pQrPayload('123456', 'abcd1234ef'));
      expect(parsed?.code, '123456');
      expect(parsed?.fp, 'abcd1234ef');
      expect(p2pParseQr('https://example.com/?code=123456'), isNull);
      expect(p2pParseQr('nexuslink-p2p://join?code=123'), isNull);
    });
  });

  group('بوابة الموافقة', () {
    test('لا نشاط قبل موافقة الطرفين', () {
      final gate = P2pSessionGate();
      expect(gate.startHosting(0), isTrue);
      expect(gate.touch(1), isFalse);
      expect(gate.acceptCode('123456', '123456', 10), isTrue);
      expect(gate.isActive, isFalse);
      expect(gate.approvePeer(20), isTrue);
      expect(gate.isActive, isFalse); // موافقة المضيف لم تصدر بعد
      expect(gate.approveLocal(30), isTrue);
      expect(gate.isActive, isTrue);
      expect(gate.touch(40), isTrue);
    });

    test('ضيف: موافقته المحلية ثم موافقة المضيف', () {
      final gate = P2pSessionGate();
      expect(gate.startJoining(0), isTrue);
      expect(gate.approvePeer(5), isFalse); // ترتيب غير مشروع
      expect(gate.approveLocal(10), isTrue);
      expect(gate.isActive, isFalse);
      expect(gate.approvePeer(20), isTrue);
      expect(gate.isActive, isTrue);
    });

    test('رفض يغلق ولا يُحيى', () {
      final gate = P2pSessionGate()..startHosting(0);
      gate.acceptCode('123456', '123456', 1);
      expect(gate.reject(), isTrue);
      expect(gate.approveLocal(2), isFalse);
      expect(gate.isActive, isFalse);
    });

    test('رمز خاطئ يُعدّ وبعد السقف إغلاق', () {
      final gate = P2pSessionGate()..startHosting(0);
      for (var i = 0; i < P2pLimits.maxPairAttempts; i++) {
        expect(gate.acceptCode('123456', '000000', i), isFalse);
      }
      expect(gate.phase, P2pPhase.closed);
      expect(gate.acceptCode('123456', '123456', 99), isFalse);
    });

    test('رمز منتهي المهلة يُرفض', () {
      final gate = P2pSessionGate()..startHosting(0);
      expect(
        gate.acceptCode('123456', '123456', P2pLimits.codeTtlMs + 1),
        isFalse,
      );
      expect(gate.phase, P2pPhase.expired);
    });

    test('انتهاء جلسة وخمول', () {
      final gate = P2pSessionGate()..startHosting(0);
      gate.acceptCode('123456', '123456', 1);
      gate.approvePeer(2);
      gate.approveLocal(3);
      expect(gate.touch(3 + P2pLimits.idleTtlMs + 1), isFalse);
      expect(gate.phase, P2pPhase.expired);

      final gate2 = P2pSessionGate()..startJoining(0);
      gate2.approveLocal(1);
      gate2.approvePeer(2);
      var t = 2;
      while (t < P2pLimits.sessionTtlMs) {
        t += P2pLimits.idleTtlMs - 1;
        if (t > P2pLimits.sessionTtlMs + 2) break;
        gate2.touch(t);
      }
      expect(gate2.touch(P2pLimits.sessionTtlMs + 3), isFalse);
      expect(gate2.phase, P2pPhase.expired);
    });
  });

  group('الحدود', () {
    test('ملف وحافظة وتحكم', () {
      expect(p2pFileReject(0), 'empty-file');
      expect(p2pFileReject(P2pLimits.maxFileBytes + 1), 'file-too-large');
      expect(p2pFileReject(1024), isNull);
      expect(p2pClipReject('سر', sensitive: true), 'sensitive-clipboard');
      expect(p2pClipReject('', sensitive: false), 'empty-clipboard');
      expect(p2pClipReject('نص', sensitive: false), isNull);
      expect(p2pControlReject('back'), isNull);
      expect(p2pControlReject('wipe'), 'unknown-action');
    });

    test('معدل التحكم له سقف', () {
      final bucket = P2pRateBucket();
      for (var i = 0; i < P2pLimits.maxControlPerMinute; i++) {
        expect(bucket.allow(0), isTrue);
      }
      expect(bucket.allow(0), isFalse);
      expect(bucket.allow(60000), isTrue);
    });
  });
}
