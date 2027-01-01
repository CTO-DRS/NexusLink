//! حمولة msg — nexuswire-v1 §2: `[u8 طول الحدث بايتات UTF-8][الحدث][JSON مصفوفة ≤8]`.
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MsgError { BadEvent, BadArgs, Malformed }

fn reserved(ev: &str) -> bool { ev.starts_with("chan:") || ev.starts_with("nw:") }

/// يُرمّز الحدث. ملاحظة: JSON يُسلسل بترتيب مفاتيح الإدخال، فتطابق
/// البايتات مع TS يتطلب نفس ترتيب المفاتيح (serde_json بميزة preserve_order غير مطلوبة
/// للمصفوفات والقيم البسيطة، والمتجهات تتحقق من ذلك).
pub fn encode_msg(event: &str, args: &[Value]) -> Result<Vec<u8>, MsgError> {
    let ev = event.as_bytes();
    if ev.is_empty() || ev.len() > 128 || reserved(event) { return Err(MsgError::BadEvent); }
    if args.len() > 8 { return Err(MsgError::BadArgs); }
    let body = serde_json::to_vec(&Value::Array(args.to_vec())).map_err(|_| MsgError::BadArgs)?;
    let mut out = Vec::with_capacity(1 + ev.len() + body.len());
    out.push(ev.len() as u8);
    out.extend_from_slice(ev);
    out.extend_from_slice(&body);
    Ok(out)
}

pub fn decode_msg(payload: &[u8]) -> Result<(String, Vec<Value>), MsgError> {
    if payload.len() < 2 { return Err(MsgError::Malformed); }
    let n = payload[0] as usize;
    if n == 0 || n > 128 || payload.len() < 1 + n { return Err(MsgError::Malformed); }
    let event = std::str::from_utf8(&payload[1..1 + n]).map_err(|_| MsgError::Malformed)?;
    if reserved(event) { return Err(MsgError::BadEvent); }
    match serde_json::from_slice::<Value>(&payload[1 + n..]).map_err(|_| MsgError::Malformed)? {
        Value::Array(a) if a.len() <= 8 => Ok((event.to_string(), a)),
        _ => Err(MsgError::BadArgs),
    }
}
