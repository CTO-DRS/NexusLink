// NexusLink — جسر الاتصالات داخل عملية Next (بديل الخدمة المنفصلة)
// ============================================================
// إيقاف افتراضي: لا يُقلع إلا بـ NEXUS_COMMS_INPROCESS=1، وعندها يحل
// محل mini-services/comms-service على المنفذ 3003 نفسه — لا يعملان
// معًا. المعالجات هي نواة comms-bridge-core نفسها التي تستعملها
// الخدمة المنفصلة، مسجلة في BridgeHub فيصلها NexusWire §52 مباشرة
// بلا قفزة socket.io داخلية، وsocket.io المباشر يعمل حرفيًا.
// حد صريح: إعلان mDNS يبقى في الخدمة المنفصلة؛ الوضع داخل العملية
// بلا إعلان حتى يُنقل، فلا يُفعَّل حيث الاكتشاف التلقائي لازم.
import { createServer } from "http"
import { Server as SocketServer } from "socket.io"
import { BridgeHub, registerDirectHub, socketIoPeer } from "./bridge-hub"
import { createCommsCore } from "./comms-bridge-core"
import { socketCors } from "./socket-security"

const PORT = Number(process.env.NEXUS_CHAN_PORT_COMMS) || 3003
const NEXT_BASE = process.env.NEXT_BASE || "http://127.0.0.1:3000"
const DEMO = ["1", "true", "yes", "on"].includes(
  String(process.env.NEXUSLINK_DEMO ?? "").trim().toLowerCase(),
)
const g = globalThis as unknown as { __nexusCommsBooted?: boolean }

export function commsBridgeStatus() {
  return { booted: !!g.__nexusCommsBooted, port: PORT, inProcess: true }
}

export function ensureCommsBridge() {
  if (process.env.NEXUS_COMMS_INPROCESS !== "1") return commsBridgeStatus()
  if (g.__nexusCommsBooted) return commsBridgeStatus()
  g.__nexusCommsBooted = true
  const httpServer = createServer((req, res) => {
    if ((req.url ?? "/").split("?")[0] === "/status") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" })
      res.end(JSON.stringify({ ok: true, proto: "Nexus/1.2", role: "comms", port: PORT, inProcess: true }))
      return
    }
    res.writeHead(404); res.end()
  })
  const io = new SocketServer(httpServer, {
    path: "/", cors: socketCors(), pingTimeout: 60000, pingInterval: 25000,
  })
  const H = new BridgeHub()
  const core = createCommsCore({
    demo: DEMO,
    hub: H,
    persist: async (path, body) => {
      try {
        const res = await fetch(`${NEXT_BASE}${path}`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        })
        return res.ok ? (await res.json()) as Record<string, unknown> : null
      } catch { return null }
    },
    fetchIsGuest: async (deviceId) => {
      try {
        const r = await fetch(`${NEXT_BASE}/api/devices`, { signal: AbortSignal.timeout(3000) })
        const j = (await r.json()) as { devices?: { id?: string; role?: string }[] }
        return !!j.devices?.some((d) => d.id === deviceId && d.role === "guest")
      } catch { return false }
    },
  })
  H.onConnection((peer) => core.onConnection(peer))
  registerDirectHub("comms", H) // NexusWire مباشر بلا قفزة socket.io داخلية
  io.on("connection", (socket) => {
    const peer = socketIoPeer(socket)
    socket.on("disconnect", () => H.remove(peer.id))
    H.add(peer)
  })
  httpServer.on("error", (e) => console.error("[comms-bridge]", e.message))
  httpServer.listen(PORT, process.env.BRIDGE_HOST || "127.0.0.1", () => {
    console.log(`NexusLink Comms Bridge (in-process) on port ${PORT}`)
    core.scheduleAuto()
  })
  return commsBridgeStatus()
}
