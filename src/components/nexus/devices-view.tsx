"use client"

import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import { Separator } from "@/components/ui/separator"
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog"
import {
  Smartphone, Tablet, Monitor, Tv, Wifi, Usb, QrCode, Unplug, Trash2,
  Signal, BatteryMedium, ShieldCheck, RefreshCcw, ChevronLeft, UserCheck, UserX,
} from "lucide-react"
import { toast } from "@/components/ui/sonner"
import type { NexusDevice } from "@/lib/nexus/types"
import { useEffect, useState } from "react"
import { useNexus, fmtSize } from "@/lib/store"
import dynamic from "next/dynamic"
import { PairPanel } from "@/components/nexus/pair-panel"
import { AssistBanner, AssistCodeBlock } from "@/components/nexus/assist-panel"
import { NetworkDiag } from "@/components/nexus/network-diag"
import { PageHeader, StateView } from "@/components/nexus/kit"

// تكليف 49 (M1 PERF): HealthPanel يسحب recharts (~374KB) — كسول + مؤجّل حتى بعد
// حدث load: الهيكل يُرى فورًا، وجلب/تجميع recharts لا ينافس أول رسم.
const HealthPanel = dynamic(
  () => import("@/components/nexus/health-panel").then((m) => m.HealthPanel),
  { loading: () => <div className="h-44 rounded-xl bg-muted/40 animate-pulse" aria-busy="true" /> },
)
function DeferredHealthPanel() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const go = () => { const tm = setTimeout(() => setReady(true), 120); cleanup = () => clearTimeout(tm) }
    let cleanup: () => void = () => {}
    if (document.readyState === "complete") go()
    else {
      window.addEventListener("load", go, { once: true })
      cleanup = () => window.removeEventListener("load", go)
    }
    return () => cleanup()
  }, [])
  return ready ? <HealthPanel /> : <div className="h-44 rounded-xl bg-muted/40 animate-pulse" aria-busy="true" />
}

// Q1 (تكليف 52): أيقونة الجهاز تُرسَم بشرط مباشر لا استدعاء مُنشئ لمكوّن أثناء الرندر
function DeviceIcon({ kind }: { kind: string }) {
  const K = kind === "phone" ? Smartphone : kind === "tablet" ? Tablet : kind === "tv" ? Tv : Monitor
  return <K className="w-6 h-6" />
}
const modeLabel = (m: string) => (m === "wifi" ? "واي فاي" : m === "hotspot" ? "نقطة اتصال" : "USB")

function DeviceCard({ d }: { d: NexusDevice }) {
  const { setActiveDeviceId, setView } = useNexus()
  const online = d.state === "connected"
  // Q2 (تكليف 53): لقطة now حالة تُضبط عند أول التزام حصرًا — لا Date.now أثناء الرندر
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    void Promise.resolve().then(() => setNow(Date.now()))
  }, [])
  const usedPct = Math.round((d.storageUsed / d.storageTotal) * 100)

  const post = async (body: Record<string, unknown>) => {
    await fetch("/api/devices", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    })
    const r = await fetch("/api/devices")
    useNexus.getState().setDevices((await r.json()).devices)
  }

  return (
    <Card className={`relative overflow-hidden transition-all hover:shadow-lg ${online ? "border-primary/30" : "opacity-80"}`}>
      {online && <div className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-l from-success via-primary to-success" />}
      <CardContent className="p-5 space-y-4">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className={`relative w-12 h-12 rounded-2xl grid place-items-center ${online ? "bg-primary/12 text-primary" : "bg-muted text-muted-foreground"}`}>
              <DeviceIcon kind={d.kind} />
              <span className={`absolute -bottom-0.5 -end-0.5 w-3.5 h-3.5 rounded-full border-2 border-card ${online ? "bg-success nexus-live" : "bg-zinc-400"}`} />
            </div>
            <div>
              <div className="font-bold">{d.name}</div>
              <div className="text-xs text-muted-foreground flex items-center gap-1.5 mt-0.5">
                <Signal className="w-3 h-3" /> {d.ip} · {d.rttMs}ms
              </div>
            </div>
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <Badge variant={online ? "default" : "secondary"} className="text-[10px]">
              {online ? "متصل" : "غير متصل"}
            </Badge>
            {d.kind !== "desktop" && (
              <Badge variant="outline" className={`text-[10px] ${d.role === "guest" ? "text-warning border-warning/40" : ""}`}>
                {d.role === "guest" ? "ضيف · ملفات فقط" : "مالك"}
              </Badge>
            )}
            <Badge variant="outline" className="text-[10px] gap-1">
              {d.mode === "usb" ? <Usb className="w-3 h-3" /> : <Wifi className="w-3 h-3" />}
              {modeLabel(d.mode)}
            </Badge>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span className="flex items-center gap-1"><BatteryMedium className="w-3.5 h-3.5" /> البطارية {d.battery}%</span>
            <span>{fmtSize(d.storageUsed)} / {fmtSize(d.storageTotal)}</span>
          </div>
          <Progress value={usedPct} className="h-1.5" />
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <ShieldCheck className="w-3.5 h-3.5 text-primary" />
          موثوق · مقترن منذ {Math.max(0, Math.round(((now ?? 0) - d.pairedAt) / 864e5))} يوماً · نبض Nexus Protocol نشط
        </div>

        <Separator />
        <div className="flex gap-2">
          <Button
            size="sm" className="flex-1 gap-1.5"
            disabled={!online}
            onClick={() => { setActiveDeviceId(d.id); setView("files"); }}
          >
            استكشاف الملفات
            <ChevronLeft className="w-4 h-4" />
          </Button>
          {d.kind !== "desktop" && (
            online ? (
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => { post({ action: "disconnect", id: d.id }); toast("تم قطع الاتصال") }}>
                <Unplug className="w-4 h-4" /> قطع
              </Button>
            ) : (
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => { post({ action: "connect", id: d.id }); toast.success("جارٍ إعادة الاتصال…") }}>
                <RefreshCcw className="w-4 h-4" /> اتصال
              </Button>
            )
          )}
          {d.kind !== "desktop" && (
            <Button
              size="sm" variant="ghost"
              aria-label={d.role === "guest" ? "تحويل إلى مالك" : "تحويل إلى ضيف"}
              title={d.role === "guest" ? "تحويل إلى مالك (كل الميزات)" : "تحويل إلى ضيف (ملفات فقط)"}
              onClick={() => {
                const role = d.role === "guest" ? "owner" : "guest"
                void post({ action: "set-role", id: d.id, role })
                toast.success(role === "guest" ? "صار ضيفًا: ملفات فقط" : "صار مالكًا: كل الميزات")
              }}
            >
              {d.role === "guest" ? <UserCheck className="w-4 h-4" /> : <UserX className="w-4 h-4" />}
            </Button>
          )}
          <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => { post({ action: "forget", id: d.id }); toast("تم حذف الاقتران") }}>
            <Trash2 className="w-4 h-4" />
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

function PairDialog() {
  const [qr, setQr] = useState<string | null>(null)
  const [code, setCode] = useState<string | null>(null)
  // G-1 — سر الاقتران الكامل من حمولة QR (آخر رمز مُصدَر هو الصالح لعشر دقائق)
  const [secret, setSecret] = useState<string | null>(null)
  // §46 — رمز المساعدة العددي الستّي (مشتق من السر نفسه — تدوير معًا)
  const [assistCode, setAssistCode] = useState<string | null>(null)
  const [step, setStep] = useState<"scan" | "confirm">("scan")
  const [loading, setLoading] = useState(false)
  // دور الجهاز القادم: مالك (كل الميزات) أو ضيف (ملفات فقط)
  const [guest, setGuest] = useState(false)

  const begin = async (asGuest = guest) => {
    setLoading(true)
    try {
      const r = await fetch(asGuest ? "/api/devices/qr?role=guest" : "/api/devices/qr")
      const j = await r.json()
      setQr(j.qr); setCode(j.code); setSecret(j.payload?.secret ?? null); setStep("scan")
      setAssistCode(j.assistCode ?? null)
    } finally {
      setLoading(false)
    }
  }

  const confirm = async () => {
    setLoading(true)
    try {
      const name = `Device-${code}`
      const res = await fetch("/api/devices", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "pair", name, kind: "phone", secret }),
      })
      if (!res.ok) {
        // G-1 — رفض الاقتران (403): سر مفقود/فاسد/منتهي → إصدار رمز جديد فورًا
        const j = await res.json().catch(() => ({}))
        toast.error(j.error || "رُفض الاقتران — أُصدر رمزًا جديدًا")
        await begin(guest)
        return
      }
      const r = await fetch("/api/devices")
      useNexus.getState().setDevices((await r.json()).devices)
      setStep("confirm")
      toast.success("تم الاقتران بنجاح — تم تبادل المفاتيح وتشفير القناة")
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button onClick={() => { setGuest(false); void begin(false) }} className="gap-2 shadow-md shadow-primary/25">
          <QrCode className="w-4 h-4" /> اقتران جهاز جديد
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <QrCode className="w-5 h-5 text-primary" /> اقتران جهاز جديد
          </DialogTitle>
          <DialogDescription>
            افتح تطبيق NexusLink على الجهاز الآخر وامسح رمز الاستجابة، أو أدخل الرمز اليدوي.
          </DialogDescription>
        </DialogHeader>

        {/* دور الجهاز — تغييره يصدر رمزًا جديدًا مربوطًا بالدور */}
        <div role="radiogroup" aria-label="دور الجهاز" className="grid grid-cols-2 gap-2">
          {([false, true] as const).map((g) => (
            <button
              key={String(g)}
              role="radio"
              aria-checked={guest === g}
              disabled={loading}
              onClick={() => { if (guest !== g) { setGuest(g); void begin(g) } }}
              className={`rounded-2xl border p-3 text-start transition-colors ${guest === g ? "border-primary bg-primary/10" : "hover:bg-muted"}`}
            >
              <div className="text-sm font-semibold">{g ? "ضيف" : "مالك"}</div>
              <div className="text-[11px] text-muted-foreground">{g ? "ملفات فقط، بلا شاشة أو رسائل أو إشعارات" : "هاتفك: كل الميزات"}</div>
            </button>
          ))}
        </div>

        {qr ? (
          <div className="space-y-4">
            <div className="mx-auto w-fit p-3 rounded-2xl bg-white shadow-inner border">
              <img src={qr} alt="رمز الاقتران QR" width={220} height={220} className="rounded-lg" />
            </div>
            <div className="text-center">
              <div className="text-xs text-muted-foreground">الرمز اليدوي</div>
              <div className="font-mono text-2xl font-bold tracking-[0.3em] text-primary">{code}</div>
              <div className="text-[11px] text-muted-foreground mt-1">الصلاحية 10 دقائق — كل إصدار جديد يُبطل الرمز السابق (التحقق G-1)</div>
            </div>
            {/* §46 — الطريق البديل لمن لا يستطيع المسح (سيناريو العائلة) */}
            <AssistCodeBlock assistCode={assistCode} />
            <NetworkDiag />
            {step === "scan" ? (
              <Button className="w-full" onClick={confirm} disabled={loading}>
                {loading ? "جارٍ تبادل المفاتيح…" : "لقد مسحت الرمز — تأكيد الاقتران"}
              </Button>
            ) : (
              <div className="rounded-xl bg-success/10 text-success dark:text-success text-sm font-medium text-center py-3">
                تم الاقتران وتشفير القناة بنجاح (TLS + E2E)
              </div>
            )}
          </div>
        ) : (
          <div className="py-8 text-center text-muted-foreground">جارٍ توليد الرمز…</div>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function DevicesView() {
  const { devices } = useNexus()
  const online = devices.filter((d) => d.state === "connected")
  const offline = devices.filter((d) => d.state !== "connected")

  return (
    <div className="space-y-6">
      <DeferredHealthPanel />

      {/* §46 — لافتة المساعدة الحية: موافقة على الطلبات + قطع بضغطة */}
      <AssistBanner />

      <PageHeader
        icon={Smartphone}
        title="الأجهزة"
        description="هواتفك وأجهزتك المقترنة — اربط جهازًا جديدًا بمسح رمز QR مرة واحدة"
        actions={<PairDialog />}
      />

      {/* §30 (M1.1): لوحة قياس الاقتران الفوري الحية — من QR إلى أول قيمة */}
      <PairPanel />


      {/* G2: حالة فارغة صادقة — بلا بيانات عرض (NEXUSLINK_DEMO) تبدأ القائمة فارغة */}
      {devices.length === 0 && (
        <Card>
          <StateView
            kind="empty"
            icon={Smartphone}
            title="لا أجهزة مقترنة بعد"
            hint="امسح رمز QR من تطبيق NexusLink على هاتفك لإضافة أول جهاز"
            action={<PairDialog />}
          />
        </Card>
      )}

      <section>
        <h2 className="text-sm font-semibold text-muted-foreground mb-3">متصل الآن ({online.length})</h2>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {online.map((d) => <DeviceCard key={d.id} d={d} />)}
        </div>
      </section>

      {offline.length > 0 && (
        <section>
          <h2 className="text-sm font-semibold text-muted-foreground mb-3">غير متصل ({offline.length})</h2>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {offline.map((d) => <DeviceCard key={d.id} d={d} />)}
          </div>
        </section>
      )}
    </div>
  )
}
