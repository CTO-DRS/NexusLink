// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
// تشغيل محرك الروتينات (idempotent) — يُستدعى من الصفحات عند الإقلاع (عقد §26)
import { ensureAutomationBridge } from "@/lib/nexus/automation-bridge"


export async function GET() {
  const status = ensureAutomationBridge()
  return Response.json({ ok: true, ...status })
}

export async function POST() {
  const status = ensureAutomationBridge()
  return Response.json({ ok: true, ...status })
}
