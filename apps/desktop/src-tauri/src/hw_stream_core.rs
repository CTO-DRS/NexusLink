// NexusLink — نواة بروتوكول بث الشاشة العتادي (عقد §47)
// إطارات H.264/HEVC (Annex B) وصوت من MediaCodec في الهاتف، مجزأة على
// UDP منخفض التأخير. نقي بلا I/O: يُضمَّن في hw_stream.rs وفي محرك
// التحقق scripts/hw-stream-verify — مصدر واحد للمنطق. مرآة Kotlin في
// HwStreamEncoder.kt (نفس التخطيط حرفيًا).
//
// رأس 36B big-endian:
//   [0..2) magic 0x4E48 "NH" · [2] version=1 · [3] codec
//   [4] flags (bit0 مفتاحي · bit1 إعدادات SPS/PPS · bit2 صوت)
//   [5] محجوز · [6..10) frame_id u32 · [10..12) chunk_idx u16
//   [12..14) chunk_count u16 · [14..22) pts_us u64
//   [22..26) capture_ts_ms u32 (epoch مقتطعة — قياس كمون)
//   [26..28) payload_len u16 · [28..36) session_key 8B
// الحمولة مشفرة AES-256-GCM عند المرسل (مفتاح جلسة SecChannel)؛
// النواة تعاملها معتمة ولا تفكها — الفك في طبقة الاستقبال بالمفتاح.
use std::collections::BTreeMap;

pub const MAGIC: u16 = 0x4E48;
pub const VERSION: u8 = 1;
pub const HEADER_LEN: usize = 36;
pub const MAX_PAYLOAD: usize = 1100;
pub const MAX_DATAGRAM: usize = HEADER_LEN + MAX_PAYLOAD;
pub const MAX_FRAME_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_CHUNKS: u16 = 4096;
pub const MAX_IN_FLIGHT: usize = 4;

pub const CODEC_H264: u8 = 1;
pub const CODEC_HEVC: u8 = 2;
pub const CODEC_AAC: u8 = 3;

pub const FLAG_KEYFRAME: u8 = 0x01;
pub const FLAG_CONFIG: u8 = 0x02;
pub const FLAG_AUDIO: u8 = 0x04;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ParseError {
    TooShort, TooLong, BadMagic, BadVersion, BadCodec, BadChunk, BadLength,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Packet {
    pub codec: u8, pub flags: u8, pub frame_id: u32,
    pub chunk_idx: u16, pub chunk_count: u16,
    pub pts_us: u64, pub capture_ts_ms: u32,
    pub session_key: [u8; 8], pub payload: Vec<u8>,
}

pub fn encode(p: &Packet) -> Option<Vec<u8>> {
    if p.payload.len() > MAX_PAYLOAD || p.chunk_count == 0
        || p.chunk_count > MAX_CHUNKS || p.chunk_idx >= p.chunk_count
        || !matches!(p.codec, CODEC_H264 | CODEC_HEVC | CODEC_AAC) {
        return None;
    }
    let mut out = Vec::with_capacity(HEADER_LEN + p.payload.len());
    out.extend_from_slice(&MAGIC.to_be_bytes());
    out.push(VERSION); out.push(p.codec); out.push(p.flags); out.push(0);
    out.extend_from_slice(&p.frame_id.to_be_bytes());
    out.extend_from_slice(&p.chunk_idx.to_be_bytes());
    out.extend_from_slice(&p.chunk_count.to_be_bytes());
    out.extend_from_slice(&p.pts_us.to_be_bytes());
    out.extend_from_slice(&p.capture_ts_ms.to_be_bytes());
    out.extend_from_slice(&(p.payload.len() as u16).to_be_bytes());
    out.extend_from_slice(&p.session_key);
    out.extend_from_slice(&p.payload);
    Some(out)
}

pub fn parse(buf: &[u8]) -> Result<Packet, ParseError> {
    if buf.len() < HEADER_LEN { return Err(ParseError::TooShort); }
    if buf.len() > MAX_DATAGRAM { return Err(ParseError::TooLong); }
    if u16::from_be_bytes([buf[0], buf[1]]) != MAGIC { return Err(ParseError::BadMagic); }
    if buf[2] != VERSION { return Err(ParseError::BadVersion); }
    let codec = buf[3];
    if !matches!(codec, CODEC_H264 | CODEC_HEVC | CODEC_AAC) { return Err(ParseError::BadCodec); }
    let chunk_idx = u16::from_be_bytes([buf[10], buf[11]]);
    let chunk_count = u16::from_be_bytes([buf[12], buf[13]]);
    if chunk_count == 0 || chunk_count > MAX_CHUNKS || chunk_idx >= chunk_count {
        return Err(ParseError::BadChunk);
    }
    let payload_len = u16::from_be_bytes([buf[26], buf[27]]) as usize;
    if payload_len > MAX_PAYLOAD || HEADER_LEN + payload_len != buf.len() {
        return Err(ParseError::BadLength);
    }
    let mut session_key = [0u8; 8];
    session_key.copy_from_slice(&buf[28..36]);
    Ok(Packet {
        codec, flags: buf[4],
        frame_id: u32::from_be_bytes([buf[6], buf[7], buf[8], buf[9]]),
        chunk_idx, chunk_count,
        pts_us: u64::from_be_bytes(buf[14..22].try_into().unwrap()),
        capture_ts_ms: u32::from_be_bytes([buf[22], buf[23], buf[24], buf[25]]),
        session_key, payload: buf[HEADER_LEN..].to_vec(),
    })
}

/// تجزئة إطار كامل إلى حزم جاهزة للإرسال (فارغة إن تجاوز السقف).
pub fn packetize(codec: u8, flags: u8, frame_id: u32, pts_us: u64,
                 capture_ts_ms: u32, session_key: [u8; 8], frame: &[u8]) -> Vec<Vec<u8>> {
    if frame.is_empty() || frame.len() > MAX_FRAME_BYTES { return Vec::new(); }
    let count = frame.len().div_ceil(MAX_PAYLOAD);
    if count > MAX_CHUNKS as usize { return Vec::new(); }
    frame.chunks(MAX_PAYLOAD).enumerate().filter_map(|(i, c)| encode(&Packet {
        codec, flags, frame_id, chunk_idx: i as u16, chunk_count: count as u16,
        pts_us, capture_ts_ms, session_key, payload: c.to_vec(),
    })).collect()
}

/// مقارنة تسلسلية u32 (wrap-safe): a أحدث من b؟
fn newer(a: u32, b: u32) -> bool { (a.wrapping_sub(b) as i32) > 0 }

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompletedFrame {
    pub codec: u8, pub flags: u8, pub frame_id: u32,
    pub pts_us: u64, pub capture_ts_ms: u32, pub data: Vec<u8>,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Stats {
    pub rx: u64, pub duplicates: u64, pub completed: u64,
    pub dropped_stale: u64, pub dropped_incomplete: u64,
    pub dropped_oversize: u64, pub reordered: u64,
}

struct Partial {
    codec: u8, flags: u8, pts_us: u64, capture_ts_ms: u32,
    chunk_count: u16, chunks: BTreeMap<u16, Vec<u8>>, bytes: usize,
}

/// مجمّع إطارات: إعادة ترتيب داخل الإطار، إسقاط الأقدم من أحدث مكتمل
/// (دلالة حية: القديم لا يُعرض)، سقف إطارات جارية، تكرار يُعدّ ويُهمل.
#[derive(Default)]
pub struct Reassembler {
    partials: BTreeMap<u32, Partial>,
    last_completed: Option<u32>,
    highest_seen: Option<u32>,
    pub stats: Stats,
}

impl Reassembler {
    pub fn new() -> Self { Self::default() }

    pub fn push(&mut self, p: Packet) -> Option<CompletedFrame> {
        self.stats.rx += 1;
        if let Some(last) = self.last_completed {
            if p.frame_id == last || newer(last, p.frame_id) {
                self.stats.dropped_stale += 1;
                return None;
            }
        }
        match self.highest_seen {
            Some(h) if newer(h, p.frame_id) => self.stats.reordered += 1,
            _ => self.highest_seen = Some(p.frame_id),
        }
        let entry = self.partials.entry(p.frame_id).or_insert_with(|| Partial {
            codec: p.codec, flags: p.flags, pts_us: p.pts_us,
            capture_ts_ms: p.capture_ts_ms, chunk_count: p.chunk_count,
            chunks: BTreeMap::new(), bytes: 0,
        });
        // chunk_count متناقض لنفس الإطار = حزمة فاسدة/مختلطة: إسقاط الإطار
        if entry.chunk_count != p.chunk_count || entry.codec != p.codec {
            self.partials.remove(&p.frame_id);
            self.stats.dropped_incomplete += 1;
            return None;
        }
        if entry.chunks.contains_key(&p.chunk_idx) {
            self.stats.duplicates += 1;
            return None;
        }
        entry.bytes += p.payload.len();
        if entry.bytes > MAX_FRAME_BYTES {
            self.partials.remove(&p.frame_id);
            self.stats.dropped_oversize += 1;
            return None;
        }
        // إعادة ترتيب داخل الإطار: قطعة أصغر من أكبر قطعة وصلت لنفس الإطار
        if entry.chunks.last_key_value().map_or(false, |(k, _)| *k > p.chunk_idx) {
            self.stats.reordered += 1;
        }
        entry.chunks.insert(p.chunk_idx, p.payload);
        // سقف الجاري: إسقاط الأقدم (الأصغر تسلسليًا) عند التجاوز
        while self.partials.len() > MAX_IN_FLIGHT {
            let oldest = *self.partials.keys()
                .min_by(|a, b| {
                    if newer(**a, **b) { std::cmp::Ordering::Greater }
                    else if newer(**b, **a) { std::cmp::Ordering::Less }
                    else { std::cmp::Ordering::Equal }
                }).unwrap();
            if oldest == p.frame_id { break; }
            self.partials.remove(&oldest);
            self.stats.dropped_incomplete += 1;
        }
        let done = self.partials.get(&p.frame_id)
            .map(|e| e.chunks.len() == e.chunk_count as usize).unwrap_or(false);
        if !done { return None; }
        let e = self.partials.remove(&p.frame_id).unwrap();
        // كل ما هو أقدم من المكتمل الآن قديم لا يُعرض
        let stale: Vec<u32> = self.partials.keys().copied()
            .filter(|id| newer(p.frame_id, *id)).collect();
        for id in stale {
            self.partials.remove(&id);
            self.stats.dropped_stale += 1;
        }
        self.last_completed = Some(p.frame_id);
        self.stats.completed += 1;
        let mut data = Vec::with_capacity(e.bytes);
        for (_, c) in e.chunks { data.extend_from_slice(&c); }
        Some(CompletedFrame {
            codec: e.codec, flags: e.flags, frame_id: p.frame_id,
            pts_us: e.pts_us, capture_ts_ms: e.capture_ts_ms, data,
        })
    }

    /// كمون عينة واحدة: زمن الاستقبال ناقص طابع الالتقاط (ms epoch
    /// مقتطعة u32 — فرق wrap-safe). فوق 60ث = انحراف ساعة، تُهمل.
    pub fn latency_ms(capture_ts_ms: u32, now_ms: u32) -> Option<u32> {
        let d = now_ms.wrapping_sub(capture_ts_ms);
        if d > 60_000 { None } else { Some(d) }
    }
}
