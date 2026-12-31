import 'package:flutter_test/flutter_test.dart';
import 'package:nexuslink_mobile/core/protocol.dart';
import 'package:nexuslink_mobile/data/unified_socket.dart';

void main() {
  group('channelNameForPort — مرآة سجل الخادم §46', () {
    test('كل جسور الهاتف لها قناة منطقية', () {
      expect(channelNameForPort(NexusPorts.comms), 'comms');
      expect(channelNameForPort(NexusPorts.remote), 'remote');
      expect(channelNameForPort(NexusPorts.media), 'media');
      expect(channelNameForPort(NexusPorts.guard), 'guard');
      expect(channelNameForPort(NexusPorts.prod), 'prod');
      expect(channelNameForPort(NexusPorts.automation), 'automation');
      expect(channelNameForPort(NexusPorts.sec), 'security');
    });

    test('منفذ مجهول بلا قناة — يبقى على مساره القديم', () {
      expect(channelNameForPort(3012), isNull);
      expect(channelNameForPort(3000), isNull);
    });
  });

  group('encodeEnvelope', () {
    test('مغلف صالح يحمل القناة والحدث والوسائط كما هي', () {
      final payload = {'ct': 'ciphertext-base64', 'iv': 'nonce'};
      final env = encodeEnvelope('security', 'sec:frame', [payload]);
      expect(env, isNotNull);
      expect(env!['channel'], 'security');
      expect(env['event'], 'sec:frame');
      // الحمولة المشفرة تمر كما هي — لا فك ولا إعادة كتابة في الترحيل.
      expect(identical((env['args'] as List).first, payload), isTrue);
    });

    test('حدث محجوز chan:* مرفوض', () {
      expect(encodeEnvelope('guard', 'chan:join', []), isNull);
      expect(encodeEnvelope('guard', '', []), isNull);
    });

    test('أكثر من 8 وسائط مرفوض كما في الخادم', () {
      expect(encodeEnvelope('guard', 'dev:state', List.filled(9, 0)), isNull);
      expect(encodeEnvelope('guard', 'dev:state', List.filled(8, 0)), isNotNull);
    });
  });

  group('decodeEnvelope', () {
    test('مغلف وارد صالح يُفك بقناته وحدثه', () {
      final env = decodeEnvelope({
        'channel': 'prod',
        'event': 'clip:new',
        'args': [
          {'id': '1'}
        ],
      });
      expect(env, isNotNull);
      expect(env!.channel, 'prod');
      expect(env.event, 'clip:new');
      expect(env.args.length, 1);
    });

    test('قناة مجهولة أو حدث محجوز أو شكل فاسد = null', () {
      expect(decodeEnvelope({'channel': 'nope', 'event': 'x', 'args': []}), isNull);
      expect(decodeEnvelope({'channel': 'guard', 'event': 'chan:msg', 'args': []}), isNull);
      expect(decodeEnvelope({'channel': 'guard', 'event': 'dev:ring'}), isNull);
      expect(decodeEnvelope('نص'), isNull);
      expect(decodeEnvelope(null), isNull);
    });
  });

  group('EmitQueue — طابور ما قبل الجاهزية', () {
    test('يحتفظ بالترتيب وack ويفرغ مرة واحدة', () {
      final q = EmitQueue();
      var acked = false;
      q.add('guard:hello-phone', [
        {'name': 'phone'}
      ]);
      q.add('dev:state', [{}], (_) => acked = true);
      final items = q.drain();
      expect(items.map((e) => e.event), ['guard:hello-phone', 'dev:state']);
      items.last.ack?.call({'ok': true});
      expect(acked, isTrue);
      expect(q.drain(), isEmpty);
    });

    test('السقف 512 والفائض يُرفض لا يُخزَّن بلا حد', () {
      final q = EmitQueue();
      for (var i = 0; i < EmitQueue.cap; i++) {
        expect(q.add('prox:beacon', [i]), isTrue);
      }
      expect(q.add('prox:beacon', [999]), isFalse);
      expect(q.length, EmitQueue.cap);
    });
  });
}
