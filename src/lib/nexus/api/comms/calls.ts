// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import type { CoreRequest } from "../../core-api"
// /api/comms/calls — سجل المكالمات: قائمة + تسجيل مكالمة منتهية/فائتة
import { db } from "@/lib/db"
import { ensureSeed, serCall } from "@/lib/nexus/comms-server"
import { guardPcOnly } from "@/lib/nexus/http-guard"


export async function GET() {
  await ensureSeed()
  const rows = await db.nexusCallLog.findMany({ orderBy: { startedAt: "desc" }, take: 40 })
  return Response.json({ calllog: rows.map(serCall) })
}

export async function POST(req: CoreRequest) {
  // FA-16 (تكليف 43): calllog-write فعل المالك على الكمبيوتر — loopback حصرًا
  if (!guardPcOnly(req, "comms.denied", "calllog-write")) {
    return Response.json(
      { ok: false, error: "pc-only", detail: "via-gateway-non-loopback" },
      { status: 403 },
    )
  }

  const body = await req.json().catch(() => null)
  const op = body?.op as string

  if (op === "ended") {
    const { direction, number, contactName, durationSec } = body
    const c = await db.nexusCallLog.create({
      data: {
        number: String(number ?? ""),
        contactName: contactName ?? null,
        direction: direction === "out" ? "out" : "in",
        startedAt: new Date(),
        durationSec: Math.max(0, Math.round(Number(durationSec) || 0)),
      },
    })
    return Response.json({ ok: true, call: serCall(c) })
  }

  if (op === "missed") {
    const { number, contactName } = body
    const c = await db.nexusCallLog.create({
      data: {
        number: String(number ?? ""),
        contactName: contactName ?? null,
        direction: "missed",
        startedAt: new Date(),
        durationSec: 0,
      },
    })
    return Response.json({ ok: true, call: serCall(c) })
  }

  return Response.json({ error: "عملية غير معروفة" }, { status: 400 })
}
