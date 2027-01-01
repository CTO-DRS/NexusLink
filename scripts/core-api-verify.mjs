// §53 إثبات مسارات API فوق القلب: المعالجات في القلب بلا next،
// Next يعيد تصديرها رقيقًا، والمدخل المستقل يخدمها وحده.
import { spawn } from "child_process"
import { readFileSync, readdirSync, statSync } from "fs"
import { join } from "path"

let pass = 0, fail = 0
const ok = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? "✓" : "✗"} ${name}`) }

const walk = (dir) => readdirSync(dir).flatMap((e) => {
  const p = join(dir, e)
  return statSync(p).isDirectory() ? walk(p) : [p]
})

// 1) لا استيراد next في معالجات القلب ولا محوّله
const handlers = walk("src/lib/nexus/api").filter((f) => f.endsWith(".ts"))
ok("معالجات قلب موجودة", handlers.length >= 80)
for (const f of [...handlers, "src/lib/nexus/core-api.ts", "src/lib/nexus/api-registry.ts"]) {
  const src = readFileSync(f, "utf8")
  if (/from\s+["']next/.test(src) || /NextResponse|NextRequest/.test(src)) {
    ok(`${f} بلا next`, false)
  }
}
ok("كل معالجات القلب بلا next", true)

// 2) كل route.ts واجهة رقيقة تعيد تصدير معالج القلب، والسجل يغطيها كلها
const wrappers = walk("src/app/api").filter((f) => f.endsWith("route.ts"))
const registry = readFileSync("src/lib/nexus/api-registry.ts", "utf8")
let thin = 0, covered = 0
for (const f of wrappers) {
  const src = readFileSync(f, "utf8")
  if (src.includes('from "@/lib/nexus/api/') && !src.includes("Response.json")) thin++
  const rel = f.replace("src/app/api", "").replace("/route.ts", "")
  const url = rel === "" ? "/api" : `/api${rel}`
  if (registry.includes(`"${url}":`)) covered++
}
ok(`كل route.ts رقيق (${thin}/${wrappers.length})`, thin === wrappers.length)
ok(`السجل يغطي كل المسارات (${covered}/${wrappers.length})`, covered === wrappers.length)
ok("عدد المعالجات يساوي عدد الواجهات", handlers.length === wrappers.length)
// انحدار بناء: معالج قلب لا يستورد route.ts نسبيًا (بقايا ما قبل §53 كسرت البناء)
const routeImport = handlers.filter((f) => /from\s+["'][.][.][/]route["']/.test(readFileSync(f, "utf8")))
ok("لا استيراد ../route داخل معالجات القلب", routeImport.length === 0)

// 3) إقلاع قلب وحده وردود مسارات منه
const CORE_PORT = 3919
const child = spawn("bun", ["core/nexus-core.ts"], {
  env: { ...process.env, NEXUS_CORE_PORT: String(CORE_PORT), NEXUS_NEXUSWIRE: "1", NEXUS_COMMS_INPROCESS: "1" },
  stdio: ["ignore", "pipe", "pipe"],
})
let out = ""
child.stdout.on("data", (d) => { out += d })
child.stderr.on("data", (d) => { out += d })
const base = `http://127.0.0.1:${CORE_PORT}`
const waitHealth = async () => {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`${base}/health`); if (r.ok) return true } catch {}
    await new Promise((r) => setTimeout(r, 500))
  }
  return false
}
try {
  ok("القلب أقلع بلا Next", await waitHealth())
  const health = await (await fetch(`${base}/api/health`)).json()
  ok("/api/health من القلب", health.ok === true && health.proto === "Nexus/1.2")
  const ping = await (await fetch(`${base}/api/tools/ping`)).json()
  ok("/api/tools/ping من القلب", ping.pong === true)
  const boot = await (await fetch(`${base}/api/automation/boot`, { method: "POST" })).json()
  ok("POST /api/automation/boot من القلب", boot.ok === true)
  const search = await fetch(`${base}/api/search`)
  ok("/api/search بلا q يرد 400 كما كان", search.status === 400)
  const root = await (await fetch(`${base}/api`)).json()
  ok("/api الجذر من القلب", root.message === "Hello, world!")
  const unknown = await fetch(`${base}/api/no-such-route`)
  ok("مسار غير مسجل 404", unknown.status === 404)
  const wrong = await fetch(`${base}/api/health`, { method: "DELETE" })
  ok("طريقة غير معرّفة 405 مع Allow", wrong.status === 405 && (wrong.headers.get("allow") || "").includes("GET"))
  const body = await fetch(`${base}/api/prod/state`, {
    method: "PATCH",
    headers: { "content-type": "application/json", "x-gw-client-ip": "192.168.1.50" },
    body: JSON.stringify({ clipMode: "manual" }),
  })
  ok("حارس pc-only يرفض غير loopback عبر القلب 403", body.status === 403)
  const claim = await fetch(`${base}/api/devices/assist/claim`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "status", pendingId: "bad" }),
  })
  ok("claim يرد من القلب (400 معرّف سيئ)", claim.status === 400)
  ok("سجل الإقلاع يعلن مسارات القلب", out.includes("api routes in core"))
} finally {
  child.kill("SIGTERM")
  await new Promise((r) => setTimeout(r, 800))
  child.kill("SIGKILL")
}
console.log(`core-api-verify: ${pass}/${pass + fail}`)
process.exit(fail ? 1 : 0)
