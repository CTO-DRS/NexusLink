#!/usr/bin/env node
// Install smoke — runs against a REAL installed NexusLink (CI: windows-latest after the
// NSIS installer). Simulates what a phone does on first pairing, end to end:
//   1. gateway up on :81 and announces pairRequired
//   2. pairing QR (loopback) carries a LAN host (not loopback/VPN) + pair token
//   3. from the LAN address: no token → 401, ?pair=<token> → 200
//   4. /api/diag/network answers on loopback
// Usage: node scripts/install-smoke.mjs [--timeout 240]
import http from "node:http"
import os from "node:os"

const GW = 81
const argT = process.argv.indexOf("--timeout")
const TIMEOUT_S = argT > 0 ? Number(process.argv[argT + 1]) : 240
let pass = 0, fail = 0
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log(`✅ ${name}`) } else { fail++; console.log(`❌ ${name} ${extra}`) }
}

function get(host, pathQ, localAddress, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const req = http.request({ host, port: GW, path: pathQ, method: "GET", localAddress }, (res) => {
      let body = ""
      res.on("data", (d) => { body += d })
      res.on("end", () => resolve({ status: res.statusCode, body }))
    })
    req.on("error", (e) => resolve({ status: 0, body: String(e.message) }))
    req.setTimeout(timeoutMs, () => { req.destroy(); resolve({ status: 0, body: "timeout" }) })
    req.end()
  })
}
const json = (b) => { try { return JSON.parse(b) } catch { return null } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function lanIps() {
  const out = []
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === "IPv4" && !a.internal) out.push(a.address)
  }
  return out
}

// 1) wait for the gateway
const t0 = Date.now()
let health = null
while (Date.now() - t0 < TIMEOUT_S * 1000) {
  const r = await get("127.0.0.1", "/__gw/health")
  if (r.status === 200) { health = json(r.body); break }
  await sleep(3000)
}
ok(`gateway :${GW} up within ${TIMEOUT_S}s`, !!health, `waited ${Math.round((Date.now() - t0) / 1000)}s`)
if (!health) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1) }
ok("gateway announces pairRequired + token ready", health.pairRequired === true && health.pair === true, JSON.stringify(health))

// Next behind the gateway may need a moment after the gateway itself
let qr = null
for (let i = 0; i < 40 && !qr; i++) {
  const r = await get("127.0.0.1", "/api/devices/qr")
  if (r.status === 200) qr = json(r.body)
  else await sleep(3000)
}
ok("pairing QR served on loopback", !!qr?.payload)
const p = qr?.payload || {}
const lans = lanIps()
ok("QR host is a LAN address of this machine (not loopback)", !!p.host && p.host !== "127.0.0.1" && lans.includes(p.host), `host=${p.host} lan=${lans.join(",")}`)
ok("QR carries the gateway port and pair token", p.port === GW && typeof p.pair === "string" && p.pair.length >= 32, `port=${p.port}`)
ok("QR has a 6-digit assist code window", typeof qr?.assistExpiresAt === "number")

// 3) phone path from the LAN address
const lan = p.host && lans.includes(p.host) ? p.host : lans[0]
if (lan && p.pair) {
  let r = await get(lan, "/api/version", lan)
  ok("LAN without token → 401", r.status === 401, `status=${r.status}`)
  r = await get(lan, `/api/version?pair=${encodeURIComponent(p.pair)}`, lan)
  ok("LAN with ?pair=<token> → 200 (what the phone does)", r.status === 200, `status=${r.status} ${r.body.slice(0, 120)}`)
} else {
  ok("LAN address available for the phone path", false, "no LAN IPv4 or no token")
}

// 4) the live channel: socket.io handshake (polling) through the gateway to each
// bridge, from the LAN address with the token — exactly what the phone agent does
const BRIDGES = { comms: 3003, remote: 3004, media: 3005, guard: 3006, prod: 3007, sec: 3009 }
if (lan && p.pair) {
  for (const [name, port] of Object.entries(BRIDGES)) {
    let r = { status: 0, body: "" }
    for (let i = 0; i < 10; i++) {
      r = await get(lan, `/socket.io/?EIO=4&transport=polling&XTransformPort=${port}&pair=${encodeURIComponent(p.pair)}`, lan)
      if (r.status === 200 && r.body.includes('"sid"')) break
      await sleep(3000)
    }
    ok(`live channel ${name} (:${port}) handshake from LAN`, r.status === 200 && r.body.includes('"sid"'), `status=${r.status} ${r.body.slice(0, 100)}`)
  }
}

// 5) diagnostics (runs PowerShell probes on Windows — can take a while)
const d = await get("127.0.0.1", "/api/diag/network", undefined, 45000)
const dj = json(d.body)
ok("/api/diag/network answers on loopback", d.status === 200 && !!dj, `status=${d.status}`)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
