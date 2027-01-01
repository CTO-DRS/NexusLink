// NexusLink — القناة الموحدة: اتصال خارجي واحد، قنوات منطقية مسماة
// ============================================================
// قبلها: كل عميل يفتح 7 اتصالات socket.io عبر البوابة (مصافحة لكل جسر).
// الآن: اتصال واحد إلى ?XTransformPort=3012، ثم chan:join لكل قناة
// (comms/remote/media/guard/prod/automation/security) ورسائل مغلفة
// chan:msg {channel,event,args}. الخادم يرحّل داخليًا إلى الجسر على
// loopback باتصال لكل (عميل × قناة) — دلالات كل جسر تبقى حرفيًا:
//  - x-gw-client-ip الحقيقي يمرر للجسر فلا تتحول ثقة loopback إلى ثغرة
//    (حافظة كاملة للجهاز المحلي حصرًا تبقى كما هي — socket-security).
//  - سياسة حجب الجسور (§38/§40) تُفرض عند join: قناة محجوبة عن الخارج
//    لا تُفتح عبر القناة الموحدة (لا تجاوز)، وloopback معفى كما هو.
//  - حدود حجم ومعدل لكل قناة (unified-channel-core) ورفض قناة مجهولة
//    أو رسالة لقناة لم يُنضم إليها أو حدث محجوز chan:*.
// التوافق الخلفي: مسارات ?XTransformPort=3003..3009 تعمل كما هي حرفيًا؛
// الهجرة اختيارية لكل عميل. لا نداءات خارجية — كل شيء loopback.
import { createServer } from "http"
import { Server as SocketServer, type Socket } from "socket.io"
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client"
import { socketCors, isLocalSocket, realClientIp } from "./socket-security"
import {
  CHANNELS, channelByName, channelPort, parseEnvelope, payloadBytes, RateBucket,
  type ChannelDef, type EnvelopeError,
} from "./unified-channel-core"
import { readEnterprisePolicy, resolveEffectivePosture } from "../enterprise-policy"
import { directHubFor, type DirectPeerHandle } from "./bridge-hub"

// منفذ داخلي loopback — البوابة تحوّل إليه بـ ?XTransformPort=3012
// (3010/3011 محجوزان لبث UDP الحي — remote-bridge)
const PORT = Number(process.env.NEXUS_UNIFIED_PORT) || 3012
const MAX_BUFFER = Math.max(...CHANNELS.map((c) => c.maxBytes)) + 65_536

const g = globalThis as unknown as { __nexusUnifiedBooted?: boolean }
const BOOT_KEY = "__nexusUnifiedBooted"

interface Joined {
  def: ChannelDef
  inner: ClientSocket | null
  direct: DirectPeerHandle | null
  inBucket: RateBucket
  outBucket: RateBucket
  droppedOut: number
}

export function unifiedChannelStatus() {
  return {
    booted: !!g[BOOT_KEY], port: PORT, channels: CHANNELS.map((c) => c.name),
    direct: process.env.NEXUS_UNIFIED_DIRECT === "1",
  }
}

/** حسم سياسة عند join — مرآة بوابة الجسور: الخارجي فقط يُحجب */
export function joinPolicyError(def: ChannelDef, local: boolean): EnvelopeError | null {
  if (local) return null
  const posture = resolveEffectivePosture(readEnterprisePolicy())
  if (posture.closed) return "remote-access-closed"
  if (posture.blockedBridges.includes(def.port)) return "bridge-blocked-by-policy"
  return null
}

export function ensureUnifiedChannel() {
  if (g[BOOT_KEY]) return unifiedChannelStatus()
  g[BOOT_KEY] = true
  try {
    const httpServer = createServer()
    const io2 = new SocketServer(httpServer, {
      path: "/",
      cors: socketCors(),
      pingTimeout: 60000,
      pingInterval: 25000,
      maxHttpBufferSize: MAX_BUFFER,
    })

    io2.on("connection", (socket: Socket) => {
      const joined = new Map<string, Joined>()
      // §62: دوّار join/leave يفتح اتصال جسر داخليًا كل مرة بلا حد
      const joinBucket = new RateBucket(2, 30)
      const local = isLocalSocket(socket.handshake)
      const clientIp = realClientIp(socket.handshake)
      socket.emit("chan:hello", { channels: CHANNELS.map((c) => c.name), at: Date.now() })

      socket.on("chan:join", (raw: unknown, ack?: (r: unknown) => void) => {
        const name = (raw as Record<string, unknown>)?.channel
        const def = channelByName(name)
        const reply = (r: unknown) => { if (typeof ack === "function") ack(r) }
        if (!def) return reply({ ok: false, error: "unknown-channel" satisfies EnvelopeError })
        const policyError = joinPolicyError(def, local)
        if (policyError) return reply({ ok: false, error: policyError })
        if (joined.has(def.name)) return reply({ ok: true, channel: def.name, already: true })
        if (!joinBucket.take()) return reply({ ok: false, error: "rate-limited" })

        // §58 ترحيل مباشر لسجل معالجات الجسر خلف إيقاف افتراضي:
        // NEXUS_UNIFIED_DIRECT=1 يلغي اتصال socket.io الداخلي لكل
        // (عميل × قناة) لقناة مسجلة، وحذفه يرجع الترحيل حرفيًا.
        // handshake بعنوان العميل الحقيقي فثقة الجسر وحجب §46
        // وحدود الحجم/المعدل أدناه كما هي في النقلين.
        const hub = process.env.NEXUS_UNIFIED_DIRECT === "1" ? directHubFor(def.name) : null
        if (hub) {
          const entry: Joined = {
            def, inner: null, direct: null,
            inBucket: new RateBucket(def.ratePerSec, def.burst),
            outBucket: new RateBucket(def.ratePerSec * 4, def.burst * 4),
            droppedOut: 0,
          }
          entry.direct = hub.attachDirect({
            id: `uni:${socket.id}:${def.name}`,
            handshake: { address: clientIp, headers: {} },
            onOutbound: (event, args) => {
              if (payloadBytes(args) > def.maxBytes || !entry.outBucket.take()) {
                entry.droppedOut += 1
                return
              }
              socket.emit("chan:msg", { channel: def.name, event, args })
            },
          })
          joined.set(def.name, entry)
          return reply({ ok: true, channel: def.name, direct: true })
        }

        const inner = ioClient(`http://127.0.0.1:${channelPort(def)}`, {
          path: "/",
          transports: ["websocket", "polling"],
          reconnection: false,
          timeout: 5000,
          // الحقيقة تمرر كما تفعل البوابة — الجسر يحسم ثقته بالعميل الحقيقي
          extraHeaders: { "x-gw-client-ip": clientIp },
        })
        const entry: Joined = {
          def, inner, direct: null,
          inBucket: new RateBucket(def.ratePerSec, def.burst),
          outBucket: new RateBucket(def.ratePerSec * 4, def.burst * 4),
          droppedOut: 0,
        }
        joined.set(def.name, entry)

        inner.onAny((event: string, ...args: unknown[]) => {
          // عزل: رسالة الجسر لا تخرج إلا موسومة بقناتها هي
          if (payloadBytes(args) > def.maxBytes || !entry.outBucket.take()) {
            entry.droppedOut += 1
            return
          }
          socket.emit("chan:msg", { channel: def.name, event, args })
        })
        inner.on("connect", () => reply({ ok: true, channel: def.name }))
        inner.on("connect_error", () => {
          joined.delete(def.name)
          reply({ ok: false, error: "bridge-unreachable", channel: def.name })
          socket.emit("chan:error", { channel: def.name, error: "bridge-unreachable" })
        })
        inner.on("disconnect", () => {
          if (joined.get(def.name) === entry) joined.delete(def.name)
          socket.emit("chan:closed", { channel: def.name })
        })
      })

      socket.on("chan:leave", (raw: unknown) => {
        const def = channelByName((raw as Record<string, unknown>)?.channel)
        if (!def) return
        joined.get(def.name)?.inner?.disconnect()
        joined.get(def.name)?.direct?.disconnect()
        joined.delete(def.name)
      })

      socket.on("chan:msg", (raw: unknown, ack?: (r: unknown) => void) => {
        const parsed = parseEnvelope(raw)
        if (typeof parsed === "string") {
          socket.emit("chan:error", { error: parsed })
          if (typeof ack === "function") ack({ ok: false, error: parsed })
          return
        }
        const entry = joined.get(parsed.channel)
        if (!entry) {
          socket.emit("chan:error", { channel: parsed.channel, error: "not-joined" satisfies EnvelopeError })
          if (typeof ack === "function") ack({ ok: false, error: "not-joined" })
          return
        }
        if (payloadBytes(parsed.args) > entry.def.maxBytes) {
          socket.emit("chan:error", { channel: parsed.channel, error: "too-large" satisfies EnvelopeError })
          if (typeof ack === "function") ack({ ok: false, error: "too-large" })
          return
        }
        if (!entry.inBucket.take()) {
          socket.emit("chan:error", { channel: parsed.channel, error: "rate-limited" satisfies EnvelopeError })
          if (typeof ack === "function") ack({ ok: false, error: "rate-limited" })
          return
        }
        if (entry.direct) {
          entry.direct.dispatch(parsed.event, parsed.args,
            typeof ack === "function" ? (...res: unknown[]) => (ack as (...a: unknown[]) => void)(...res) : undefined)
        } else if (typeof ack === "function") {
          entry.inner?.emit(parsed.event, ...parsed.args, (...res: unknown[]) => (ack as (...a: unknown[]) => void)(...res))
        } else {
          entry.inner?.emit(parsed.event, ...parsed.args)
        }
      })

      socket.on("disconnect", () => {
        for (const entry of joined.values()) {
          entry.inner?.disconnect()
          entry.direct?.disconnect()
        }
        joined.clear()
      })
    })

    httpServer.listen(PORT, process.env.BRIDGE_HOST || "127.0.0.1", () =>
      console.log(`[unified-channel] قناة موحدة على ${PORT} (${CHANNELS.length} قنوات منطقية)`))
    httpServer.on("error", (e) => console.error("[unified-channel] listen failed:", e.message))
  } catch (e) {
    g[BOOT_KEY] = false
    console.error("[unified-channel] boot failed:", e instanceof Error ? e.message : e)
  }
  return unifiedChannelStatus()
}
