//! nexus-core — النواة المملوكة لـ NexusLink (قرار D3-1).
//!
//! تنفيذ Rust لبروتوكول NexusWire v1 كما في `docs/nexuswire-v1.md`،
//! ومُلزم بمتجهات `spec/nexuswire/v1/vectors.json` (اختبار `tests/vectors.rs`).
//! بلا شبكة وبلا وقت تشغيل غير متزامن: منطق نقي يُربط بسطح المكتب
//! مباشرة وبأندرويد عبر JNI/FFI في المرحلة ٣.

pub mod crypto;
pub mod endpoint;
pub mod frame;
pub mod msg;
pub mod rate;
pub mod session;
#[cfg(feature = "jni")]
pub mod jni;

pub use crypto::{derive_key, open, resume_proof, seal, verify_resume_proof, Handshake, CryptoError};
pub use endpoint::Endpoint;
pub use frame::{decode, encode, header, Channel, DecodeError, Frame, FrameType, CHANNELS};
pub use msg::{decode_msg, encode_msg, MsgError};
pub use rate::RateBucket;
pub use session::{Inbound, SessionCore};

pub const VERSION: u8 = 1;
pub const HEADER_BYTES: usize = 26;
pub const MAX_PAYLOAD: u32 = 4_600_000;
pub const SESSION_ID_BYTES: usize = 8;
pub const REPLAY_CAP: usize = 256;
pub const REPLAY_CAP_BYTES: usize = 16 * 1024 * 1024;
pub const DEDUP_WINDOW: u32 = 1024;
pub const RESUME_TTL_MS: u64 = 5 * 60 * 1000;
pub const CHANNEL_SLACK_BYTES: u32 = 65_536;
pub const CONTROL: u8 = 0;
pub const FLAG_ACK_REQ: u8 = 1;
pub const FLAG_ENCRYPTED: u8 = 2;
