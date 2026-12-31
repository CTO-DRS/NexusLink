"use client"
// NexusLink — تبويب الروتينات (عقد §26) — محرّك الأتمتة فوق القنوات القائمة
// قواعد «عند حدوث X نفّذ Y»: مشغلات (أجهزة/بطارية/حافظة/وقت) → أفعال
// (إشعار/حافظة موحدة/رنين الهاتف/WoL). كل الأفعال تعبر القنوات القائمة حرفيًا.
import { useEffect, useState } from "react"
import { useI18n } from "@/lib/i18n"
import { useNexus } from "@/lib/store"
import { useAutomation } from "@/lib/automation-store"
import { autoRuleUpsert, autoRuleDelete, autoRuleToggle, autoRuleRunNow, autoLogClear, autoAlertsMarkSeen, autoTestTrigger, getAutomationSocket } from "@/lib/automation-socket"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  Workflow, MonitorSmartphone, MonitorOff, BatteryLow, BatteryCharging, ClipboardList, CalendarClock,
  BellRing, ClipboardPaste, PhoneCall, Power, Play, Trash2, Plus, History,
  Clock, Sparkles, ShieldAlert, Timer, Activity, WifiOff, CheckCheck, DatabaseBackup, HardDrive,
  FlaskConical, CheckCircle2, AlertTriangle, Forward,
} from "lucide-react"
import type { TriggerKind, ActionKind, AutoRule, AutoTestResult } from "@/lib/nexus/automation-types"
import { SUSTAINED_TRIGGER_KINDS, COMPOSITE_STATE_KINDS } from "@/lib/nexus/automation-types"
import { toast } from "sonner"

type TFn = (s: string) => string

const TRIGGER_META: Record<TriggerKind, { icon: typeof Workflow; label: string }> = {
  "device.connect": { icon: MonitorSmartphone, label: "عند عودة جهاز للشبكة" },
  "device.disconnect": { icon: MonitorOff, label: "عند انقطاع جهاز عن الشبكة" },
  "battery.below": { icon: BatteryLow, label: "عند هبوط البطارية تحت عتبة" },
  "battery.above": { icon: BatteryCharging, label: "عند بلوغ البطارية عتبة (اكتمال شحن)" },
  "clip.received": { icon: ClipboardList, label: "عند وصول محتوى للحافظة الموحدة" },
  "handoff.arrived": { icon: Forward, label: "عند وصول عنصر تسليم يدوي من الهاتف" },
  "time.once": { icon: Timer, label: "مرة واحدة عند موعد" },
  "time.daily": { icon: CalendarClock, label: "يوميًا عند ساعة محددة" },
  "health.battery.sustained": { icon: BatteryLow, label: "بقاء البطارية تحت عتبة لمدة (تاريخي)" },
  "health.rtt.sustained": { icon: Activity, label: "بقاء الاستجابة فوق عتبة لمدة (تاريخي)" },
  "health.silence.sustained": { icon: WifiOff, label: "صمت جهاز عن التقارير لمدة (تاريخي)" },
  "health.storage.sustained": { icon: HardDrive, label: "بقاء التخزين فوق عتبة لمدة (تاريخي)" },
}

const ACTION_META: Record<ActionKind, { icon: typeof Workflow; label: string }> = {
  notify: { icon: BellRing, label: "إشعار على الكمبيوتر" },
  "clipboard.push": { icon: ClipboardPaste, label: "دفع نص إلى الحافظة الموحدة" },
  "phone.ring": { icon: PhoneCall, label: "رنين الهاتف" },
  wol: { icon: Power, label: "إيقاظ جهاز على الشبكة (WoL)" },
}

/** تسميات شروط الحالة المسموحة كعنصر ثانٍ في الدمج (§33.ج) */
const COMPOSITE_META: Record<string, string> = {
  "battery.below": "بطارية تحت العتبة",
  "battery.above": "بطارية فوق العتبة",
  "device.connect": "يوجد جهاز متصل الآن",
  "device.disconnect": "يوجد جهاز غير متصل الآن",
}

function triggerSummary(r: AutoRule, tr: TFn): string {
  const t = r.trigger
  const dev = t.deviceId || tr("أي جهاز")
  switch (t.kind) {
    case "device.connect":
    case "device.disconnect":
      return t.deviceId ? `${t.deviceId}` : dev
    case "battery.below":
      return `${dev} — < ${t.threshold ?? 20}%`
    case "battery.above":
      return `${dev} — ≥ ${t.threshold ?? 80}%`
    case "health.battery.sustained":
      return `${dev} — ≤ ${t.threshold ?? 15}% × ${t.durationMin ?? 60} ${tr("دقيقة")}`
    case "health.rtt.sustained":
      return `${dev} — ≥ ${t.threshold ?? 200}ms × ${t.durationMin ?? 60} ${tr("دقيقة")}`
    case "health.storage.sustained":
      return `${dev} — ≥ ${t.threshold ?? 90}% × ${t.durationMin ?? 60} ${tr("دقيقة")}`
    case "health.silence.sustained":
      return `${dev} — ${tr("بلا تقارير")} × ${t.durationMin ?? 60} ${tr("دقيقة")}`
    case "time.once":
      return t.at ? new Date(t.at).toLocaleString() : "—"
    case "time.daily":
      return `${String(t.hh ?? 0).padStart(2, "0")}:${String(t.mm ?? 0).padStart(2, "0")}`
    default:
      return "—"
  }
}

interface Draft {
  id?: string
  name: string
  tKind: TriggerKind
  aKind: ActionKind
  deviceId: string
  deviceManual: boolean
  threshold: string
  duration: string
  onceAt: string
  hh: string
  mm: string
  text: string
  mac: string
  // الشرط المركب (§33.ج): تاريخي أولًا + شرط حالة ثانٍ — بلا تعشيش
  andEnabled: boolean
  andKind: TriggerKind
  andThreshold: string
  andDeviceId: string
}

const EMPTY_DRAFT: Draft = {
  name: "", tKind: "device.connect", aKind: "notify",
  deviceId: "", deviceManual: false, threshold: "20", duration: "60", onceAt: "", hh: "8", mm: "0",
  text: "", mac: "",
  andEnabled: false, andKind: "device.disconnect", andThreshold: "20", andDeviceId: "",
}

/** بناء المشغّل من مسودة المحرر — مشترك بين الحفظ (save) وفحص التاريخ الحي (§26.ي)
 *  — نفس المقصوصات والافتراضيات حرفيًا (التعقيم النهائي على الجسر §26.ج). */
function buildTrigger(d: Draft): AutoRule["trigger"] {
  const trig: AutoRule["trigger"] = { kind: d.tKind }
  if (d.deviceId.trim()) trig.deviceId = d.deviceId.trim()
  if (d.tKind === "battery.below") trig.threshold = Math.min(100, Math.max(1, Math.round(Number(d.threshold) || 20)))
  if (d.tKind === "battery.above") trig.threshold = Math.min(100, Math.max(1, Math.round(Number(d.threshold) || 80)))
  if (SUSTAINED_TRIGGER_KINDS.includes(d.tKind)) {
    trig.durationMin = Math.min(1440, Math.max(1, Math.round(Number(d.duration) || 60)))
    if (d.tKind === "health.battery.sustained") trig.threshold = Math.min(100, Math.max(1, Math.round(Number(d.threshold) || 15)))
    if (d.tKind === "health.rtt.sustained") trig.threshold = Math.min(60000, Math.max(10, Math.round(Number(d.threshold) || 200)))
    if (d.tKind === "health.storage.sustained") trig.threshold = Math.min(100, Math.max(1, Math.round(Number(d.threshold) || 90)))
  }
  if (d.tKind === "time.once") {
    const at = d.onceAt ? new Date(d.onceAt).getTime() : 0
    if (at) trig.at = at
  }
  if (d.tKind === "time.daily") {
    trig.hh = Math.min(23, Math.max(0, Math.round(Number(d.hh) || 0)))
    trig.mm = Math.min(59, Math.max(0, Math.round(Number(d.mm) || 0)))
  }
  // الشرط المركب (§33.ج): يُبنى فقط لمشغل تاريخي أول + شرط حالة من القائمة
  if (SUSTAINED_TRIGGER_KINDS.includes(d.tKind) && d.andEnabled && COMPOSITE_STATE_KINDS.includes(d.andKind)) {
    const sub: AutoRule["trigger"] = { kind: d.andKind }
    if (d.andDeviceId.trim()) sub.deviceId = d.andDeviceId.trim()
    if (d.andKind === "battery.below") sub.threshold = Math.min(100, Math.max(1, Math.round(Number(d.andThreshold) || 20)))
    if (d.andKind === "battery.above") sub.threshold = Math.min(100, Math.max(1, Math.round(Number(d.andThreshold) || 80)))
    trig.and = sub
  }
  return trig
}

export function AutomationView() {
  const { t } = useI18n()
  const { online, rules, log, stats, alerts } = useAutomation()
  const devices = useNexus((s) => s.devices)
  const [draft, setDraft] = useState<Draft | null>(null)
  // فحص التاريخ الحي (§26.ي) — نتيجة القراءة المحضة + ضبط المشغّل المُختبر (لشارة القِدم)
  const [testResult, setTestResult] = useState<AutoTestResult | null>(null)
  const [testing, setTesting] = useState(false)
  const [testedJson, setTestedJson] = useState<string | null>(null)

  // اشتراك نتيجة الفحص — للمطالب حصرًا (الجسر يرسل auto:test-result عبر socket.emit لا بث)
  useEffect(() => {
    const s = getAutomationSocket()
    const onResult = (r: AutoTestResult) => { setTesting(false); setTestResult(r) }
    s.on("auto:test-result", onResult)
    return () => { s.off("auto:test-result", onResult) }
  }, [])

  const resetTest = () => { setTestResult(null); setTesting(false); setTestedJson(null) }
  const openNew = () => { resetTest(); setDraft({ ...EMPTY_DRAFT }) }
  const openEdit = (r: AutoRule) => {
    resetTest()
    setDraft({
      id: r.id,
      name: r.name,
      tKind: r.trigger.kind,
      aKind: r.action.kind,
      deviceId: r.trigger.deviceId || "",
      // قاعدة تشير لجهاز غير مدرج في الاقتران الحي (له تاريخ §27) — إدخال يدوي يحفظها
      deviceManual: !!(r.trigger.deviceId && !devices.some((d) => d.id === r.trigger.deviceId)),
      threshold: String(r.trigger.threshold ?? (r.trigger.kind === "battery.above" ? 80 : 20)),
      duration: String(r.trigger.durationMin ?? 60),
      onceAt: r.trigger.at ? new Date(r.trigger.at - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "",
      hh: String(r.trigger.hh ?? 8),
      mm: String(r.trigger.mm ?? 0),
      text: r.action.text || "",
      mac: r.action.mac || "",
      andEnabled: !!r.trigger.and,
      andKind: r.trigger.and?.kind ?? "device.disconnect",
      andThreshold: String(r.trigger.and?.threshold ?? (r.trigger.and?.kind === "battery.above" ? 80 : 20)),
      andDeviceId: r.trigger.and?.deviceId || "",
    })
  }

  const runTest = () => {
    if (!draft) return
    const trig = buildTrigger(draft)
    setTestedJson(JSON.stringify(trig))
    setTestResult(null)
    setTesting(true)
    autoTestTrigger(trig)
  }
  // شارة القِدم: عُدّل الشرط بعد الفحص — النتيجة لضبط سابق ولا تمثل الحقول الحالية
  const testStale = !!testResult?.ok && testedJson !== null && testedJson !== JSON.stringify(buildTrigger(draft ?? EMPTY_DRAFT))

  const save = () => {
    if (!draft) return
    const trig = buildTrigger(draft)
    if (draft.tKind === "time.once" && !trig.at) { toast.error(t("حدد موعدًا صالحًا")); return }
    const act: AutoRule["action"] = { kind: draft.aKind }
    if (draft.text.trim()) act.text = draft.text.trim()
    if (draft.aKind === "wol") act.mac = draft.mac.trim()
    autoRuleUpsert({ id: draft.id, name: draft.name, enabled: true, trigger: trig, action: act })
    setDraft(null)
  }

  return (
    <div className="space-y-4 pb-24" data-testid="automation-view">
      {/* الرأس */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid size-11 place-items-center rounded-2xl bg-primary/12 text-primary">
            <Workflow className="size-6" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight leading-tight">{t("الروتينات")}</h1>
            <p className="text-xs text-muted-foreground">{t("محرّك الأتمتة — عند حدوث X نفّذ Y فوق القنوات القائمة")}</p>
          </div>
        </div>
        <Badge variant={online ? "default" : "secondary"} className="gap-1.5" data-testid="automation-bridge-status">
          <span className={`size-1.5 rounded-full ${online ? "bg-emerald-500 animate-pulse" : "bg-muted-foreground"}`} />
          {online ? t("المحرك متصل") : t("المحرك غير متصل")}
        </Badge>
      </div>

      {/* شارة التنبيهات غير المرئية (§26.ح) — أُطلقت أثناء الغياب وتنتظر الرؤية */}
      {alerts && alerts.unseen > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5" data-testid="automation-unseen-banner">
          <div className="flex items-center gap-2 text-sm">
            <BellRing className="size-4 shrink-0 text-amber-500" aria-hidden="true" />
            <span className="font-semibold" data-testid="automation-unseen-badge">
              {t("تنبيهات روتين لم تُرَ")}: {alerts.unseen}
            </span>
            <span className="text-xs text-muted-foreground">{t("أُطلقت أثناء غيابك — آخرها")}: {alerts.latest?.[0]?.ruleName ?? "…"}</span>
          </div>
          <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={autoAlertsMarkSeen} data-testid="automation-mark-seen">
            <CheckCheck className="size-3.5" />{t("تعليم الكل كمقروء")}
          </Button>
        </div>
      )}

      {/* الإحصاءات */}
      {stats && (
        <div className="grid grid-cols-3 gap-2">
          <Card><CardContent className="p-3 text-center">
            <div className="text-xl font-bold" data-testid="automation-stats-enabled">{stats.rulesEnabled}<span className="text-sm text-muted-foreground">/{stats.rulesTotal}</span></div>
            <div className="text-[11px] text-muted-foreground">{t("قواعد مفعّلة")}</div>
          </CardContent></Card>
          <Card><CardContent className="p-3 text-center">
            <div className="text-xl font-bold" data-testid="automation-stats-fires">{stats.firesToday}</div>
            <div className="text-[11px] text-muted-foreground">{t("تشغيلات ناجحة اليوم")}</div>
          </CardContent></Card>
          <Card><CardContent className="p-3 text-center">
            <div className="text-xl font-bold flex items-center justify-center gap-1" data-testid="automation-stats-last">
              <Clock className="size-4 text-muted-foreground" />
              {stats.lastFiredAt ? new Date(stats.lastFiredAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—"}
            </div>
            <div className="text-[11px] text-muted-foreground">{t("آخر تشغيل")}</div>
          </CardContent></Card>
        </div>
      )}

      {/* القواعد */}
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold flex items-center gap-1.5"><Sparkles className="size-4 text-violet-500" />{t("القواعد")}</h3>
        <Button size="sm" onClick={openNew} data-testid="automation-new-rule"><Plus className="size-4" />{t("قاعدة جديدة")}</Button>
      </div>

      {rules.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-sm text-muted-foreground">{t("لا قواعد بعد — أنشئ أول روتين")}</CardContent></Card>
      ) : (
        <div className="grid gap-2.5 md:grid-cols-2" data-testid="automation-rules">
          {rules.map((r) => {
            const TIcon = TRIGGER_META[r.trigger.kind]?.icon ?? Workflow
            const AIcon = ACTION_META[r.action.kind]?.icon ?? BellRing
            return (
              <Card key={r.id} className={!r.enabled ? "opacity-60" : ""} data-testid="automation-rule-card">
                <CardContent className="p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-sm truncate" data-testid="automation-rule-name">{r.name}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {r.fireCount > 0 ? `${r.fireCount} ${t("تشغيل")} · ${r.lastFiredAt ? new Date(r.lastFiredAt).toLocaleString() : ""}` : t("لم تُطلق بعد")}
                      </div>
                    </div>
                    <Switch checked={r.enabled} onCheckedChange={(v) => autoRuleToggle(r.id, v)} aria-label={t("تفعيل القاعدة")} />
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    <Badge variant="outline" className="gap-1 font-normal"><TIcon className="size-3 text-violet-500" />{t(TRIGGER_META[r.trigger.kind]?.label ?? r.trigger.kind)}: <span className="font-medium">{triggerSummary(r, t)}</span></Badge>
                    {r.trigger.and && (
                      <Badge variant="outline" className="gap-1 font-normal border-dashed" data-testid="automation-rule-and-chip">+ {t(COMPOSITE_META[r.trigger.and.kind] ?? r.trigger.and.kind)}{r.trigger.and.threshold != null ? ` (${r.trigger.and.threshold}%)` : ""}</Badge>
                    )}
                    {SUSTAINED_TRIGGER_KINDS.includes(r.trigger.kind) && (
                      <Badge variant="outline" className="gap-1 font-normal text-sky-600 border-sky-500/40" data-testid="automation-historical-badge"><History className="size-3" />{t("تاريخي")}</Badge>
                    )}
                    <Badge variant="outline" className="gap-1 font-normal"><AIcon className="size-3 text-emerald-500" />{t(ACTION_META[r.action.kind]?.label ?? r.action.kind)}</Badge>
                  </div>
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <Button size="sm" variant="secondary" className="h-7 gap-1 text-xs" onClick={() => autoRuleRunNow(r.id)} data-testid="automation-run-now"><Play className="size-3" />{t("شغّل الآن")}</Button>
                    <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={() => openEdit(r)}>{t("تعديل")}</Button>
                    <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs text-red-500 hover:text-red-500" onClick={() => autoRuleDelete(r.id)} data-testid="automation-rule-delete"><Trash2 className="size-3" />{t("حذف")}</Button>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* سجل التشغيل */}
      <div className="flex items-center justify-between pt-1">
        <h3 className="text-sm font-semibold flex items-center gap-1.5"><History className="size-4 text-muted-foreground" />{t("سجل التشغيل")}</h3>
        {log.length > 0 && <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={autoLogClear}>{t("تفريغ السجل")}</Button>}
      </div>
      {log.length === 0 ? (
        <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">{t("لا تشغيلات بعد")}</CardContent></Card>
      ) : (
        <div className="space-y-1.5" data-testid="automation-log">
          {log.slice(0, 12).map((e) => (
            <div key={e.id} className="flex items-center gap-2 rounded-xl border bg-card px-3 py-2 text-xs">
              <span className={`size-1.5 shrink-0 rounded-full ${e.ok ? "bg-emerald-500" : "bg-red-500"}`} />
              <span className="font-medium shrink-0">{e.ruleName}</span>
              <span className="text-muted-foreground truncate flex-1">{e.detail}</span>
              {e.manual && <Badge variant="secondary" className="text-[9px] px-1.5 py-0">{t("يدوي")}</Badge>}
              <span className="text-muted-foreground shrink-0 tabular-nums">{new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
            </div>
          ))}
        </div>
      )}

      {/* السجل الدائم (§26.ح) — الإطلاقات المرسوخة تبقى بعد إعادة التشغيل */}
      {alerts && alerts.total > 0 && (
        <>
          <div className="flex items-center justify-between pt-1">
            <h3 className="text-sm font-semibold flex items-center gap-1.5"><DatabaseBackup className="size-4 text-amber-500" />{t("السجل الدائم للإطلاقات")}</h3>
            <span className="text-[11px] text-muted-foreground">{t("مرسوخ في قاعدة البيانات — آخر 200 يبقى بعد إعادة التشغيل")} · {alerts.total}</span>
          </div>
          <div className="space-y-1.5" data-testid="automation-durable-log">
            {alerts.latest.map((f) => (
              <div key={f.id} className="flex items-center gap-2 rounded-xl border px-3 py-2 text-xs" data-testid="automation-fire-row">
                <span className={`size-1.5 shrink-0 rounded-full ${!f.seenAt ? "bg-amber-500 animate-pulse" : "bg-muted-foreground/40"}`} />
                <span className="font-medium shrink-0">{f.ruleName}</span>
                <span className="text-muted-foreground truncate flex-1">{f.detail}</span>
                {f.manual && <Badge variant="secondary" className="text-[9px] px-1.5 py-0">{t("يدوي")}</Badge>}
                {!f.seenAt && <Badge variant="outline" className="shrink-0 border-amber-500/40 text-amber-600 text-[9px] px-1.5 py-0" data-testid="automation-fire-unseen">{t("لم يُرَ")}</Badge>}
                <span className="text-muted-foreground shrink-0 tabular-nums">{new Date(f.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
              </div>
            ))}
          </div>
        </>
      )}

      {/* حدود صادقة */}
      <Card className="border-amber-500/30 bg-amber-500/5"><CardContent className="p-3.5 text-xs text-muted-foreground space-y-1">
        <div className="font-semibold flex items-center gap-1.5 text-amber-600"><ShieldAlert className="size-3.5" />{t("حدود الإصدار الأول")}</div>
        <p>• {t("القواعد محفوظة في قاعدة البيانات وتُستعاد حرفيًا عند إعادة تشغيل الخادم — وحذف قاعدة بذرية يبقى حذفًا")}</p>
        <p>• {t("سجل التشغيل (آخر 80) يبقى في ذاكرة الجسر ويبدأ نظيفًا عند الإقلاع")}</p>
        <p>• {t("الإطلاقات نفسها مرسوخة (آخر 200) والتنبيهات غير المرئية تظهر في ملخص العودة — الإطلاق بلا واجهة مفتوحة لا يضيع، وإيقاف عملية الخادم يوقف الالتقاط")}</p>
        <p>• {t("أفعال الهاتف تعبر قناة الحماية القائمة وتتطلب وكيل هاتف متصلًا")}</p>
        <p>• {t("إيقاظ WoL يعمل داخل الشبكة المحلية فقط (بث UDP :9)")}</p>
        <p>• {t("مشغلات الأجهزة تقرأ سجل الأجهزة (الاقتران/القطع) لا نبض الوكيل الحي")}</p>
        <p>• {t("مشغلات الصحة التاريخية تقرأ عينات مركز الصحة (احتفاظ 24 ساعة) — تحتاج دليل عينات يُغطي المدة بلا فجوات كبيرة")}</p>
        <p>• {t("النبض الذاتي من الخادم يولّد العينات (كل 30 ث لكل جهاز) ما دامت عملية الخادم تعمل — إغلاق الواجهة لا يوقف الكشف")}</p>
      </CardContent></Card>

      {/* محرر القاعدة */}
      <Dialog open={!!draft} onOpenChange={(v) => !v && setDraft(null)}>
        <DialogContent className="max-w-md" data-testid="automation-editor">
          <DialogHeader>
            <DialogTitle>{draft?.id ? t("تعديل القاعدة") : t("قاعدة جديدة")}</DialogTitle>
          </DialogHeader>
          {draft && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="auto-name">{t("اسم القاعدة")}</Label>
                <Input id="auto-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder={t("مثال: نبّهني عند انخفاض البطارية")} data-testid="automation-name-input" />
              </div>
              <div className="space-y-1.5">
                <Label>{t("المشغّل")}</Label>
                <Select value={draft.tKind} onValueChange={(v) => setDraft({ ...draft, tKind: v as TriggerKind, threshold: v === "battery.above" ? "80" : v === "battery.below" ? "20" : v === "health.storage.sustained" ? "90" : draft.threshold })}>
                  <SelectTrigger data-testid="automation-trigger-select"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(TRIGGER_META).map(([k, m]) => (
                      <SelectItem key={k} value={k}>{t(m.label)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {(draft.tKind === "device.connect" || draft.tKind === "device.disconnect" || draft.tKind === "battery.below" || draft.tKind === "battery.above" || SUSTAINED_TRIGGER_KINDS.includes(draft.tKind)) && (
                  draft.deviceManual ? (
                    <div className="flex items-center gap-2">
                      <Input value={draft.deviceId} onChange={(e) => setDraft({ ...draft, deviceId: e.target.value })} placeholder={t("معرّف الجهاز — إدخال يدوي")} data-testid="automation-device-manual" />
                      <Button size="sm" variant="ghost" className="h-8 shrink-0 text-xs" onClick={() => setDraft({ ...draft, deviceManual: false, deviceId: "" })}>{t("اختيار من القائمة")}</Button>
                    </div>
                  ) : (
                    <Select value={draft.deviceId || "__any__"} onValueChange={(v) => setDraft({ ...draft, deviceManual: v === "__manual__", deviceId: v === "__any__" || v === "__manual__" ? "" : v })}>
                      <SelectTrigger data-testid="automation-device-select"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__any__">{t("أي جهاز")}</SelectItem>
                        {devices.map((d) => (
                          <SelectItem key={d.id} value={d.id}>{d.name}{d.name !== d.id ? ` — ${d.id}` : ""}</SelectItem>
                        ))}
                        <SelectItem value="__manual__">{t("معرّف يدوي…")}</SelectItem>
                      </SelectContent>
                    </Select>
                  )
                )}
                {(draft.tKind === "battery.below" || draft.tKind === "battery.above") && (
                  <div className="flex items-center gap-2">
                    <Label className="shrink-0 text-xs">{t("العتبة %")}</Label>
                    <Input type="number" min={1} max={100} value={draft.threshold} onChange={(e) => setDraft({ ...draft, threshold: e.target.value })} data-testid="automation-threshold-input" />
                  </div>
                )}
                {(draft.tKind === "health.battery.sustained" || draft.tKind === "health.rtt.sustained" || draft.tKind === "health.storage.sustained") && (
                  <div className="flex items-center gap-2">
                    <Label className="shrink-0 text-xs">{draft.tKind === "health.battery.sustained" ? t("العتبة %") : draft.tKind === "health.storage.sustained" ? t("العتبة %") : t("العتبة ms")}</Label>
                    <Input type="number" min={1} value={draft.threshold} onChange={(e) => setDraft({ ...draft, threshold: e.target.value })} data-testid="automation-threshold-input" />
                  </div>
                )}
                {SUSTAINED_TRIGGER_KINDS.includes(draft.tKind) && (
                  <div className="flex items-center gap-2">
                    <Label className="shrink-0 text-xs">{t("المدة (دقائق)")}</Label>
                    <Input type="number" min={1} max={1440} value={draft.duration} onChange={(e) => setDraft({ ...draft, duration: e.target.value })} data-testid="automation-duration-input" />
                    <span className="text-[10px] text-muted-foreground shrink-0">{t("1..1440 — يُقرأ من تاريخ مركز الصحة")}</span>
                  </div>
                )}
                {/* الشرط المركب (§33.ج): شرط حالة ثانٍ يُقيَّم عند اكتمال التاريخ — للقواعد التاريخية حصرًا */}
                {SUSTAINED_TRIGGER_KINDS.includes(draft.tKind) && (
                  <div className="space-y-1.5 rounded-xl border border-dashed p-2.5" data-testid="automation-and-box">
                    <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.andEnabled}
                        onChange={(e) => setDraft({ ...draft, andEnabled: e.target.checked })}
                        className="accent-primary"
                        data-testid="automation-and-toggle"
                      />
                      {t("شرط إضافي (و/AND) — حالة يجب أن تتحقق الآن أيضًا")}
                    </label>
                    {draft.andEnabled && (
                      <div className="space-y-1.5 ps-6">
                        <Select value={draft.andKind} onValueChange={(v) => setDraft({ ...draft, andKind: v as TriggerKind, andThreshold: v === "battery.above" ? "80" : "20" })}>
                          <SelectTrigger data-testid="automation-and-kind"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {COMPOSITE_STATE_KINDS.map((k) => (
                              <SelectItem key={k} value={k}>{t(COMPOSITE_META[k])}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {(draft.andKind === "battery.below" || draft.andKind === "battery.above") && (
                          <div className="flex items-center gap-2">
                            <Label className="shrink-0 text-xs">{t("العتبة %")}</Label>
                            <Input type="number" min={1} max={100} value={draft.andThreshold} onChange={(e) => setDraft({ ...draft, andThreshold: e.target.value })} data-testid="automation-and-threshold" />
                          </div>
                        )}
                        {(draft.andKind === "device.connect" || draft.andKind === "device.disconnect") && (
                          <Input value={draft.andDeviceId} onChange={(e) => setDraft({ ...draft, andDeviceId: e.target.value })} placeholder={t("معرّف جهاز — فارغ = أي جهاز")} data-testid="automation-and-device" />
                        )}
                      </div>
                    )}
                  </div>
                )}
                {/* فحص التاريخ الحي (§26.ي) — قراءة محضة قبل الحفظ: هل يستوفي التاريخ الحالي الشرط؟ ولماذا لا؟ */}
                {SUSTAINED_TRIGGER_KINDS.includes(draft.tKind) && (
                  <div className="space-y-2 rounded-xl border bg-muted/40 p-2.5" data-testid="automation-test-box">
                    <div className="flex items-center gap-2">
                      <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={runTest} disabled={testing} data-testid="automation-test-btn">
                        <FlaskConical className="size-3" />
                        {testing ? t("جارٍ فحص التاريخ…") : t("فحص التاريخ الآن")}
                      </Button>
                      {testStale && (
                        <Badge variant="outline" className="text-[9px] px-1.5 py-0 border-amber-500/40 text-amber-600" data-testid="automation-test-stale">{t("نتيجة لضبط سابق — أعد الفحص")}</Badge>
                      )}
                    </div>
                    {testResult && testResult.ok && (
                      <div className={`rounded-lg border px-2.5 py-2 space-y-1 ${testResult.satisfied ? "border-emerald-500/40 bg-emerald-500/5" : "border-amber-500/40 bg-amber-500/5"}`} data-testid="automation-test-result">
                        <div className={`text-xs font-semibold flex items-center gap-1.5 ${testResult.satisfied ? "text-emerald-600" : "text-amber-600"}`} data-testid="automation-test-verdict">
                          {testResult.satisfied ? <CheckCircle2 className="size-3.5" /> : <AlertTriangle className="size-3.5" />}
                          {testResult.satisfied ? t("التاريخ يستوفي الشرط الآن") : t("التاريخ لا يستوفي الشرط بعد")}
                        </div>
                        <p className="text-[11px] text-muted-foreground leading-relaxed" dir="auto">{testResult.reason}</p>
                        <div className="flex flex-wrap gap-1 text-[10px] text-muted-foreground" data-testid="automation-test-evidence">
                          <span className="rounded-md border px-1.5 py-0.5">{t("عينات دليل")}: {testResult.evidence?.samples ?? 0}</span>
                          <span className="rounded-md border px-1.5 py-0.5">{t("تغطية")}: {testResult.evidence?.spanMin != null ? `${testResult.evidence.spanMin} ${t("دقيقة")}` : "—"}</span>
                          <span className="rounded-md border px-1.5 py-0.5">{t("عمر المرساة")}: {testResult.evidence?.anchorAgeMin != null ? `${testResult.evidence.anchorAgeMin} ${t("دقيقة")}` : "—"}</span>
                          <span className="rounded-md border px-1.5 py-0.5">{t("آخر عينة")}: {testResult.evidence?.lastAgeMin != null ? `${testResult.evidence.lastAgeMin} ${t("دقيقة")}` : "—"}</span>
                        </div>
                      </div>
                    )}
                    {testResult && !testResult.ok && (
                      <div className="rounded-lg border border-red-500/40 bg-red-500/5 px-2.5 py-2 text-xs text-red-600" data-testid="automation-test-error">{testResult.error}</div>
                    )}
                    <p className="text-[10px] text-muted-foreground">{t("الفحص قراءة محضة من التاريخ الحالي — بلا أي أثر")}</p>
                  </div>
                )}
                {draft.tKind === "time.once" && (
                  <Input type="datetime-local" value={draft.onceAt} onChange={(e) => setDraft({ ...draft, onceAt: e.target.value })} data-testid="automation-once-input" />
                )}
                {draft.tKind === "time.daily" && (
                  <div className="flex items-center gap-2">
                    <Input type="number" min={0} max={23} value={draft.hh} onChange={(e) => setDraft({ ...draft, hh: e.target.value })} aria-label={t("الساعة")} />
                    <span className="text-muted-foreground">:</span>
                    <Input type="number" min={0} max={59} value={draft.mm} onChange={(e) => setDraft({ ...draft, mm: e.target.value })} aria-label={t("الدقيقة")} />
                  </div>
                )}
              </div>
              <div className="space-y-1.5">
                <Label>{t("الفعل")}</Label>
                <Select value={draft.aKind} onValueChange={(v) => setDraft({ ...draft, aKind: v as ActionKind })}>
                  <SelectTrigger data-testid="automation-action-select"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(ACTION_META).map(([k, m]) => (
                      <SelectItem key={k} value={k}>{t(m.label)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {(draft.aKind === "notify" || draft.aKind === "clipboard.push") && (
                  <Input value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} placeholder={draft.aKind === "notify" ? t("نص الإشعار (اختياري)") : t("النص المطلوب دفعه للحافظة")} data-testid="automation-text-input" />
                )}
                {draft.aKind === "wol" && (
                  <Input value={draft.mac} onChange={(e) => setDraft({ ...draft, mac: e.target.value })} placeholder="AA:BB:CC:DD:EE:FF" dir="ltr" data-testid="automation-mac-input" />
                )}
              </div>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setDraft(null)}>{t("إلغاء")}</Button>
            <Button onClick={save} disabled={!draft?.name.trim()} data-testid="automation-save">{draft?.id ? t("حفظ التعديلات") : t("إنشاء القاعدة")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
