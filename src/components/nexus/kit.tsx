"use client"

// NexusLink — مكونات نظام التصميم المشتركة (المرحلة 2، docs/ia/system-map.md)
// =============================================================================
// كل شاشة تُبنى من هذه القطع بدل تكرار نفس البطاقة/حالة الفراغ بأشكال مختلفة:
// · PageHeader — عنوان الشاشة ووصفها وإجراءها الرئيسي (الإجابة على «ما هذه الشاشة؟»).
// · Panel — قسم داخل الشاشة بعنوان وإجراءات ثانوية.
// · StateView — حالات التحميل/الفراغ/الخطأ/عدم الاتصال بصياغة واحدة وإجراء واضح.
// · StatusPill — حالة مختصرة بلون دلالي (success/warning/danger/info/neutral).
// · ActionTile — إجراء أساسي كبير (الرئيسية واختصارات الأقسام).
import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"
import { Loader2, Inbox, AlertTriangle, WifiOff } from "lucide-react"
import { cn } from "@/lib/utils"

export type Tone = "success" | "warning" | "danger" | "info" | "neutral" | "primary"

const TONE_SOFT: Record<Tone, string> = {
  success: "bg-success/12 text-success",
  warning: "bg-warning/18 text-warning-foreground dark:text-warning",
  danger: "bg-destructive/12 text-destructive",
  info: "bg-info/12 text-info",
  neutral: "bg-muted text-muted-foreground",
  primary: "bg-primary/12 text-primary",
}

const TONE_SOLID: Record<Tone, string> = {
  success: "bg-success text-success-foreground",
  warning: "bg-warning text-warning-foreground",
  danger: "bg-destructive text-white",
  info: "bg-info text-info-foreground",
  neutral: "bg-muted-foreground text-background",
  primary: "bg-primary text-primary-foreground",
}

export function toneSoft(t: Tone) {
  return TONE_SOFT[t]
}
export function toneSolid(t: Tone) {
  return TONE_SOLID[t]
}

export function PageHeader({
  title,
  description,
  icon: Icon,
  actions,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  icon?: LucideIcon
  actions?: ReactNode
  className?: string
}) {
  return (
    <header className={cn("flex flex-col sm:flex-row sm:items-end gap-3 mb-5", className)}>
      <div className="flex items-start gap-3 flex-1 min-w-0">
        {Icon && (
          <div className="w-11 h-11 rounded-2xl bg-primary/12 text-primary grid place-items-center shrink-0">
            <Icon className="w-5 h-5" />
          </div>
        )}
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight leading-tight">{title}</h1>
          {description && <p className="text-sm text-muted-foreground mt-1 leading-relaxed">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </header>
  )
}

export function Panel({
  title,
  actions,
  children,
  className,
  bodyClassName,
  "aria-label": ariaLabel,
}: {
  title?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
  "aria-label"?: string
}) {
  return (
    <section aria-label={ariaLabel} className={cn("rounded-3xl border bg-card nx-shadow-soft", className)}>
      {(title || actions) && (
        <div className="flex items-center justify-between gap-2 px-4 pt-4">
          {title && <h2 className="text-sm font-semibold text-muted-foreground">{title}</h2>}
          {actions && <div className="flex items-center gap-1.5">{actions}</div>}
        </div>
      )}
      <div className={cn("p-4", (title || actions) && "pt-2", bodyClassName)}>{children}</div>
    </section>
  )
}

const STATE_ICON = { loading: Loader2, empty: Inbox, error: AlertTriangle, offline: WifiOff } as const

export function StateView({
  kind,
  title,
  hint,
  action,
  icon,
  compact,
  className,
}: {
  kind: keyof typeof STATE_ICON
  title: ReactNode
  hint?: ReactNode
  action?: ReactNode
  icon?: LucideIcon
  compact?: boolean
  className?: string
}) {
  const Icon = icon ?? STATE_ICON[kind]
  const tone: Tone = kind === "error" ? "danger" : kind === "offline" ? "warning" : kind === "loading" ? "primary" : "neutral"
  return (
    <div
      role={kind === "error" ? "alert" : "status"}
      aria-live="polite"
      className={cn("flex flex-col items-center text-center", compact ? "py-6 gap-2" : "py-12 gap-3", className)}
    >
      <div className={cn("rounded-2xl grid place-items-center", compact ? "w-10 h-10" : "w-14 h-14", toneSoft(tone))}>
        <Icon className={cn(compact ? "w-5 h-5" : "w-7 h-7", kind === "loading" && "animate-spin")} />
      </div>
      <div className={cn("font-semibold", compact ? "text-sm" : "text-base")}>{title}</div>
      {hint && <p className="text-sm text-muted-foreground max-w-sm leading-relaxed">{hint}</p>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  )
}

export function StatusPill({ tone, children, live, className }: { tone: Tone; children: ReactNode; live?: boolean; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium", toneSoft(tone), className)}>
      {live && <span className="w-1.5 h-1.5 rounded-full bg-current nexus-live" />}
      {children}
    </span>
  )
}

export function ActionTile({
  icon: Icon,
  label,
  hint,
  onClick,
  emphasis,
}: {
  icon: LucideIcon
  label: ReactNode
  hint?: ReactNode
  onClick: () => void
  emphasis?: boolean
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "nx-press rounded-3xl border p-4 text-start focus-visible:outline-2 focus-visible:outline-ring",
        emphasis ? "bg-primary text-primary-foreground border-transparent" : "bg-card nx-shadow-soft",
      )}
    >
      <Icon className={cn("w-6 h-6 mb-3", !emphasis && "text-primary")} />
      <div className="font-semibold">{label}</div>
      {hint && <div className={cn("text-xs mt-0.5", emphasis ? "opacity-80" : "text-muted-foreground")}>{hint}</div>}
    </button>
  )
}
