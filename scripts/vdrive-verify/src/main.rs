// NexusLink — محرك تحقق نواة القرص الافتراضي (عقد §49)
// يضمّن vdrive_core.rs حرفيًا ويختبر: هروب مسار، بوابة موافقة،
// قراءة/كتابة/حذف/إعادة تسمية، حدود، كاش محدود، تفريغ متسخ.
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};

mod core {
    include!(concat!(env!("CARGO_MANIFEST_DIR"),
        "/../../apps/desktop/src-tauri/src/vdrive_core.rs"));
}
use core::*;

static PASS: AtomicUsize = AtomicUsize::new(0);
static FAIL: AtomicUsize = AtomicUsize::new(0);
fn check(name: &str, cond: bool) {
    if cond { PASS.fetch_add(1, Ordering::SeqCst); println!("ok {name}"); }
    else { FAIL.fetch_add(1, Ordering::SeqCst); println!("FAIL {name}"); }
}

#[derive(Default)]
struct MemStore {
    files: HashMap<String, Vec<u8>>,
    dirs: Vec<String>,
}
impl Store for MemStore {
    fn stat(&mut self, path: &str) -> FsResult<Entry> {
        if path.is_empty() || self.dirs.iter().any(|d| d == path) {
            return Ok(Entry { name: path.into(), is_dir: true, size: 0, mtime: 1 });
        }
        self.files.get(path).map(|d| Entry {
            name: path.into(), is_dir: false, size: d.len() as u64, mtime: 1,
        }).ok_or(FsError::NotFound)
    }
    fn list(&mut self, path: &str) -> FsResult<Vec<Entry>> {
        let prefix = if path.is_empty() { String::new() }
            else { format!("{path}/") };
        let mut out = Vec::new();
        for d in &self.dirs {
            if let Some(rest) = d.strip_prefix(&prefix) {
                if !rest.is_empty() && !rest.contains('/') {
                    out.push(Entry { name: rest.into(), is_dir: true, size: 0, mtime: 1 });
                }
            }
        }
        for (p, data) in &self.files {
            if let Some(rest) = p.strip_prefix(&prefix) {
                if !rest.contains('/') {
                    out.push(Entry { name: rest.into(), is_dir: false,
                        size: data.len() as u64, mtime: 1 });
                }
            }
        }
        Ok(out)
    }
    fn read(&mut self, path: &str, off: u64, len: usize) -> FsResult<Vec<u8>> {
        let d = self.files.get(path).ok_or(FsError::NotFound)?;
        let s = (off as usize).min(d.len());
        Ok(d[s..(s + len).min(d.len())].to_vec())
    }
    fn write(&mut self, path: &str, off: u64, data: &[u8]) -> FsResult<usize> {
        let buf = self.files.entry(path.into()).or_default();
        let end = off as usize + data.len();
        if buf.len() < end { buf.resize(end, 0); }
        buf[off as usize..end].copy_from_slice(data);
        Ok(data.len())
    }
    fn create(&mut self, path: &str) -> FsResult<()> {
        if self.files.contains_key(path) { return Err(FsError::Exists); }
        self.files.insert(path.into(), Vec::new());
        Ok(())
    }
    fn mkdir(&mut self, path: &str) -> FsResult<()> {
        if self.dirs.iter().any(|d| d == path) { return Err(FsError::Exists); }
        self.dirs.push(path.into());
        Ok(())
    }
    fn remove(&mut self, path: &str) -> FsResult<()> {
        if self.files.remove(path).is_some() { return Ok(()); }
        if let Some(i) = self.dirs.iter().position(|d| d == path) {
            self.dirs.remove(i);
            return Ok(());
        }
        Err(FsError::NotFound)
    }
    fn rename(&mut self, from: &str, to: &str) -> FsResult<()> {
        if let Some(d) = self.files.remove(from) {
            self.files.insert(to.into(), d);
            return Ok(());
        }
        Err(FsError::NotFound)
    }
    fn truncate(&mut self, path: &str, size: u64) -> FsResult<()> {
        let buf = self.files.get_mut(path).ok_or(FsError::NotFound)?;
        buf.resize(size as usize, 0);
        Ok(())
    }
}

fn main() {
    // 1) مسارات: هروب ومطلق ومحجوز تُرفض، العادي يُنظَّف
    check("escape rejected", normalize("../etc/passwd").is_err());
    check("nested escape rejected", normalize("a/../../b").is_err());
    check("drive rejected", normalize("C:/Windows").is_err());
    check("unc rejected", normalize("//server/share").is_err());
    check("reserved rejected", normalize("CON.txt").is_err());
    check("nul rejected", normalize("a\0b").is_err());
    check("backslash unified", normalize("DCIM\\Camera\\a.jpg").unwrap()
        == "DCIM/Camera/a.jpg");
    check("root empty", normalize("/").unwrap().is_empty());
    check("long name rejected", normalize(&"x".repeat(256)).is_err());

    // 2) بوابة موافقة: مغلقة افتراضيًا، منتهية ترفض، للقراءة فقط ترفض كتابة
    let mut drive = VDrive::new(MemStore::default());
    check("no consent read refused",
        drive.read(100, "a.txt", 0, 4) == Err(FsError::NoConsent));
    drive.gate.grant(100, 60, false);
    drive.create(100, "a.txt").unwrap();
    drive.write(100, "a.txt", 0, b"hello").unwrap();
    check("write then read dirty",
        drive.read(100, "a.txt", 0, 5).unwrap() == b"hello");
    check("expired consent refused",
        drive.read(10_000, "a.txt", 0, 5) == Err(FsError::NoConsent));
    drive.gate.grant(200, 3600, true);
    check("read-only write refused",
        drive.write(200, "a.txt", 0, b"x") == Err(FsError::ReadOnly));
    drive.gate.revoke();
    check("revoked refused",
        drive.stat(200, "a.txt") == Err(FsError::NoConsent));

    // 3) دورة كاملة: مجلد وملف وتعديل وتفريغ وإعادة تسمية وحذف
    drive.gate.grant(300, 3600, false);
    drive.mkdir(300, "DCIM").unwrap();
    drive.create(300, "DCIM/a.txt").unwrap();
    drive.write(300, "DCIM/a.txt", 0, b"0123456789").unwrap();
    drive.write(300, "DCIM/a.txt", 5, b"XY").unwrap();
    check("direct edit in place",
        drive.read(300, "DCIM/a.txt", 0, 10).unwrap() == b"01234XY789");
    check("dirty before flush", drive.dirty_count() >= 1);
    drive.flush().unwrap();
    check("flush clears dirty", drive.dirty_count() == 0);
    check("store has flushed bytes",
        drive.store.files["DCIM/a.txt"] == b"01234XY789");
    let listed = drive.list(300, "DCIM").unwrap();
    check("list entries", listed.len() == 1 && listed[0].name == "a.txt");
    drive.rename(300, "DCIM/a.txt", "DCIM/b.txt").unwrap();
    check("rename moves", drive.stat(300, "DCIM/b.txt").is_ok()
        && drive.stat(300, "DCIM/a.txt") == Err(FsError::NotFound));
    check("rename into self rejected",
        drive.rename(300, "DCIM", "DCIM/sub").is_err());
    drive.truncate(300, "DCIM/b.txt", 4).unwrap();
    check("truncate", drive.stat(300, "DCIM/b.txt").unwrap().size == 4);
    drive.remove(300, "DCIM/b.txt").unwrap();
    check("remove", drive.stat(300, "DCIM/b.txt") == Err(FsError::NotFound));
    check("remove root rejected", drive.remove(300, "/").is_err());

    // 4) حدود: قطعة ضخمة وملف فوق السقف
    check("chunk too large",
        drive.write(300, "x.bin", 0, &vec![0u8; MAX_CHUNK + 1])
            == Err(FsError::TooLarge));
    check("file too large",
        drive.write(300, "x.bin", MAX_FILE, b"x") == Err(FsError::TooLarge));

    // 5) كاش محدود: قراءات كثيرة لا تتجاوز السقف
    for i in 0..40 {
        let name = format!("f{i}.bin");
        drive.store.files.insert(name.clone(), vec![7u8; 1024 * 1024]);
        let _ = drive.read(300, &name, 0, 1024 * 1024);
    }
    check("cache capped", drive.cache_bytes() <= CACHE_CAP);

    // 6) خطة تركيب لكل نظام
    check("linux plan", mount_plan("linux", "/home/u").unwrap().driver == "fuse3");
    check("windows plan", mount_plan("windows", "C:/u").unwrap().target == "Z:");
    check("macos plan", mount_plan("macos", "/Users/u").unwrap().driver == "macfuse");
    check("unknown os refused", mount_plan("plan9", "/u").is_err());

    let (p, f) = (PASS.load(Ordering::SeqCst), FAIL.load(Ordering::SeqCst));
    println!("vdrive-verify: {p} passed, {f} failed");
    if f > 0 { std::process::exit(1); }
}
