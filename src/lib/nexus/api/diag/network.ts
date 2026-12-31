// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import type { CoreRequest } from "../../core-api"
import { execFile } from "node:child_process"
import os from "node:os"
import { guardPcOnly } from "@/lib/nexus/http-guard"
import { describeLanIpv4, pickLanIpv4 } from "@/lib/nexus/lan-ip"
import { ensurePairToken } from "@/lib/nexus/pair-token"
import { readEnterprisePolicy, resolveEffectivePosture } from "@/lib/enterprise-policy"


// تشخيص «الهاتف لا يتصل» على الكمبيوتر (2026-12-30) — loopback حصرًا.
// GET  → العناوين (المختار للـ QR أولًا، والـ VPN/الافتراضية معلَّمة)، منفذ البوابة،
//        وعلى ويندوز: قاعدة الجدار «NexusLink (LAN)» وفئة الشبكة (Public/Private).
// POST {action:"fix-firewall"} (ويندوز) → يضيف القاعدة بموجة UAC واحدة لـ node.exe
//        الجاري نفسه، مقيدة بالشبكة المحلية (remoteip=localsubnet) — نفس قاعدة المثبّت.
const RULE = "NexusLink (LAN)"
const isWin = process.platform === "win32"

function run(cmd: string, args: string[], timeout = 5000): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    // windowsHide: بلا نافذة كونسول (درس بلاغ 2026-12-30)
    execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout) => {
      const c = err ? (err as { code?: unknown }).code : 0
      const code = typeof c === "number" ? c : err ? 1 : 0
      resolve({ code, out: String(stdout ?? "") })
    })
  })
}

async function gatewayPort(): Promise<number | null> {
  for (const p of [Number(process.env.NEXUSLINK_GATEWAY_PORT || 0) || 81, 8180]) {
    try {
      const r = await fetch(`http://127.0.0.1:${p}/__gw/health`, { signal: AbortSignal.timeout(500), cache: "no-store" })
      const j = (await r.json()) as { role?: string }
      if (j?.role === "gateway") return p
    } catch { /* ليست هنا */ }
  }
  return null
}

async function windowsFacts(): Promise<{ firewallRule: boolean | null; networkCategory: string | null }> {
  if (!isWin) return { firewallRule: null, networkCategory: null }
  const fw = await run("netsh", ["advfirewall", "firewall", "show", "rule", `name=${RULE}`])
  const prof = await run("powershell", [
    "-NoProfile", "-NonInteractive", "-Command",
    "(Get-NetConnectionProfile | Select-Object -ExpandProperty NetworkCategory) -join ','",
  ])
  const cat = prof.out.trim()
  return { firewallRule: fw.code === 0 && fw.out.includes(RULE), networkCategory: cat || null }
}

export async function GET(req: CoreRequest) {
  if (!guardPcOnly(req, "pair.admin.denied", "diag-network")) {
    return Response.json({ ok: false, error: "pc-only" }, { status: 403 })
  }
  const ifaces = os.networkInterfaces()
  const [port, win] = await Promise.all([gatewayPort(), windowsFacts()])
  // رابط صفحة /phone للهاتف (رمز «الوسائط»): عنوان الشبكة المحلية + البوابة + رمز
  // الاقتران (البوابة ترفض الواصل الخارجي بدونه). تحت إغلاق مؤسسي لا رابط — بصدق.
  const lan = pickLanIpv4(ifaces)
  const posture = resolveEffectivePosture(readEnterprisePolicy())
  const pairRec = posture.closed ? null : ensurePairToken()
  const phoneUrl = lan && port && pairRec ? `http://${lan}:${port}/phone?pair=${encodeURIComponent(pairRec.token)}` : null
  return Response.json({
    ok: true,
    platform: process.platform,
    phoneUrl,
    qrAddress: lan,
    addresses: describeLanIpv4(ifaces),
    gatewayPort: port,
    ...win,
  }, { headers: { "cache-control": "no-store" } })
}

export async function POST(req: CoreRequest) {
  if (!guardPcOnly(req, "pair.admin.denied", "diag-network-fix")) {
    return Response.json({ ok: false, error: "pc-only" }, { status: 403 })
  }
  const body = (await req.json().catch(() => ({}))) as { action?: string }
  if (body.action !== "fix-firewall") return Response.json({ ok: false, error: "unknown-action" }, { status: 400 })
  if (!isWin) return Response.json({ ok: false, error: "windows-only" }, { status: 400 })
  const prog = process.execPath.replace(/'/g, "''")
  const args = `advfirewall firewall add rule name="${RULE}" dir=in action=allow program="${prog}" enable=yes profile=any remoteip=localsubnet`
  const r = await run("powershell", [
    "-NoProfile", "-NonInteractive", "-Command",
    `Start-Process -FilePath netsh -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '${args}'`,
  ], 60000)
  const after = await windowsFacts()
  return Response.json({ ok: after.firewallRule === true, code: r.code, firewallRule: after.firewallRule })
}
