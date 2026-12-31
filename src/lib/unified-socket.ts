// NexusLink — عميل القناة الموحدة للواجهة: اتصال واحد بدل سبعة
// ============================================================
// نفس أصل الواجهة عبر البوابة: /?XTransformPort=3012 ثم قنوات منطقية
// مسماة (comms/remote/media/guard/prod/automation/security).
// الواجهة ChannelSocket تحاكي جزء Socket المستعمل في عملاء الجسور
// (on/off/emit) فالهجرة لكل عميل تغيير سطر الاتصال حصرًا.
// المسارات القديمة ?XTransformPort=3003..3009 تبقى تعمل — توافق خلفي.
import { io, type Socket } from "socket.io-client"

export type ChannelName =
  | "comms" | "remote" | "media" | "guard" | "prod" | "automation" | "security"

type Handler = (...args: never[]) => void

export interface ChannelSocket {
  on(event: string, handler: Handler): ChannelSocket
  off(event: string, handler?: Handler): ChannelSocket
  emit(event: string, ...args: unknown[]): ChannelSocket
  readonly connected: boolean
}

let shared: Socket | null = null
const joinedChannels = new Set<string>()
const handlers = new Map<string, Map<string, Set<Handler>>>()

function ensureShared(): Socket {
  if (shared) return shared
  const socket = io("/?XTransformPort=3012", {
    path: "/",
    transports: ["websocket", "polling"],
    reconnection: true,
  })
  socket.on("chan:msg", (m: { channel?: string; event?: string; args?: unknown[] }) => {
    if (!m?.channel || !m.event) return
    const set = handlers.get(m.channel)?.get(m.event)
    if (!set) return
    for (const h of [...set]) (h as (...a: unknown[]) => void)(...(m.args ?? []))
  })
  socket.on("connect", () => {
    // إعادة انضمام بعد كل إعادة اتصال — القنوات حالة اتصال لا حالة عميل
    for (const channel of joinedChannels) socket.emit("chan:join", { channel })
  })
  shared = socket
  return socket
}

/** واجهة قناة واحدة فوق الاتصال المشترك — الانضمام كسول عند أول استعمال */
export function channelSocket(channel: ChannelName): ChannelSocket {
  const socket = ensureShared()
  if (!joinedChannels.has(channel)) {
    joinedChannels.add(channel)
    if (socket.connected) socket.emit("chan:join", { channel })
  }
  if (!handlers.has(channel)) handlers.set(channel, new Map())
  const byEvent = handlers.get(channel) as Map<string, Set<Handler>>
  const facade: ChannelSocket = {
    on(event, handler) {
      if (!byEvent.has(event)) byEvent.set(event, new Set())
      byEvent.get(event)?.add(handler)
      return facade
    },
    off(event, handler) {
      if (handler) byEvent.get(event)?.delete(handler)
      else byEvent.delete(event)
      return facade
    },
    emit(event, ...args) {
      socket.emit("chan:msg", { channel, event, args })
      return facade
    },
    get connected() {
      return socket.connected
    },
  }
  return facade
}
