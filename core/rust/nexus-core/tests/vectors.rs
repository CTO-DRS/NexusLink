//! nexus-core يجب أن يطابق متجهات NexusWire v1 المجمّدة بايتًا ببايت.
use std::collections::HashMap;

use nexus_core::*;
use serde_json::Value;

fn vectors() -> Value {
    let p = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../spec/nexuswire/v1/vectors.json");
    serde_json::from_str(&std::fs::read_to_string(p).expect("vectors.json")).unwrap()
}
fn h(v: &Value) -> Vec<u8> { hex::decode(v.as_str().unwrap()).unwrap() }
fn a<const N: usize>(v: &Value) -> [u8; N] { h(v).try_into().unwrap() }

#[test]
fn constants_and_channels() {
    let v = vectors();
    let c = &v["constants"];
    assert_eq!(c["headerBytes"], HEADER_BYTES as u64);
    assert_eq!(c["maxPayload"], MAX_PAYLOAD as u64);
    assert_eq!(c["dedupWindow"], DEDUP_WINDOW as u64);
    assert_eq!(c["replayCap"], REPLAY_CAP as u64);
    assert_eq!(c["replayCapBytes"], REPLAY_CAP_BYTES as u64);
    assert_eq!(c["resumeTtlMs"], RESUME_TTL_MS);
    assert_eq!(c["channelSlackBytes"], CHANNEL_SLACK_BYTES as u64);
    let chans = c["channels"].as_array().unwrap();
    assert_eq!(chans.len(), CHANNELS.len());
    for (j, r) in chans.iter().zip(CHANNELS.iter()) {
        assert_eq!(j["id"], r.id as u64);
        assert_eq!(j["name"], r.name);
        assert_eq!(j["maxBytes"], r.max_bytes as u64);
        assert_eq!(j["ratePerSec"], r.rate_per_sec as u64);
        assert_eq!(j["burst"], r.burst as u64);
    }
}

#[test]
fn frames_roundtrip() {
    for f in vectors()["frames"].as_array().unwrap() {
        let frame = Frame {
            frame_type: FrameType::from_u8(f["type"].as_u64().unwrap() as u8).unwrap(),
            channel: f["channelId"].as_u64().unwrap() as u8,
            flags: f["flags"].as_u64().unwrap() as u8,
            seq: f["seq"].as_u64().unwrap() as u32,
            ack: f["ack"].as_u64().unwrap() as u32,
            session: a(&f["session"]),
            payload: h(&f["payload"]),
        };
        assert_eq!(encode(&frame).unwrap(), h(&f["wire"]), "encode {}", f["name"]);
        assert_eq!(decode(&h(&f["wire"])).unwrap(), frame, "decode {}", f["name"]);
    }
}

#[test]
fn decode_errors_in_spec_order() {
    for e in vectors()["decodeErrors"].as_array().unwrap() {
        let got = decode(&h(&e["wire"])).unwrap_err();
        assert_eq!(got.as_str(), e["error"].as_str().unwrap(), "{}", e["name"]);
    }
}

#[test]
fn msg_payloads() {
    let v = vectors();
    for m in v["msgs"].as_array().unwrap() {
        let args = m["args"].as_array().unwrap();
        let ev = m["event"].as_str().unwrap();
        assert_eq!(encode_msg(ev, args).unwrap(), h(&m["payload"]), "encode {}", m["name"]);
        let (e2, a2) = decode_msg(&h(&m["payload"])).unwrap();
        assert_eq!((e2.as_str(), &a2), (ev, args), "decode {}", m["name"]);
    }
    for r in v["msgRejects"].as_array().unwrap() {
        assert!(encode_msg(r["event"].as_str().unwrap(), &[]).is_err(), "reject {}", r["name"]);
    }
}

#[test]
fn handshake_rfc7748_and_hkdf() {
    let hs = &vectors()["handshake"];
    let x = &hs["x25519"];
    let client = Handshake::from_parts(a(&x["alicePriv"]), a(&hs["clientNonce"]));
    let server = Handshake::from_parts(a(&x["bobPriv"]), a(&hs["serverNonce"]));
    assert_eq!(client.public.to_vec(), h(&x["alicePub"]));
    assert_eq!(server.public.to_vec(), h(&x["bobPub"]));
    let s1 = client.shared(&server.public).unwrap();
    let s2 = server.shared(&client.public).unwrap();
    assert_eq!(s1.to_vec(), h(&x["shared"]));
    assert_eq!(*s1, *s2);
    let k = derive_key(&s1, &client.nonce, &server.nonce);
    assert_eq!(k.to_vec(), h(&hs["key"]));
    // مفتاح منخفض الرتبة (أصفار) يُرفض
    assert_eq!(client.shared(&[0u8; 32]).unwrap_err(), CryptoError::LowOrderKey);
}

#[test]
fn seal_open_and_tamper() {
    let s = &vectors()["seal"];
    let key: [u8; 32] = a(&s["key"]);
    let plain = h(&s["plaintext"]);
    let wire = seal(&key, FrameType::Msg, 5, FLAG_ACK_REQ, 7, 3, &[1, 2, 3, 4, 5, 6, 7, 8], &plain, Some(a(&s["iv"]))).unwrap();
    assert_eq!(wire, h(&s["wire"]));
    assert_eq!(&wire[..HEADER_BYTES], h(&s["header"]).as_slice());
    let f = open(&key, &wire).unwrap();
    assert_eq!(f.payload, plain);
    let mut bad = wire.clone(); bad[5] ^= 1;
    assert!(open(&key, &bad).is_err(), "AAD tamper");
    let mut bad = wire.clone(); let n = bad.len(); bad[n - 1] ^= 1;
    assert_eq!(open(&key, &bad).unwrap_err(), CryptoError::Auth);
    let mut k2 = key; k2[0] ^= 1;
    assert_eq!(open(&k2, &wire).unwrap_err(), CryptoError::Auth);
    // IV عشوائي في الإنتاج: إطاران لنفس النص يختلفان ويفتحان
    let r1 = seal(&key, FrameType::Msg, 5, 0, 1, 0, &[0; 8], &plain, None).unwrap();
    let r2 = seal(&key, FrameType::Msg, 5, 0, 1, 0, &[0; 8], &plain, None).unwrap();
    assert_ne!(r1, r2);
    assert_eq!(open(&key, &r1).unwrap().payload, plain);
}

#[test]
fn resume_proof_hmac() {
    let r = &vectors()["resume"];
    let key: [u8; 32] = a(&r["key"]);
    let sid: [u8; 8] = a(&r["session"]);
    let nonce = h(&r["nonce"]);
    assert_eq!(resume_proof(&key, &sid, &nonce).to_vec(), h(&r["proof"]));
    assert!(verify_resume_proof(&key, &sid, &nonce, &h(&r["proof"])));
    assert!(!verify_resume_proof(&key, &sid, &nonce, &[0u8; 32]));
    assert!(!verify_resume_proof(&key, &sid, &nonce, &h(&r["proof"])[..31]));
}

#[test]
fn session_window_and_replay() {
    let sid = [1, 2, 3, 4, 5, 6, 7, 8];
    let mut s = SessionCore::new(sid);
    let got: Vec<_> = [1, 2, 2, 5, 3, 0].iter().map(|&q| s.accept_inbound(1, q).as_str()).collect();
    assert_eq!(got, ["ok", "ok", "duplicate", "ok", "ok", "replay-old"]);
    let mut s2 = SessionCore::new(sid);
    for i in 1..=2000 { s2.accept_inbound(2, i); }
    assert_eq!(s2.accept_inbound(2, 900), Inbound::ReplayOld);
    assert_eq!(s2.accept_inbound(2, 1999), Inbound::Duplicate);
    let mut s3 = SessionCore::new(sid);
    for i in 1..=4u8 { let q = s3.next_seq(1); s3.track_outbound(1, q, vec![i]); }
    s3.on_ack(1, 2);
    let un: Vec<u8> = s3.unacked_for(&HashMap::from([(1u8, 2u32)])).iter().map(|f| f[0]).collect();
    assert_eq!(un, [3, 4]);
    // سقف العدد 256
    let mut s4 = SessionCore::new(sid);
    for _ in 0..300 { let q = s4.next_seq(3); s4.track_outbound(3, q, vec![0]); }
    assert_eq!(s4.unacked_for(&HashMap::new()).len(), REPLAY_CAP);
    assert_eq!(s4.replays_dropped, 44);
}

#[test]
fn rate_bucket() {
    let mut b = RateBucket::new(120, 240, 0);
    assert_eq!((0..300).filter(|_| b.take(0)).count(), 240);
    assert!(!b.take(0));
    assert!(b.take(1000 / 120 + 1));
}
