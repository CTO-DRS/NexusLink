// إثبات §59: خادم واجهة خاص يخدم البناء الثابت فوق القلب
import { createServer } from "http"
import { mkdtempSync, mkdirSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"

let pass = 0, fail = 0
const ok = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? "✓" : "✗"} ${name}`) }

// تركيبة بناء ثابت: out/index.html + صفحة + أصل + public
const cwd = mkdtempSync(join(tmpdir(), "nx-ui-"))
mkdirSync(join(cwd, "out", "_next", "static"), { recursive: true })
mkdirSync(join(cwd, ".next", "static", "chunks"), { recursive: true })
mkdirSync(join(cwd, "public"), { recursive: true })
writeFileSync(join(cwd, "out", "index.html"), '<html><script src="/_next/static/chunks/a.js"></script><script>1</script>الرئيسية</html>')
writeFileSync(join(cwd, "out", "phone.html"), "<html>الهاتف</html>")
writeFileSync(join(cwd, ".next", "static", "chunks", "a.js"), "console.log(1)")
writeFileSync(join(cwd, "public", "logo.svg"), "<svg/>")
writeFileSync(join(cwd, "secret.txt"), "لا")

process.chdir(cwd)
const { handleUiRequest, resolveUiFile, uiRoots, uiServerEnabled } =
  await import("../src/lib/nexus/ui-server.ts")
const roots = uiRoots(cwd)
ok("جذر التصدير out عند وجود index", roots.root.endsWith("out"))
ok("إيقاف افتراضي بلا علم", !uiServerEnabled())
process.env.NEXUS_UI_SERVER = "1"
ok("تفعيل بالعلم صراحة", uiServerEnabled())
ok("هروب مسار مرفوض", resolveUiFile(roots, "/../secret.txt") === null)
ok("هروب مشفر مرفوض", resolveUiFile(roots, "/%2e%2e/secret.txt") === null)

const srv = createServer((req, res) => {
  if (!handleUiRequest(req, res, roots)) { res.writeHead(404); res.end() }
})
await new Promise((r) => srv.listen(0, "127.0.0.1", r))
const base = `http://127.0.0.1:${srv.address().port}`
const get = async (p, init) => { const r = await fetch(base + p, init); return [r.status, r.headers, await r.text()] }

let [s, h, b] = await get("/")
ok("الرئيسية تخدم", s === 200 && b.includes("الرئيسية"))
ok("CSP بالـnonce", (h.get("content-security-policy") ?? "").includes("nonce-"))
ok("nonce محقون في script", /<script nonce="[^"]+" src=/.test(b) && /<script nonce="[^"]+">1/.test(b))
ok("ترويسات أمنية", h.get("x-content-type-options") === "nosniff" && h.get("x-frame-options") === "SAMEORIGIN")
ok("HTML بلا تخزين", h.get("cache-control") === "no-cache")
;[s, h, b] = await get("/phone")
ok("صفحة phone من phone.html", s === 200 && b.includes("الهاتف"))
;[s, h, b] = await get("/_next/static/chunks/a.js")
ok("أصل ثابت بنوعه", s === 200 && (h.get("content-type") ?? "").includes("javascript"))
ok("أصل ثابت تخزين دائم", (h.get("cache-control") ?? "").includes("immutable"))
;[s, h, b] = await get("/logo.svg")
ok("public يخدم", s === 200 && b.includes("<svg"))
;[s] = await get("/api/health")
ok("API لا يبتلع", s === 404)
;[s] = await get("/missing.js")
ok("مفقود بامتداد 404 لا SPA", s === 404)
;[s, , b] = await get("/some/app/route")
ok("بديل SPA لمسار تطبيق", s === 200 && b.includes("الرئيسية"))
;[s] = await get("/", { method: "POST" })
ok("POST لا يخدم واجهة", s === 404)
srv.close()
console.log(`\nui-server-verify: ${pass}/${pass + fail}`)
process.exit(fail ? 1 : 0)
