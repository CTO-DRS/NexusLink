"use client"
// نوافذ تطبيقات الهاتف §48 — إيقاف افتراضي هنا وعلى الهاتف، وفتح
// نافذة يحتاج موافقة MediaProjection على الهاتف. حد صريح: تطبيق
// آمن/DRM أو غير قابل لتعدد النوافذ قد يرفضه النظام أو يعرضه
// أسود؛ اللوحة تقول «محاولة» لا نجاحًا مؤكدًا حتى يرى المستخدم.
import { useState } from "react"
import { AppWindow, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { cmdAppWindow } from "@/lib/guard-socket"
import type { AppEntry } from "@/lib/guard-store"
import { GuardCard } from "./guard-bits"
import { allocateWindowPort } from "@/lib/nexus/app-windows-core"
import { AppWindowStream } from "./app-window-stream"

type Win = { id: string; pkg: string; name: string; port: number }

export function AppWindowsPanel({ apps }: { apps: AppEntry[] }) {
  const [enabled, setEnabled] = useState(false)
  const [wins, setWins] = useState<Win[]>([])
  const [seq, setSeq] = useState(0)

  const open = (a: AppEntry) => {
    if (!enabled || wins.some((w) => w.pkg === a.pkg) || wins.length >= 4) return
    const port = allocateWindowPort(wins.map((w) => w.port))
    if (port === null) return
    const id = `aw-${seq + 1}`
    setSeq(seq + 1)
    setWins([...wins, { id, pkg: a.pkg, name: a.name, port }])
    cmdAppWindow("window-open", { pkg: a.pkg, name: a.name })
  }
  const close = (w: Win) => {
    setWins(wins.filter((x) => x.id !== w.id))
    cmdAppWindow("window-close", { id: w.id })
    // تنظيف مستقبل النافذة في Rust: إسقاط إطاراتها العابرة وتجميعها
    const core = (window as unknown as {
      __TAURI__?: { core?: { invoke?: (c: string, a?: Record<string, unknown>) => Promise<unknown> } }
    }).__TAURI__?.core
    void core?.invoke?.("hw_stream_close_window", { port: w.port }).catch(() => {})
  }

  return (
    <GuardCard
      title="نوافذ التطبيقات على الكمبيوتر"
      icon={AppWindow}
      extra={<Switch checked={enabled} onCheckedChange={setEnabled} />}
    >
      {!enabled ? (
        <p className="text-[11px] text-muted-foreground">
          مغلقة افتراضيًا. فعّلها هنا وعلى الهاتف، وفتح أي نافذة يحتاج
          موافقة مشاركة الشاشة على الهاتف.
        </p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {apps.slice(0, 24).map((a) => (
              <Button
                key={a.pkg}
                size="sm"
                variant="outline"
                className="h-7 rounded-xl text-[11px]"
                disabled={wins.some((w) => w.pkg === a.pkg) || wins.length >= 4}
                onClick={() => open(a)}
              >
                {a.name}
              </Button>
            ))}
          </div>
          {wins.map((w) => (
            <div
              key={w.id}
              className="rounded-2xl border border-border/60 bg-black/40 p-3"
              onClick={(e) => {
                const r = (e.currentTarget as HTMLDivElement).getBoundingClientRect()
                cmdAppWindow("window-input", {
                  id: w.id,
                  x: (e.clientX - r.left) / r.width,
                  y: (e.clientY - r.top) / r.height,
                })
              }}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium">{w.name}</span>
                <span className="flex items-center gap-2">
                  <Badge variant="outline" className="text-[10px]">
                    محاولة إطلاق — أكّد على الهاتف
                  </Badge>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 w-6 p-0"
                    onClick={(e) => { e.stopPropagation(); close(w) }}
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </span>
              </div>
              <AppWindowStream port={w.port} />
              <p className="mt-2 text-center text-[11px] text-muted-foreground">
                النقر هنا يوجَّه لشاشة هذا التطبيق فقط.
              </p>
            </div>
          ))}
        </div>
      )}
    </GuardCard>
  )
}
