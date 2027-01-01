#!/usr/bin/env bun
// §62 بقايا التدقيق — symlink، معاملات ذرية، حجز API، قائمتا سماح
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, existsSync, renameSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"

let pass = 0, fail = 0
const ok = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? "✓" : "✗"} ${name}`) }

// symlink داخل out/public يشير خارج الجذر لا يُخدم، والداخلي يخدم
const cwd = mkdtempSync(join(tmpdir(), "nx-audit-rest-"))
mkdirSync(join(cwd, "out"), { recursive: true })
mkdirSync(join(cwd, "public"), { recursive: true })
writeFileSync(join(cwd, "secret.txt"), "SECRET")
writeFileSync(join(cwd, "out", "index.html"), "<html/>")
writeFileSync(join(cwd, "out", "real.txt"), "real")
symlinkSync(join(cwd, "secret.txt"), join(cwd, "out", "leak.txt"))
symlinkSync(join(cwd, "secret.txt"), join(cwd, "public", "leak2.txt"))
symlinkSync(join(cwd, "out", "real.txt"), join(cwd, "out", "alias.txt"))
symlinkSync(cwd, join(cwd, "out", "dirlink"))
const { resolveUiFile, uiRoots } = await import("../src/lib/nexus/ui-server.ts")
const roots = uiRoots(cwd)
ok("symlink ملف خارج out يرفض", resolveUiFile(roots, "/leak.txt") === null)
ok("symlink ملف خارج public يرفض", resolveUiFile(roots, "/leak2.txt") === null)
ok("symlink مجلد هارب يرفض", resolveUiFile(roots, "/dirlink/secret.txt") === null)
ok("symlink داخلي يخدم", !!resolveUiFile(roots, "/alias.txt"))
ok("ملف حقيقي يخدم", !!resolveUiFile(roots, "/real.txt"))

// معاملات تخزين ذرية على قاعدة فارغة
process.env.DATABASE_URL = `file:${join(cwd, "t.db")}`
const { createStoreClient } = await import("../src/lib/nexus/store/index.ts")
const db = createStoreClient()
const before = await db.prodClip.count()
try {
  await db.$transaction(async (tx) => {
    await tx.prodClip.create({ data: { deviceId: "tx", deviceName: "فحص", content: "يتراجع" } })
    await new Promise((r) => setTimeout(r, 10))
    throw new Error("boom")
  })
} catch { /* متوقع */ }
ok("معاملة غير متزامنة فاشلة تتراجع كلها", (await db.prodClip.count()) === before)
await db.$transaction(async (tx) => {
  await tx.prodClip.createMany({
    data: [
      { deviceId: "tx", deviceName: "فحص", content: "أ" },
      { deviceId: "tx", deviceName: "فحص", content: "ب" },
    ],
  })
})
ok("متداخلة createMany داخل معاملة تلتزم", (await db.prodClip.count()) === before + 2)
let arrayRejected = false
try { await db.$transaction([Promise.resolve(1)]) } catch { arrayRejected = true }
ok("صيغة مصفوفة ترفض صراحة لا تدعي ذرية", arrayRejected)
const [r1, r2] = await Promise.allSettled([
  db.$transaction(async (tx) => {
    await tx.prodClip.create({ data: { deviceId: "tx", deviceName: "فحص", content: "متزامن1" } })
    await new Promise((r) => setTimeout(r, 20))
  }),
  db.$transaction(async (tx) => {
    await tx.prodClip.create({ data: { deviceId: "tx", deviceName: "فحص", content: "متزامن2" } })
  }),
])
ok("معاملتان متزامنتان تتسلسلان بلا كسر", r1.status === "fulfilled" && r2.status === "fulfilled"
  && (await db.prodClip.count()) === before + 4)

// حجز API: بقايا ميتة تُستعاد، وقفل حي يرفض — بمحاكاة مجلد مؤقت
const bs = readFileSync(new URL("./build-static.mjs", import.meta.url), "utf8")
ok("حجز API يستعيد بقايا ميتة", bs.includes("استُعيد حجز API من بناء مات بإشارة قاسية"))
ok("حجز API يرفض بناء حيًا آخر", bs.includes("بناء ثابت حي آخر"))
ok("حجز API يعالج SIGHUP/SIGQUIT", bs.includes('"SIGHUP"') && bs.includes('"SIGQUIT"'))
const sim = mkdtempSync(join(tmpdir(), "nx-hold-"))
mkdirSync(join(sim, "src", "app"), { recursive: true })
mkdirSync(join(sim, "src", "app", "_api-static-hold"), { recursive: true })
writeFileSync(join(sim, "src", "app", "_api-static-hold.lock"), "999999")
const dead = spawnSync(process.execPath, [new URL("./build-static.mjs", import.meta.url).pathname],
  { cwd: sim, encoding: "utf8" })
ok("بقايا قفل ميت تستعيد api قبل فشل البناء",
  existsSync(join(sim, "src", "app", "api")) && !existsSync(join(sim, "src", "app", "_api-static-hold")))

// قائمتا سماح: كل مستعمل فعليًا داخل القائمة، وغريب يرفض
const tauri = readFileSync(new URL("../src/lib/tauri.ts", import.meta.url), "utf8")
ok("محول قشرة يرفض أمرًا خارج القائمة", tauri.includes("أمر قشرة غير مسموح"))
ok("محول قشرة يرفض حدثًا خارج القائمة", tauri.includes("SHELL_EVENTS.has(name)"))
const dart = readFileSync(new URL("../nexuslink_mobile/lib/data/shell_gateway.dart", import.meta.url), "utf8")
ok("بوابة Dart ترفض أسلوبًا خارج القائمة", dart.includes("shell-method-not-allowed"))
const { execSync } = await import("node:child_process")
const used = execSync(
  "grep -rhoE \"invokeMethod(<[^>]*>)?\\\\('[A-Za-z0-9_]+'\" nexuslink_mobile/lib | grep -oE \"'[A-Za-z0-9_]+'\" | tr -d \"'\" | sort -u",
  { cwd: new URL("..", import.meta.url).pathname, encoding: "utf8" }).trim().split("\n")
ok("كل أسلوب Dart مستعمل في القائمة", used.every((m) => dart.includes(`'${m}'`)))

console.log(`\n${pass}/${pass + fail}`)
process.exit(fail ? 1 : 0)
