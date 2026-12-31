// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
// تشغيل جسر الحماية (idempotent) — يُستدعى من الصفحات عند الإقلاع
import { ensureGuardBridge } from "@/lib/nexus/guard-bridge"


export async function GET() {
  const status = ensureGuardBridge()
  return Response.json({ ok: true, ...status })
}

export async function POST() {
  const status = ensureGuardBridge()
  return Response.json({ ok: true, ...status })
}
