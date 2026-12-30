import { NextRequest, NextResponse } from "next/server"
import { store } from "@/lib/nexus/devices"
import { ensurePairToken } from "@/lib/nexus/pair-token"
import { writeServerAudit } from "@/lib/nexus/desktop-hardening"
import { readEnterprisePolicy, resolveEffectivePosture } from "@/lib/enterprise-policy"
import { POST as assistPost } from "../route"

export const dynamic = "force-dynamic"

// عقد §46.و — باب الهاتف لاقتران «رمز المساعدة» بدون QR (2026-12-30)
// ============================================================
// المسار الوحيد الذي تمرره البوابة بلا رمز اقتران (POST، شبكة محلية، غير مرحّل).
// قبل هذا كان §46 غير قابل للاستعمال من هاتف حقيقي: البوابة ترفض كل طلب بلا رمز.
//   request {assistCode,name,model,kind} → يمرر إلى /api/devices/assist حرفيًا
//            (سقف المحاولات §46.د والتحقق ونافذة السر كما هي) ← pendingId
//   status  {pendingId} → pending | denied | accepted (+ رمز البوابة مرة واحدة)
//   dismiss {pendingId} → طي الطلب
// الأمان: الرمز لا يُحرَّر إلا بعد موافقة صريحة من مالك الكمبيوتر على الشاشة
// (consent محصور بـ loopback)، ولحامل pendingId (64 بت عشوائية لا يعرفها غيره)،
// مرة واحدة وخلال دقيقتين. consent وcut لا يمران من هنا.
const CLAIM_TTL_MS = 2 * 60 * 1000

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const action = String(body.action ?? "")

  if (action === "request" || action === "dismiss") {
    const fwd = new NextRequest(req.url, {
      method: "POST",
      headers: req.headers,
      body: JSON.stringify({ ...body, action }),
    })
    return assistPost(fwd)
  }

  if (action !== "status") {
    return NextResponse.json({ ok: false, error: "action-not-allowed" }, { status: 400 })
  }

  // §47 — تعطيل المساعدة مؤسسيًا يسري هنا أيضًا
  const pol = readEnterprisePolicy()
  if (pol.state === "managed" && pol.disabledCapabilities.includes("assist")) {
    return NextResponse.json({ ok: false, error: "capability-disabled-by-policy" }, { status: 403 })
  }

  const pendingId = String(body.pendingId ?? "")
  if (!/^[a-f0-9]{16}$/.test(pendingId)) {
    return NextResponse.json({ ok: false, error: "bad-pending-id" }, { status: 400 })
  }
  const s = store()
  if (s.assistPending?.id === pendingId) {
    return NextResponse.json({ ok: true, state: "pending", pollAfterMs: 1500 })
  }
  const o = s.assistOutcome
  if (!o || o.pendingId !== pendingId) {
    return NextResponse.json({ ok: false, state: "unknown" }, { status: 404 })
  }
  if (o.state === "denied") {
    return NextResponse.json({ ok: true, state: "denied" })
  }
  if (o.claimed || Date.now() - o.at > CLAIM_TTL_MS) {
    return NextResponse.json({ ok: false, state: "expired" }, { status: 410 })
  }
  const posture = resolveEffectivePosture(readEnterprisePolicy())
  const rec = posture.closed ? null : ensurePairToken()
  if (!rec) {
    return NextResponse.json({ ok: false, state: "lan-closed" }, { status: 403 })
  }
  o.claimed = true
  void writeServerAudit({
    action: "assist-claim",
    detail: `سُلّم رمز البوابة لجهاز المساعدة المقبول (${o.deviceId ?? "?"})`,
    actor: "assist-code",
  }).catch(() => null)
  return NextResponse.json({ ok: true, state: "accepted", pair: rec.token, deviceId: o.deviceId })
}
