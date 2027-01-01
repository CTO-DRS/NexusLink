#!/usr/bin/env bun
// §58 تقليل socket.io — القناة الموحدة ترحّل مباشرة لسجل المعالجات
// خلف NEXUS_UNIFIED_DIRECT=1، وحذفه يرجع الترحيل الداخلي حرفيًا.
// التشغيل: bun scripts/socketio-reduce-verify.mjs
import { createServer } from "node:http"
import { readFileSync, readdirSync } from "node:fs"
import { Server } from "socket.io"
import { io } from "socket.io-client"
import { BridgeHub, registerDirectHub } from "../src/lib/nexus/bridge-hub.ts"

const UNIFIED_PORT = 32912, AUTO_PORT = 32908, GUARD_PORT = 32906
process.env.NEXUS_UNIFIED_PORT = String(UNIFIED_PORT)
process.env.NEXUS_CHAN_PORT_GUARD = String(GUARD_PORT)
process.env.NEXUS_CHAN_PORT_AUTOMATION = String(AUTO_PORT)
process.env.NEXUS_UNIFIED_DIRECT = "1"

let pass = 0, fail = 0
const check = (name, ok) => { console.log(`${ok ? "✓" : "✗"} ${name}`); ok ? pass++ : fail++ }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// معالج guard مباشر — لا خادم socket.io على منفذه إطلاقًا
let directCount = 0, directDisconnects = 0, seenIp = null
const guardHub = new BridgeHub()
guardHub.onConnection((peer) => {
  seenIp = peer.handshake.address ?? null
  peer.emit("guard:hello", { ip: seenIp })
  peer.on("guard:echo", (d, ack) => { directCount++; if (typeof ack === "function") ack({ echo: d }) })
  peer.on("disconnect", () => { directDisconnects++ })
})
registerDirectHub("guard", guardHub)

// جسر automation socket.io وهمي لاختبار الرجوع عند إطفاء العلم
let relayConns = 0
const autoHttp = createServer()
const autoBridge = new Server(autoHttp, { path: "/" })
autoBridge.on("connection", (s) => {
  relayConns++
  s.emit("auto:hello", { gwIp: s.handshake.headers["x-gw-client-ip"] ?? null })
  s.on("auto:echo", (d, ack) => { if (typeof ack === "function") ack({ echo: d }) })
})
await new Promise((r) => autoHttp.listen(AUTO_PORT, "127.0.0.1", r))

const { ensureUnifiedChannel, unifiedChannelStatus } =
  await import("../src/lib/nexus/unified-channel.ts")
ensureUnifiedChannel()
await wait(300)
check("الحالة تعلن الترحيل المباشر مفعّلًا", unifiedChannelStatus().direct === true)

const client = io(`http://127.0.0.1:${UNIFIED_PORT}`, { path: "/", transports: ["websocket"] })
await new Promise((r) => client.on("connect", r))
const msgs = []
client.on("chan:msg", (m) => msgs.push(m))
const join = (channel) => new Promise((r) => client.emit("chan:join", { channel }, r))
const send = (channel, event, args) =>
  new Promise((r) => client.emit("chan:msg", { channel, event, args }, r))

const joined = await join("guard")
check("انضمام guard مباشر بلا خادم socket.io على منفذه",
  joined?.ok === true && joined?.direct === true)
await wait(100)
check("guard:hello وصل موسومًا بقناته وبعنوان العميل الحقيقي",
  msgs.some((m) => m.channel === "guard" && m.event === "guard:hello" && m.args[0]?.ip) && !!seenIp)
const ack = await send("guard", "guard:echo", [{ n: 7 }])
check("ack مباشر يعود للعميل", ack?.echo?.n === 7 && directCount === 1)
const notJoined = await send("media", "media:ping", [])
check("رسالة لقناة غير منضم إليها تُرفض", notJoined?.error === "not-joined")
const unknown = await join("nope")
check("قناة مجهولة تُرفض", unknown?.ok === false && unknown?.error === "unknown-channel")

// قياس محلي: 200 ack متسلسل مباشر مقابل ترحيل socket.io
async function bench(channel, event) {
  const t0 = performance.now()
  for (let i = 0; i < 200; i++) await send(channel, event, [{ i }])
  return performance.now() - t0
}
const directMs = await bench("guard", "guard:echo")
check("200 ack مباشر اكتملت كلها", directCount === 201)

client.emit("chan:leave", { channel: "guard" })
await wait(100)
check("المغادرة تنظف الpeer المباشر", guardHub.size === 0 && directDisconnects === 1)

// الرجوع: إطفاء العلم يعيد الترحيل الداخلي socket.io حرفيًا
delete process.env.NEXUS_UNIFIED_DIRECT
const joinedAuto = await join("automation")
check("بلا العلم: انضمام automation بترحيل socket.io كما كان",
  joinedAuto?.ok === true && !joinedAuto?.direct && relayConns === 1)
await wait(100)
check("auto:hello وصل عبر الترحيل بعنوان العميل",
  msgs.some((m) => m.channel === "automation" && m.event === "auto:hello" && m.args[0]?.gwIp))
const relayMs = await bench("automation", "auto:echo")
console.log(`قياس loopback ‏200 ack: مباشر ${directMs.toFixed(1)}ms مقابل ترحيل socket.io ‏${relayMs.toFixed(1)}ms — محلي يذكر كما هو، لا جهاز ولا شبكة`)
client.disconnect()
await wait(150)
check("قطع العميل ينظف كل شيء", guardHub.size === 0)

// جرد: استيرادات socket.io-client في src محصورة ومعروفة
const hits = []
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = `${dir}/${e.name}`
    if (e.isDirectory()) walk(p)
    else if (/\.(ts|tsx)$/.test(e.name) && readFileSync(p, "utf8").includes("socket.io-client")) hits.push(p)
  }
}
walk("src")
console.log(`استيرادات socket.io-client في src: ${hits.length} — ${hits.join(", ")}`)
check("لا استيراد socket.io-client جديد خارج المعروف", hits.length <= 4)

console.log(`\n${pass}/${pass + fail}`)
process.exit(fail ? 1 : 0)
