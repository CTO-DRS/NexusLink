import 'dart:typed_data';

/// مرآة Dart لبروتوكول بث الشاشة العتادي (عقد §47) — نفس تخطيط
/// hw_stream_core.rs وHwStreamEncoder.kt حرفيًا: رأس 36B big-endian،
/// حمولة قصوى 1100B، إطارات مجزأة مرقمة. الحمولة مشفرة AES-256-GCM
/// عند المرسل الأصلي؛ هنا ترميز/فك وتجميع فقط للاختبار والقياس.
class HwStreamProtocol {
  static const int magic = 0x4E48;
  static const int version = 1;
  static const int headerLen = 36;
  static const int maxPayload = 1100;
  static const int maxFrameBytes = 4 * 1024 * 1024;
  static const int codecH264 = 1;
  static const int codecHevc = 2;
  static const int codecAac = 3;
  static const int flagKeyframe = 0x01;
  static const int flagConfig = 0x02;
  static const int flagAudio = 0x04;

  static List<Uint8List> packetize({
    required int codec,
    required int flags,
    required int frameId,
    required int ptsUs,
    required int captureTsMs,
    required Uint8List sessionKey,
    required Uint8List frame,
  }) {
    if (frame.isEmpty || frame.length > maxFrameBytes || sessionKey.length != 8) {
      return const [];
    }
    final count = (frame.length + maxPayload - 1) ~/ maxPayload;
    if (count > 4096) return const [];
    return List.generate(count, (i) {
      final start = i * maxPayload;
      final end = start + maxPayload > frame.length ? frame.length : start + maxPayload;
      final payload = Uint8List.sublistView(frame, start, end);
      final out = Uint8List(headerLen + payload.length);
      final bd = ByteData.view(out.buffer);
      bd.setUint16(0, magic);
      bd.setUint8(2, version);
      bd.setUint8(3, codec);
      bd.setUint8(4, flags);
      bd.setUint32(6, frameId & 0xFFFFFFFF);
      bd.setUint16(10, i);
      bd.setUint16(12, count);
      bd.setUint64(14, ptsUs);
      bd.setUint32(22, captureTsMs & 0xFFFFFFFF);
      bd.setUint16(26, payload.length);
      out.setRange(28, 36, sessionKey);
      out.setRange(headerLen, out.length, payload);
      return out;
    });
  }

  static HwPacket? parse(Uint8List buf) {
    if (buf.length < headerLen || buf.length > headerLen + maxPayload) return null;
    final bd = ByteData.sublistView(buf);
    if (bd.getUint16(0) != magic || bd.getUint8(2) != version) return null;
    final codec = bd.getUint8(3);
    if (codec < 1 || codec > 3) return null;
    final idx = bd.getUint16(10);
    final count = bd.getUint16(12);
    if (count == 0 || count > 4096 || idx >= count) return null;
    final len = bd.getUint16(26);
    if (len > maxPayload || headerLen + len != buf.length) return null;
    return HwPacket(
      codec: codec,
      flags: bd.getUint8(4),
      frameId: bd.getUint32(6),
      chunkIdx: idx,
      chunkCount: count,
      ptsUs: bd.getUint64(14),
      captureTsMs: bd.getUint32(22),
      sessionKey: Uint8List.sublistView(buf, 28, 36),
      payload: Uint8List.sublistView(buf, headerLen),
    );
  }

  /// كمون عينة: فرق wrap-safe، فوق 60ث انحراف ساعة يُهمل.
  static int? latencyMs(int captureTsMs, int nowMs) {
    final d = (nowMs - captureTsMs) & 0xFFFFFFFF;
    return d > 60000 ? null : d;
  }
}

class HwPacket {
  final int codec, flags, frameId, chunkIdx, chunkCount, ptsUs, captureTsMs;
  final Uint8List sessionKey, payload;
  const HwPacket({
    required this.codec, required this.flags, required this.frameId,
    required this.chunkIdx, required this.chunkCount, required this.ptsUs,
    required this.captureTsMs, required this.sessionKey, required this.payload,
  });
}

/// مجمّع إطارات بدلالة حية: القديم من أحدث مكتمل يُسقط، التكرار يُعدّ.
class HwReassembler {
  final Map<int, Map<int, Uint8List>> _partials = {};
  final Map<int, int> _counts = {};
  int? _lastCompleted;
  int rx = 0, duplicates = 0, completed = 0, droppedStale = 0;

  static bool _newer(int a, int b) {
    final d = (a - b) & 0xFFFFFFFF;
    return d != 0 && d < 0x80000000;
  }

  Uint8List? push(HwPacket p) {
    rx++;
    final last = _lastCompleted;
    if (last != null && (p.frameId == last || _newer(last, p.frameId))) {
      droppedStale++;
      return null;
    }
    final chunks = _partials.putIfAbsent(p.frameId, () => {});
    _counts[p.frameId] = p.chunkCount;
    if (chunks.containsKey(p.chunkIdx)) {
      duplicates++;
      return null;
    }
    chunks[p.chunkIdx] = p.payload;
    if (chunks.length != p.chunkCount) return null;
    _partials.remove(p.frameId);
    _counts.remove(p.frameId);
    final stale = _partials.keys.where((id) => _newer(p.frameId, id)).toList();
    for (final id in stale) {
      _partials.remove(id);
      _counts.remove(id);
      droppedStale++;
    }
    _lastCompleted = p.frameId;
    completed++;
    final out = BytesBuilder(copy: false);
    for (var i = 0; i < p.chunkCount; i++) {
      out.add(chunks[i]!);
    }
    return out.takeBytes();
  }
}
