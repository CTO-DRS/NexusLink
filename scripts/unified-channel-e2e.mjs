#!/usr/bin/env bun
// القناة الموحدة — E2E محلي: جسران وهميان (prod/security بمنافذ اختبار)
// وخادم القناة الحقيقي من src. يفحص: توجيه كل قناة، رفض مجهولة، رسالة
// قبل الانضمام، عزل قناة عن أخرى، حد الحجم، حد المعدل، حدث محجوز،
// وتمرير x-gw-client-ip الحقيقي للجسر. بلا شبكة خارجية — loopback حصرًا.
// التشغيل: bun scripts/unified-channel-e2e.mjs
import { createServer } from "node:http"
import { Server } from "socket.io"
import { io } from "socket.io-client"

process.env.NEXUS_UNIFIED_PORT = "0" // يُستبدل أدناه بمنفذ حر فعلي
const UNIFIED = 31912
process.env.NEXUS_UNIFIED_PORT = String(UNIFIED)
process.env.NEXUS_CHAN_PORT_PROD = "31907"
process.env.NEXUS_CHAN_PORT_SECURITY = "31909"

let pass = 0
let fail = 0
const check = (name, ok) => {
  console.log(`${ok ? "✓" : "✗"} ${name}`)
  if (ok) pass++
  else fail++
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

function fakeBridge(port, tag) {
  const http = createServer()
  const srv = new Server(http, { path: "/" })
  srv.on("connection", (s) => {
    s.emit(`${tag}:hello`, { gwIp: s.handshake.headers["x-gw-client-ip"] ?? null })
    s.on(`${tag}:echo`, (v, ack) => {
      s.emit(`${tag}:echoed`, v)
      if (typeof ack === "function") ack({ ok: true, v })
    })
  })
  return new Promise((res) => http.listen(port, "127.0.0.1", () => res({ http, srv })))
}

const prod = await fakeBridge(31907, "prod")
const sec = await fakeBridge(31909, "sec")
const { ensureUnifiedChannel } = await import("../src/lib/nexus/unified-channel.ts")
ensureUnifiedChannel()
await wait(300)

const client = io(`http://127.0.0.1:${UNIFIED}`, { transports: ["websocket"] })
const inbox = []
client.on("chan:msg", (m) => inbox.push(m))
const errors = []
client.on("chan:error", (e) => errors.push(e))
await new Promise((res) => client.on("connect", res))

const join = (channel) =>
  new Promise((res) => client.emit("chan:join", { channel }, res))

check("قناة مجهولة تُرفض", (await join("nope")).error === "unknown-channel")
check("انضمام prod ينجح", (await join("prod")).ok === true)
check("انضمام security ينجح", (await join("security")).ok === true)
await wait(200)
check(
  "ترحيب كل قناة موسوم بقناته",
  inbox.some((m) => m.channel === "prod" && m.event === "prod:hello") &&
    inbox.some((m) => m.channel === "security" && m.event === "sec:hello"),
)
check(
  "x-gw-client-ip الحقيقي وصل للجسر",
  inbox.find((m) => m.event === "prod:hello")?.args[0]?.gwIp === "127.0.0.1",
)

// توجيه + ack عبر المغلف
const ackRes = await new Promise((res) =>
  client.emit("chan:msg", { channel: "prod", event: "prod:echo", args: ["hi"] }, res),
)
check("رسالة prod تصل وترد ack", ackRes?.ok === true && ackRes?.v === "hi")
await wait(150)
check(
  "عزل: رد prod لا يظهر في security",
  inbox.some((m) => m.channel === "prod" && m.event === "prod:echoed") &&
    !inbox.some((m) => m.channel === "security" && m.event === "prod:echoed"),
)

// رسالة لقناة غير منضم إليها
client.emit("chan:msg", { channel: "media", event: "x", args: [] })
await wait(150)
check("رسالة قبل الانضمام تُرفض not-joined", errors.some((e) => e.error === "not-joined"))

// حدث محجوز لا يعبر
client.emit("chan:msg", { channel: "prod", event: "chan:join", args: [] })
await wait(150)
check("حدث chan:* محجوز يُرفض", errors.some((e) => e.error === "bad-event"))

// حد الحجم: security سقفه 3MB — 3.5MB تُرفض قبل الترحيل (دون سقف النقل)
client.emit("chan:msg", { channel: "security", event: "sec:echo", args: ["x".repeat(3_500_000)] })
await wait(300)
check("رسالة فوق سقف القناة تُرفض too-large", errors.some((e) => e.error === "too-large"))

// حد المعدل: prod ‏120/ث دفعة 240 — إغراق 400 رسالة يرفض بعضها
errors.length = 0
for (let i = 0; i < 400; i++)
  client.emit("chan:msg", { channel: "prod", event: "prod:echo", args: [i] })
await wait(800)
check("إغراق فوق المعدل يُرفض rate-limited", errors.some((e) => e.error === "rate-limited"))

client.disconnect()
prod.srv.close(); prod.http.close()
sec.srv.close(); sec.http.close()
console.log(`\n${pass}/${pass + fail} فحصًا ناجحًا`)
process.exit(fail ? 1 : 0)
