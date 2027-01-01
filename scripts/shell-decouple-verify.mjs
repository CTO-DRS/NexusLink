// فحص عقد القشرتين §61 — لا تسريب قشرة خارج محولها، وسلوك المحول
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"

let pass = 0, fail = 0
const ok = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? "✓" : "✗"} ${name}`) }
function walk(dir, exts, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (statSync(p).isDirectory()) { if (!["node_modules", "build", ".next", "out"].includes(e)) walk(p, exts, out) }
    else if (exts.some((x) => e.endsWith(x))) out.push(p)
  }
  return out
}
// 1) لا __TAURI__ في src خارج المحول
const leaks = walk("src", [".ts", ".tsx"])
  .filter((p) => !p.endsWith("src/lib/tauri.ts"))
  .filter((p) => readFileSync(p, "utf8").includes("__TAURI__"))
ok(`لا __TAURI__ خارج المحول (تسريبات: ${leaks.length})`, leaks.length === 0)
// 2) لا تعريف قناة وكيل في lib خارج البوابة
const dleaks = walk("nexuslink_mobile/lib", [".dart"])
  .filter((p) => !p.endsWith("shell_gateway.dart"))
  .filter((p) => /MethodChannel\('nexuslink\/agent'\)|EventChannel\('nexuslink\/agent\/events'\)/.test(readFileSync(p, "utf8")))
ok(`لا قناة وكيل خارج البوابة (تسريبات: ${dleaks.length})`, dleaks.length === 0)
// 3) سلوك المحول خارج القشرة
const shell = await import("../src/lib/tauri.ts")
ok("خارج القشرة isShell=false", shell.isShell() === false && shell.isTauri() === false)
ok("خارج القشرة listen/dialog null",
  (await shell.shellListen("x", () => {})) === null && (await shell.shellDialogOpen({})) === null)
ok("خارج القشرة channel null", shell.shellChannel() === null)
let rejected = false
try { await shell.shellInvoke("x") } catch { rejected = true }
ok("خارج القشرة invoke يرفض", rejected)
// 4) داخل قشرة وهمية: invoke/listen/dialog/channel تمر حرفيًا
const calls = []
globalThis.window = { __TAURI__: {
  core: {
    invoke: async (cmd, args) => { calls.push([cmd, args]); return { ok: cmd } },
    Channel: class { onmessage = null },
  },
  event: { listen: async (n, f) => { f({ payload: n }); return () => calls.push(["un", n]) } },
  dialog: { open: async (o) => (o.directory ? "/tmp/x" : null) },
} }
ok("داخل القشرة isShell=true", shell.isShell() === true)
ok("invoke يمر بالوسائط حرفيًا",
  (await shell.shellInvoke("clip_apply", { kind: "text" })).ok === "clip_apply" &&
  calls[0][1].kind === "text")
let heard = null
const un = await shell.shellListen("desktop://power", (e) => { heard = e.payload })
ok("listen يوصل الحمولة ويرجع إلغاءً", heard === "desktop://power" && typeof un === "function")
ok("dialog يمر بالخيارات", (await shell.shellDialogOpen({ directory: true })) === "/tmp/x")
ok("channel يُبنى من القشرة", shell.shellChannel() !== null)
ok("الأسماء القديمة مستعارة حرفية", shell.tauriInvoke === shell.shellInvoke && shell.isTauri === shell.isShell)
// 5) الجرد موثق
const doc = readFileSync("docs/shells.md", "utf8")
ok("جرد القشرتين موثق ببوابات استبدال", doc.includes("Tauri") && doc.includes("Flutter") && doc.includes("بوابات الاستبدال"))
console.log(`\nshell-decouple-verify: ${pass}/${pass + fail}`)
process.exit(fail ? 1 : 0)
