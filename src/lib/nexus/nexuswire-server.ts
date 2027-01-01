// NexusLink — خادم NexusWire §52: WebSocket خام + بروتوكول خاص
// ============================================================
// إيقاف افتراضي: لا يستمع إلا بـ NEXUS_NEXUSWIRE=1. منفذ loopback
// 3017 خلف البوابة :81 (?XTransformPort=3017) ورمز الاقتران عندها
// كما القناة الموحدة. المصافحة X25519 مؤقت + HKDF + AES-256-GCM
// لكل إطار بعد welcome؛ الاستئناف بإثبات HMAC بمفتاح الجلسة وإعادة
// إرسال ما لم يُؤكَّد. القنوات المنطقية تُرحَّل داخليًا إلى جسورها
// socket.io على loopback — الهجرة قناةً قناة، والقديم يعمل حرفيًا.
// أول قناة مهاجرة: guard في الواجهة خلف مفتاح محلي مغلق افتراضيًا.
// guard وautomation مسجلتان في سجل المعالجات (bridge-hub): تُرفقان
// مباشرة بلا اتصال socket.io داخلي، وبقية القنوات ترحيل كما كان.
import { createServer, type IncomingMessage } from "http"
import { createHash, createHmac, createCipheriv, createDecipheriv, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, timingSafeEqual, type KeyObject } from "crypto"
import type { Socket } from "net"
import { io as ioClient } from "socket.io-client"
import { isLocalSocket, originAllowed, realClientIp } from "./socket-security"
import { channelByName, channelPort } from "./unified-channel-core"
import { joinPolicyError } from "./unified-channel"
import { directHubFor } from "./bridge-hub"
import {
  NW_TYPE, NW_FLAG_ACK_REQ, NW_FLAG_ENCRYPTED, NW_CONTROL, NW_HEADER_BYTES,
  NW_MAX_PAYLOAD, NW_RESUME_TTL_MS, NwRateBucket, NwSessionCore,
  nwChannelById, nwChannelByName, nwDecode, nwDecodeJson, nwDecodeMsg,
  nwEncode, nwEncodeJson, nwEncodeMsg, nwHeader, nwSessionIdHex, type NwFrame,
} from "./nexuswire-core"

const PORT = Number(process.env.NEXUS_NEXUSWIRE_PORT) || 3017
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
const g = globalThis as unknown as { __nexusWireBooted?: boolean }

interface Joined {
  /** إرسال للجسر: مباشر لسجل معالجاته أو ترحيل socket.io لغير المهاجر */
  emit(event: string, args: unknown[], ack?: (...res: unknown[]) => void): void
  close(): void
  inBucket: NwRateBucket
  outBucket: NwRateBucket
}
interface Session {
  core: NwSessionCore
  key: Buffer
  joined: Map<string, Joined>
  ws: Socket | null
  clientIp: string
  local: boolean
  expiresAt: number
  tamper: number
}
const sessions = new Map<string, Session>()

export function nexusWireStatus() {
  return {
    enabled: process.env.NEXUS_NEXUSWIRE === "1",
    booted: !!g.__nexusWireBooted, port: PORT, sessions: sessions.size,
  }
}

// ── تشفير إطار: IV عشوائي 12 + AES-256-GCM، AAD هو الترويسة ──
function seal(s: Session, type: NwFrame["type"], channelId: number, flags: number,
  seq: number, ack: number, plain: Uint8Array): Uint8Array {
  const iv = randomBytes(12)
  const header = nwHeader(type, channelId, flags | NW_FLAG_ENCRYPTED, seq, ack,
    s.core.sessionId, iv.length + plain.length + 16)
  const cipher = createCipheriv("aes-256-gcm", s.key, iv)
  cipher.setAAD(header)
  const ct = cipher.update(plain)
  const fin = cipher.final()
  const out = Buffer.allocUnsafe(NW_HEADER_BYTES + 12 + ct.length + fin.length + 16)
  out.set(header, 0)
  out.set(iv, NW_HEADER_BYTES)
  out.set(ct, NW_HEADER_BYTES + 12)
  out.set(fin, NW_HEADER_BYTES + 12 + ct.length)
  out.set(cipher.getAuthTag(), out.length - 16)
  return out
}

function open(s: Session, raw: Uint8Array): NwFrame | null {
  const f = nwDecode(raw)
  if (typeof f === "string") return null
  if (!(f.flags & NW_FLAG_ENCRYPTED)) return null
  if (f.payload.length < 28) return null
  try {
    const iv = f.payload.subarray(0, 12)
    const ct = f.payload.subarray(12, f.payload.length - 16)
    const tag = f.payload.subarray(f.payload.length - 16)
    const decipher = createDecipheriv("aes-256-gcm", s.key, iv)
    decipher.setAAD(raw.subarray(0, NW_HEADER_BYTES))
    decipher.setAuthTag(tag)
    const body = decipher.update(ct)
    const fin = decipher.final()
    const plain = fin.length ? Buffer.concat([body, fin]) : body
    return { ...f, payload: plain }
  } catch {
    return null
  }
}

// ── WebSocket خام RFC 6455: ترقية + إطارات مقنّعة من العميل ──
function wsSend(ws: Socket, data: Uint8Array) {
  const len = data.length
  const headLen = len < 126 ? 2 : len < 65536 ? 4 : 10
  const frame = Buffer.allocUnsafe(headLen + len)
  frame[0] = 0x82
  if (headLen === 2) frame[1] = len
  else if (headLen === 4) { frame[1] = 126; frame.writeUInt16BE(len, 2) }
  else { frame[1] = 127; frame.writeBigUInt64BE(BigInt(len), 2) }
  frame.set(data, headLen)
  ws.write(frame)
}

function wsParser(onMessage: (d: Buffer) => void, onClose: () => void, ws: Socket) {
  let buf: Buffer = Buffer.alloc(0)
  let frag: Buffer[] = []
  let fragBytes = 0
  return (chunk: Buffer) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
    for (;;) {
      if (buf.length < 2) return
      const fin = (buf[0] & 0x80) !== 0
      const op = buf[0] & 0x0f
      const masked = (buf[1] & 0x80) !== 0
      let len = buf[1] & 0x7f
      let off = 2
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4 }
      else if (len === 127) {
        if (buf.length < 10) return
        const big = buf.readBigUInt64BE(2)
        if (big > BigInt(NW_MAX_PAYLOAD + 65_536)) { ws.destroy(); return }
        len = Number(big); off = 10
      }
      if (!masked) { ws.destroy(); return } // RFC: إطار عميل بلا قناع = إغلاق
      if (buf.length < off + 4 + len) return
      const mask = buf.subarray(off, off + 4)
      const payload = buf.subarray(off + 4, off + 4 + len)
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3]
      buf = buf.subarray(off + 4 + len)
      if (op === 8) { onClose(); ws.end(); return }
      if (op === 9) { // ping → pong بنفس الحمولة
        const head = Buffer.from([0x8a, Math.min(payload.length, 125)])
        ws.write(Buffer.concat([head, payload.subarray(0, 125)]))
        continue
      }
      if (op === 10) continue
      if (op !== 0 && op !== 2) { ws.destroy(); return } // ثنائي فقط
      frag.push(payload); fragBytes += payload.length
      if (fragBytes > NW_MAX_PAYLOAD + 65_536) { ws.destroy(); return }
      if (fin) {
        const msg = frag.length === 1 ? frag[0] : Buffer.concat(frag)
        frag = []; fragBytes = 0
        onMessage(msg)
      }
    }
  }
}

function deriveKey(shared: Buffer, clientNonce: Buffer, serverNonce: Buffer): Buffer {
  return Buffer.from(hkdfSync("sha256", shared,
    Buffer.concat([clientNonce, serverNonce]), "nexuswire-v1", 32))
}

export function ensureNexusWire() {
  if (process.env.NEXUS_NEXUSWIRE !== "1") return nexusWireStatus()
  if (g.__nexusWireBooted) return nexusWireStatus()
  g.__nexusWireBooted = true
  const httpServer = createServer((_req, res) => {
    res.writeHead(426, { "content-type": "application/json" })
    res.end(JSON.stringify({ ok: false, error: "websocket-required", protocol: "nexuswire/1" }))
  })

  httpServer.on("upgrade", (req: IncomingMessage, ws: Socket) => {
    // §62: نفس حارس Origin في جسور socket.io — بدونه صفحة عامة
    // تفتح WebSocket إلى loopback/البوابة وتقود القنوات. الأصلي
    // بلا Origin يمر كما في الجسور، والواجهة من أصل خاص تمر.
    if (!originAllowed(req.headers.origin)) { ws.destroy(); return }
    const key = req.headers["sec-websocket-key"]
    if (typeof key !== "string" || !key) { ws.destroy(); return }
    const accept = createHash("sha1").update(key + WS_GUID).digest("base64")
    ws.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n" +
      `Connection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    ws.setNoDelay(true) // إطارات صغيرة متسلسلة: لا انتظار Nagle
    const handshake = { address: req.socket.remoteAddress, headers: req.headers }
    const clientIp = realClientIp(handshake)
    const local = isLocalSocket(handshake)
    let session: Session | null = null

    const sendPlain = (type: NwFrame["type"], payload: Uint8Array, sessionId: Uint8Array) =>
      wsSend(ws, nwEncode({ type, channelId: NW_CONTROL, flags: 0, seq: 0, ack: 0, sessionId, payload }))
    const sendSealed = (s: Session, type: NwFrame["type"], channelId: number,
      flags: number, seq: number, ack: number, plain: Uint8Array) => {
      if (s.ws && !s.ws.destroyed) wsSend(s.ws, seal(s, type, channelId, flags, seq, ack, plain))
    }
    const sendError = (s: Session, channelId: number, error: string) =>
      sendSealed(s, NW_TYPE.error, channelId, 0, 0, 0, nwEncodeJson({ error }))

    // §62: دوّار join/leave يفتح اتصال جسر داخليًا كل مرة بلا حد —
    // دلو انضمام لكل اتصال (30 اندفاعًا، 2/ثانية) فوق حاجة الواجهة.
    const joinBucket = new NwRateBucket(2, 30)
    const joinChannel = (s: Session, name: string) => {
      if (!s.joined.has(name) && !joinBucket.take()) {
        return sendError(s, NW_CONTROL, "rate-limited")
      }
      const def = nwChannelByName(name)
      const bridge = channelByName(name)
      if (!def || !bridge) return sendError(s, NW_CONTROL, "unknown-channel")
      const policy = joinPolicyError(bridge, s.local)
      if (policy) return sendError(s, def.id, policy)
      if (s.joined.has(name)) {
        return sendSealed(s, NW_TYPE.joined, def.id, 0, 0, 0, nwEncodeJson({ channel: name, already: true }))
      }
      const entry: Joined = {
        emit: () => {},
        close: () => {},
        inBucket: new NwRateBucket(def.ratePerSec, def.burst),
        outBucket: new NwRateBucket(def.ratePerSec * 4, def.burst * 4),
      }
      s.joined.set(name, entry)
      const outbound = (event: string, args: unknown[]) => {
        let payload: Uint8Array
        try { payload = nwEncodeMsg(event, args) } catch { return }
        if (payload.length > def.maxBytes || !entry.outBucket.take()) return
        const seq = s.core.nextSeq(def.id)
        const frame = seal(s, NW_TYPE.msg, def.id, 0, seq, 0, payload)
        s.core.trackOutbound(def.id, seq, frame)
        if (s.ws && !s.ws.destroyed) wsSend(s.ws, frame)
      }
      const direct = directHubFor(name)
      if (direct) {
        // ترحيل مباشر لسجل معالجات الجسر — بلا قفزة socket.io داخلية.
        // handshake بعنوان العميل الحقيقي كما حسمته البوابة، فدلالات
        // ثقة الجسر (pcOnly) وسياسة الحجب أعلاه كما هي حرفيًا.
        const handle = direct.attachDirect({
          id: `nw:${nwSessionIdHex(s.core.sessionId)}:${name}`,
          handshake: { address: s.clientIp, headers: {} },
          onOutbound: outbound,
        })
        entry.emit = (event, args, ack) => handle.dispatch(event, args, ack)
        entry.close = () => handle.disconnect()
        sendSealed(s, NW_TYPE.joined, def.id, 0, 0, 0, nwEncodeJson({ channel: name, direct: true }))
        return
      }
      const inner = ioClient(`http://127.0.0.1:${channelPort(bridge)}`, {
        path: "/", transports: ["websocket", "polling"], reconnection: false,
        timeout: 5000, extraHeaders: { "x-gw-client-ip": s.clientIp },
      })
      entry.emit = (event, args, ack) => {
        if (ack) inner.emit(event, ...args, ack)
        else inner.emit(event, ...args)
      }
      entry.close = () => inner.disconnect()
      inner.onAny((event: string, ...args: unknown[]) => outbound(event, args))
      inner.on("connect", () =>
        sendSealed(s, NW_TYPE.joined, def.id, 0, 0, 0, nwEncodeJson({ channel: name })))
      inner.on("connect_error", () => {
        s.joined.delete(name)
        sendError(s, def.id, "bridge-unreachable")
      })
      inner.on("disconnect", () => {
        if (s.joined.get(name) === entry) s.joined.delete(name)
        sendError(s, def.id, "bridge-closed")
      })
    }

    const onFrame = (raw: Buffer) => {
      // قبل الجلسة: hello واحد فقط، نص صريح بمفتاح عام مؤقت
      if (!session) {
        const f = nwDecode(raw)
        if (typeof f === "string" || f.type !== NW_TYPE.hello) { ws.destroy(); return }
        const hello = nwDecodeJson(f.payload)
        const pub = typeof hello?.pub === "string" ? Buffer.from(hello.pub, "base64") : null
        const nonce = typeof hello?.nonce === "string" ? Buffer.from(hello.nonce, "base64") : null
        if (!pub || pub.length !== 32 || !nonce || nonce.length !== 16) { ws.destroy(); return }
        const resume = hello?.resume as { session?: unknown; proof?: unknown; ack?: unknown } | undefined
        if (resume && typeof resume.session === "string") {
          const old = sessions.get(resume.session)
          const proof = typeof resume.proof === "string" ? Buffer.from(resume.proof, "base64") : null
          const expect = old
            ? createHmac("sha256", old.key).update(`resume:${resume.session}:`).update(nonce).digest()
            : null
          if (!old || !proof || !expect || proof.length !== expect.length ||
              !timingSafeEqual(proof, expect) || Date.now() > old.expiresAt) {
            sendPlain(NW_TYPE.error, nwEncodeJson({ error: "resume-rejected" }), new Uint8Array(8))
            ws.end(); return
          }
          session = old
          // §62: الاتصال القديم يُغلق — بقاؤه حيًا يعني جلستين
          // بمعالجين على مفتاح واحد بعد الاستئناف.
          if (session.ws && session.ws !== ws) session.ws.destroy()
          session.ws = ws
          session.clientIp = clientIp
          session.local = local
          session.expiresAt = Date.now() + NW_RESUME_TTL_MS
          sendPlain(NW_TYPE.welcome, nwEncodeJson({
            session: resume.session, resumed: true, channels: [...session.joined.keys()],
          }), session.core.sessionId)
          const ackMap = new Map<number, number>()
          if (resume.ack && typeof resume.ack === "object") {
            for (const [k, v] of Object.entries(resume.ack as Record<string, unknown>)) {
              if (Number.isInteger(v)) ackMap.set(Number(k), v as number)
            }
          }
          for (const frame of session.core.unackedFor(ackMap)) wsSend(ws, frame)
          return
        }
        // §62: سقف جلسات — hello بلا سقف يملأ الذاكرة بجلسات لا تنتهي
        // إلا بإغلاق الاتصال. 256 جلسة فوق حاجة واجهة وهاتف بكثير.
        if (sessions.size >= 256) { ws.destroy(); return }
        const pair = generateKeyPairSync("x25519")
        const pubRaw = (pair.publicKey.export({ format: "jwk" }) as { x: string }).x
        let shared: Buffer
        try {
          // مفتاح منخفض الرتبة (أصفار) يرمي في الاشتقاق — كان
          // استثناء غير ملتقط في معالج data يُسقط العملية كلها.
          shared = diffieHellman({ privateKey: pair.privateKey, publicKey: awaitImport(pub) })
        } catch { ws.destroy(); return }
        if (shared.every((b) => b === 0)) { ws.destroy(); return }
        const serverNonce = randomBytes(16)
        const sessionId = randomBytes(8)
        const derived = deriveKey(shared, nonce, serverNonce)
        shared.fill(0)
        session = {
          core: new NwSessionCore(sessionId),
          key: derived,
          joined: new Map(), ws, clientIp, local,
          expiresAt: Date.now() + NW_RESUME_TTL_MS, tamper: 0,
        }
        sessions.set(nwSessionIdHex(sessionId), session)
        sendPlain(NW_TYPE.welcome, nwEncodeJson({
          session: nwSessionIdHex(sessionId), resumed: false,
          pub: Buffer.from(pubRaw, "base64url").toString("base64"),
          nonce: serverNonce.toString("base64"),
        }), sessionId)
        return
      }

      const s = session
      s.expiresAt = Date.now() + NW_RESUME_TTL_MS
      const peek = nwDecode(raw)
      if (typeof peek !== "string" && peek.type === NW_TYPE.ping) {
        sendPlain(NW_TYPE.pong, new Uint8Array(0), s.core.sessionId)
        return
      }
      const f = open(s, raw)
      if (!f) { // عبث أو مفتاح خاطئ: عدّ، وثلاثة تُغلق الجلسة
        s.tamper++
        if (s.tamper >= 3) { destroySession(s); ws.destroy() }
        return
      }
      if (nwSessionIdHex(f.sessionId) !== nwSessionIdHex(s.core.sessionId)) {
        s.tamper++
        if (s.tamper >= 3) { destroySession(s); ws.destroy() }
        return
      }
      const def = nwChannelById(f.channelId)
      switch (f.type) {
        case NW_TYPE.join: {
          const body = nwDecodeJson(f.payload)
          if (typeof body?.channel === "string") joinChannel(s, body.channel)
          else sendError(s, NW_CONTROL, "bad-join")
          break
        }
        case NW_TYPE.leave: {
          const body = nwDecodeJson(f.payload)
          if (typeof body?.channel === "string") {
            s.joined.get(body.channel)?.close()
            s.joined.delete(body.channel)
          }
          break
        }
        case NW_TYPE.ack:
          if (def) s.core.onAck(def.id, f.ack)
          break
        case NW_TYPE.msg: {
          if (!def) return sendError(s, NW_CONTROL, "unknown-channel")
          if (f.ack) s.core.onAck(def.id, f.ack) // ack محمول من العميل
          const entry = s.joined.get(def.name)
          const reject = (error: string) => {
            sendError(s, def.id, error)
            if (f.flags & NW_FLAG_ACK_REQ) { // ack التطبيق لا يعلّق أبدًا
              const seq = s.core.nextSeq(def.id)
              sendSealed(s, NW_TYPE.msg, def.id, 0, seq, f.seq,
                nwEncodeMsg("$ack", [f.seq, [{ ok: false, error }]]))
            }
          }
          if (!entry) return reject("not-joined")
          if (f.payload.length > def.maxBytes) return reject("too-large")
          if (!entry.inBucket.take()) return reject("rate-limited")
          const verdict = s.core.acceptInbound(def.id, f.seq)
          if (verdict !== "ok") { // مكرر/معاد: ack فقط، لا تنفيذ ثانٍ
            sendSealed(s, NW_TYPE.ack, def.id, 0, 0, f.seq, new Uint8Array(0))
            return
          }
          const msg = nwDecodeMsg(f.payload)
          if (!msg) return sendError(s, def.id, "bad-event")
          // ack النقل محمول على إطار $ack عند طلب ack تطبيق؛ بلا طلب يُرسل وحده
          if (!(f.flags & NW_FLAG_ACK_REQ)) {
            sendSealed(s, NW_TYPE.ack, def.id, 0, 0, f.seq, new Uint8Array(0))
          }
          if (f.flags & NW_FLAG_ACK_REQ) {
            entry.emit(msg.event, msg.args, (...res: unknown[]) => {
              const seq = s.core.nextSeq(def.id)
              const frame = seal(s, NW_TYPE.msg, def.id, 0, seq, f.seq,
                nwEncodeMsg("$ack", [f.seq, res]))
              s.core.trackOutbound(def.id, seq, frame)
              if (s.ws && !s.ws.destroyed) wsSend(s.ws, frame)
            })
          } else {
            entry.emit(msg.event, msg.args)
          }
          break
        }
        case NW_TYPE.close:
          destroySession(s)
          ws.end()
          break
        default:
          sendError(s, f.channelId, "bad-type")
      }
    }

    const destroySession = (s: Session) => {
      for (const e of s.joined.values()) e.close()
      s.joined.clear()
      s.key.fill(0)
      sessions.delete(nwSessionIdHex(s.core.sessionId))
      if (session === s) session = null
    }

    ws.on("data", wsParser(onFrame, () => { /* إغلاق WS: الجلسة تعيش للاستئناف */ }, ws))
    ws.on("close", () => {
      if (session && session.ws === ws) {
        session.ws = null
        session.expiresAt = Date.now() + NW_RESUME_TTL_MS
        const s = session
        setTimeout(() => {
          if (!s.ws && Date.now() > s.expiresAt) destroySession(s)
        }, NW_RESUME_TTL_MS + 1000).unref?.()
      }
    })
    ws.on("error", () => { /* close يلي */ })
  })

  httpServer.listen(PORT, process.env.BRIDGE_HOST || "127.0.0.1", () =>
    console.log(`[nexuswire] بروتوكول خاص على ${PORT} (إيقاف افتراضي، مفعّل بالبيئة)`))
  httpServer.on("error", (e) => console.error("[nexuswire] listen failed:", e.message))
  return nexusWireStatus()
}

// استيراد مفتاح X25519 خام 32 بايت عبر JWK
import { createPublicKey } from "crypto"
function awaitImport(raw32: Buffer): KeyObject {
  return createPublicKey({
    key: { kty: "OKP", crv: "X25519", x: raw32.toString("base64url") },
    format: "jwk",
  })
}
