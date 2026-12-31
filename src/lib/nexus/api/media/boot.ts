// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
// تشغيل جسر الوسائط والكاميرا (idempotent) — يُستدعى من الصفحات عند الإقلاع
import { ensureMediaBridge } from "@/lib/nexus/media-bridge"


export async function GET() {
  const status = ensureMediaBridge()
  return Response.json({ ok: true, ...status })
}

export async function POST() {
  const status = ensureMediaBridge()
  return Response.json({ ok: true, ...status })
}
