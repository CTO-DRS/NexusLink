// إثبات §60: تصدير ثابت فعلي يخدمه خادم الواجهة §59
// يشترط out/ مبنيًا (bun run build:static) — بلا بناء يفشل صراحة
// لا يمر صامتًا. يفحص الصفحات الخمس وأصلًا حقيقيًا وnonce وCSP
// وبوابة desktop في الحزمة، وAPI لا تُبتلع (القلب يخدمها §53).
import { createServer } from "http"
import { existsSync, readFileSync, readdirSync } from "fs"
import { join } from "path"

let pass = 0, fail = 0
const ok = (name, cond) => { if (cond) pass++; else fail++; console.log(`${cond ? "✓" : "✗"} ${name}`) }

const cwd = process.cwd()
ok("out/index.html مبني", existsSync(join(cwd, "out", "index.html")))
ok("API عادت بعد البناء", existsSync(join(cwd, "src", "app", "api")))
ok("لا حجز API متبقٍ", !existsSync(join(cwd, "src", "app", "_api-static-hold")))
if (fail) { console.log(`\n${pass}/${pass + fail}`); process.exit(1) }

const { handleUiRequest, uiRoots } = await import("../src/lib/nexus/ui-server.ts")
const roots = uiRoots(cwd)
ok("أصول التصدير نفسه تخدم", roots.staticDir.includes(join("out", "_next", "static")))

const srv = createServer((req, res) => {
  if (!handleUiRequest(req, res, roots)) { res.writeHead(404); res.end() }
})
await new Promise((r) => srv.listen(0, "127.0.0.1", r))
const base = `http://127.0.0.1:${srv.address().port}`
const get = async (p) => { const r = await fetch(base + p); return [r.status, r.headers, await r.text()] }

let indexBody = ""
for (const p of ["/", "/phone", "/tv", "/controller", "/download"]) {
  const [s, h, b] = await get(p)
  if (p === "/") indexBody = b
  ok(`صفحة ${p} تخدم ثابتة`, s === 200 && b.includes("<html") && b.length > 500)
  ok(`CSP وnonce في ${p}`, (h.get("content-security-policy") ?? "").includes("nonce-") && /<script nonce="[^"]+"/.test(b))
}
const [sd, , bd] = await get("/?desktop=1")
const stripNonce = (h) => h.replace(/nonce="[^"]+"/g, "nonce=")
ok("/?desktop=1 يخدم الرئيسية والبوابة تفصل في العميل", sd === 200 && stripNonce(bd) === stripNonce(indexBody))

const asset = indexBody.match(/src="(\/_next\/static\/[^"]+\.js)"/)?.[1]
ok("أصل مذكور في الرئيسية", !!asset)
if (asset) {
  const [s, h] = await get(asset)
  ok("الأصل يخدم من out بنوعه وتخزينه الدائم", s === 200 && (h.get("content-type") ?? "").includes("javascript") && (h.get("cache-control") ?? "").includes("immutable"))
}
const [sa] = await get("/api/health")
ok("API لا تُبتلع في الثابت", sa === 404)
const [sm] = await get("/missing.js")
ok("مفقود بامتداد 404", sm === 404)

// بوابة desktop/app موجودة في حزمة العميل المبنية فعلًا
const chunksDir = join(cwd, "out", "_next", "static", "chunks")
const gate = readdirSync(chunksDir, { recursive: true })
  .filter((f) => String(f).endsWith(".js"))
  .some((f) => readFileSync(join(chunksDir, String(f)), "utf8").includes('has("desktop")'))
ok("بوابة desktop في الحزمة المبنية", gate)

srv.close()
console.log(`\n${pass}/${pass + fail}`)
process.exit(fail ? 1 : 0)
