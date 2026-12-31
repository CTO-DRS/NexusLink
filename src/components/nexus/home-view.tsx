"use client"

// NexusLink — الرئيسية (إعادة الهيكلة 2026-12-31): مركز إدارة لا مجموعة بطاقات.
// الترتيب حسب الأولوية: حالة الربط ← ما يحتاج إجراء ← الإجراءات الأساسية ← النشاط الأخير.
// كل رقم هنا من الحالة الحية (أجهزة/نقل/إشعارات/حماية) — لا أرقام تقديرية.
import { useNexus, fmtSize } from "@/lib/store"
import { useGuard } from "@/lib/guard-store"
import { useComms } from "@/lib/comms-store"
import { useI18n } from "@/lib/i18n"
import { SECTIONS } from "@/lib/nav"
import { openEntry } from "@/components/nexus/dock"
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

  const phones = devices.filter((d) => d.kind === "phone" || d.kind === "tablet")
  const live = phones.find((d) => d.state === "connected")
  const linked = !!live || phoneOnline
  const active = transfers.filter((x) => x.status === "active" || x.status === "queued")
  const failed = transfers.filter((x) => x.status === "error")
  const newNotifs = notifs.filter((n) => n.status === "new")
  const recent = [...transfers].slice(-5).reverse()

  const todo: { icon: LucideIcon; text: string; tone: string; go: () => void }[] = []
  if (!phones.length) todo.push({ icon: Link2, text: "اربط هاتفك لتبدأ", tone: "text-primary", go: () => openEntry(entry("phone", "devices")) })
  else if (!linked) todo.push({ icon: Wifi, text: "الهاتف غير متصل الآن — افتح التطبيق على الهاتف", tone: "text-amber-600", go: () => openEntry(entry("phone", "devices")) })
  if (ringing || lostActive) todo.push({ icon: ShieldAlert, text: lostActive ? "وضع الفقدان مفعّل" : "الهاتف يرن الآن", tone: "text-red-600", go: () => openEntry(entry("protect", "guard")) })
  if (failed.length) todo.push({ icon: ArrowUpFromLine, text: `${failed.length} نقل فشل`, tone: "text-red-600", go: () => openEntry(entry("phone", "transfers")) })
  if (newNotifs.length + unreadMsgs) todo.push({ icon: BellRing, text: `${newNotifs.length + unreadMsgs} إشعار ورسالة جديدة`, tone: "text-primary", go: () => openEntry(entry("phone", "comms")) })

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
        className={`rounded-3xl border p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center gap-4 ${
          linked ? "bg-gradient-to-l from-emerald-500/10 to-transparent" : "bg-card"
        }`}
      >
        <div className={`w-14 h-14 rounded-2xl grid place-items-center shrink-0 ${linked ? "bg-emerald-500 text-white" : "bg-muted text-muted-foreground"}`}>
          <Smartphone className="w-7 h-7" />
        </div>
        <div className="flex-1 min-w-0">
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
          className="rounded-2xl bg-primary text-primary-foreground px-5 py-3 text-sm font-semibold shadow-lg shadow-primary/25 hover:opacity-95 transition"
        >
          {linked ? t("افتح شاشة الهاتف") : t("اربط هاتفًا")}
        </button>
      </section>

      {/* يحتاج إجراء */}
      <section aria-label={t("يحتاج إجراء")} className="rounded-3xl border bg-card p-4">
        <h2 className="text-sm font-semibold text-muted-foreground mb-2">{t("يحتاج إجراء")}</h2>
        {todo.length === 0 ? (
          <p className="flex items-center gap-2 text-sm py-2"><CheckCircle2 className="w-4 h-4 text-emerald-600" />{t("كل شيء على ما يرام")}</p>
        ) : (
          <ul className="divide-y">
            {todo.map((x, i) => (
              <li key={i}>
                <button onClick={x.go} className="w-full flex items-center gap-3 py-2.5 text-start hover:bg-accent/50 rounded-xl px-2">
                  <x.icon className={`w-4 h-4 shrink-0 ${x.tone}`} />
                  <span className="flex-1 text-sm">{t(x.text)}</span>
                  <ChevronLeft className="w-4 h-4 opacity-50 rtl:rotate-0 ltr:rotate-180" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* الإجراءات الأساسية */}
      <section aria-label={t("إجراءات سريعة")} className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {actions.map((a) => (
          <button
            key={a.label}
            onClick={a.go}
            className={`group rounded-3xl border p-4 text-start transition hover:-translate-y-0.5 hover:shadow-lg ${
              a.primary ? "bg-foreground text-background" : "bg-card"
            }`}
          >
            <a.icon className={`w-6 h-6 mb-3 ${a.primary ? "" : "text-primary"}`} />
            <div className="font-semibold">{t(a.label)}</div>
            <div className={`text-xs mt-0.5 ${a.primary ? "opacity-70" : "text-muted-foreground"}`}>{t(a.hint)}</div>
          </button>
        ))}
      </section>

      {/* النشاط الأخير */}
      <section aria-label={t("النشاط الأخير")} className="rounded-3xl border bg-card p-4">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-sm font-semibold text-muted-foreground">{t("النشاط الأخير")}</h2>
          {active.length > 0 && <span className="text-xs rounded-full bg-amber-500/15 text-amber-700 px-2 py-0.5">{active.length} {t("جارٍ")}</span>}
        </div>
        {recent.length === 0 ? (
          <p className="text-sm text-muted-foreground py-2">{t("لا نقل بعد — أرسل ملفًا أو انقل من ملفات الهاتف")}</p>
        ) : (
          <ul className="divide-y">
            {recent.map((j) => (
              <li key={j.id} className="flex items-center gap-3 py-2 text-sm">
                {j.direction === "in" ? <ArrowDownToLine className="w-4 h-4 text-emerald-600 shrink-0" /> : <ArrowUpFromLine className="w-4 h-4 text-primary shrink-0" />}
                <span className="truncate flex-1" title={j.fileName}>{j.fileName}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{fmtSize(j.totalBytes)}</span>
                <span className={`text-xs ${j.status === "error" ? "text-red-600" : j.status === "done" ? "text-emerald-600" : "text-amber-600"}`}>
                  {t(j.status === "done" ? "تم" : j.status === "error" ? "فشل" : j.status === "paused" ? "متوقف" : "جارٍ")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
