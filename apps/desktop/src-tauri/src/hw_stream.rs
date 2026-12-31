// NexusLink — مستقبل بث الشاشة العتادي UDP (عقد §47)
// خلف إيقاف افتراضي: لا يرتبط مقبس إلا بـ NEXUS_HW_STREAM=1 صراحة،
// حتى قياس جهاز حقيقي. الحمولة مشفرة AES-256-GCM من الهاتف؛ الفك
// يحتاج مفتاح جلسة SecChannel — حتى يصل المفتاح لهذه الطبقة يُجمَّع
// الإطار ويُعدّ ويُقاس كمون وصوله، ولا يُدّعى عرض. فك H.264 العتادي
// في الواجهة خطوة تالية موثقة في العقد، لا هيكل صامت هنا.
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::net::UdpSocket;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[path = "hw_stream_core.rs"]
pub mod core;
use core::{Packet, Reassembler};

static LISTENING: AtomicBool = AtomicBool::new(false);
static PORT: AtomicU64 = AtomicU64::new(0);
static FRAMES: AtomicU64 = AtomicU64::new(0);
static KEYFRAMES: AtomicU64 = AtomicU64::new(0);
static AUDIO_FRAMES: AtomicU64 = AtomicU64::new(0);
static BYTES: AtomicU64 = AtomicU64::new(0);
static MALFORMED: AtomicU64 = AtomicU64::new(0);
static STATS: OnceLock<Mutex<core::Stats>> = OnceLock::new();
static LAT: OnceLock<Mutex<VecDeque<u32>>> = OnceLock::new();

fn now_ms_u32() -> u32 {
    SystemTime::now().duration_since(UNIX_EPOCH)
        .map(|d| (d.as_millis() & 0xFFFF_FFFF) as u32).unwrap_or(0)
}

pub fn spawn() {
    if std::env::var("NEXUS_HW_STREAM").ok().as_deref() != Some("1") {
        return; // إيقاف افتراضي حتى قياس جهاز
    }
    let port: u16 = std::env::var("NEXUS_HW_STREAM_PORT")
        .ok().and_then(|v| v.parse().ok()).unwrap_or(3013);
    std::thread::spawn(move || {
        let sock = match UdpSocket::bind(("0.0.0.0", port)) {
            Ok(s) => s,
            Err(e) => { println!("[hw-stream] bind {port}: {e}"); return; }
        };
        let _ = sock.set_read_timeout(Some(Duration::from_secs(5)));
        LISTENING.store(true, Ordering::SeqCst);
        PORT.store(port as u64, Ordering::SeqCst);
        let mut reasm = Reassembler::new();
        let mut buf = vec![0u8; core::MAX_DATAGRAM];
        loop {
            match sock.recv_from(&mut buf) {
                Ok((n, _addr)) => {
                    let pkt: Packet = match core::parse(&buf[..n]) {
                        Ok(p) => p,
                        Err(_) => { MALFORMED.fetch_add(1, Ordering::SeqCst); continue; }
                    };
                    if let Some(frame) = reasm.push(pkt) {
                        FRAMES.fetch_add(1, Ordering::SeqCst);
                        BYTES.fetch_add(frame.data.len() as u64, Ordering::SeqCst);
                        if frame.flags & core::FLAG_KEYFRAME != 0 {
                            KEYFRAMES.fetch_add(1, Ordering::SeqCst);
                        }
                        if frame.flags & core::FLAG_AUDIO != 0 {
                            AUDIO_FRAMES.fetch_add(1, Ordering::SeqCst);
                        }
                        if let Some(ms) = Reassembler::latency_ms(
                            frame.capture_ts_ms, now_ms_u32()) {
                            let w = LAT.get_or_init(|| Mutex::new(VecDeque::new()));
                            let mut w = w.lock().unwrap();
                            if w.len() >= 256 { w.pop_front(); }
                            w.push_back(ms);
                        }
                    }
                    *STATS.get_or_init(|| Mutex::new(core::Stats::default()))
                        .lock().unwrap() = reasm.stats;
                }
                Err(_) => continue,
            }
        }
    });
}

#[tauri::command]
pub fn hw_stream_state() -> Value {
    let stats = STATS.get().map(|s| *s.lock().unwrap()).unwrap_or_default();
    let mut lat: Vec<u32> = LAT.get()
        .map(|w| w.lock().unwrap().iter().copied().collect())
        .unwrap_or_default();
    lat.sort_unstable();
    let pct = |q: usize| -> Value {
        if lat.is_empty() { Value::Null }
        else { json!(lat[(lat.len() * q / 100).min(lat.len() - 1)]) }
    };
    json!({
        "enabled": LISTENING.load(Ordering::SeqCst),
        "port": PORT.load(Ordering::SeqCst),
        "frames": FRAMES.load(Ordering::SeqCst),
        "keyframes": KEYFRAMES.load(Ordering::SeqCst),
        "audioFrames": AUDIO_FRAMES.load(Ordering::SeqCst),
        "bytes": BYTES.load(Ordering::SeqCst),
        "malformed": MALFORMED.load(Ordering::SeqCst),
        "rx": stats.rx, "duplicates": stats.duplicates,
        "droppedStale": stats.dropped_stale,
        "droppedIncomplete": stats.dropped_incomplete,
        "reordered": stats.reordered,
        "latencyMs": { "p50": pct(50), "p95": pct(95), "samples": lat.len() },
        "decoded": false,
        "note": "تجميع وقياس وصول فقط حتى يصل مفتاح الفك وفك عتادي للواجهة",
    })
}
