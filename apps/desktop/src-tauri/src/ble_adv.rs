// §50 — محوّل إعلان BLE لسطح المكتب: يوقظ الهاتف المقترن من Doze.
// إيقاف افتراضي: لا إعلان بلا موافقة صريحة، وسحبها يوقف فوراً.
// رمز الاقتران في الذاكرة أثناء التشغيل فقط: لا قرص ولا سجل ولا واجهة.
// الإعلان يدور كل حقبة 15 دقيقة بالمعرّف الدوّار نفسه في النواة،
// وفشل المحوّل يتراجع أُسياً بسقف محاولات ثم يتوقف صراحة.
// غياب محوّل نظام خطأ يسمّي المتطلب — لا ادعاء إيقاظ فعلي بلا جهاز.

use crate::ble_adv_core::{
    adapter_requirement, build_payload, encode_adv_data, encode_scan_response,
    ms_until_rotation, AdvError, AdvGate, SERVICE_UUID,
};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

trait Advertiser: Send {
    fn stop(&mut self);
}

/// بدء إعلان نظام لحمولة حقبة واحدة. كل نظام بمحوّله أو خطأ صريح.
fn start_adapter(payload: &[u8; 13]) -> Result<Box<dyn Advertiser>, AdvError> {
    #[cfg(target_os = "linux")]
    {
        return linux::start(payload);
    }
    #[cfg(all(windows, feature = "ble-adv-windows"))]
    {
        return windows_adv::start(payload);
    }
    #[allow(unreachable_code)]
    {
        let _ = payload;
        Err(AdvError::AdapterUnavailable { requirement: adapter_requirement() })
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use super::*;
    use std::process::Command;

    pub struct BtmgmtAdv;
    impl Advertiser for BtmgmtAdv {
        fn stop(&mut self) {
            let _ = Command::new("btmgmt").args(["rm-adv", "1"]).output();
        }
    }

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    /// جسر BlueZ موثق: btmgmt add-adv ببيانات AD خام ورد مسح خام.
    /// يحتاج عادة CAP_NET_ADMIN أو root؛ رفض النظام يظهر كما هو.
    pub fn start(payload: &[u8; 13]) -> Result<Box<dyn Advertiser>, AdvError> {
        let adv = hex(&encode_adv_data());
        let scan = hex(&encode_scan_response(payload));
        // نسخة سابقة عالقة من حقبة أقدم تُزال أولاً، فشلها لا يحجب.
        let _ = Command::new("btmgmt").args(["rm-adv", "1"]).output();
        let out = Command::new("btmgmt")
            .args(["add-adv", "-d", &adv, "-s", &scan, "1"])
            .output()
            .map_err(|_| AdvError::AdapterUnavailable {
                requirement: "BlueZ btmgmt on PATH with advertising permission",
            })?;
        if !out.status.success() {
            return Err(AdvError::AdapterFailed {
                detail: format!(
                    "btmgmt add-adv: {}",
                    String::from_utf8_lossy(&out.stderr).trim()
                ),
            });
        }
        Ok(Box::new(BtmgmtAdv))
    }
}

#[cfg(all(windows, feature = "ble-adv-windows"))]
mod windows_adv {
    use super::*;
    use windows::Devices::Bluetooth::Advertisement::{
        BluetoothLEAdvertisement, BluetoothLEAdvertisementDataSection,
        BluetoothLEAdvertisementPublisher,
    };
    use windows::Storage::Streams::{DataWriter, InMemoryRandomAccessStream};
    use windows_core::GUID;

    pub struct WinRtAdv {
        publisher: BluetoothLEAdvertisementPublisher,
    }
    impl Advertiser for WinRtAdv {
        fn stop(&mut self) {
            let _ = self.publisher.Stop();
        }
    }

    /// ناشر WinRT: UUID الخدمة في قائمة الخدمات فيطابق مرشح الهاتف،
    /// وبيانات خدمة 128 (0x21) تحمل UUID ثم الحمولة. لا رد مسح منفصل
    /// في WinRT؛ النظام يقرر تقليدياً أو ممتداً بحسب المحوّل.
    pub fn start(payload: &[u8; 13]) -> Result<Box<dyn Advertiser>, AdvError> {
        let fail = |e: windows_core::Error| AdvError::AdapterFailed { detail: e.to_string() };
        let adv = BluetoothLEAdvertisement::new().map_err(fail)?;
        adv.ServiceUuids()
            .map_err(fail)?
            .Append(GUID::from_u128(0x6e657875_7300_4000_8000_6e6578757301))
            .map_err(fail)?;
        let mut section_data = Vec::with_capacity(29);
        section_data.extend_from_slice(&crate::ble_adv_core::SERVICE_UUID_LE);
        section_data.extend_from_slice(payload);
        let stream = InMemoryRandomAccessStream::new().map_err(fail)?;
        let writer = DataWriter::CreateDataWriter(&stream).map_err(fail)?;
        writer.WriteBytes(&section_data).map_err(fail)?;
        let buffer = writer.DetachBuffer().map_err(fail)?;
        let section = BluetoothLEAdvertisementDataSection::CreateWithDataType(0x21, &buffer)
            .map_err(fail)?;
        adv.DataSections().map_err(fail)?.Append(&section).map_err(fail)?;
        let publisher = BluetoothLEAdvertisementPublisher::Create(&adv).map_err(fail)?;
        publisher.Start().map_err(fail)?;
        Ok(Box::new(WinRtAdv { publisher }))
    }
}

struct Inner {
    gate: AdvGate,
    running: bool,
    epoch: u64,
    last_error: Option<String>,
}

static STATE: Mutex<Option<Arc<Mutex<Inner>>>> = Mutex::new(None);
static STOP: AtomicBool = AtomicBool::new(false);
static CURRENT: Mutex<Option<Box<dyn Advertiser>>> = Mutex::new(None);

fn state() -> Arc<Mutex<Inner>> {
    let mut slot = STATE.lock().unwrap();
    slot.get_or_insert_with(|| {
        Arc::new(Mutex::new(Inner {
            gate: AdvGate::default(),
            running: false,
            epoch: 0,
            last_error: None,
        }))
    })
    .clone()
}

fn stop_current() {
    if let Some(mut adv) = CURRENT.lock().unwrap().take() {
        adv.stop();
    }
}

#[derive(Serialize)]
pub struct BleAdvState {
    consent: bool,
    running: bool,
    epoch: u64,
    failures: u32,
    service_uuid: &'static str,
    adapter_requirement: &'static str,
    last_error: Option<String>,
}

#[tauri::command]
pub fn ble_adv_state() -> BleAdvState {
    let st = state();
    let inner = st.lock().unwrap();
    BleAdvState {
        consent: inner.gate.consent,
        running: inner.running,
        epoch: inner.epoch,
        failures: inner.gate.failures,
        service_uuid: SERVICE_UUID,
        adapter_requirement: adapter_requirement(),
        last_error: inner.last_error.clone(),
    }
}

#[tauri::command]
pub fn ble_adv_consent(on: bool) -> BleAdvState {
    let st = state();
    {
        let mut inner = st.lock().unwrap();
        inner.gate.set_consent(on);
        if !on {
            inner.running = false;
        }
    }
    if !on {
        STOP.store(true, Ordering::SeqCst);
        stop_current();
    }
    ble_adv_state()
}

/// بدء الإعلان برمز اقتران الجهاز المقترن. الرمز يعيش في خيط
/// التدوير فقط ويُصفَّر عند الإيقاف أو سحب الموافقة أو سقف المحاولات.
#[tauri::command]
pub fn ble_adv_start(pair_token: String) -> Result<BleAdvState, String> {
    let st = state();
    {
        let inner = st.lock().unwrap();
        if inner.running {
            return Ok(ble_adv_state());
        }
        inner.gate.may_start(now_ms()).map_err(|e| e.to_string())?;
    }
    // تحقق مبكر من الرمز والمحوّل قبل أي خيط: خطأ صريح لا صمت.
    let payload = build_payload(&pair_token, now_ms()).map_err(|e| e.to_string())?;
    let first = start_adapter(&payload).map_err(|e| {
        let mut inner = st.lock().unwrap();
        inner.gate.on_failure(now_ms());
        inner.last_error = Some(e.to_string());
        e.to_string()
    })?;
    *CURRENT.lock().unwrap() = Some(first);
    STOP.store(false, Ordering::SeqCst);
    {
        let mut inner = st.lock().unwrap();
        inner.running = true;
        inner.epoch = crate::ble_adv_core::epoch_of(now_ms());
        inner.gate.on_success();
        inner.last_error = None;
    }
    std::thread::spawn(move || {
        let mut token = pair_token;
        loop {
            // نوم حتى حد الحقبة مع فحص إيقاف كل 5 ثوانٍ.
            let mut wait = ms_until_rotation(now_ms());
            while wait > 0 {
                if STOP.load(Ordering::SeqCst) {
                    break;
                }
                let step = wait.min(5_000);
                std::thread::sleep(Duration::from_millis(step));
                wait = wait.saturating_sub(step);
            }
            if STOP.load(Ordering::SeqCst) {
                break;
            }
            // تدوير: إعلان جديد بمعرّف الحقبة الجديدة، تراجع عند الفشل.
            let payload = match build_payload(&token, now_ms()) {
                Ok(p) => p,
                Err(_) => break,
            };
            stop_current();
            match start_adapter(&payload) {
                Ok(adv) => {
                    *CURRENT.lock().unwrap() = Some(adv);
                    let mut inner = st.lock().unwrap();
                    inner.epoch = crate::ble_adv_core::epoch_of(now_ms());
                    inner.gate.on_success();
                    inner.last_error = None;
                }
                Err(e) => {
                    let mut inner = st.lock().unwrap();
                    inner.gate.on_failure(now_ms());
                    inner.last_error = Some(e.to_string());
                    if inner.gate.failures >= crate::ble_adv_core::MAX_RESTARTS {
                        inner.running = false;
                        break;
                    }
                    let retry = inner.gate.next_retry_ms.saturating_sub(now_ms());
                    drop(inner);
                    std::thread::sleep(Duration::from_millis(retry.min(60_000)));
                }
            }
        }
        token.clear();
        token.shrink_to_fit();
        stop_current();
        let mut inner = st.lock().unwrap();
        inner.running = false;
    });
    Ok(ble_adv_state())
}

#[tauri::command]
pub fn ble_adv_stop() -> BleAdvState {
    STOP.store(true, Ordering::SeqCst);
    stop_current();
    let st = state();
    st.lock().unwrap().running = false;
    ble_adv_state()
}
