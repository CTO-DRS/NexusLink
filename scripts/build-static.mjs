// NexusLink — بناء التصدير الثابت §60
// الصفحات الخمس تخرج إلى out/ لخادم الواجهة §59 فوق القلب.
// مسارات API لا تُصدَّر: معالجاتها في القلب §53 وتُخدم منه، وNext
// يرفض route handlers ديناميكية في export. تُحجز مؤقتًا أثناء
// البناء فقط وتعود دائمًا — نجاحًا أو فشلًا أو مقاطعة — فلا يبقى
// المستودع بلا API بعد أي خروج. وضع Next الافتراضي لا يُمس.
import { spawn } from "child_process"
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "fs"
import { join } from "path"

const root = process.cwd()
const api = join(root, "src", "app", "api")
const hold = join(root, "src", "app", "_api-static-hold")

// §62 بقايا: SIGKILL/انقطاع طاقة لا يصل معالجًا، فالحجز يبقى.
// ملف قفل برقم العملية يميز بناء حيًا (يرفض) من بقايا ميتة
// (تُستعاد تلقائيًا) بدل مطالبة يدوية بعد كل خروج قاسٍ.
const lock = join(root, "src", "app", "_api-static-hold.lock")
function pidAlive(pid) {
  try { process.kill(pid, 0); return true } catch { return false }
}
if (existsSync(hold)) {
  let owner = NaN
  try { owner = Number(readFileSync(lock, "utf8")) } catch { /* بلا قفل */ }
  if (Number.isInteger(owner) && owner !== process.pid && pidAlive(owner)) {
    console.error(`بناء ثابت حي آخر (pid ${owner}) — لا حجز ثانٍ`)
    process.exit(2)
  }
  if (!existsSync(api)) {
    renameSync(hold, api)
    console.error("استُعيد حجز API من بناء مات بإشارة قاسية")
  }
}
if (existsSync(lock)) {
  let owner = NaN
  try { owner = Number(readFileSync(lock, "utf8")) } catch { /* فاسد */ }
  if (Number.isInteger(owner) && owner !== process.pid && pidAlive(owner)) {
    console.error(`بناء ثابت حي آخر (pid ${owner}) — لا حجز ثانٍ`)
    process.exit(2)
  }
  rmSync(lock, { force: true })
}
if (!existsSync(api)) {
  console.error("src/app/api غير موجود — لا بناء من جذر خاطئ")
  process.exit(2)
}

let restored = false
let child = null
function restore() {
  if (restored) return
  restored = true
  if (existsSync(hold) && !existsSync(api)) renameSync(hold, api)
  rmSync(lock, { force: true })
}
process.on("exit", restore)
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"]) {
  process.on(sig, () => {
    if (child && !child.killed) child.kill("SIGTERM")
    restore()
    process.exit(130)
  })
}

writeFileSync(lock, String(process.pid))
renameSync(api, hold)
child = spawn(process.execPath, [join(root, "node_modules", "next", "dist", "bin", "next"), "build"], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, NEXUS_STATIC_EXPORT: "1" },
})
child.on("error", (e) => { restore(); console.error(e.message); process.exit(1) })
child.on("close", (code) => {
  restore()
  if (code === 0 && !existsSync(join(root, "out", "index.html"))) {
    console.error("البناء نجح بلا out/index.html — لا تصدير يُدّعى")
    process.exit(1)
  }
  process.exit(code ?? 1)
})
