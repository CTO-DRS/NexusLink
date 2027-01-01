//! الإطار الثنائي (26 بايت ترويسة، big-endian) — nexuswire-v1 §1.
use crate::{CHANNEL_SLACK_BYTES, CONTROL, HEADER_BYTES, MAX_PAYLOAD, SESSION_ID_BYTES, VERSION};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum FrameType {
    Hello = 1, Welcome = 2, Resume = 3, Msg = 4, Ack = 5, Ping = 6,
    Pong = 7, Error = 8, Close = 9, Join = 10, Joined = 11, Leave = 12,
}

impl FrameType {
    pub fn from_u8(v: u8) -> Option<Self> {
        use FrameType::*;
        Some(match v {
            1 => Hello, 2 => Welcome, 3 => Resume, 4 => Msg, 5 => Ack, 6 => Ping,
            7 => Pong, 8 => Error, 9 => Close, 10 => Join, 11 => Joined, 12 => Leave,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Channel {
    pub id: u8,
    pub name: &'static str,
    pub max_bytes: u32,
    pub rate_per_sec: u32,
    pub burst: u32,
}

pub const CHANNELS: [Channel; 7] = [
    Channel { id: 1, name: "comms", max_bytes: 1_000_000, rate_per_sec: 120, burst: 240 },
    Channel { id: 2, name: "remote", max_bytes: 1_000_000, rate_per_sec: 600, burst: 1200 },
    Channel { id: 3, name: "media", max_bytes: 4_500_000, rate_per_sec: 300, burst: 600 },
    Channel { id: 4, name: "guard", max_bytes: 4_500_000, rate_per_sec: 120, burst: 240 },
    Channel { id: 5, name: "prod", max_bytes: 4_500_000, rate_per_sec: 120, burst: 240 },
    Channel { id: 6, name: "automation", max_bytes: 1_000_000, rate_per_sec: 120, burst: 240 },
    Channel { id: 7, name: "security", max_bytes: 3_000_000, rate_per_sec: 300, burst: 600 },
];

impl Channel {
    pub fn by_id(id: u8) -> Option<&'static Channel> { CHANNELS.iter().find(|c| c.id == id) }
    pub fn by_name(name: &str) -> Option<&'static Channel> { CHANNELS.iter().find(|c| c.name == name) }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Frame {
    pub frame_type: FrameType,
    pub channel: u8,
    pub flags: u8,
    pub seq: u32,
    pub ack: u32,
    pub session: [u8; SESSION_ID_BYTES],
    pub payload: Vec<u8>,
}

/// أخطاء الفك بترتيب المواصفة §1.3 (أول شرط يفشل يحسم).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DecodeError { TooShort, BadMagic, BadVersion, BadType, BadChannel, TooLarge, Truncated, Trailing }

impl DecodeError {
    /// الاسم على السلك/في المتجهات — مطابق لتنفيذ TypeScript حرفيًا.
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::TooShort => "too-short", Self::BadMagic => "bad-magic",
            Self::BadVersion => "bad-version", Self::BadType => "bad-type",
            Self::BadChannel => "bad-channel", Self::TooLarge => "too-large",
            Self::Truncated => "truncated", Self::Trailing => "trailing",
        }
    }
}

/// ترويسة فقط بطول حمولة معلن.
pub fn header(t: FrameType, channel: u8, flags: u8, seq: u32, ack: u32,
    session: &[u8; SESSION_ID_BYTES], payload_len: u32) -> Result<[u8; HEADER_BYTES], DecodeError> {
    if payload_len > MAX_PAYLOAD { return Err(DecodeError::TooLarge); }
    let mut h = [0u8; HEADER_BYTES];
    h[0] = 0x4e; h[1] = 0x57; h[2] = VERSION; h[3] = t as u8; h[4] = channel; h[5] = flags;
    h[6..10].copy_from_slice(&seq.to_be_bytes());
    h[10..14].copy_from_slice(&ack.to_be_bytes());
    h[14..22].copy_from_slice(session);
    h[22..26].copy_from_slice(&payload_len.to_be_bytes());
    Ok(h)
}

pub fn encode(f: &Frame) -> Result<Vec<u8>, DecodeError> {
    let len = u32::try_from(f.payload.len()).map_err(|_| DecodeError::TooLarge)?;
    let h = header(f.frame_type, f.channel, f.flags, f.seq, f.ack, &f.session, len)?;
    let mut out = Vec::with_capacity(HEADER_BYTES + f.payload.len());
    out.extend_from_slice(&h);
    out.extend_from_slice(&f.payload);
    Ok(out)
}

fn be32(b: &[u8]) -> u32 { u32::from_be_bytes([b[0], b[1], b[2], b[3]]) }

pub fn decode(raw: &[u8]) -> Result<Frame, DecodeError> {
    if raw.len() < HEADER_BYTES { return Err(DecodeError::TooShort); }
    if raw[0] != 0x4e || raw[1] != 0x57 { return Err(DecodeError::BadMagic); }
    if raw[2] != VERSION { return Err(DecodeError::BadVersion); }
    let frame_type = FrameType::from_u8(raw[3]).ok_or(DecodeError::BadType)?;
    let channel = raw[4];
    let def = Channel::by_id(channel);
    if channel != CONTROL && def.is_none() { return Err(DecodeError::BadChannel); }
    let len = be32(&raw[22..26]);
    if len > MAX_PAYLOAD { return Err(DecodeError::TooLarge); }
    if let Some(d) = def { if len > d.max_bytes + CHANNEL_SLACK_BYTES { return Err(DecodeError::TooLarge); } }
    let total = HEADER_BYTES + len as usize;
    if raw.len() < total { return Err(DecodeError::Truncated); }
    if raw.len() > total { return Err(DecodeError::Trailing); }
    let mut session = [0u8; SESSION_ID_BYTES];
    session.copy_from_slice(&raw[14..22]);
    Ok(Frame { frame_type, channel, flags: raw[5], seq: be32(&raw[6..10]), ack: be32(&raw[10..14]),
        session, payload: raw[HEADER_BYTES..].to_vec() })
}
