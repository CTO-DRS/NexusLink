"use client"

// FA-files (عقد §14) — تصفح تخزين الهاتف الحقيقي وبث الفيديو إلى مشغل الكمبيوتر
// ============================================================
// · التصفية من خدمة وسائط الهاتف مباشرة (LAN): GET /list?token=&dir=
// · التشغيل: تنزيل تقدمي مؤقت في الطبقة الأصلية (Rust) ثم فتح بالمشغل الافتراضي
//   عند العتبة (2MB أو 1.5ث) — بدون تنزيل كامل قبل المشاهدة.
import { useCallback, useEffect, useRef, useState } from "react"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Smartphone, Film, Play, Loader2, FolderOpen, ChevronLeft, WifiOff, FileText, Download, Upload, Eye, RefreshCw, Image as ImageIcon, Music } from "lucide-react"
import { toast } from "@/components/ui/sonner"
import { fmtSize } from "@/lib/store"
import { fetchAgentMedia, streamPhoneVideo, type AgentMedia } from "@/lib/desktop-files"
import { syncFolder, describeSync, useAutoSyncDir, setAutoSyncDir } from "@/components/nexus/folder-sync"

interface PhoneEntry {
  name: string
  path: string
  isDir: boolean
  size: number
  mtime?: number
  video: boolean
}

const ROOTS = [
  { path: "/storage/emulated/0", label: "الذاكرة كاملة" },
  { path: "/storage/emulated/0/Download", label: "التنزيلات" },
  { path: "/storage/emulated/0/DCIM/Camera", label: "الكاميرا" },
  { path: "/storage/emulated/0/Pictures", label: "الصور" },
  { path: "/storage/emulated/0/Documents", label: "المستندات" },
  { path: "/storage/emulated/0/Movies", label: "الأفلام" },
  { path: "/storage/emulated/0/Android/media/com.whatsapp/WhatsApp/Media", label: "واتساب" },
]

/** متصفح تخزين الهاتف الحقيقي — مضمّن في «الملفات» (المرحلة 3) أو داخل الحوار. */
export function PhoneStorageBrowser({ open }: { open: boolean }) {
  const [media, setMedia] = useState<AgentMedia | null>(null)
  const [state, setState] = useState<"loading" | "offline" | "ready">("loading")
  const [dir, setDir] = useState(ROOTS[0].path)
  const [entries, setEntries] = useState<PhoneEntry[]>([])
  const [busy, setBusy] = useState(false)
  const [streaming, setStreaming] = useState<string | null>(null)

  // Q1 (تكليف 52): إعادة ضبط حالة الفتح ضبطًا أثناء الرندر (النمط الموثق) لا setState متزامن في effect
  const [prevOpen, setPrevOpen] = useState(open)
  if (prevOpen !== open) {
    setPrevOpen(open)
    if (open) setState("loading")
  }

  // نقطة الوسائط من الحالة الموحدة (جاهزية الخدمة على الهاتف)
  useEffect(() => {
    if (!open) return
    void fetchAgentMedia().then((m) => {
      if (m) {
        setMedia(m)
        setState("ready")
      } else {
        setState("offline")
      }
    })
  }, [open])

  const load = useCallback(async () => {
    if (!media) return
    setBusy(true)
    try {
      // FA-18 (تكليف 45): القائمة عبر وكيل نفس الأصل /api/phone-media/list —
      // الوجهة والرمز على السيرفر حصرًا (connect-src 'self' صافية بلا استثناء)
      const r = await fetch(`/api/phone-media/list?dir=${encodeURIComponent(dir)}`)
      const j = (await r.json()) as { ok?: boolean; entries?: PhoneEntry[] }
      setEntries(j.entries ?? [])
    } catch {
      setEntries([])
      toast.error("تعذر الوصول لخدمة وسائط الهاتف على الشبكة")
    } finally {
      setBusy(false)
    }
  }, [media, dir])

  useEffect(() => {
    if (open && state === "ready") void Promise.resolve().then(() => load())
  }, [open, state, load])

  const play = async (e: PhoneEntry) => {
    if (!media) return
    setStreaming(e.path)
    const err = await streamPhoneVideo(media, e.path, e.name, e.size)
    setStreaming(null)
    if (err) toast.error(err)
    else toast.success(`يبدأ البث: ${e.name}`, { description: "يُفتح في المشغل الافتراضي بعد تجهيز أول 2MB" })
  }

  const [saving, setSaving] = useState<string | null>(null)
  const save = async (e: PhoneEntry) => {
    setSaving(e.path)
    const tid = toast.loading(`نقل ${e.name}…`)
    try {
      const r = await fetch("/api/phone-media/save?progress=1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: e.path }),
      })
      // تقدّم حي (NDJSON): نسبة وحجم أثناء النقل ثم النتيجة
      let result: { ok?: boolean; saved?: string; error?: string } = {}
      const reader = r.body?.getReader()
      const dec = new TextDecoder()
      let buf = ""
      while (reader) {
        const { value, done } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        let nl: number
        while ((nl = buf.indexOf("\n")) >= 0) {
          const ln = buf.slice(0, nl)
          buf = buf.slice(nl + 1)
          if (!ln.trim()) continue
          const o = JSON.parse(ln) as { p?: number; t?: number; ok?: boolean; saved?: string; error?: string }
          if (typeof o.p === "number") {
            const pct = o.t ? Math.round((o.p / o.t) * 100) : null
            toast.loading(`نقل ${e.name} — ${pct !== null ? `${pct}% · ` : ""}${fmtSize(o.p)}`, { id: tid })
          } else result = o
        }
      }
      if (result.ok && result.saved) toast.success(`نُقل إلى الكمبيوتر: ${e.name}`, { id: tid, description: result.saved })
      else toast.error(`تعذر نقل ${e.name}`, { id: tid, description: result.error })
    } catch {
      toast.error(`تعذر نقل ${e.name}`, { id: tid })
    } finally {
      setSaving(null)
    }
  }

  // المرحلة 4: رفع من الكمبيوتر إلى المجلد المفتوح في الهاتف (زر أو سحب وإفلات)
  const fileInput = useRef<HTMLInputElement | null>(null)
  const [uploading, setUploading] = useState<{ name: string; done: number; total: number } | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const upload = async (files: FileList | File[]) => {
    const list = Array.from(files)
    for (let i = 0; i < list.length; i++) {
      const f = list[i]
      setUploading({ name: f.name, done: i, total: list.length })
      try {
        const r = await fetch(`/api/phone-media/upload?dir=${encodeURIComponent(dir)}&name=${encodeURIComponent(f.name)}`, {
          method: "POST",
          body: f,
          headers: { "content-type": "application/octet-stream" },
        })
        const j = (await r.json().catch(() => ({}))) as { ok?: boolean; saved?: string; error?: string }
        if (j.ok) toast.success(`أُرسل إلى الهاتف: ${f.name}`, { description: j.saved })
        else toast.error(`تعذر إرسال ${f.name}`, { description: j.error })
      } catch {
        toast.error(`تعذر إرسال ${f.name}`)
      }
    }
    setUploading(null)
    void load()
  }

  // معاينة دون نقل: صور ونصوص وصوت عبر وكيل نفس الأصل
  const kindOf = (n: string): "image" | "audio" | "text" | "pdf" | null => {
    const x = n.toLowerCase()
    if (/\.(jpe?g|png|webp|gif)$/.test(x)) return "image"
    if (/\.(mp3|m4a|ogg|wav)$/.test(x)) return "audio"
    if (/\.(txt|md|log|csv|json)$/.test(x)) return "text"
    if (/\.pdf$/.test(x)) return "pdf"
    return null
  }
  const [preview, setPreview] = useState<{ e: PhoneEntry; kind: "image" | "audio" | "text" | "pdf"; text?: string } | null>(null)
  const openPreview = async (e: PhoneEntry) => {
    const kind = kindOf(e.name)
    if (!kind) return
    if (kind === "text") {
      try {
        const r = await fetch(`/api/phone-media/preview?path=${encodeURIComponent(e.path)}`)
        const t = await r.text()
        setPreview({ e, kind, text: t.slice(0, 200_000) })
      } catch {
        toast.error(`تعذرت معاينة ${e.name}`)
      }
      return
    }
    setPreview({ e, kind })
  }
  const previewSrc = (e: PhoneEntry) => `/api/phone-media/preview?path=${encodeURIComponent(e.path)}`

  // مزامنة هذا المجلد مع ~/Downloads/NexusLink/Sync/<اسمه> بالاتجاهين (بلا حذف)
  const [syncing, setSyncing] = useState(false)
  const autoDir = useAutoSyncDir()
  const runSync = async () => {
    setSyncing(true)
    const tid = toast.loading("مزامنة المجلد…")
    const r = await syncFolder(dir)
    setSyncing(false)
    if (r.ok) toast.success("اكتملت المزامنة", { id: tid, description: `${describeSync(r)} — ${r.localDir ?? ""}` })
    else toast.error("تعذرت المزامنة", { id: tid, description: r.error })
    void load()
  }

  const crumbs = dir.split("/").filter(Boolean)

  return (
    <div className="space-y-3">
        {state === "loading" && (
          <div className="py-14 text-center text-muted-foreground">
            <Loader2 className="w-7 h-7 animate-spin mx-auto mb-2 text-primary" />
            جارٍ البحث عن خدمة وسائط الهاتف…
          </div>
        )}

        {state === "offline" && (
          <div className="py-14 text-center text-muted-foreground">
            <WifiOff className="w-10 h-10 mx-auto mb-2 opacity-40" />
            خدمة الوسائط على الهاتف غير متاحة الآن
            <div className="text-xs mt-2 opacity-70">
              افتح تطبيق NexusLink على الهاتف وتأكد من اتصال نفس الشبكة، ثم أعد المحاولة
            </div>
          </div>
        )}

        {state === "ready" && media && (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline" className="text-[10px]">
                {media.lanIp}:{media.port}
              </Badge>
              {ROOTS.map((r) => (
                <button
                  key={r.path}
                  onClick={() => setDir(r.path)}
                  className={`rounded-full px-3 py-1.5 text-xs border transition-colors ${
                    dir === r.path ? "bg-primary text-primary-foreground border-primary" : "hover:bg-accent"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>

            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              onChange={(ev) => {
                if (ev.target.files?.length) void upload(ev.target.files)
                ev.target.value = ""
              }}
            />
            <div className="flex items-center gap-1 text-xs text-muted-foreground flex-wrap">
              <Button
                size="sm"
                className="h-8 gap-1.5 me-2"
                disabled={!!uploading}
                onClick={() => fileInput.current?.click()}
              >
                {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                {uploading ? `إرسال ${uploading.done + 1}/${uploading.total}` : "إرسال ملفات إلى هذا المجلد"}
              </Button>
              <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={syncing} onClick={() => void runSync()}>
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} /> مزامنة المجلد
              </Button>
              <label className="flex items-center gap-1.5 me-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  className="accent-primary"
                  checked={autoDir === dir}
                  onChange={(ev) => setAutoSyncDir(ev.target.checked ? dir : null)}
                />
                تلقائي كل 5 دقائق
              </label>
              <button onClick={() => setDir(ROOTS[0].path)} className="hover:text-foreground">الجذر</button>
              {crumbs.map((c, i) => (
                <span key={i} className="flex items-center gap-1">
                  <ChevronLeft className="w-3 h-3" />
                  {c}
                </span>
              ))}
            </div>

            <div
              className={`rounded-2xl border bg-card p-2 min-h-[260px] relative transition-colors ${dragOver ? "border-primary bg-primary/5" : ""}`}
              onDragOver={(ev) => { ev.preventDefault(); setDragOver(true) }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(ev) => {
                ev.preventDefault()
                setDragOver(false)
                if (ev.dataTransfer.files?.length) void upload(ev.dataTransfer.files)
              }}
            >
              {dragOver && (
                <div className="absolute inset-0 z-20 grid place-items-center rounded-2xl text-sm font-semibold text-primary pointer-events-none">
                  أفلت الملفات لإرسالها إلى هذا المجلد في الهاتف
                </div>
              )}
              {busy && (
                <div className="absolute inset-0 z-10 grid place-items-center bg-card/70 rounded-2xl">
                  <Loader2 className="w-5 h-5 animate-spin text-primary" />
                </div>
              )}
              {entries.length === 0 && !busy && (
                <div className="py-12 text-center text-muted-foreground text-sm">
                  <Film className="w-8 h-8 mx-auto mb-2 opacity-40" />
                  المجلد فارغ أو غير مسموح — على الهاتف فعّل «كل ملفات الهاتف» من شاشة الإعداد
                </div>
              )}
              <div className="grid sm:grid-cols-2 gap-2">
                {entries.map((e) =>
                  e.isDir ? (
                    <button
                      key={e.path}
                      onClick={() => setDir(e.path)}
                      className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm hover:bg-accent text-start"
                    >
                      <FolderOpen className="w-4 h-4 opacity-70 shrink-0" />
                      <span className="truncate flex-1">{e.name}</span>
                    </button>
                  ) : (
                    <div
                      key={e.path}
                      className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm hover:bg-accent"
                    >
                      {e.video ? (
                        <Film className="w-4 h-4 text-primary shrink-0" />
                      ) : kindOf(e.name) === "image" ? (
                        <ImageIcon className="w-4 h-4 text-primary shrink-0" />
                      ) : kindOf(e.name) === "audio" ? (
                        <Music className="w-4 h-4 text-primary shrink-0" />
                      ) : (
                        <FileText className="w-4 h-4 opacity-70 shrink-0" />
                      )}
                      <span className="truncate flex-1" title={e.name}>{e.name}</span>
                      <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
                        {fmtSize(e.size)}
                      </span>
                      {kindOf(e.name) && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 w-7 p-0 shrink-0"
                          onClick={() => void openPreview(e)}
                          aria-label={`معاينة ${e.name}`}
                          title="معاينة"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 shrink-0"
                        disabled={saving === e.path}
                        onClick={() => void save(e)}
                        aria-label={`نقل ${e.name} إلى الكمبيوتر`}
                      >
                        {saving === e.path ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        نقل
                      </Button>
                      {e.video && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 shrink-0"
                        disabled={streaming === e.path}
                        onClick={() => void play(e)}
                      >
                        {streaming === e.path ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Play className="w-3.5 h-3.5" />
                        )}
                        بث
                      </Button>
                      )}
                    </div>
                  )
                )}
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              البث تقدّمي: يُفتح المشغل الافتراضي بعد تجهيز أول 2MB (أو 1.5ث)، ويستكمل التنزيل
              إلى ملف مؤقت يُحذف عند الخروج. التقديم السريع للنهايات البعيدة يتوفر بعد وصول التنزيل إليها.
            </p>
          </>
        )}

        <Dialog open={!!preview} onOpenChange={(v) => { if (!v) setPreview(null) }}>
          <DialogContent className="sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle className="truncate">{preview?.e.name}</DialogTitle>
              <DialogDescription>معاينة من الهاتف دون نقل — {preview ? fmtSize(preview.e.size) : ""}</DialogDescription>
            </DialogHeader>
            {preview?.kind === "image" && (
              // eslint-disable-next-line @next/next/no-img-element -- مصدر وكيل محلي ديناميكي
              <img src={previewSrc(preview.e)} alt={preview.e.name} className="max-h-[70vh] w-full object-contain rounded-xl bg-muted" />
            )}
            {preview?.kind === "pdf" && (
              <div className="space-y-2">
                <iframe src={previewSrc(preview.e)} title={preview.e.name} className="w-full h-[70vh] rounded-xl border bg-background" />
                <a href={previewSrc(preview.e)} target="_blank" rel="noreferrer" className="text-xs text-primary underline">فتح المستند في نافذة مستقلة</a>
              </div>
            )}
            {preview?.kind === "audio" && <audio src={previewSrc(preview.e)} controls autoPlay className="w-full" />}
            {preview?.kind === "text" && (
              <pre className="max-h-[60vh] overflow-auto rounded-xl bg-muted p-3 text-xs whitespace-pre-wrap" dir="auto">{preview.text}</pre>
            )}
            {preview && (
              <div className="flex justify-end">
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => void save(preview.e)}>
                  <Download className="w-3.5 h-3.5" /> نقل إلى الكمبيوتر
                </Button>
              </div>
            )}
          </DialogContent>
        </Dialog>
    </div>
  )
}

export function PhoneStorageModal({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Smartphone className="w-5 h-5" /> تخزين الهاتف الحقيقي
          </DialogTitle>
          <DialogDescription>
            تصفح فيديوهات الهاتف وبثّها مباشرة إلى مشغل الكمبيوتر الافتراضي — بدون تنزيل كامل
          </DialogDescription>
        </DialogHeader>
        <PhoneStorageBrowser open={open} />
      </DialogContent>
    </Dialog>
  )
}
