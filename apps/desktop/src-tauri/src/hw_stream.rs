// NexusLink — مستقبل بث الشاشة العتادي UDP (عقد §47)
// خلف إيقاف افتراضي: لا يرتبط مقبس إلا بـ NEXUS_HW_STREAM=1 صراحة،
// حتى قياس جهاز حقيقي. الحمولة مشفرة AES-256-GCM لكل قطعة من الهاتف؛
// مفتاح الفك فرعي HKDF من مفتاح جلسة SecChannel يصل من جسر الأمان في
// الواجهة بأمر hw_stream_set_key ويعيش في ذاكرة هذه الطبقة فقط — لا
// قرص ولا سجل ولا عرض في واجهة، ويُصفَّر عند الاستبدال أو المسح.
// قطعة بلا مفتاح أو بمفتاح خاطئ أو معدَّلة تُسقط وتُعدّ ولا تصل
// التجميع ولا العرض. الإطار المكتمل المفكوك يُبث حدثًا للواجهة
// (hw-stream-frame) ليفكه WebCodecs عتاديًا حيث يدعمه WebView.
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::net::UdpSocket;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::Emitter;

#[path = "hw_stream_core.rs"]
pub mod core;
#[path = "hw_stream_crypto.rs"]
pub mod crypto;
use core::{Packet, Reassembler};

static LISTENING: AtomicBool = AtomicBool::new(false);
static PORT: AtomicU64 = AtomicU64::new(0);
static FRAMES: AtomicU64 = AtomicU64::new(0);
static KEYFRAMES: AtomicU64 = AtomicU64::new(0);
static AUDIO_FRAMES: AtomicU64 = AtomicU64::new(0);
static BYTES: AtomicU64 = AtomicU64::new(0);
static MALFORMED: AtomicU64 = AtomicU64::new(0);
static NO_KEY: AtomicU64 = AtomicU64::new(0);
static DECRYPT_FAIL: AtomicU64 = AtomicU64::new(0);
static WRONG_SESSION: AtomicU64 = AtomicU64::new(0);
static STATS: OnceLock<Mutex<core::Stats>> = OnceLock::new();
static LAT: OnceLock<Mutex<VecDeque<u32>>> = OnceLock::new();
/// (مفتاح فك 32B، معرّف جلسة 8B) — ذاكرة فقط، تُصفَّر عند الاستبدال.
static DECODE_KEY: Mutex<Option<([u8; 32], [u8; 8])>> = Mutex::new(None);
static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

fn now_ms_u32() -> u32 {
    SystemTime::now().duration_since(UNIX_EPOCH)
        .map(|d| (d.as_millis() & 0xFFFF_FFFF) as u32).unwrap_or(0)
}

/// تثبيت مفتاح الفك من جسر الأمان بعد مصافحة SecChannel. القيم لا
/// تُسجَّل ولا تُعاد في أي حالة؛ أطوال خاطئة تُرفض بلا أثر.
#[tauri::command]
pub fn hw_stream_set_key(key_b64: String, session_id_b64: String) -> bool {
    let key = match B64.decode(&key_b64) { Ok(k) if k.len() == 32 => k, _ => return false };
    let sid = match B64.decode(&session_id_b64) { Ok(s) if s.len() == 8 => s, _ => return false };
    let mut slot = DECODE_KEY.lock().unwrap();
    if let Some((old, _)) = slot.as_mut() { old.fill(0); }
    let mut k = [0u8; 32]; k.copy_from_slice(&key);
    let mut s = [0u8; 8]; s.copy_from_slice(&sid);
    *slot = Some((k, s));
    true
}

/// مسح مفتاح الفك (قطع جلسة الأمان) — تصفير فوري.
#[tauri::command]
pub fn hw_stream_clear_key() {
    let mut slot = DECODE_KEY.lock().unwrap();
    if let Some((old, _)) = slot.as_mut() { old.fill(0); }
    *slot = None;
}

pub fn spawn(app: tauri::AppHandle) {
    let _ = APP.set(app);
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
                    let raw = &buf[..n];
                    let mut pkt: Packet = match core::parse(raw) {
                        Ok(p) => p,
                        Err(_) => { MALFORMED.fetch_add(1, Ordering::SeqCst); continue; }
                    };
                    // فك قبل التجميع: AAD هو الرأس كما وصل حرفيًا.
                    let keyed = { *DECODE_KEY.lock().unwrap() };
                    let (key, sid) = match keyed {
                        Some(v) => v,
                        None => { NO_KEY.fetch_add(1, Ordering::SeqCst); continue; }
                    };
                    if pkt.session_key != sid {
                        WRONG_SESSION.fetch_add(1, Ordering::SeqCst);
                        continue;
                    }
                    match crypto::decrypt_chunk(
                        &key, &raw[..core::HEADER_LEN],
                        pkt.frame_id, pkt.chunk_idx, &pkt.session_key, &pkt.payload,
                    ) {
                        Some(plain) => pkt.payload = plain,
                        None => { DECRYPT_FAIL.fetch_add(1, Ordering::SeqCst); continue; }
                    }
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
                        // إطار مكتمل مفكوك فقط يصل الواجهة — الناقص لا
                        // يخرج من المجمّع أصلًا، والمعدَّل سقط عند الفك.
                        if let Some(app) = APP.get() {
                            let _ = app.emit("hw-stream-frame", json!({
                                "codec": frame.codec, "flags": frame.flags,
                                "frameId": frame.frame_id, "ptsUs": frame.pts_us,
                                "dataB64": B64.encode(&frame.data),
                            }));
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
        "keyInstalled": DECODE_KEY.lock().unwrap().is_some(),
        "frames": FRAMES.load(Ordering::SeqCst),
        "keyframes": KEYFRAMES.load(Ordering::SeqCst),
        "audioFrames": AUDIO_FRAMES.load(Ordering::SeqCst),
        "bytes": BYTES.load(Ordering::SeqCst),
        "malformed": MALFORMED.load(Ordering::SeqCst),
        "noKey": NO_KEY.load(Ordering::SeqCst),
        "decryptFailures": DECRYPT_FAIL.load(Ordering::SeqCst),
        "wrongSession": WRONG_SESSION.load(Ordering::SeqCst),
        "rx": stats.rx, "duplicates": stats.duplicates,
        "droppedStale": stats.dropped_stale,
        "droppedIncomplete": stats.dropped_incomplete,
        "reordered": stats.reordered,
        "latencyMs": { "p50": pct(50), "p95": pct(95), "samples": lat.len() },
        "decoded": true,
        "note": "فك AES-256-GCM لكل قطعة ثم تجميع وبث للواجهة؛ العرض WebCodecs حيث يدعمه WebView، ولا قياس جهاز بعد",
    })
}
