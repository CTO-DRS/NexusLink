// NexusLink — Comms Bridge + Virtual Android Phone (خدمة منفصلة)
// ============================================================
// المعالجات في نواة مشتركة src/lib/nexus/comms-bridge-core.ts تستعملها
// هذه الخدمة والجسر داخل العملية معًا؛ هنا الخادم و/status وإعلان mDNS.
// لا تعمل مع NEXUS_COMMS_INPROCESS=1 على المنفذ نفسه.
import { createServer } from 'http'
import { Server } from 'socket.io'
import { createCommsCore } from '../../src/lib/nexus/comms-bridge-core.ts'

const PORT = 3003
const NEXT_BASE = process.env.NEXT_BASE || 'http://127.0.0.1:3000'
const SERVER_NAME = process.env.NEXUSLINK_NAME || 'NEXUS-PC'
const GATEWAY_PORT = Number(process.env.NEXUSLINK_GATEWAY_PORT || 81)
const STARTED_AT = Date.now()
const DEMO = ['1', 'true', 'yes', 'on'].includes(String(process.env.NEXUSLINK_DEMO ?? '').trim().toLowerCase())

async function persist(path: string, body: unknown): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(`${NEXT_BASE}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!res.ok) return null
    return (await res.json()) as Record<string, unknown>
  } catch (err) {
    console.error('[bridge] persist failed', path, err)
    return null
  }
}
async function fetchIsGuest(deviceId: string): Promise<boolean> {
  try {
    const r = await fetch(`${NEXT_BASE}/api/devices`, { signal: AbortSignal.timeout(3000) })
    const j = (await r.json()) as { devices?: { id?: string; role?: string }[] }
    return !!j.devices?.some((d) => d.id === deviceId && d.role === 'guest')
  } catch { return false }
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost'])
function originAllowed(origin: string | undefined): boolean {
  const o = String(origin ?? '').trim()
  if (!o) return true
  let u: URL
  try { u = new URL(o) } catch { return false }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
  const host = u.hostname.toLowerCase()
  if (LOOPBACK.has(host) || host.endsWith('.local')) return true
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])]
    if (a === 10 || a === 192) return true
    if (a === 172 && b >= 16 && b <= 31) return true
  }
  if (host.startsWith('::ffff:')) return true
  return false
}

const httpServer = createServer()
const io = new Server(httpServer, {
  path: '/',
  cors: {
    origin: (o: string | undefined, cb: (e: Error | null, ok: boolean) => void) => cb(null, originAllowed(o)),
    methods: ['GET', 'POST'],
  },
  pingTimeout: 60000,
  pingInterval: 25000,
})
const core = createCommsCore({
  demo: DEMO, persist, fetchIsGuest,
  hub: {
    emit: (event, ...args) => { io.emit(event, ...args) },
    get: (id) => io.sockets.sockets.get(id) ?? null,
  },
})
// فحص جاهزية + حالة (يقرؤه مدير العمليات في تطبيق سطح المكتب و tray)
// socket.io مُنشأ بـ path:'/' (العقد: يقبل أي مسار) — engine.io يطالب بكل المسارات
// ويكتب 400 قبل أي مستمع آخر. الحل: نلتقط مستمع engine حرفيًا ونغلّفه:
// /status تُجاب هنا، وكل ما عداه يُفوَّض لـ engine بلا أي تغيير سلوك.
const ENGINE_REQUEST = httpServer.listeners('request').pop() as (
  req: import('http').IncomingMessage,
  res: import('http').ServerResponse,
) => void
httpServer.removeAllListeners('request')
httpServer.on('request', (req, res) => {
  try {
    const path = (req.url ?? '/').split('?')[0]
    if (path === '/status') {
      res.writeHead(200, {
        'content-type': 'application/json',
        'access-control-allow-origin': '*',
        'cache-control': 'no-store',
      })
      res.end(JSON.stringify({
        ok: true,
        proto: 'Nexus/1.2',
        role: 'comms',
        port: PORT,
        sockets: io?.engine?.clientsCount ?? 0,
        uptimeMs: Date.now() - STARTED_AT,
      }))
      return
    }
  } catch { /* لا نُسقط السيرفر أبدًا بسبب فحص */ }
  ENGINE_REQUEST(req, res)
})

io.on('connection', (socket) => core.onConnection(socket))

// ==== إعلان mDNS: خدمة _nexuslink._tcp (الإصلاح G-3) ====
// تطبيق الهاتف (وكيل Nexus) يكتشف السيرفر تلقائيًا عبر bonsoir/mDNS.
// كل شيء داخل try/catch — فشل الـ multicast لا يوقف الجسر أبدًا.
async function startMdns() {
  try {
    const { Bonjour } = await import("bonjour-service")
    const bonjour = new Bonjour()
    const svc = bonjour.publish({
      name: SERVER_NAME,
      type: "nexuslink", // → _nexuslink._tcp
      port: GATEWAY_PORT, // بوابة الإدخال (نفس نمط ?XTransformPort)
      txt: {
        proto: "Nexus/1.2", name: SERVER_NAME,
        gateway: String(GATEWAY_PORT), rest: "3000", comms: "3003", remote: "3004",
        media: "3005", guard: "3006", prod: "3007", sec: "3009",
      },
    })
    svc.on("up", () => console.log("[mdns] advertising _nexuslink._tcp (port " + GATEWAY_PORT + ")"))
    svc.on("error", (e: Error) => console.warn("[mdns] publish error:", e.message))
  } catch (e) {
    console.warn("[mdns] غير متاح في هذه البيئة:", e instanceof Error ? e.message : e)
  }
}

httpServer.listen(PORT, process.env.BRIDGE_HOST || "127.0.0.1", () => {
  console.log(`NexusLink Comms Bridge (virtual phone) on port ${PORT}`)
  core.scheduleAuto()
  void startMdns()
})

process.on('SIGTERM', () => { httpServer.close(() => process.exit(0)) })
process.on('SIGINT', () => { httpServer.close(() => process.exit(0)) })
