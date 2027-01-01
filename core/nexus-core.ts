// NexusLink — مدخل نواة الخادم المستقل §53
// ==========================================
// يقلع القلب وحده بلا Next: bun core/nexus-core.ts
// الجسور والقناة الموحدة وNexusWire ببوابات بيئتها نفسها،
// ونقطة صحة loopback على NEXUS_CORE_PORT (افتراضي 3018):
// GET /health وGET /status. الواجهة (Next) طبقة رقيقة فوق
// القلب نفسه عبر instrumentation الذي يفوّض bootCore().
import { createServer } from "http"
import { bootCore, coreStatus } from "../src/lib/nexus/core-server"
import { handleCoreApiNode, coreApiRouteCount } from "../src/lib/nexus/core-api"
import { handleUiRequest, uiServerEnabled } from "../src/lib/nexus/ui-server"

const PORT = Number(process.env.NEXUS_CORE_PORT) || 3018

const results = await bootCore()
const failed = results.filter((r) => !r.ok)
console.log(
  `[core] booted ${results.length - failed.length}/${results.length} bridges without Next`,
)

const health = createServer(async (req, res) => {
  // مسارات API فوق القلب §53 — المعالجات نفسها التي يعيد Next تصديرها
  if (await handleCoreApiNode(req, res)) return
  // §59 خادم واجهة خاص خلف إيقاف افتراضي؛ Next يبقى عاملًا بدونه
  if (uiServerEnabled() && handleUiRequest(req, res)) return
  if (req.url === "/health" || req.url === "/status") {
    res.writeHead(200, { "content-type": "application/json" })
    res.end(JSON.stringify({ ok: failed.length === 0, ...coreStatus() }))
    return
  }
  res.writeHead(404)
  res.end()
})
health.listen(PORT, "127.0.0.1", () => {
  console.log(`[core] health on 127.0.0.1:${PORT}/health, ${coreApiRouteCount()} api routes in core`)
})

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    console.log(`[core] ${sig} — shutting down`)
    health.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 2000).unref()
  })
}
