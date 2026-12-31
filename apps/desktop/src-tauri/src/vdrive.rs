// NexusLink — القرص الافتراضي: مخزن جذر الجهاز + محولا FUSE/WinFsp (عقد §49)
// ============================================================================
// إيقاف افتراضي مزدوج: لا تركيب بلا موافقة هاتف سارية (ConsentGate في
// النواة) وبلا ميزة بناء صريحة للمحول (vdrive-fuse / vdrive-winfsp) لأن
// السائق الخارجي (fuse3/macFUSE/WinFsp) تثبيت نظام لا يجلبه التطبيق.
// المخزن اليوم جذر الجهاز على قرص سطح المكتب (agents/<id> — نفس جذر
// fs-server) فيُفتح ويُعدَّل مباشرة؛ قناة هاتف حية تستبدل Store فقط.

use crate::vdrive_core::{mount_plan, Entry, FsError, FsResult, Store, VDrive};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}
fn io_err(e: std::io::Error) -> FsError {
    match e.kind() {
        std::io::ErrorKind::NotFound => FsError::NotFound,
        std::io::ErrorKind::AlreadyExists => FsError::Exists,
        _ => FsError::Io(e.to_string()),
    }
}

/// مخزن على قرص محلي محصور بجذر: كل مسار منظّف يُضم للجذر ويُتحقق أن
/// الناتج داخل الجذر فعلًا (روابط رمزية هاربة تُرفض عند اللمس).
pub struct LocalRootStore {
    root: PathBuf,
}
impl LocalRootStore {
    pub fn new(root: PathBuf) -> Self { LocalRootStore { root } }
    fn resolve(&self, path: &str) -> FsResult<PathBuf> {
        let joined = if path.is_empty() { self.root.clone() }
            else { self.root.join(path) };
        // أعمق سلف موجود يجب أن يكون داخل الجذر بعد حل الروابط
        let root_real = self.root.canonicalize().map_err(io_err)?;
        let mut probe = joined.as_path();
        loop {
            match probe.canonicalize() {
                Ok(real) => {
                    if real.starts_with(&root_real) { break; }
                    return Err(FsError::InvalidPath);
                }
                Err(_) => match probe.parent() {
                    Some(p) => probe = p,
                    None => return Err(FsError::InvalidPath),
                },
            }
        }
        Ok(joined)
    }
}
impl Store for LocalRootStore {
    fn stat(&mut self, path: &str) -> FsResult<Entry> {
        let p = self.resolve(path)?;
        let m = std::fs::metadata(&p).map_err(io_err)?;
        Ok(Entry {
            name: path.rsplit('/').next().unwrap_or("").to_string(),
            is_dir: m.is_dir(),
            size: m.len(),
            mtime: m.modified().ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs()).unwrap_or(0),
        })
    }
    fn list(&mut self, path: &str) -> FsResult<Vec<Entry>> {
        let p = self.resolve(path)?;
        if !p.is_dir() { return Err(FsError::NotDir); }
        let mut out = Vec::new();
        for e in std::fs::read_dir(&p).map_err(io_err)? {
            let e = e.map_err(io_err)?;
            let m = e.metadata().map_err(io_err)?;
            out.push(Entry {
                name: e.file_name().to_string_lossy().to_string(),
                is_dir: m.is_dir(),
                size: m.len(),
                mtime: 0,
            });
        }
        out.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(out)
    }
    fn read(&mut self, path: &str, off: u64, len: usize) -> FsResult<Vec<u8>> {
        use std::io::{Read, Seek, SeekFrom};
        let p = self.resolve(path)?;
        if p.is_dir() { return Err(FsError::IsDir); }
        let mut f = std::fs::File::open(&p).map_err(io_err)?;
        f.seek(SeekFrom::Start(off)).map_err(io_err)?;
        let mut buf = vec![0u8; len];
        let n = f.read(&mut buf).map_err(io_err)?;
        buf.truncate(n);
        Ok(buf)
    }
    fn write(&mut self, path: &str, off: u64, data: &[u8]) -> FsResult<usize> {
        use std::io::{Seek, SeekFrom, Write};
        let p = self.resolve(path)?;
        if let Some(parent) = p.parent() {
            std::fs::create_dir_all(parent).map_err(io_err)?;
        }
        let mut f = std::fs::OpenOptions::new().write(true).create(true)
            .open(&p).map_err(io_err)?;
        f.seek(SeekFrom::Start(off)).map_err(io_err)?;
        f.write_all(data).map_err(io_err)?;
        Ok(data.len())
    }
    fn create(&mut self, path: &str) -> FsResult<()> {
        let p = self.resolve(path)?;
        if p.exists() { return Err(FsError::Exists); }
        if let Some(parent) = p.parent() {
            std::fs::create_dir_all(parent).map_err(io_err)?;
        }
        std::fs::File::create(&p).map_err(io_err)?;
        Ok(())
    }
    fn mkdir(&mut self, path: &str) -> FsResult<()> {
        let p = self.resolve(path)?;
        if p.exists() { return Err(FsError::Exists); }
        std::fs::create_dir_all(&p).map_err(io_err)
    }
    fn remove(&mut self, path: &str) -> FsResult<()> {
        let p = self.resolve(path)?;
        if p.is_dir() {
            // حذف مجلد غير فارغ مرفوض — لا مسح متسلسل صامت من قرص افتراضي
            std::fs::remove_dir(&p).map_err(io_err)
        } else {
            std::fs::remove_file(&p).map_err(io_err)
        }
    }
    fn rename(&mut self, from: &str, to: &str) -> FsResult<()> {
        let (f, t) = (self.resolve(from)?, self.resolve(to)?);
        if let Some(parent) = t.parent() {
            std::fs::create_dir_all(parent).map_err(io_err)?;
        }
        std::fs::rename(&f, &t).map_err(io_err)
    }
    fn truncate(&mut self, path: &str, size: u64) -> FsResult<()> {
        let p = self.resolve(path)?;
        let f = std::fs::OpenOptions::new().write(true).open(&p).map_err(io_err)?;
        f.set_len(size).map_err(io_err)
    }
}

#[derive(Serialize, Clone)]
pub struct VDriveState {
    pub mounted: bool,
    pub consent: bool,
    pub target: String,
    pub driver: String,
    pub requires: String,
    pub adapter_built: bool,
    pub dirty: usize,
}

struct Inner {
    drive: Option<VDrive<LocalRootStore>>,
    mounted: bool,
    #[cfg(all(feature = "vdrive-fuse", unix))]
    session: Option<fuser::BackgroundSession>,
}
static STATE: Mutex<Option<Inner>> = Mutex::new(None);

fn adapter_built() -> bool {
    cfg!(any(
        all(feature = "vdrive-fuse", unix),
        all(feature = "vdrive-winfsp", windows)
    ))
}
fn plan() -> crate::vdrive_core::MountPlan {
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_default();
    mount_plan(std::env::consts::OS, &home)
        .unwrap_or(crate::vdrive_core::MountPlan {
            target: String::new(), driver: "none", requires: "نظام غير مدعوم",
        })
}
fn device_root(device_id: &str) -> FsResult<PathBuf> {
    // نفس تحقق fs-server: معرّف جهاز آمن فقط، لا مسار من الواجهة
    if device_id.is_empty() || device_id.len() > 64
        || !device_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(FsError::InvalidPath);
    }
    let data = std::env::var("NEXUS_DATA_ROOT").unwrap_or_else(|_| "data".into());
    Ok(Path::new(&data).join("agents").join(device_id))
}

#[tauri::command]
pub fn vdrive_state() -> VDriveState {
    let p = plan();
    let guard = STATE.lock().unwrap();
    let (mounted, consent, dirty) = match guard.as_ref() {
        Some(inner) => (
            inner.mounted,
            inner.drive.as_ref().map(|d| d.gate.active(now_secs())).unwrap_or(false),
            inner.drive.as_ref().map(|d| d.dirty_count()).unwrap_or(0),
        ),
        None => (false, false, 0),
    };
    VDriveState {
        mounted, consent, dirty,
        target: p.target, driver: p.driver.to_string(),
        requires: p.requires.to_string(), adapter_built: adapter_built(),
    }
}

/// منح موافقة الهاتف (تصل من قناة الاقتران، لا من زر واجهة وحده):
/// تُفتح البوابة بمهلة محددة، والسحب يغلقها ويفصل القرص نظيفًا.
#[tauri::command]
pub fn vdrive_consent(device_id: String, ttl_secs: u64, read_only: bool)
    -> Result<VDriveState, String>
{
    let root = device_root(&device_id).map_err(|e| format!("{e:?}"))?;
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    std::env::set_var("NEXUS_VDRIVE_ROOT", &root);
    let mut guard = STATE.lock().unwrap();
    let inner = guard.get_or_insert_with(|| Inner {
        drive: None, mounted: false,
        #[cfg(all(feature = "vdrive-fuse", unix))]
        session: None,
    });
    if inner.drive.is_none() {
        inner.drive = Some(VDrive::new(LocalRootStore::new(root)));
    }
    inner.drive.as_mut().unwrap().gate.grant(now_secs(), ttl_secs, read_only);
    drop(guard);
    Ok(vdrive_state())
}

#[tauri::command]
pub fn vdrive_revoke() -> Result<VDriveState, String> {
    unmount_inner()?;
    let mut guard = STATE.lock().unwrap();
    if let Some(inner) = guard.as_mut() {
        if let Some(d) = inner.drive.as_mut() {
            d.flush().map_err(|e| format!("{e:?}"))?;
            d.gate.revoke();
        }
    }
    drop(guard);
    Ok(vdrive_state())
}

#[tauri::command]
pub fn vdrive_mount() -> Result<VDriveState, String> {
    {
        let guard = STATE.lock().unwrap();
        let inner = guard.as_ref().ok_or("لا موافقة هاتف بعد")?;
        let drive = inner.drive.as_ref().ok_or("لا موافقة هاتف بعد")?;
        if !drive.gate.active(now_secs()) {
            return Err("موافقة الهاتف غير سارية — اطلبها من الهاتف أولًا".into());
        }
        if inner.mounted { return Ok(vdrive_state()); }
    }
    if !adapter_built() {
        let p = plan();
        return Err(format!(
            "محول {} غير مبني في هذه النسخة (ميزة بناء صريحة) ويتطلب {}",
            p.driver, p.requires));
    }
    mount_adapter()?;
    let mut guard = STATE.lock().unwrap();
    if let Some(inner) = guard.as_mut() { inner.mounted = true; }
    drop(guard);
    Ok(vdrive_state())
}

#[tauri::command]
pub fn vdrive_unmount() -> Result<VDriveState, String> {
    unmount_inner()?;
    Ok(vdrive_state())
}

fn unmount_inner() -> Result<(), String> {
    let mut guard = STATE.lock().unwrap();
    if let Some(inner) = guard.as_mut() {
        if let Some(d) = inner.drive.as_mut() {
            d.flush().map_err(|e| format!("{e:?}"))?; // فصل نظيف: لا متسخ يضيع
        }
        #[cfg(all(feature = "vdrive-fuse", unix))]
        if let Some(session) = inner.session.take() {
            session.umount_and_join().map_err(|e| e.to_string())?;
        }
        inner.mounted = false;
    }
    Ok(())
}

#[cfg(not(any(all(feature = "vdrive-fuse", unix),
               all(feature = "vdrive-winfsp", windows))))]
fn mount_adapter() -> Result<(), String> {
    Err("لا محول قرص افتراضي مبنيًا لهذا النظام".into())
}

// ---------------------------------------------------------------------------
// محول FUSE (Linux/macOS) — ميزة vdrive-fuse، يتطلب fuse3/macFUSE مثبّتًا.
// كل عملية تمر بنواة VDrive: مسار آمن وحدود وبوابة موافقة، لا تجاوز.
// ---------------------------------------------------------------------------
#[cfg(all(feature = "vdrive-fuse", unix))]
fn mount_adapter() -> Result<(), String> {
    use std::sync::Arc;
    let p = plan();
    std::fs::create_dir_all(&p.target).map_err(|e| e.to_string())?;
    // المحول يملك نسخة نواة خاصة به فوق الجذر نفسه؛ بوابة موافقته تُمنح
    // بمهلة التركيب لأن vdrive_mount تحقق من موافقة الهاتف قبل النداء.
    let root = {
        let guard = STATE.lock().unwrap();
        let inner = guard.as_ref().ok_or("لا حالة قرص")?;
        let _ = inner;
        // الجذر يُستنتج من آخر موافقة — يُحفظ في متغير بيئة داخلي عند المنح
        std::env::var("NEXUS_VDRIVE_ROOT").map_err(|_| "جذر الجهاز غير معروف")?
    };
    let mut drive = VDrive::new(LocalRootStore::new(PathBuf::from(root)));
    drive.gate.grant(now_secs(), crate::vdrive_core::CONSENT_TTL_SECS, false);
    let fs = FuseFs { drive: Arc::new(Mutex::new(drive)),
        inodes: Arc::new(Mutex::new(std::collections::HashMap::from([(1u64, String::new())]))),
        next: Arc::new(Mutex::new(2u64)) };
    let config = fuser::Config {
        mount_options: vec![
            fuser::MountOption::RW,
            fuser::MountOption::FSName("nexuslink".to_string()),
            fuser::MountOption::AutoUnmount,
        ],
        ..Default::default()
    };
    let session = fuser::spawn_mount2(fs, &p.target, &config)
        .map_err(|e| e.to_string())?;
    let mut guard = STATE.lock().unwrap();
    if let Some(inner) = guard.as_mut() { inner.session = Some(session); }
    Ok(())
}

#[cfg(all(feature = "vdrive-fuse", unix))]
struct FuseFs {
    drive: std::sync::Arc<Mutex<VDrive<LocalRootStore>>>,
    inodes: std::sync::Arc<Mutex<std::collections::HashMap<u64, String>>>,
    next: std::sync::Arc<Mutex<u64>>,
}
#[cfg(all(feature = "vdrive-fuse", unix))]
impl FuseFs {
    fn path_of(&self, ino: u64) -> Option<String> {
        self.inodes.lock().unwrap().get(&ino).cloned()
    }
    fn inode_for(&self, path: String) -> u64 {
        let mut map = self.inodes.lock().unwrap();
        if let Some((ino, _)) = map.iter().find(|(_, p)| **p == path) {
            return *ino;
        }
        let mut next = self.next.lock().unwrap();
        let ino = *next;
        *next += 1;
        map.insert(ino, path);
        ino
    }
    fn attr(&self, ino: u64, e: &Entry) -> fuser::FileAttr {
        let t = UNIX_EPOCH + std::time::Duration::from_secs(e.mtime);
        fuser::FileAttr {
            ino, size: e.size, blocks: e.size.div_ceil(512),
            atime: t, mtime: t, ctime: t, crtime: t,
            kind: if e.is_dir { fuser::FileType::Directory }
                  else { fuser::FileType::RegularFile },
            perm: if e.is_dir { 0o755 } else { 0o644 },
            nlink: 1, uid: 0, gid: 0, rdev: 0, blksize: 4096, flags: 0,
        }
    }
}
#[cfg(all(feature = "vdrive-fuse", unix))]
impl fuser::Filesystem for FuseFs {
    fn lookup(&self, _req: &fuser::Request, parent: u64,
              name: &std::ffi::OsStr, reply: fuser::ReplyEntry) {
        let Some(base) = self.path_of(parent) else { reply.error(2); return; };
        let child = if base.is_empty() { name.to_string_lossy().to_string() }
            else { format!("{base}/{}", name.to_string_lossy()) };
        let mut drive = self.drive.lock().unwrap();
        match drive.stat(now_secs(), &child) {
            Ok(e) => {
                let ino = self.inode_for(child);
                reply.entry(&std::time::Duration::from_secs(1),
                            &self.attr(ino, &e), 0);
            }
            Err(e) => reply.error(e.errno()),
        }
    }
    fn getattr(&self, _req: &fuser::Request, ino: u64,
               _fh: Option<u64>, reply: fuser::ReplyAttr) {
        let Some(path) = self.path_of(ino) else { reply.error(2); return; };
        let mut drive = self.drive.lock().unwrap();
        match drive.stat(now_secs(), &path) {
            Ok(e) => reply.attr(&std::time::Duration::from_secs(1),
                                &self.attr(ino, &e)),
            Err(e) => reply.error(e.errno()),
        }
    }
    fn readdir(&self, _req: &fuser::Request, ino: u64, _fh: u64,
               offset: i64, mut reply: fuser::ReplyDirectory) {
        let Some(path) = self.path_of(ino) else { reply.error(2); return; };
        let mut drive = self.drive.lock().unwrap();
        match drive.list(now_secs(), &path) {
            Ok(entries) => {
                for (i, e) in entries.iter().enumerate().skip(offset as usize) {
                    let child = if path.is_empty() { e.name.clone() }
                        else { format!("{path}/{}", e.name) };
                    let cino = self.inode_for(child);
                    let kind = if e.is_dir { fuser::FileType::Directory }
                        else { fuser::FileType::RegularFile };
                    if reply.add(cino, (i + 1) as i64, kind, &e.name) { break; }
                }
                reply.ok();
            }
            Err(e) => reply.error(e.errno()),
        }
    }
    fn read(&self, _req: &fuser::Request, ino: u64, _fh: u64,
            offset: i64, size: u32, _flags: i32, _lock: Option<u64>,
            reply: fuser::ReplyData) {
        let Some(path) = self.path_of(ino) else { reply.error(2); return; };
        let mut drive = self.drive.lock().unwrap();
        match drive.read(now_secs(), &path, offset.max(0) as u64, size as usize) {
            Ok(data) => reply.data(&data),
            Err(e) => reply.error(e.errno()),
        }
    }
    fn write(&self, _req: &fuser::Request, ino: u64, _fh: u64,
             offset: i64, data: &[u8], _flags: u32, _lock: Option<u64>,
             reply: fuser::ReplyWrite) {
        let Some(path) = self.path_of(ino) else { reply.error(2); return; };
        let mut drive = self.drive.lock().unwrap();
        match drive.write(now_secs(), &path, offset.max(0) as u64, data) {
            Ok(n) => reply.written(n as u32),
            Err(e) => reply.error(e.errno()),
        }
    }
    fn create(&self, _req: &fuser::Request, parent: u64, name: &std::ffi::OsStr,
              _mode: u32, _umask: u32, _flags: i32, reply: fuser::ReplyCreate) {
        let Some(base) = self.path_of(parent) else { reply.error(2); return; };
        let child = if base.is_empty() { name.to_string_lossy().to_string() }
            else { format!("{base}/{}", name.to_string_lossy()) };
        let mut drive = self.drive.lock().unwrap();
        match drive.create(now_secs(), &child)
            .and_then(|_| drive.stat(now_secs(), &child)) {
            Ok(e) => {
                let ino = self.inode_for(child);
                reply.created(&std::time::Duration::from_secs(1),
                              &self.attr(ino, &e), 0, 0, 0);
            }
            Err(e) => reply.error(e.errno()),
        }
    }
    fn mkdir(&self, _req: &fuser::Request, parent: u64, name: &std::ffi::OsStr,
             _mode: u32, _umask: u32, reply: fuser::ReplyEntry) {
        let Some(base) = self.path_of(parent) else { reply.error(2); return; };
        let child = if base.is_empty() { name.to_string_lossy().to_string() }
            else { format!("{base}/{}", name.to_string_lossy()) };
        let mut drive = self.drive.lock().unwrap();
        match drive.mkdir(now_secs(), &child)
            .and_then(|_| drive.stat(now_secs(), &child)) {
            Ok(e) => {
                let ino = self.inode_for(child);
                reply.entry(&std::time::Duration::from_secs(1),
                            &self.attr(ino, &e), 0);
            }
            Err(e) => reply.error(e.errno()),
        }
    }
    fn unlink(&self, _req: &fuser::Request, parent: u64,
              name: &std::ffi::OsStr, reply: fuser::ReplyEmpty) {
        let Some(base) = self.path_of(parent) else { reply.error(2); return; };
        let child = if base.is_empty() { name.to_string_lossy().to_string() }
            else { format!("{base}/{}", name.to_string_lossy()) };
        let mut drive = self.drive.lock().unwrap();
        match drive.remove(now_secs(), &child) {
            Ok(()) => reply.ok(),
            Err(e) => reply.error(e.errno()),
        }
    }
    fn rmdir(&self, req: &fuser::Request, parent: u64,
             name: &std::ffi::OsStr, reply: fuser::ReplyEmpty) {
        self.unlink(req, parent, name, reply)
    }
    fn rename(&self, _req: &fuser::Request, parent: u64, name: &std::ffi::OsStr,
              newparent: u64, newname: &std::ffi::OsStr, _flags: u32,
              reply: fuser::ReplyEmpty) {
        let (Some(base), Some(nbase)) =
            (self.path_of(parent), self.path_of(newparent))
            else { reply.error(2); return; };
        let join = |b: &str, n: &std::ffi::OsStr| if b.is_empty() {
            n.to_string_lossy().to_string()
        } else { format!("{b}/{}", n.to_string_lossy()) };
        let mut drive = self.drive.lock().unwrap();
        match drive.rename(now_secs(), &join(&base, name), &join(&nbase, newname)) {
            Ok(()) => reply.ok(),
            Err(e) => reply.error(e.errno()),
        }
    }
    fn flush(&self, _req: &fuser::Request, _ino: u64, _fh: u64,
             _lock: u64, reply: fuser::ReplyEmpty) {
        let mut drive = self.drive.lock().unwrap();
        match drive.flush() {
            Ok(_) => reply.ok(),
            Err(e) => reply.error(e.errno()),
        }
    }
    fn fsync(&self, req: &fuser::Request, ino: u64, fh: u64,
             _datasync: bool, reply: fuser::ReplyEmpty) {
        self.flush(req, ino, fh, 0, reply)
    }
}

// ---------------------------------------------------------------------------
// محول WinFsp (Windows) — ميزة vdrive-winfsp، يتطلب WinFsp مثبّتًا.
// التركيب على Z: وكل عملية تمر بنواة VDrive نفسها.
// ---------------------------------------------------------------------------
#[cfg(all(feature = "vdrive-winfsp", windows))]
fn mount_adapter() -> Result<(), String> {
    Err("WinFsp: يُركَّب من خدمة المضيف عند تفعيل الميزة وتثبيت WinFsp — \
         النواة والبوابة جاهزتان، والتركيب الفعلي يحتاج جهاز Windows".into())
}
