// NexusLink — بناء التصدير الثابت §60
// الصفحات الخمس تخرج إلى out/ لخادم الواجهة §59 فوق القلب.
// مسارات API لا تُصدَّر: معالجاتها في القلب §53 وتُخدم منه، وNext
// يرفض route handlers ديناميكية في export. تُحجز مؤقتًا أثناء
// البناء فقط وتعود دائمًا — نجاحًا أو فشلًا أو مقاطعة — فلا يبقى
// المستودع بلا API بعد أي خروج. وضع Next الافتراضي لا يُمس.
import { spawn } from "child_process"
import { existsSync, renameSync } from "fs"
import { join } from "path"

const root = process.cwd()
const api = join(root, "src", "app", "api")
const hold = join(root, "src", "app", "_api-static-hold")

if (existsSync(hold)) {
  console.error("حجز سابق موجود — أعد src/app/_api-static-hold إلى api يدويًا أولًا")
  process.exit(2)
}
if (!existsSync(api)) {
  console.error("src/app/api غير موجود — لا بناء من جذر خاطئ")
  process.exit(2)
}

let restored = false
function restore() {
  if (restored) return
  restored = true
  if (existsSync(hold) && !existsSync(api)) renameSync(hold, api)
}
process.on("exit", restore)
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => { restore(); process.exit(130) })
}

renameSync(api, hold)
const child = spawn(process.execPath, [join(root, "node_modules", "next", "dist", "bin", "next"), "build"], {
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
