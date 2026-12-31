// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
// تشغيل جسر الإنتاجية + البذور (idempotent) — يُستدعى من الصفحات عند الإقلاع
import { ensureProdBridge } from "@/lib/nexus/productivity-bridge"
import { ensureProdSeed } from "@/lib/nexus/prod-seed"


export async function GET() {
  const status = ensureProdBridge()
  try { await ensureProdSeed() } catch { /* ignore */ }
  return Response.json({ ok: true, ...status })
}

export async function POST() {
  const status = ensureProdBridge()
  try { await ensureProdSeed() } catch { /* ignore */ }
  return Response.json({ ok: true, ...status })
}
