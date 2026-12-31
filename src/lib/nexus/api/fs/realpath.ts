// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import type { CoreRequest } from "../../core-api"
// /api/fs/realpath — المسار الفعلي على قرص الكمبيوتر لإدخال في نظام الملفات الافتراضي
// ============================================================
// FA-files (عقد §14): واجهة الويب تطلبه قبل استدعاء أمر Tauri «files_reveal»
// (إظهار في Explorer/Finder). فقط الأجهزة ذات جذر حقيقي على القرص تعمل —
// والكل حقيقي في هذا السيرفر (pc-fs/agents/…) لذا الفشل = جهاز/مسار غير صالح.
import { realPathFor } from "@/lib/nexus/fs-server"


export async function GET(req: CoreRequest) {
  const device = req.nextUrl.searchParams.get("device") ?? ""
  const vpath = req.nextUrl.searchParams.get("path") ?? "/"
  if (!device.trim()) {
    return Response.json({ ok: false, error: "device مطلوب" }, { status: 400 })
  }
  const r = realPathFor(device, vpath)
  if (!r.ok) {
    return Response.json({ ok: false, error: r.error }, { status: 404 })
  }
  return Response.json({ ok: true, device, path: vpath, realPath: r.realPath })
}
