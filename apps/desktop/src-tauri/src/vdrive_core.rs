// NexusLink — نواة القرص الافتراضي النقية (عقد §49)
// ============================================================================
// منطق نظام ملفات كامل بلا منصة: مسارات آمنة بلا هروب من الجذر، حدود
// حجم/عمق/أسماء، كاش قراءة محدود بسقف بايتات، كتابة مؤجلة تُفرَّغ عند
// الإغلاق/المزامنة، وبوابة موافقة هاتف منتهية الصلاحية. يُضمَّن حرفيًا في
// scripts/vdrive-verify. المحولات (FUSE/WinFsp) في vdrive.rs فوق هذه النواة.
//
// إيقاف افتراضي: لا تركيب بلا موافقة هاتف صريحة سارية، ولا عملية بلا بوابة.

use std::collections::HashMap;

pub const MAX_NAME: usize = 255;
pub const MAX_DEPTH: usize = 32;
pub const MAX_PATH: usize = 1024;
pub const MAX_FILE: u64 = 8 * 1024 * 1024 * 1024; // 8GiB سقف ملف واحد
pub const MAX_CHUNK: usize = 1024 * 1024; // قراءة/كتابة واحدة ≤1MiB
pub const MAX_ENTRIES: usize = 4096; // مداخل مجلد واحد في رد واحد
pub const CACHE_CAP: usize = 32 * 1024 * 1024; // كاش قراءة ≤32MiB
pub const CONSENT_TTL_SECS: u64 = 12 * 3600; // موافقة هاتف 12 ساعة كحد أقصى

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FsError {
    NotFound,
    NotDir,
    IsDir,
    Exists,
    InvalidPath,
    TooLarge,
    NoConsent,
    ReadOnly,
    Io(String),
}
impl FsError {
    pub fn errno(&self) -> i32 {
        match self {
            FsError::NotFound => 2,   // ENOENT
            FsError::Io(_) => 5,      // EIO
            FsError::Exists => 17,    // EEXIST
            FsError::NotDir => 20,    // ENOTDIR
            FsError::IsDir => 21,     // EISDIR
            FsError::InvalidPath => 22, // EINVAL
            FsError::TooLarge => 27,  // EFBIG
            FsError::ReadOnly | FsError::NoConsent => 30, // EROFS
        }
    }
}
pub type FsResult<T> = Result<T, FsError>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
    pub mtime: u64,
}

/// مخزن خلفي: جذر جهاز على قرص سطح المكتب اليوم، وقناة هاتف حية غدًا.
/// المسارات الواصلة هنا منظّفة دائمًا (بلا .. وبلا بداية مطلقة).
pub trait Store {
    fn stat(&mut self, path: &str) -> FsResult<Entry>;
    fn list(&mut self, path: &str) -> FsResult<Vec<Entry>>;
    fn read(&mut self, path: &str, off: u64, len: usize) -> FsResult<Vec<u8>>;
    fn write(&mut self, path: &str, off: u64, data: &[u8]) -> FsResult<usize>;
    fn create(&mut self, path: &str) -> FsResult<()>;
    fn mkdir(&mut self, path: &str) -> FsResult<()>;
    fn remove(&mut self, path: &str) -> FsResult<()>;
    fn rename(&mut self, from: &str, to: &str) -> FsResult<()>;
    fn truncate(&mut self, path: &str, size: u64) -> FsResult<()>;
}

/// تنظيف مسار وارد من نظام التشغيل إلى مسار نسبي آمن داخل الجذر.
/// يرفض: الهروب (..)، المطلق بمحرك، NUL، أسماء ويندوز المحجوزة،
/// مكوّنًا أطول من 255، عمقًا فوق 32. "\" تُعامل فاصلًا كـ"/".
pub fn normalize(raw: &str) -> FsResult<String> {
    if raw.len() > MAX_PATH || raw.contains('\0') {
        return Err(FsError::InvalidPath);
    }
    let unified = raw.replace('\\', "/");
    // محرك ويندوز أو UNC في المقدمة = محاولة خروج من الجذر
    let b = unified.as_bytes();
    if (b.len() >= 2 && b[1] == b':' && b[0].is_ascii_alphabetic()) || unified.starts_with("//") {
        return Err(FsError::InvalidPath);
    }
    let mut parts: Vec<&str> = Vec::new();
    for part in unified.split('/') {
        match part {
            "" | "." => continue,
            ".." => return Err(FsError::InvalidPath),
            p => {
                if p.len() > MAX_NAME || p.ends_with('.') || p.ends_with(' ') {
                    return Err(FsError::InvalidPath);
                }
                let stem = p.split('.').next().unwrap_or("").to_ascii_uppercase();
                if matches!(stem.as_str(),
                    "CON" | "PRN" | "AUX" | "NUL" | "COM1" | "COM2" | "COM3" | "COM4"
                    | "COM5" | "COM6" | "COM7" | "COM8" | "COM9" | "LPT1" | "LPT2"
                    | "LPT3" | "LPT4" | "LPT5" | "LPT6" | "LPT7" | "LPT8" | "LPT9") {
                    return Err(FsError::InvalidPath);
                }
                parts.push(p);
            }
        }
    }
    if parts.len() > MAX_DEPTH {
        return Err(FsError::InvalidPath);
    }
    Ok(parts.join("/"))
}

pub fn parent_of(path: &str) -> &str {
    match path.rfind('/') {
        Some(i) => &path[..i],
        None => "",
    }
}

/// بوابة موافقة الهاتف: مغلقة افتراضيًا، تُفتح بموافقة صريحة بمهلة،
/// وتُغلق فورًا عند السحب. لا عملية قراءة/كتابة بلا بوابة سارية.
#[derive(Debug, Default)]
pub struct ConsentGate {
    expires_at: u64,
    read_only: bool,
}
impl ConsentGate {
    pub fn grant(&mut self, now: u64, ttl_secs: u64, read_only: bool) {
        self.expires_at = now + ttl_secs.min(CONSENT_TTL_SECS);
        self.read_only = read_only;
    }
    pub fn revoke(&mut self) {
        self.expires_at = 0;
    }
    pub fn active(&self, now: u64) -> bool {
        self.expires_at > now
    }
    fn check(&self, now: u64, write: bool) -> FsResult<()> {
        if !self.active(now) {
            return Err(FsError::NoConsent);
        }
        if write && self.read_only {
            return Err(FsError::ReadOnly);
        }
        Ok(())
    }
}

struct Cached {
    data: Vec<u8>,
    tick: u64,
}

/// نظام الملفات فوق مخزن خلفي: كاش قراءة LRU بسقف، وكتابات مؤجلة
/// تُدمج في الكاش وتُفرَّغ للمخزن عند flush/close — تعديل مباشر من
/// أي برنامج دون نسخ أولًا، وفصل نظيف يفرّغ كل متسخ.
pub struct VDrive<S: Store> {
    pub store: S,
    pub gate: ConsentGate,
    cache: HashMap<String, Cached>,
    cache_bytes: usize,
    dirty: HashMap<String, Vec<u8>>,
    tick: u64,
}

impl<S: Store> VDrive<S> {
    pub fn new(store: S) -> Self {
        VDrive {
            store,
            gate: ConsentGate::default(),
            cache: HashMap::new(),
            cache_bytes: 0,
            dirty: HashMap::new(),
            tick: 0,
        }
    }

    fn cache_put(&mut self, path: &str, data: Vec<u8>) {
        if data.len() > CACHE_CAP {
            return;
        }
        if let Some(old) = self.cache.remove(path) {
            self.cache_bytes -= old.data.len();
        }
        while self.cache_bytes + data.len() > CACHE_CAP {
            // إخلاء الأقل استعمالًا مؤخرًا
            let victim = self.cache.iter().min_by_key(|(_, c)| c.tick)
                .map(|(k, _)| k.clone());
            match victim {
                Some(k) => {
                    let v = self.cache.remove(&k).unwrap();
                    self.cache_bytes -= v.data.len();
                }
                None => break,
            }
        }
        self.tick += 1;
        self.cache_bytes += data.len();
        self.cache.insert(path.to_string(), Cached { data, tick: self.tick });
    }

    pub fn stat(&mut self, now: u64, raw: &str) -> FsResult<Entry> {
        self.gate.check(now, false)?;
        let path = normalize(raw)?;
        if let Some(d) = self.dirty.get(&path) {
            return Ok(Entry { name: path.clone(), is_dir: false,
                size: d.len() as u64, mtime: now });
        }
        self.store.stat(&path)
    }

    pub fn list(&mut self, now: u64, raw: &str) -> FsResult<Vec<Entry>> {
        self.gate.check(now, false)?;
        let path = normalize(raw)?;
        let mut entries = self.store.list(&path)?;
        entries.retain(|e| normalize(&e.name).is_ok() && !e.name.contains('/'));
        entries.truncate(MAX_ENTRIES);
        Ok(entries)
    }

    pub fn read(&mut self, now: u64, raw: &str, off: u64, len: usize)
        -> FsResult<Vec<u8>>
    {
        self.gate.check(now, false)?;
        let path = normalize(raw)?;
        let len = len.min(MAX_CHUNK);
        if let Some(d) = self.dirty.get(&path) {
            return Ok(slice(d, off, len));
        }
        if let Some(c) = self.cache.get(&path) {
            let out = slice(&c.data, off, len);
            self.tick += 1;
            let t = self.tick;
            if let Some(c) = self.cache.get_mut(&path) { c.tick = t; }
            return Ok(out);
        }
        let data = self.store.read(&path, off, len)?;
        if off == 0 && data.len() == len {
            // قطعة أولى كاملة قد تكون الملف كله — تُخزَّن للقراءات التالية
            self.cache_put(&path, data.clone());
        }
        Ok(data)
    }

    pub fn write(&mut self, now: u64, raw: &str, off: u64, data: &[u8])
        -> FsResult<usize>
    {
        self.gate.check(now, true)?;
        let path = normalize(raw)?;
        if path.is_empty() || data.len() > MAX_CHUNK
            || off + data.len() as u64 > MAX_FILE {
            return Err(FsError::TooLarge);
        }
        // تحميل الحالي مرة واحدة ثم تعديل في الذاكرة حتى flush
        if !self.dirty.contains_key(&path) {
            let cur = match self.store.stat(&path) {
                Ok(e) if !e.is_dir => {
                    if e.size > CACHE_CAP as u64 {
                        // ملف ضخم: كتابة مباشرة بلا تحميل كامل
                        return self.store.write(&path, off, data);
                    }
                    self.store.read(&path, 0, e.size as usize)?
                }
                Ok(_) => return Err(FsError::IsDir),
                Err(FsError::NotFound) => Vec::new(),
                Err(e) => return Err(e),
            };
            self.dirty.insert(path.clone(), cur);
        }
        let buf = self.dirty.get_mut(&path).unwrap();
        let end = off as usize + data.len();
        if buf.len() < end {
            buf.resize(end, 0);
        }
        buf[off as usize..end].copy_from_slice(data);
        Ok(data.len())
    }

    /// تفريغ كل متسخ للمخزن — عند إغلاق ملف وفصل القرص وإيقاف التطبيق.
    pub fn flush(&mut self) -> FsResult<usize> {
        let paths: Vec<String> = self.dirty.keys().cloned().collect();
        let mut done = 0;
        for path in paths {
            let data = self.dirty.remove(&path).unwrap();
            match self.store.stat(&path) {
                Ok(_) => self.store.truncate(&path, 0)?,
                Err(FsError::NotFound) => self.store.create(&path)?,
                Err(e) => return Err(e),
            }
            let mut off = 0usize;
            while off < data.len() {
                let n = (data.len() - off).min(MAX_CHUNK);
                self.store.write(&path, off as u64, &data[off..off + n])?;
                off += n;
            }
            self.cache_put(&path, data);
            done += 1;
        }
        Ok(done)
    }

    pub fn create(&mut self, now: u64, raw: &str) -> FsResult<()> {
        self.gate.check(now, true)?;
        let path = normalize(raw)?;
        if path.is_empty() { return Err(FsError::InvalidPath); }
        self.store.create(&path)
    }
    pub fn mkdir(&mut self, now: u64, raw: &str) -> FsResult<()> {
        self.gate.check(now, true)?;
        let path = normalize(raw)?;
        if path.is_empty() { return Err(FsError::InvalidPath); }
        self.store.mkdir(&path)
    }
    pub fn remove(&mut self, now: u64, raw: &str) -> FsResult<()> {
        self.gate.check(now, true)?;
        let path = normalize(raw)?;
        if path.is_empty() { return Err(FsError::InvalidPath); }
        self.dirty.remove(&path);
        if let Some(old) = self.cache.remove(&path) {
            self.cache_bytes -= old.data.len();
        }
        self.store.remove(&path)
    }
    pub fn rename(&mut self, now: u64, from: &str, to: &str) -> FsResult<()> {
        self.gate.check(now, true)?;
        let (f, t) = (normalize(from)?, normalize(to)?);
        if f.is_empty() || t.is_empty() || t.starts_with(&format!("{f}/")) {
            return Err(FsError::InvalidPath);
        }
        self.flush()?;
        self.store.rename(&f, &t)
    }
    pub fn truncate(&mut self, now: u64, raw: &str, size: u64) -> FsResult<()> {
        self.gate.check(now, true)?;
        if size > MAX_FILE { return Err(FsError::TooLarge); }
        let path = normalize(raw)?;
        if let Some(d) = self.dirty.get_mut(&path) {
            d.resize(size as usize, 0);
            return Ok(());
        }
        self.store.truncate(&path, size)
    }
    pub fn cache_bytes(&self) -> usize { self.cache_bytes }
    pub fn dirty_count(&self) -> usize { self.dirty.len() }
}

fn slice(data: &[u8], off: u64, len: usize) -> Vec<u8> {
    let start = (off as usize).min(data.len());
    let end = (start + len).min(data.len());
    data[start..end].to_vec()
}

/// خطة تركيب لكل نظام: نقطة التركيب والمتطلب الخارجي الصريح.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MountPlan {
    pub target: String,
    pub driver: &'static str,
    pub requires: &'static str,
}
pub fn mount_plan(os: &str, home: &str) -> FsResult<MountPlan> {
    match os {
        "linux" => Ok(MountPlan {
            target: format!("{home}/NexusLink"),
            driver: "fuse3",
            requires: "حزمة fuse3 (fusermount3) على النظام",
        }),
        "macos" => Ok(MountPlan {
            target: format!("{home}/NexusLink"),
            driver: "macfuse",
            requires: "macFUSE مثبّتًا وموافقة امتداد نظام",
        }),
        "windows" => Ok(MountPlan {
            target: "Z:".to_string(),
            driver: "winfsp",
            requires: "WinFsp مثبّتًا (مثبّت رسمي، بلا صلاحيات مدير للتركيب)",
        }),
        _ => Err(FsError::Io(format!("نظام غير مدعوم للقرص الافتراضي: {os}"))),
    }
}
