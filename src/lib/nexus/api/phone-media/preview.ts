// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import type { CoreRequest } from "../../core-api"
// معاينة ملف من الهاتف دون نقله (المرحلة 4): صورة/PDF/نص/صوت عبر وكيل نفس الأصل،
// فتبقى CSP (img-src/connect-src 'self') صافية والرمز لا يصل للمتصفح.
// الوجهة من agentMedia حصرًا؛ المسار قيمة يعقّمها الهاتف. loopback حصرًا.
import { agentMedia } from "@/lib/nexus/guard-bridge"
import { guardPcOnly } from "@/lib/nexus/http-guard"


const MAX_PREVIEW = 64 * 1024 * 1024

export async function GET(req: CoreRequest) {
  if (!guardPcOnly(req, "prod.denied", "phone-media-preview")) {
    return Response.json({ ok: false, error: "pc-only" }, { status: 403 })
  }
  const media = agentMedia()
  if (!media?.lanIp || !media.port || !media.token) {
    return Response.json({ ok: false, error: "phone-media-offline" }, { status: 503 })
  }
  const p = String(new URL(req.url).searchParams.get("path") ?? "").slice(0, 1024)
  if (!p || p.includes("..")) return Response.json({ ok: false, error: "bad-path" }, { status: 400 })
  const target = `http://${media.lanIp}:${media.port}/stream?token=${encodeURIComponent(media.token)}&path=${encodeURIComponent(p)}`
  try {
    const r = await fetch(target, { signal: AbortSignal.timeout(20000) })
    const len = Number(r.headers.get("content-length") || 0)
    if (!r.ok || !r.body) return Response.json({ ok: false, error: "not-found" }, { status: r.status || 502 })
    if (len > MAX_PREVIEW) return Response.json({ ok: false, error: "too-large" }, { status: 413 })
    return new Response(r.body, {
      headers: {
        "content-type": r.headers.get("content-type") || "application/octet-stream",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "content-disposition": "inline",
      },
    })
  } catch {
    return Response.json({ ok: false, error: "phone-media-unreachable" }, { status: 502 })
  }
}
