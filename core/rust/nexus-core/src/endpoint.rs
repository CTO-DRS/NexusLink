//! Endpoint — جلسة NexusWire كاملة لطرف واحد (مفتاح + حالة) خلف واجهة آمنة.
//! هذه الطبقة هي ما يعبره الربط الأصلي (JNI/FFI): المفتاح لا يغادر Rust أبدًا،
//! والطرف الآخر من الجسر يرى إطارات وبايتات صريحة فقط.
use std::collections::HashMap;

use zeroize::Zeroizing;

use crate::crypto::{derive_key, open, resume_proof, seal, CryptoError, Handshake};
use crate::frame::{Frame, FrameType};
use crate::session::{Inbound, SessionCore};
use crate::SESSION_ID_BYTES;

pub struct Endpoint {
    key: Zeroizing<[u8; 32]>,
    pub core: SessionCore,
    pub tamper: u32,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Received { Frame(Frame), Duplicate(Frame), ReplayOld, Rejected }

impl Endpoint {
    /// يستهلك المصافحة. `is_client` يحدد ترتيب nonce في ملح HKDF (العميل أولًا).
    pub fn establish(hs: Handshake, peer_pub: &[u8; 32], peer_nonce: &[u8; 16], is_client: bool,
        session: [u8; SESSION_ID_BYTES]) -> Result<Self, CryptoError> {
        let shared = hs.shared(peer_pub)?;
        let key = if is_client { derive_key(&shared, &hs.nonce, peer_nonce) } else { derive_key(&shared, peer_nonce, &hs.nonce) };
        Ok(Self { key, core: SessionCore::new(session), tamper: 0 })
    }

    /// يختم msg برقم seq تالٍ ويحفظه للإعادة.
    pub fn send(&mut self, t: FrameType, channel: u8, flags: u8, ack: u32, plaintext: &[u8]) -> Result<Vec<u8>, CryptoError> {
        let seq = self.core.next_seq(channel);
        let wire = seal(&self.key, t, channel, flags, seq, ack, &self.core.session, plaintext, None)?;
        self.core.track_outbound(channel, seq, wire.clone());
        Ok(wire)
    }

    /// إطار تحكم مختوم بلا رقم (join/leave/ack/ping) — seq=0 ولا يُحفظ للإعادة، كما عميل TS وSDK.
    pub fn send_control(&mut self, t: FrameType, channel: u8, ack: u32, plaintext: &[u8]) -> Result<Vec<u8>, CryptoError> {
        seal(&self.key, t, channel, 0, 0, ack, &self.core.session, plaintext, None)
    }

    /// يفتح إطارًا واردًا ويطبق النافذة وack التراكمي. ثلاثة فشل = يجب إغلاق الجلسة.
    pub fn receive(&mut self, raw: &[u8]) -> Received {
        let f = match open(&self.key, raw) { Ok(f) => f, Err(_) => { self.tamper += 1; return Received::Rejected; } };
        if f.session != self.core.session { self.tamper += 1; return Received::Rejected; }
        if f.ack > 0 { self.core.on_ack(f.channel, f.ack); }
        if f.seq == 0 { return Received::Frame(f); } // إطار تحكم/ack بلا رقم
        match self.core.accept_inbound(f.channel, f.seq) {
            Inbound::Ok => Received::Frame(f),
            Inbound::Duplicate => Received::Duplicate(f),
            Inbound::ReplayOld => Received::ReplayOld,
        }
    }

    pub fn should_close(&self) -> bool { self.tamper >= 3 }
    pub fn resume_proof(&self, nonce: &[u8]) -> [u8; 32] { resume_proof(&self.key, &self.core.session, nonce) }
    pub fn unacked(&self, ack: &HashMap<u8, u32>) -> Vec<Vec<u8>> { self.core.unacked_for(ack).into_iter().map(|f| f.to_vec()).collect() }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{decode_msg, encode_msg, FLAG_ACK_REQ};

    fn pair() -> (Endpoint, Endpoint) {
        let c = Handshake::generate();
        let s = Handshake::generate();
        let (cp, cn, sp, sn) = (c.public, c.nonce, s.public, s.nonce);
        let sid = [9u8; 8];
        (Endpoint::establish(c, &sp, &sn, true, sid).unwrap(), Endpoint::establish(s, &cp, &cn, false, sid).unwrap())
    }

    #[test]
    fn full_exchange_dup_tamper_resume() {
        let (mut cli, mut srv) = pair();
        let body = encode_msg("clip:set", &[serde_json::json!("مرحبا")]).unwrap();
        let w1 = cli.send(FrameType::Msg, 5, FLAG_ACK_REQ, 0, &body).unwrap();
        let Received::Frame(f) = srv.receive(&w1) else { panic!("first") };
        assert_eq!(decode_msg(&f.payload).unwrap().0, "clip:set");
        assert!(matches!(srv.receive(&w1), Received::Duplicate(_)));
        // ack من الخادم يحرر مخزن العميل
        let w2 = srv.send(FrameType::Ack, 5, 0, 1, &[]).unwrap();
        assert!(matches!(cli.receive(&w2), Received::Frame(_)));
        assert!(cli.unacked(&HashMap::new()).is_empty());
        // عبث ثلاث مرات = إغلاق
        let mut bad = w1.clone(); bad[30] ^= 1;
        for _ in 0..3 { assert_eq!(srv.receive(&bad), Received::Rejected); }
        assert!(srv.should_close());
        // إثبات الاستئناف متطابق بين الطرفين (نفس المفتاح)
        assert_eq!(cli.resume_proof(b"n"), srv.resume_proof(b"n"));
    }

    #[test]
    fn wrong_peer_key_fails() {
        let c = Handshake::generate(); let s = Handshake::generate(); let x = Handshake::generate();
        let (sp, sn, cn) = (s.public, s.nonce, c.nonce);
        let mut cli = Endpoint::establish(c, &sp, &sn, true, [1; 8]).unwrap();
        let mut mitm = Endpoint::establish(x, &sp, &cn, false, [1; 8]).unwrap();
        let w = cli.send(FrameType::Msg, 1, 0, 0, b"x").unwrap();
        assert_eq!(mitm.receive(&w), Received::Rejected);
    }
}
