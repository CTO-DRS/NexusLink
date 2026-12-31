"use client"

/**
 * الإعدادات — إعادة بناء كاملة للمرحلة 11:
 * المظهر والتباين · اللغة · الإتاحة · الاختصارات (تخصيص كامل) · الأداء · التحديث · حول
 */
import { useCallback, useEffect, useState } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { useNexus, SHORTCUT_META, type ShortcutAction } from "@/lib/store"
import { useI18n, announce, LANGS, langMeta } from "@/lib/i18n"
import {
  Moon, Sun, Languages, ShieldCheck, Wifi, Cpu, Info, Radio, Contrast,
  Accessibility, Keyboard, Gauge, HardDriveDownload, Sparkles, RotateCcw,
  Ear, Volume2, CheckCircle2, AlertTriangle, Rocket, Package, Globe,
  FolderSync, Plus, Trash2, FolderOpen, MonitorPlay, Camera, Mic,
  Lock, Fingerprint, ScrollText, History, Type, Store, RefreshCw, Building2,
  Ban, Tag, Network, CloudOff, ArrowUpDown, Search, ChevronLeft, ChevronRight,
} from "lucide-react"
import { toast } from "@/components/ui/sonner"
import { pickFolder } from "@/lib/desktop-files"
import { tauriInvoke } from "@/lib/tauri"
import { BackupShieldCard } from "@/components/nexus/settings/backup-shield-card"
import { DeveloperCard } from "@/components/nexus/settings/developer-card"
import { CloudModeCard } from "@/components/nexus/settings/cloud-mode-card"
import { useUiMode, setUiMode } from "@/lib/nav"

const SHORTCUT_ORDER: ShortcutAction[] = [
  "palette", "help", "sendFile", "lock", "theme", "lang", "contrast", "speedtest", "dnd",
  "devices", "files", "transfers", "comms", "security", "tools", "settings",
]

// اختصارات سطح المكتب فقط — تظهر في إعدادات الاختصارات داخل نافذة Tauri حصراً
const DESKTOP_ONLY_ACTIONS: ReadonlySet<ShortcutAction> = new Set(["sendClipboard", "toggleWindow"])
const IS_DESKTOP_WINDOW =
  typeof window !== "undefined" && new URLSearchParams(window.location.search).has("desktop")

function SectionTitle({ icon: Icon, title, desc }: { icon: typeof Info; title: string; desc?: string }) {
  return (
    <div className="flex items-center gap-3">
      <div className="w-9 h-9 rounded-xl bg-primary/12 text-primary grid place-items-center shrink-0">
        <Icon className="w-4.5 h-4.5" />
      </div>
      <div className="min-w-0">
        <Label className="text-sm font-semibold">{title}</Label>
        {desc && <p className="text-xs text-muted-foreground leading-5">{desc}</p>}
      </div>
    </div>
  )
}

export function SettingsView() {
  // إعادة الهيكلة (طلب المالك «الحادي عشر»): صفحة رئيسية بالأقسام،
  // وكل قسم صفحة مستقلة — بدل صفحة واحدة طويلة فيها كل شيء.
  const [page, setPage] = useState<SettingsPageId | null>(null)
  const [query, setQuery] = useState("")
  const show = (id: SettingsPageId) => page === id

  const {
    theme, toggleTheme, contrast, setContrast, fontScale, setFontScale,
    motion, setMotion, srMode, setSrMode,
    shortcuts, setShortcut, resetShortcuts,
    autostart, setAutostart, silentUpdates, setSilentUpdates, batterySaver, setBatterySaver,
    setOnboardingOpen, setShortcutsHelpOpen, setView,
  } = useNexus()
  const { t, lang, setLang } = useI18n()
  const [recording, setRecording] = useState<ShortcutAction | null>(null)
  const [conflict, setConflict] = useState<string>("")
  const [verInfo, setVerInfo] = useState<string>("")
  const [checking, setChecking] = useState(false)

  // capture a new combo while recording
  useEffect(() => {
    if (!recording) return
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === "Escape") {
        setRecording(null)
        setConflict("")
        return
      }
      if (["Control", "Alt", "Shift", "Meta"].includes(e.key)) return
      const parts: string[] = []
      if (e.ctrlKey || e.metaKey) parts.push("Ctrl")
      if (e.altKey) parts.push("Alt")
      if (e.shiftKey) parts.push("Shift")
      let key = e.key.length === 1 ? e.key.toUpperCase() : e.key
      if (!parts.length && !/^[A-Z0-9]$/.test(key)) {
        // require a modifier for non-alphanumeric
        setConflict(t("استخدم مفتاحاً معدّلاً (Ctrl/Alt/Shift)"))
        return
      }
      parts.push(key)
      const combo = parts.join("+")
      const owner = (Object.entries(shortcuts) as [ShortcutAction, string][]).find(([, c]) => c === combo)
      if (owner && owner[0] !== recording) {
        setConflict(`${t("مستخدم بالفعل لـ")}: ${t(SHORTCUT_META[owner[0]])}`)
        return
      }
      setShortcut(recording, combo)
      setRecording(null)
      setConflict("")
      announce(`${t("تم حفظ اختصار")} ${t(SHORTCUT_META[recording])}`)
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [recording, shortcuts, setShortcut, t])

  const checkUpdate = useCallback(async () => {
    setChecking(true)
    try {
      const r = await fetch("/api/version", { cache: "no-store" })
      const j = await r.json()
      setVerInfo(j.latest === j.current ? t("أنت على أحدث إصدار") + ` (v${j.current})` : `${t("يتوفر تحديث")} v${j.latest}`)
    } catch {
      setVerInfo(t("تعذر الفحص"))
    } finally {
      setChecking(false)
    }
  }, [t])

  const devices = useNexus((s) => s.devices)
  const connected = devices.filter((d) => d.state === "connected").length

  // FA-power (عقد §12) — إعدادات أمان سطح المكتب (وضع نافذة Tauri فقط):
  // القفل التلقائي عند ابتعاد الهاتف (منارة القرب) — يقرؤها Rust من status.desktop.security
  const [autoLock, setAutoLock] = useState<boolean | null>(null)
  useEffect(() => {
    if (!IS_DESKTOP_WINDOW) return
    void fetch("/api/desktop/shortcuts", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => setAutoLock(typeof j?.security?.autoLock === "boolean" ? j.security.autoLock : true))
      .catch(() => setAutoLock(true))
  }, [])
  const putAutoLock = (v: boolean) => {
    setAutoLock(v)
    void fetch("/api/desktop/shortcuts", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ security: { autoLock: v } }),
    }).catch(() => null)
    announce(v ? t("القفل التلقائي مفعّل") : t("القفل التلقائي معطل"))
  }

  // FA-files (عقد §14) — أزواج مزامنة المجلدات الأصلية (نافذة Tauri فقط)
  interface SyncPair { id: string; name: string; localDir: string; phoneDir: string; enabled: boolean }
  const [syncPairs, setSyncPairs] = useState<SyncPair[] | null>(null)
  useEffect(() => {
    if (!IS_DESKTOP_WINDOW) return
    void fetch("/api/desktop/shortcuts", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => setSyncPairs(Array.isArray(j?.sync?.pairs) ? j.sync.pairs : []))
      .catch(() => setSyncPairs([]))
  }, [])
  const putSyncPairs = (pairs: SyncPair[]) => {
    setSyncPairs(pairs)
    void fetch("/api/desktop/shortcuts", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sync: { pairs } }),
    })
      .then((r) => r.json())
      .then((j) => { if (!j?.ok) throw new Error(j?.error) })
      .catch(() => toast.error(t("تعذر حفظ أزواج المزامنة")))
  }
  // FA-media (عقد §15) — حالة الوسائط من محرك Rust الأصلي (بطاقة إعدادات سطح المكتب)
  interface VcamGuide { title?: string; steps?: string[] }
  interface VcamStatus {
    video: { driver: string; ok: boolean; guide: VcamGuide | null }
    audio: { driver: string; ok: boolean; guide: VcamGuide | null }
  }
  interface MediaStatus { screen: { on: boolean; fps?: number; quality?: string }; vcam: { video: boolean; audio: boolean } }
  const [mediaStatus, setMediaStatus] = useState<MediaStatus | null>(null)
  const [vcamStatus, setVcamStatus] = useState<VcamStatus | null>(null)
  const refreshMedia = useCallback(() => {
    if (!IS_DESKTOP_WINDOW) return
    void tauriInvoke<MediaStatus>("media_status")
      .then((r) => setMediaStatus(r))
      .catch(() => null)
    void tauriInvoke<VcamStatus>("media_vcam_status")
      .then((r) => setVcamStatus(r))
      .catch(() => null)
  }, [])
  useEffect(() => {
    if (!IS_DESKTOP_WINDOW) return
    refreshMedia()
    const iv = setInterval(refreshMedia, 5000)
    return () => clearInterval(iv)
  }, [refreshMedia])
  const toggleVcam = async (on: boolean) => {
    try {
      if (on) {
        const r = await tauriInvoke<{ ok: boolean; status: VcamStatus }>("media_vcam_start", { video: true, audio: true })
        setVcamStatus(r.status)
        const okV = r.status?.video?.ok
        const okA = r.status?.audio?.ok
        if (okV && okA) toast.success(t("الويب كام والميكروفون الافتراضي جاهزان — الهاتف سيبدأ البث"))
        else if (okV || okA) toast.info(t("جزء من الأجهزة جاهز — راجع الإرشاد في البطاقة"))
        else toast.error(t("لا درايفر كاميرا/صوت افتراضي — اتبع الإرشاد"))
      } else {
        await tauriInvoke("media_vcam_stop")
        toast.success(t("أُوقفت الأجهزة الافتراضية"))
      }
    } catch (e) {
      toast.error(String(e).slice(0, 160))
    }
    setTimeout(refreshMedia, 400)
  }
  const addSyncPair = async () => {
    const dir = await pickFolder()
    if (!dir) {
      toast.error(t("اختر مجلدًا من نافذة النظام"))
      return
    }
    const cur = syncPairs ?? []
    if (cur.some((p) => p.localDir === dir)) {
      toast.error(t("هذا المجلد مُزامن بالفعل"))
      return
    }
    if (cur.length >= 12) {
      toast.error(t("الحد الأقصى 12 زوجًا"))
      return
    }
    const id = "pair-" + Math.random().toString(36).slice(2, 8)
    const name = dir.split(/[\\/]/).filter(Boolean).pop() || id
    putSyncPairs([...cur, { id, name, localDir: dir, phoneDir: "/Sync/" + id, enabled: true }])
    announce(t("أُضيف زوج المزامنة"))
  }

  // ===========================================================================
  // FA-harden (عقد §16) — قفل التطبيق + الخمول + المحدّث الموقّع + سجل التدقيق
  // ===========================================================================
  interface AppLockCfg { enabled: boolean; idleLockMin: number; biometric: boolean; hasPin: boolean }
  interface HardeningCfg { appLock: AppLockCfg; idle: { optMinutes: number; reducePolling: boolean }; updater: { autoCheck: boolean } }
  interface LockState { locked: boolean; hasPin: boolean; biometric: boolean; appLockEnabled: boolean; idleLockMin: number; platform: string }
  interface HistoryEntry { version: string; tag?: string; date: string; items: string[] }
  interface AuditEvent { id: string; at: string; actor: string; action: string; detail: string; severity: string }

  const [hardening, setHardening] = useState<HardeningCfg | null>(null)
  const [lockState, setLockState] = useState<LockState | null>(null)
  const [pinMode, setPinMode] = useState(false)
  const [pinA, setPinA] = useState("")
  const [pinB, setPinB] = useState("")
  const [pinBusy, setPinBusy] = useState(false)
  const [updBusy, setUpdBusy] = useState(false)
  const [updResult, setUpdResult] = useState("")
  const [hist, setHist] = useState<HistoryEntry[] | null>(null)
  const [histOpen, setHistOpen] = useState(false)
  const [auditEvents, setAuditEvents] = useState<AuditEvent[] | null>(null)
  const [auditCat, setAuditCat] = useState("all")
  const [auditSev, setAuditSev] = useState("all")
  const [auditConfirm, setAuditConfirm] = useState(false)

  // المخزن المشترك (نفس SQLite — بند 6): الويب والتطبيق يقرآن/يكتبان الكائن نفسه
  const loadHardening = useCallback(() => {
    void fetch("/api/desktop/settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (j?.appLock && j?.idle && j?.updater) setHardening({ appLock: j.appLock, idle: j.idle, updater: j.updater })
      })
      .catch(() => null)
    if (IS_DESKTOP_WINDOW) {
      void tauriInvoke<LockState>("lock_state").then(setLockState).catch(() => null)
    }
  }, [])
  useEffect(() => {
    loadHardening()
    const iv = setInterval(loadHardening, 15000)
    return () => clearInterval(iv)
  }, [loadHardening])

  const putHardening = (patch: Record<string, unknown>) => {
    void fetch("/api/desktop/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    })
      .then((r) => r.json())
      .then((j) => {
        if (!j?.ok) throw new Error(j?.error)
        setHardening({ appLock: j.appLock, idle: j.idle, updater: j.updater })
        // Rust يسحب السياسة خلال ≤10ث — إعادة القراء الفورية تظهر مرآة hasPin/biometric
        setTimeout(loadHardening, 400)
      })
      .catch(() => toast.error(t("تعذر حفظ إعدادات التقوية")))
  }

  const savePin = async () => {
    if (pinA.length < 4) { toast.error(t("الرمز 4 محارف على الأقل")); return }
    if (pinA !== pinB) { toast.error(t("الرمزان غير متطابقين")); return }
    setPinBusy(true)
    try {
      const r = await tauriInvoke<{ ok: boolean; error?: string }>("lock_set_pin", { pin: pinA })
      if (r?.ok) {
        toast.success(t("رمز القفل مضبوط — الهاش محلي ولا يغادر جهازك"))
        setPinA(""); setPinB(""); setPinMode(false)
      } else toast.error(r?.error ?? t("فشل الضبط"))
    } catch {
      toast.error(t("متاح في نافذة التطبيق فقط"))
    } finally {
      setPinBusy(false)
      loadHardening()
    }
  }
  const clearPin = async () => {
    try {
      const r = await tauriInvoke<{ ok: boolean; error?: string }>("lock_clear_pin")
      if (!r?.ok && r?.error) toast.error(r.error)
      else toast.success(t("مُسح رمز القفل"))
    } catch { toast.error(t("متاح في نافذة التطبيق فقط")) }
    loadHardening()
  }
  const lockNow = async () => {
    try {
      const r = await tauriInvoke<{ ok: boolean; locked: boolean }>("lock_now_cmd")
      if (r?.ok && !r.locked) toast.info(t("فعّل قفل التطبيق واضبط رمزًا أولًا — بلا وسيلة فتح يُتجاهل القفل بصدق"))
    } catch { toast.error(t("متاح في نافذة التطبيق فقط")) }
  }

  const loadHistory = useCallback(() => {
    if (IS_DESKTOP_WINDOW) {
      void tauriInvoke<{ history: HistoryEntry[] }>("updater_state")
        .then((r) => setHist(r?.history ?? []))
        .catch(() => null)
    } else {
      void fetch("/api/version", { cache: "no-store" })
        .then((r) => r.json())
        .then((j) => setHist(j?.changelog ?? []))
        .catch(() => null)
    }
  }, [])
  useEffect(() => { loadHistory() }, [loadHistory])

  const checkUpdateNow = async () => {
    setUpdBusy(true)
    try {
      if (IS_DESKTOP_WINDOW) {
        const r = await tauriInvoke<{ ok: boolean; available: boolean; version: string; error?: string }>("updater_check_now")
        setUpdResult(
          r?.ok
            ? r.available
              ? `${t("يتوفر تحديث موقّع:")} v${r.version}`
              : `${t("أنت على أحدث إصدار")} (v${r.version})`
            : (r?.error ?? t("تعذر الفحص")),
        )
      } else {
        const r = await fetch("/api/version", { cache: "no-store" }).then((x) => x.json())
        setUpdResult(r.current === r.latest ? `${t("أنت على أحدث إصدار")} (v${r.current})` : `${t("يتوفر تحديث")} v${r.latest}`)
      }
    } finally {
      setUpdBusy(false)
      setHistOpen(true)
      loadHistory()
    }
  }

  const loadAudit = useCallback(() => {
    const q = new URLSearchParams({ take: "200" })
    if (auditCat !== "all") q.set("category", auditCat)
    if (auditSev !== "all") q.set("severity", auditSev)
    void fetch(`/api/desktop/audit?${q}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => setAuditEvents(Array.isArray(j?.events) ? j.events : []))
      .catch(() => setAuditEvents([]))
  }, [auditCat, auditSev])
  useEffect(() => { loadAudit() }, [loadAudit])

  const clearAudit = async () => {
    if (!auditConfirm) {
      setAuditConfirm(true)
      setTimeout(() => setAuditConfirm(false), 4000)
      return
    }
    setAuditConfirm(false)
    try {
      await fetch("/api/desktop/audit", { method: "DELETE" })
      toast.success(t("مُسح سجل التدقيق الأصلي (أحداث native-* فقط)"))
    } catch { toast.error(t("تعذر المسح")) }
    loadAudit()
  }
  // ===========================================================================

  return (
    <div className="space-y-5 max-w-2xl pb-8">
      {page === null ? (
        <SettingsIndex query={query} setQuery={setQuery} onOpen={(id) => { setPage(id); setQuery("") }} />
      ) : (
        <SettingsPageHeader page={page} onBack={() => setPage(null)} />
      )}

      {show("appearance") && (
        <>
        {/* المظهر */}
        <Card>
          <CardContent className="p-5 space-y-5">
            <div className="flex items-center justify-between gap-3">
              <SectionTitle
                icon={theme === "dark" ? Moon : Sun}
                title={t("المظهر")}
                desc={t("داكن أو فاتح — يُحفظ تلقائياً")}
              />
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">{theme === "dark" ? t("داكن") : t("فاتح")}</span>
                <Switch checked={theme === "dark"} onCheckedChange={toggleTheme} aria-label={t("تبديل المظهر")} />
              </div>
            </div>
            <Separator />
            <div className="flex items-center justify-between gap-3">
              <SectionTitle
                icon={Contrast}
                title={t("التباين العالي")}
                desc={t("ألوان نقية وحدود أقوى — لضعاف البصر وللعرض تحت الشمس")}
              />
              <Switch checked={contrast === "high"} onCheckedChange={(b) => setContrast(b ? "high" : "normal")} aria-label={t("التباين العالي")} />
            </div>
          </CardContent>
        </Card>
        </>
      )}

      {show("advanced") && (
        <>
        {/* سوق التكاملات (عقد §34.ب — M3.2) */}
        <MarketCard />
        </>
      )}

      {show("connection") && (
        <>
        {/* الوصول البعيد برمز اقتران (عقد §37 — إغلاق حد §36.هـ.1) */}
        <RemoteAccessCard />
        </>
      )}

      {show("connection") && (
        <>
        {/* المرحّل الذاتي (عقد §49 — النواة المحلية لـ E4) */}
        <RelayCard />
        </>
      )}

      {show("data") && (
        <>
        {/* الدرع الاحتياطي المشفّر (عقد §54) */}
        <BackupShieldCard />
        </>
      )}

      {show("advanced") && (
        <>
        {/* الإدارة المؤسسية (عقد §38 — M4.1 النواة المحلية) */}
        <EnterprisePolicyCard />
        </>
      )}

      {show("language") && (
        <>
        {/* اللغة */}
        <Card>
          <CardContent className="p-5 space-y-4">
            <SectionTitle icon={Globe} title={t("اللغة والاتجاه")} desc={t("ست لغات: عربي RTL + خمس LTR — التبديل فوري لكل الواجهة")} />
            <div className="flex flex-wrap items-center gap-2">
              {LANGS.map((L) => (
                <Button
                  key={L.code}
                  size="sm"
                  variant={lang === L.code ? "default" : "outline"}
                  onClick={() => setLang(L.code)}
                  className="gap-1.5"
                  aria-label={`${t("اللغة")}: ${L.native} (${t(L.dir === "rtl" ? "من اليمين إلى اليسار" : "من اليسار إلى اليمين")})`}
                  aria-pressed={lang === L.code}
                >
                  <Languages className="w-4 h-4" />
                  <span data-no-i18n>{L.native}{L.dir === "rtl" ? " · RTL" : ""}</span>
                </Button>
              ))}
              <Badge variant="outline" className="ms-auto" data-no-i18n>{lang} · {langMeta(lang).dir.toUpperCase()}</Badge>
            </div>
            <p className="text-[11px] text-muted-foreground">{t("اختصار: Ctrl+Shift+E — يدور بين الست لغات")}</p>
          </CardContent>
        </Card>
        </>
      )}

      {show("appearance") && (
        <>
        <UiModeCard />
        <BleAdvCard />

        {/* الإتاحة */}
        <Card>
          <CardContent className="p-5 space-y-5">
            <div className="flex items-center justify-between gap-3">
              <SectionTitle
                icon={Ear}
                title={t("وضع قارئ الشاشة")}
                desc={t("رابط «تخطّي إلى المحتوى» + حلقات تركيز أوضح + إعلانات صوتية للأحداث")}
              />
              <Switch checked={srMode} onCheckedChange={(b) => { setSrMode(b); announce(b ? t("وضع قارئ الشاشة مفعّل") : t("وضع قارئ الشاشة معطل")) }} aria-label={t("وضع قارئ الشاشة")} />
            </div>
            <Separator />
            <div className="flex items-center justify-between gap-3">
              <SectionTitle icon={Type} title={t("حجم الخط")} desc={t("ثلاثة مستويات تُطبّق على الواجهة كلها")} />
              <div className="flex items-center gap-1.5">
                {([1, 1.125, 1.25] as const).map((s) => (
                  <Button
                    key={s}
                    size="sm"
                    variant={fontScale === s ? "default" : "outline"}
                    onClick={() => { setFontScale(s); announce(t("حجم الخط") + " " + (s === 1 ? "100%" : s === 1.125 ? "112%" : "125%")) }}
                    className="min-w-11"
                    aria-label={`${t("حجم الخط")} ${s === 1 ? "100%" : s === 1.125 ? "112%" : "125%"}`}
                    aria-pressed={fontScale === s}
                  >
                    <span data-no-i18n>{s === 1 ? "A" : s === 1.125 ? "A+" : "A++"}</span>
                  </Button>
                ))}
              </div>
            </div>
            <Separator />
            <div className="flex items-center justify-between gap-3">
              <SectionTitle icon={Accessibility} title={t("تقليل الحركة")} desc={t("إيقاف الوميض والانيميشن — مناسب لالحساسية البصرية للحركة")} />
              <Switch checked={motion === "reduced"} onCheckedChange={(b) => setMotion(b ? "reduced" : "full")} aria-label={t("تقليل الحركة")} />
            </div>
            <Separator />
            <div className="flex items-center justify-between gap-3">
              <SectionTitle icon={Volume2} title={t("اختبار الإعلان الصوتي")} desc={t("يجرّب منطقة الإعلان التي يقرأها قارئ الشاشة")} />
              <Button size="sm" variant="outline" onClick={() => announce(t("هذا اختبار للإعلان — قارئ الشاشة سينطق هذه الجملة"))} className="gap-1.5">
                <Volume2 className="w-3.5 h-3.5" /> {t("جرّب")}
              </Button>
            </div>
          </CardContent>
        </Card>
        </>
      )}

      {show("system") && (
        <>
        {/* الاختصارات */}
        <Card>
          <CardContent className="p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <SectionTitle icon={Keyboard} title={t("اختصارات الكيبورد")} desc={t("اضغط «تغيير» ثم اضغط التركيبة الجديدة — Esc للإلغاء")} />
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => setShortcutsHelpOpen(true)} className="gap-1.5">
                  <Keyboard className="w-3.5 h-3.5" /> {t("الدليل (?)")}
                </Button>
                <Button size="sm" variant="outline" onClick={resetShortcuts} className="gap-1.5">
                  <RotateCcw className="w-3.5 h-3.5" /> {t("استعادة الافتراضي")}
                </Button>
              </div>
            </div>
            {conflict && (
              <div className="flex items-center gap-2 text-xs text-warning dark:text-warning bg-warning/10 rounded-xl px-3 py-2">
                <AlertTriangle className="w-3.5 h-3.5" /> {conflict}
              </div>
            )}
            <div className="grid sm:grid-cols-2 gap-1.5">
              {SHORTCUT_ORDER.filter((a) => IS_DESKTOP_WINDOW || !DESKTOP_ONLY_ACTIONS.has(a)).map((a) => (
                <div key={a} className="flex items-center justify-between rounded-xl border px-3 py-2 gap-2">
                  <span className="text-xs font-medium truncate">{t(SHORTCUT_META[a])}</span>
                  {recording === a ? (
                    <Badge className="animate-pulse shrink-0" data-no-i18n>{t("اضغط…")}</Badge>
                  ) : (
                    <button
                      onClick={() => { setRecording(a); setConflict("") }}
                      className="shrink-0 inline-flex items-center rounded-md border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-bold hover:bg-accent transition-colors"
                      aria-label={`${t("تغيير اختصار")} ${t(SHORTCUT_META[a])}`}
                      data-no-i18n
                    >
                      {shortcuts[a]}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
        </>
      )}

      {show("system") && (
        <>
        {/* الأداء */}
        <Card>
          <CardContent className="p-5 space-y-5">
            <div className="flex items-center justify-between gap-3">
              <SectionTitle icon={Rocket} title={t("التشغيل مع النظام")} desc={t("يبدأ NexusLink مع إقلاع الجهاز في الخلفية — بدون نافذة")} />
              <Switch checked={autostart} onCheckedChange={setAutostart} aria-label={t("التشغيل مع النظام")} />
            </div>
            <Separator />
            <div className="flex items-center justify-between gap-3">
              <SectionTitle icon={Cpu} title={t("وضع توفير البطارية")} desc={t("يخفض نبض الخلفية ويجمّد الاستطلاع الدوري — بطارية شبه معدومة")} />
              <Switch checked={batterySaver} onCheckedChange={setBatterySaver} aria-label={t("وضع توفير البطارية")} />
            </div>
            <Separator />
            <div className="flex items-center justify-between gap-3">
              <SectionTitle icon={Gauge} title={t("ميزانية الأداء")} desc={t("سطح المكتب: أقل من 200MB ذاكرة · إطلاق أقل من ثانيتين · صفر استهلاك شبكة عند الخمول")} />
              <Button size="sm" variant="outline" onClick={() => setView("tools")} className="gap-1.5 shrink-0">
                <Gauge className="w-3.5 h-3.5" /> {t("قِس بنفسك")}
              </Button>
            </div>
          </CardContent>
        </Card>
        </>
      )}

      {show("security") && (
        <>
        {/* الأمان (FA-power — نافذة سطح المكتب فقط) */}
        {IS_DESKTOP_WINDOW && (
          <Card>
            <CardContent className="p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <SectionTitle
                  icon={ShieldCheck}
                  title={t("القفل التلقائي عند ابتعاد الهاتف")}
                  desc={t("عند فقدان منارة هاتفك (قرب/اتصال) تُقفل جلسة الكمبيوتر تلقائيًا مع إشعار — قابل للإلغاء خلال مهلة السماح من لوحة الحماية")}
                />
                <Switch
                  checked={autoLock ?? true}
                  onCheckedChange={putAutoLock}
                  disabled={autoLock === null}
                  aria-label={t("القفل التلقائي")}
                />
              </div>
              <Separator />
              <div className="flex items-center justify-between gap-3">
                <SectionTitle
                  icon={AlertTriangle}
                  title={t("تأكيد أمان أوامر النظام")}
                  desc={t("الإيقاف/إعادة التشغيل/الإسبات/تسجيل الخروج من الهاتف تُنفَّذ بعد عدّاد 10 ثوانٍ ظاهر في الشريط — قابل للإلغاء")}
                />
                <Badge className="bg-success/15 text-success dark:text-success border-success/30">10s</Badge>
              </div>
            </CardContent>
          </Card>
        )}
        </>
      )}

      {show("data") && (
        <>
        {/* مزامنة المجلدات (FA-files — نافذة سطح المكتب فقط) */}
        {IS_DESKTOP_WINDOW && (
          <Card>
            <CardContent className="p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <SectionTitle
                  icon={FolderSync}
                  title={t("مزامنة المجلدات مع الهاتف")}
                  desc={t("مراقبة أصلية فورية — أي تغيير ينعكس على الجهاز الآخر خلال ثوانٍ. الهاتف يستقبل في Download/NexusLink/Sync/<الزوج>")}
                />
                <Button size="sm" variant="outline" className="gap-1.5 shrink-0" onClick={() => void addSyncPair()}>
                  <Plus className="w-3.5 h-3.5" /> {t("إضافة مجلد")}
                </Button>
              </div>
              {syncPairs !== null && syncPairs.length === 0 && (
                <div className="text-xs text-muted-foreground rounded-xl border border-dashed px-3 py-4 text-center">
                  {t("لا أزواج بعد — أضف مجلدًا من الكمبيوتر ليُزامَن مع مجلد NexusLink على الهاتف")}
                </div>
              )}
              <div className="space-y-1.5">
                {(syncPairs ?? []).map((p) => (
                  <div key={p.id} className="flex items-center gap-2 rounded-xl border px-3 py-2">
                    <FolderOpen className="w-4 h-4 opacity-70 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium truncate" title={p.localDir}>{p.name}</div>
                      <div className="text-[10px] text-muted-foreground truncate" dir="ltr">{p.localDir}</div>
                    </div>
                    <Switch
                      checked={p.enabled}
                      onCheckedChange={(v) => putSyncPairs((syncPairs ?? []).map((x) => (x.id === p.id ? { ...x, enabled: v } : x)))}
                      aria-label={t("تفعيل الزوج")}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2 text-destructive hover:text-destructive shrink-0"
                      onClick={() => putSyncPairs((syncPairs ?? []).filter((x) => x.id !== p.id))}
                      aria-label={t("حذف الزوج")}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                {t("ملاحظة: الأحدث يفوز عند التعارض، والحذف لا ينتشر (حد موثق) — الملفات المؤقتة والمخفية مستثناة")}
              </p>
            </CardContent>
          </Card>
        )}
        </>
      )}

      {show("system") && (
        <>
        {/* طبقة الوسائط الأصلية (FA-media — عقد §15 — نافذة سطح المكتب فقط) */}
        {IS_DESKTOP_WINDOW && (
          <Card>
            <CardContent className="p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <SectionTitle
                  icon={MonitorPlay}
                  title={t("طبقة الوسائط الأصلية")}
                  desc={t("بث شاشة الكمبيوتر إلى الهاتف (WebRTC) + كاميرا الهاتف وميكروفونها كأجهزة افتراضية حقيقية يعملان في Zoom/Meet")}
                />
                <Button
                  size="sm"
                  variant={mediaStatus?.vcam?.video || mediaStatus?.vcam?.audio ? "destructive" : "outline"}
                  className="gap-1.5 shrink-0"
                  onClick={() => void toggleVcam(!(mediaStatus?.vcam?.video || mediaStatus?.vcam?.audio))}
                >
                  <Camera className="w-3.5 h-3.5" />
                  {mediaStatus?.vcam?.video || mediaStatus?.vcam?.audio ? t("إيقاف الويب كام") : t("تشغيل الويب كام")}
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-xl border px-3 py-2 flex items-center gap-2">
                  <MonitorPlay className="w-4 h-4 opacity-70 shrink-0" />
                  <div className="min-w-0">
                    <div className="font-medium">{t("بث الشاشة")}</div>
                    <div className="text-[10px] text-muted-foreground">
                      {mediaStatus?.screen?.on
                        ? `${t("نشط")} · ${mediaStatus.screen.fps ?? 30}fps · ${mediaStatus.screen.quality ?? "high"}`
                        : t("خامل — ابدأه من شاشة «كمبيوترك» على الهاتف")}
                    </div>
                  </div>
                </div>
                <div className="rounded-xl border px-3 py-2 flex items-center gap-2">
                  <Mic className="w-4 h-4 opacity-70 shrink-0" />
                  <div className="min-w-0">
                    <div className="font-medium">{t("الأجهزة الافتراضية")}</div>
                    <div className="text-[10px] text-muted-foreground" dir="ltr">
                      {vcamStatus?.video?.driver !== "none" ? `NexusLink Virtual Camera · ` : ""}
                      {vcamStatus?.audio?.driver !== "none" ? vcamStatus?.audio?.driver : ""}
                      {vcamStatus?.video?.driver === "none" && vcamStatus?.audio?.driver === "none" ? "—" : ""}
                    </div>
                  </div>
                </div>
              </div>
              {/* إرشادات الدوايفور المفقودة — نص صادق لكل منصة */}
              {vcamStatus && !vcamStatus.video.ok && vcamStatus.video.guide && (
                <div className="rounded-xl border border-warning/40 bg-warning/5 px-3 py-3 text-xs space-y-1.5">
                  <div className="font-semibold flex items-center gap-1.5"><Camera className="w-3.5 h-3.5" /> {t(String(vcamStatus.video.guide.title ?? ""))}</div>
                  {(vcamStatus.video.guide.steps ?? []).map((s, i) => (
                    <div key={i} className="text-muted-foreground" dir="auto">{s.startsWith("http") || s.includes("sudo") || s.includes("AkVCam") || s.includes("modprobe") ? <code className="text-[10px]" dir="ltr">{s}</code> : t(s)}</div>
                  ))}
                </div>
              )}
              {vcamStatus && !vcamStatus.audio.ok && vcamStatus.audio.guide && (
                <div className="rounded-xl border border-warning/40 bg-warning/5 px-3 py-3 text-xs space-y-1.5">
                  <div className="font-semibold flex items-center gap-1.5"><Mic className="w-3.5 h-3.5" /> {t(String(vcamStatus.audio.guide.title ?? ""))}</div>
                  {(vcamStatus.audio.guide.steps ?? []).map((s, i) => (
                    <div key={i} className="text-muted-foreground" dir="auto">{s.startsWith("http") ? <code className="text-[10px]" dir="ltr">{s}</code> : t(s)}</div>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                {t("الحدود الموثقة: ويندوز/ماك يحتاجان تثبيت akvirtualcamera وVB-CABLE/BlackHole (إرشاد أعلاه)؛ لينكس يحتاج v4l2loopback ويستخدم PulseAudio مباشرة — والبث يعمل أثناء حياة التطبيق")}
              </p>
            </CardContent>
          </Card>
        )}
        </>
      )}

      {show("security") && (
        <>
        {/* FA-harden (عقد §16 بندا 1+2+4) — قفل التطبيق + الخمول + المحدّث (نافذة سطح المكتب) */}
        {IS_DESKTOP_WINDOW && (
          <Card>
            <CardContent className="p-5 space-y-4">
              <SectionTitle
                icon={Lock}
                title={t("قفل وحماية التطبيق")}
                desc={t("رمز PIN + بصمة النظام (Windows Hello / Touch ID) + قفل خمول — سياسات مشتركة بين الويب والتطبيق (نفس SQLite) والهاش محلي حصرًا")}
              />
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <Label className="text-sm">{t("قفل التطبيق")}</Label>
                  <p className="text-xs text-muted-foreground">{t("يُقفل فورًا من الشريط أو تلقائيًا بعد خمول محدد")}</p>
                </div>
                <Switch
                  checked={hardening?.appLock.enabled ?? false}
                  onCheckedChange={(v) => putHardening({ appLock: { ...(hardening?.appLock ?? { enabled: false, idleLockMin: 0, biometric: false, hasPin: false }), enabled: v } })}
                  aria-label={t("قفل التطبيق")}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl border px-3 py-2 flex items-center gap-2">
                  <Fingerprint className="w-4 h-4 opacity-70 shrink-0" />
                  <div className="min-w-0 text-xs">
                    <div className="font-medium">{t("رمز PIN")}</div>
                    <div className="text-[10px] text-muted-foreground">
                      {lockState?.hasPin || hardening?.appLock.hasPin ? t("مضبوط محليًا") : t("غير مضبوط")}
                    </div>
                  </div>
                </div>
                <div className="rounded-xl border px-3 py-2 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 opacity-70 shrink-0" />
                  <div className="min-w-0 text-xs">
                    <div className="font-medium">{t("بصمة النظام")}</div>
                    <div className="text-[10px] text-muted-foreground">
                      {hardening?.appLock.biometric
                        ? t("متاحة — Windows Hello / Touch ID")
                        : t("غير متاحة على هذا الجهاز — PIN فقط")}
                    </div>
                  </div>
                </div>
              </div>
              {pinMode ? (
                <div className="rounded-xl border px-3 py-3 space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="password" inputMode="numeric" autoComplete="new-password" dir="ltr"
                      value={pinA} onChange={(e) => setPinA(e.target.value.slice(0, 32))}
                      placeholder={t("الرمز الجديد")}
                      className="h-9 rounded-lg border bg-transparent px-3 text-sm outline-none"
                    />
                    <input
                      type="password" inputMode="numeric" autoComplete="new-password" dir="ltr"
                      value={pinB} onChange={(e) => setPinB(e.target.value.slice(0, 32))}
                      placeholder={t("تأكيد الرمز")}
                      className="h-9 rounded-lg border bg-transparent px-3 text-sm outline-none"
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => void savePin()} disabled={pinBusy}>{t("حفظ الرمز")}</Button>
                    <Button size="sm" variant="outline" onClick={() => { setPinMode(false); setPinA(""); setPinB("") }}>{t("إلغاء")}</Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => setPinMode(true)}>{t("ضبط رمز القفل…")}</Button>
                  {(lockState?.hasPin || hardening?.appLock.hasPin) && (
                    <Button size="sm" variant="outline" onClick={() => void clearPin()}>{t("مسح الرمز")}</Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => void lockNow()}>{t("قفل الآن")}</Button>
                </div>
              )}
              <Separator />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs text-muted-foreground">{t("قفل تلقائي بعد خمول (دقائق، 0 = تعطيل)")}</Label>
                  <select
                    className="mt-1 h-9 w-full rounded-lg border bg-transparent px-2 text-sm"
                    value={hardening?.appLock.idleLockMin ?? 0}
                    onChange={(e) => putHardening({ appLock: { ...(hardening?.appLock ?? { enabled: false, idleLockMin: 0, biometric: false, hasPin: false }), idleLockMin: Number(e.target.value) } })}
                  >
                    {[0, 1, 5, 10, 15, 30, 60].map((m) => (
                      <option key={m} value={m}>{m === 0 ? t("معطل") : m}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">{t("وضع توفير الخمول (دقائق)")}</Label>
                  <select
                    className="mt-1 h-9 w-full rounded-lg border bg-transparent px-2 text-sm"
                    value={hardening?.idle.optMinutes ?? 5}
                    onChange={(e) => putHardening({ idle: { ...(hardening?.idle ?? { optMinutes: 5, reducePolling: true }), optMinutes: Number(e.target.value) } })}
                  >
                    {[1, 2, 5, 10, 15, 30, 60].map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                {t("في وضع الخمول تتوقف مراقبة الحافظة وتخف استطلاعات الواجهة تلقائيًا (حدث desktop://idle) — الهدف ذاكرة مستقرة <150MB واستهلاك طاقة أدنى")}
              </p>
              <Separator />
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <Label className="text-sm">{t("المحدّث الموقّع")}</Label>
                  <p className="text-xs text-muted-foreground">{t("فحص عند الإقلاع ضد GitHub Releases بتوقيع minisign — فشل الشبكة = تخطٍ بلا انكسار")}</p>
                </div>
                <Switch
                  checked={hardening?.updater.autoCheck ?? true}
                  onCheckedChange={(v) => putHardening({ updater: { autoCheck: v } })}
                  aria-label={t("المحدّث الموقّع")}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => void checkUpdateNow()} disabled={updBusy} className="gap-1.5">
                  <RotateCcw className={`w-3.5 h-3.5 ${updBusy ? "animate-spin" : ""}`} /> {t("فحص التحديث الآن")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setHistOpen((v) => !v)} className="gap-1.5">
                  <History className="w-3.5 h-3.5" /> {t("سجل الإصدارات")}
                </Button>
                {updResult && <span className="text-xs text-muted-foreground" dir="auto">{updResult}</span>}
              </div>
              {histOpen && (
                <div className="rounded-xl border px-3 py-2 space-y-2 max-h-52 overflow-y-auto">
                  {(hist ?? []).length === 0 ? (
                    <p className="text-xs text-muted-foreground py-2">{t("لا سجل متاح الآن — قد تكون أوفلاين")}</p>
                  ) : (
                    (hist ?? []).map((h, i) => (
                      <div key={i} className="text-xs border-b last:border-0 pb-2 last:pb-0">
                        <div className="flex items-center gap-2">
                          <Badge variant={i === 0 ? "default" : "outline"} className="shrink-0" data-no-i18n>v{h.version}</Badge>
                          <span className="text-muted-foreground" data-no-i18n>{h.date}</span>
                        </div>
                        {(h.items ?? []).slice(0, 4).map((it, j) => (
                          <div key={j} className="text-muted-foreground mt-0.5 leading-5" dir="auto">• {it}</div>
                        ))}
                      </div>
                    ))
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        )}
        </>
      )}

      {show("security") && (
        <>
        {/* FA-harden (عقد §16 بند 3) — سجل التدقيق الأصلي (نفس SQLite — ظاهر للويب والتطبيق) */}
        <Card>
          <CardContent className="p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <SectionTitle
                icon={ScrollText}
                title={t("سجل التدقيق الأصلي")}
                desc={t("كل عملية (نقل/تحكم/حافظة/طاقة/وسائط/قفل/تشخيص) تُكتب في SQLite واحدة يشاركها التطبيق ونسخة الويب")}
              />
              <div className="flex gap-1.5 shrink-0">
                <Button size="sm" variant="outline" onClick={loadAudit} className="gap-1.5">
                  <RotateCcw className="w-3.5 h-3.5" /> {t("تحديث")}
                </Button>
                <Button size="sm" variant={auditConfirm ? "destructive" : "ghost"} onClick={() => void clearAudit()} className="gap-1.5">
                  <Trash2 className="w-3.5 h-3.5" /> {auditConfirm ? t("تأكيد المسح؟") : t("مسح")}
                </Button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                className="h-9 rounded-lg border bg-transparent px-2 text-sm"
                value={auditCat}
                onChange={(e) => setAuditCat(e.target.value)}
                aria-label={t("تصفية الفئة")}
              >
                <option value="all">{t("كل الفئات")}</option>
                {[
                  ["native-transfer", t("نقل")], ["native-clipboard", t("حافظة")],
                  ["native-power", t("طاقة")], ["native-input", t("تحكم لمسي")],
                  ["native-screen", t("بث الشاشة")], ["native-vcam", t("ويب كام افتراضي")],
                  ["native-files", t("ملفات")], ["native-sync", t("مزامنة مجلدات")],
                  ["native-lock", t("قفل التطبيق")], ["native-updater", t("تحديث")],
                  ["native-diag", t("تشخيص")],
                  ["transfer", t("نقل (مسار ويب)")], ["clipboard", t("حافظة (مسار ويب)")],
                  ["settings", t("إعدادات (مسار ويب)")], ["screen", t("شاشة (مسار ويب)")],
                ].map(([v, l]) => (
                  <option key={v} value={v} data-no-i18n>{l}</option>
                ))}
              </select>
              <select
                className="h-9 rounded-lg border bg-transparent px-2 text-sm"
                value={auditSev}
                onChange={(e) => setAuditSev(e.target.value)}
                aria-label={t("تصفية الخطورة")}
              >
                <option value="all">{t("كل المستويات")}</option>
                <option value="info">{t("معلومات")}</option>
                <option value="warn">{t("تحذير")}</option>
                <option value="critical">{t("حرج")}</option>
              </select>
            </div>
            <div className="rounded-xl border max-h-64 overflow-y-auto divide-y">
              {auditEvents === null ? (
                <p className="text-xs text-muted-foreground p-3">{t("جارٍ التحميل…")}</p>
              ) : auditEvents.length === 0 ? (
                <p className="text-xs text-muted-foreground p-3">{t("لا أحداث مطابقة — سجل فارغ بصدق")}</p>
              ) : (
                auditEvents.slice(0, 50).map((ev) => (
                  <div key={ev.id} className="flex items-start gap-2 px-3 py-2 text-xs">
                    <span
                      className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${ev.severity === "critical" ? "bg-destructive" : ev.severity === "warn" ? "bg-warning" : "bg-success"}`}
                      aria-hidden
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge variant="outline" className="text-[10px] shrink-0" data-no-i18n>{ev.action}</Badge>
                        <span className="text-muted-foreground truncate">{ev.detail}</span>
                      </div>
                      <div className="text-[10px] text-muted-foreground mt-0.5" data-no-i18n>
                        {new Date(ev.at).toLocaleString()} · {ev.actor}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>
        </>
      )}

      {show("about") && (
        <>
        {/* التحديث */}
        <Card>
          <CardContent className="p-5 space-y-5">
            <div className="flex items-center justify-between gap-3">
              <SectionTitle icon={HardDriveDownload} title={t("التحديث التلقائي الصامت")} desc={t("تنزيل بتوقيع رقمي في الخلفية وتثبيت عند إعادة التشغيل — تعطيله يجعل التطبيق offline حصرياً")} />
              <Switch checked={silentUpdates} onCheckedChange={setSilentUpdates} aria-label={t("التحديث الصامت")} />
            </div>
            <Separator />
            <div className="flex items-center justify-between gap-3">
              <SectionTitle icon={CheckCircle2} title={t("فحص الإصدار")} desc={verInfo || t("يتحقق من قناة stable")} />
              <Button size="sm" variant="outline" onClick={checkUpdate} disabled={checking} className="gap-1.5 shrink-0">
                <RotateCcw className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`} /> {t("فحص الآن")}
              </Button>
            </div>
          </CardContent>
        </Card>
        </>
      )}

      {show("connection") && (
        <>
        {/* الشبكة والبروتوكول */}
        <Card>
          <CardContent className="p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <SectionTitle icon={Wifi} title={t("الاكتشاف التلقائي (mDNS)")} desc={t("ابحث عن الأجهزة على الشبكة المحلية")} />
              <Badge className="bg-success/12 text-success border-success/30">{t("يعمل دائمًا")}</Badge>
            </div>
            <div className="flex items-center justify-between gap-3">
              <SectionTitle icon={Radio} title={t("نبض Nexus Protocol")} desc={t("فحص الاتصال كل 5 ثوانٍ (JSON/TCP)")} />
              <Badge className="bg-success/12 text-success border-success/30">{t("يعمل دائمًا")}</Badge>
            </div>
            <Separator />
            <div className="flex items-center justify-between gap-3">
              <SectionTitle icon={ShieldCheck} title={t("تشفير القناة")} desc={t("E2E حقيقي: X25519 + AES-256-GCM — مفعّل دائماً وغير قابل للإيقاف")} />
              <Badge className="bg-success/12 text-success border-success/30">{t("مفعّل دائماً")}</Badge>
            </div>
          </CardContent>
        </Card>
        </>
      )}

      {show("about") && (
        <>
        {/* حول */}
        <Card>
          <CardContent className="p-5 space-y-4">
            <div className="flex items-center gap-2 font-semibold text-sm">
              <Info className="w-4 h-4 text-primary" /> {t("عن التطبيق")}
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs text-muted-foreground" data-no-i18n>
              <div className="flex items-center gap-1.5"><Cpu className="w-3.5 h-3.5" /> {t("الإصدار")}: NexusLink {process.env.NEXT_PUBLIC_APP_VERSION}</div>
              <div className="flex items-center gap-1.5"><Wifi className="w-3.5 h-3.5" /> {t("أجهزة متصلة")}: {connected}</div>
              <div>{t("البروتوكول")}: Nexus/1.2 (JSON/TCP + Heartbeat)</div>
              <div>{t("النقل")}: Chunked 256KB · Resume · Parallel</div>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <Badge variant="outline" className="gap-1"><Package className="w-3 h-3" /> {t("نسخة Portable متوفرة")}</Badge>
              <Badge variant="outline" className="gap-1"><Globe className="w-3 h-3" /> {t("واجهة ويب خفيفة من أي متصفح")}</Badge>
              <Badge variant="outline" className="gap-1"><Sparkles className="w-3 h-3" /> Windows · macOS · Linux · Android · iOS</Badge>
            </div>
            <p className="text-[11px] text-muted-foreground leading-5">
              {t("يعمل NexusLink محلياً بالكامل على شبكتك المنزلية — لا حاجة لأي خدمة سحابية، ولا تُرسل بياناتك خارج أجهزتك أبداً")}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setOnboardingOpen(true)} className="gap-1.5">
                <Sparkles className="w-3.5 h-3.5" /> {t("إعادة جولة الترحيب")}
              </Button>
              <Button variant="outline" size="sm" onClick={() => setView("tools")} className="gap-1.5">
                <HardDriveDownload className="w-3.5 h-3.5" /> {t("البناء والتوزيع")}
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" size="sm" className="gap-1.5 text-destructive">
                    <RotateCcw className="w-3.5 h-3.5" /> {t("استعادة الإعدادات الافتراضية")}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{t("استعادة الإعدادات الافتراضية؟")}</AlertDialogTitle>
                    <AlertDialogDescription>
                      {t("يعيد حجم الخط والتباين والحركة وقارئ الشاشة والاختصارات لقيمها الأصلية. الأجهزة المقترنة والملفات لا تتأثر.")}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{t("إلغاء")}</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={() => {
                        setFontScale(1)
                        setContrast("normal")
                        setMotion("full")
                        setSrMode(false)
                        resetShortcuts()
                        toast.success(t("أُعيدت الإعدادات الافتراضية"))
                      }}
                    >
                      {t("استعادة")}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </CardContent>
        </Card>
        </>
      )}

      {show("advanced") && <CloudModeCard />}

      {show("about") && (
        <>
        {/* عن المطور */}
        <DeveloperCard />
        </>
      )}
    </div>
  )
}

// ============================================================
// سوق التكاملات (عقد §34.ب — M3.2 + §35.أ — قناة الناشر): قناة موقعة محليًا
// + غلاف الناشر المالك + تثبيت بنقرة. تكاملات تصريحية حصرًا (manifest بقدرات
// ضمن الكتالوج — بلا أي كود تنفيذي)، والتوقيعان يتحقق منهما الخادم قبل كل تثبيت.
// ============================================================
type MarketChannelItem = { manifest: { id: string; name: string; description: string; version: string; capabilities: string[] }; sig: string; pub?: { id: string; kv: number }; bundled: boolean }
type MarketInstalled = { manifest: MarketChannelItem["manifest"]; sig: string; pub?: { id: string; kv: number }; installedAt: number }
type MarketPublisher = { id: string; name: string; currentKv: number; revoked: boolean; fp: string }

function MarketCard() {
  const { t } = useI18n()
  const [chan, setChan] = useState<MarketChannelItem[]>([])
  const [installed, setInstalled] = useState<MarketInstalled[]>([])
  const [keyFp, setKeyFp] = useState("")
  const [publishers, setPublishers] = useState<MarketPublisher[]>([])
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState("")

  const load = useCallback(async () => {
    // كل الترسيخ داخل ردود نداء الوعد (حد استدعاء متزامن) — نمط loadHistory المعتمد
    await fetch("/api/marketplace")
      .then((r) => r.json())
      .then((j) => {
        setChan(Array.isArray(j.channel) ? j.channel : [])
        setInstalled(Array.isArray(j.installed) ? j.installed : [])
        setKeyFp(String(j.keyFp ?? ""))
        setPublishers(Array.isArray(j.publishers) ? j.publishers : [])
      })
      .catch(() => { /* البقاء صامتًا — بطاقة إعدادات */ })
      .finally(() => setLoaded(true))
  }, [])
  useEffect(() => { load() }, [load])

  const doInstall = useCallback(async (item: MarketChannelItem) => {
    setBusy(item.manifest.id)
    try {
      const r = await fetch("/api/marketplace", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "install", manifest: item.manifest, sig: item.sig, pub: item.pub ?? null }),
      })
      const j = await r.json()
      if (r.ok && j.ok) { announce(t("تم تثبيت التكامل")); toast.success(t("تم تثبيت التكامل")); await load() }
      else toast.error(String(j.error ?? t("تعذر تحميل السوق")))
    } catch { toast.error(t("تعذر تحميل السوق")) }
    setBusy("")
  }, [t, load])

  const doUninstall = useCallback(async (id: string) => {
    setBusy(id)
    try {
      const r = await fetch("/api/marketplace", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "uninstall", id }),
      })
      if (r.ok) { announce(t("تمت إزالة التكامل")); toast.success(t("تمت إزالة التكامل")); await load() }
    } catch { /* صمت */ }
    setBusy("")
  }, [t, load])

  const installedIds = new Set(installed.map((p) => p.manifest.id))

  return (
    <Card>
      <CardContent className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <SectionTitle
            icon={Store}
            title={t("سوق التكاملات")}
            desc={t("قناة موقعة محليًا — تكاملات تصريحية بلا أي كود تنفيذي")}
          />
          <Button variant="ghost" size="sm" onClick={load} aria-label={t("تحديث")}>
            <RefreshCw className="w-4 h-4" />
          </Button>
        </div>
        {!loaded ? (
          <p className="text-xs text-muted-foreground">{t("جارٍ التحميل...")}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline" className="gap-1"><Fingerprint className="w-3 h-3" />{t("بصمة مفتاح القناة")}: <span data-no-i18n>{keyFp}</span></Badge>
              <Badge variant="outline">{t("قناة البداية")}: <span data-no-i18n>{chan.length}</span></Badge>
              {publishers.map((p) => (
                <Badge key={p.id} variant="outline" className="gap-1" data-market-publisher={p.id}>
                  <Fingerprint className="w-3 h-3" />{t("الناشر")}: <span data-no-i18n>{p.id}</span>
                  {t("إصدار المفتاح")}: <span data-no-i18n>{p.currentKv}</span>
                  <span data-no-i18n>{p.fp}</span>{p.revoked ? ` · ${t("موقوف")}` : ""}
                </Badge>
              ))}
            </div>
            <Separator />
            <div className="space-y-2.5">
              {chan.map((item) => {
                const isInstalled = installedIds.has(item.manifest.id)
                return (
                  <div key={item.manifest.id} className="flex items-start justify-between gap-3 rounded-lg border p-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium" data-no-i18n>{item.manifest.name}</span>
                        <Badge variant="outline" className="text-[10px]" data-no-i18n>v{item.manifest.version}</Badge>
                        {item.manifest.capabilities.map((c) => (
                          <Badge key={c} variant="secondary" className="text-[10px]" data-no-i18n>{c}</Badge>
                        ))}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1 leading-5">{t(item.manifest.description)}</p>
                    </div>
                    {isInstalled ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Badge variant="secondary" className="gap-1"><CheckCircle2 className="w-3 h-3" />{t("مثبت")}</Badge>
                        <Button variant="ghost" size="sm" disabled={busy === item.manifest.id} onClick={() => doUninstall(item.manifest.id)} aria-label={t("إزالة")}>
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    ) : (
                      <Button size="sm" disabled={busy === item.manifest.id} onClick={() => doInstall(item)} aria-label={`${t("تثبيت")} ${item.manifest.name}`}>
                        {t("تثبيت")}
                      </Button>
                    )}
                  </div>
                )
              })}
            </div>
            {installed.length > 0 && (
              <>
                <Separator />
                <p className="text-xs text-muted-foreground">{t("التكاملات المثبتة")}: <span data-no-i18n>{installed.length}</span></p>
              </>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}

// الوصول البعيد برمز اقتران (عقد §37): تفعيل/تدوير/تعطيل — الإدارة بيد
// الجهاز حصرًا (حرس loopback في المسار نفسه)، والرمز الخام يُعرض مرة واحدة
// عند الإصدار حصرًا (GET يعيد البصمة لا الرمز). حسم البوابة لحظي بلا إعادة
// تشغيل، والحد الصادق: TLS/النفق مسؤولية البنية الخارجية (§37.هـ).
function RemoteAccessCard() {
  const { t } = useI18n()
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [fp, setFp] = useState("")
  const [createdAt, setCreatedAt] = useState("")
  const [issued, setIssued] = useState<{ token: string; urlQuery: string } | null>(null)
  const [busy, setBusy] = useState("")
  // §38 — تلميح الإدارة المؤسسية: ما تفرضه السياسة (force-on/force-off) —
  // الأزرار المتعارضة تُخفى بصدق بدل إظهارها لتفشل لاحقًا (القفل في المسار نفسه).
  const [policy, setPolicy] = useState<{ remoteAccess: string | null; organization: string | null } | null>(null)
  // §40 — وضع OEM «خصوصية افتراضية»: العلم الفعّال ومصدر الفرض (المولود خاصًا
  // يغلق التفعيل/التدوير بصدق — الفكّ حصرًا بملف سياسة من مدير النظام)
  const [oem, setOem] = useState<{ active: boolean; source: string } | null>(null)

  const load = useCallback(async () => {
    // كل الترسيخ داخل ردود نداء الوعد (حد استدعاء متزامن) — فشل الجلب يعرض «تعطيل» بصدق §37.د
    await fetch("/api/remote-access")
      .then((r) => r.json())
      .then((j) => {
        setEnabled(!!j.enabled)
        setFp(String(j.fingerprint ?? ""))
        setCreatedAt(String(j.createdAt ?? ""))
        setPolicy(j.policy ?? null)
        setOem(j.oemPrivacy ?? null)
      })
      .catch(() => { /* البقاء صامتًا — بطاقة إعدادات */ setEnabled(false) })
  }, [])
  useEffect(() => { load() }, [load])

  const doAction = useCallback(async (action: "enable" | "rotate" | "disable") => {
    setBusy(action)
    try {
      const r = await fetch("/api/remote-access", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      })
      const j = await r.json()
      if (r.ok && j.ok) {
        if (action === "disable") { setIssued(null); announce(t("تم تعطيل الوصول البعيد")); toast.success(t("تم تعطيل الوصول البعيد")) }
        else {
          setIssued({ token: String(j.token ?? ""), urlQuery: String(j.urlQuery ?? "") })
          announce(t(action === "enable" ? "تم تفعيل الوصول البعيد" : "تم تدوير الرمز"))
          toast.success(t(action === "enable" ? "تم تفعيل الوصول البعيد" : "تم تدوير الرمز"))
        }
        await load()
      } else {
        toast.error(String(j.error ?? t("تعذر تنفيذ الإجراء")))
      }
    } catch { toast.error(t("تعذر تنفيذ الإجراء")) }
    setBusy("")
  }, [t, load])

  const copyUrl = useCallback(async () => {
    if (!issued) return
    try { await navigator.clipboard.writeText(`${window.location.origin}/web-client/index.html${issued.urlQuery}`); toast.success(t("تم النسخ")) } catch { /* حجب الحافظة */ }
  }, [issued, t])

  // §38 — الأزرار المتعارضة مع السياسة تُخفى (لا تُعطَّل بعدم فائدة):
  // force-off → بلا تفعيل · force-on → بلا تعطيل (التدوير متروك — دورة الرمز بلا فجوة)
  const forceOff = policy?.remoteAccess === "force-off"
  const forceOn = policy?.remoteAccess === "force-on"
  // §40 — المولود خاصًا: بلا تفعيل ولا تدوير (الرمز بلا معنى والخارج مغلق بالتصميم)
  const oemLocked = !!oem?.active && oem.source === "oem-default"

  return (
    <Card data-remote-access-card>
      <CardContent className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <SectionTitle
            icon={Wifi}
            title={t("الوصول البعيد")}
            desc={t("رمز الاقتران إلزامي لكل واصل من خارج الجهاز ويحمله QR الاقتران تلقائيًا — التعطيل يغلق الوصول من الشبكة كليًا")}
          />
          <Button variant="ghost" size="sm" onClick={load} aria-label={t("تحديث")}>
            <RefreshCw className="w-4 h-4" />
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" data-ra-status={enabled ? "on" : "off"}>
            {t("الحالة")}: {enabled === null ? "…" : enabled ? t("مفعّل") : t("معطّل")}
          </Badge>
          {(forceOn || forceOff) && (
            <Badge variant="secondary" data-ra-managed={policy?.remoteAccess}>
              <Building2 className="w-3 h-3" />{t("تُدار بالمؤسسة")}{policy?.organization ? <span data-no-i18n> · {policy.organization}</span> : null}
            </Badge>
          )}
          {oemLocked && (
            <Badge variant="secondary" data-ra-oem="1"><ShieldCheck className="w-3 h-3" />{t("وضع OEM: الخصوصية افتراضيًا")}</Badge>
          )}
          {enabled && fp && (
            <Badge variant="outline" className="gap-1" data-ra-fp={fp}>
              <Fingerprint className="w-3 h-3" />{t("بصمة الرمز")}: <span data-no-i18n>{fp}</span>
              {createdAt && (<span data-no-i18n> · {new Date(createdAt).toLocaleString()}</span>)}
            </Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!enabled && !forceOff && !oemLocked && (
            <Button size="sm" disabled={busy !== ""} onClick={() => doAction("enable")} data-ra-enable>{t("تفعيل")}</Button>
          )}
          {enabled && (
            <>
              {!oemLocked && (
                <Button size="sm" variant="outline" disabled={busy !== ""} onClick={() => doAction("rotate")} data-ra-rotate>{t("تدوير الرمز")}</Button>
              )}
              {!forceOn && (
                <Button size="sm" variant="destructive" disabled={busy !== ""} onClick={() => doAction("disable")} data-ra-disable>{t("تعطيل")}</Button>
              )}
            </>
          )}
          {forceOff && (
            <p className="text-xs text-muted-foreground" data-ra-locked="force-off">{t("الإدارة المؤسسية تغلق الوصول البعيد — التفعيل من مدير مؤسستك حصرًا")}</p>
          )}
          {oemLocked && (
            <p className="text-xs text-muted-foreground" data-ra-locked="oem-default">{t("وضع الخصوصية الافتراضية من الشركة المصنعة يغلق الوصول الخارجي — فكّه يتطلب ملف سياسة من مدير النظام")}</p>
          )}
        </div>
        {issued && (
          <div className="space-y-2 rounded-lg border p-3" data-ra-issued>
            <p className="text-xs font-medium">{t("رابط الوصول برمزه — معروض مرة واحدة، احتفظ به")}</p>
            <code className="block break-all text-xs" data-no-i18n data-ra-url>{window.location.origin}/web-client/index.html{issued.urlQuery}</code>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={copyUrl}>{t("نسخ")}</Button>
            </div>
          </div>
        )}
        <p className="text-xs text-muted-foreground">{t("حد صادق: تشفير النقل عبر النفق/البنية الخارجية مسؤولية نشرها — البوابة تحسم الرمز قبل وصول أي طلب للخدمات، والإدارة من خارج الجهاز مرفوضة ولو برمز صحيح")}</p>
      </CardContent>
    </Card>
  )
}

// المرحّل الذاتي (عقد §49 — النواة المحلية لـ E4): وصول عبر الإنترنت بخادم
// يملكه المالك حصرًا — صفر سحابة. النفق يمرر HTTP/REST فقط عبر المرحّل مع
// ترويسة شدّ تجعل كل حواجز البوابة تعامل الطلب كخارجي (رمز §37 يظل حاسمًا).
function RelayCard() {
  const { t } = useI18n()
  const [st, setSt] = useState<{
    state?: string; reason?: string; url?: string; roomId?: string; fingerprint?: string;
    createdAt?: string; stats?: { requests?: number; ok?: number; errors?: number; bytesIn?: number; bytesOut?: number };
    enabled?: boolean; pairEnabled?: boolean;
    policy?: { remoteAccess?: string | null; organization?: string | null } | null;
    oemPrivacy?: { active?: boolean; source?: string } | null;
  } | null>(null)
  const [url, setUrl] = useState("")
  const [secret, setSecret] = useState("")
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    await fetch("/api/relay")
      .then((r) => r.json())
      .then((j) => setSt(j))
      .catch(() => { /* بطاقة إعدادات — البقاء صامتًا */ setSt(null) })
  }, [])
  useEffect(() => { load(); const id = setInterval(load, 4000); return () => clearInterval(id) }, [load])

  const enabled = !!st?.enabled && st?.state !== "disabled"
  const forceOff = st?.policy?.remoteAccess === "force-off"
  const oemLocked = !!st?.oemPrivacy?.active && st?.oemPrivacy?.source === "oem-default"

  const doEnable = useCallback(async () => {
    setBusy(true)
    try {
      const r = await fetch("/api/relay", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "enable", url: url.trim(), secret: secret.trim() }),
      })
      const j = await r.json()
      if (r.ok && j.ok) {
        toast.success(t("تم تفعيل المرحّل")); announce(t("تم تفعيل المرحّل"))
        setSecret(""); await load()
      } else if (j.error === "relay-url-invalid") {
        toast.error(t("رابط غير صالح — http(s) أو ws(s) فقط"))
      } else if (j.error === "relay-secret-invalid") {
        toast.error(t("السر قصير — 16 محرفًا على الأقل بلا فراغات"))
      } else {
        toast.error(String(j.error ?? t("تعذر تنفيذ الإجراء")))
      }
    } catch { toast.error(t("تعذر تنفيذ الإجراء")) }
    setBusy(false)
  }, [url, secret, t, load])

  const doDisable = useCallback(async () => {
    setBusy(true)
    try {
      const r = await fetch("/api/relay", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "disable" }),
      })
      const j = await r.json()
      if (r.ok && j.ok) { toast.success(t("تم تعطيل المرحّل")); announce(t("تم تعطيل المرحّل")); await load() }
      else toast.error(String(j.error ?? t("تعذر تنفيذ الإجراء")))
    } catch { toast.error(t("تعذر تنفيذ الإجراء")) }
    setBusy(false)
  }, [t, load])

  const stateLabel = () => {
    if (!enabled) return t("معطّل")
    switch (st?.state) {
      case "connected": return t("متصل")
      case "connecting": return t("يتصل")
      case "waiting": return t("بانتظار إعادة الاتصال")
      case "error": return t("خطأ")
      default: return t("معطّل")
    }
  }
  const kb = (n?: number) => (n ?? 0) >= 1048576 ? `${((n ?? 0) / 1048576).toFixed(1)} MB` : `${Math.round((n ?? 0) / 1024)} KB`

  return (
    <Card data-relay-card>
      <CardContent className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <SectionTitle
            icon={Network}
            title={t("المرحّل الذاتي")}
            desc={t("وصول عبر خادم تملكه أنت — صفر سحابة: نفق يمرر طلبات جهازك البعيد إلى مركزك عبر مرحّلك الخاص")}
          />
          <Button variant="ghost" size="sm" onClick={load} aria-label={t("تحديث")}>
            <RefreshCw className="w-4 h-4" />
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" data-relay-state={st?.state ?? "disabled"}>
            {t("الحالة")}: {stateLabel()}
          </Badge>
          {enabled && st?.roomId && (
            <Badge variant="outline" className="gap-1" data-relay-room={st.roomId}>
              <Tag className="w-3 h-3" />{t("معرّف الغرفة")}: <span data-no-i18n>{st.roomId}</span>
            </Badge>
          )}
          {enabled && st?.fingerprint && (
            <Badge variant="outline" className="gap-1" data-relay-fp={st.fingerprint}>
              <Fingerprint className="w-3 h-3" />{t("بصمة السر")}: <span data-no-i18n>{st.fingerprint}</span>
            </Badge>
          )}
          {forceOff && (
            <Badge variant="secondary" data-relay-managed="force-off">
              <Building2 className="w-3 h-3" />{t("تُدار بالمؤسسة")}
            </Badge>
          )}
          {oemLocked && (
            <Badge variant="secondary" data-relay-oem="1"><ShieldCheck className="w-3 h-3" />{t("وضع OEM: الخصوصية افتراضيًا")}</Badge>
          )}
        </div>
        {enabled && st?.pairEnabled === false && (
          <div className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 p-2 text-xs" data-relay-pair-warn>
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{t("فعّل رمز الوصول البعيد أولًا — النفق مفتوح بلا حسم الرمز")}</span>
          </div>
        )}
        {enabled && st?.stats && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" data-relay-stats>
            <span data-no-i18n>{t("الطلبات المخدومة")}: {st.stats.requests ?? 0}</span>
            <span className="inline-flex items-center gap-1"><ArrowUpDown className="w-3 h-3" />{t("الحركة عبر النفق")}: <span data-no-i18n>↓{kb(st.stats.bytesIn)} · ↑{kb(st.stats.bytesOut)}</span></span>
            {st.url && (<span className="inline-flex items-center gap-1"><CloudOff className="w-3 h-3" /><span data-no-i18n>{st.url}</span></span>)}
          </div>
        )}
        {!enabled && !forceOff && !oemLocked && (
          <div className="space-y-2" data-relay-form>
            <div className="grid gap-2">
              <Label htmlFor="relay-url">{t("رابط المرحّل")}</Label>
              <input
                id="relay-url" data-relay-url-input className="input-loopback-safe w-full rounded-md border bg-background px-3 py-2 text-xs"
                placeholder="https://relay.example.com:8310" value={url}
                onChange={(e) => setUrl(e.target.value)} autoComplete="off" spellCheck={false}
              />
              <Label htmlFor="relay-secret">{t("سرّ المرحّل")}</Label>
              <input
                id="relay-secret" data-relay-secret-input type="password" className="w-full rounded-md border bg-background px-3 py-2 text-xs"
                placeholder="NEXUSLINK_RELAY_SECRET" value={secret}
                onChange={(e) => setSecret(e.target.value)} autoComplete="off"
              />
            </div>
            <Button size="sm" disabled={busy || url.trim().length === 0 || secret.trim().length < 16} onClick={doEnable} data-relay-enable>
              {t("تفعيل النفق")}
            </Button>
          </div>
        )}
        {enabled && !forceOff && (
          <Button size="sm" variant="destructive" disabled={busy} onClick={doDisable} data-relay-disable>
            {t("تعطيل النفق")}
          </Button>
        )}
        {forceOff && (
          <p className="text-xs text-muted-foreground" data-relay-locked="force-off">{t("الإدارة المؤسسية تغلق الوصول البعيد — التفعيل من مدير مؤسستك حصرًا")}</p>
        )}
        <p className="text-xs text-muted-foreground">{t("حدود صادقة: المرحّل يرى البيانات الوصفية (التوقيت والأحجام) لا محتوى القنوات المعمّاة · قنوات المقبس الحي محلية ولا تعبره · تعطّله يسقط الوصول البعيد فقط والشبكة المحلية بلا أي تغيير · معرّف الغرفة علني والوصول يتطلب السر")}</p>
      </CardContent>
    </Card>
  )
}

// الإدارة المؤسسية (عقد §38 — M4.1 «النشر المؤسسي» النواة المحلية): عرض حالة
// الإدارة وإنفاذها كما يقرأها /api/enterprise/compliance — منظرٌ توصيفي حصرًا
// (لا إجراءات هنا: التعديل بيد المدير عبر ملف السياسة، والمسار حلقي فقط).
// غير مُدار = السلوك التاريخي حرفيًا · invalid = تحذير صاخب (فشل-آمن §38.هـ.3).
// §39 — قسم السجل التدقيقي: ملخص السلسلة (كشف تعديل رجعي) وآخر الأحداث —
// منظرٌ حصرًا، السجل يكتبه الخادم عند الأفعال الإدارية والرصد (لا إلحاق من الواجهة).
const AUDIT_KIND_LABEL: Record<string, string> = {
  "pair.enable": "تفعيل الوصول البعيد",
  "pair.rotate": "تدوير رمز الوصول البعيد",
  "pair.disable": "تعطيل الوصول البعيد",
  "pair.admin.denied": "رفض فعل إداري",
  "policy.observed": "رصد أولي للسياسة",
  "policy.changed": "تغير ملف السياسة",
  // §47 — أفعال الإدارة الجماعية الموسّعة
  "settings.write.denied": "كتابة إعدادات مرفوضة (قفل مؤسسي)",
  "pair.rotation.overdue": "استحقاق تدوير الرمز",
  "capability.denied": "قدرة مرفوضة بالسياسة",
}
interface AuditEventView { i: number; t: string; k: string; ok: boolean; actor: string }

function EnterprisePolicyCard() {
  const { t } = useI18n()
  const [rep, setRep] = useState<Record<string, unknown> | null>(null)
  const [state, setState] = useState("loading")
  const [audit, setAudit] = useState<{ count: number; valid: boolean } | null>(null)
  const [events, setEvents] = useState<AuditEventView[] | null>(null)
  const [exporting, setExporting] = useState<string | null>(null)

  const load = useCallback(async () => {
    await fetch("/api/enterprise/compliance")
      .then((r) => r.json())
      .then((j) => {
        if (!j.ok) throw new Error(String(j.error ?? ""))
        setRep(j)
        setState(String(j.policyState ?? "unmanaged"))
        const a = j.audit as { count?: number; valid?: boolean } | undefined
        if (a && typeof a.count === "number" && typeof a.valid === "boolean") setAudit({ count: a.count, valid: a.valid })
      })
      .catch(() => { /* البقاء صامتًا — بطاقة إعدادات */ setState("unavailable") })
    await fetch("/api/enterprise/audit?limit=8")
      .then((r) => r.json())
      .then((j) => {
        if (!j.ok) return
        setAudit({ count: Number(j.count ?? 0), valid: j.valid === true })
        setEvents(Array.isArray(j.events) ? (j.events as AuditEventView[]) : [])
      })
      .catch(() => { /* البقاء صامتًا — بطاقة إعدادات */ })
  }, [])
  useEffect(() => { load() }, [load])

  const enforced = (rep?.enforced ?? {}) as { remoteAccess?: string | null; blockedBridges?: number[]; lockedSettings?: string[]; accessCodeRotationDays?: number | null; disabledCapabilities?: string[]; minimumVersion?: string | null }
  const org = typeof rep?.organization === "string" ? rep.organization : null
  const hash = typeof rep?.policyHash === "string" ? rep.policyHash : null
  const blocked = Array.isArray(enforced.blockedBridges) ? enforced.blockedBridges : []
  // §47 — فرض المخطط v2: الأقسام المقفولة · القدرات المعطلة · التدوير والأرضية
  const locked = Array.isArray(enforced.lockedSettings) ? enforced.lockedSettings : []
  const disabledCaps = Array.isArray(enforced.disabledCapabilities) ? enforced.disabledCapabilities : []
  const rotationDays = typeof enforced.accessCodeRotationDays === "number" ? enforced.accessCodeRotationDays : null
  const minVersion = typeof enforced.minimumVersion === "string" ? enforced.minimumVersion : null
  const pg = (rep?.pairGate ?? {}) as { rotation?: { due?: boolean; days?: number | null } }
  const rotationDueFlag = pg.rotation?.due === true
  const appV = typeof rep?.appVersion === "string" ? rep.appVersion : null
  const belowMinimum =
    minVersion !== null && appV !== null &&
    /^\d+\.\d+\.\d+$/.test(appV) && /^\d+\.\d+\.\d+$/.test(minVersion) &&
    (() => {
      const a = appV.split(".").map(Number)
      const b = minVersion.split(".").map(Number)
      return a[0]! < b[0]! || (a[0]! === b[0]! && (a[1]! < b[1]! || (a[1]! === b[1]! && a[2]! < b[2]!)))
    })()
  // §47 — تصدير التقرير محليًا حصرًا (تنزيل متصفح — لا إرسال لأي طرف)
  const exportReport = useCallback(async (format: "json" | "pdf") => {
    setExporting(format)
    try {
      const res = await fetch(`/api/enterprise/report?format=${format}`)
      if (!res.ok) throw new Error(String(res.status))
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = format === "pdf" ? "nexuslink-compliance-report.pdf" : "nexuslink-compliance-report.json"
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      /* بلا تصعيد — زر إعدادات */
    } finally {
      setExporting(null)
    }
  }, [])
  // §40 — وضع OEM «خصوصية افتراضية»: العلم الفعّال ومصدر الفرض والوضع الفعلي
  const oemRep = (rep?.oemPrivacy ?? null) as { active?: boolean; source?: string; effective?: { remoteAccess?: string | null; blockedBridges?: number[]; closed?: boolean } } | null
  const oemActive = oemRep?.active === true
  const oemSource = typeof oemRep?.source === "string" ? oemRep.source : null
  const oemClosed = oemActive && oemSource === "oem-default"
  const oemEffBlocked = Array.isArray(oemRep?.effective?.blockedBridges) ? oemRep!.effective!.blockedBridges! : []

  return (
    <Card data-enterprise-card>
      <CardContent className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <SectionTitle
            icon={Building2}
            title={t("الإدارة المؤسسية")}
            desc={t("سياسات مركزية من ملف المؤسسة — المُدار فوق المستخدم، والفرض لحظي بلا إعادة تشغيل")}
          />
          <Button variant="ghost" size="sm" onClick={load} aria-label={t("تحديث")}>
            <RefreshCw className="w-4 h-4" />
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            variant={state === "managed" ? "secondary" : state === "invalid" ? "destructive" : "outline"}
            data-en-state={state}
          >
            {state === "managed" ? t("مُدار بواسطة مؤسستك") : state === "invalid" ? t("ملف سياسة غير صالح — لا فرض حتى يصلحه المدير") : state === "loading" ? "…" : t("غير مُدار")}
          </Badge>
          {oemActive && (
            <Badge variant="secondary" data-oem-badge="1"><ShieldCheck className="w-3 h-3" />{t("وضع OEM: الخصوصية افتراضيًا")}</Badge>
          )}
          {state === "managed" && org && <Badge variant="outline" data-en-org={org}><Building2 className="w-3 h-3" /><span data-no-i18n>{org}</span></Badge>}
          {state === "managed" && enforced.remoteAccess && (
            <Badge variant="outline" data-en-ra={enforced.remoteAccess}>
              {enforced.remoteAccess === "force-on" ? t("الوصول البعيد مفروض دائمًا برمز") : t("الوصول البعيد مغلق مؤسسيًا")}
            </Badge>
          )}
          {state === "managed" && blocked.length > 0 && (
            <Badge variant="outline" data-en-blocked={blocked.join(",")}>
              {t("جسور محجوبة عن الشبكة")}: <span data-no-i18n>{blocked.join(" · ")}</span>
            </Badge>
          )}
          {state === "managed" && hash && (
            <Badge variant="outline" className="gap-1" data-en-hash={hash}>
              <Fingerprint className="w-3 h-3" />{t("بصمة ملف السياسة")}: <span data-no-i18n>{hash}</span>
            </Badge>
          )}
          {/* §47 — شارات المخطط v2: القفل والتدوير والقدرات والأرضية */}
          {state === "managed" && locked.length > 0 && (
            <Badge variant="outline" data-en-locked={locked.join(",")}>
              <Lock className="w-3 h-3" />{t("إعدادات مقفولة مؤسسيًا")}: <span data-no-i18n>{locked.join(" · ")}</span>
            </Badge>
          )}
          {state === "managed" && rotationDays != null && (
            <Badge variant={rotationDueFlag ? "destructive" : "outline"} data-en-rotation={rotationDueFlag ? "due" : String(rotationDays)}>
              <RefreshCw className="w-3 h-3" />
              {rotationDueFlag ? t("تدوير رمز الوصول مستحق الآن") : t("تدوير الرمز كل")} <span data-no-i18n>{rotationDays}</span>
            </Badge>
          )}
          {state === "managed" && disabledCaps.length > 0 && (
            <Badge variant="outline" data-en-caps={disabledCaps.join(",")}>
              <Ban className="w-3 h-3" />{t("قدرات معطلة مؤسسيًا")}: <span data-no-i18n>{disabledCaps.join(" · ")}</span>
            </Badge>
          )}
          {state === "managed" && minVersion && (
            <Badge variant={belowMinimum ? "destructive" : "outline"} data-en-minver={`${minVersion}:${belowMinimum ? "below" : "ok"}`}>
              <Tag className="w-3 h-3" />{t("أرضية الإصدار")} <span data-no-i18n>{minVersion}</span>
              {belowMinimum ? ` · ${t("الجهاز تحت الأرضية")}` : ""}
            </Badge>
          )}
        </div>
        {rotationDueFlag && (
          <p className="text-xs text-destructive" data-rotation-note="due">
            {t("الرمز الحالي تجاوز أجلة التدوير المؤسسية — دوّره الآن: الاستمرار أولًا والإنذار صاخب لا صامت (لا قطع ذاتي)")}
          </p>
        )}
        {belowMinimum && (
          <p className="text-xs text-destructive" data-minver-note="below">
            {t("إصدار هذا الجهاز تحت الأرضية المؤسسية — أعلِم مديرك وحدّثه (ختم معلن لا حجب حي)")}
          </p>
        )}
        {state === "unmanaged" && !oemClosed && (
          <p className="text-xs text-muted-foreground">{t("غير مُدار: الجهاز بيد مستخدمه بالكامل (الافتراضي) — نشر ملف السياسة يجعل هذا الجهاز قابلًا للإدارة المركزية")}</p>
        )}
        {oemClosed && state !== "invalid" && (
          <p className="text-xs text-muted-foreground" data-oem-note="born-private">{t("جهاز محمّل مسبقًا بوضع «الخصوصية افتراضية» — الخارج مغلق حتى ينشر مدير النظام ملف سياسة")}</p>
        )}
        {oemClosed && state === "invalid" && (
          <p className="text-xs text-muted-foreground" data-oem-note="fail-closed">{t("ملف سياسة غير صالح — وضع الخصوصية يبقى مغلقًا (فشل مغلق) حتى يصلحه المدير")}</p>
        )}
        {oemClosed && oemEffBlocked.length > 0 && (
          <Badge variant="outline" data-oem-blocked={oemEffBlocked.join(",")}>{t("كل الجسور محجوبة عن الشبكة (وضع الخصوصية)")}</Badge>
        )}

        {/* §39 — السجل التدقيقي المؤسسي: ملخص السلسلة + آخر الأحداث (منظر حصرًا) */}
        {audit && (
          <div className="space-y-2 rounded-lg border p-3" data-audit-block>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline" data-audit-valid={audit.valid ? "1" : "0"}>
                <ScrollText className="w-3 h-3" />{t("السجل التدقيقي المؤسسي")}: <span data-no-i18n>{audit.count}</span>
              </Badge>
              <Badge variant={audit.valid ? "secondary" : "destructive"} data-audit-chain={audit.valid ? "ok" : "broken"}>
                {audit.valid ? t("سلسلة سليمة") : t("سلسلة مكسورة — السجل متجمد")}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">{t("سجل إلحاقي بسلسلة بصمات للأفعال الإدارية وانتقالات السياسة — أي تعديل رجعي يكسر السلسلة ويُعلن")}</p>
            {audit.valid && events && events.length > 0 && (
              <div className="space-y-1" data-audit-events>
                <p className="text-xs font-medium">{t("آخر الأحداث المدققة")}</p>
                {events.slice().reverse().map((e) => (
                  <div key={e.i} className="flex flex-wrap items-center gap-1.5 text-xs" data-audit-event={e.k}>
                    <span className="font-mono" data-no-i18n>#{e.i}</span>
                    <span>{t(AUDIT_KIND_LABEL[e.k] ?? e.k)}</span>
                    <Badge variant="outline" className="px-1 py-0" data-audit-actor={e.actor}>{e.actor === "remote" ? t("خارجي") : t("محلي")}</Badge>
                    {!e.ok && <Badge variant="destructive" className="px-1 py-0">{t("مرفوض")}</Badge>}
                    <span className="text-muted-foreground" data-no-i18n>{new Date(e.t).toLocaleString()}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* §47 — مولّد تقارير الامتثال: تصدير محلي حصرًا (تنزيل متصفح — لا إرسال) */}
        <div className="flex flex-wrap items-center gap-2" data-report-export>
          <span className="text-xs font-medium">{t("تصدير تقرير الامتثال")}</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => exportReport("json")}
            disabled={exporting === "json"}
            data-report-json="1"
          >
            {exporting === "json" ? t("…جارٍ التصدير") : t("تقرير JSON الكامل")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => exportReport("pdf")}
            disabled={exporting === "pdf"}
            data-report-pdf="1"
          >
            {exporting === "pdf" ? t("…جارٍ التصدير") : t("تقرير PDF للمُدقّقين (إنجليزي)")}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t("التقرير يُصدَّر محليًا حصرًا (تنزيل في متصفحك — لا يُرسل لأي طرف): بيانات وصفية فقط من سياسة وأجهزة وإصدارات ومقاييس وسجل تدقيقي")}</p>

        <p className="text-xs text-muted-foreground">{t("حد صادق: ملف السياسة مصدر الحقيقة الواحد بلا قراءة سجل النظام، والحجب يمس الخارج حصرًا (loopback معفى — الجهاز هي الحدود)، والقبول المؤسسي الموسع (نشر صامت على عشرات الأجهزة/مدقق SOC 2/عقد OEM) بند خارجي M4")}</p>
        <p className="text-xs text-muted-foreground">{t("حد صادق للسجل: كاتبٌ واحد (خادم الويب) وحلقي العرض، ومن يملك القرص قد يعيد بناء السلسلة كاملة — كشف تعديل لا منعه (نموذج الجهاز المحلي نفسه)، والجمع المركزي للأدلة بند النشر الخارجي")}</p>
        <p className="text-xs text-muted-foreground">{t("حد صادق لوضع OEM: العلم بيئي في صورة النظام (NEXUSLINK_OEM_PRIVACY=1) — من يملك القرص وصلاحيات النظام قد يزيله؛ كشف لا منع (نموذج الجهاز المحلي نفسه)")}</p>
      </CardContent>
    </Card>
  )
}

// ============================================================
// إعادة هيكلة الإعدادات: الأقسام وصفحاتها (طلب المالك 2026-12-31)
// ============================================================
type SettingsPageId = "appearance" | "language" | "connection" | "security" | "data" | "system" | "advanced" | "about"

const SETTINGS_PAGES: { id: SettingsPageId; icon: typeof Info; title: string; desc: string; keys: string }[] = [
  { id: "appearance", icon: Sun, title: "المظهر وسهولة الوصول", desc: "الوضع الداكن، التباين، حجم الخط، تقليل الحركة، قارئ الشاشة", keys: "theme dark light contrast font motion screen reader simple mode داكن فاتح تباين خط حركة إتاحة مبسط" },
  { id: "language", icon: Globe, title: "اللغة", desc: "لغة الواجهة واتجاهها", keys: "language rtl لغة اتجاه عربي english" },
  { id: "connection", icon: Wifi, title: "الاتصال والشبكة", desc: "الاكتشاف، الوصول البعيد، المرحّل، التشفير", keys: "network mdns remote relay encryption شبكة اكتشاف بعيد مرحل تشفير" },
  { id: "security", icon: ShieldCheck, title: "الأمان والخصوصية", desc: "قفل التطبيق، البصمة، الطاقة، سجل التدقيق", keys: "lock pin biometric audit power قفل بصمة سجل تدقيق طاقة" },
  { id: "data", icon: FolderSync, title: "البيانات والنسخ الاحتياطي", desc: "مزامنة المجلدات والدرع الاحتياطي المشفّر", keys: "backup sync folders نسخ احتياطي مزامنة مجلدات" },
  { id: "system", icon: Cpu, title: "النظام والأداء", desc: "التشغيل مع النظام، البطارية، الاختصارات، الوسائط", keys: "autostart battery shortcuts keyboard media performance تشغيل بطارية اختصارات كيبورد وسائط أداء" },
  { id: "advanced", icon: Building2, title: "متقدم", desc: "التكاملات، الإدارة المؤسسية، الوضع السحابي", keys: "market integrations enterprise cloud تكاملات مؤسسية سحابي" },
  { id: "about", icon: Info, title: "حول التطبيق", desc: "الإصدار، التحديثات، المطوّر", keys: "about version update developer إصدار تحديث مطور" },
]

function SettingsIndex({
  query,
  setQuery,
  onOpen,
}: {
  query: string
  setQuery: (v: string) => void
  onOpen: (id: SettingsPageId) => void
}) {
  const { t } = useI18n()
  const q = query.trim().toLowerCase()
  const items = SETTINGS_PAGES.filter(
    (p) => !q || t(p.title).toLowerCase().includes(q) || t(p.desc).toLowerCase().includes(q) || p.keys.toLowerCase().includes(q),
  )
  return (
    <>
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight">{t("الإعدادات")}</h1>
        <p className="text-sm text-muted-foreground mt-0.5">{t("خصّص تجربة NexusLink على هذا الجهاز")}</p>
      </div>
      <div className="relative">
        <Search className="w-4 h-4 absolute top-1/2 -translate-y-1/2 start-3 text-muted-foreground" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("ابحث في الإعدادات…")}
          aria-label={t("ابحث في الإعدادات…")}
          className="w-full rounded-2xl border bg-card ps-9 pe-3 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground py-6 text-center">{t("لا إعداد بهذا الاسم")}</p>
      ) : (
        <ul className="rounded-3xl border bg-card divide-y overflow-hidden nx-shadow-soft">
          {items.map((p) => (
            <li key={p.id}>
              <button
                onClick={() => onOpen(p.id)}
                className="w-full flex items-center gap-3 px-4 py-3.5 text-start hover:bg-accent/60 transition-colors"
              >
                <span className="w-10 h-10 rounded-2xl bg-primary/12 text-primary grid place-items-center shrink-0">
                  <p.icon className="w-5 h-5" />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block font-semibold text-sm">{t(p.title)}</span>
                  <span className="block text-xs text-muted-foreground truncate">{t(p.desc)}</span>
                </span>
                <ChevronLeft className="w-4 h-4 opacity-50 ltr:rotate-180" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function SettingsPageHeader({ page, onBack }: { page: SettingsPageId; onBack: () => void }) {
  const { t } = useI18n()
  const p = SETTINGS_PAGES.find((x) => x.id === page) ?? SETTINGS_PAGES[0]
  return (
    <div>
      <button onClick={onBack} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground mb-2">
        <ChevronRight className="w-4 h-4 ltr:rotate-180" /> {t("الإعدادات")}
      </button>
      <div className="flex items-center gap-3">
        <span className="w-11 h-11 rounded-2xl bg-primary/12 text-primary grid place-items-center shrink-0">
          <p.icon className="w-5 h-5" />
        </span>
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight">{t(p.title)}</h1>
          <p className="text-sm text-muted-foreground">{t(p.desc)}</p>
        </div>
      </div>
    </div>
  )
}

/** الوضع المبسط: يخفي الشاشات المتقدمة (الذكاء، الأدوات، الهاتف الافتراضي، التخزين) من التنقل */
// §50 — إعلان BLE من سطح المكتب لإيقاظ الهاتف المقترن من Doze.
// موافقة مغلقة افتراضياً؛ رمز الاقتران يُدخل هنا ويعيش في ذاكرة
// المحوّل أثناء التشغيل فقط، لا يُحفظ في الواجهة بعد البدء.
function BleAdvCard() {
  const { t } = useI18n()
  const [consent, setConsent] = useState(false)
  const [running, setRunning] = useState(false)
  const [token, setToken] = useState("")
  const [error, setError] = useState("")
  useEffect(() => {
    tauriInvoke<{ consent: boolean; running: boolean }>("ble_adv_state")
      .then((s) => { setConsent(s.consent); setRunning(s.running) })
      .catch(() => {})
  }, [])
  const toggleConsent = async (on: boolean) => {
    try {
      const s = await tauriInvoke<{ consent: boolean; running: boolean }>(
        "ble_adv_consent", { on })
      setConsent(s.consent); setRunning(s.running); setError("")
    } catch (e) { setError(String(e)) }
  }
  const start = async () => {
    try {
      const s = await tauriInvoke<{ running: boolean }>(
        "ble_adv_start", { pairToken: token })
      setRunning(s.running); setToken(""); setError("")
    } catch (e) { setError(String(e)) }
  }
  const stop = async () => {
    try {
      const s = await tauriInvoke<{ running: boolean }>("ble_adv_stop")
      setRunning(s.running)
    } catch (e) { setError(String(e)) }
  }
  return (
    <Card>
      <CardContent className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <SectionTitle
            icon={Radio}
            title={t("إيقاظ الهاتف عبر BLE")}
            desc={t("يعلن سطح المكتب منارة دوّارة بلا هوية فيوقظ هاتفك المقترن من السكون العميق ويعيد اتصاله. يحتاج تفعيل إيقاظ BLE في إعدادات الهاتف أيضاً.")}
          />
          <Switch checked={consent} onCheckedChange={toggleConsent}
            aria-label={t("إيقاظ الهاتف عبر BLE")} />
        </div>
        {consent && !running && (
          <div className="flex gap-2">
            <input type="password" value={token} autoComplete="off"
              onChange={(e) => setToken(e.target.value)}
              placeholder={t("رمز اقتران الهاتف")}
              className="flex-1 min-w-0 rounded-md border bg-background px-3 py-2 text-sm" />
            <Button onClick={start} disabled={token.length < 16}>
              {t("بدء الإعلان")}
            </Button>
          </div>
        )}
        {running && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">
              {t("الإعلان يعمل ويدور كل 15 دقيقة")}
            </span>
            <Button variant="outline" onClick={stop}>{t("إيقاف")}</Button>
          </div>
        )}
        {error && <p className="text-xs text-destructive">{error}</p>}
      </CardContent>
    </Card>
  )
}

function UiModeCard() {
  const { t } = useI18n()
  const mode = useUiMode()
  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex items-center justify-between gap-3">
          <SectionTitle
            icon={Sparkles}
            title={t("الوضع المبسط")}
            desc={t("يُظهر الشاشات اليومية فقط ويخفي المتقدمة (الذكاء، الأدوات، الهاتف الافتراضي، التخزين) — لا يحذف أي ميزة")}
          />
          <Switch checked={mode === "simple"} onCheckedChange={(b) => setUiMode(b ? "simple" : "full")} aria-label={t("الوضع المبسط")} />
        </div>
      </CardContent>
    </Card>
  )
}
