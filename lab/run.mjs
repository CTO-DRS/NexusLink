#!/usr/bin/env bun
// مختبر قياس NexusLink §56 — قياسات loopback محلية تذكر كما هي.
// لا جهازين هنا: البطارية وبث الجهاز وWi-Fi والمنافسون خانات
// not-measured في التقرير، ولا رقم لها قبل جهازين حقيقيين.
// التشغيل: bun lab/run.mjs [--quick] [--out report.json]
//          [--baseline lab/baseline.json] [--save-baseline lab/baseline.json]
// خروج 2 عند تراجع فوق العتبة عن خط الأساس.
import { createServer } from "node:http"
import { cpus } from "node:os"
import { readFile, writeFile } from "node:fs/promises"
import { NexusWireClient } from "../sdk/nexuswire.mjs"
import { BridgeHub, registerDirectHub } from "../src/lib/nexus/bridge-hub.ts"
import { summarize, makeReport, validateReport, compareReports } from "./core.mjs"

const argv = process.argv.slice(2)
const opt = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : null }
const quick = argv.includes("--quick")
const N = quick
  ? { ack: 40, payload: 12, stream: 8, transferMiB: 8, clients: 4, perClient: 10 }
  : { ack: 200, payload: 60, stream: 30, transferMiB: 32, clients: 8, perClient: 25 }
const PORT = 31937
process.env.NEXUS_NEXUSWIRE = "1"
process.env.NEXUS_NEXUSWIRE_PORT = String(PORT)
// §62: بيئة موروثة BRIDGE_HOST=0.0.0.0 كانت تكشف خادم المختبر
// غير المصادَق على الشبكة مدة القياس — loopback حصرًا هنا.
process.env.BRIDGE_HOST = "127.0.0.1"

for (const ch of ["guard", "remote", "media"]) {
  const hub = new BridgeHub()
  hub.onConnection((peer) => {
    peer.on("lab:echo", (d, ack) => { if (typeof ack === "function") ack({ n: d?.n ?? 0 }) })
    peer.on("lab:blob", (d, ack) => {
      if (typeof ack === "function") ack({ bytes: typeof d?.data === "string" ? d.data.length : 0 })
    })
  })
  registerDirectHub(ch, hub)
}
const { ensureNexusWire } = await import("../src/lib/nexus/nexuswire-server.ts")
ensureNexusWire()
await new Promise((r) => setTimeout(r, 300))

async function client(channel) {
  const w = new NexusWireClient({ url: `ws://127.0.0.1:${PORT}`, timeoutMs: 10000 })
  await w.connect()
  await w.join(channel)
  return w
}
const now = () => performance.now()

// إحماء يُرمى: أول اتصال وإطارات تحمل كلفة إقلاع لا كلفة بروتوكول
{
  const warm = await client("guard")
  for (let i = 0; i < 20; i++) await warm.emit("guard", "lab:echo", [{ n: i }])
  warm.close()
}

// زمن ack متسلسل على guard
const guard = await client("guard")
const ackSamples = []
for (let i = 0; i < N.ack; i++) {
  const t = now()
  await guard.emit("guard", "lab:echo", [{ n: i }])
  ackSamples.push(now() - t)
}
guard.close()

// إنتاجية حمولة 64KiB على remote (ack لكل إطار مشفر)
const remote = await client("remote")
const blob64 = "x".repeat(64 * 1024)
let payloadBytes = 0
const tPayload = now()
for (let i = 0; i < N.payload; i++) {
  const r = await remote.emit("remote", "lab:blob", [{ data: blob64 }])
  payloadBytes += r.bytes
}
const payloadSec = (now() - tPayload) / 1000
remote.close()

// زمن حمولة بحجم إطار بث 128KiB على media — loopback فقط، لا بث جهاز
const media = await client("media")
const blob128 = "y".repeat(128 * 1024)
const streamSamples = []
for (let i = 0; i < N.stream; i++) {
  const t = now()
  await media.emit("media", "lab:blob", [{ data: blob128 }])
  streamSamples.push(now() - t)
}
media.close()

// نقل loopback عبر HTTP محلي: كلفة خادم، لا Wi-Fi
const sink = createServer((req, res) => {
  let got = 0
  req.on("data", (d) => { got += d.length })
  req.on("end", () => { res.end(JSON.stringify({ got })) })
})
await new Promise((r) => sink.listen(0, "127.0.0.1", r))
const sinkPort = sink.address().port
const chunk = Buffer.alloc(4 * 1024 * 1024, 7)
let sent = 0
const tTransfer = now()
while (sent < N.transferMiB * 1024 * 1024) {
  const res = await fetch(`http://127.0.0.1:${sinkPort}/up`, { method: "PUT", body: chunk })
  const j = await res.json()
  if (j.got !== chunk.length) throw new Error(`نقل ناقص: ${j.got} من ${chunk.length}`)
  sent += chunk.length
}
const transferSec = (now() - tTransfer) / 1000
sink.close()

// استقرار: عملاء متزامنون، أخطاء تُعد لا تُخفى
let ok = 0, errors = 0
await Promise.all(Array.from({ length: N.clients }, async () => {
  const w = await client("guard")
  for (let i = 0; i < N.perClient; i++) {
    try { await w.emit("guard", "lab:echo", [{ n: i }]); ok++ }
    catch { errors++ }
  }
  w.close()
}))

const ack = summarize(ackSamples)
const stream = summarize(streamSamples)
const report = makeReport({
  env: {
    platform: process.platform,
    arch: process.arch,
    runtime: `bun ${typeof Bun !== "undefined" ? Bun.version : "?"}`,
    cpus: cpus().length,
    quick,
  },
  metrics: {
    "wire.ack.latency": { value: ack.median, unit: "ms", scope: "loopback", stats: ack },
    "wire.payload.throughput": {
      value: Math.round((payloadBytes / 1048576 / payloadSec) * 1000) / 1000,
      unit: "MiB/s", scope: "loopback",
      note: `حمولة 64KiB × ${N.payload}، ack لكل إطار مشفر`,
    },
    "stream.payload.latency": { value: stream.median, unit: "ms", scope: "loopback", stats: stream,
      note: "حمولة 128KiB على media محليًا؛ بث الجهاز خانة not-measured" },
    "transfer.loopback.throughput": {
      value: Math.round((sent / 1048576 / transferSec) * 1000) / 1000,
      unit: "MiB/s", scope: "loopback",
      note: `${N.transferMiB}MiB قطع 4MiB إلى sink محلي؛ كلفة خادم لا Wi-Fi`,
    },
    "stability.successRate": {
      value: Math.round((ok / (ok + errors)) * 10000) / 100,
      unit: "%", scope: "loopback",
      note: `${N.clients} عملاء × ${N.perClient} ack متزامنة`,
    },
    "stability.errors": { value: errors, unit: "count", scope: "loopback" },
  },
})
const errs = validateReport(report)
if (errs.length) { console.error("تقرير غير صالح:", errs.join("؛ ")); process.exit(1) }

let comparison = null
const baselinePath = opt("baseline")
if (baselinePath) {
  const baseline = JSON.parse(await readFile(baselinePath, "utf8"))
  // §62: خط أساس غير مُتحقق وقيمة NaN كانا يحوّلان بوابة التراجع
  // إلى ختم مرور — كلاهما خطأ صريح الآن.
  const baseErrs = validateReport(baseline)
  if (baseErrs.length) { console.error("خط أساس غير صالح:", baseErrs.join("؛ ")); process.exit(1) }
  const regressionPct = Number(opt("regression-pct") ?? 20)
  if (!Number.isFinite(regressionPct) || regressionPct < 0) {
    console.error("regression-pct غير صالحة"); process.exit(1)
  }
  comparison = compareReports(baseline, report, { regressionPct })
}
const outPath = opt("out")
if (outPath) await writeFile(outPath, JSON.stringify(report, null, 2) + "\n")
const savePath = opt("save-baseline")
if (savePath) await writeFile(savePath, JSON.stringify(report, null, 2) + "\n")

console.log(JSON.stringify(comparison ? { report, comparison } : report, null, 2))
if (comparison?.regressed.length) {
  console.error(`تراجع فوق العتبة: ${comparison.regressed.join(", ")}`)
  process.exit(2)
}
process.exit(0)
