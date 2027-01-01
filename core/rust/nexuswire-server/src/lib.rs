//! nexuswire-server — خادم NexusWire v1 مملوك فوق nexus-core (D3-1 المرحلة ٤ب).
//!
//! بديل Rust لـ `src/lib/nexus/nexuswire-server.ts` بالسلوك نفسه على السلك
//! (docs/nexuswire-v1.md): مصافحة X25519/HKDF، ختم AES-256-GCM، join/joined،
//! msg مع seq ونافذة تكرار وack، `$ack` لرد التطبيق، ping/pong، استئناف بإثبات HMAC
//! وإعادة غير المؤكد، حدود حجم ومعدل لكل قناة، وثلاثة إطارات معبوثة تغلق الجلسة.
//!
//! البروتوكول كله في nexus-core؛ هذا الملف نقل (WebSocket) وتوجيه إلى معالجات القنوات.
//! loopback حصرًا؛ الوصول الخارجي عبر البوابة (رمز الاقتران §G1) التي تمرر x-gw-client-ip.
use std::collections::HashMap;
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use nexus_core::{
    decode, decode_msg, encode, encode_msg, Channel, Endpoint, Frame, FrameType, Handshake, RateBucket,
    CONTROL, FLAG_ACK_REQ, RESUME_TTL_MS, SESSION_ID_BYTES,
};
use nexus_core::endpoint::Received;
use rand_core::{OsRng, RngCore};
use serde_json::{json, Value};
use subtle::ConstantTimeEq;
use tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tungstenite::{Message, WebSocket};

const MAX_SESSIONS: usize = 256;

/// حدث يدفعه المعالج للعميل على القناة نفسها.
pub type Push = (String, Vec<Value>);

/// معالج قناة: on_join يرجع أحداث ترحيب، on_event يرجع (رد $ack إن طُلب، أحداث مدفوعة).
pub trait ChannelHandler: Send + Sync {
    fn local_only(&self) -> bool { false }
    fn on_join(&self, _peer: &PeerInfo) -> Vec<Push> { Vec::new() }
    fn on_event(&self, peer: &PeerInfo, event: &str, args: &[Value]) -> (Option<Vec<Value>>, Vec<Push>);
}

#[derive(Clone, Debug)]
pub struct PeerInfo { pub ip: String, pub local: bool, pub session: String }

#[derive(Default, Clone)]
pub struct Hub { handlers: HashMap<&'static str, Arc<dyn ChannelHandler>> }

impl Hub {
    pub fn new() -> Self { Self::default() }
    /// يسجل معالجًا لقناة معروفة في المواصفة (comms/remote/media/guard/prod/automation/security).
    pub fn register(&mut self, channel: &str, h: Arc<dyn ChannelHandler>) -> bool {
        match Channel::by_name(channel) { Some(c) => { self.handlers.insert(c.name, h); true } None => false }
    }
}

struct Session {
    ep: Endpoint,
    joined: HashMap<u8, RateBucket>,
    expires: Instant,
    live: bool,
}

#[derive(Default)]
pub struct Stats { pub sessions: usize, pub tamper_closed: u64 }

pub struct Server {
    hub: Hub,
    sessions: Mutex<HashMap<[u8; SESSION_ID_BYTES], Arc<Mutex<Session>>>>,
    pub tamper_closed: Mutex<u64>,
}

fn now_ms() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0) }
fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }
fn unhex8(s: &str) -> Option<[u8; 8]> {
    if s.len() != 16 { return None; }
    let mut o = [0u8; 8];
    for i in 0..8 { o[i] = u8::from_str_radix(s.get(i * 2..i * 2 + 2)?, 16).ok()?; }
    Some(o)
}

/// نفس قاعدة socket-security.ts: بلا Origin (عميل أصلي) أو loopback أو .local أو شبكة خاصة.
pub fn origin_allowed(origin: Option<&str>) -> bool {
    let o = match origin.map(str::trim) { None | Some("") => return true, Some(o) => o };
    let rest = match o.strip_prefix("http://").or_else(|| o.strip_prefix("https://")) { Some(r) => r, None => return false };
    let hostport = rest.split('/').next().unwrap_or("");
    let host = if let Some(h) = hostport.strip_prefix('[') { h.split(']').next().unwrap_or("").to_lowercase() }
               else { hostport.rsplit_once(':').map(|(h, _)| h).unwrap_or(hostport).to_lowercase() };
    if matches!(host.as_str(), "localhost" | "127.0.0.1" | "::1") || host.ends_with(".local") { return true; }
    let bare = host.strip_prefix("::ffff:").unwrap_or(&host);
    let parts: Vec<u32> = bare.split('.').filter_map(|p| p.parse().ok()).collect();
    if parts.len() == 4 && bare.split('.').count() == 4 && parts.iter().all(|n| *n <= 255) {
        return parts[0] == 10 || (parts[0] == 192 && parts[1] == 168) || (parts[0] == 172 && (16..=31).contains(&parts[1]));
    }
    false
}

fn plain(t: FrameType, session: [u8; SESSION_ID_BYTES], payload: Vec<u8>) -> Vec<u8> {
    encode(&Frame { frame_type: t, channel: CONTROL, flags: 0, seq: 0, ack: 0, session, payload }).unwrap_or_default()
}
fn json_bytes(v: Value) -> Vec<u8> { serde_json::to_vec(&v).unwrap_or_default() }

impl Server {
    pub fn new(hub: Hub) -> Arc<Self> {
        Arc::new(Self { hub, sessions: Mutex::new(HashMap::new()), tamper_closed: Mutex::new(0) })
    }

    pub fn stats(&self) -> Stats {
        Stats { sessions: self.sessions.lock().unwrap().len(), tamper_closed: *self.tamper_closed.lock().unwrap() }
    }

    /// يستمع على 127.0.0.1 حصرًا، خيط لكل اتصال.
    pub fn listen(self: &Arc<Self>, port: u16) -> std::io::Result<SocketAddr> {
        let l = TcpListener::bind(("127.0.0.1", port))?;
        let addr = l.local_addr()?;
        let me = self.clone();
        std::thread::spawn(move || {
            for s in l.incoming().flatten() {
                let me = me.clone();
                std::thread::spawn(move || { let _ = me.serve(s); });
            }
        });
        let me = self.clone();
        std::thread::spawn(move || loop { // كنس الجلسات المنتهية
            std::thread::sleep(Duration::from_secs(5));
            let now = Instant::now();
            me.sessions.lock().unwrap().retain(|_, s| { let s = s.lock().unwrap(); s.live || s.expires > now });
        });
        Ok(addr)
    }

    fn serve(self: &Arc<Self>, stream: TcpStream) -> Result<(), tungstenite::Error> {
        stream.set_nodelay(true).ok();
        let peer_ip = stream.peer_addr().map(|a| a.ip()).ok();
        let mut gw_ip: Option<String> = None;
        let cb = |req: &Request, res: Response| -> Result<Response, ErrorResponse> {
            let origin = req.headers().get("origin").and_then(|v| v.to_str().ok());
            if !origin_allowed(origin) {
                let mut e = ErrorResponse::new(Some("origin".into()));
                *e.status_mut() = tungstenite::http::StatusCode::FORBIDDEN;
                return Err(e);
            }
            gw_ip = req.headers().get("x-gw-client-ip").and_then(|v| v.to_str().ok()).map(str::to_owned);
            Ok(res)
        };
        let mut ws = tungstenite::accept_hdr(stream, cb).map_err(|_| tungstenite::Error::ConnectionClosed)?;
        let loop_peer = peer_ip.map(|i| i.is_loopback()).unwrap_or(false);
        let ip = gw_ip.clone().unwrap_or_else(|| peer_ip.map(|i| i.to_string()).unwrap_or_default());
        let local = loop_peer && gw_ip.as_deref().map_or(true, |g| g == "127.0.0.1" || g == "::1");

        // أول إطار: hello صريح
        let first = match ws.read()? { Message::Binary(b) => b, _ => return Ok(()) };
        let hello = match decode(&first) { Ok(f) if f.frame_type == FrameType::Hello => f, _ => return Ok(()) };
        let body: Value = serde_json::from_slice(&hello.payload).unwrap_or(Value::Null);
        let b64 = |k: &str| body.get(k).and_then(Value::as_str).and_then(|s| B64.decode(s).ok());
        let (pubk, nonce) = match (b64("pub"), b64("nonce")) {
            (Some(p), Some(n)) if p.len() == 32 && n.len() == 16 => (p, n), _ => return Ok(()),
        };
        let sess = if let Some(r) = body.get("resume") {
            match self.resume(&mut ws, r, &nonce)? { Some(s) => s, None => return Ok(()) }
        } else {
            if self.sessions.lock().unwrap().len() >= MAX_SESSIONS { return Ok(()); }
            let hs = Handshake::generate();
            let (spub, snonce) = (hs.public, hs.nonce);
            let mut sid = [0u8; SESSION_ID_BYTES];
            OsRng.fill_bytes(&mut sid);
            let peer: [u8; 32] = pubk.try_into().unwrap();
            let cn: [u8; 16] = nonce.try_into().unwrap();
            let ep = match Endpoint::establish(hs, &peer, &cn, false, sid) { Ok(e) => e, Err(_) => return Ok(()) };
            let s = Arc::new(Mutex::new(Session { ep, joined: HashMap::new(),
                expires: Instant::now() + Duration::from_millis(RESUME_TTL_MS), live: true }));
            self.sessions.lock().unwrap().insert(sid, s.clone());
            ws.send(Message::Binary(plain(FrameType::Welcome, sid, json_bytes(json!({
                "session": hex(&sid), "resumed": false, "pub": B64.encode(spub), "nonce": B64.encode(snonce)
            })))))?;
            s
        };
        let peer = PeerInfo { ip, local, session: hex(&sess.lock().unwrap().ep.core.session) };
        let mut join_bucket = RateBucket::new(2, 30, now_ms());
        let result = self.session_loop(&mut ws, &sess, &peer, &mut join_bucket);
        let mut s = sess.lock().unwrap();
        s.live = false;
        s.expires = Instant::now() + Duration::from_millis(RESUME_TTL_MS);
        result
    }

    fn resume(&self, ws: &mut WebSocket<TcpStream>, r: &Value, nonce: &[u8]) -> Result<Option<Arc<Mutex<Session>>>, tungstenite::Error> {
        let reject = |ws: &mut WebSocket<TcpStream>| -> Result<Option<Arc<Mutex<Session>>>, tungstenite::Error> {
            ws.send(Message::Binary(plain(FrameType::Error, [0; 8], json_bytes(json!({"error": "resume-rejected"})))))?;
            Ok(None)
        };
        let sid = match r.get("session").and_then(Value::as_str).and_then(unhex8) { Some(s) => s, None => return reject(ws) };
        let proof = r.get("proof").and_then(Value::as_str).and_then(|p| B64.decode(p).ok()).unwrap_or_default();
        let s = match self.sessions.lock().unwrap().get(&sid).cloned() { Some(s) => s, None => return reject(ws) };
        let resent = {
            let mut g = s.lock().unwrap();
            let expect = g.ep.resume_proof(nonce);
            if proof.len() != 32 || !bool::from(expect.ct_eq(&proof[..])) || g.expires < Instant::now() { return reject(ws); }
            g.live = true;
            g.expires = Instant::now() + Duration::from_millis(RESUME_TTL_MS);
            let mut ack = HashMap::new();
            if let Some(m) = r.get("ack").and_then(Value::as_object) {
                for (k, v) in m { if let (Ok(c), Some(a)) = (k.parse::<u8>(), v.as_u64()) { ack.insert(c, a as u32); } }
            }
            let chans: Vec<&str> = g.joined.keys().filter_map(|id| Channel::by_id(*id)).map(|c| c.name).collect();
            ws.send(Message::Binary(plain(FrameType::Welcome, sid, json_bytes(json!({
                "session": hex(&sid), "resumed": true, "channels": chans
            })))))?;
            g.ep.unacked(&ack)
        };
        for f in resent { ws.send(Message::Binary(f))?; }
        Ok(Some(s))
    }

    fn session_loop(&self, ws: &mut WebSocket<TcpStream>, sess: &Arc<Mutex<Session>>, peer: &PeerInfo,
        join_bucket: &mut RateBucket) -> Result<(), tungstenite::Error> {
        loop {
            let raw = match ws.read()? { Message::Binary(b) => b, Message::Close(_) => return Ok(()), _ => continue };
            let mut out: Vec<Vec<u8>> = Vec::new();
            let mut close = false;
            {
                let mut g = sess.lock().unwrap();
                let s = &mut *g;
                s.expires = Instant::now() + Duration::from_millis(RESUME_TTL_MS);
                if matches!(decode(&raw), Ok(ref f) if f.frame_type == FrameType::Ping) {
                    out.push(plain(FrameType::Pong, s.ep.core.session, Vec::new()));
                } else {
                    self.on_sealed(s, &raw, peer, join_bucket, &mut out, &mut close);
                }
            }
            for f in out { ws.send(Message::Binary(f))?; }
            if close {
                let sid = sess.lock().unwrap().ep.core.session;
                self.sessions.lock().unwrap().remove(&sid);
                let _ = ws.close(None);
                return Ok(());
            }
        }
    }

    fn on_sealed(&self, s: &mut Session, raw: &[u8], peer: &PeerInfo, join_bucket: &mut RateBucket,
        out: &mut Vec<Vec<u8>>, close: &mut bool) {
        let err = |s: &mut Session, ch: u8, e: &str| s.ep.send_control(FrameType::Error, ch, 0, &json_bytes(json!({"error": e}))).ok();
        let f = match s.ep.receive(raw) {
            Received::Frame(f) => f,
            Received::Duplicate(f) => { // مكرر: ack فقط بلا تنفيذ ثانٍ
                if let Ok(a) = s.ep.send_control(FrameType::Ack, f.channel, f.seq, &[]) { out.push(a); }
                return;
            }
            Received::ReplayOld => return,
            Received::Rejected => {
                if s.ep.should_close() { *self.tamper_closed.lock().unwrap() += 1; *close = true; }
                return;
            }
        };
        match f.frame_type {
            FrameType::Join => {
                let name = serde_json::from_slice::<Value>(&f.payload).ok()
                    .and_then(|v| v.get("channel").and_then(Value::as_str).map(str::to_owned));
                let Some(name) = name else { out.extend(err(s, CONTROL, "bad-join")); return; };
                let Some(def) = Channel::by_name(&name) else { out.extend(err(s, CONTROL, "unknown-channel")); return; };
                if s.joined.contains_key(&def.id) {
                    out.extend(s.ep.send_control(FrameType::Joined, def.id, 0, &json_bytes(json!({"channel": def.name, "already": true}))).ok());
                    return;
                }
                if !join_bucket.take(now_ms()) { out.extend(err(s, CONTROL, "rate-limited")); return; }
                let Some(h) = self.hub.handlers.get(def.name).cloned() else { out.extend(err(s, def.id, "bridge-unreachable")); return; };
                if h.local_only() && !peer.local { out.extend(err(s, def.id, "local-only")); return; }
                s.joined.insert(def.id, RateBucket::new(def.rate_per_sec, def.burst, now_ms()));
                out.extend(s.ep.send_control(FrameType::Joined, def.id, 0, &json_bytes(json!({"channel": def.name, "direct": true}))).ok());
                for (ev, args) in h.on_join(peer) { Self::push(s, def, &ev, &args, out); }
            }
            FrameType::Leave => {
                if let Some(c) = serde_json::from_slice::<Value>(&f.payload).ok()
                    .and_then(|v| v.get("channel").and_then(Value::as_str).and_then(Channel::by_name)) { s.joined.remove(&c.id); }
            }
            FrameType::Ack => {} // receive طبّق ack التراكمي
            FrameType::Close => { *close = true; }
            FrameType::Msg => {
                let Some(def) = Channel::by_id(f.channel) else { out.extend(err(s, CONTROL, "unknown-channel")); return; };
                let want_ack = f.flags & FLAG_ACK_REQ != 0;
                let reject = |s: &mut Session, e: &str, out: &mut Vec<Vec<u8>>| {
                    out.extend(err(s, def.id, e));
                    if want_ack { // ack التطبيق لا يعلّق أبدًا
                        if let Ok(p) = encode_msg("$ack", &[json!(f.seq), json!([{"ok": false, "error": e}])]) {
                            out.extend(s.ep.send(FrameType::Msg, def.id, 0, f.seq, &p).ok());
                        }
                    }
                };
                let Some(bucket) = s.joined.get_mut(&def.id) else { return reject(s, "not-joined", out); };
                if f.payload.len() > def.max_bytes as usize { return reject(s, "too-large", out); }
                if !bucket.take(now_ms()) { return reject(s, "rate-limited", out); }
                let Ok((event, args)) = decode_msg(&f.payload) else { out.extend(err(s, def.id, "bad-event")); return; };
                if !want_ack { out.extend(s.ep.send_control(FrameType::Ack, def.id, f.seq, &[]).ok()); }
                s.ep.core.note_ack_sent(def.id, f.seq);
                let Some(h) = self.hub.handlers.get(def.name).cloned() else { return; };
                let (reply, pushes) = h.on_event(peer, &event, &args);
                if want_ack {
                    let res = reply.unwrap_or_default();
                    if let Ok(p) = encode_msg("$ack", &[json!(f.seq), Value::Array(res)]) {
                        out.extend(s.ep.send(FrameType::Msg, def.id, 0, f.seq, &p).ok());
                    }
                }
                for (ev, a) in pushes { Self::push(s, def, &ev, &a, out); }
            }
            _ => out.extend(err(s, f.channel, "bad-type")),
        }
    }

    fn push(s: &mut Session, def: &Channel, event: &str, args: &[Value], out: &mut Vec<Vec<u8>>) {
        if let Ok(p) = encode_msg(event, args) {
            if p.len() <= def.max_bytes as usize { out.extend(s.ep.send(FrameType::Msg, def.id, 0, 0, &p).ok()); }
        }
    }
}

/// معالج guard مرجعي (نفس أحداث sdk-cli-verify): guard:hello عند الانضمام، guard:echo، وguard:count
/// (عدد مرات تنفيذ echo — يثبت أن المكرر والمعبوث لا يُنفذان).
#[derive(Default)]
pub struct EchoGuard { pub echoes: std::sync::atomic::AtomicU64 }
impl ChannelHandler for EchoGuard {
    fn on_join(&self, peer: &PeerInfo) -> Vec<Push> { vec![("guard:hello".into(), vec![json!({"ip": peer.ip})])] }
    fn on_event(&self, _peer: &PeerInfo, event: &str, args: &[Value]) -> (Option<Vec<Value>>, Vec<Push>) {
        use std::sync::atomic::Ordering::SeqCst;
        match event {
            "guard:echo" => {
                self.echoes.fetch_add(1, SeqCst);
                (Some(vec![json!({"echo": args.first().cloned().unwrap_or(Value::Null)})]), Vec::new())
            }
            "guard:count" => (Some(vec![json!(self.echoes.load(SeqCst))]), Vec::new()),
            _ => (Some(vec![json!({"ok": false, "error": "unknown-event"})]), Vec::new()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::origin_allowed;
    #[test]
    fn origin_rules_match_socket_security() {
        for ok in [None, Some(""), Some("http://localhost:3000"), Some("http://127.0.0.1"), Some("https://pc.local"),
                   Some("http://192.168.1.5:81"), Some("http://10.0.0.2"), Some("http://172.20.1.1"), Some("http://[::1]:81")] {
            assert!(origin_allowed(ok), "{ok:?}");
        }
        for bad in [Some("https://evil.com"), Some("http://192.0.2.1"), Some("http://8.8.8.8"), Some("file://x"),
                    Some("http://172.32.0.1"), Some("http://[::ffff:8.8.8.8]")] {
            assert!(!origin_allowed(bad), "{bad:?}");
        }
    }
}
