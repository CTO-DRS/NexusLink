// NexusLink — محرك تحقق بروتوكول بث الشاشة العتادي (عقد §47)
// يضمّن hw_stream_core.rs حرفيًا ويحقن: فقدًا وتكرارًا وتأخيرًا/ترتيبًا
// معكوسًا وحزمًا فاسدة وحدود سقف وwrap لمعرف الإطار.
use std::net::UdpSocket;
use std::sync::atomic::{AtomicUsize, Ordering};

mod core {
    include!(concat!(env!("CARGO_MANIFEST_DIR"),
        "/../../apps/desktop/src-tauri/src/hw_stream_core.rs"));
}
use core::*;

static PASS: AtomicUsize = AtomicUsize::new(0);
static FAIL: AtomicUsize = AtomicUsize::new(0);
fn check(name: &str, cond: bool) {
    if cond { PASS.fetch_add(1, Ordering::SeqCst); println!("ok {name}"); }
    else { FAIL.fetch_add(1, Ordering::SeqCst); println!("FAIL {name}"); }
}
const KEY: [u8; 8] = [1, 2, 3, 4, 5, 6, 7, 8];

fn frame_bytes(n: usize, seed: u8) -> Vec<u8> {
    (0..n).map(|i| seed.wrapping_add(i as u8)).collect()
}

fn main() {
    // 1) تجزئة وإعادة تجميع إطار كبير بترتيب معكوس
    let data = frame_bytes(50_000, 7);
    let pkts = packetize(CODEC_H264, FLAG_KEYFRAME, 10, 123_456, 1000, KEY, &data);
    check("packetize count", pkts.len() == 46);
    let mut r = Reassembler::new();
    let mut done = None;
    for raw in pkts.iter().rev() {
        if let Some(f) = r.push(parse(raw).unwrap()) { done = Some(f); }
    }
    let f = done.expect("completed");
    check("reorder reassemble bytes", f.data == data && f.flags & FLAG_KEYFRAME != 0);
    check("stats completed", r.stats.completed == 1 && r.stats.reordered > 0);

    // 2) تكرار يُعدّ ويُهمل، والإطار يكتمل مرة واحدة
    let data2 = frame_bytes(2_500, 9);
    let pkts2 = packetize(CODEC_HEVC, 0, 11, 200_000, 1016, KEY, &data2);
    let mut completions = 0;
    for raw in &pkts2 {
        if r.push(parse(raw).unwrap()).is_some() { completions += 1; }
        if r.push(parse(raw).unwrap()).is_some() { completions += 1; }
    }
    check("duplicate counted, one completion",
          completions == 1 && r.stats.duplicates >= 2);

    // 3) فقد قطعة: لا اكتمال، وإطار أحدث مكتمل يُسقط الناقص كقديم
    let lost = packetize(CODEC_H264, 0, 12, 300_000, 1032, KEY, &frame_bytes(3_000, 3));
    for raw in &lost[..lost.len() - 1] { r.push(parse(raw).unwrap()); }
    let newer_pkts = packetize(CODEC_H264, FLAG_KEYFRAME, 13, 316_000, 1048, KEY, &frame_bytes(500, 4));
    let mut got13 = false;
    for raw in &newer_pkts { if r.push(parse(raw).unwrap()).is_some() { got13 = true; } }
    check("loss then newer completes, stale dropped",
          got13 && r.stats.dropped_stale >= 1);
    // قطعة متأخرة من الإطار القديم تُرفض
    let before = r.stats.dropped_stale;
    check("late chunk of old frame rejected",
          r.push(parse(lost.last().unwrap()).unwrap()).is_none()
          && r.stats.dropped_stale == before + 1);

    // 4) فاسد: سحر/إصدار/ترميز/طول/قطعة خارج المدى
    let good = packetize(CODEC_H264, 0, 20, 0, 0, KEY, b"hello")[0].clone();
    let mut bad = good.clone(); bad[0] = 0;
    check("bad magic", parse(&bad) == Err(ParseError::BadMagic));
    let mut bad = good.clone(); bad[2] = 9;
    check("bad version", parse(&bad) == Err(ParseError::BadVersion));
    let mut bad = good.clone(); bad[3] = 42;
    check("bad codec", parse(&bad) == Err(ParseError::BadCodec));
    check("truncated", parse(&good[..good.len() - 1]) == Err(ParseError::BadLength));
    check("too short", parse(&good[..10]) == Err(ParseError::TooShort));
    let mut bad = good.clone(); bad[11] = 5; // chunk_idx >= count
    check("bad chunk idx", parse(&bad) == Err(ParseError::BadChunk));

    // 5) حدود: فارغ/فوق السقف لا يُجزأ، حمولة قصوى تمر
    check("empty frame", packetize(CODEC_H264, 0, 1, 0, 0, KEY, &[]).is_empty());
    check("oversize frame",
          packetize(CODEC_H264, 0, 1, 0, 0, KEY, &vec![0u8; MAX_FRAME_BYTES + 1]).is_empty());
    check("max payload datagram",
          packetize(CODEC_H264, 0, 1, 0, 0, KEY, &vec![0u8; MAX_PAYLOAD])[0].len() == MAX_DATAGRAM);

    // 6) wrap معرف الإطار: MAX ثم 0 أحدث
    let mut r2 = Reassembler::new();
    for id in [u32::MAX, 0u32] {
        let p = packetize(CODEC_H264, FLAG_KEYFRAME, id, 0, 0, KEY, b"x");
        check(&format!("wrap frame {id}"), r2.push(parse(&p[0]).unwrap()).is_some());
    }

    // 7) كمون: عينة سليمة وانحراف ساعة يُهمل وwrap زمني
    check("latency sample", Reassembler::latency_ms(1000, 1012) == Some(12));
    check("latency skew dropped", Reassembler::latency_ms(1000, 1000 + 120_000).is_none());
    check("latency wrap", Reassembler::latency_ms(u32::MAX - 4, 5) == Some(10));

    // 8) UDP loopback حقيقي: إطار عبر مقبس فعلي بفقد محقون
    let rx = UdpSocket::bind("127.0.0.1:0").unwrap();
    let addr = rx.local_addr().unwrap();
    let tx = UdpSocket::bind("127.0.0.1:0").unwrap();
    let data3 = frame_bytes(10_000, 21);
    let pkts3 = packetize(CODEC_H264, FLAG_KEYFRAME, 77, 0, 0, KEY, &data3);
    for (i, raw) in pkts3.iter().enumerate() {
        if i == 3 { continue; } // فقد محقون
        tx.send_to(raw, addr).unwrap();
    }
    rx.set_read_timeout(Some(std::time::Duration::from_millis(500))).unwrap();
    let mut r3 = Reassembler::new();
    let mut buf = [0u8; MAX_DATAGRAM];
    let mut completed3 = false;
    while let Ok((n, _)) = rx.recv_from(&mut buf) {
        if r3.push(parse(&buf[..n]).unwrap()).is_some() { completed3 = true; }
    }
    check("udp loopback loss = no false completion", !completed3 && r3.stats.rx == 9);

    println!("hw-stream-verify: {}/{}",
             PASS.load(Ordering::SeqCst),
             PASS.load(Ordering::SeqCst) + FAIL.load(Ordering::SeqCst));
    if FAIL.load(Ordering::SeqCst) > 0 { std::process::exit(1); }
}
