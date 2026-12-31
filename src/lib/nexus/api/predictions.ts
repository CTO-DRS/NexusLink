// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import { buildPredictPayload } from "@/lib/nexus/predict"
import { publicErrorMessage } from "@/lib/nexus/safe-error"


// API عام 2.0 — التنبؤ الاستباقي (عقد §35.ج — عمق M2 الاختياري المعلن)
// ============================================================
// GET → توقعات إطلاق الروتينات + اقتراحات روتينات جديدة مسبّبة بالدليل.
// قراءة حصرًا من الجداول القائمة (صفر تغيير مخطط) — أرقام/أزمنة/معرفات
// حصرًا بلا أي محتوى (F6 متوافق) — والاقتراح لا ينشئ شيئًا تلقائيًا:
// إنشاء القاعدة يمر بمسار الواجهة/الـAPI الموجود بيد المستخدم حصرًا.

export async function GET() {
  try {
    const payload = await buildPredictPayload()
    return Response.json(payload)
  } catch (e) {
    return Response.json(
      { ok: false, error: publicErrorMessage(e) },
      { status: 503 },
    )
  }
}
