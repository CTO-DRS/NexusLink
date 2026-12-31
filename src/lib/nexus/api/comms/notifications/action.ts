// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import type { CoreRequest } from "../../../core-api"
// POST /api/comms/notifications/action — إجراء على إشعار: قراءة / أرشفة / حذف / رد سريع
import { db } from "@/lib/db"
import { serNotification } from "@/lib/nexus/comms-server"
import { guardPcOnly } from "@/lib/nexus/http-guard"


export async function POST(req: CoreRequest) {
  // FA-16 (تكليف 43): notification-action فعل المالك على الكمبيوتر — loopback حصرًا
  if (!guardPcOnly(req, "comms.denied", "notification-action")) {
    return Response.json(
      { ok: false, error: "pc-only", detail: "via-gateway-non-loopback" },
      { status: 403 },
    )
  }

  const body = await req.json().catch(() => null)
  if (!body?.id || !body?.action) {
    return Response.json({ error: "بيانات ناقصة" }, { status: 400 })
  }
  const { id, action } = body as { id: string; action: string; text?: string }

  let n
  switch (action) {
    case "read":
      n = await db.nexusNotification.update({ where: { id }, data: { status: "read" } })
      break
    case "archive":
      n = await db.nexusNotification.update({ where: { id }, data: { status: "archived" } })
      break
    case "restore":
      n = await db.nexusNotification.update({ where: { id }, data: { status: "new" } })
      break
    case "reply":
      if (!body.text?.trim()) return Response.json({ error: "نص الرد فارغ" }, { status: 400 })
      n = await db.nexusNotification.update({
        where: { id },
        data: { status: "replied", replyText: String(body.text).trim() },
      })
      break
    case "delete":
      await db.nexusNotification.delete({ where: { id } })
      return Response.json({ ok: true, deleted: id })
    case "clear-read": {
      await db.nexusNotification.deleteMany({
        where: { status: { in: ["read", "replied", "muted"] } },
      })
      return Response.json({ ok: true })
    }
    default:
      return Response.json({ error: "إجراء غير معروف" }, { status: 400 })
  }
  return Response.json({ ok: true, notification: serNotification(n) })
}
