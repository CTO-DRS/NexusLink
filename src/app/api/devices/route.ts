import { NextRequest, NextResponse } from "next/server"
import { promises as fs } from "fs"
import { store, heartbeatBump, verifyPairingSecret, PAIRING_TTL_MS, type PairingRejectReason } from "@/lib/nexus/devices"
import { startTransfer, createAgentOfferJob, jobs } from "@/lib/nexus/transfer-engine"
import { resolveSafe, ensureDeviceRoot, mimeOf } from "@/lib/nexus/fs-server"
import { isAgentOnline, getAgentDeviceId, guardEmitToAgent } from "@/lib/nexus/guard-bridge"
import { writeServerAudit } from "@/lib/nexus/desktop-hardening"
import { recordPairMetric } from "@/lib/nexus/pair-metrics"
import type { NexusDevice } from "@/lib/nexus/types"
import { roleOf, setRole, takePendingPairRole } from "@/lib/nexus/device-roles"
import { guardPcOnly } from "@/lib/nexus/http-guard"

export const dynamic = "force-dynamic"

// مركز صحة الأجهزة (عقد §27): أي تغيير حالة جهاز يجبر تكة قياس فورية —
// فتُرصد الانتقالات (انقطاع/عودة/اقتران) لحظيًا دون انتظار النبضة التالية.
const forceHealthTick = () => {
  import("@/lib/nexus/health")
    .then((m) => m.recordHealthTick(store().devices, { force: true }))
    .catch(() => {})
}

export async function GET() {
  heartbeatBump()
  return NextResponse.json({ devices: store().devices.map((d) => ({ ...d, role: roleOf(d.id) })) })
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const action = body.action as string
  const s = store()

  switch (action) {
    case "connect": {
      const d = s.devices.find((x) => x.id === body.id)
      if (!d) return NextResponse.json({ error: "الجهاز غير موجود" }, { status: 404 })
      d.state = "connected"
      d.lastSeen = Date.now()
      forceHealthTick()
      return NextResponse.json({ ok: true, device: d })
    }
    case "disconnect": {
      const d = s.devices.find((x) => x.id === body.id)
      if (!d) return NextResponse.json({ error: "الجهاز غير موجود" }, { status: 404 })
      d.state = "offline"
      d.lastSeen = Date.now()
      forceHealthTick()
      return NextResponse.json({ ok: true, device: d })
    }
    case "set-role": {
      // تغيير الدور من واجهة الكمبيوتر نفسه حصرًا (الضيف لا يرقّي نفسه)
      if (!guardPcOnly(req, "prod.denied", "device-set-role")) {
        return NextResponse.json({ error: "pc-only" }, { status: 403 })
      }
      const d = s.devices.find((x) => x.id === body.id)
      if (!d) return NextResponse.json({ error: "الجهاز غير موجود" }, { status: 404 })
      const role = body.role === "guest" ? "guest" : "owner"
      setRole(d.id, role)
      void writeServerAudit({
        action: "device-role",
        detail: `«${d.name}» صار ${role === "guest" ? "ضيفًا (ملفات فقط)" : "مالكًا (كل الميزات)"}`,
        actor: "PC",
        deviceId: d.id,
      }).catch(() => null)
      return NextResponse.json({ ok: true, device: { ...d, role } })
    }
    case "forget": {
      s.devices = s.devices.filter((x) => x.id !== body.id)
      forceHealthTick()
      return NextResponse.json({ ok: true })
    }
    case "pair": {
      // body: { name, kind, id?, ip?, battery?, storageTotal?, storageUsed?, model?, secret? }
      // يُستدعى من وكيل الجهاز (تطبيق Flutter): id = معرّف ثابت (Android ID) يجعل
      // إعادة التسجيل idempotent، والحقول الاختيارية تنقل الحالة الحقيقية للجهاز.
      // G-1 (عقد §6): الاقتران يتطلب سر آخر رمز QR مُصدَر داخل نافذة الصلاحية —
      // يطبّق على التسجيل الجديد وإعادة التسجيل معًا (منع اختطاف هوية جهاز معروف).
      const verdict = verifyPairingSecret(body.secret)
      if (!verdict.ok) {
        const reasonMsg: Record<PairingRejectReason, string> = {
          "no-window": "لا نافذة اقتران نشطة — افتح مربع «اقتران جهاز جديد» على الكمبيوتر أولًا ليُصدَر رمز QR",
          missing: `سر الاقتران مفقود — امسح رمز QR المعروض على شاشة الكمبيوتر (الصلاحية ${PAIRING_TTL_MS / 60000} دقائق)`,
          expired: `انتهت صلاحية رمز الاقتران (${PAIRING_TTL_MS / 60000} دقائق) — أُصدر رمزًا جديدًا وامسحه`,
          invalid: "سر الاقتران لا يطابق آخر رمز مُصدَر — تأكد من مسح الرمز الأحدث",
        }
        // تدقيق أمني: محاولة اقتران مرفوضة (warn) — مرئية في واجهة المراجعة §16
        void writeServerAudit({
          action: "pairing-reject",
          detail: `رُفض اقتران «${String(body.name ?? "مجهول")}» — السبب: ${verdict.reason}`,
          severity: "warn",
          actor: String(body.name ?? "مصدر مجهول"),
        }).catch(() => null)
        return NextResponse.json({ ok: false, error: reasonMsg[verdict.reason], reason: verdict.reason }, { status: 403 })
      }
      const exists = s.devices.find(
        (x) => (body.id && typeof body.id === "string" && x.id === body.id) || x.name === body.name
      )
      if (exists) {
        exists.state = "connected"
        exists.lastSeen = Date.now()
        if (typeof body.battery === "number") exists.battery = Math.max(0, Math.min(100, body.battery))
        if (typeof body.storageTotal === "number") exists.storageTotal = body.storageTotal
        if (typeof body.storageUsed === "number") exists.storageUsed = body.storageUsed
        if (typeof body.ip === "string" && body.ip) exists.ip = body.ip
        // سجّل جذرًا فعليًا للوكيل (مرآة ملفاته قابلة للتصفح من الويب)
        try { ensureDeviceRoot(exists.id) } catch { /* معرّف غير قياسي — تجاهل */ }
        // G-1 — تدقيق نجاح إعادة التسجيل (تحقق السر نجح)
        void writeServerAudit({
          action: "pairing",
          detail: `إعادة تسجيل «${exists.name}» بسر اقتران صحيح`,
          actor: exists.name,
          deviceId: exists.id,
        }).catch(() => null)
        // §30 (M1.1): ختم t1 على التسييل الزمني — إعادة تسجيل بنفس المسار التعاقدي
        // سر QR الصحيح يطابق آخر QR صادر حصرًا، فالزمن من إصداره دقيق تعاقديًا
        // (await: الترسيخ قبل الرد — آمن بcatch داخلي، القياس لا يعطل الاقتران)
        await recordPairMetric({
          deviceId: exists.id,
          deviceName: exists.name,
          qrToPairMs: Date.now() - store().pairingIssuedAt,
          reregister: true,
        })
        forceHealthTick()
        return NextResponse.json({ ok: true, device: { ...exists, role: roleOf(exists.id) } })
      }
      const stableId =
        typeof body.id === "string" && body.id.trim()
          ? body.id.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "")
          : ""
      const d: NexusDevice = {
        id: stableId || body.name?.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "device-new",
        name: body.name || "جهاز جديد",
        kind: body.kind || "phone",
        state: "connected",
        mode: "wifi",
        ip: typeof body.ip === "string" && body.ip ? body.ip : `192.168.1.${50 + Math.floor(Math.random() * 100)}`,
        battery: typeof body.battery === "number" ? Math.max(0, Math.min(100, body.battery)) : 60 + Math.floor(Math.random() * 40),
        storageTotal: typeof body.storageTotal === "number" ? body.storageTotal : 128 * 1024 ** 3,
        storageUsed: typeof body.storageUsed === "number" ? body.storageUsed : 40 * 1024 ** 3,
        lastSeen: Date.now(),
        rttMs: 8 + Math.floor(Math.random() * 20),
        pairedAt: Date.now(),
        trusted: true,
      }
      s.devices.push(d)
      // دور الاقتران المختار في مربع الاقتران (مالك افتراضيًا)
      const pairRole = takePendingPairRole()
      if (pairRole === "guest") setRole(d.id, "guest")
      // جذر فعلي لمرآة ملفات الوكيل الجديد
      try { ensureDeviceRoot(d.id) } catch { /* معرّف غير قياسي — تجاهل */ }
      // G-1 — تدقيق نجاح الاقتران (إثبات قرب: سر آخر رمز QR مُصدَر)
      void writeServerAudit({
        action: "pairing",
        detail: `اقتران جديد «${d.name}» (${d.kind}) بسر رمز QR صحيح`,
        actor: d.name,
        deviceId: d.id,
      }).catch(() => null)
      // §30 (M1.1): ختم t1 على التسييل الزمني — الاقتران الجديد (await: قبل الرد)
      await recordPairMetric({
        deviceId: d.id,
        deviceName: d.name,
        qrToPairMs: Date.now() - s.pairingIssuedAt,
        reregister: false,
      })
      forceHealthTick()
      return NextResponse.json({ ok: true, device: { ...d, role: roleOf(d.id) } })
    }
    case "send-file": {
      const direction = body.direction === "in" ? "in" : "out"
      const targetId = String(body.deviceId ?? "")

      // وكيل حقيقي متصل؟ → عرض نقل حقيقي عبر جسر الحماية (tx:offer) بدل النسخ المحلية:
      // الهاتف يُبلّغ المستخدم → قبول → ينزّل نفسه بالبايتات عبر /api/preview مع Range.
      if (
        direction === "out" &&
        isAgentOnline() &&
        getAgentDeviceId() === targetId
      ) {
        try {
          const srcAbs = resolveSafe(body.srcDeviceId, body.srcPath)
          const st = await fs.stat(srcAbs)
          if (!st.isFile()) throw new Error("ليس ملفًا")
          const srcName = store().devices.find((x) => x.id === body.srcDeviceId)?.name ?? body.srcDeviceId
          const job = createAgentOfferJob({
            deviceId: targetId,
            deviceName: s.devices.find((x) => x.id === targetId)?.name ?? targetId,
            srcDeviceId: body.srcDeviceId,
            srcVPath: body.srcPath,
            fileName: body.fileName,
            totalBytes: st.size,
            mime: mimeOf(srcAbs),
          })
          const offered = guardEmitToAgent("tx:offer", {
            id: job.id,
            fileName: job.fileName,
            size: job.totalBytes,
            mime: job.mime,
            from: srcName,
            srcDeviceId: body.srcDeviceId,
            srcVPath: body.srcPath,
            device: targetId,
            at: Date.now(),
          })
          if (offered) {
            // FA-harden (عقد §16) — تدقيق النقل (أصل ويب/سحب-وإفلات/قائمة السياق)
            void writeServerAudit({
              action: "transfer",
              detail: `عرض نقل «${job.fileName}» (${job.totalBytes} بايت) → ${targetId}`,
              actor: srcName,
              deviceId: targetId,
            }).catch(() => null)
            return NextResponse.json({ ok: true, job })
          }
          // فشل الإرسال (انقطع الوكيل لحظيًا) → تسقط إلى النسخ المحلية
          jobs().delete(job.id)
        } catch {
          /* ملف مصدر غير صالح — تسقط للنسخ المحلية التي تُعيد الخطأ نفسه */
        }
      }

      const job = await startTransfer({
        deviceId: body.deviceId,
        deviceName: body.deviceName || body.deviceId,
        direction,
        srcDeviceId: body.srcDeviceId,
        srcVPath: body.srcPath,
        fileName: body.fileName,
      })
      if ("error" in job) return NextResponse.json(job, { status: 400 })
      // FA-harden (عقد §16) — تدقيق النقل المحلي (نسخ إلى مجلد الجهاز)
      void writeServerAudit({
        action: "transfer",
        detail: `نقل «${job.fileName}» (${direction === "in" ? "وارد" : "صادر"}) ↔ ${body.deviceId ?? ""}`,
        actor: String(body.deviceName ?? body.deviceId ?? "الكمبيوتر"),
        deviceId: String(body.deviceId ?? ""),
      }).catch(() => null)
      return NextResponse.json({ ok: true, job })
    }
    default:
      return NextResponse.json({ error: "إجراء غير معروف" }, { status: 400 })
  }
}
