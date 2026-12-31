// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import type { CoreRequest } from "../core-api"
import { jobs, verifyChunkHash } from "@/lib/nexus/transfer-engine"
import { abortSession, uploadSessions } from "@/lib/nexus/upload-sessions"
import { guardEmitToAgent } from "@/lib/nexus/guard-bridge"
import { guardPcOnly } from "@/lib/nexus/http-guard"


export async function GET() {
  const list = [...jobs().values()].sort((a, b) => b.startedAt - a.startedAt)
  return Response.json({ jobs: list })
}

export async function POST(req: CoreRequest) {
  // FA-14 (تكليف 41): إيقاف/استئناف/إلغاء/تحقق مهام النقل أفعال المالك على
  // الكمبيوتر — loopback حصرًا (عقيدة FA-13 على HTTP) — قبل فحص وجود المهمة
  if (!guardPcOnly(req, "transfer.denied", "jobs")) {
    return Response.json(
      { ok: false, error: "pc-only", detail: "via-gateway-non-loopback" },
      { status: 403 },
    )
  }
  const { action, id } = await req.json()
  const job = jobs().get(id)
  if (!job) return Response.json({ error: "المهمة غير موجودة" }, { status: 404 })
  switch (action) {
    case "pause":
      job.status = "paused"
      // مهمة تنزيل على وكيل حقيقي → أبلغ الهاتف بإيقاف التنزيل
      if (job.agent && !job.uploadId) guardEmitToAgent("tx:pause", { id })
      // جلسة رفع من هاتف → PUT التالي يُرفض بـ paused فيوقف الطابور عنده
      if (job.uploadId) {
        for (const s of uploadSessions().values()) if (s.jobId === id) { /* الحالة على المهمة تكفي */ }
      }
      return Response.json({ ok: true, job })
    case "resume":
      job.status = "active"
      if (job.agent && !job.uploadId) guardEmitToAgent("tx:resume", { id })
      return Response.json({ ok: true, job })
    case "cancel":
      // جلسة رفع → أجهض الجزئي وامسح المهمة
      if (job.uploadId) {
        await abortSession(job.uploadId, "أُلغيت بواسطة المستخدم")
        return Response.json({ ok: true })
      }
      // تنزيل لدى وكيل حقيقي → اطلب منه إيقاف التنزيل
      if (job.agent) guardEmitToAgent("tx:cancel", { id })
      job.status = "error"
      job.error = "أُلغيت بواسطة المستخدم"
      jobs().delete(id)
      return Response.json({ ok: true })
    case "verify":
      return Response.json(await verifyChunkHash(id))
    default:
      return Response.json({ error: "إجراء غير معروف" }, { status: 400 })
  }
}
