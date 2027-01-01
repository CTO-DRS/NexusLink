//! ربط أندرويد JNI — المرحلة ٣ من D3-1.
//! الطرف Kotlin: `com.nexuslink.mobile.NexusCoreNative`. كل كائن Rust يعبر
//! كمقبض `jlong` (Box خام) ويُحرَّر صراحة بـ `*Free`. المفتاح لا يغادر Rust.
//! لا panic يعبر حدود JNI: كل دالة ملفوفة بـ catch_unwind وترجع null/0 عند الخطأ.
#![allow(non_snake_case)]

use std::panic::{catch_unwind, AssertUnwindSafe};

use jni::objects::{JByteArray, JClass, JString};
use jni::sys::{jboolean, jbyteArray, jint, jlong, jstring, JNI_TRUE};
use jni::JNIEnv;

use crate::endpoint::{Endpoint, Received};
use crate::{decode_msg, encode_msg, FrameType, Handshake};

fn guard<T>(fallback: T, f: impl FnOnce() -> Option<T>) -> T {
    catch_unwind(AssertUnwindSafe(f)).ok().flatten().unwrap_or(fallback)
}
fn bytes(env: &JNIEnv, a: &JByteArray) -> Option<Vec<u8>> { env.convert_byte_array(a).ok() }
fn arr<const N: usize>(env: &JNIEnv, a: &JByteArray) -> Option<[u8; N]> { bytes(env, a)?.try_into().ok() }
fn out(env: &JNIEnv, b: &[u8]) -> Option<jbyteArray> { env.byte_array_from_slice(b).ok().map(|a| a.into_raw()) }
unsafe fn ep<'a>(h: jlong) -> Option<&'a mut Endpoint> { (h as *mut Endpoint).as_mut() }

#[no_mangle]
pub extern "system" fn Java_com_nexuslink_mobile_NexusCoreNative_protocolVersion(_: JNIEnv, _: JClass) -> jint { crate::VERSION as jint }

// ── المصافحة ──
#[no_mangle]
pub extern "system" fn Java_com_nexuslink_mobile_NexusCoreNative_handshakeNew(_: JNIEnv, _: JClass) -> jlong {
    guard(0, || Some(Box::into_raw(Box::new(Handshake::generate())) as jlong))
}
#[no_mangle]
pub extern "system" fn Java_com_nexuslink_mobile_NexusCoreNative_handshakePublic(env: JNIEnv, _: JClass, h: jlong) -> jbyteArray {
    guard(std::ptr::null_mut(), || out(&env, &unsafe { (h as *const Handshake).as_ref() }?.public))
}
#[no_mangle]
pub extern "system" fn Java_com_nexuslink_mobile_NexusCoreNative_handshakeNonce(env: JNIEnv, _: JClass, h: jlong) -> jbyteArray {
    guard(std::ptr::null_mut(), || out(&env, &unsafe { (h as *const Handshake).as_ref() }?.nonce))
}
#[no_mangle]
pub extern "system" fn Java_com_nexuslink_mobile_NexusCoreNative_handshakeFree(_: JNIEnv, _: JClass, h: jlong) {
    if h != 0 { let _ = catch_unwind(|| drop(unsafe { Box::from_raw(h as *mut Handshake) })); }
}

/// يستهلك المصافحة دائمًا (تُحرَّر حتى عند الفشل). يرجع مقبض Endpoint أو 0.
#[no_mangle]
pub extern "system" fn Java_com_nexuslink_mobile_NexusCoreNative_establish(env: JNIEnv, _: JClass, h: jlong,
    peer_pub: JByteArray, peer_nonce: JByteArray, is_client: jboolean, session: JByteArray) -> jlong {
    if h == 0 { return 0; }
    let hs = *unsafe { Box::from_raw(h as *mut Handshake) };
    guard(0, || {
        let e = Endpoint::establish(hs, &arr(&env, &peer_pub)?, &arr(&env, &peer_nonce)?, is_client == JNI_TRUE, arr(&env, &session)?).ok()?;
        Some(Box::into_raw(Box::new(e)) as jlong)
    })
}

// ── الجلسة ──
#[no_mangle]
pub extern "system" fn Java_com_nexuslink_mobile_NexusCoreNative_send(env: JNIEnv, _: JClass, s: jlong,
    frame_type: jint, channel: jint, flags: jint, ack: jint, plaintext: JByteArray) -> jbyteArray {
    guard(std::ptr::null_mut(), || {
        let e = unsafe { ep(s) }?;
        let t = FrameType::from_u8(u8::try_from(frame_type).ok()?)?;
        let w = e.send(t, u8::try_from(channel).ok()?, u8::try_from(flags).ok()?, ack as u32, &bytes(&env, &plaintext)?).ok()?;
        out(&env, &w)
    })
}

#[no_mangle]
pub extern "system" fn Java_com_nexuslink_mobile_NexusCoreNative_sendControl(env: JNIEnv, _: JClass, s: jlong,
    frame_type: jint, channel: jint, ack: jint, plaintext: JByteArray) -> jbyteArray {
    guard(std::ptr::null_mut(), || {
        let e = unsafe { ep(s) }?;
        let t = FrameType::from_u8(u8::try_from(frame_type).ok()?)?;
        out(&env, &e.send_control(t, u8::try_from(channel).ok()?, ack as u32, &bytes(&env, &plaintext)?).ok()?)
    })
}

/// يرجع `[status(1)] ‖ header(26) ‖ plaintext`؛ status: 0 جديد، 1 مكرر، 2 قديم، 3 مرفوض، 4 مرفوض ويجب الإغلاق.
#[no_mangle]
pub extern "system" fn Java_com_nexuslink_mobile_NexusCoreNative_receive(env: JNIEnv, _: JClass, s: jlong, raw: JByteArray) -> jbyteArray {
    guard(std::ptr::null_mut(), || {
        let e = unsafe { ep(s) }?;
        let raw = bytes(&env, &raw)?;
        let (status, f) = match e.receive(&raw) {
            Received::Frame(f) => (0u8, Some(f)),
            Received::Duplicate(f) => (1, Some(f)),
            Received::ReplayOld => (2, None),
            Received::Rejected => (if e.should_close() { 4 } else { 3 }, None),
        };
        let mut v = vec![status];
        if let Some(f) = f {
            v.extend_from_slice(&crate::header(f.frame_type, f.channel, f.flags, f.seq, f.ack, &f.session, f.payload.len() as u32).ok()?);
            v.extend_from_slice(&f.payload);
        }
        out(&env, &v)
    })
}
#[no_mangle]
pub extern "system" fn Java_com_nexuslink_mobile_NexusCoreNative_noteAckSent(_: JNIEnv, _: JClass, s: jlong, channel: jint, seq: jint) {
    let _ = catch_unwind(AssertUnwindSafe(|| if let Some(e) = unsafe { ep(s) } { e.core.note_ack_sent(channel as u8, seq as u32) }));
}
#[no_mangle]
pub extern "system" fn Java_com_nexuslink_mobile_NexusCoreNative_resumeProof(env: JNIEnv, _: JClass, s: jlong, nonce: JByteArray) -> jbyteArray {
    guard(std::ptr::null_mut(), || { let e = unsafe { ep(s) }?; out(&env, &e.resume_proof(&bytes(&env, &nonce)?)) })
}
#[no_mangle]
pub extern "system" fn Java_com_nexuslink_mobile_NexusCoreNative_endpointFree(_: JNIEnv, _: JClass, s: jlong) {
    if s != 0 { let _ = catch_unwind(|| drop(unsafe { Box::from_raw(s as *mut Endpoint) })); }
}

// ── حمولة msg (JSON نصي عبر الجسر) ──
#[no_mangle]
pub extern "system" fn Java_com_nexuslink_mobile_NexusCoreNative_encodeMsg(mut env: JNIEnv, _: JClass, event: JString, args_json: JString) -> jbyteArray {
    guard(std::ptr::null_mut(), || {
        let ev: String = env.get_string(&event).ok()?.into();
        let aj: String = env.get_string(&args_json).ok()?.into();
        let serde_json::Value::Array(args) = serde_json::from_str(&aj).ok()? else { return None };
        out(&env, &encode_msg(&ev, &args).ok()?)
    })
}
/// يرجع `{"event":…,"args":[…]}` أو null.
#[no_mangle]
pub extern "system" fn Java_com_nexuslink_mobile_NexusCoreNative_decodeMsg(env: JNIEnv, _: JClass, payload: JByteArray) -> jstring {
    guard(std::ptr::null_mut(), || {
        let (event, args) = decode_msg(&bytes(&env, &payload)?).ok()?;
        let j = serde_json::json!({ "event": event, "args": args }).to_string();
        env.new_string(j).ok().map(|s| s.into_raw())
    })
}
