// SPDX-License-Identifier: MIT
// NexusLink SDK — عميل NexusWire §52/§55 (منصة لا تطبيق)
// ============================================================
// صفر اعتماد: node:crypto + WebSocket القياسي في Node 22+.
// مرآة بروتوكول docs/nexuswire.md حرفيًا: إطار ثنائي 26 بايت،
// مصافحة X25519 مؤقتة، HKDF-SHA256، AES-256-GCM لكل إطار
// والترويسة AAD. البدائيات قياسية؛ البروتوكول للمشروع.
// محلي حصرًا كسائر SDK: لا عنوان خارج loopback، والخادم نفسه
// إيقاف افتراضي (NEXUS_NEXUSWIRE=1) فالاتصال قرار صريح.
// الاستئناف وإعادة الإرسال في عميل الواجهة؛ هنا جلسة واحدة
// صريحة: connect ثم join ثم emit/on ثم close.

import {
  createCipheriv, createDecipheriv, createPublicKey, diffieHellman,
  generateKeyPairSync, hkdfSync, randomBytes,
} from "node:crypto"

export const NW_CHANNELS = Object.freeze({
  comms: 1, remote: 2, media: 3, guard: 4,
  prod: 5, automation: 6, security: 7,
})
const TYPE = { hello: 1, welcome: 2, msg: 4, ack: 5, ping: 6, pong: 7,
  error: 8, close: 9, join: 10, joined: 11, leave: 12 }
const HEADER = 26
const MAX_PAYLOAD = 4_600_000
const LOCAL_RE = /^(ws:\/\/)?(127\.0\.0\.1|\[::1\]|localhost)(:\d+)?\/?$/i

export class NexusWireError extends Error {
  constructor(message) { super(message); this.name = "NexusWireError" }
}

function header(type, channelId, flags, seq, ack, sessionId, payloadLen) {
  if (payloadLen > MAX_PAYLOAD) throw new NexusWireError("nexuswire: payload too large")
  const out = Buffer.alloc(HEADER)
  out[0] = 0x4e; out[1] = 0x57; out[2] = 1; out[3] = type
  out[4] = channelId; out[5] = flags & 0xff
  out.writeUInt32BE(seq >>> 0, 6)
  out.writeUInt32BE(ack >>> 0, 10)
  Buffer.from(sessionId).copy(out, 14)
  out.writeUInt32BE(payloadLen, 22)
  return out
}

function decode(raw) {
  if (raw.length < HEADER) return null
  if (raw[0] !== 0x4e || raw[1] !== 0x57 || raw[2] !== 1) return null
  const len = raw.readUInt32BE(22)
  if (len > MAX_PAYLOAD || raw.length !== HEADER + len) return null
  return {
    type: raw[3], channelId: raw[4], flags: raw[5],
    seq: raw.readUInt32BE(6), ack: raw.readUInt32BE(10),
    payload: raw.subarray(HEADER),
  }
}

function encodeMsg(event, args) {
  const ev = Buffer.from(event || "", "utf8")
  // NexusWire v1: حد 128 بايت UTF-8 (حقل u8)، لا 128 محرفًا
  if (!event || ev.length > 128 || event.startsWith("chan:") ||
      event.startsWith("nw:") || event === "$ack")
    throw new NexusWireError(`nexuswire: bad event ${event}`)
  if (!Array.isArray(args) || args.length > 8)
    throw new NexusWireError("nexuswire: args must be an array of at most 8")
  const body = Buffer.from(JSON.stringify(args), "utf8")
  return Buffer.concat([Buffer.from([ev.length]), ev, body])
}

function decodeMsg(payload) {
  if (payload.length < 2) return null
  const evLen = payload[0]
  if (evLen === 0 || evLen > 128 || payload.length < 1 + evLen) return null
  try {
    const event = payload.subarray(1, 1 + evLen).toString("utf8")
    const args = JSON.parse(payload.subarray(1 + evLen).toString("utf8"))
    if (!Array.isArray(args) || args.length > 8) return null
    return { event, args }
  } catch { return null }
}

const jsonBytes = (v) => Buffer.from(JSON.stringify(v), "utf8")
const parseJson = (b) => { try { return JSON.parse(b.toString("utf8")) } catch { return null } }

/**
 * عميل NexusWire محلي. مثال:
 *   const wire = new NexusWireClient({ port: 3017 })
 *   await wire.connect()
 *   await wire.join("guard")
 *   wire.on("guard", "guard:hello", (d) => console.log(d))
 *   const reply = await wire.emit("guard", "guard:ping", [{}])
 *   wire.close()
 * emit بلا ack يرجع seq؛ وبack افتراضيًا ينتظر رد التطبيق
 * أو يرمي NexusWireError عند المهلة. لا إعادة اتصال صامتة.
 */
export class NexusWireClient {
  constructor({ port = 3017, url, timeoutMs = 10_000 } = {}) {
    const base = url || `ws://127.0.0.1:${port}`
    if (!LOCAL_RE.test(base))
      throw new NexusWireError(`NexusWire SDK محلي حصرًا — رفض العنوان: ${base}`)
    if (typeof WebSocket === "undefined")
      throw new NexusWireError("NexusWire SDK يحتاج WebSocket قياسيًا (Node 22+)")
    this.url = base.replace(/\/$/, "") + "/"
    const t = Number(timeoutMs)
    this.timeoutMs = Number.isFinite(t) && t > 0 && t <= 120_000 ? Math.floor(t) : 10_000
    this.handlers = new Map() // "channelId:event" -> Set<fn>
    this.pendingAcks = new Map() // seq -> {resolve, reject, timer}
    this.outSeq = new Map()
    this.seen = new Map() // channelId -> Set<seq> (نافذة تكرار)
    this.pendingAck = new Map() // channelId -> أعلى seq وارد
    this.joined = new Set()
    this.ws = null
    this.key = null
    this.sessionId = null
    this.sessionHex = null
    this.closed = false
  }

  #channelId(channel) {
    const id = NW_CHANNELS[channel]
    if (!id) throw new NexusWireError(
      `قناة مجهولة: ${channel} — المعروف: ${Object.keys(NW_CHANNELS).join(", ")}`)
    return id
  }

  #wait(predicate, what) {
    return new Promise((resolve, reject) => {
      const started = Date.now()
      const iv = setInterval(() => {
        if (predicate()) { clearInterval(iv); resolve() }
        else if (this.closed) {
          clearInterval(iv)
          reject(new NexusWireError(`أُغلق الاتصال قبل ${what}`))
        } else if (Date.now() - started > this.timeoutMs) {
          clearInterval(iv)
          reject(new NexusWireError(`انتهت مهلة ${what} (${this.timeoutMs}ms)`))
        }
      }, 10)
      if (predicate()) { clearInterval(iv); resolve() }
    })
  }

  async connect() {
    if (this.ws) throw new NexusWireError("متصل أصلًا — close أولًا")
    const pair = generateKeyPairSync("x25519")
    const nonce = randomBytes(16)
    const pub = Buffer.from(pair.publicKey.export({ format: "jwk" }).x, "base64url")
    this.ws = new WebSocket(this.url)
    this.ws.binaryType = "arraybuffer"
    let welcomed = false
    let welcomeError = null
    this.ws.onmessage = (e) => {
      const raw = Buffer.from(e.data)
      const peek = decode(raw)
      if (!peek) return
      if (peek.type === TYPE.welcome) {
        const body = parseJson(peek.payload)
        if (!body?.session || !body?.pub || !body?.nonce) {
          welcomeError = "welcome ناقص"; return
        }
        // §62: welcome مشوّه من خادم مزيف كان يرمي غير ملتقط ويقتل
        // العملية — أطوال تُفحص والاشتقاق داخل try والسر يُصفَّر.
        try {
          const serverPub = Buffer.from(body.pub, "base64")
          const serverNonce = Buffer.from(body.nonce, "base64")
          const sid = Buffer.from(body.session, "hex")
          if (serverPub.length !== 32 || serverNonce.length !== 16 || sid.length !== 8) {
            welcomeError = "welcome بأطوال فاسدة"; return
          }
          const serverKey = createPublicKey({ key: { kty: "OKP", crv: "X25519",
            x: serverPub.toString("base64url") }, format: "jwk" })
          const shared = diffieHellman({ privateKey: pair.privateKey, publicKey: serverKey })
          this.key = Buffer.from(hkdfSync("sha256", shared,
            Buffer.concat([nonce, serverNonce]), "nexuswire-v1", 32))
          shared.fill(0)
          this.sessionHex = body.session
          this.sessionId = sid
        } catch {
          welcomeError = "welcome غير صالح"; return
        }
        welcomed = true
        return
      }
      this.#onSealed(raw, peek)
    }
    this.ws.onclose = () => {
      this.closed = true
      for (const p of this.pendingAcks.values()) {
        clearTimeout(p.timer)
        p.reject(new NexusWireError("أُغلق الاتصال قبل رد ack"))
      }
      this.pendingAcks.clear()
      this.key?.fill(0); this.key = null
    }
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() =>
        reject(new NexusWireError(
          `لا اتصال بـNexusWire (${this.url}) — الخادم إيقاف افتراضي، فعّله بـNEXUS_NEXUSWIRE=1`)),
        this.timeoutMs)
      this.ws.onopen = () => { clearTimeout(timer); resolve() }
      this.ws.onerror = () => {
        clearTimeout(timer)
        reject(new NexusWireError(
          `لا اتصال بـNexusWire (${this.url}) — الخادم إيقاف افتراضي، فعّله بـNEXUS_NEXUSWIRE=1`))
      }
    })
    const hello = jsonBytes({ pub: pub.toString("base64"), nonce: nonce.toString("base64") })
    this.ws.send(Buffer.concat([
      header(TYPE.hello, 0, 0, 0, 0, new Uint8Array(8), hello.length), hello]))
    await this.#wait(() => welcomed || welcomeError, "welcome")
    if (welcomeError) throw new NexusWireError(welcomeError)
    return { session: this.sessionHex }
  }

  #seal(type, channelId, flags, seq, ack, plain) {
    const iv = randomBytes(12)
    const head = header(type, channelId, flags | 2, seq, ack,
      this.sessionId, iv.length + plain.length + 16)
    const cipher = createCipheriv("aes-256-gcm", this.key, iv)
    cipher.setAAD(head)
    return Buffer.concat([head, iv, cipher.update(plain), cipher.final(),
      cipher.getAuthTag()])
  }

  #sendSealed(type, channelId, flags, seq, ack, plain) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.key)
      throw new NexusWireError("غير متصل — connect أولًا")
    this.ws.send(this.#seal(type, channelId, flags, seq, ack, plain))
  }

  #onSealed(raw, peek) {
    if (peek.type === TYPE.pong) { this.pongAt = Date.now(); return }
    if (!(peek.flags & 2) || !this.key) {
      if (peek.type === TYPE.error)
        this.lastError = parseJson(peek.payload)?.error ?? "error"
      return
    }
    let plain
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.key,
        peek.payload.subarray(0, 12))
      decipher.setAAD(raw.subarray(0, HEADER))
      decipher.setAuthTag(peek.payload.subarray(peek.payload.length - 16))
      plain = Buffer.concat([
        decipher.update(peek.payload.subarray(12, peek.payload.length - 16)),
        decipher.final()])
    } catch {
      // عبث أو مفتاح خاطئ: إسقاط صامت كما البروتوكول، لا تنفيذ
      this.tamperDropped = (this.tamperDropped ?? 0) + 1
      return
    }
    if (peek.type === TYPE.joined) {
      const body = parseJson(plain)
      if (body?.channel) this.joined.add(body.channel)
      return
    }
    if (peek.type === TYPE.error) {
      this.lastError = parseJson(plain)?.error ?? "error"
      return
    }
    if (peek.type === TYPE.pong) { this.pongAt = Date.now(); return }
    if (peek.type !== TYPE.msg) return
    // تكرار وارد: ack فقط بلا تنفيذ ثانٍ
    let seen = this.seen.get(peek.channelId)
    if (!seen) { seen = new Set(); this.seen.set(peek.channelId, seen) }
    const duplicate = seen.has(peek.seq)
    if (!duplicate) {
      seen.add(peek.seq)
      if (seen.size > 1024) seen.delete(seen.values().next().value)
    }
    const prev = this.pendingAck.get(peek.channelId) ?? 0
    if (peek.seq > prev) {
      this.pendingAck.set(peek.channelId, peek.seq)
      queueMicrotask(() => {
        const ack = this.pendingAck.get(peek.channelId) ?? 0
        if (!ack) return
        this.pendingAck.set(peek.channelId, 0)
        try { this.#sendSealed(TYPE.ack, peek.channelId, 0, 0, ack, Buffer.alloc(0)) }
        catch { /* إغلاق يعالج في onclose */ }
      })
    }
    if (duplicate) return
    const msg = decodeMsg(plain)
    if (!msg) return
    if (msg.event === "$ack") {
      const pending = this.pendingAcks.get(msg.args[0])
      if (pending) {
        this.pendingAcks.delete(msg.args[0])
        clearTimeout(pending.timer)
        const res = msg.args[1]
        pending.resolve(Array.isArray(res) && res.length === 1 ? res[0] : res)
      }
      return
    }
    const set = this.handlers.get(`${peek.channelId}:${msg.event}`)
    if (set) for (const fn of [...set]) fn(...msg.args)
  }

  async join(channel) {
    this.#channelId(channel)
    this.#sendSealed(TYPE.join, 0, 0, 0, 0, jsonBytes({ channel }))
    await this.#wait(() => this.joined.has(channel), `انضمام ${channel}`)
    return channel
  }

  on(channel, event, fn) {
    const id = this.#channelId(channel)
    const key = `${id}:${event}`
    if (!this.handlers.has(key)) this.handlers.set(key, new Set())
    this.handlers.get(key).add(fn)
    return () => this.handlers.get(key)?.delete(fn)
  }

  /** emit بقناة منضمة. ack=true (افتراضي) ينتظر رد التطبيق. */
  async emit(channel, event, args = [], { ack = true } = {}) {
    const id = this.#channelId(channel)
    if (!this.joined.has(channel))
      throw new NexusWireError(`القناة ${channel} غير منضمة — join أولًا`)
    const seq = (this.outSeq.get(id) ?? 0) + 1
    this.outSeq.set(id, seq)
    const carried = this.pendingAck.get(id) ?? 0
    if (carried) this.pendingAck.set(id, 0)
    const plain = encodeMsg(event, args)
    if (!ack) {
      this.#sendSealed(TYPE.msg, id, 0, seq, carried, plain)
      return seq
    }
    const reply = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingAcks.delete(seq)
        reject(new NexusWireError(
          `انتهت مهلة ack لحدث ${event} (${this.timeoutMs}ms)`))
      }, this.timeoutMs)
      this.pendingAcks.set(seq, { resolve, reject, timer })
    })
    this.#sendSealed(TYPE.msg, id, 1, seq, carried, plain)
    return reply
  }

  async ping(channel) {
    const id = this.#channelId(channel)
    this.pongAt = 0
    const started = Date.now()
    this.#sendSealed(TYPE.ping, id, 0, 0, 0, Buffer.alloc(0))
    await this.#wait(() => this.pongAt > 0, "pong")
    return Date.now() - started
  }

  close() {
    try { this.ws?.close() } catch { /* مغلق أصلًا */ }
    this.ws = null
    this.closed = true
  }
}

export default NexusWireClient
