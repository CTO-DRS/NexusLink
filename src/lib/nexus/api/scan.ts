// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
// عقد §55 — الماسح الموثق الحي — المسار العام (إدارة الجلسة)
// ============================================================
// GET  ?id=… → حالة الجلسة (بلا بايتات صور)
// GET        → الجلسات المفتوحة
// POST { action: "open" | "rotate" | "move" | "remove" | "filter" | "seal" | "cancel" }
//  - open: { title? } — جلسة جديدة (سقف 3 مفتوحة)
//  - rotate: { id, n, deg ∈ 0|90|180|270 } · move: { id, from, to } · remove: { id, n }
//  - filter (§61): { id, n, filter ∈ none|gray|bw, thr? (1..254 مع bw حصرًا) }
//  - seal: { id, targetFolder? } — يبني PDF ويكتبه في مجلد الكمبيوتر الافتراضي
//    (صفحات §61 المعالَجة تُشتق في الذاكرة حصرًا — الأصل لا يُمس)
//  - cancel: { id } — حذف الجلسة وصفحاتها
// رفع الصفحات: POST /api/scan/page (multipart حقل file) + ?id=…
import { openScanSession, getScanSession, actScanPage, cancelScanSession, sealScanSession, openSessions } from "@/lib/nexus/scan-server"
import { guardPcOnly } from "@/lib/nexus/http-guard"


export async function GET(req: Request) {
  const url = new URL(req.url)
  const id = url.searchParams.get("id")
  if (id) {
    const r = getScanSession(id)
    return Response.json(r, { status: r.ok ? 200 : 404 })
  }
  return Response.json({ ok: true, sessions: openSessions().map((s) => ({ id: s.id, title: s.title, pages: s.pages.length, createdAt: s.createdAt })) })
}

export async function POST(req: Request) {
  // FA-14 (تكليف 41): إدارة جلسات الماسح تكتب PDF في مجلد الكمبيوتر عند الختم
  // وتنشئ جلسات باسم المالك — loopback حصرًا (عقيدة FA-13 على HTTP)
  if (!guardPcOnly(req, "scan.denied", "session")) {
    return Response.json(
      { ok: false, error: "pc-only", detail: "via-gateway-non-loopback" },
      { status: 403 },
    )
  }
  let body: Record<string, unknown> = {}
  try { body = await req.json() } catch { /* بلا جسم */ }
  const action = String(body.action ?? "")
  const id = String(body.id ?? "")

  if (action === "open") return Response.json(await openScanSession(body))
  if (action === "rotate" || action === "move" || action === "remove" || action === "filter") {
    const r = await actScanPage(id, action, body)
    return Response.json(r, { status: r.ok ? 200 : r.error === "not-found" ? 404 : 400 })
  }
  if (action === "seal") {
    const r = await sealScanSession(id, typeof body.targetFolder === "string" ? body.targetFolder : undefined)
    return Response.json(r, { status: r.ok ? 200 : r.error === "not-found" ? 404 : 400 })
  }
  if (action === "cancel") {
    const r = await cancelScanSession(id)
    return Response.json(r, { status: r.ok ? 200 : 404 })
  }
  return Response.json({ ok: false, error: "unknown-action" }, { status: 400 })
}
