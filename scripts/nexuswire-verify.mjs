#!/usr/bin/env bun
// §52 NexusWire — تحقق محلي: نواة نقية + خادم حقيقي + معالجات مباشرة وهمية
// guard/automation/comms/prod/media/remote/security مسجلة في سجل المعالجات فلا قفزة socket.io داخلية؛
// جسرا socket.io الوهميان يخدمان القناة الموحدة للمقارنة فقط.
// مصافحة X25519 وتشفير وعبث وتكرار واستئناف وحدود، وقياس محلي
// مقارنة بالقناة الموحدة socket.io (loopback، لا ادعاء جهاز).
// التشغيل: bun scripts/nexuswire-verify.mjs
import { createServer } from "node:http"
import { createCipheriv, createDecipheriv, createHmac, diffieHellman,
  generateKeyPairSync, hkdfSync, randomBytes, createPublicKey } from "node:crypto"
import { Server } from "socket.io"
import { io } from "socket.io-client"
import {
  NW_TYPE, NW_FLAG_ACK_REQ, NW_FLAG_ENCRYPTED, NW_CONTROL, NW_HEADER_BYTES,
  NW_CHANNELS, NwSessionCore, nwChannelByName, nwDecode, nwDecodeJson,
  nwDecodeMsg, nwEncode, nwEncodeJson, nwEncodeMsg,
} from "../src/lib/nexus/nexuswire-core.ts"
import { CHANNELS } from "../src/lib/nexus/unified-channel-core.ts"
import { BridgeHub, registerDirectHub } from "../src/lib/nexus/bridge-hub.ts"

const NW_PORT = 31917, GUARD_PORT = 31906, AUTO_PORT = 31908, COMMS_PORT = 31903, PROD_PORT = 31907, MEDIA_PORT = 31905, REMOTE_PORT = 31904, SECURITY_PORT = 31909, UNIFIED_PORT = 31912
process.env.NEXUS_NEXUSWIRE = "1"
process.env.NEXUS_NEXUSWIRE_PORT = String(NW_PORT)
process.env.NEXUS_CHAN_PORT_GUARD = String(GUARD_PORT)
process.env.NEXUS_CHAN_PORT_AUTOMATION = String(AUTO_PORT)
process.env.NEXUS_CHAN_PORT_COMMS = String(COMMS_PORT)
process.env.NEXUS_CHAN_PORT_PROD = String(PROD_PORT)
process.env.NEXUS_CHAN_PORT_MEDIA = String(MEDIA_PORT)
process.env.NEXUS_CHAN_PORT_REMOTE = String(REMOTE_PORT)
process.env.NEXUS_CHAN_PORT_SECURITY = String(SECURITY_PORT)
process.env.NEXUSLINK_DEMO = "1" // أجهزة موثوقة بذرة للتحقق فقط
process.env.NEXUS_LIVE_PORT = "31910"
process.env.NEXUS_UNIFIED_PORT = String(UNIFIED_PORT)

let pass = 0, fail = 0
const check = (name, ok) => { console.log(`${ok ? "✓" : "✗"} ${name}`); ok ? pass++ : fail++ }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// ── نواة: مرآة حدود §46 وترميز ورفض ──
check("قنوات NexusWire تطابق حدود §46 حرفيًا",
  NW_CHANNELS.length === CHANNELS.length && NW_CHANNELS.every((c, i) =>
    c.name === CHANNELS[i].name && c.maxBytes === CHANNELS[i].maxBytes &&
    c.ratePerSec === CHANNELS[i].ratePerSec && c.burst === CHANNELS[i].burst))
const sid = randomBytes(8)
const frame = nwEncode({ type: NW_TYPE.msg, channelId: 4, flags: 1, seq: 7, ack: 3,
  sessionId: sid, payload: nwEncodeMsg("guard:ping", [{ n: 1 }]) })
const dec = nwDecode(frame)
check("إطار يترمّز ويفك بحقول سليمة",
  typeof dec !== "string" && dec.seq === 7 && dec.ack === 3 &&
  nwDecodeMsg(dec.payload)?.event === "guard:ping")
check("سحر فاسد يُرفض", nwDecode(Uint8Array.from(frame, (b, i) => i === 0 ? 0 : b)) === "bad-magic")
check("مقطوع يُرفض", nwDecode(frame.subarray(0, frame.length - 2)) === "truncated")
check("قناة مجهولة تُرفض", (() => { const f = Uint8Array.from(frame); f[4] = 99; return nwDecode(f) === "bad-channel" })())
check("حدث محجوز يُرفض", (() => { try { nwEncodeMsg("chan:join", []); return false } catch { return true } })())
const core = new NwSessionCore(sid)
check("تكرار seq يُرفض ثاني مرة",
  core.acceptInbound(4, 1) === "ok" && core.acceptInbound(4, 1) === "duplicate")
for (let s = 2; s <= 1100; s++) core.acceptInbound(4, s)
check("إعادة قديمة خارج النافذة تُرفض", core.acceptInbound(4, 1) === "replay-old")

// ── جسر guard وهمي ──
let bridgeCount = 0, guardSocketIoConns = 0
const bridgeHttp = createServer()
const bridge = new Server(bridgeHttp, { path: "/" })
bridge.on("connection", (s) => {
  guardSocketIoConns++
  s.emit("guard:hello", { gwIp: s.handshake.headers["x-gw-client-ip"] ?? null })
  s.on("guard:echo", (d, ack) => { bridgeCount++; if (typeof ack === "function") ack({ echo: d }) })
  s.on("guard:burst", () => { for (let i = 0; i < 3; i++) s.emit("guard:tick", { i }) })
})
await new Promise((r) => bridgeHttp.listen(GUARD_PORT, "127.0.0.1", r))

// ── جسر automation وهمي ──
let autoCount = 0, autoSocketIoConns = 0
const autoHttp = createServer()
const autoBridge = new Server(autoHttp, { path: "/" })
autoBridge.on("connection", (s) => {
  autoSocketIoConns++
  s.emit("auto:hello", { gwIp: s.handshake.headers["x-gw-client-ip"] ?? null })
  s.on("rules:list", (d, ack) => { autoCount++; if (typeof ack === "function") ack({ rules: [] }) })
  s.on("auto:echo", (d, ack) => { autoCount++; if (typeof ack === "function") ack({ echo: d }) })
  s.on("auto:burst", () => { for (let i = 0; i < 3; i++) s.emit("auto:tick", { i }) })
})
await new Promise((r) => autoHttp.listen(AUTO_PORT, "127.0.0.1", r))

// ── معالجات مباشرة وهمية: نفس أحداث الجسرين، بلا socket.io ──
let directGuardCount = 0, directAutoCount = 0, directDisconnects = 0
const guardHub = new BridgeHub()
guardHub.onConnection((peer) => {
  peer.emit("guard:hello", { ip: peer.handshake.address ?? null })
  peer.on("guard:echo", (d, ack) => { directGuardCount++; bridgeCount++; if (typeof ack === "function") ack({ echo: d }) })
  peer.on("guard:burst", () => { for (let i = 0; i < 3; i++) peer.emit("guard:tick", { i }) })
  peer.on("disconnect", () => { directDisconnects++ })
})
registerDirectHub("guard", guardHub)
const autoHub = new BridgeHub()
autoHub.onConnection((peer) => {
  peer.emit("auto:hello", { ip: peer.handshake.address ?? null })
  peer.on("auto:echo", (d, ack) => { directAutoCount++; autoCount++; if (typeof ack === "function") ack({ echo: d }) })
  peer.on("auto:burst", () => { for (let i = 0; i < 3; i++) peer.emit("auto:tick", { i }) })
  peer.on("disconnect", () => { directDisconnects++ })
})
registerDirectHub("automation", autoHub)

// hub: بث يستثني المرسل، وانقطاع ينظف مرة واحدة، وطلب ack مباشر يرفض صراحة
{
  const hub = new BridgeHub()
  const got = { a: [], b: [] }
  let dc = 0
  hub.onConnection((peer) => {
    peer.on("ping", () => peer.broadcast.emit("pong", peer.id))
    peer.on("disconnect", () => { dc++ })
  })
  const ha = hub.attachDirect({ id: "a", handshake: { address: "127.0.0.1" },
    onOutbound: (e) => got.a.push(e) })
  const hb = hub.attachDirect({ id: "b", handshake: { address: "192.168.1.9" },
    onOutbound: (e) => got.b.push(e) })
  ha.dispatch("ping", [])
  check("بث hub يستثني المرسل ويصل غيره", got.a.length === 0 && got.b.join() === "pong")
  ha.disconnect(); ha.disconnect()
  check("انقطاع مباشر ينظف مرة واحدة ويزيل الpeer", dc === 1 && hub.size === 1 && !hub.has("a"))
  const reqErr = await hub.get("b").request("x", {}, 100).then(() => null, (e) => e.message)
  check("طلب ack خادم→عميل مباشر يرفض صراحة لا يعلّق", reqErr === "ack-unsupported-direct")
  hb.disconnect()
}

// ── جسر comms وهمي للقناة الموحدة + نواة comms الحقيقية مباشرة ──
let commsSocketIoConns = 0
const commsHttp = createServer()
const commsBridge = new Server(commsHttp, { path: "/" })
commsBridge.on("connection", (s) => {
  commsSocketIoConns++
  s.emit("bridge:hello", { demo: false })
  s.on("phone:dnd-set", (d) => s.emit("dnd:state", { enabled: !!d?.enabled, source: "pc" }))
})
await new Promise((r) => commsHttp.listen(COMMS_PORT, "127.0.0.1", r))
const { createCommsCore } = await import("../src/lib/nexus/comms-bridge-core.ts")
const commsHub = new BridgeHub()
const commsCore = createCommsCore({
  demo: false, hub: commsHub,
  persist: async () => null, fetchIsGuest: async () => false,
})
commsHub.onConnection((peer) => commsCore.onConnection(peer))
registerDirectHub("comms", commsHub)

// ── جسر prod وهمي للقناة الموحدة + مركز prod مباشر ──
// معالجات prod الحقيقية تعتمد db فلا تُقلع هنا؛ المركز الوهمي بنفس
// أحداثها (prod:hello وclip:push ack وبث clip:new) يثبت الترحيل
// المباشر وغياب قفزة socket.io، ودلالة F6 في productivity-bridge.
let prodSocketIoConns = 0, prodDirectCount = 0
const prodHttp = createServer()
const prodBridge = new Server(prodHttp, { path: "/" })
prodBridge.on("connection", (s) => {
  prodSocketIoConns++
  s.emit("prod:hello", { at: Date.now() })
  s.on("clip:push", (d, ack) => { s.emit("clip:new", { content: d?.content ?? "" }); ack?.({ ok: true }) })
})
await new Promise((r) => prodHttp.listen(PROD_PORT, "127.0.0.1", r))
const prodHub = new BridgeHub()
prodHub.onConnection((peer) => {
  peer.emit("prod:hello", { at: Date.now(), ip: peer.handshake.address ?? null })
  peer.on("clip:push", (d, ack) => {
    prodDirectCount++
    prodHub.emit("clip:new", { content: d?.content ?? "", deviceId: d?.deviceId ?? null })
    if (typeof ack === "function") ack({ ok: true })
  })
})
registerDirectHub("prod", prodHub)

// ── جسر media وهمي للقناة الموحدة + معالجات media الحقيقية مباشرة ──
// ensureMediaBridge يسجل مركزه في BridgeHub؛ منفذه socket.io ‏3005
// يبقى عاملًا، وNexusWire يصل المعالجات بلا قفزة داخلية.
let mediaSocketIoConns = 0
const mediaHttp = createServer()
const mediaBridge = new Server(mediaHttp, { path: "/" })
mediaBridge.on("connection", (s) => {
  mediaSocketIoConns++
  s.emit("media:hello", { at: Date.now() })
  s.on("media:ping", (d) => s.emit("media:pong", { t: d?.t ?? Date.now() }))
})
await new Promise((r) => mediaHttp.listen(MEDIA_PORT, "127.0.0.1", r))
const { ensureMediaBridge } = await import("../src/lib/nexus/media-bridge.ts")
ensureMediaBridge()

// ── جسر remote وهمي للقناة الموحدة + معالجات remote الحقيقية مباشرة ──
// ensureRemoteBridge يسجل مركزه في BridgeHub؛ منفذه socket.io ‏3004
// يبقى عاملًا، وNexusWire يصل المعالجات بلا قفزة داخلية.
let remoteSocketIoConns = 0
const remoteHttp = createServer()
const remoteBridge = new Server(remoteHttp, { path: "/" })
remoteBridge.on("connection", (s) => {
  remoteSocketIoConns++
  s.emit("rc:hello", { at: Date.now() })
  s.on("rc:ping", (d) => s.emit("rc:pong", { t: d?.t ?? Date.now() }))
})
await new Promise((r) => remoteHttp.listen(REMOTE_PORT, "127.0.0.1", r))
const { ensureRemoteBridge } = await import("../src/lib/nexus/remote-bridge.ts")
ensureRemoteBridge()

// ── جسر security وهمي للقناة الموحدة + معالجات security الحقيقية مباشرة ──
// ensureSecurityBridge يسجل مركزه في BridgeHub؛ منفذه socket.io ‏3009
// يبقى عاملًا، وحمولات E2E تمر مغلفة لا تُفك في الترحيل.
let secSocketIoConns = 0
const secHttp = createServer()
const secBridge = new Server(secHttp, { path: "/" })
secBridge.on("connection", (s) => {
  secSocketIoConns++
  s.emit("sec:hello", { at: Date.now() })
  s.on("sec:capture-get", () => s.emit("sec:capture", { frames: [] }))
})
await new Promise((r) => secHttp.listen(SECURITY_PORT, "127.0.0.1", r))
const { ensureSecurityBridge } = await import("../src/lib/nexus/security-bridge.ts")
ensureSecurityBridge()

const { ensureNexusWire } = await import("../src/lib/nexus/nexuswire-server.ts")
const { ensureUnifiedChannel } = await import("../src/lib/nexus/unified-channel.ts")
ensureNexusWire(); ensureUnifiedChannel()
await wait(300)

// ── عميل NexusWire مستقل (مرآة المتصفح ببدائيات Node) ──
class Client {
  constructor() { this.msgs = []; this.waiters = []; this.acks = new Map() }
  async connect(resume) {
    this.pair = generateKeyPairSync("x25519")
    this.nonce = randomBytes(16)
    const pub = Buffer.from(this.pair.publicKey.export({ format: "jwk" }).x, "base64url")
    this.ws = new WebSocket(`ws://127.0.0.1:${NW_PORT}/`)
    this.ws.binaryType = "arraybuffer"
    await new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej })
    this.ws.onmessage = (e) => this.onRaw(new Uint8Array(e.data))
    const hello = { pub: pub.toString("base64"), nonce: this.nonce.toString("base64") }
    if (resume) {
      const proof = createHmac("sha256", this.key)
        .update(`resume:${this.sessionHex}:`).update(this.nonce).digest()
      hello.resume = { session: this.sessionHex, proof: proof.toString("base64"),
        ack: Object.fromEntries(this.core.resumeState()) }
    }
    this.ws.send(nwEncode({ type: NW_TYPE.hello, channelId: NW_CONTROL, flags: 0,
      seq: 0, ack: 0, sessionId: new Uint8Array(8), payload: nwEncodeJson(hello) }))
    await this.until(() => this.welcomed)
  }
  onRaw(raw) {
    const peek = nwDecode(raw)
    if (typeof peek === "string") return
    if (peek.type === NW_TYPE.welcome) {
      const body = nwDecodeJson(peek.payload)
      if (body.resumed) { this.welcomed = true; this.notify(); return }
      this.sessionHex = body.session
      const serverKey = createPublicKey({ key: { kty: "OKP", crv: "X25519",
        x: Buffer.from(body.pub, "base64").toString("base64url") }, format: "jwk" })
      const shared = diffieHellman({ privateKey: this.pair.privateKey, publicKey: serverKey })
      this.key = Buffer.from(hkdfSync("sha256", shared,
        Buffer.concat([this.nonce, Buffer.from(body.nonce, "base64")]), "nexuswire-v1", 32))
      this.core = new NwSessionCore(Uint8Array.from(
        this.sessionHex.match(/../g).map((h) => parseInt(h, 16))))
      this.welcomed = true; this.notify(); return
    }
    if (!(peek.flags & NW_FLAG_ENCRYPTED) || !this.key) {
      if (peek.type === NW_TYPE.error) this.lastError = nwDecodeJson(peek.payload)?.error
      this.notify(); return
    }
    let plain
    try {
      const d = createDecipheriv("aes-256-gcm", this.key, peek.payload.subarray(0, 12))
      d.setAAD(raw.subarray(0, NW_HEADER_BYTES))
      d.setAuthTag(peek.payload.subarray(peek.payload.length - 16))
      plain = Buffer.concat([d.update(peek.payload.subarray(12, peek.payload.length - 16)), d.final()])
    } catch { this.tamperSeen = true; return }
    const f = { ...peek, payload: plain }
    if (f.type === NW_TYPE.joined) { this.joined = true; this.notify(); return }
    if (f.type === NW_TYPE.ack) { this.core.onAck(f.channelId, f.ack); return }
    if (f.type === NW_TYPE.error) { this.lastError = nwDecodeJson(plain)?.error; this.notify(); return }
    if (f.type !== NW_TYPE.msg) return
    if (f.ack) { this.carriedAck = f.ack; this.core.onAck(f.channelId, f.ack) }
    if (this.core.acceptInbound(f.channelId, f.seq) !== "ok") { this.dupSeen = true; return }
    if (!this.holdAck) { // ack مجمّع كما عميل الواجهة
      this.pendingAck = Math.max(this.pendingAck ?? 0, f.seq)
      if (!this.ackScheduled) {
        this.ackScheduled = true
        queueMicrotask(() => {
          this.ackScheduled = false
          if (!this.pendingAck) return
          const ack = this.pendingAck; this.pendingAck = 0
          this.core.noteAckSent(f.channelId, ack)
          this.sendSealed(NW_TYPE.ack, f.channelId, 0, 0, ack, new Uint8Array(0))
        })
      }
    }
    const msg = nwDecodeMsg(plain)
    if (msg?.event === "$ack") { this.acks.get(msg.args[0])?.(msg.args[1]); return }
    this.msgs.push(msg); this.notify()
  }
  notify() { this.waiters = this.waiters.filter((w) => !w()) }
  until(fn, ms = 4000) {
    return new Promise((res, rej) => {
      const t = setTimeout(() => { clearInterval(iv); rej(new Error("timeout")) }, ms)
      const iv = setInterval(() => w(), 25)
      const w = () => { if (fn()) { clearTimeout(t); clearInterval(iv); res(); return true } return false }
      if (!w()) this.waiters.push(w)
    })
  }
  seal(type, channelId, flags, seq, ack, plain) {
    const iv = randomBytes(12)
    const header = nwEncode({ type, channelId, flags: flags | NW_FLAG_ENCRYPTED, seq, ack,
      sessionId: this.core.sessionId,
      payload: new Uint8Array(iv.length + plain.length + 16) }).subarray(0, NW_HEADER_BYTES)
    const c = createCipheriv("aes-256-gcm", this.key, iv)
    c.setAAD(header)
    return Buffer.concat([header, iv, c.update(plain), c.final(), c.getAuthTag()])
  }
  sendSealed(type, channelId, flags, seq, ack, plain) {
    this.ws.send(this.seal(type, channelId, flags, seq, ack, plain))
  }
  async join(channel = "guard") {
    this.joined = false
    this.sendSealed(NW_TYPE.join, NW_CONTROL, 0, 0, 0, nwEncodeJson({ channel }))
    await this.until(() => this.joined)
  }
  emit(event, args, ack, channelId = 4) {
    const seq = this.core.nextSeq(channelId)
    if (ack) this.acks.set(seq, (res) => ack(res[0]))
    const carried = this.pendingAck ?? 0; this.pendingAck = 0
    if (carried) this.core.noteAckSent(channelId, carried)
    const frame = this.seal(NW_TYPE.msg, channelId, ack ? NW_FLAG_ACK_REQ : 0, seq, carried,
      nwEncodeMsg(event, args))
    this.core.trackOutbound(channelId, seq, frame)
    this.ws.send(frame)
    return frame
  }
}

const c = new Client()
await c.connect()
check("مصافحة X25519 وwelcome بجلسة", !!c.sessionHex && !!c.key)
await c.join()
check("انضمام guard عبر NexusWire", c.joined === true)
await c.until(() => c.msgs.some((m) => m.event === "guard:hello"))
check("حدث الجسر يصل مشفرًا ويفك", true)
check("guard مباشر: لا اتصال socket.io داخلي وhandshake بعنوان العميل الحقيقي",
  guardSocketIoConns === 0 &&
  c.msgs.find((m) => m.event === "guard:hello")?.args[0]?.ip === "127.0.0.1")

const before = bridgeCount
const echoFrame = c.emit("guard:echo", [{ n: 42 }], () => {})
await c.until(() => bridgeCount === before + 1)
await wait(150)
c.ws.send(echoFrame) // إعادة الإطار نفسه حرفيًا
await wait(250)
check("إطار معاد لا يُنفَّذ ثانيًا عند الجسر", bridgeCount === before + 1)

const tampered = Buffer.from(c.seal(NW_TYPE.msg, 4, 0, 999, 0, nwEncodeMsg("guard:echo", [{ n: 9 }])))
tampered[tampered.length - 1] ^= 0xff
c.ws.send(tampered)
await wait(250)
check("حمولة معبث بها لا تصل الجسر", bridgeCount === before + 1)

// ack تطبيق حقيقي
const ackRes = await new Promise((res) => c.emit("guard:echo", [{ n: 7 }], res))
check("ack التطبيق يعود من الجسر", ackRes?.echo?.n === 7)
check("ack النقل محمول على إطار الرد لا إطار منفصل", (c.carriedAck ?? 0) > 0)

// استئناف: حدث بلا ack من العميل، انقطاع، عودة، إعادة إرسال بseq نفسه
c.holdAck = true
const seenBefore = c.msgs.filter((m) => m.event === "guard:tick").length
c.emit("guard:burst", [])
await c.until(() => c.msgs.filter((m) => m.event === "guard:tick").length >= seenBefore + 3)
c.ws.close()
await wait(300)
c.welcomed = false; c.joined = false; c.dupSeen = false
await c.connect(true)
await c.join()
await wait(400)
check("استئناف بإثبات HMAC يعيد ما لم يُؤكَّد ويسقط المكرر",
  c.dupSeen === true &&
  c.msgs.filter((m) => m.event === "guard:tick").length === seenBefore + 3)
c.holdAck = false

// إثبات استئناف خاطئ يُرفض
const bad = new Client()
bad.key = randomBytes(32); bad.sessionHex = c.sessionHex; bad.core = c.core
await bad.connect(true).catch(() => {})
await wait(200)
check("استئناف بإثبات خاطئ يُرفض", bad.lastError === "resume-rejected" || !bad.welcomed)
try { bad.ws.close() } catch {}

// ── automation عبر NexusWire: انضمام وack وعبث واستئناف ──
const AUTO_ID = nwChannelByName("automation").id
const a = new Client()
await a.connect()
await a.join("automation")
check("انضمام automation عبر NexusWire", a.joined === true)
await a.until(() => a.msgs.some((m) => m.event === "auto:hello"))
check("حدث جسر automation يصل مشفرًا ويفك", true)
check("automation مباشر: لا اتصال socket.io داخلي وhandshake بعنوان العميل الحقيقي",
  autoSocketIoConns === 0 &&
  a.msgs.find((m) => m.event === "auto:hello")?.args[0]?.ip === "127.0.0.1")
const autoAck = await new Promise((res) => a.emit("auto:echo", [{ n: 5 }], res, AUTO_ID))
check("ack تطبيق automation يعود من الجسر", autoAck?.echo?.n === 5)
const autoBefore = autoCount
const autoTampered = Buffer.from(a.seal(NW_TYPE.msg, AUTO_ID, 0, 999, 0,
  nwEncodeMsg("auto:echo", [{ n: 9 }])))
autoTampered[autoTampered.length - 1] ^= 0xff
a.ws.send(autoTampered)
await wait(250)
check("حمولة automation معبث بها لا تصل الجسر", autoCount === autoBefore)
a.holdAck = true
const autoSeen = a.msgs.filter((m) => m.event === "auto:tick").length
a.emit("auto:burst", [], undefined, AUTO_ID)
await a.until(() => a.msgs.filter((m) => m.event === "auto:tick").length >= autoSeen + 3)
a.ws.close()
await wait(300)
a.welcomed = false; a.joined = false; a.dupSeen = false
await a.connect(true)
await a.join("automation")
await wait(400)
check("استئناف automation يعيد ما لم يُؤكَّد ويسقط المكرر",
  a.dupSeen === true &&
  a.msgs.filter((m) => m.event === "auto:tick").length === autoSeen + 3)
a.holdAck = false

// مغادرة قناة مباشرة تنظف peerها ومعالج انقطاعها
{
  const l = new Client()
  await l.connect()
  await l.join("guard")
  const peersBefore = guardHub.size, dcBefore = directDisconnects
  l.sendSealed(NW_TYPE.leave, NW_CONTROL, 0, 0, 0, nwEncodeJson({ channel: "guard" }))
  await wait(250)
  check("leave مباشر يزيل الpeer ويشغّل تنظيف الانقطاع",
    guardHub.size === peersBefore - 1 && directDisconnects === dcBefore + 1)
  l.ws.close()
}

// ── comms عبر NexusWire: نواة حقيقية مباشرة، pcOnly، رد مجهول ──
const COMMS_ID = nwChannelByName("comms").id
const cm = new Client()
await cm.connect()
await cm.join("comms")
check("انضمام comms عبر NexusWire وbridge:hello من النواة الحقيقية",
  cm.joined === true && cm.msgs.some((m) => m.event === "bridge:hello"))
check("comms مباشر: لا اتصال socket.io داخلي قبل قياس القناة الموحدة",
  commsSocketIoConns === 0)
cm.emit("phone:dnd-set", [{ enabled: true }], undefined, COMMS_ID)
await cm.until(() => cm.msgs.some((m) => m.event === "dnd:state" && m.args[0]?.enabled === true))
check("أمر pcOnly محلي عبر comms المباشر ينفذ ويبث dnd:state", true)
cm.emit("notif:reply", [{ token: "unknown-token-1234", text: "مرحبا" }], undefined, COMMS_ID)
await cm.until(() => cm.msgs.some((m) => m.event === "notif:reply-result" && m.args[0]?.ok === false))
check("رد إشعار برمز مجهول يرفض صراحة عبر comms المباشر", true)
const dndBefore = cm.msgs.filter((m) => m.event === "dnd:state").length
const cmTampered = Buffer.from(cm.seal(NW_TYPE.msg, COMMS_ID, 0, 999, 0,
  nwEncodeMsg("phone:dnd-set", [{ enabled: false }])))
cmTampered[cmTampered.length - 1] ^= 0xff
cm.ws.send(cmTampered)
await wait(250)
check("حمولة comms معبث بها لا تصل النواة",
  cm.msgs.filter((m) => m.event === "dnd:state").length === dndBefore)

// ── قياس محلي مقارنة: 200 ack متسلسلة، NexusWire مقابل القناة الموحدة ──
async function benchNexusWire(n) {
  const t0 = performance.now()
  for (let i = 0; i < n; i++) await new Promise((res) => c.emit("guard:echo", [{ i }], res))
  return performance.now() - t0
}
async function benchUnified(n) {
  const s = io(`http://127.0.0.1:${UNIFIED_PORT}`, { path: "/", transports: ["websocket"] })
  await new Promise((res) => s.on("connect", res))
  await new Promise((res) => s.emit("chan:join", { channel: "guard" }, res))
  const t0 = performance.now()
  for (let i = 0; i < n; i++) {
    await new Promise((res) => s.emit("chan:msg",
      { channel: "guard", event: "guard:echo", args: [{ i }] }, res))
  }
  const ms = performance.now() - t0
  s.disconnect()
  return ms
}
const N = 200 // داخل دفعة حد المعدل 240 حتى لا يقيس الرفض
const nwMs = await benchNexusWire(N)
const uniMs = await benchUnified(N)
console.log(`قياس محلي loopback ${N} ack متسلسلة: NexusWire ‏${nwMs.toFixed(1)}ms ` +
  `(${(nwMs / N).toFixed(3)}ms/رسالة) مقابل قناة موحدة socket.io ‏${uniMs.toFixed(1)}ms ` +
  `(${(uniMs / N).toFixed(3)}ms/رسالة) — محلي فقط، لا ادعاء جهاز أو شبكة`)
check("قياس المقارنة اكتمل بالمسارين", nwMs > 0 && uniMs > 0)

// قياس automation نفسه: 200 ack، NexusWire مقابل القناة الموحدة socket.io
async function benchAutoNexusWire(n) {
  const t0 = performance.now()
  for (let i = 0; i < n; i++) {
    await new Promise((res) => a.emit("auto:echo", [{ i }], res, AUTO_ID))
  }
  return performance.now() - t0
}
async function benchAutoUnified(n) {
  const s = io(`http://127.0.0.1:${UNIFIED_PORT}`, { path: "/", transports: ["websocket"] })
  await new Promise((res) => s.on("connect", res))
  await new Promise((res) => s.emit("chan:join", { channel: "automation" }, res))
  const t0 = performance.now()
  for (let i = 0; i < n; i++) {
    await new Promise((res) => s.emit("chan:msg",
      { channel: "automation", event: "auto:echo", args: [{ i }] }, res))
  }
  const ms = performance.now() - t0
  s.disconnect()
  return ms
}
const autoNwMs = await benchAutoNexusWire(N)
const autoUniMs = await benchAutoUnified(N)
console.log(`قياس automation محلي loopback ${N} ack متسلسلة: NexusWire ‏${autoNwMs.toFixed(1)}ms ` +
  `(${(autoNwMs / N).toFixed(3)}ms/رسالة) مقابل قناة موحدة socket.io ‏${autoUniMs.toFixed(1)}ms ` +
  `(${(autoUniMs / N).toFixed(3)}ms/رسالة) — محلي فقط، لا ادعاء جهاز أو شبكة`)
check("قياس مقارنة automation اكتمل بالمسارين", autoNwMs > 0 && autoUniMs > 0)

// قياس comms: 200 أمر dnd متسلسل بانتظار البث، NexusWire مقابل الموحدة
async function benchCommsNexusWire(n) {
  const t0 = performance.now()
  for (let i = 0; i < n; i++) {
    const seen = cm.msgs.filter((m) => m.event === "dnd:state").length
    cm.emit("phone:dnd-set", [{ enabled: i % 2 === 0 }], undefined, COMMS_ID)
    await cm.until(() => cm.msgs.filter((m) => m.event === "dnd:state").length > seen)
  }
  return performance.now() - t0
}
async function benchCommsUnified(n) {
  const s = io(`http://127.0.0.1:${UNIFIED_PORT}`, { path: "/", transports: ["websocket"] })
  await new Promise((res) => s.on("connect", res))
  await new Promise((res) => s.emit("chan:join", { channel: "comms" }, res))
  let seen = 0, wake = null
  s.on("chan:msg", (m) => { if (m.event === "dnd:state") { seen++; wake?.() } })
  const t0 = performance.now()
  for (let i = 0; i < n; i++) {
    const before = seen
    s.emit("chan:msg", { channel: "comms", event: "phone:dnd-set", args: [{ enabled: i % 2 === 0 }] })
    while (seen <= before) await new Promise((res) => { wake = res })
  }
  const ms = performance.now() - t0
  s.disconnect()
  return ms
}
const commsNwMs = await benchCommsNexusWire(N)
const commsUniMs = await benchCommsUnified(N)
console.log(`قياس comms محلي loopback ${N} أمر متسلسل: NexusWire ‏${commsNwMs.toFixed(1)}ms ` +
  `(${(commsNwMs / N).toFixed(3)}ms/رسالة) مقابل قناة موحدة socket.io ‏${commsUniMs.toFixed(1)}ms ` +
  `(${(commsUniMs / N).toFixed(3)}ms/رسالة) — محلي فقط، لا ادعاء جهاز أو شبكة`)
check("قياس مقارنة comms اكتمل بالمسارين", commsNwMs > 0 && commsUniMs > 0)

// ── prod عبر NexusWire: مركز مباشر، ack حافظة، عبث ──
const PROD_ID = nwChannelByName("prod").id
const pd = new Client()
await pd.connect()
await pd.join("prod")
check("انضمام prod عبر NexusWire وprod:hello من المركز المباشر",
  pd.joined === true && pd.msgs.some((m) => m.event === "prod:hello"))
check("prod مباشر: لا اتصال socket.io داخلي قبل قياس القناة الموحدة",
  prodSocketIoConns === 0)
const pdAck = await new Promise((res) => pd.emit("clip:push",
  [{ deviceId: "pc", kind: "text", content: "مرحبا" }], res, PROD_ID))
await pd.until(() => pd.msgs.some((m) => m.event === "clip:new" && m.args[0]?.content === "مرحبا"))
check("clip:push عبر prod المباشر يؤكد ack ويبث clip:new",
  pdAck?.ok === true && prodDirectCount === 1)
const clipBefore = pd.msgs.filter((m) => m.event === "clip:new").length
const pdTampered = Buffer.from(pd.seal(NW_TYPE.msg, PROD_ID, 0, 999, 0,
  nwEncodeMsg("clip:push", [{ deviceId: "pc", kind: "text", content: "عبث" }])))
pdTampered[pdTampered.length - 1] ^= 0xff
pd.ws.send(pdTampered)
await wait(250)
check("حمولة prod معبث بها لا تصل المركز",
  prodDirectCount === 1 &&
  pd.msgs.filter((m) => m.event === "clip:new").length === clipBefore)

// قياس prod: 200 clip:push متسلسلة بack، NexusWire مقابل الموحدة
async function benchProdNexusWire(n) {
  const t0 = performance.now()
  for (let i = 0; i < n; i++) {
    await new Promise((res) => pd.emit("clip:push",
      [{ deviceId: "pc", kind: "text", content: "x" }], res, PROD_ID))
  }
  return performance.now() - t0
}
async function benchProdUnified(n) {
  const s = io(`http://127.0.0.1:${UNIFIED_PORT}`, { path: "/", transports: ["websocket"] })
  await new Promise((res) => s.on("connect", res))
  await new Promise((res) => s.emit("chan:join", { channel: "prod" }, res))
  const t0 = performance.now()
  for (let i = 0; i < n; i++) {
    await new Promise((res) => s.emit("chan:msg",
      { channel: "prod", event: "clip:push", args: [{ deviceId: "pc", kind: "text", content: "x" }] }, res))
  }
  const ms = performance.now() - t0
  s.disconnect()
  return ms
}
const prodNwMs = await benchProdNexusWire(N)
const prodUniMs = await benchProdUnified(N)
console.log(`قياس prod محلي loopback ${N} ack متسلسلة: NexusWire ‏${prodNwMs.toFixed(1)}ms ` +
  `(${(prodNwMs / N).toFixed(3)}ms/رسالة) مقابل قناة موحدة socket.io ‏${prodUniMs.toFixed(1)}ms ` +
  `(${(prodUniMs / N).toFixed(3)}ms/رسالة) — محلي فقط، لا ادعاء جهاز أو شبكة`)
check("قياس مقارنة prod اكتمل بالمسارين", prodNwMs > 0 && prodUniMs > 0)

// ── media عبر NexusWire: معالجات حقيقية، دور، أمر محلي، عبث ──
const MEDIA_ID = nwChannelByName("media").id
const md = new Client()
await md.connect()
await md.join("media")
check("انضمام media عبر NexusWire وmedia:hello من المركز المباشر",
  md.joined === true && md.msgs.some((m) => m.event === "media:hello"))
md.emit("media:role", [{ role: "pc" }], undefined, MEDIA_ID)
await md.until(() => md.msgs.some((m) => m.event === "media:role-ack" && m.args[0]?.role === "pc"))
check("media:role عبر المباشر يثبت الدور في peer.data ويؤكد", true)
md.emit("media:ping", [{ t: 42 }], undefined, MEDIA_ID)
await md.until(() => md.msgs.some((m) => m.event === "media:pong" && m.args[0]?.t === 42))
check("media:ping عبر المباشر يرد media:pong", true)
const camBefore = md.msgs.filter((m) => m.event === "cam:cmd").length
md.emit("cam:cmd", [{ action: "torch", on: true }], undefined, MEDIA_ID)
await md.until(() => md.msgs.some((m) => m.event === "cam:cmd" && m.args[0]?.action === "torch"))
check("cam:cmd المحلي عبر المباشر ينفذ ويبث (handshake بعنوان العميل الحقيقي)",
  md.msgs.filter((m) => m.event === "cam:cmd").length === camBefore + 1)
const mdTampered = Buffer.from(md.seal(NW_TYPE.msg, MEDIA_ID, 0, 999, 0,
  nwEncodeMsg("cam:cmd", [{ action: "cam-start" }])))
mdTampered[mdTampered.length - 1] ^= 0xff
md.ws.send(mdTampered)
await wait(250)
check("حمولة media معبث بها لا تصل المعالجات",
  md.msgs.filter((m) => m.event === "cam:cmd").length === camBefore + 1)
check("media مباشر: لا اتصال socket.io داخلي قبل قياس القناة الموحدة",
  mediaSocketIoConns === 0)

// قياس media: 200 media:ping متسلسلة بانتظار pong، NexusWire مقابل الموحدة
async function benchMediaNexusWire(n) {
  let seen = md.msgs.filter((m) => m.event === "media:pong").length
  const t0 = performance.now()
  for (let i = 0; i < n; i++) {
    md.emit("media:ping", [{ t: i }], undefined, MEDIA_ID)
    await md.until(() => md.msgs.filter((m) => m.event === "media:pong").length > seen)
    seen++
  }
  return performance.now() - t0
}
async function benchMediaUnified(n) {
  const s = io(`http://127.0.0.1:${UNIFIED_PORT}`, { path: "/", transports: ["websocket"] })
  await new Promise((res) => s.on("connect", res))
  await new Promise((res) => s.emit("chan:join", { channel: "media" }, res))
  let seen = 0, wake = null
  s.on("chan:msg", (m) => { if (m.event === "media:pong") { seen++; wake?.() } })
  const t0 = performance.now()
  for (let i = 0; i < n; i++) {
    const before = seen
    s.emit("chan:msg", { channel: "media", event: "media:ping", args: [{ t: i }] })
    while (seen <= before) await new Promise((res) => { wake = res })
  }
  const ms = performance.now() - t0
  s.disconnect()
  return ms
}
const mediaNwMs = await benchMediaNexusWire(N)
const mediaUniMs = await benchMediaUnified(N)
console.log(`قياس media محلي loopback ${N} ping متسلسلة: NexusWire ‏${mediaNwMs.toFixed(1)}ms ` +
  `(${(mediaNwMs / N).toFixed(3)}ms/رسالة) مقابل قناة موحدة socket.io ‏${mediaUniMs.toFixed(1)}ms ` +
  `(${(mediaUniMs / N).toFixed(3)}ms/رسالة) — محلي فقط، لا ادعاء جهاز أو شبكة`)
check("قياس مقارنة media اكتمل بالمسارين", mediaNwMs > 0 && mediaUniMs > 0)


// ── remote عبر NexusWire: معالجات حقيقية، بوابة طاقة، حافظة موجهة، عبث ──
const REMOTE_ID = nwChannelByName("remote").id
const rm = new Client()
await rm.connect()
await rm.join("remote")
check("انضمام remote عبر NexusWire وrc:hello من المركز المباشر",
  rm.joined === true && rm.msgs.some((m) => m.event === "rc:hello"))
rm.emit("rc:ping", [{ t: 7 }], undefined, REMOTE_ID)
await rm.until(() => rm.msgs.some((m) => m.event === "rc:pong" && m.args[0]?.t === 7))
check("rc:ping عبر المباشر يرد rc:pong", true)
rm.emit("rc:power", [{ action: "shutdown" }], undefined, REMOTE_ID)
await rm.until(() => rm.msgs.some((m) => m.event === "rc:rejected" && m.args[0]?.ev === "rc:power"))
check("rc:power من مصدر غير موثوق عبر المباشر يُرفض F1 لا يُرحّل", true)
rm.emit("desktop:register", [{ name: "NEXUS-PC" }], undefined, REMOTE_ID)
await wait(150)
rm.emit("desktop:clipboard", [{ text: "نص-حافظة-موجهة", at: Date.now() }], undefined, REMOTE_ID)
await rm.until(() => rm.msgs.some((m) => m.event === "desktop:clipboard" && m.args[0]?.text === "نص-حافظة-موجهة"))
check("desktop:clipboard يصل جمهور الحافظة الموجّه في المركز المباشر F9", true)
const pongBefore = rm.msgs.filter((m) => m.event === "rc:pong").length
const rmTampered = Buffer.from(rm.seal(NW_TYPE.msg, REMOTE_ID, 0, 999, 0,
  nwEncodeMsg("rc:ping", [{ t: 999 }])))
rmTampered[rmTampered.length - 1] ^= 0xff
rm.ws.send(rmTampered)
await wait(250)
check("حمولة remote معبث بها لا تصل المعالجات",
  rm.msgs.filter((m) => m.event === "rc:pong").length === pongBefore)
check("remote مباشر: لا اتصال socket.io داخلي قبل قياس القناة الموحدة",
  remoteSocketIoConns === 0)

// قياس remote: 200 rc:ping متسلسلة بانتظار pong، NexusWire مقابل الموحدة
async function benchRemoteNexusWire(n) {
  let seen = rm.msgs.filter((m) => m.event === "rc:pong").length
  const t0 = performance.now()
  for (let i = 0; i < n; i++) {
    rm.emit("rc:ping", [{ t: i }], undefined, REMOTE_ID)
    await rm.until(() => rm.msgs.filter((m) => m.event === "rc:pong").length > seen)
    seen++
  }
  return performance.now() - t0
}
async function benchRemoteUnified(n) {
  const s = io(`http://127.0.0.1:${UNIFIED_PORT}`, { path: "/", transports: ["websocket"] })
  await new Promise((res) => s.on("connect", res))
  await new Promise((res) => s.emit("chan:join", { channel: "remote" }, res))
  let seen = 0, wake = null
  s.on("chan:msg", (m) => { if (m.event === "rc:pong") { seen++; wake?.() } })
  const t0 = performance.now()
  for (let i = 0; i < n; i++) {
    const before = seen
    s.emit("chan:msg", { channel: "remote", event: "rc:ping", args: [{ t: i }] })
    while (seen <= before) await new Promise((res) => { wake = res })
  }
  const ms = performance.now() - t0
  s.disconnect()
  return ms
}
const remoteNwMs = await benchRemoteNexusWire(N)
const remoteUniMs = await benchRemoteUnified(N)
console.log(`قياس remote محلي loopback ${N} ping متسلسلة: NexusWire ‏${remoteNwMs.toFixed(1)}ms ` +
  `(${(remoteNwMs / N).toFixed(3)}ms/رسالة) مقابل قناة موحدة socket.io ‏${remoteUniMs.toFixed(1)}ms ` +
  `(${(remoteUniMs / N).toFixed(3)}ms/رسالة) — محلي فقط، لا ادعاء جهاز أو شبكة`)
check("قياس مقارنة remote اكتمل بالمسارين", remoteNwMs > 0 && remoteUniMs > 0)

// ── security عبر NexusWire: معالجات حقيقية، E2E مغلف، ثقة، عبث ومفتاح خاطئ ──
const SEC_ID = nwChannelByName("security").id
const sc = new Client(); await sc.connect(); await sc.join("security")
check("انضمام security عبر NexusWire وsec:hello من المركز المباشر",
  sc.joined === true && sc.msgs.some((m) => m.event === "sec:hello"))
const sp = new Client(); await sp.connect(); await sp.join("security")
sc.emit("sec:announce", [{ role: "desktop", deviceId: "pc-office", name: "PC-OFFICE", pub: "pub-pc", eph: "eph-pc" }], undefined, SEC_ID)
sp.emit("sec:announce", [{ role: "phone", deviceId: "galaxy-s24", name: "Galaxy-S24", pub: "pub-ph", eph: "eph-ph" }], undefined, SEC_ID)
await sp.until(() => sp.msgs.some((m) => m.event === "kex:peer" && m.args[0]?.deviceId === "pc-office"))
check("مصافحة kex بين موثوقين عبر المباشر", true)
const opaqueCt = Buffer.from("e2e-ciphertext-opaque").toString("base64")
sc.emit("sec:frame", [{ to: "galaxy-s24", from: "pc-office", kind: "data", iv: "aXY=", ct: opaqueCt, seq: 1 }], undefined, SEC_ID)
await sp.until(() => sp.msgs.some((m) => m.event === "sec:frame"))
check("إطار E2E يصل الهدف مغلفًا حرفيًا بلا فك في الترحيل",
  sp.msgs.find((m) => m.event === "sec:frame")?.args[0]?.ct === opaqueCt)
const su = new Client(); await su.connect(); await su.join("security")
su.emit("sec:announce", [{ role: "phone", deviceId: "stranger-x", name: "Stranger", pub: "p", eph: "e" }], undefined, SEC_ID)
await su.until(() => su.msgs.some((m) => m.event === "sec:pending-trust"))
const framesBefore = sp.msgs.filter((m) => m.event === "sec:frame").length
su.emit("sec:frame", [{ to: "galaxy-s24", from: "stranger-x", kind: "data", iv: "aXY=", ct: opaqueCt, seq: 2 }], undefined, SEC_ID)
await wait(250)
check("غير موثوق: pending-trust وإطاره لا يُرحّل",
  sp.msgs.filter((m) => m.event === "sec:frame").length === framesBefore)
const scTampered = Buffer.from(sc.seal(NW_TYPE.msg, SEC_ID, 0, 9998, 0,
  nwEncodeMsg("sec:frame", [{ to: "galaxy-s24", from: "pc-office", kind: "data", iv: "aXY=", ct: opaqueCt, seq: 3 }])))
scTampered[scTampered.length - 1] ^= 0xff
sc.ws.send(scTampered)
const realKey = sc.key; sc.key = randomBytes(32)
const wrongKey = sc.seal(NW_TYPE.msg, SEC_ID, 0, 9999, 0,
  nwEncodeMsg("sec:frame", [{ to: "galaxy-s24", from: "pc-office", kind: "data", iv: "aXY=", ct: opaqueCt, seq: 4 }]))
sc.key = realKey
sc.ws.send(wrongKey)
await wait(300)
check("عبث ومفتاح خاطئ في NexusWire لا يصلان معالجات security",
  sp.msgs.filter((m) => m.event === "sec:frame").length === framesBefore)
check("security مباشر: لا اتصال socket.io داخلي قبل قياس القناة الموحدة",
  secSocketIoConns === 0)

// قياس security: 200 sec:capture-get متسلسلة بانتظار sec:capture
async function benchSecNexusWire(n) {
  let seen = sc.msgs.filter((m) => m.event === "sec:capture").length
  const t0 = performance.now()
  for (let i = 0; i < n; i++) {
    sc.emit("sec:capture-get", [{}], undefined, SEC_ID)
    await sc.until(() => sc.msgs.filter((m) => m.event === "sec:capture").length > seen)
    seen++
  }
  return performance.now() - t0
}
async function benchSecUnified(n) {
  const s = io(`http://127.0.0.1:${UNIFIED_PORT}`, { path: "/", transports: ["websocket"] })
  await new Promise((res) => s.on("connect", res))
  await new Promise((res) => s.emit("chan:join", { channel: "security" }, res))
  let seen = 0, wake = null
  s.on("chan:msg", (m) => { if (m.event === "sec:capture") { seen++; wake?.() } })
  const t0 = performance.now()
  for (let i = 0; i < n; i++) {
    const before = seen
    s.emit("chan:msg", { channel: "security", event: "sec:capture-get", args: [{}] })
    while (seen <= before) await new Promise((res) => { wake = res })
  }
  const ms = performance.now() - t0
  s.disconnect()
  return ms
}
const secNwMs = await benchSecNexusWire(N)
const secUniMs = await benchSecUnified(N)
console.log(`قياس security محلي loopback ${N} capture-get متسلسلة: NexusWire ‏${secNwMs.toFixed(1)}ms ` +
  `(${(secNwMs / N).toFixed(3)}ms/رسالة) مقابل قناة موحدة socket.io ‏${secUniMs.toFixed(1)}ms ` +
  `(${(secUniMs / N).toFixed(3)}ms/رسالة) — محلي فقط، لا ادعاء جهاز أو شبكة`)
check("قياس مقارنة security اكتمل بالمسارين", secNwMs > 0 && secUniMs > 0)

sc.ws.close(); sp.ws.close(); su.ws.close(); secBridge.close(); secHttp.close()

rm.ws.close(); remoteBridge.close(); remoteHttp.close()
md.ws.close(); mediaBridge.close(); mediaHttp.close()
pd.ws.close(); prodBridge.close(); prodHttp.close()
cm.ws.close(); commsBridge.close(); commsHttp.close(); c.ws.close(); a.ws.close(); bridge.close(); bridgeHttp.close(); autoBridge.close(); autoHttp.close()
console.log(`\nnexuswire-verify: ${pass} ناجح، ${fail} فاشل`)
process.exit(fail ? 1 : 0)
