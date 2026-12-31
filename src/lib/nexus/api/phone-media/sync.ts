// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import type { CoreRequest } from "../../core-api"
// مزامنة مجلد بين الهاتف والكمبيوتر بالاتجاهين (system-map §5 — آخر بند).
// ============================================================================
// · المجلد المحلي: ~/Downloads/NexusLink/Sync/<اسم مجلد الهاتف> (يُنشأ تلقائيًا).
// · مستوى واحد (ملفات فقط، بلا مجلدات فرعية) — موثق بصدق في الواجهة.
// · قاعدة آمنة لا تحذف شيئًا أبدًا: الملف الموجود في جهة فقط يُنسخ للأخرى؛
//   الموجود في الجهتين بحجم مختلف = «تعارض» يُبلَّغ ولا يُكتب فوقه.
// · الوجهة والرمز من حالة السيرفر حصرًا (agentMedia) — نفس نمط FA-18، loopback حصرًا.
import { createReadStream, createWriteStream } from "node:fs"
import { mkdir, readdir, stat, rename, unlink } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { agentMedia } from "@/lib/nexus/guard-bridge"
import { guardPcOnly } from "@/lib/nexus/http-guard"


type Mode = "both" | "toPc" | "toPhone"
interface PhoneEntry { name: string; path: string; isDir: boolean; size: number }

// eslint-disable-next-line no-control-regex
const safeName = (n: string) => n.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 200)

export async function POST(req: CoreRequest) {
  if (!guardPcOnly(req, "prod.denied", "phone-media-sync")) {
    return Response.json({ ok: false, error: "pc-only" }, { status: 403 })
  }
  const media = agentMedia()
  if (!media?.lanIp || !media.port || !media.token) {
    return Response.json({ ok: false, error: "phone-media-offline" }, { status: 503 })
  }
  const body = (await req.json().catch(() => null)) as { phoneDir?: unknown; mode?: unknown } | null
  const phoneDir = String(body?.phoneDir ?? "").replace(/\/+$/, "").slice(0, 512)
  const mode: Mode = body?.mode === "toPc" || body?.mode === "toPhone" ? body.mode : "both"
  if (!phoneDir.startsWith("/storage/") || phoneDir.includes("..")) {
    return Response.json({ ok: false, error: "bad-path" }, { status: 400 })
  }
  const base = `http://${media.lanIp}:${media.port}`
  const tok = encodeURIComponent(media.token)

  // ١) قائمة الهاتف
  let phone: PhoneEntry[]
  try {
    const r = await fetch(`${base}/list?token=${tok}&dir=${encodeURIComponent(phoneDir)}`, { signal: AbortSignal.timeout(8000) })
    const j = (await r.json()) as { ok?: boolean; entries?: PhoneEntry[]; error?: string }
    if (!j.ok) return Response.json({ ok: false, error: j.error ?? "phone-list-failed" }, { status: 502 })
    phone = (j.entries ?? []).filter((e) => !e.isDir)
  } catch {
    return Response.json({ ok: false, error: "phone-media-unreachable" }, { status: 502 })
  }

  // ٢) القائمة المحلية
  const folder = safeName(phoneDir.split("/").filter(Boolean).pop() ?? "phone") || "phone"
  const localDir = path.join(os.homedir(), "Downloads", "NexusLink", "Sync", folder)
  await mkdir(localDir, { recursive: true })
  const local = new Map<string, number>()
  for (const d of await readdir(localDir, { withFileTypes: true })) {
    if (!d.isFile() || d.name.startsWith(".") || d.name.endsWith(".part")) continue
    local.set(d.name, (await stat(path.join(localDir, d.name))).size)
  }
  const phoneMap = new Map(phone.map((e) => [e.name, e]))

  const toPc: string[] = []
  const toPhone: string[] = []
  const conflicts: string[] = []
  const failed: string[] = []

  // ٣) الهاتف ← الكمبيوتر
  if (mode !== "toPhone") {
    for (const e of phone) {
      const ls = local.get(safeName(e.name))
      if (ls !== undefined) { if (ls !== e.size) conflicts.push(e.name); continue }
      const dest = path.join(localDir, safeName(e.name))
      const tmp = `${dest}.part`
      try {
        const r = await fetch(`${base}/stream?token=${tok}&path=${encodeURIComponent(e.path)}`, { signal: AbortSignal.timeout(10 * 60_000) })
        if (!r.ok || !r.body) throw new Error(String(r.status))
        await pipeline(Readable.fromWeb(r.body as import("node:stream/web").ReadableStream), createWriteStream(tmp))
        await rename(tmp, dest)
        toPc.push(e.name)
      } catch {
        await unlink(tmp).catch(() => {})
        failed.push(e.name)
      }
    }
  }

  // ٤) الكمبيوتر ← الهاتف
  if (mode !== "toPc") {
    for (const [name, size] of local) {
      const pe = phoneMap.get(name)
      if (pe) { if (pe.size !== size && !conflicts.includes(name)) conflicts.push(name); continue }
      if (toPc.includes(name)) continue
      try {
        const r = await fetch(`${base}/upload?token=${tok}&dir=${encodeURIComponent(phoneDir)}&name=${encodeURIComponent(name)}`, {
          method: "PUT",
          body: Readable.toWeb(createReadStream(path.join(localDir, name))) as unknown as BodyInit,
          duplex: "half",
          headers: { "content-type": "application/octet-stream" },
          signal: AbortSignal.timeout(10 * 60_000),
        } as RequestInit & { duplex: "half" })
        const j = (await r.json().catch(() => null)) as { ok?: boolean } | null
        if (j?.ok) toPhone.push(name)
        else failed.push(name)
      } catch {
        failed.push(name)
      }
    }
  }

  return Response.json({ ok: true, localDir, phoneDir, toPc, toPhone, conflicts, failed, at: Date.now() })
}
