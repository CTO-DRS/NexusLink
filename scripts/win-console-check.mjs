#!/usr/bin/env node
// ويندوز: كل عملية فرعية في تطبيق سطح المكتب تمر من winproc::cmd (CREATE_NO_WINDOW).
// السبب: التطبيق windows_subsystem="windows"، فأي Command::new لأداة كونسول
// (AkVCamManager/reg/powershell/getmac/certutil/cmd) يفتح نافذة سوداء — وفحص
// الكاميرا يتكرر فتتوالى النوافذ كالفيروس (بلاغ المالك 2026-12-30).
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

const dir = "apps/desktop/src-tauri/src"
// input_exec.rs يُضمَّن حرفيًا في scripts/enigo-verify و media-verify (لا crate::winproc
// هناك)؛ أوامره فيه لينكس فقط (pactl/amixer تحت cfg(target_os = "linux")).
const allow = new Set(["winproc.rs", "input_exec.rs"])
let bad = 0
for (const f of readdirSync(dir).filter((x) => x.endsWith(".rs"))) {
  if (allow.has(f)) continue
  readFileSync(join(dir, f), "utf8").split("\n").forEach((line, i) => {
    if (line.trim().startsWith("//")) return
    if (/\bCommand::new\(/.test(line)) {
      console.error(`✗ ${dir}/${f}:${i + 1} استعمل crate::winproc::cmd بدل Command::new: ${line.trim()}`)
      bad++
    }
  })
}
const ie = readFileSync(join(dir, "input_exec.rs"), "utf8")
if (/Command::new\("(?!pactl"|amixer")/.test(ie)) {
  console.error("✗ input_exec.rs: أمر جديد غير pactl/amixer — تأكد أنه لينكس فقط أو انقله")
  bad++
}
const main = readFileSync(join(dir, "main.rs"), "utf8")
if (!/^mod winproc;$/m.test(main)) { console.error("✗ main.rs لا يسجل mod winproc"); bad++ }
if (/pub fn media_vcam_status\(/.test(readFileSync(join(dir, "media.rs"), "utf8"))) {
  console.error("✗ media_vcam_status متزامن — يجمّد خيط الواجهة؛ اجعله async + spawn_blocking")
  bad++
}
if (bad) process.exit(1)
console.log("✓ win-console-check: لا Command::new خارج winproc (ويندوز بلا نوافذ كونسول)")
