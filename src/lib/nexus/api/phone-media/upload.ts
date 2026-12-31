// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import type { CoreRequest } from "../../core-api"
// رفع ملف من الكمبيوتر إلى مجلد في الهاتف (المرحلة 4 — «ملفات الهاتف» بالاتجاهين).
// نفس نمط وكيل القائمة (FA-18): الوجهة والرمز من حالة السيرفر حصرًا (agentMedia)،
// العميل يرسل dir/name كقيم فقط والهاتف يعقّمهما ويرفض «..» ولا يكتب فوق ملف.
// الجسم يُمرَّر تدفقيًا (لا تحميل كامل في الذاكرة). loopback حصرًا (guardPcOnly).
import { agentMedia } from "@/lib/nexus/guard-bridge"
import { guardPcOnly } from "@/lib/nexus/http-guard"


export async function POST(req: CoreRequest) {
  if (!guardPcOnly(req, "prod.denied", "phone-media-upload")) {
    return Response.json({ ok: false, error: "pc-only" }, { status: 403 })
  }
  const media = agentMedia()
  if (!media?.lanIp || !media.port || !media.token) {
    return Response.json({ ok: false, error: "phone-media-offline" }, { status: 503 })
  }
  const sp = new URL(req.url).searchParams
  const dir = String(sp.get("dir") ?? "").slice(0, 512)
  const name = String(sp.get("name") ?? "").slice(0, 255)
  if (!dir || !name || name.includes("/") || name.includes("\\") || name.includes("..")) {
    return Response.json({ ok: false, error: "bad-name" }, { status: 400 })
  }
  if (!req.body) return Response.json({ ok: false, error: "empty-body" }, { status: 400 })
  const target = `http://${media.lanIp}:${media.port}/upload?token=${encodeURIComponent(media.token)}&dir=${encodeURIComponent(dir)}&name=${encodeURIComponent(name)}`
  try {
    const r = await fetch(target, {
      method: "PUT",
      body: req.body,
      // تدفق نصف ثنائي لتمرير الجسم دون تخزينه
      duplex: "half",
      headers: { "content-type": "application/octet-stream" },
    } as RequestInit & { duplex: "half" })
    const j = (await r.json().catch(() => null)) as { ok?: boolean; saved?: string; error?: string } | null
    return Response.json(j ?? { ok: false, error: "bad-agent-response" }, { status: r.ok ? 200 : r.status })
  } catch {
    return Response.json({ ok: false, error: "phone-media-unreachable" }, { status: 502 })
  }
}
