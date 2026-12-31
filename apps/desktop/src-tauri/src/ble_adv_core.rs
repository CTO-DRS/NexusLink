// §50 — نواة محوّل إعلان BLE لسطح المكتب: نقية بلا نظام تشغيل.
// الحمولة مرآة ble-beacon-core.ts وBleBeacon.kt حرفياً: نسخة وحقبة
// 15 دقيقة ومعرّف HMAC-SHA256(رمز الاقتران، نطاق+حقبة) أول 8 بايت.
// لا اسم ولا pcId ولا عنوان ولا موقع في الإعلان. الموافقة مغلقة
// افتراضياً، والإعلان يدور كل حقبة، والفشل يتراجع أُسياً بسقف،
// وغياب محوّل نظام خطأ صريح يسمّي المتطلب ولا يدّعي إيقاظاً.

use hmac::{Hmac, Mac};
use sha2::Sha256;

pub const SERVICE_UUID: &str = "6e657875-7300-4000-8000-6e6578757301";
/// بايتات UUID كما تُبث في الإعلان (little-endian لكل حقل، ترتيب BLE).
pub const SERVICE_UUID_LE: [u8; 16] = [
    0x01, 0x73, 0x75, 0x78, 0x65, 0x6e, 0x00, 0x80,
    0x00, 0x40, 0x00, 0x73, 0x75, 0x78, 0x65, 0x6e,
];
pub const EPOCH_MS: u64 = 15 * 60 * 1000;
pub const PAYLOAD_BYTES: usize = 13;
pub const MIN_TOKEN_LEN: usize = 16;
/// تراجع إعادة تشغيل المحوّل عند الفشل: 1s يتضاعف حتى 60s.
pub const BACKOFF_START_MS: u64 = 1_000;
pub const BACKOFF_CAP_MS: u64 = 60_000;
/// سقف محاولات إعادة التشغيل المتتالية قبل التوقف الصريح.
pub const MAX_RESTARTS: u32 = 8;

pub fn epoch_of(now_ms: u64) -> u64 {
    now_ms / EPOCH_MS
}

/// المعرّف الدوّار: HMAC-SHA256(رمز الاقتران، `nexuslink-ble-v1:<epoch>`).
pub fn rotating_id(pair_token: &str, epoch: u64) -> [u8; 8] {
    let mut mac = Hmac::<Sha256>::new_from_slice(pair_token.as_bytes())
        .expect("hmac accepts any key length");
    mac.update(format!("nexuslink-ble-v1:{epoch}").as_bytes());
    let out = mac.finalize().into_bytes();
    let mut id = [0u8; 8];
    id.copy_from_slice(&out[..8]);
    id
}

/// حمولة الإعلان لحقبة الآن — رمز قصير يُرفض قبل أي بناء.
pub fn build_payload(pair_token: &str, now_ms: u64) -> Result<[u8; PAYLOAD_BYTES], AdvError> {
    if pair_token.len() < MIN_TOKEN_LEN {
        return Err(AdvError::TokenTooShort);
    }
    let epoch = epoch_of(now_ms);
    let mut out = [0u8; PAYLOAD_BYTES];
    out[0] = 1;
    out[1..5].copy_from_slice(&(epoch as u32).to_be_bytes());
    out[5..].copy_from_slice(&rotating_id(pair_token, epoch));
    Ok(out)
}

/// تحقق صارم مرآة الهاتف: شكل وحقبة ±1 ومقارنة ثابتة الزمن.
/// الغريب والمعاد من حقبة أقدم والمعدَّل كلها false.
pub fn verify_payload(payload: &[u8], pair_token: &str, now_ms: u64) -> bool {
    if payload.len() != PAYLOAD_BYTES || payload[0] != 1 {
        return false;
    }
    if pair_token.len() < MIN_TOKEN_LEN {
        return false;
    }
    let epoch = u32::from_be_bytes([payload[1], payload[2], payload[3], payload[4]]) as u64;
    let now_epoch = epoch_of(now_ms);
    if epoch + 1 < now_epoch || epoch > now_epoch + 1 {
        return false;
    }
    let expected = rotating_id(pair_token, epoch);
    let mut diff = 0u8;
    for i in 0..8 {
        diff |= expected[i] ^ payload[5 + i];
    }
    diff == 0
}

/// ترميز AD مقسوماً ليناسب إعلاناً تقليدياً (31 بايت لكل جزء):
/// الإعلان أعلام + قائمة UUID خدمة 128 كاملة (21 بايت) فيطابق مرشح
/// هاتف §50، ورد المسح بيانات خدمة 128 (نوع 0x21: UUID ثم الحمولة،
/// 31 بايت بالضبط) فيقرأها الهاتف بمفتاح الخدمة نفسه. لا قصّ صامت
/// للحمولة أبداً؛ محوّل بلا رد مسح يحتاج إعلاناً ممتداً ويعلن ذلك.
pub fn encode_adv_data() -> Vec<u8> {
    let mut ad = Vec::with_capacity(21);
    ad.extend_from_slice(&[0x02, 0x01, 0x06]); // flags: LE general, no BR/EDR
    ad.push(17);
    ad.push(0x07); // complete list of 128-bit service UUIDs
    ad.extend_from_slice(&SERVICE_UUID_LE);
    ad
}

pub fn encode_scan_response(payload: &[u8; PAYLOAD_BYTES]) -> Vec<u8> {
    let mut ad = Vec::with_capacity(31);
    ad.push(1 + 16 + PAYLOAD_BYTES as u8);
    ad.push(0x21); // service data, 128-bit UUID
    ad.extend_from_slice(&SERVICE_UUID_LE);
    ad.extend_from_slice(payload);
    ad
}

/// متى يدور الإعلان: عند حد الحقبة التالي بالضبط، لا قبله.
pub fn ms_until_rotation(now_ms: u64) -> u64 {
    EPOCH_MS - (now_ms % EPOCH_MS)
}

/// بوابة موافقة وحدود: مغلقة افتراضياً، سحبها يوقف فوراً، فشل
/// المحوّل يتراجع أُسياً ويسقط بعد سقف محاولات صريح.
#[derive(Debug, Clone, PartialEq)]
pub struct AdvGate {
    pub consent: bool,
    pub failures: u32,
    pub next_retry_ms: u64,
}

impl Default for AdvGate {
    fn default() -> Self {
        AdvGate { consent: false, failures: 0, next_retry_ms: 0 }
    }
}

impl AdvGate {
    pub fn set_consent(&mut self, on: bool) {
        self.consent = on;
        if on {
            self.failures = 0;
            self.next_retry_ms = 0;
        }
    }
    /// هل يجوز بدء الإعلان الآن؟ بلا موافقة أو أثناء تراجع أو بعد
    /// سقف المحاولات: لا.
    pub fn may_start(&self, now_ms: u64) -> Result<(), AdvError> {
        if !self.consent {
            return Err(AdvError::ConsentOff);
        }
        if self.failures >= MAX_RESTARTS {
            return Err(AdvError::RestartCap);
        }
        if now_ms < self.next_retry_ms {
            return Err(AdvError::BackingOff { retry_at_ms: self.next_retry_ms });
        }
        Ok(())
    }
    pub fn on_failure(&mut self, now_ms: u64) {
        self.failures = self.failures.saturating_add(1);
        let shift = (self.failures - 1).min(6);
        let delay = (BACKOFF_START_MS << shift).min(BACKOFF_CAP_MS);
        self.next_retry_ms = now_ms.saturating_add(delay);
    }
    pub fn on_success(&mut self) {
        self.failures = 0;
        self.next_retry_ms = 0;
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum AdvError {
    ConsentOff,
    TokenTooShort,
    RestartCap,
    BackingOff { retry_at_ms: u64 },
    /// لا محوّل نظام مبني لهذا النظام — يسمّي المتطلب صراحة.
    AdapterUnavailable { requirement: &'static str },
    AdapterFailed { detail: String },
}

impl std::fmt::Display for AdvError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            AdvError::ConsentOff => write!(f, "ble-adv: consent is off"),
            AdvError::TokenTooShort => write!(f, "ble-adv: pair token too short"),
            AdvError::RestartCap => write!(f, "ble-adv: restart cap reached"),
            AdvError::BackingOff { retry_at_ms } => {
                write!(f, "ble-adv: backing off until {retry_at_ms}")
            }
            AdvError::AdapterUnavailable { requirement } => {
                write!(f, "ble-adv: adapter unavailable, requires {requirement}")
            }
            AdvError::AdapterFailed { detail } => write!(f, "ble-adv: adapter failed: {detail}"),
        }
    }
}
impl std::error::Error for AdvError {}

/// متطلب المحوّل لكل نظام — يُعرض للمستخدم عند الغياب بدل صمت.
pub fn adapter_requirement() -> &'static str {
    if cfg!(windows) {
        "build feature ble-adv-windows (WinRT BluetoothLEAdvertisementPublisher)"
    } else if cfg!(target_os = "linux") {
        "BlueZ with btmgmt advertising permission (CAP_NET_ADMIN or root)"
    } else if cfg!(target_os = "macos") {
        "CoreBluetooth CBPeripheralManager bridge (not built yet)"
    } else {
        "a native BLE advertiser for this OS (not built yet)"
    }
}
