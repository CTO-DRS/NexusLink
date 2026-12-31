// NexusLink — مستقبل بث الشاشة العتادي UDP متعدد المنافذ (عقدا §47 و§48)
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
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::Emitter;

#[path = "hw_stream_core.rs"]
pub mod core;
#[path = "hw_stream_crypto.rs"]
pub mod crypto;
use core::{Packet, Reassembler};

/// سقف نوافذ التطبيقات §48 — مستقبل لكل منفذ من القاعدة.
pub const MAX_WINDOWS: usize = 4;

#[derive(Default)]
struct Slot {
    listening: bool,
    frames: u64,
    keyframes: u64,
    audio_frames: u64,
    bytes: u64,
    malformed: u64,
    no_key: u64,
    decrypt_fail: u64,
    wrong_session: u64,
    stats: core::Stats,
    lat: VecDeque<u32>,
    /// مفتاح مرآة الشاشة §47 ومفتاح نافذة التطبيق §48 منفصلان حتى
    /// على المنفذ نفسه: إطار نافذة لا يُفك بمفتاح المرآة ولا العكس،
    /// وإغلاق نافذة يصفّر مفتاحها وحده. ذاكرة فقط، تصفير عند الاستبدال.
    mirror_key: Option<([u8; 32], [u8; 8])>,
    window_key: Option<([u8; 32], [u8; 8])>,
    /// جيل الإغلاق: إغلاق نافذة يرفعه فيُسقط ما في الطريق من إطاراتها.
    generation: u64,
}

fn slots() -> &'static Mutex<Vec<Slot>> {
    static SLOTS: OnceLock<Mutex<Vec<Slot>>> = OnceLock::new();
    SLOTS.get_or_init(|| Mutex::new((0..MAX_WINDOWS).map(|_| Slot::default()).collect()))
}

fn base_port() -> u16 {
    std::env::var("NEXUS_HW_STREAM_PORT")
        .ok().and_then(|v| v.parse().ok()).unwrap_or(3013)
}

/// مؤشر خانة لمنفذ داخل نطاق النوافذ؛ خارج النطاق مرفوض صراحة.
fn slot_index(port: u16) -> Option<usize> {
    let base = base_port();
    if port >= base && (port - base) < MAX_WINDOWS as u16 {
        Some((port - base) as usize)
    } else {
        None
    }
}

static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

fn now_ms_u32() -> u32 {
    SystemTime::now().duration_since(UNIX_EPOCH)
        .map(|d| (d.as_millis() & 0xFFFF_FFFF) as u32).unwrap_or(0)
}

/// تثبيت مفتاح فك لمنفذ بعينه. `window=true` مفتاح نافذة تطبيق §48
/// المشتق لذاك المنفذ، ودونه مفتاح مرآة §47. منفذ خارج نطاق
/// النوافذ أو أطوال خاطئة تُرفض بلا أثر. القيم لا تُسجَّل ولا تُعاد.
#[tauri::command]
pub fn hw_stream_set_key(
    key_b64: String,
    session_id_b64: String,
    port: Option<u16>,
    window: Option<bool>,
) -> bool {
    let key = match B64.decode(&key_b64) { Ok(k) if k.len() == 32 => k, _ => return false };
    let sid = match B64.decode(&session_id_b64) { Ok(v) if v.len() == 8 => v, _ => return false };
    let idx = match slot_index(port.unwrap_or_else(base_port)) {
        Some(i) => i,
        None => return false,
    };
    let mut k = [0u8; 32]; k.copy_from_slice(&key);
    let mut v = [0u8; 8]; v.copy_from_slice(&sid);
    let mut all = slots().lock().unwrap();
    let slot = &mut all[idx];
    let target = if window.unwrap_or(false) {
        &mut slot.window_key
    } else {
        &mut slot.mirror_key
    };
    if let Some((old, _)) = target.as_mut() { old.fill(0); }
    *target = Some((k, v));
    true
}

/// مسح مفاتيح الفك كلها (قطع جلسة الأمان) — تصفير فوري لكل خانة.
#[tauri::command]
pub fn hw_stream_clear_key() {
    let mut all = slots().lock().unwrap();
    for slot in all.iter_mut() {
        for target in [&mut slot.mirror_key, &mut slot.window_key] {
            if let Some((old, _)) = target.as_mut() { old.fill(0); }
            *target = None;
        }
        slot.generation += 1;
    }
}

/// إغلاق نافذة تطبيق: رفع جيل مستقبلها فتسقط إطاراتها التي في
/// الطريق وتجميعها الجزئي، دون مساس بنوافذ أخرى أو المرآة.
/// المفتاح المشتق للمنفذ يبقى لذاكرة الجلسة لأن إعادة فتح المنفذ
/// نفسه تحتاجه ولا يُسلَّم إلا عند المصافحة؛ تصفيره عند قطع
/// الجلسة (hw_stream_clear_key) أو استبداله بمصافحة جديدة.
/// يعيد false لمنفذ خارج النطاق.
#[tauri::command]
pub fn hw_stream_close_window(port: u16) -> bool {
    let idx = match slot_index(port) { Some(i) => i, None => return false };
    slots().lock().unwrap()[idx].generation += 1;
    true
}

pub fn spawn(app: tauri::AppHandle) {
    let _ = APP.set(app);
    if std::env::var("NEXUS_HW_STREAM").ok().as_deref() != Some("1") {
        return; // إيقاف افتراضي حتى قياس جهاز
    }
    let base = base_port();
    for idx in 0..MAX_WINDOWS {
        let port = base + idx as u16;
        std::thread::spawn(move || run_receiver(idx, port));
    }
}

fn run_receiver(idx: usize, port: u16) {
    let sock = match UdpSocket::bind(("0.0.0.0", port)) {
        Ok(s) => s,
        Err(e) => { println!("[hw-stream] bind {port}: {e}"); return; }
    };
    let _ = sock.set_read_timeout(Some(Duration::from_secs(5)));
    slots().lock().unwrap()[idx].listening = true;
    let mut reasm = Reassembler::new();
    let mut seen_generation = slots().lock().unwrap()[idx].generation;
    let mut buf = vec![0u8; core::MAX_DATAGRAM];
    loop {
        let (n, _addr) = match sock.recv_from(&mut buf) {
            Ok(v) => v,
            Err(_) => continue,
        };
        let raw = &buf[..n];
        let mut pkt: Packet = match core::parse(raw) {
            Ok(p) => p,
            Err(_) => {
                slots().lock().unwrap()[idx].malformed += 1;
                continue;
            }
        };
        // عزل النافذة: المفتاح يختار بمعرّف جلسة القطعة داخل خانة
        // منفذها فقط؛ مفتاح نافذة أخرى أو المرآة لا يفك إطارها.
        let (key, is_window, generation) = {
            let all = slots().lock().unwrap();
            let slot = &all[idx];
            let mut found = None;
            for (cand, is_win) in [(slot.window_key, true), (slot.mirror_key, false)] {
                if let Some((k, sid)) = cand {
                    if sid == pkt.session_key {
                        found = Some((k, is_win));
                        break;
                    }
                }
            }
            match found {
                Some((k, w)) => (k, w, slot.generation),
                None => {
                    drop(all);
                    let mut all = slots().lock().unwrap();
                    if all[idx].mirror_key.is_none() && all[idx].window_key.is_none() {
                        all[idx].no_key += 1;
                    } else {
                        all[idx].wrong_session += 1;
                    }
                    continue;
                }
            }
        };
        // إغلاق نافذة أثناء الطريق: جيل جديد يصفّر التجميع الجزئي
        // فلا يكتمل إطار من نافذة أُغلقت ولا يعبر لبطاقة أخرى.
        if generation != seen_generation {
            seen_generation = generation;
            reasm = Reassembler::new();
        }
        match crypto::decrypt_chunk(
            &key, &raw[..core::HEADER_LEN],
            pkt.frame_id, pkt.chunk_idx, &pkt.session_key, &pkt.payload,
        ) {
            Some(plain) => pkt.payload = plain,
            None => {
                slots().lock().unwrap()[idx].decrypt_fail += 1;
                continue;
            }
        }
        if let Some(frame) = reasm.push(pkt) {
            {
                let mut all = slots().lock().unwrap();
                let slot = &mut all[idx];
                slot.frames += 1;
                slot.bytes += frame.data.len() as u64;
                if frame.flags & core::FLAG_KEYFRAME != 0 {
                    slot.keyframes += 1;
                }
                if frame.flags & core::FLAG_AUDIO != 0 {
                    slot.audio_frames += 1;
                }
                if let Some(ms) = Reassembler::latency_ms(
                    frame.capture_ts_ms, now_ms_u32()) {
                    if slot.lat.len() >= 256 { slot.lat.pop_front(); }
                    slot.lat.push_back(ms);
                }
                slot.stats = reasm.stats;
            }
            // إطار مكتمل مفكوك فقط يصل الواجهة موسومًا بمنفذه ونوعه،
            // فتعرضه بطاقة نافذته وحدها؛ الناقص لا يخرج من المجمّع.
            if let Some(app) = APP.get() {
                let _ = app.emit("hw-stream-frame", json!({
                    "port": port, "window": is_window,
                    "codec": frame.codec, "flags": frame.flags,
                    "frameId": frame.frame_id, "ptsUs": frame.pts_us,
                    "dataB64": B64.encode(&frame.data),
                }));
            }
        } else {
            slots().lock().unwrap()[idx].stats = reasm.stats;
        }
    }
}

fn slot_state(idx: usize, slot: &Slot) -> Value {
    let mut lat: Vec<u32> = slot.lat.iter().copied().collect();
    lat.sort_unstable();
    let pct = |q: usize| -> Value {
        if lat.is_empty() { Value::Null }
        else { json!(lat[(lat.len() * q / 100).min(lat.len() - 1)]) }
    };
    json!({
        "port": base_port() + idx as u16,
        "listening": slot.listening,
        "mirrorKeyInstalled": slot.mirror_key.is_some(),
        "windowKeyInstalled": slot.window_key.is_some(),
        "frames": slot.frames,
        "keyframes": slot.keyframes,
        "audioFrames": slot.audio_frames,
        "bytes": slot.bytes,
        "malformed": slot.malformed,
        "noKey": slot.no_key,
        "decryptFailures": slot.decrypt_fail,
        "wrongSession": slot.wrong_session,
        "rx": slot.stats.rx, "duplicates": slot.stats.duplicates,
        "droppedStale": slot.stats.dropped_stale,
        "droppedIncomplete": slot.stats.dropped_incomplete,
        "reordered": slot.stats.reordered,
        "latencyMs": { "p50": pct(50), "p95": pct(95), "samples": lat.len() },
    })
}

#[tauri::command]
pub fn hw_stream_state() -> Value {
    let all = slots().lock().unwrap();
    let windows: Vec<Value> = all.iter().enumerate()
        .map(|(i, s)| slot_state(i, s)).collect();
    let first = &all[0];
    // حقول §47 القديمة تبقى من خانة القاعدة لتوافق الواجهة القائمة.
    json!({
        "enabled": first.listening,
        "port": base_port(),
        "keyInstalled": first.mirror_key.is_some(),
        "frames": first.frames,
        "keyframes": first.keyframes,
        "audioFrames": first.audio_frames,
        "bytes": first.bytes,
        "malformed": first.malformed,
        "noKey": first.no_key,
        "decryptFailures": first.decrypt_fail,
        "wrongSession": first.wrong_session,
        "rx": first.stats.rx, "duplicates": first.stats.duplicates,
        "droppedStale": first.stats.dropped_stale,
        "droppedIncomplete": first.stats.dropped_incomplete,
        "reordered": first.stats.reordered,
        "latencyMs": windows[0]["latencyMs"].clone(),
        "windows": windows,
        "decoded": true,
        "note": "مستقبل لكل منفذ نافذة بمفتاح مشتق لذاك المنفذ؛ العرض WebCodecs في بطاقة النافذة، ولا قياس جهاز بعد",
    })
}
