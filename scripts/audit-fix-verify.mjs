#!/usr/bin/env bun
// §62 تدقيق عدائي للمنظومة §52–§61 — انحدار الإصلاحات المثبتة
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"

let pass = 0, fail = 0
const ok = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? "✓" : "✗"} ${name}`) }

// Origin: خاص فقط، لا أي 192.* ولا mapped عام
const { originAllowed, isLocalSocket } = await import("../src/lib/nexus/socket-security.ts")
ok("أصل 192.168 يمر", originAllowed("http://192.168.1.5:81"))
ok("أصل 192.0.2 عام يرفض", !originAllowed("http://192.0.2.1"))
ok("أصل mapped عام يرفض", !originAllowed("http://[::ffff:8.8.8.8]"))
ok("أصل 172.32 يرفض", !originAllowed("http://172.32.0.1"))
ok("أصل عام يرفض", !originAllowed("https://evil.example"))
ok("بلا أصل (أصلي) يمر", originAllowed(undefined))
ok("حارس relay غير محلي", !isLocalSocket({ address: "127.0.0.1", headers: { "x-gw-client-ip": "relay" } }))

// بوابة: زائر مرحّل بقيمة حارسة في المسارين وبوابة سياسة WS
const gw = readFileSync(new URL("../mini-services/gateway/index.cjs", import.meta.url), "utf8")
ok("بوابة HTTP مرحّل خارجي", gw.includes('headers["x-gw-client-ip"] = relayed(req) ? "relay"'))
ok("بوابة WS مرحّل خارجي", gw.includes('x-gw-client-ip: ${relayed(req) ? "relay"'))
ok("بوابة سياسة WS تشمل المرحّل", gw.includes("!isLoopbackIp(clientIp(req)) || relayed(req)"))

// خادم واجهة: بلا out لا جذر مشروع، لا مخفي، لا امتداد غريب، ترميز فاسد لا يرمي
const cwd = mkdtempSync(join(tmpdir(), "nx-audit-ui-"))
mkdirSync(join(cwd, "public"), { recursive: true })
mkdirSync(join(cwd, "db"), { recursive: true })
writeFileSync(join(cwd, ".env"), "SECRET=1")
writeFileSync(join(cwd, "db", "custom.db"), "db")
writeFileSync(join(cwd, "public", "logo.svg"), "<svg/>")
writeFileSync(join(cwd, "public", ".hidden.txt"), "x")
const { resolveUiFile, uiRoots } = await import("../src/lib/nexus/ui-server.ts")
const roots = uiRoots(cwd)
ok("بلا out الجذر ليس المشروع", roots.root.endsWith("out"))
ok(".env لا يخدم", resolveUiFile(roots, "/.env") === null)
ok("قاعدة بيانات لا تخدم", resolveUiFile(roots, "/db/custom.db") === null)
ok("مخفي في public لا يخدم", resolveUiFile(roots, "/.hidden.txt") === null)
ok("ترميز فاسد يرفض بلا رمي", resolveUiFile(roots, "/%zz") === null)
ok("public الشرعي يخدم", !!resolveUiFile(roots, "/logo.svg"))

// NexusWire: أصل عام يرفض، مفتاح صفري لا يسقط العملية
process.env.NEXUS_NEXUSWIRE = "1"
process.env.NEXUS_NEXUSWIRE_PORT = "31927"
const { ensureNexusWire } = await import("../src/lib/nexus/nexuswire-server.ts")
ensureNexusWire()
await new Promise((r) => setTimeout(r, 300))
const { nwEncode, nwEncodeJson, NW_TYPE } = await import("../src/lib/nexus/nexuswire-core.ts")
function wsHello(origin, pub) {
  return new Promise((resolve) => {
    const ws = new WebSocket("ws://127.0.0.1:31927", origin ? { headers: { origin } } : undefined)
    const done = (v) => { try { ws.close() } catch {} resolve(v) }
    const t = setTimeout(() => done("timeout"), 2000)
    ws.onopen = () => {
      const hello = nwEncodeJson({ pub: pub.toString("base64"), nonce: Buffer.alloc(16).toString("base64") })
      ws.send(nwEncode({ type: NW_TYPE.hello, channelId: 0, flags: 0, seq: 0, ack: 0, sessionId: new Uint8Array(8), payload: hello }))
    }
    ws.onmessage = () => { clearTimeout(t); done("welcome") }
    ws.onclose = () => { clearTimeout(t); done("closed") }
    ws.onerror = () => { clearTimeout(t); done("error") }
  })
}
const { generateKeyPairSync } = await import("node:crypto")
const goodPub = Buffer.from(generateKeyPairSync("x25519").publicKey.export({ format: "jwk" }).x, "base64url")
ok("NexusWire أصل عام يرفض", (await wsHello("https://evil.example", goodPub)) !== "welcome")
ok("NexusWire مفتاح صفري يغلق بلا سقوط", (await wsHello(null, Buffer.alloc(32))) !== "welcome")
ok("NexusWire مصافحة شرعية بعد الهجوم", (await wsHello(null, goodPub)) === "welcome")

// مختبر: regression-pct فاسدة خطأ صريح لا ختم مرور
const lab = spawnSync("bun", ["lab/run.mjs", "--quick", "--baseline", "lab/baseline.json", "--regression-pct", "abc"],
  { cwd: new URL("..", import.meta.url).pathname, encoding: "utf8", timeout: 60000 })
ok("مختبر NaN يرفض", lab.status === 1 && (lab.stderr ?? "").includes("regression-pct"))

// CLI: مسار مختبر مطلق لا نسبي لمجلد العمل
const cli = readFileSync(new URL("../cli/nexus.mjs", import.meta.url), "utf8")
ok("CLI مختبر بمسار مطلق", cli.includes('new URL("../lab/run.mjs", import.meta.url)'))

// قلب §53: CSRF من أصل عام يرفض قبل المعالج
const { dispatchCoreApi } = await import("../src/lib/nexus/core-api.ts")
const csrf = await dispatchCoreApi(new Request("http://127.0.0.1:3018/api/health", {
  method: "POST", headers: { origin: "https://evil.example", host: "127.0.0.1:3018" },
}))
ok("قلب CSRF أصل عام 403", csrf?.status === 403)

// تخزين: شرط فارغ يرمي لا يتحول إلى الكل
const { whereSql } = await import("../src/lib/nexus/store/sql.ts")
let threw = false
try { whereSql("ProdState", { id: {} }) } catch { threw = true }
ok("شرط تخزين فارغ يرمي", threw)
threw = false
try { whereSql("ProdState", { OR: [] }) } catch { threw = true }
ok("OR فارغ يرمي", threw)

console.log(`\n${pass}/${pass + fail}`)
process.exit(fail ? 1 : 0)
