#!/usr/bin/env bun
// §55 منصة لا تطبيق — SDK وCLI ومواصفات مفتوحة فوق القلب وNexusWire
// مصافحة حقيقية ضد خادم §52 ومعالج guard مباشر، حالة قلب §53،
// وأوامر CLI فعلية. التشغيل: bun scripts/sdk-cli-verify.mjs
import { createServer } from "node:http"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { NexusLink, NexusError } from "../sdk/index.mjs"
import { NexusWireClient, NexusWireError, NW_CHANNELS } from "../sdk/nexuswire.mjs"
import { BridgeHub, registerDirectHub } from "../src/lib/nexus/bridge-hub.ts"

const NW_PORT = 31927
const CORE_PORT = 31928
process.env.NEXUS_NEXUSWIRE = "1"
process.env.NEXUS_NEXUSWIRE_PORT = String(NW_PORT)

let pass = 0, fail = 0
const check = (name, ok) => { console.log(`${ok ? "✓" : "✗"} ${name}`); ok ? pass++ : fail++ }
const run = promisify(execFile)

// حرس loopback في SDK وعميل NexusWire
check("SDK يرفض عنوانًا خارجيًا", (() => {
  try { new NexusLink({ url: "https://example.com" }); return false }
  catch (e) { return e instanceof NexusError }
})())
check("NexusWire SDK يرفض عنوانًا خارجيًا", (() => {
  try { new NexusWireClient({ url: "ws://192.168.1.9:3017" }); return false }
  catch (e) { return e instanceof NexusWireError }
})())
check("قنوات SDK تطابق معرفات السلك §52",
  NW_CHANNELS.guard === 4 && NW_CHANNELS.security === 7 &&
  Object.keys(NW_CHANNELS).length === 7)

// معالج guard مباشر بنفس أحداث الجسر، بلا socket.io
let directCount = 0
const guardHub = new BridgeHub()
guardHub.onConnection((peer) => {
  peer.emit("guard:hello", { ip: peer.handshake.address ?? null })
  peer.on("guard:echo", (d, ack) => {
    directCount++
    if (typeof ack === "function") ack({ echo: d })
  })
})
registerDirectHub("guard", guardHub)
const { ensureNexusWire } = await import("../src/lib/nexus/nexuswire-server.ts")
ensureNexusWire()
await new Promise((r) => setTimeout(r, 300))

const nx = new NexusLink({ corePort: CORE_PORT, wirePort: NW_PORT, timeoutMs: 5000 })
const wire = await nx.wire()
check("nx.wire() يعيد عميل NexusWire", wire instanceof NexusWireClient)
const hello = []
wire.on("guard", "guard:hello", (d) => hello.push(d))
const { session } = await wire.connect()
check("مصافحة X25519 وجلسة", typeof session === "string" && session.length === 16)
await wire.join("guard")
check("انضمام guard", wire.joined.has("guard"))
await new Promise((r) => setTimeout(r, 200))
check("guard:hello يصل مشفرًا بعنوان عميل حقيقي",
  hello.length >= 1 && hello[0].ip === "127.0.0.1")
const reply = await wire.emit("guard", "guard:echo", [{ n: 7 }])
check("emit ينتظر ack التطبيق ويفك الرد",
  reply?.echo?.n === 7 && directCount === 1)
const pingMs = await wire.ping("guard")
check("ping يرد pong بزمن مقاس", Number.isFinite(pingMs) && pingMs >= 0)
check("قناة مجهولة تُرفض صراحة", await wire.join("nope")
  .then(() => false, (e) => e instanceof NexusWireError))
check("حدث محجوز يُرفض قبل الإرسال", await wire.emit("guard", "nw:evil", [])
  .then(() => false, (e) => e instanceof NexusWireError))
check("emit لقناة غير منضمة يُرفض", await wire.emit("prod", "prod:x", [])
  .then(() => false, (e) => e instanceof NexusWireError))
wire.close()

// حالة القلب §53: خادم حالة بشكل coreStatus نفسه، وفشل صريح بلا قلب
const coreHttp = createServer((req, res) => {
  if (req.url === "/status") {
    res.writeHead(200, { "content-type": "application/json" })
    res.end(JSON.stringify({ ok: true, booted: true,
      bridges: [{ name: "guard", ok: true }, { name: "nexuswire", ok: true }] }))
    return
  }
  res.writeHead(404); res.end()
})
await new Promise((r) => coreHttp.listen(CORE_PORT, "127.0.0.1", r))
const core = await nx.core()
check("nx.core() يقرأ حالة القلب وجسوره",
  core.booted === true && core.bridges.length === 2)
const dead = new NexusLink({ corePort: 31929, timeoutMs: 1000 })
check("قلب غير مقلع خطأ صريح لا حالة مخترعة", await dead.core()
  .then(() => false, (e) => e instanceof NexusError && e.status === 0))

// CLI فعلي فوق SDK نفسه
const cli = (args) => run("node", ["cli/nexus.mjs", ...args],
  { cwd: new URL("..", import.meta.url).pathname, timeout: 15000 })
const spec = JSON.parse((await cli(["spec"])).stdout)
check("CLI spec يعلن مواصفات المنصة وحدودها",
  spec.platform === "docs/platform.md" && spec.boundary.includes("محلي"))
const cliCore = JSON.parse((await cli(["core", "--core-port", String(CORE_PORT)])).stdout)
check("CLI core يقرأ حالة القلب", cliCore.booted === true)
const cliPing = JSON.parse((await cli(
  ["wire", "ping", "guard", "--wire-port", String(NW_PORT)])).stdout)
check("CLI wire ping يقيس NexusWire فعليًا",
  cliPing.channel === "guard" && Number.isFinite(cliPing.pingMs))
const cliEmit = JSON.parse((await cli(
  ["wire", "emit", "guard", "guard:echo", '[{"n":9}]',
   "--wire-port", String(NW_PORT)])).stdout)
check("CLI wire emit يرسل وينتظر ack", cliEmit?.echo?.n === 9)

coreHttp.close()
console.log(`\nsdk-cli-verify: ${pass}/${pass + fail}`)
process.exit(fail ? 1 : 0)
