// NexusLink — فك تشفير حمولة بث الشاشة العتادي (عقد §47)
// كل قطعة مشفرة AES-256-GCM وحدها عند الهاتف (HwStreamEncoder.kt):
// IV ‏12B = frame_id BE ‏4B + chunk_idx BE ‏2B + session_key[0..6]،
// وAAD هو رأس الحزمة 36B حرفيًا كما وصل. المفتاح فرعي HKDF من مفتاح
// جلسة SecChannel (انظر deriveHwStreamKeys في الطرفين) — لا يُحفظ على
// قرص ولا يُسجَّل ولا يظهر في واجهة. يُضمَّن في hw_stream.rs وفي محرك
// التحقق scripts/hw-stream-verify — مصدر واحد للمنطق.
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Key, Nonce};

pub const TAG_LEN: usize = 16;

/// IV القطعة — مرآة حرفية لبناء HwStreamEncoder.sendFrame.
pub fn iv_for(frame_id: u32, chunk_idx: u16, session_key: &[u8; 8]) -> [u8; 12] {
    let mut iv = [0u8; 12];
    iv[0..4].copy_from_slice(&frame_id.to_be_bytes());
    iv[4..6].copy_from_slice(&chunk_idx.to_be_bytes());
    iv[6..12].copy_from_slice(&session_key[0..6]);
    iv
}

/// فك قطعة واحدة. None عند: مفتاح خاطئ، حمولة أو رأس معدَّل (AAD)،
/// أو حمولة أقصر من وسم GCM — القطعة تُسقط ولا تصل التجميع ولا العرض.
pub fn decrypt_chunk(
    key: &[u8; 32],
    header: &[u8],
    frame_id: u32,
    chunk_idx: u16,
    session_key: &[u8; 8],
    ciphertext: &[u8],
) -> Option<Vec<u8>> {
    if header.len() != 36 || ciphertext.len() <= TAG_LEN {
        return None;
    }
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
    let iv = iv_for(frame_id, chunk_idx, session_key);
    cipher
        .decrypt(
            Nonce::from_slice(&iv),
            Payload { msg: ciphertext, aad: header },
        )
        .ok()
}

/// تشفير قطعة — للاختبار والتحقق فقط، مرآة مرسل الهاتف حرفيًا.
pub fn encrypt_chunk(
    key: &[u8; 32],
    header: &[u8],
    frame_id: u32,
    chunk_idx: u16,
    session_key: &[u8; 8],
    plaintext: &[u8],
) -> Option<Vec<u8>> {
    if header.len() != 36 || plaintext.is_empty() {
        return None;
    }
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
    let iv = iv_for(frame_id, chunk_idx, session_key);
    cipher
        .encrypt(
            Nonce::from_slice(&iv),
            Payload { msg: plaintext, aad: header },
        )
        .ok()
}
