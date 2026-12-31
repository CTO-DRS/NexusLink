#!/usr/bin/env bun
// هجرة عملاء الواجهة للقناة الموحدة — E2E محلي: جسران وهميان وخادم
// القناة الحقيقي وعميل الواجهة الحقيقي (channelSocket). يفحص: طابور
// emit قبل الجاهزية مع ack، connect المبكر والمتأخر، once، عزل
// off()/disconnect() بين واجهتين على القناة نفسها، حدث محجوز، إعادة
// انضمام بعد موت الجسر وعودته، وحجب السياسة للخارجي دون المحلي.
// التشغيل: bun scripts/unified-clients-e2e.mjs
import { createServer } from "node:http"
import { writeFileSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Server } from "socket.io"

const UNIFIED = 31922
process.env.NEXUS_UNIFIED_PORT = String(UNIFIED)
process.env.NEXUS_CHAN_PORT_PROD = "31917"
process.env.NEXUS_CHAN_PORT_MEDIA = "31915"
const policyDir = mkdtempSync(join(tmpdir(), "nx-policy-"))
const policyFile = join(policyDir, "policy.json")
writeFileSync(policyFile, JSON.stringify({
  schemaVersion: 1,
  managed: { blockedBridges: [3007] },
}))
process.env.NEXUSLINK_POLICY_FILE = policyFile
globalThis.__NEXUS_UNIFIED_URL__ = `http://127.0.0.1:${UNIFIED}`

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
  const state = { connections: 0, disconnects: 0 }
  srv.on("connection", (s) => {
    state.connections++
    s.on("disconnect", () => state.disconnects++)
    s.on(`${tag}:echo`, (v, ack) => {
      s.emit(`${tag}:echoed`, v)
      if (typeof ack === "function") ack({ ok: true, v })
    })
  })
  return new Promise((res) =>
    http.listen(port, "127.0.0.1", () => res({ http, srv, state })))
}

let prod = await fakeBridge(31917, "prod")
const media = await fakeBridge(31915, "media")
const { ensureUnifiedChannel, joinPolicyError } =
  await import("../src/lib/nexus/unified-channel.ts")
const { channelByName } = await import("../src/lib/nexus/unified-channel-core.ts")
ensureUnifiedChannel()
await wait(300)

// حجب السياسة: prod (3007) محجوب عن الخارجي، المحلي معفى كما هو
check("سياسة: قناة محجوبة تُرفض للخارجي",
  joinPolicyError(channelByName("prod"), false) === "bridge-blocked-by-policy")
check("سياسة: المحلي معفى من الحجب",
  joinPolicyError(channelByName("prod"), true) === null)
check("سياسة: قناة غير محجوبة تمر للخارجي",
  joinPolicyError(channelByName("media"), false) === null)

const { channelSocket } = await import("../src/lib/unified-socket.ts")

// emit قبل الجاهزية يُطابَق ويصل بعد الانضمام، مع ack
const a = channelSocket("prod")
let aConnects = 0
a.on("connect", () => aConnects++)
const earlyAck = new Promise((res) => a.emit("prod:echo", "early", res))
check("emit قبل الجاهزية يصل ويرد ack", (await earlyAck)?.v === "early")
check("connect أُطلق عند الانضمام", aConnects >= 1 && a.connected)

// واجهة ثانية على القناة نفسها: connect المتأخر لا يضيع
const b = channelSocket("prod")
let bConnects = 0
b.on("connect", () => bConnects++)
check("connect لواجهة متأخرة على قناة جاهزة", await until(() => bConnects >= 1))

// once مرة واحدة
let onceCount = 0
a.once("prod:echoed", () => onceCount++)
a.emit("prod:echo", 1)
await wait(250)
a.emit("prod:echo", 2)
await wait(250)
check("once يعمل مرة واحدة", onceCount === 1)

// عزل off(): مسح معالجات a لا يمس b
let aHeard = 0
let bHeard = 0
a.on("prod:echoed", () => aHeard++)
b.on("prod:echoed", () => bHeard++)
a.off()
b.emit("prod:echo", 3)
await wait(250)
check("off() لواجهة لا يمس الأخرى", aHeard === 0 && bHeard >= 1)

// حدث محجوز يُرفض محليًا بـ ack صريح
const reserved = await new Promise((res) => b.emit("chan:join", {}, res))
check("حدث chan:* محجوز في العميل", reserved?.error === "reserved-event")

// قناة ثانية فوق الاتصال نفسه
const m = channelSocket("media")
const mediaAck = new Promise((res) => m.emit("media:echo", "m1", res))
check("قناة media تعمل فوق الاتصال المشترك", (await mediaAck)?.v === "m1")

// disconnect لواجهة لا يغلق القناة على الأخرى
a.disconnect()
const afterAck = new Promise((res) => b.emit("prod:echo", "still", res))
check("disconnect واجهة لا يقتل القناة", (await afterAck)?.v === "still")

// موت الجسر: disconnect ثم إعادة انضمام عند عودته
let bDisconnects = 0
b.on("disconnect", () => bDisconnects++)
const connectsBefore = bConnects
prod.srv.close()
prod.http.close()
check("موت الجسر يُعلم disconnect", await until(() => bDisconnects >= 1))
prod = await fakeBridge(31917, "prod")
check("عودة الجسر تعيد الانضمام وconnect",
  await until(() => bConnects > connectsBefore && b.connected, 9000))
const revivedAck = new Promise((res) => b.emit("prod:echo", "back", res))
check("القناة تعمل بعد إعادة الانضمام", (await revivedAck)?.v === "back")

b.disconnect()
m.disconnect()
await wait(200)
prod.srv.close(); prod.http.close()
media.srv.close(); media.http.close()
console.log(`\n${pass}/${pass + fail} فحصًا ناجحًا`)
process.exit(fail ? 1 : 0)
