"use client"
// «الهاتف لا يتصل؟» — تشخيص الشبكة داخل نافذة الاقتران (2026-12-30).
// يقرأ /api/diag/network (loopback حصرًا) ويعرض ما يكسر الاقتران عادة:
// عنوان QR خاطئ (VPN/افتراضي)، جدار ويندوز، شبكة «عامة»، منفذ البوابة.
import { useCallback, useEffect, useState } from "react"
import { toast } from "@/components/ui/sonner"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"

interface Diag {
  ok: boolean
  platform: string
  qrAddress: string | null
  addresses: { name: string; address: string; private: boolean; virtual: boolean }[]
  gatewayPort: number | null
  firewallRule: boolean | null
  networkCategory: string | null
}

export function NetworkDiag() {
  const [d, setD] = useState<Diag | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/diag/network", { cache: "no-store" })
      if (r.ok) setD((await r.json()) as Diag)
    } catch { /* السيرفر يقلع */ }
  }, [])

  useEffect(() => {
    let alive = true
    fetch("/api/diag/network", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<Diag>) : null))
      .then((j) => { if (alive && j) setD(j) })
      .catch(() => { /* السيرفر يقلع */ })
    return () => { alive = false }
  }, [])

  const fixFirewall = async () => {
    setBusy(true)
    try {
      const r = await fetch("/api/diag/network", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "fix-firewall" }),
      })
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean }
      if (j.ok) toast.success("أُضيفت قاعدة جدار الحماية للشبكة المحلية")
      else toast.error("لم تُضف القاعدة — وافق على نافذة الإذن من ويندوز ثم أعد المحاولة")
      await load()
    } finally {
      setBusy(false)
    }
  }

  if (!d) return null
  const isWin = d.platform === "win32"
  const isPublic = !!d.networkCategory && /public/i.test(d.networkCategory)
  const onlyVirtual = d.addresses.length > 0 && d.addresses.every((a) => a.virtual || !a.private)

  return (
    <details className="rounded-xl border p-3 text-sm">
      <summary className="cursor-pointer font-medium">الهاتف لا يتصل؟ تشخيص الشبكة</summary>
      <div className="mt-3 space-y-2">
        <Row label="عنوان الـ QR" value={d.qrAddress ? `${d.qrAddress}:${d.gatewayPort ?? "?"}` : "لا عنوان شبكة"} bad={!d.qrAddress || onlyVirtual} />
        {d.addresses.length > 1 && (
          <div className="text-xs text-muted-foreground space-y-1">
            {d.addresses.map((a) => (
              <div key={a.address} className="flex items-center gap-2">
                <span className="font-mono">{a.address}</span>
                <span className="truncate">{a.name}</span>
                {a.virtual && <Badge variant="outline">VPN/افتراضي</Badge>}
              </div>
            ))}
          </div>
        )}
        <Row label="البوابة" value={d.gatewayPort ? `تعمل على ${d.gatewayPort}` : "لا تعمل"} bad={!d.gatewayPort} />
        {isWin && (
          <>
            <Row label="جدار حماية ويندوز" value={d.firewallRule ? "مسموح للشبكة المحلية" : "لا قاعدة — قد يُحجب الهاتف"} bad={d.firewallRule === false} />
            {d.firewallRule === false && (
              <Button size="sm" variant="secondary" className="w-full" onClick={fixFirewall} disabled={busy}>
                {busy ? "بانتظار إذن ويندوز…" : "إصلاح جدار الحماية"}
              </Button>
            )}
            {d.networkCategory && (
              <Row label="نوع الشبكة" value={isPublic ? "عامة — اجعلها «خاصة» من إعدادات ويندوز ← الشبكة" : d.networkCategory} bad={isPublic} />
            )}
          </>
        )}
        {onlyVirtual && (
          <p className="text-xs text-warning">العنوان الوحيد المتاح من VPN أو محول افتراضي — وصّل الكمبيوتر بالواي فاي نفسه الذي عليه الهاتف.</p>
        )}
        <p className="text-xs text-muted-foreground">تأكد أن الهاتف على الواي فاي نفسه (لا بيانات الجوال ولا شبكة الضيوف).</p>
      </div>
    </details>
  )
}

function Row({ label, value, bad }: { label: string; value: string; bad?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className={bad ? "text-warning font-medium text-end" : "text-success font-medium text-end"}>{value}</span>
    </div>
  )
}
