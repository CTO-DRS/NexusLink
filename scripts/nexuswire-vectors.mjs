#!/usr/bin/env node
// NexusLink — متجهات اختبار NexusWire v1 المجمّدة (المرحلة ١ من D3-1)
// ====================================================================
// مصدر حقيقة واحد للبروتوكول تستهلكه كل التنفيذات (TS اليوم، Rust nexus-core
// غدًا، Kotlin بعده). كل قيمة حتمية: مفاتيح X25519 من RFC 7748 §6.1، وIV ثابت،
// فلا عشوائية في الملف.
//
//   bun scripts/nexuswire-vectors.mjs            تحقق: التنفيذ الحالي يطابق الملف
//   bun scripts/nexuswire-vectors.mjs --write    توليد الملف (ممنوع بعد التجميد إلا بإصدار v2)
//   node --experimental-transform-types scripts/nexuswire-vectors.mjs   (محليًا بلا bun)
//
// المواصفة المعيارية: docs/nexuswire-v1.md
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs"
import { createPrivateKey, createPublicKey, diffieHellman, hkdfSync, createCipheriv, createDecipheriv, createHmac } from "node:crypto"
import * as nw from "../src/lib/nexus/nexuswire-core.ts"

const FILE = "spec/nexuswire/v1/vectors.json"
const hex = (b) => Buffer.from(b).toString("hex")
const unhex = (s) => new Uint8Array(Buffer.from(s, "hex"))

// ── مراسي مستقلة: RFC 7748 §6.1 (لا تعتمد على كودنا) ──
const RFC = {
  alicePriv: "77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a",
  alicePub: "8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a",
  bobPriv: "5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb",
  bobPub: "de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f",
  shared: "4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742",
}
// ترويسات PKCS8/SPKI ثابتة لـ X25519 (RFC 8410)
const priv = (h) => createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b656e04220420", "hex"), Buffer.from(h, "hex")]), format: "der", type: "pkcs8" })
const pub = (h) => createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b656e032100", "hex"), Buffer.from(h, "hex")]), format: "der", type: "spki" })

function build() {
  const sid = unhex("0102030405060708")
  const frames = [
    { name: "hello-control-empty", type: nw.NW_TYPE.hello, channelId: 0, flags: 0, seq: 0, ack: 0, payload: "" },
    { name: "msg-comms-ackreq", type: nw.NW_TYPE.msg, channelId: 1, flags: nw.NW_FLAG_ACK_REQ, seq: 1, ack: 0, payload: "00112233" },
    { name: "ack-security-max-u32", type: nw.NW_TYPE.ack, channelId: 7, flags: 0, seq: 0, ack: 0xffffffff, payload: "" },
    { name: "msg-media-encrypted-flag", type: nw.NW_TYPE.msg, channelId: 3, flags: nw.NW_FLAG_ENCRYPTED | nw.NW_FLAG_ACK_REQ, seq: 305419896, ack: 42, payload: "deadbeef" },
  ].map((f) => ({ ...f, session: hex(sid),
    wire: hex(nw.nwEncode({ ...f, sessionId: sid, payload: unhex(f.payload) })) }))

  const good = frames[1].wire
  const decodeErrors = [
    { name: "too-short", wire: good.slice(0, 50), error: "too-short" },
    { name: "bad-magic", wire: "4e58" + good.slice(4), error: "bad-magic" },
    { name: "bad-version", wire: good.slice(0, 4) + "02" + good.slice(6), error: "bad-version" },
    { name: "bad-type-0", wire: good.slice(0, 6) + "00" + good.slice(8), error: "bad-type" },
    { name: "bad-type-13", wire: good.slice(0, 6) + "0d" + good.slice(8), error: "bad-type" },
    { name: "bad-channel-8", wire: good.slice(0, 8) + "08" + good.slice(10), error: "bad-channel" },
    { name: "truncated", wire: good.slice(0, -2), error: "truncated" },
    { name: "trailing", wire: good + "00", error: "trailing" },
    { name: "too-large-global", wire: good.slice(0, 44) + (4_600_001).toString(16).padStart(8, "0"), error: "too-large" },
    { name: "too-large-channel-comms", wire: good.slice(0, 44) + (1_000_000 + 65_537).toString(16).padStart(8, "0"), error: "too-large" },
  ]
  for (const e of decodeErrors) {
    const got = nw.nwDecode(unhex(e.wire))
    if (got !== e.error) throw new Error(`decode vector ${e.name}: got ${typeof got === "string" ? got : "frame"}`)
  }

  const msgs = [
    { name: "simple", event: "clip:set", args: ["مرحبا", 1] },
    { name: "empty-args", event: "ping", args: [] },
    { name: "arabic-event-64-chars-128-bytes", event: "ع".repeat(64), args: [1] },
    { name: "nested", event: "file:offer", args: [{ id: "a1", size: 1024, tags: ["x"] }, null, true] },
  ].map((m) => ({ ...m, payload: hex(nw.nwEncodeMsg(m.event, m.args)) }))
  const msgRejects = [
    { name: "reserved-chan", event: "chan:join" },
    { name: "reserved-nw", event: "nw:x" },
    { name: "event-129-ascii", event: "e".repeat(129) },
    { name: "event-65-arabic-130-bytes", event: "ع".repeat(65) },
    { name: "event-128-arabic-wraps-u8", event: "ع".repeat(128) },
  ]
  for (const r of msgRejects) {
    let threw = false
    try { nw.nwEncodeMsg(r.event, []) } catch { threw = true }
    if (!threw) throw new Error(`msg reject ${r.name} accepted`)
  }

  // ── المصافحة: العميل = Alice، الخادم = Bob ──
  const shared = diffieHellman({ privateKey: priv(RFC.alicePriv), publicKey: pub(RFC.bobPub) })
  const spkiRaw = (k) => hex(createPublicKey(k).export({ format: "der", type: "spki" }).subarray(12))
  if (spkiRaw(priv(RFC.alicePriv)) !== RFC.alicePub || spkiRaw(priv(RFC.bobPriv)) !== RFC.bobPub)
    throw new Error("اشتقاق المفتاح العام لا يطابق RFC 7748")
  if (hex(shared) !== RFC.shared) throw new Error("X25519 لا يطابق RFC 7748")
  const clientNonce = unhex("000102030405060708090a0b0c0d0e0f")
  const serverNonce = unhex("f0f1f2f3f4f5f6f7f8f9fafbfcfdfeff")
  const key = Buffer.from(hkdfSync("sha256", shared, Buffer.concat([clientNonce, serverNonce]), "nexuswire-v1", 32))

  // ── ختم إطار: IV ثابت للمتجه فقط (التنفيذ الحي عشوائي دائمًا) ──
  const iv = unhex("a0a1a2a3a4a5a6a7a8a9aaab")
  const plain = nw.nwEncodeMsg("clip:set", ["hi"])
  const header = nw.nwHeader(nw.NW_TYPE.msg, 5, nw.NW_FLAG_ACK_REQ | nw.NW_FLAG_ENCRYPTED, 7, 3, sid, 12 + plain.length + 16)
  const c = createCipheriv("aes-256-gcm", key, iv); c.setAAD(header)
  const ct = Buffer.concat([c.update(plain), c.final()])
  const sealed = Buffer.concat([header, iv, ct, c.getAuthTag()])

  const resumeNonce = unhex("11111111111111111111111111111111")
  const proof = createHmac("sha256", key).update(`resume:${hex(sid)}:`).update(resumeNonce).digest()

  return {
    spec: "NexusWire", version: 1, frozen: "2027-01-01",
    normative: "docs/nexuswire-v1.md",
    constants: { headerBytes: nw.NW_HEADER_BYTES, maxPayload: nw.NW_MAX_PAYLOAD, sessionIdBytes: nw.NW_SESSION_ID_BYTES,
      replayCap: nw.NW_REPLAY_CAP, replayCapBytes: 16 * 1024 * 1024, dedupWindow: nw.NW_DEDUP_WINDOW, resumeTtlMs: nw.NW_RESUME_TTL_MS,
      channelSlackBytes: 65536, types: nw.NW_TYPE, flags: { ackReq: nw.NW_FLAG_ACK_REQ, encrypted: nw.NW_FLAG_ENCRYPTED },
      channels: nw.NW_CHANNELS },
    frames, decodeErrors, msgs, msgRejects,
    handshake: { x25519: RFC, clientNonce: hex(clientNonce), serverNonce: hex(serverNonce),
      hkdf: { hash: "sha256", salt: "clientNonce||serverNonce", info: "nexuswire-v1", length: 32 }, key: hex(key) },
    seal: { key: hex(key), iv: hex(iv), plaintext: hex(plain), header: hex(header), wire: hex(sealed) },
    resume: { key: hex(key), session: hex(sid), nonce: hex(resumeNonce), message: `resume:${hex(sid)}:` + "<nonce bytes>", proof: hex(proof) },
  }
}

function sessionChecks(v) {
  // سلوك نافذة التكرار والاستئناف — يُعاد تنفيذه في كل لغة بنفس الخطوات
  const s = new nw.NwSessionCore(unhex(v.frames[0].session))
  const out = []
  for (const seq of [1, 2, 2, 5, 3, 0]) out.push(s.acceptInbound(1, seq))
  const expect = ["ok", "ok", "duplicate", "ok", "ok", "replay-old"]
  const s2 = new nw.NwSessionCore(unhex(v.frames[0].session))
  for (let i = 1; i <= 2000; i++) s2.acceptInbound(2, i)
  const old = s2.acceptInbound(2, 900)
  const s3 = new nw.NwSessionCore(unhex(v.frames[0].session))
  for (let i = 1; i <= 4; i++) s3.trackOutbound(1, s3.nextSeq(1), new Uint8Array([i]))
  s3.onAck(1, 2)
  const unacked = s3.unackedFor(new Map([[1, 2]])).map((f) => f[0])
  return [
    ["نافذة التكرار [1,2,2,5,3,0]", JSON.stringify(out) === JSON.stringify(expect)],
    ["أقدم من النافذة 1024 = replay-old", old === "replay-old"],
    ["ack تراكمي يحرر ≤2 ويبقي 3،4", JSON.stringify(unacked) === "[3,4]"],
  ]
}

const fresh = build()
if (process.argv.includes("--write")) {
  if (existsSync(FILE) && !process.argv.includes("--force")) {
    console.error(`${FILE} مجمّد — تغييره يعني NexusWire v2 (أضف --force بقرار موثق)`)
    process.exit(2)
  }
  mkdirSync("spec/nexuswire/v1", { recursive: true })
  writeFileSync(FILE, JSON.stringify(fresh, null, 2) + "\n")
  console.log(`كُتب ${FILE}`)
  process.exit(0)
}

const frozen = JSON.parse(readFileSync(FILE, "utf8"))
let fail = 0
const ok = (n, c) => { console.log(`${c ? "✓" : "✗"} ${n}`); if (!c) fail++ }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
ok("الثوابت والقنوات مطابقة", same(frozen.constants, fresh.constants))
for (const f of frozen.frames) {
  ok(`ترميز ${f.name}`, fresh.frames.find((x) => x.name === f.name)?.wire === f.wire)
  const d = nw.nwDecode(unhex(f.wire))
  ok(`فك ${f.name}`, typeof d !== "string" && d.type === f.type && d.channelId === f.channelId && d.flags === f.flags && d.seq === f.seq && d.ack === f.ack && hex(d.payload) === f.payload)
}
for (const e of frozen.decodeErrors) ok(`رفض ${e.name}`, nw.nwDecode(unhex(e.wire)) === e.error)
for (const r of frozen.msgRejects) {
  let threw = false
  try { nw.nwEncodeMsg(r.event, []) } catch { threw = true }
  ok(`رفض msg ${r.name}`, threw)
}
for (const m of frozen.msgs) {
  ok(`حمولة msg ${m.name}`, hex(nw.nwEncodeMsg(m.event, m.args)) === m.payload)
  ok(`فك msg ${m.name}`, same(nw.nwDecodeMsg(unhex(m.payload)), { event: m.event, args: m.args }))
}
ok("X25519 = RFC 7748 §6.1", fresh.handshake.x25519.shared === frozen.handshake.x25519.shared)
ok("مفتاح HKDF", fresh.handshake.key === frozen.handshake.key)
ok("إطار مختوم AES-256-GCM", fresh.seal.wire === frozen.seal.wire)
{ // فك الإطار المختوم من الملف نفسه
  const raw = unhex(frozen.seal.wire), f = nw.nwDecode(raw)
  const iv = f.payload.subarray(0, 12), tag = f.payload.subarray(f.payload.length - 16)
  const d = createDecipheriv("aes-256-gcm", Buffer.from(frozen.seal.key, "hex"), iv)
  d.setAAD(raw.subarray(0, nw.NW_HEADER_BYTES)); d.setAuthTag(tag)
  const p = Buffer.concat([d.update(f.payload.subarray(12, f.payload.length - 16)), d.final()])
  ok("فك الإطار المختوم = النص", hex(p) === frozen.seal.plaintext)
  const bad = Buffer.from(raw); bad[5] ^= 1 // عبث في الترويسة (AAD)
  let rejected = false
  try { const d2 = createDecipheriv("aes-256-gcm", Buffer.from(frozen.seal.key, "hex"), iv); d2.setAAD(bad.subarray(0, 26)); d2.setAuthTag(tag); d2.update(f.payload.subarray(12, f.payload.length - 16)); d2.final() } catch { rejected = true }
  ok("عبث الترويسة يُرفض (AAD)", rejected)
}
ok("إثبات الاستئناف HMAC", fresh.resume.proof === frozen.resume.proof)
for (const [n, c] of sessionChecks(frozen)) ok(n, c)
if (fail) { console.error(`\n${fail} فحص فشل — التنفيذ انحرف عن NexusWire v1`); process.exit(1) }
console.log("\nNexusWire v1: التنفيذ يطابق المتجهات المجمّدة")
