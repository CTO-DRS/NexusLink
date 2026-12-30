//! تشغيل العمليات الفرعية بلا نوافذ كونسول على ويندوز.
//!
//! التطبيق مبني بـ `windows_subsystem = "windows"`، فأي أداة كونسول يشغّلها
//! (AkVCamManager، reg، powershell، getmac، certutil، cmd) تفتح نافذة سوداء
//! خاصة بها. فحص الكاميرا الافتراضية يتكرر كل بضع ثوانٍ، فتتوالى النوافذ
//! وتبدو كالفيروس. كل `Command` في هذا التطبيق يمر من هنا (فحص CI:
//! scripts/win-console-check.mjs). على لينكس وماك لا يتغيّر شيء.

use std::ffi::OsStr;
use std::process::Command;

/// مثل `Command::new` لكن بـ CREATE_NO_WINDOW على ويندوز.
pub fn cmd<S: AsRef<OsStr>>(program: S) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        c.creation_flags(CREATE_NO_WINDOW);
    }
    c
}
