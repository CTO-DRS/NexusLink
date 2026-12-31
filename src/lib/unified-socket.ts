"use client"
// NexusLink — عميل القناة الموحدة للواجهة: اتصال خارجي واحد بدل سبعة
// ============================================================
// نفس أصل الواجهة عبر البوابة: /?XTransformPort=3012 ثم قنوات منطقية
// مسماة (comms/remote/media/guard/prod/automation/security).
// كل channelSocket() واجهة مستقلة بسجل معالجاتها: off()/disconnect()
// لواجهة لا يمس واجهات القناة نفسها (desktop-bridge والخطافات تتشارك
// القناة). الانضمام مرجعي العدّ: chan:leave عند مغادرة آخر واجهة.
// دلالات socket.io المحفوظة: emit قبل الجاهزية يُطابَق ويُرسل بعد
// نجاح chan:join، ack كوسيط أخير، once، connect عند كل (إعادة) انضمام
// ناجح، disconnect عند انقطاع النقل أو إغلاق الجسر الداخلي، وإعادة
// انضمام بتراجع حتى 30 محاولة كما كانت إعادة اتصال العملاء القدامى.
// المسارات القديمة ?XTransformPort=3003..3009 تبقى للهاتف حتى هجرته.
import { io, type Socket } from "socket.io-client"

export type ChannelName =
  | "comms" | "remote" | "media" | "guard" | "prod" | "automation" | "security"

type Handler = (...args: never[]) => void
type Ack = (...args: unknown[]) => void

export interface ChannelSocket {
  on(event: string, handler: Handler): ChannelSocket
  once(event: string, handler: Handler): ChannelSocket
  off(event?: string, handler?: Handler): ChannelSocket
  emit(event: string, ...args: unknown[]): ChannelSocket
  connect(): ChannelSocket
  disconnect(): ChannelSocket
  readonly connected: boolean
  readonly id: string | undefined
}

const LIFECYCLE = new Set(["connect", "disconnect", "connect_error"])
const MAX_JOIN_ATTEMPTS = 30
const JOIN_RETRY_MS = 1200
const QUEUE_CAP = 512

interface QueuedEmit {
  event: string
  args: unknown[]
  ack?: Ack
}

interface FacadeState {
  handlers: Map<string, Set<Handler>>
  open: boolean
}

interface ChannelState {
  name: ChannelName
  facades: Set<FacadeState>
  ready: boolean
  joining: boolean
  attempts: number
  retryTimer: ReturnType<typeof setTimeout> | null
  queue: QueuedEmit[]
}

let shared: Socket | null = null
const channels = new Map<ChannelName, ChannelState>()

function channelState(name: ChannelName): ChannelState {
  let ch = channels.get(name)
  if (!ch) {
    ch = {
      name, facades: new Set(), ready: false, joining: false,
      attempts: 0, retryTimer: null, queue: [],
    }
    channels.set(name, ch)
  }
  return ch
}

function fire(ch: ChannelState, event: string, ...args: unknown[]) {
  for (const facade of [...ch.facades]) {
    if (!facade.open) continue
    const set = facade.handlers.get(event)
    if (!set) continue
    for (const h of [...set]) (h as Ack)(...args)
  }
}

function sendNow(ch: ChannelState, q: QueuedEmit) {
  if (!shared) return
  const envelope = { channel: ch.name, event: q.event, args: q.args }
  if (q.ack) shared.emit("chan:msg", envelope, q.ack)
  else shared.emit("chan:msg", envelope)
}

function flushQueue(ch: ChannelState) {
  if (!shared || !ch.ready) return
  const pending = ch.queue.splice(0, ch.queue.length)
  for (const q of pending) sendNow(ch, q)
}

function scheduleRejoin(ch: ChannelState) {
  if (ch.retryTimer || ch.facades.size === 0) return
  if (ch.attempts >= MAX_JOIN_ATTEMPTS) return
  ch.retryTimer = setTimeout(() => {
    ch.retryTimer = null
    joinChannel(ch)
  }, JOIN_RETRY_MS)
}

function joinChannel(ch: ChannelState) {
  if (!shared?.connected || ch.ready || ch.joining || ch.facades.size === 0) return
  ch.joining = true
  ch.attempts += 1
  shared.emit("chan:join", { channel: ch.name }, (res: { ok?: boolean; error?: string }) => {
    ch.joining = false
    if (ch.facades.size === 0) return
    if (res?.ok) {
      ch.ready = true
      ch.attempts = 0
      flushQueue(ch)
      fire(ch, "connect")
    } else {
      // حجب سياسة أو جسر لا يُبلغ: لا قناة، ويُعلم العميل كما connect_error
      fire(ch, "connect_error", new Error(res?.error ?? "join-failed"))
      scheduleRejoin(ch)
    }
  })
}

function ensureShared(): Socket {
  if (shared) return shared
  // تجاوز عنوان للاختبار المحلي فقط — الإنتاج دائمًا عبر البوابة
  const url = (globalThis as { __NEXUS_UNIFIED_URL__?: string }).__NEXUS_UNIFIED_URL__
    ?? "/?XTransformPort=3012"
  const socket = io(url, {
    path: "/",
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: MAX_JOIN_ATTEMPTS,
    reconnectionDelay: JOIN_RETRY_MS,
    timeout: 10000,
  })
  socket.on("chan:msg", (m: { channel?: string; event?: string; args?: unknown[] }) => {
    if (!m?.channel || !m.event || LIFECYCLE.has(m.event)) return
    const ch = channels.get(m.channel as ChannelName)
    if (ch) fire(ch, m.event, ...(m.args ?? []))
  })
  socket.on("chan:closed", (m: { channel?: string }) => {
    const ch = m?.channel ? channels.get(m.channel as ChannelName) : undefined
    if (!ch || !ch.ready) return
    ch.ready = false
    fire(ch, "disconnect", "bridge-closed")
    scheduleRejoin(ch)
  })
  socket.on("chan:error", (m: { channel?: string; error?: string }) => {
    const ch = m?.channel ? channels.get(m.channel as ChannelName) : undefined
    if (ch) fire(ch, "connect_error", new Error(m?.error ?? "channel-error"))
  })
  socket.on("connect", () => {
    for (const ch of channels.values()) {
      ch.attempts = 0
      joinChannel(ch)
    }
  })
  socket.on("disconnect", (reason: string) => {
    for (const ch of channels.values()) {
      if (!ch.ready) continue
      ch.ready = false
      fire(ch, "disconnect", reason)
    }
  })
  socket.on("connect_error", (err: Error) => {
    for (const ch of channels.values()) {
      if (ch.facades.size > 0) fire(ch, "connect_error", err)
    }
  })
  shared = socket
  return socket
}

/** واجهة قناة واحدة فوق الاتصال المشترك — مستقلة المعالجات ودورة الحياة */
export function channelSocket(channel: ChannelName): ChannelSocket {
  const socket = ensureShared()
  const ch = channelState(channel)
  const state: FacadeState = { handlers: new Map(), open: true }
  ch.facades.add(state)
  joinChannel(ch)

  const facade: ChannelSocket = {
    on(event, handler) {
      if (!state.handlers.has(event)) state.handlers.set(event, new Set())
      state.handlers.get(event)?.add(handler)
      // القناة جاهزة قبل تسجيل المعالج (اتصال مشترك قائم): connect
      // لا ينتظر إعادة اتصال، وإلا ضاعت تسجيلات العميل وطلبات حالته
      if (event === "connect" && ch.ready && state.open) {
        queueMicrotask(() => {
          if (state.open && ch.ready && state.handlers.get("connect")?.has(handler)) {
            (handler as Ack)()
          }
        })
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
      if (!event) state.handlers.clear()
      else if (handler) state.handlers.get(event)?.delete(handler)
      else state.handlers.delete(event)
      return facade
    },
    emit(event, ...args) {
      const ack = typeof args[args.length - 1] === "function"
        ? (args.pop() as Ack)
        : undefined
      if (LIFECYCLE.has(event) || event.startsWith("chan:")) {
        ack?.({ ok: false, error: "reserved-event" })
        return facade
      }
      if (!state.open) {
        ack?.({ ok: false, error: "facade-closed" })
        return facade
      }
      const q: QueuedEmit = { event, args, ack }
      if (ch.ready) sendNow(ch, q)
      else if (ch.queue.length < QUEUE_CAP) ch.queue.push(q)
      else ack?.({ ok: false, error: "queue-full" })
      return facade
    },
    connect() {
      if (!state.open) {
        state.open = true
        ch.facades.add(state)
      }
      if (!socket.connected) socket.connect()
      joinChannel(ch)
      if (ch.ready) {
        const set = state.handlers.get("connect")
        if (set) for (const h of [...set]) (h as Ack)()
      }
      return facade
    },
    disconnect() {
      if (!state.open) return facade
      state.open = false
      ch.facades.delete(state)
      if (ch.facades.size === 0) {
        if (ch.retryTimer) clearTimeout(ch.retryTimer)
        ch.retryTimer = null
        ch.ready = false
        ch.attempts = 0
        ch.queue.length = 0
        if (socket.connected) socket.emit("chan:leave", { channel: ch.name })
      }
      return facade
    },
    get connected() {
      return state.open && ch.ready
    },
    get id() {
      return socket.id
    },
  }
  return facade
}
