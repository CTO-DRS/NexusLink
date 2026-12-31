// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import type { CoreRequest } from "../core-api"
import { searchAll, cleanQuery } from "@/lib/nexus/intel-search"


/** البحث الموحد (عقد §33.أ — M2.3): استعلام واحد عبر ثمانية مخازن محلية
 *  (الأجهزة · الروتينات · الحافظة · الرسائل · جهات الاتصال · النداءات ·
 *  التسليم المتصل · الملفات المتزامنة) — كلها SQLite/ذاكرة على الجهاز،
 *  صفر بايت يغادر. بنفس مستوى كشف واجهات المحتوى القائمة (REST عبر 3000). */
export async function GET(req: CoreRequest) {
  const qRaw = req.nextUrl.searchParams.get("q") ?? ""
  const q = cleanQuery(qRaw)
  if (!q) {
    return Response.json({ ok: false, error: "استعلام مطلوب (1..80 حرفًا)", q: "", total: 0, took: 0, groups: [] }, { status: 400 })
  }
  try {
    return Response.json(await searchAll(q))
  } catch {
    return Response.json({ ok: false, error: "فشل البحث", q, total: 0, took: 0, groups: [] }, { status: 200 })
  }
}
