// NexusLink — نواة مخزن القرص الافتراضي الحي (عقد §49)
// ============================================================================
// Store حي إلى وكيل الهاتف بدل جذر الجهاز على سطح المكتب: كل عملية
// طلب مرقّم بمهلة وإلغاء، والرد يُتحقق من حدوده قبل أن يلمس النواة.
// النقل نفسه (HTTP loopback ← جسر guard ← الهاتف) في vdrive.rs؛ هنا
// منطق نقي يُضمَّن حرفيًا في scripts/vdrive-verify.
//
// قواعد صارمة: مسار منظّف دائمًا قبل الإرسال، قطعة سلك ≤256KiB،
// مهلة محصورة 100ms..30s، انقطاع النقل يغلق المخزن فورًا (فشل سريع
// بلا تعليق FUSE) ولا يعيد فتحه إلا إعادة اتصال صريحة بجيل جديد،
// ورد متأخر من جيل سابق يُسقط ولا يُطبَّق.

use crate::vdrive_core::{normalize, Entry, FsError, FsResult, Store, MAX_CHUNK, MAX_ENTRIES};

pub const WIRE_CHUNK: usize = 256 * 1024; // قطعة واحدة على السلك
pub const MIN_TIMEOUT_MS: u64 = 100;
pub const MAX_TIMEOUT_MS: u64 = 30_000;
pub const DEFAULT_TIMEOUT_MS: u64 = 8_000;

pub fn clamp_timeout(ms: u64) -> u64 {
    ms.clamp(MIN_TIMEOUT_MS, MAX_TIMEOUT_MS)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LiveOp {
    Stat { path: String },
    List { path: String },
    Read { path: String, off: u64, len: usize },
    Write { path: String, off: u64, data: Vec<u8> },
    Create { path: String },
    Mkdir { path: String },
    Remove { path: String },
    Rename { from: String, to: String },
    Truncate { path: String, size: u64 },
}
impl LiveOp {
    pub fn is_write(&self) -> bool {
        !matches!(self, LiveOp::Stat { .. } | LiveOp::List { .. } | LiveOp::Read { .. })
    }
    /// تحقق قبل الإرسال: مسارات منظّفة وقطع ضمن حد السلك.
    pub fn validate(&self) -> FsResult<()> {
        let paths: Vec<&str> = match self {
            LiveOp::Rename { from, to } => vec![from, to],
            LiveOp::Stat { path }
            | LiveOp::List { path }
            | LiveOp::Read { path, .. }
            | LiveOp::Write { path, .. }
            | LiveOp::Create { path }
            | LiveOp::Mkdir { path }
            | LiveOp::Remove { path }
            | LiveOp::Truncate { path, .. } => vec![path],
        };
        for p in paths {
            // المسار الواصل منظّف أصلًا من النواة؛ إعادة التنظيف يجب أن
            // تعيده حرفيًا، وإلا فهو هروب أو شكل فاسد لا يُرسَل.
            if normalize(p)? != p {
                return Err(FsError::InvalidPath);
            }
        }
        match self {
            LiveOp::Read { len, .. } if *len > MAX_CHUNK => Err(FsError::TooLarge),
            LiveOp::Write { data, .. } if data.len() > MAX_CHUNK => Err(FsError::TooLarge),
            _ => Ok(()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LiveReply {
    Entry(Entry),
    Entries(Vec<Entry>),
    Data(Vec<u8>),
    Written(usize),
    Ok,
    Error(String),
}

/// تحقق رد الهاتف قبل تطبيقه: مداخل مسقوفة وأسماء آمنة بلا فاصل،
/// بيانات ضمن القطعة المطلوبة، وخطأ معروف يُترجم لخطأ نظام ملفات.
pub fn validate_reply(op: &LiveOp, reply: LiveReply) -> FsResult<LiveReply> {
    match (&op, &reply) {
        (_, LiveReply::Error(code)) => Err(match code.as_str() {
            "not-found" => FsError::NotFound,
            "not-dir" => FsError::NotDir,
            "is-dir" => FsError::IsDir,
            "exists" => FsError::Exists,
            "invalid-path" => FsError::InvalidPath,
            "too-large" => FsError::TooLarge,
            "no-consent" => FsError::NoConsent,
            "read-only" => FsError::ReadOnly,
            other => FsError::Io(format!("هاتف: {other}")),
        }),
        (LiveOp::List { .. }, LiveReply::Entries(entries)) => {
            if entries.len() > MAX_ENTRIES {
                return Err(FsError::Io("قائمة هاتف فوق السقف".into()));
            }
            for e in entries {
                if e.name.contains('/') || e.name.contains('\\')
                    || normalize(&e.name).map(|n| n != e.name).unwrap_or(true)
                {
                    return Err(FsError::Io("اسم مدخل هاتف غير آمن".into()));
                }
            }
            Ok(reply)
        }
        (LiveOp::Read { len, .. }, LiveReply::Data(data)) => {
            if data.len() > *len {
                return Err(FsError::Io("بيانات هاتف فوق المطلوب".into()));
            }
            Ok(reply)
        }
        (LiveOp::Write { data, .. }, LiveReply::Written(n)) => {
            if *n > data.len() {
                return Err(FsError::Io("كتابة هاتف فوق المرسل".into()));
            }
            Ok(reply)
        }
        (LiveOp::Stat { .. }, LiveReply::Entry(_))
        | (LiveOp::Create { .. }, LiveReply::Ok)
        | (LiveOp::Mkdir { .. }, LiveReply::Ok)
        | (LiveOp::Remove { .. }, LiveReply::Ok)
        | (LiveOp::Rename { .. }, LiveReply::Ok)
        | (LiveOp::Truncate { .. }, LiveReply::Ok) => Ok(reply),
        _ => Err(FsError::Io("رد هاتف لا يطابق العملية".into())),
    }
}

/// نقل طلب واحد للهاتف وإرجاع رده. المهلة والإلغاء مسؤولية الناقل:
/// تجاوز المهلة أو قطع الاتصال خطأ Io صريح، لا انتظار مفتوح.
pub trait LiveTransport {
    fn call(&mut self, id: u64, op: &LiveOp, timeout_ms: u64) -> FsResult<LiveReply>;
    fn close(&mut self) {}
}

/// مخزن حي: ترقيم طلبات، جيل اتصال، وفشل سريع بعد الانقطاع.
/// فصل نظيف: close يرفع الجيل فيُسقط أي رد متأخر ويغلق النقل.
pub struct LiveStore<T: LiveTransport> {
    transport: T,
    next_id: u64,
    generation: u64,
    connected: bool,
    read_only: bool,
    pub timeout_ms: u64,
}
impl<T: LiveTransport> LiveStore<T> {
    pub fn new(transport: T, read_only: bool) -> Self {
        LiveStore {
            transport,
            next_id: 1,
            generation: 1,
            connected: true,
            read_only,
            timeout_ms: DEFAULT_TIMEOUT_MS,
        }
    }
    pub fn generation(&self) -> u64 { self.generation }
    pub fn connected(&self) -> bool { self.connected }
    /// قطع الاتصال (سحب موافقة/فصل قرص): جيل جديد وردود قديمة ميتة.
    pub fn disconnect(&mut self) {
        self.connected = false;
        self.generation += 1;
        self.transport.close();
    }
    /// إعادة اتصال صريحة فقط — لا إعادة فتح صامتة بعد انقطاع.
    pub fn reconnect(&mut self) {
        self.connected = true;
        self.generation += 1;
    }
    fn call(&mut self, op: LiveOp) -> FsResult<LiveReply> {
        if !self.connected {
            return Err(FsError::Io("قرص الهاتف الحي مفصول".into()));
        }
        if op.is_write() && self.read_only {
            return Err(FsError::ReadOnly);
        }
        op.validate()?;
        // كتابة/قراءة أكبر من قطعة السلك تُجزَّأ هنا لا عند الهاتف
        if let LiveOp::Write { path, off, data } = &op {
            if data.len() > WIRE_CHUNK {
                let mut done = 0usize;
                while done < data.len() {
                    let n = (data.len() - done).min(WIRE_CHUNK);
                    let part = LiveOp::Write {
                        path: path.clone(),
                        off: off + done as u64,
                        data: data[done..done + n].to_vec(),
                    };
                    match self.call(part)? {
                        LiveReply::Written(w) if w == n => done += n,
                        _ => return Err(FsError::Io("كتابة جزئية من الهاتف".into())),
                    }
                }
                return Ok(LiveReply::Written(done));
            }
        }
        let gen = self.generation;
        let id = self.next_id;
        self.next_id += 1;
        let reply = match self.transport.call(id, &op, clamp_timeout(self.timeout_ms)) {
            Ok(r) => r,
            Err(e) => {
                // مهلة/انقطاع: أغلق فورًا كي لا تتراكم عمليات معلقة
                self.connected = false;
                self.generation += 1;
                return Err(e);
            }
        };
        if gen != self.generation {
            return Err(FsError::Io("رد من جيل اتصال سابق أُسقط".into()));
        }
        validate_reply(&op, reply)
    }
}
impl<T: LiveTransport> Store for LiveStore<T> {
    fn stat(&mut self, path: &str) -> FsResult<Entry> {
        match self.call(LiveOp::Stat { path: path.into() })? {
            LiveReply::Entry(e) => Ok(e),
            _ => Err(FsError::Io("رد stat فاسد".into())),
        }
    }
    fn list(&mut self, path: &str) -> FsResult<Vec<Entry>> {
        match self.call(LiveOp::List { path: path.into() })? {
            LiveReply::Entries(es) => Ok(es),
            _ => Err(FsError::Io("رد list فاسد".into())),
        }
    }
    fn read(&mut self, path: &str, off: u64, len: usize) -> FsResult<Vec<u8>> {
        // قراءة النواة حتى 1MiB تُجزَّأ لقطع سلك 256KiB
        let mut out = Vec::new();
        while out.len() < len {
            let want = (len - out.len()).min(WIRE_CHUNK);
            match self.call(LiveOp::Read {
                path: path.into(),
                off: off + out.len() as u64,
                len: want,
            })? {
                LiveReply::Data(d) => {
                    let short = d.len() < want;
                    out.extend_from_slice(&d);
                    if short { break; }
                }
                _ => return Err(FsError::Io("رد read فاسد".into())),
            }
        }
        Ok(out)
    }
    fn write(&mut self, path: &str, off: u64, data: &[u8]) -> FsResult<usize> {
        match self.call(LiveOp::Write { path: path.into(), off, data: data.to_vec() })? {
            LiveReply::Written(n) => Ok(n),
            _ => Err(FsError::Io("رد write فاسد".into())),
        }
    }
    fn create(&mut self, path: &str) -> FsResult<()> {
        self.call(LiveOp::Create { path: path.into() }).map(|_| ())
    }
    fn mkdir(&mut self, path: &str) -> FsResult<()> {
        self.call(LiveOp::Mkdir { path: path.into() }).map(|_| ())
    }
    fn remove(&mut self, path: &str) -> FsResult<()> {
        self.call(LiveOp::Remove { path: path.into() }).map(|_| ())
    }
    fn rename(&mut self, from: &str, to: &str) -> FsResult<()> {
        self.call(LiveOp::Rename { from: from.into(), to: to.into() }).map(|_| ())
    }
    fn truncate(&mut self, path: &str, size: u64) -> FsResult<()> {
        self.call(LiveOp::Truncate { path: path.into(), size }).map(|_| ())
    }
}
