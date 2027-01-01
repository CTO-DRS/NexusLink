"use client"
// NexusLink — عميل NexusWire §52 للواجهة: guard وautomation وcomms وprod وmedia وremote وsecurity
// ============================================================
// إيقاف افتراضي: لا يُستعمل إلا بمفتاح محلي
// localStorage["nexuslink.nexuswire.<channel>"]="1" وخادم مفعّل
// NEXUS_NEXUSWIRE=1؛ غير ذلك قناة socket.io الموحدة كما هي.
// مصافحة X25519 عبر WebCrypto + HKDF + AES-256-GCM لكل إطار؛
// متصفح بلا X25519 يرفض صراحة connect_error، لا هبوط صامت لنص صريح.
// دلالات ChannelSocket محفوظة: طابور قبل الجاهزية، ack، once،
// connect/disconnect، وإعادة اتصال باستئناف جلسة وإعادة ما لم يُؤكَّد.
import {
  NW_TYPE, NW_FLAG_ACK_REQ, NW_FLAG_ENCRYPTED, NW_CONTROL, NW_HEADER_BYTES,
  NwSessionCore, nwChannelByName, nwDecode, nwDecodeJson, nwDecodeMsg,
  nwEncode, nwEncodeJson, nwEncodeMsg, nwHeader,
} from "./nexus/nexuswire-core"
import type { ChannelSocket } from "./unified-socket"

type Handler = (...args: never[]) => void
type Ack = (...args: unknown[]) => void
const LIFECYCLE = new Set(["connect", "disconnect", "connect_error"])
const QUEUE_CAP = 512
const MAX_ATTEMPTS = 30

export type NexusWireChannel = "guard" | "automation" | "comms" | "prod" | "media" | "remote" | "security"

export function nexusWireEnabled(channel: NexusWireChannel): boolean {
  try {
    return globalThis.localStorage?.getItem(`nexuslink.nexuswire.${channel}`) === "1"
  } catch {
    return false
  }
}

export function nexusWireGuardEnabled(): boolean {
  return nexusWireEnabled("guard")
}

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b))
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

export function nexusWireChannelSocket(channel: NexusWireChannel): ChannelSocket {
  const def = nwChannelByName(channel)!
  const handlers = new Map<string, Set<Handler>>()
  const queue: { event: string; args: unknown[]; ack?: Ack }[] = []
  const pendingAcks = new Map<number, Ack>()
  let ws: WebSocket | null = null
  let core: NwSessionCore | null = null
  let key: CryptoKey | null = null
  let rawKey: Uint8Array | null = null
  let ready = false
  let open = true
  let attempts = 0
  let sendChain: Promise<void> = Promise.resolve()
  let pendingAck = 0
  let ackScheduled = false
  // ack تراكمي مجمّع: دفعة إطارات = إطار ack واحد، ويُحمل على
  // أول msg صادر قبل موعده فلا إطار إضافي أصلًا
  const scheduleAck = (seq: number) => {
    if (seq > pendingAck) pendingAck = seq
    if (ackScheduled) return
    ackScheduled = true
    queueMicrotask(() => {
      ackScheduled = false
      if (!pendingAck || !core) return
      const ack = pendingAck; pendingAck = 0
      core.noteAckSent(def.id, ack)
      sendSealed(NW_TYPE.ack, 0, 0, ack, new Uint8Array(0))
    })
  }

  const fire = (event: string, ...args: unknown[]) => {
    const set = handlers.get(event)
    if (set) for (const h of [...set]) (h as Ack)(...args)
  }

  async function seal(type: number, flags: number, seq: number, ack: number,
    plain: Uint8Array): Promise<Uint8Array> {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const header = nwHeader(type as never, def.id, flags | NW_FLAG_ENCRYPTED,
      seq, ack, core!.sessionId, iv.length + plain.length + 16)
    const ct = new Uint8Array(await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv as BufferSource, additionalData: header as BufferSource }, key!, plain as BufferSource))
    const out = new Uint8Array(header.length + iv.length + ct.length)
    out.set(header); out.set(iv, header.length); out.set(ct, header.length + iv.length)
    return out
  }

  function sendSealed(type: number, flags: number, seq: number, ack: number, plain: Uint8Array) {
    sendChain = sendChain.then(async () => {
      if (!ws || ws.readyState !== WebSocket.OPEN || !key || !core) return
      ws.send(await seal(type, flags, seq, ack, plain))
    }).catch(() => { /* انقطاع يعالج في onclose */ })
  }

  function sendMsg(event: string, args: unknown[], ack?: Ack) {
    if (!core) return
    const seq = core.nextSeq(def.id)
    if (ack) pendingAcks.set(seq, ack)
    const carriedAck = pendingAck; pendingAck = 0
    if (carriedAck) core.noteAckSent(def.id, carriedAck)
    const framePromise = seal(NW_TYPE.msg, ack ? NW_FLAG_ACK_REQ : 0, seq, carriedAck,
      nwEncodeMsg(event, args))
    sendChain = sendChain.then(async () => {
      const frame = await framePromise
      core!.trackOutbound(def.id, seq, frame)
      if (ws?.readyState === WebSocket.OPEN) ws.send(frame)
    }).catch(() => { /* استئناف يعيد الإرسال */ })
  }

  async function onMessage(data: ArrayBuffer) {
    const raw = new Uint8Array(data)
    const peek = nwDecode(raw)
    if (typeof peek === "string") return
    if (peek.type === NW_TYPE.welcome) {
      const body = nwDecodeJson(peek.payload)
      if (!body) return
      if (body.resumed === true && core && key) {
        // استئناف: المفتاح نفسه، إعادة ما لم يؤكده الخادم ضمنيًا بلا ack
        ready = true; attempts = 0
        sendSealed(NW_TYPE.join, 0, 0, 0, nwEncodeJson({ channel }))
        fire("connect")
        return
      }
      // جلسة جديدة: اشتقاق المفتاح من مفتاح الخادم المؤقت
      const serverPub = unb64(String(body.pub ?? ""))
      const serverNonce = unb64(String(body.nonce ?? ""))
      const sessionHex = String(body.session ?? "")
      if (serverPub.length !== 32 || serverNonce.length !== 16 || sessionHex.length !== 16) {
        fire("connect_error", new Error("nexuswire-bad-welcome"))
        return
      }
      const pair = (globalThis as { __nwPair?: CryptoKeyPair }).__nwPair!
      const clientNonce = (globalThis as { __nwNonce?: Uint8Array }).__nwNonce!
      const serverKey = await crypto.subtle.importKey(
        "raw", serverPub, { name: "X25519" }, false, [])
      const shared = await crypto.subtle.deriveBits(
        { name: "X25519", public: serverKey }, pair.privateKey, 256)
      const salt = new Uint8Array(32)
      salt.set(clientNonce); salt.set(serverNonce, 16)
      const hkdfKey = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveBits"])
      rawKey = new Uint8Array(await crypto.subtle.deriveBits(
        { name: "HKDF", hash: "SHA-256", salt, info: new TextEncoder().encode("nexuswire-v1") },
        hkdfKey, 256))
      key = await crypto.subtle.importKey("raw", rawKey as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"])
      core = new NwSessionCore(Uint8Array.from(
        sessionHex.match(/../g)!.map((h) => parseInt(h, 16))))
      sendSealed(NW_TYPE.join, 0, 0, 0, nwEncodeJson({ channel }))
      return
    }
    if (peek.type === NW_TYPE.pong) return
    if (!key || !core || !(peek.flags & NW_FLAG_ENCRYPTED)) {
      if (peek.type === NW_TYPE.error) {
        const body = nwDecodeJson(peek.payload)
        fire("connect_error", new Error(String(body?.error ?? "nexuswire-error")))
      }
      return
    }
    let plain: Uint8Array
    try {
      plain = new Uint8Array(await crypto.subtle.decrypt(
        {
          name: "AES-GCM", iv: peek.payload.subarray(0, 12) as BufferSource,
          additionalData: raw.subarray(0, NW_HEADER_BYTES) as BufferSource,
        }, key, peek.payload.subarray(12) as BufferSource))
    } catch {
      return // عبث: إسقاط صامت، الخادم يعدّ عنده
    }
    if (peek.type === NW_TYPE.joined) {
      ready = true; attempts = 0
      for (const q of queue.splice(0)) sendMsg(q.event, q.args, q.ack)
      fire("connect")
      return
    }
    if (peek.type === NW_TYPE.ack) {
      core.onAck(def.id, peek.ack)
      return
    }
    if (peek.type === NW_TYPE.error) {
      const body = nwDecodeJson(plain)
      fire("connect_error", new Error(String(body?.error ?? "nexuswire-error")))
      return
    }
    if (peek.type !== NW_TYPE.msg || peek.channelId !== def.id) return
    if (peek.ack) core.onAck(def.id, peek.ack) // ack نقل محمول على الرد
    if (core.acceptInbound(def.id, peek.seq) !== "ok") {
      scheduleAck(peek.seq)
      return
    }
    scheduleAck(peek.seq)
    const msg = nwDecodeMsg(plain)
    if (!msg) return
    if (msg.event === "$ack") {
      const [seq, res] = msg.args as [number, unknown[]]
      const ack = pendingAcks.get(seq)
      if (ack) { pendingAcks.delete(seq); ack(...(Array.isArray(res) ? res : [res])) }
      return
    }
    if (!LIFECYCLE.has(msg.event)) fire(msg.event, ...msg.args)
  }

  async function connect() {
    if (!open || ws) return
    let pair: CryptoKeyPair
    try {
      pair = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]) as CryptoKeyPair
    } catch {
      fire("connect_error", new Error("nexuswire-x25519-unavailable"))
      return
    }
    ;(globalThis as { __nwPair?: CryptoKeyPair }).__nwPair = pair
    const nonce = crypto.getRandomValues(new Uint8Array(16))
    ;(globalThis as { __nwNonce?: Uint8Array }).__nwNonce = nonce
    const pub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))
    const proto = location.protocol === "https:" ? "wss:" : "ws:"
    ws = new WebSocket(`${proto}//${location.host}/?XTransformPort=3017`)
    ws.binaryType = "arraybuffer"
    ws.onopen = async () => {
      const hello: Record<string, unknown> = { pub: b64(pub), nonce: b64(nonce) }
      if (core && rawKey) {
        const hmacKey = await crypto.subtle.importKey(
          "raw", rawKey as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
        const sessionHex = [...core.sessionId].map((b) => b.toString(16).padStart(2, "0")).join("")
        const proofInput = new Uint8Array([
          ...new TextEncoder().encode(`resume:${sessionHex}:`), ...nonce])
        const proof = new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, proofInput as BufferSource))
        const ack: Record<string, number> = {}
        for (const [ch, seq] of core.resumeState()) ack[String(ch)] = seq
        hello.resume = { session: sessionHex, proof: b64(proof), ack }
      }
      ws!.send(nwEncode({
        type: NW_TYPE.hello, channelId: NW_CONTROL, flags: 0, seq: 0, ack: 0,
        sessionId: new Uint8Array(8), payload: nwEncodeJson(hello),
      }))
    }
    ws.onmessage = (e) => { void onMessage(e.data as ArrayBuffer) }
    ws.onclose = () => {
      ws = null
      const wasReady = ready
      ready = false
      if (wasReady) fire("disconnect", "nexuswire-closed")
      if (open && attempts < MAX_ATTEMPTS) {
        attempts++
        setTimeout(() => { void connect() }, 1200)
      }
    }
    ws.onerror = () => fire("connect_error", new Error("nexuswire-ws-error"))
  }

  const facade: ChannelSocket = {
    on(event, handler) {
      if (!handlers.has(event)) handlers.set(event, new Set())
      handlers.get(event)?.add(handler)
      if (event === "connect" && ready) {
        queueMicrotask(() => { if (ready) (handler as Ack)() })
      }
      return facade
    },
    once(event, handler) {
      const wrapped = ((...args: never[]) => {
        facade.off(event, wrapped as Handler)
        ;(handler as Ack)(...args)
      }) as Handler
      return facade.on(event, wrapped)
    },
    off(event, handler) {
      if (!event) handlers.clear()
      else if (handler) handlers.get(event)?.delete(handler)
      else handlers.delete(event)
      return facade
    },
    emit(event, ...args) {
      const ack = typeof args[args.length - 1] === "function"
        ? (args.pop() as Ack) : undefined
      if (LIFECYCLE.has(event) || event.startsWith("chan:") || event.startsWith("nw:")) {
        ack?.({ ok: false, error: "reserved-event" })
        return facade
      }
      if (ready) sendMsg(event, args, ack)
      else if (queue.length < QUEUE_CAP) queue.push({ event, args, ack })
      else ack?.({ ok: false, error: "queue-full" })
      return facade
    },
    connect() {
      open = true
      void connect()
      return facade
    },
    disconnect() {
      open = false
      ready = false
      if (ws) {
        sendSealed(NW_TYPE.leave, 0, 0, 0, nwEncodeJson({ channel }))
        ws.close()
        ws = null
      }
      return facade
    },
    get connected() { return ready },
    get id() {
      return core ? [...core.sessionId].map((b) => b.toString(16).padStart(2, "0")).join("") : undefined
    },
  }
  void connect()
  return facade
}
