#!/usr/bin/env bun
// هجرة وكيل الهاتف للقناة الموحدة — E2E محلي: جسور وهمية وخادم القناة
// الحقيقي وعميل يحاكي مغلفات Dart/Kotlin حرفيًا (chan:join ثم
// chan:msg {channel,event,args}). يفحص: اتصال خارجي واحد لقنوات
// الهاتف الخمس، hello لكل قناة، ack عبر المغلف، حمولة security
// المشفرة تمر كما هي، ترك قناة لا يقطع الباقي، وإعادة الانضمام بعد
// قطع النقل. التشغيل: bun scripts/unified-phone-e2e.mjs
import { createServer } from "node:http"
import { Server } from "socket.io"
import { io as ioClient } from "socket.io-client"

const UNIFIED = 31932
process.env.NEXUS_UNIFIED_PORT = String(UNIFIED)
const PORTS = { comms: 31933, media: 31935, guard: 31936, prod: 31937, security: 31939 }
for (const [name, port] of Object.entries(PORTS)) {
  process.env[`NEXUS_CHAN_PORT_${name.toUpperCase()}`] = String(port)
}

let pass = 0
let fail = 0
const check = (name, ok) => {
  console.log(`${ok ? "✓" : "✗"} ${name}`)
  if (ok) pass++
  else fail++
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 6000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (fn()) return true
    await wait(50)
  }
  return fn()
}

function fakeBridge(port, tag) {
  const http = createServer()
  const srv = new Server(http, { path: "/" })
  const state = { connections: 0, hellos: [], frames: [] }
  srv.on("connection", (s) => {
    state.connections++
    s.onAny((event, ...args) => {
      if (event.includes("hello") || event === "phone:hello-agent") state.hellos.push([event, args[0]])
      if (event === "sec:frame") {
        state.frames.push(args[0])
        s.emit("sec:frame", args[0]) // صدى حرفي — الحمولة لا تُمس
      }
      if (event === `${tag}:ping`) {
        const ack = args[args.length - 1]
        if (typeof ack === "function") ack({ ok: true, tag })
      }
    })
  })
  return new Promise((res) =>
    http.listen(port, "127.0.0.1", () => res({ http, srv, state })))
}

const bridges = {}
for (const [name, port] of Object.entries(PORTS)) bridges[name] = await fakeBridge(port, name)
const { ensureUnifiedChannel } = await import("../src/lib/nexus/unified-channel.ts")
ensureUnifiedChannel()
await wait(300)

// عميل الهاتف: اتصال واحد كما في unified_socket.dart / UnifiedChannel.kt
const phone = ioClient(`http://127.0.0.1:${UNIFIED}`, { path: "/", reconnection: false })
const inbox = []
phone.on("chan:msg", (env) => inbox.push(env))
await until(() => phone.connected)
check("اتصال خارجي واحد للهاتف", phone.connected)

const join = (channel) =>
  new Promise((res) => phone.emit("chan:join", { channel }, res))
const send = (channel, event, args, ack) =>
  ack
    ? phone.emit("chan:msg", { channel, event, args }, ack)
    : phone.emit("chan:msg", { channel, event, args })

for (const channel of Object.keys(PORTS)) {
  const res = await join(channel)
  check(`انضمام ${channel}`, res?.ok === true)
}

// hello كل قناة كما ترسله الخدمات فعليًا
send("guard", "guard:hello-phone", [{ name: "phone", deviceId: "dev-1" }])
send("comms", "phone:hello-agent", [{ name: "phone", deviceId: "dev-1", features: ["notif"] }])
send("media", "media:role", [{ role: "phone", name: "phone", deviceId: "dev-1" }])
check("hello الحماية وصل جسره", await until(() => bridges.guard.state.hellos.length === 1))
check("hello الاتصالات وصل جسره", await until(() => bridges.comms.state.hellos.length === 1))
check("عزل القنوات: hello الحماية لم يصل الإنتاجية",
  bridges.prod.state.hellos.length === 0)

// ack عبر المغلف يعود لصاحبه
const ackRes = await new Promise((res) => send("prod", "prod:ping", [{ t: 1 }], res))
check("ack عبر المغلف", ackRes?.ok === true && ackRes?.tag === "prod")

// حمولة security المشفرة تمر كما هي — الترحيل لا يفك ولا يعيد كتابة
const frame = { to: "pc", from: "dev-1", kind: "clip", e: 1, iv: "aXY=", ct: "Y2lwaGVy", seq: 7 }
send("security", "sec:frame", [frame])
check("إطار security وصل الجسر حرفيًا",
  await until(() => JSON.stringify(bridges.security.state.frames[0]) === JSON.stringify(frame)))
check("صدى security عاد موسومًا بقناته",
  await until(() => inbox.some((e) => e.channel === "security" && e.event === "sec:frame")))

// ترك قناة لا يقطع الباقي
phone.emit("chan:leave", { channel: "media" })
await wait(300)
const ack2 = await new Promise((res) => send("guard", "guard:ping", [{}], res))
check("بعد ترك media بقيت guard عاملة", ack2?.ok === true)

// قطع النقل ثم عودة: إعادة انضمام كما يفعل عميل الهاتف عند reconnect
phone.disconnect()
await wait(300)
const phone2 = ioClient(`http://127.0.0.1:${UNIFIED}`, { path: "/", reconnection: false })
await until(() => phone2.connected)
const rejoin = await new Promise((res) => phone2.emit("chan:join", { channel: "guard" }, res))
check("إعادة انضمام بعد عودة النقل", rejoin?.ok === true)

phone2.disconnect()
for (const b of Object.values(bridges)) {
  b.srv.close()
  b.http.close()
}
console.log(`\n${pass} ناجح، ${fail} فاشل`)
process.exit(fail ? 1 : 0)
