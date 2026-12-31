// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
// تشغيل جسر التحكم عن بُعد (idempotent) — يُستدعى من الصفحتين عند الإقلاع
import { ensureRemoteBridge } from "@/lib/nexus/remote-bridge"


export async function GET() {
  const status = ensureRemoteBridge()
  return Response.json({ ok: true, ...status })
}

export async function POST() {
  const status = ensureRemoteBridge()
  return Response.json({ ok: true, ...status })
}
