//! المصافحة والختم والاستئناف — nexuswire-v1 §3–§5.
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use rand_core::{OsRng, RngCore};
use sha2::Sha256;
use subtle::ConstantTimeEq;
use x25519_dalek::{PublicKey, StaticSecret};
use zeroize::Zeroizing;

use crate::frame::{decode, header, Frame, FrameType};
use crate::{FLAG_ENCRYPTED, HEADER_BYTES, SESSION_ID_BYTES};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CryptoError { LowOrderKey, BadFrame, NotEncrypted, Auth, TooLarge }

/// طرف مصافحة: مفتاح X25519 مؤقت + nonce 16.
pub struct Handshake { secret: StaticSecret, pub public: [u8; 32], pub nonce: [u8; 16] }

impl Handshake {
    pub fn generate() -> Self {
        let secret = StaticSecret::random_from_rng(OsRng);
        let mut nonce = [0u8; 16];
        OsRng.fill_bytes(&mut nonce);
        Self::from_parts(secret.to_bytes(), nonce)
    }
    /// حتمي — للمتجهات والاختبارات فقط.
    pub fn from_parts(secret: [u8; 32], nonce: [u8; 16]) -> Self {
        let secret = StaticSecret::from(secret);
        let public = PublicKey::from(&secret).to_bytes();
        Self { secret, public, nonce }
    }
    /// السر المشترك؛ يرفض الناتج الصفري (مفتاح منخفض الرتبة) §3.3.
    pub fn shared(&self, peer: &[u8; 32]) -> Result<Zeroizing<[u8; 32]>, CryptoError> {
        let s = self.secret.diffie_hellman(&PublicKey::from(*peer));
        if !s.was_contributory() { return Err(CryptoError::LowOrderKey); }
        Ok(Zeroizing::new(s.to_bytes()))
    }
}

/// `HKDF-SHA256(shared, salt=clientNonce‖serverNonce, info="nexuswire-v1", 32)` §3.4.
pub fn derive_key(shared: &[u8; 32], client_nonce: &[u8; 16], server_nonce: &[u8; 16]) -> Zeroizing<[u8; 32]> {
    let mut salt = [0u8; 32];
    salt[..16].copy_from_slice(client_nonce);
    salt[16..].copy_from_slice(server_nonce);
    let hk = Hkdf::<Sha256>::new(Some(&salt), shared);
    let mut key = Zeroizing::new([0u8; 32]);
    hk.expand(b"nexuswire-v1", key.as_mut()).expect("32 bytes is a valid HKDF length");
    key
}

/// يختم إطارًا §4. `iv=None` يولّد IV عشوائيًا (الإنتاج دائمًا)؛ IV الثابت للمتجهات فقط.
#[allow(clippy::too_many_arguments)]
pub fn seal(key: &[u8; 32], t: FrameType, channel: u8, flags: u8, seq: u32, ack: u32,
    session: &[u8; SESSION_ID_BYTES], plaintext: &[u8], iv: Option<[u8; 12]>) -> Result<Vec<u8>, CryptoError> {
    let iv = iv.unwrap_or_else(|| { let mut v = [0u8; 12]; OsRng.fill_bytes(&mut v); v });
    let len = u32::try_from(12 + plaintext.len() + 16).map_err(|_| CryptoError::TooLarge)?;
    let h = header(t, channel, flags | FLAG_ENCRYPTED, seq, ack, session, len).map_err(|_| CryptoError::TooLarge)?;
    let cipher = Aes256Gcm::new_from_slice(key).expect("32-byte key");
    let ct = cipher.encrypt(Nonce::from_slice(&iv), Payload { msg: plaintext, aad: &h }).map_err(|_| CryptoError::Auth)?;
    let mut out = Vec::with_capacity(HEADER_BYTES + 12 + ct.len());
    out.extend_from_slice(&h);
    out.extend_from_slice(&iv);
    out.extend_from_slice(&ct); // ciphertext ‖ tag(16)
    Ok(out)
}

/// يفتح إطارًا مختومًا؛ الحمولة المعادة هي النص الصريح.
pub fn open(key: &[u8; 32], raw: &[u8]) -> Result<Frame, CryptoError> {
    let mut f = decode(raw).map_err(|_| CryptoError::BadFrame)?;
    if f.flags & FLAG_ENCRYPTED == 0 { return Err(CryptoError::NotEncrypted); }
    if f.payload.len() < 28 { return Err(CryptoError::BadFrame); }
    let cipher = Aes256Gcm::new_from_slice(key).expect("32-byte key");
    let plain = cipher
        .decrypt(Nonce::from_slice(&f.payload[..12]), Payload { msg: &f.payload[12..], aad: &raw[..HEADER_BYTES] })
        .map_err(|_| CryptoError::Auth)?;
    f.payload = plain;
    Ok(f)
}

/// `HMAC-SHA256(key, "resume:" ‖ hex(session) ‖ ":" ‖ nonce)` §5.
pub fn resume_proof(key: &[u8; 32], session: &[u8; SESSION_ID_BYTES], nonce: &[u8]) -> [u8; 32] {
    let mut m = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("any key length");
    m.update(b"resume:");
    for b in session { m.update(format!("{b:02x}").as_bytes()); }
    m.update(b":");
    m.update(nonce);
    m.finalize().into_bytes().into()
}

/// مقارنة بزمن ثابت.
pub fn verify_resume_proof(key: &[u8; 32], session: &[u8; SESSION_ID_BYTES], nonce: &[u8], proof: &[u8]) -> bool {
    let want = resume_proof(key, session, nonce);
    proof.len() == want.len() && bool::from(want.ct_eq(proof))
}
