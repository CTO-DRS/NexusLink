// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import type { CoreRequest } from "../../core-api"
// /api/desktop/settings — إعدادات التقوية المشتركة (نفس SQLite — عقد §16)
// ============================================================
// نسخة الويب ونسخة التطبيق (Tauri) يقرآن ويكتبان الكائن نفسه:
// · appLock: قفل التطبيق (enabled/idleLockMin/biometric/hasPin — الهاش محلي في Rust)
// · idle: تحسين الخمول (optMinutes/reducePolling — يقرؤه Rust من status.desktop.hardening)
// · updater: المحدّث الموقّع (autoCheck)
// PUT يقبل أي كائن منها (دمج جزئي — آخر كاتب يفوز) بتنقية صارمة.
//
// §47 — قفل الإعدادات المؤسسي: managed.lockedSettings في ملف السياسة v2
// يجعل PUT على قسم مقفول → 403 (المستخدم لا يفكّ ما أقفله المدير) — القفل
// انتقائي لا كلي: الأقسام غير المذكورة تُكتب طبيعيًا. القراءة GET دائمًا
// مفتوحة (البطاقة ترى ما يفرضه المدير — الصدق قبل الصرامة). فشل-آمن §38:
// ملف تالف/غير مُدار = لا قفل (السلوك التاريخي حرفيًا).
import { readDesktopHardening, writeDesktopHardening } from "@/lib/nexus/desktop-hardening"
import { readEnterprisePolicy, LOCKABLE_SETTINGS } from "@/lib/enterprise-policy"
import { appendAudit, observePolicy } from "@/lib/enterprise-audit"
import { guardPcOnly } from "@/lib/nexus/http-guard"
import { publicErrorMessage } from "@/lib/nexus/safe-error"


export async function GET() {
  const cfg = await readDesktopHardening()
  // §47 — علم القفل للبطاقة (توصيفي: أقسام مقفولة فقط — بلا اسم مؤسسة هنا،
  // محله الامتثال §38)
  const pol = readEnterprisePolicy()
  const locked = pol.state === "managed" ? pol.lockedSettings : []
  return Response.json({ ok: true, ...cfg, policy: { lockedSettings: locked } })
}

export async function PUT(req: CoreRequest) {
  // FA-16 (تكليف 43): lockable-settings فعل المالك على الكمبيوتر — loopback حصرًا
  if (!guardPcOnly(req, "settings.denied", "lockable-settings")) {
    return Response.json(
      { ok: false, error: "pc-only", detail: "via-gateway-non-loopback" },
      { status: 403 },
    )
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== "object") {
    return Response.json({ error: "طلب غير صالح" }, { status: 400 })
  }
  const requested = LOCKABLE_SETTINGS.filter((k) => body[k] !== undefined)
  if (requested.length === 0) {
    return Response.json({ error: "appLock أو idle أو updater مطلوب" }, { status: 400 })
  }
  // §47 — حسم القفل قبل أي كتابة (بلا أثر جانبي قبل الحسم — نمط §39)
  const pol = readEnterprisePolicy()
  await observePolicy(pol)
  if (pol.state === "managed" && pol.lockedSettings.length > 0) {
    const blocked = requested.filter((k) => pol.lockedSettings.includes(k))
    if (blocked.length > 0) {
      await appendAudit("settings.write.denied", false, "local", {
        sections: blocked.join(","),
        reason: "locked-by-policy",
      })
      return Response.json(
        {
          ok: false,
          error: "settings-locked-by-policy",
          detail: { locked: blocked, organization: pol.organization },
        },
        { status: 403 },
      )
    }
  }
  try {
    const cfg = await writeDesktopHardening({
      appLock: body.appLock,
      idle: body.idle,
      updater: body.updater,
    })
    return Response.json({ ok: true, ...cfg })
  } catch (e) {
    return Response.json(
      { error: publicErrorMessage(e, "فشل حفظ الإعدادات") },
      { status: 500 },
    )
  }
}
