"use client"

import { useEffect, useState } from "react"

// NexusLink — الرئيسية (إعادة الهيكلة 2026-12-31): مركز إدارة لا مجموعة بطاقات.
// الترتيب حسب الأولوية: حالة الربط ← ما يحتاج إجراء ← الإجراءات الأساسية ← النشاط الأخير.
// كل رقم هنا من الحالة الحية (أجهزة/نقل/إشعارات/حماية) — لا أرقام تقديرية.
import { useNexus, fmtSize } from "@/lib/store"
import { useGuard } from "@/lib/guard-store"
import { useComms } from "@/lib/comms-store"
import { useI18n } from "@/lib/i18n"
import { SECTIONS } from "@/lib/nav"
import { openEntry } from "@/components/nexus/dock"
import { Panel, StatusPill, ActionTile, toneSoft, type Tone } from "@/components/nexus/kit"
import { NotificationCard } from "@/components/nexus/comms/notifications-tab"
import {
  Smartphone, MonitorSmartphone, FolderOpen, Send, Camera, BellRing, ArrowDownToLine,
  ArrowUpFromLine, Link2, ShieldAlert, CheckCircle2, ChevronLeft, BatteryMedium, Wifi,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"

function entry(section: string, key: string) {
  const s = SECTIONS.find((x) => x.id === section)
  return s?.entries.find((e) => e.key === key) ?? SECTIONS[0].entries[0]
}

export function HomeView() {
  const { t } = useI18n()
  const devices = useNexus((s) => s.devices)
  const transfers = useNexus((s) => s.transfers)
  const phoneOnline = useGuard((s) => s.phoneOnline)
  const ringing = useGuard((s) => s.ringing)
  const lostActive = useGuard((s) => s.lost.active)
  const notifs = useComms((s) => s.notifications)
  const unreadMsgs = useComms((s) => s.conversations.reduce((a, c) => a + c.unread, 0))
  // بداية اليوم وتفضيلات الإخفاء تُقرأ بعد التركيب (لا Date/localStorage أثناء الرسم — تطابق SSR ونقاء الرسم)
  const [boot, setBoot] = useState<{ dayStart: number; hidden: string[] } | null>(null)
  useEffect(() => {
    let saved: string[] = []
    try {
      const v = JSON.parse(localStorage.getItem("nexus-home-hidden") || "[]") as unknown
      if (Array.isArray(v)) saved = v.filter((x): x is string => typeof x === "string")
    } catch {}
    // eslint-disable-next-line react-hooks/set-state-in-effect -- قراءة لمرة واحدة بعد التركيب
    setBoot({ dayStart: new Date().setHours(0, 0, 0, 0), hidden: saved })
  }, [])
  const dayStart = boot?.dayStart ?? Number.MAX_SAFE_INTEGER

  const phones = devices.filter((d) => d.kind === "phone" || d.kind === "tablet")
  const live = phones.find((d) => d.state === "connected")
  const linked = !!live || phoneOnline
  const active = transfers.filter((x) => x.status === "active" || x.status === "queued")
  const failed = transfers.filter((x) => x.status === "error")
  const newNotifs = notifs.filter((n) => n.status === "new")
  const replyable = notifs.filter((n) => n.actionable && n.status === "new").slice(0, 3)
  const recent = [...transfers].slice(-5).reverse()
  // مؤشرات اليوم (البند «رابعًا» — لوحة تحكم حقيقية): من بيانات النقل والإشعارات الفعلية
  const todayDone = transfers.filter((x) => x.status === "done" && x.startedAt >= dayStart)
  const todayBytes = todayDone.reduce((a, x) => a + x.totalBytes, 0)
  const metrics: { label: string; value: string; go: () => void }[] = [
    { label: "نُقل اليوم", value: fmtSize(todayBytes), go: () => openEntry(entry("phone", "transfers")) },
    { label: "ملفات اليوم", value: String(todayDone.length), go: () => openEntry(entry("phone", "transfers")) },
    { label: "إشعارات جديدة", value: String(newNotifs.length + unreadMsgs), go: () => openEntry(entry("phone", "comms")) },
    { label: "أجهزة مقترنة", value: String(devices.length), go: () => openEntry(entry("phone", "devices")) },
  ]
  // تخصيص الرئيسية: إظهار/إخفاء الأقسام — يُحفظ على هذا الجهاز
  const [override, setHidden] = useState<string[] | null>(null)
  const hidden = override ?? boot?.hidden ?? []
  const [customizing, setCustomizing] = useState(false)
  const toggleBlock = (id: string) => {
    const next = hidden.includes(id) ? hidden.filter((x) => x !== id) : [...hidden, id]
    setHidden(next)
    try { localStorage.setItem("nexus-home-hidden", JSON.stringify(next)) } catch {}
  }
  const vis = (id: string) => !hidden.includes(id)
  const BLOCKS = [
    { id: "todo", label: "يحتاج إجراء" },
    { id: "replies", label: "تنتظر ردك" },
    { id: "metrics", label: "مؤشرات اليوم" },
    { id: "actions", label: "إجراءات سريعة" },
    { id: "recent", label: "النشاط الأخير" },
  ]

  const todo: { icon: LucideIcon; text: string; tone: Tone; go: () => void }[] = []
  if (!phones.length) todo.push({ icon: Link2, text: "اربط هاتفك لتبدأ", tone: "primary", go: () => openEntry(entry("phone", "devices")) })
  else if (!linked) todo.push({ icon: Wifi, text: "الهاتف غير متصل الآن — افتح التطبيق على الهاتف", tone: "warning", go: () => openEntry(entry("phone", "devices")) })
  if (ringing || lostActive) todo.push({ icon: ShieldAlert, text: lostActive ? "وضع الفقدان مفعّل" : "الهاتف يرن الآن", tone: "danger", go: () => openEntry(entry("protect", "guard")) })
  if (failed.length) todo.push({ icon: ArrowUpFromLine, text: `${failed.length} نقل فشل`, tone: "danger", go: () => openEntry(entry("phone", "transfers")) })
  if (newNotifs.length + unreadMsgs) todo.push({ icon: BellRing, text: `${newNotifs.length + unreadMsgs} إشعار ورسالة جديدة`, tone: "primary", go: () => openEntry(entry("phone", "comms")) })

  const actions: { icon: LucideIcon; label: string; hint: string; go: () => void; primary?: boolean }[] = [
    { icon: MonitorSmartphone, label: "شاشة الهاتف", hint: "اعرض الهاتف وتحكم به", go: () => openEntry(entry("phone", "screen")), primary: true },
    { icon: FolderOpen, label: "ملفات الهاتف", hint: "تصفح وانقل للكمبيوتر", go: () => openEntry(entry("phone", "files")) },
    { icon: Send, label: "إرسال ملف", hint: "من الكمبيوتر إلى الهاتف", go: () => openEntry(entry("phone", "transfers")) },
    { icon: Camera, label: "كاميرا الهاتف", hint: "استخدمها على الكمبيوتر", go: () => openEntry(entry("phone", "media")) },
  ]

  return (
    <div className="space-y-5">
      {/* حالة الربط */}
      <section
        aria-label={t("حالة الربط")}
        className={`rounded-3xl border p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center gap-4 nx-shadow-soft ${
          linked ? "bg-gradient-to-l from-success/12 via-card to-card" : "bg-card"
        }`}
      >
        <div className={`w-14 h-14 rounded-2xl grid place-items-center shrink-0 ${linked ? "bg-success text-success-foreground" : "bg-muted text-muted-foreground"}`}>
          <Smartphone className="w-7 h-7" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="mb-1"><StatusPill tone={linked ? "success" : phones.length ? "warning" : "neutral"} live={linked}>{t(linked ? "متصل" : phones.length ? "غير متصل" : "غير مقترن")}</StatusPill></div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
            {linked ? t(live?.name ?? "الهاتف متصل") : phones.length ? t("الهاتف غير متصل") : t("لا يوجد هاتف مقترن")}
          </h1>
          <p className="text-sm text-muted-foreground mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {live ? (
              <>
                <span className="inline-flex items-center gap-1"><Wifi className="w-3.5 h-3.5" />{live.ip} · {live.rttMs}ms</span>
                {live.battery > 0 && <span className="inline-flex items-center gap-1"><BatteryMedium className="w-3.5 h-3.5" />{live.battery}%</span>}
              </>
            ) : (
              <span>{phones.length ? t("افتح NexusLink على الهاتف وتأكد أنه على نفس الواي فاي") : t("امسح رمز الاقتران من الهاتف — مرة واحدة فقط")}</span>
            )}
          </p>
        </div>
        <button
          onClick={() => openEntry(linked ? entry("phone", "screen") : entry("phone", "devices"))}
          className="nx-press rounded-2xl bg-primary text-primary-foreground px-5 py-3 text-sm font-semibold"
        >
          {linked ? t("افتح شاشة الهاتف") : t("اربط هاتفًا")}
        </button>
      </section>

      {/* يحتاج إجراء */}
      {vis("todo") && <Panel aria-label={t("يحتاج إجراء")} title={t("يحتاج إجراء")}>
        {todo.length === 0 ? (
          <p className="flex items-center gap-2 text-sm py-1"><CheckCircle2 className="w-4 h-4 text-success" />{t("كل شيء على ما يرام")}</p>
        ) : (
          <ul className="space-y-1">
            {todo.map((x, i) => (
              <li key={i}>
                <button onClick={x.go} className="w-full flex items-center gap-3 py-2 text-start hover:bg-accent/60 rounded-2xl px-2 transition-colors">
                  <span className={`w-8 h-8 rounded-xl grid place-items-center shrink-0 ${toneSoft(x.tone)}`}><x.icon className="w-4 h-4" /></span>
                  <span className="flex-1 text-sm font-medium">{t(x.text)}</span>
                  <ChevronLeft className="w-4 h-4 opacity-50 ltr:rotate-180" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>}

      {/* الرد من الرئيسية مباشرة (system-map §5) — آخر ٣ إشعارات قابلة للرد */}
      {vis("replies") && replyable.length > 0 && (
        <Panel aria-label={t("تنتظر ردك")} title={t("تنتظر ردك")}>
          <div className="space-y-2">
            {replyable.map((n) => <NotificationCard key={n.id} id={n.id} />)}
          </div>
        </Panel>
      )}

      {/* مؤشرات اليوم */}
      {vis("metrics") && (
        <section aria-label={t("مؤشرات اليوم")} className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {metrics.map((m) => (
            <button key={m.label} onClick={m.go} className="nx-press rounded-3xl border bg-card nx-shadow-soft p-4 text-start">
              <div className="text-2xl font-bold tabular-nums" data-no-i18n>{m.value}</div>
              <div className="text-xs text-muted-foreground mt-0.5">{t(m.label)}</div>
            </button>
          ))}
        </section>
      )}

      {/* الإجراءات الأساسية */}
      {vis("actions") && <section aria-label={t("إجراءات سريعة")} className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {actions.map((a) => (
          <ActionTile key={a.label} icon={a.icon} label={t(a.label)} hint={t(a.hint)} onClick={a.go} emphasis={a.primary} />
        ))}
      </section>}

      {/* النشاط الأخير */}
      {vis("recent") && <Panel
        aria-label={t("النشاط الأخير")}
        title={t("النشاط الأخير")}
        actions={active.length > 0 ? <StatusPill tone="warning" live>{active.length} {t("جارٍ")}</StatusPill> : undefined}
      >
        {recent.length === 0 ? (
          <p className="text-sm text-muted-foreground py-1">{t("لا نقل بعد — أرسل ملفًا أو انقل من ملفات الهاتف")}</p>
        ) : (
          <ul className="divide-y">
            {recent.map((j) => (
              <li key={j.id} className="flex items-center gap-3 py-2 text-sm">
                {j.direction === "in" ? <ArrowDownToLine className="w-4 h-4 text-success shrink-0" /> : <ArrowUpFromLine className="w-4 h-4 text-primary shrink-0" />}
                <span className="truncate flex-1" title={j.fileName}>{j.fileName}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{fmtSize(j.totalBytes)}</span>
                <StatusPill tone={j.status === "error" ? "danger" : j.status === "done" ? "success" : j.status === "paused" ? "neutral" : "warning"}>
                  {t(j.status === "done" ? "تم" : j.status === "error" ? "فشل" : j.status === "paused" ? "متوقف" : "جارٍ")}
                </StatusPill>
              </li>
            ))}
          </ul>
        )}
      </Panel>}

      {/* تخصيص الرئيسية */}
      <div className="flex flex-col items-center gap-2 pt-1">
        <button onClick={() => setCustomizing((v) => !v)} className="text-xs text-muted-foreground hover:text-foreground underline-offset-4 hover:underline">
          {t(customizing ? "تم" : "تخصيص الرئيسية")}
        </button>
        {customizing && (
          <div className="flex flex-wrap justify-center gap-2">
            {BLOCKS.map((b) => (
              <button
                key={b.id}
                onClick={() => toggleBlock(b.id)}
                aria-pressed={vis(b.id)}
                className={`rounded-full border px-3 py-1 text-xs transition-colors ${vis(b.id) ? "bg-primary text-primary-foreground border-transparent" : "bg-card text-muted-foreground"}`}
              >
                {t(b.label)}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
