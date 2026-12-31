"use client"

// مزامنة مجلد الهاتف ↔ الكمبيوتر (system-map §5): يدوية من «ملفات الهاتف» أو تلقائية
// كل 5 دقائق ما دام التطبيق مفتوحًا. لا حذف أبدًا؛ التعارض يُبلَّغ فقط.
import { useEffect, useSyncExternalStore } from "react"
import { toast } from "@/components/ui/sonner"

const KEY = "nexus-autosync-dir"
const EVT = "nexus-autosync"
export const AUTO_SYNC_MS = 5 * 60_000

export interface SyncResult {
  ok: boolean
  error?: string
  localDir?: string
  toPc?: string[]
  toPhone?: string[]
  conflicts?: string[]
  failed?: string[]
}

export async function syncFolder(phoneDir: string): Promise<SyncResult> {
  try {
    const r = await fetch("/api/phone-media/sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ phoneDir, mode: "both" }),
    })
    return (await r.json()) as SyncResult
  } catch {
    return { ok: false, error: "network" }
  }
}

export function describeSync(r: SyncResult): string {
  const a = r.toPc?.length ?? 0
  const b = r.toPhone?.length ?? 0
  const c = r.conflicts?.length ?? 0
  const f = r.failed?.length ?? 0
  const parts = [`${a} إلى الكمبيوتر`, `${b} إلى الهاتف`]
  if (c) parts.push(`${c} تعارض لم يُلمس`)
  if (f) parts.push(`${f} فشل`)
  return parts.join(" · ")
}

export function getAutoSyncDir(): string | null {
  if (typeof window === "undefined") return null
  try { return localStorage.getItem(KEY) } catch { return null }
}
export function setAutoSyncDir(dir: string | null) {
  try { if (dir) localStorage.setItem(KEY, dir); else localStorage.removeItem(KEY) } catch {}
  window.dispatchEvent(new Event(EVT))
}
function subscribe(cb: () => void) {
  window.addEventListener(EVT, cb)
  window.addEventListener("storage", cb)
  return () => { window.removeEventListener(EVT, cb); window.removeEventListener("storage", cb) }
}
export function useAutoSyncDir(): string | null {
  return useSyncExternalStore(subscribe, getAutoSyncDir, () => null)
}

/** يعمل في الخلفية داخل التطبيق: مزامنة المجلد المختار كل 5 دقائق (صامتة إلا عند نسخ أو تعارض) */
export function FolderSyncDaemon() {
  const dir = useAutoSyncDir()
  useEffect(() => {
    if (!dir) return
    let busy = false
    const tick = async () => {
      if (busy) return
      busy = true
      const r = await syncFolder(dir)
      busy = false
      if (!r.ok) return // الهاتف غير متصل: نحاول في الدورة التالية بصمت
      const moved = (r.toPc?.length ?? 0) + (r.toPhone?.length ?? 0)
      if (moved || r.conflicts?.length) toast.success("مزامنة تلقائية", { description: describeSync(r) })
    }
    const id = window.setInterval(() => void tick(), AUTO_SYNC_MS)
    return () => window.clearInterval(id)
  }, [dir])
  return null
}
