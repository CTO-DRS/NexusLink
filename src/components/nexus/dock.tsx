"use client"

// NexusLink — شريط الأقسام (إعادة الهيكلة 2026-12-31): 6 أقسام بدل 15 شاشة متساوية.
// الشاشات الفرعية لكل قسم في SectionTabs أعلى المحتوى (src/lib/nav.ts).
import { useNexus } from "@/lib/store"
import { useComms } from "@/lib/comms-store"
import { useGuard } from "@/lib/guard-store"
import { useProd } from "@/lib/prod-store"
import { useI18n } from "@/lib/i18n"
import { SECTIONS, activeEntry, useUiMode, visibleSections, type NavEntry, type SectionId } from "@/lib/nav"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Home, Smartphone, Monitor, ShieldCheck, Workflow, Settings2, MonitorSmartphone } from "lucide-react"
import type { LucideIcon } from "lucide-react"

const ICONS: Record<SectionId, LucideIcon> = {
  home: Home,
  phone: Smartphone,
  pc: Monitor,
  protect: ShieldCheck,
  smart: Workflow,
  settings: Settings2,
}

/** آخر شاشة فُتحت في كل قسم — العودة للقسم تعيدك حيث كنت */
const lastInSection: Partial<Record<SectionId, string>> = {}

export function openEntry(e: NavEntry) {
  const sec = SECTIONS.find((x) => x.entries.includes(e))
  if (sec) lastInSection[sec.id] = e.key
  const g = useGuard.getState()
  if (e.guardTab) g.setTab(e.guardTab)
  else if (e.view === "guard" && g.tab === "touch") g.setTab("dashboard")
  useNexus.getState().setView(e.view)
}

export function Dock() {
  const { view, transfers } = useNexus()
  const guardTab = useGuard((s) => s.tab)
  const { t } = useI18n()
  const unreadNotifs = useComms((s) => s.notifications.filter((n) => n.status === "new").length)
  const unreadMsgs = useComms((s) => s.conversations.reduce((acc, c) => acc + c.unread, 0))
  const ringing = useGuard((s) => s.ringing)
  const lostActive = useGuard((s) => s.lost.active)
  const unseenClips = useProd((s) => s.unseenClips)
  const activeCount = transfers.filter((x) => x.status === "active" || x.status === "queued").length
  const { section: cur } = activeEntry(view, guardTab)
  const sections = visibleSections(useUiMode())

  const badge: Partial<Record<SectionId, { n?: number; alert?: boolean; tone: string }>> = {
    phone: activeCount + unreadNotifs + unreadMsgs > 0
      ? { n: activeCount + unreadNotifs + unreadMsgs, tone: unreadNotifs + unreadMsgs > 0 ? "bg-destructive" : "bg-warning" }
      : undefined,
    pc: unseenClips > 0 ? { n: unseenClips, tone: "bg-primary" } : undefined,
    protect: ringing || lostActive ? { alert: true, tone: "bg-destructive" } : undefined,
  }

  return (
    <nav aria-label={t("التنقل الرئيسي")} className="fixed bottom-3 inset-x-0 z-50 flex justify-center px-2">
      <div className="flex items-end gap-1 rounded-3xl border bg-card/90 backdrop-blur-xl nx-shadow-lift px-1.5 py-1.5 max-w-[98vw]">
        {sections.map((s) => {
          const active = s.id === cur.id
          const Icon = ICONS[s.id]
          const label = t(s.label)
          const b = badge[s.id]
          return (
            <Tooltip key={s.id}>
              <TooltipTrigger asChild>
                <button
                  onClick={() => {
                    const key = lastInSection[s.id]
                    openEntry(s.entries.find((e) => e.key === key) ?? s.entries[0])
                  }}
                  aria-label={label}
                  aria-current={active ? "page" : undefined}
                  className={`relative flex flex-col items-center gap-0.5 rounded-2xl px-3 sm:px-5 py-2 transition-all duration-200 focus-visible:outline-2 focus-visible:outline-ring ${
                    active
                      ? "bg-primary text-primary-foreground shadow-lg shadow-primary/30"
                      : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                  }`}
                >
                  <Icon className="w-5 h-5" strokeWidth={active ? 2.4 : 2} />
                  <span className="text-[10px] sm:text-[11px] font-medium hidden min-[380px]:block">{label}</span>
                  {b && (
                    <span
                      className={`absolute -top-1 -end-1 min-w-4 h-4 px-1 rounded-full ${b.tone} text-[9px] font-bold text-white grid place-items-center`}
                    >
                      {b.alert ? <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" /> : (b.n ?? 0) > 99 ? "99+" : b.n}
                    </span>
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">{label}</TooltipContent>
            </Tooltip>
          )
        })}
      </div>
    </nav>
  )
}

/** شريط الشاشات الفرعية للقسم الحالي (يظهر حين للقسم أكثر من شاشة) */
export function SectionTabs() {
  const view = useNexus((s) => s.view)
  const guardTab = useGuard((s) => s.tab)
  const { t } = useI18n()
  const { section: full, entry } = activeEntry(view, guardTab)
  const mode = useUiMode()
  // في الوضع المبسط تُخفى الشاشات المتقدمة من الشريط — إلا الشاشة المفتوحة الآن (لا يضيع موقع المستخدم)
  const section = { ...full, entries: full.entries.filter((e) => mode === "full" || !e.advanced || e.key === entry.key) }
  if (section.entries.length < 2) return null
  return (
    <div role="tablist" aria-label={t(section.label)} className="mb-4 -mx-1 overflow-x-auto">
      <div className="flex gap-1.5 px-1 min-w-max">
        {section.entries.map((e) => {
          const on = e.key === entry.key
          return (
            <button
              key={e.key}
              role="tab"
              aria-selected={on}
              title={t(e.hint)}
              onClick={() => openEntry(e)}
              className={`rounded-full px-4 py-2 text-sm font-medium border transition-colors ${
                on ? "bg-foreground text-background border-foreground" : "bg-card hover:bg-accent text-muted-foreground"
              }`}
            >
              {t(e.label)}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function DockIcon() {
  return <MonitorSmartphone className="w-4 h-4" />
}
