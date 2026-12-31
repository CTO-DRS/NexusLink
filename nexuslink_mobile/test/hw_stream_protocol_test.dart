import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:nexuslink_mobile/data/hw_stream_protocol.dart';

void main() {
  final key = Uint8List.fromList([1, 2, 3, 4, 5, 6, 7, 8]);

  test('تجزئة وإعادة تجميع بترتيب معكوس', () {
    final data = Uint8List.fromList(List.generate(50000, (i) => (i * 7) & 0xFF));
    final pkts = HwStreamProtocol.packetize(
      codec: HwStreamProtocol.codecH264,
      flags: HwStreamProtocol.flagKeyframe,
      frameId: 10, ptsUs: 123456, captureTsMs: 1000,
      sessionKey: key, frame: data,
    );
    expect(pkts.length, 46);
    final r = HwReassembler();
    Uint8List? done;
    for (final raw in pkts.reversed) {
      done = r.push(HwStreamProtocol.parse(raw)!) ?? done;
    }
    expect(done, data);
    expect(r.completed, 1);
  });

  test('فقد قطعة لا يكمل، وأحدث مكتمل يسقط القديم', () {
    final r = HwReassembler();
    final lost = HwStreamProtocol.packetize(
      codec: 1, flags: 0, frameId: 12, ptsUs: 0, captureTsMs: 0,
      sessionKey: key, frame: Uint8List(3000),
    );
    for (final raw in lost.take(lost.length - 1)) {
      expect(r.push(HwStreamProtocol.parse(raw)!), isNull);
    }
    final newer = HwStreamProtocol.packetize(
      codec: 1, flags: 1, frameId: 13, ptsUs: 0, captureTsMs: 0,
      sessionKey: key, frame: Uint8List(500),
    );
    expect(r.push(HwStreamProtocol.parse(newer.single)!), isNotNull);
    expect(r.droppedStale, greaterThanOrEqualTo(1));
    expect(r.push(HwStreamProtocol.parse(lost.last)!), isNull);
  });

  test('تكرار يعد ولا يكمل مرتين', () {
    final r = HwReassembler();
    final pkts = HwStreamProtocol.packetize(
      codec: 2, flags: 0, frameId: 11, ptsUs: 0, captureTsMs: 0,
      sessionKey: key, frame: Uint8List(2500),
    );
    var completions = 0;
    for (final raw in pkts) {
      if (r.push(HwStreamProtocol.parse(raw)!) != null) completions++;
      if (r.push(HwStreamProtocol.parse(raw)!) != null) completions++;
    }
    expect(completions, 1);
    expect(r.duplicates, greaterThanOrEqualTo(2));
  });

  test('فاسد وحدود وكمون', () {
    final good = HwStreamProtocol.packetize(
      codec: 1, flags: 0, frameId: 1, ptsUs: 0, captureTsMs: 0,
      sessionKey: key, frame: Uint8List.fromList([1, 2, 3]),
    ).single;
    final bad = Uint8List.fromList(good)..[0] = 0;
    expect(HwStreamProtocol.parse(bad), isNull);
    expect(HwStreamProtocol.parse(Uint8List.sublistView(good, 0, 10)), isNull);
    expect(
      HwStreamProtocol.packetize(
        codec: 1, flags: 0, frameId: 1, ptsUs: 0, captureTsMs: 0,
        sessionKey: key, frame: Uint8List(0),
      ),
      isEmpty,
    );
    expect(HwStreamProtocol.latencyMs(1000, 1012), 12);
    expect(HwStreamProtocol.latencyMs(1000, 121000), isNull);
  });
}
