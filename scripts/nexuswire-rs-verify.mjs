#!/usr/bin/env bun
// D3-1 المرحلة ٤ب — خادم NexusWire المملوك (Rust/nexus-core) ضد عميل SDK الرسمي (TS)
// العكس من nexus-core-interop: هناك عميل Rust ضد خادم TS، هنا خادم Rust ضد عميل TS.
// يثبت: مصافحة، join/joined، guard:hello، emit مع $ack (عربي)، ping، رفض القناة المجهولة
// وغير المنضمة، المكرر لا يُنفذ مرتين، العبث لا يُنفذ وثلاثة تغلق، والاستئناف بإثبات HMAC
// مع رفض الإثبات الخاطئ.   bun scripts/nexuswire-rs-verify.mjs   (يتطلب cargo)
import { execFileSync, spawn } from "node:child_process"
import { createCipheriv, createHmac, randomBytes, generateKeyPairSync } from "node:crypto"
import { NexusWireClient, NexusWireError } from "../sdk/nexuswire.mjs"

const PORT = 31947
let pass = 0, fail = 0
const check = (name, ok) => { console.log(`${ok ? "✓" : "✗"} ${name}`); ok ? pass++ : fail++ }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

const manifest = "core/rust/nexuswire-server/Cargo.toml"
execFileSync("cargo", ["build", "--release", "--quiet", "--manifest-path", manifest], { stdio: "inherit" })
const bin = `${process.env.CARGO_TARGET_DIR || "core/rust/nexuswire-server/target"}/release/nexuswire-server`
const srv = spawn(bin, [], { env: { ...process.env, NEXUS_NEXUSWIRE_PORT: String(PORT) }, stdio: ["ignore", "pipe", "inherit"] })
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error("الخادم لم يقلع")), 10_000)
  srv.stdout.on("data", (d) => { if (String(d).includes("NexusWire v1")) { clearTimeout(t); resolve() } })
})

try {
  const wire = new NexusWireClient({ port: PORT, timeoutMs: 5000 })
  const hello = []
  wire.on("guard", "guard:hello", (d) => hello.push(d))
  const { session } = await wire.connect()
  check("مصافحة X25519/HKDF: عميل TS ↔ خادم Rust", typeof session === "string" && session.length === 16)
  await wire.join("guard")
  check("join مختوم ← joined من nexus-core", wire.joined.has("guard"))
  await wait(150)
  check("guard:hello مدفوع من معالج Rust بعنوان العميل", hello.length === 1 && hello[0].ip === "127.0.0.1")
  const r = await wire.emit("guard", "guard:echo", [{ n: 7, t: "مرحبا" }])
  check("emit بـ ack ← $ack يفكه العميل (UTF-8 عربي)", r?.echo?.n === 7 && r?.echo?.t === "مرحبا")
  const ms = await wire.ping("guard")
  check("ping ← pong", Number.isFinite(ms) && ms >= 0)
  check("قناة مجهولة تُرفض في SDK", await wire.join("nope").then(() => false, (e) => e instanceof NexusWireError))
  // غير منضمة: نرسل msg مباشرة على prod (id 5) بطلب ack فيجب أن يعود $ack بخطأ not-joined
  wire.joined.add("prod")
  const nj = await wire.emit("prod", "prod:x", []).catch(() => null)
  check("msg لقناة غير منضمة ← $ack {ok:false, not-joined}", nj?.ok === false && nj?.error === "not-joined")
  wire.joined.delete("prod")

  // مكرر: نعيد إرسال الإطار نفسه بالبايت (seq نفسه) — لا تنفيذ ثانٍ
  const before = await wire.emit("guard", "guard:count", [])
  const seq = (wire.outSeq.get(4) ?? 0) + 1
  wire.outSeq.set(4, seq)
  const ev = Buffer.from("guard:echo") // صيغة msg في v1: u8 طول الحدث ‖ الحدث ‖ JSON المعاملات
  const plainMsg = Buffer.concat([Buffer.from([ev.length]), ev, Buffer.from(JSON.stringify([{ dup: true }]))])
  const iv = randomBytes(12)
  const head = Buffer.alloc(26)
  head.write("NW", 0, "latin1"); head[2] = 1; head[3] = 4; head[4] = 4; head[5] = 2
  head.writeUInt32BE(seq, 6); head.writeUInt32BE(0, 10); Buffer.from(wire.sessionId).copy(head, 14)
  head.writeUInt32BE(12 + plainMsg.length + 16, 22)
  const c = createCipheriv("aes-256-gcm", wire.key, iv); c.setAAD(head)
  const frame = Buffer.concat([head, iv, c.update(plainMsg), c.final(), c.getAuthTag()])
  wire.ws.send(frame); wire.ws.send(frame)
  await wait(200)
  const after = await wire.emit("guard", "guard:count", [])
  check(`المكرر بالبايت نُفذ مرة واحدة (${before} → ${after})`, after === before + 1)

  // عبث: بايت معدّل في النص المشفر لا يُنفذ
  const bad = Buffer.from(frame); bad.writeUInt32BE(seq + 1, 6); bad[40] ^= 1
  wire.ws.send(bad)
  await wait(150)
  check("إطار معبوث لا يُنفذ", (await wire.emit("guard", "guard:count", [])) === after)

  // استئناف: اتصال جديد بإثبات HMAC(key, "resume:<session>:" ‖ nonce)
  const resumeWith = (proofKey) => new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/`); ws.binaryType = "arraybuffer"
    const nonce = randomBytes(16)
    const pub = Buffer.from(generateKeyPairSync("x25519").publicKey.export({ format: "jwk" }).x, "base64url")
    ws.onopen = () => {
      const proof = createHmac("sha256", proofKey).update(`resume:${wire.sessionHex}:`).update(nonce).digest()
      const body = Buffer.from(JSON.stringify({ pub: pub.toString("base64"), nonce: nonce.toString("base64"),
        resume: { session: wire.sessionHex, proof: proof.toString("base64"), ack: {} } }))
      const h = Buffer.alloc(26); h.write("NW", 0, "latin1"); h[2] = 1; h[3] = 1; h.writeUInt32BE(body.length, 22)
      ws.send(Buffer.concat([h, body]))
    }
    const frames = []
    ws.onmessage = (e) => frames.push(Buffer.from(e.data))
    setTimeout(() => { try { ws.close() } catch {} ; resolve(frames) }, 600)
  })
  const okFrames = await resumeWith(wire.key)
  const welcome = okFrames[0] && JSON.parse(okFrames[0].subarray(26).toString())
  check("استئناف بإثبات صحيح ← welcome resumed + القنوات", welcome?.resumed === true && welcome.channels?.includes("guard"))
  const badFrames = await resumeWith(randomBytes(32))
  check("إثبات خاطئ ← resume-rejected", badFrames[0]?.[3] === 8 && badFrames[0].subarray(26).toString().includes("resume-rejected"))

  // ثلاثة إطارات معبوثة تغلق الجلسة
  const w2 = new NexusWireClient({ port: PORT, timeoutMs: 3000 })
  await w2.connect(); await w2.join("guard")
  for (let i = 0; i < 3; i++) { const b = Buffer.from(frame); b[40] ^= 1; w2.ws.send(b) }
  await wait(300)
  check("ثلاثة إطارات معبوثة تغلق الجلسة", w2.closed === true)
  wire.close()
} catch (e) {
  check(`استثناء: ${e?.message ?? e}`, false)
} finally {
  srv.kill()
}
console.log(`\nnexuswire-rs-verify: ${pass}/${pass + fail}`)
process.exit(fail ? 1 : 0)
