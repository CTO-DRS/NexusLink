// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import type { CoreRequest } from "../../core-api"
// نقل ملف من الهاتف إلى الكمبيوتر — نفس نمط وكيل القائمة (FA-18):
// الوجهة والرمز من حالة السيرفر حصرًا (agentMedia) — العميل يرسل مسار الملف
// على الهاتف كقيمة فقط، والهاتف يرفض «..». الحفظ في ~/Downloads/NexusLink
// باسم لا يكتب فوق ملف موجود. loopback حصرًا (guardPcOnly).
import { createWriteStream } from "node:fs"
import { mkdir, stat } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import { agentMedia } from "@/lib/nexus/guard-bridge"
import { guardPcOnly } from "@/lib/nexus/http-guard"


async function freeName(dir: string, name: string): Promise<string> {
  const ext = path.extname(name)
  const base = name.slice(0, name.length - ext.length)
  for (let i = 0; i < 1000; i++) {
    const cand = path.join(dir, i === 0 ? name : `${base} (${i})${ext}`)
    try {
      await stat(cand)
    } catch {
      return cand
    }
  }
  return path.join(dir, `${base}-${Date.now()}${ext}`)
}

export async function POST(req: CoreRequest) {
  if (!guardPcOnly(req, "prod.denied", "phone-media-save")) {
    return Response.json({ ok: false, error: "pc-only" }, { status: 403 })
  }
  const media = agentMedia()
  if (!media?.lanIp || !media.port || !media.token) {
    return Response.json({ ok: false, error: "phone-media-offline" }, { status: 503 })
  }
  const body = (await req.json().catch(() => null)) as { path?: unknown } | null
  const src = String(body?.path ?? "").slice(0, 1024)
  if (!src.startsWith("/storage/") || src.includes("..")) {
    return Response.json({ ok: false, error: "bad-path" }, { status: 400 })
  }
  // اسم آمن: آخر جزء فقط، بلا فواصل مسار أو محارف تحكم
  const rawName = src.split("/").filter(Boolean).pop() ?? "file"
  // eslint-disable-next-line no-control-regex
  const name = rawName.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 200) || "file"
  const target = `http://${media.lanIp}:${media.port}/stream?token=${encodeURIComponent(media.token)}&path=${encodeURIComponent(src)}`
  // ?progress=1 → NDJSON تدفقي: {"p":منقول,"t":الكلي} كل ~300ms ثم السطر الأخير {"ok":…}
  // (system-map §5: عدّاد تقدّم للنقل من الهاتف بدل إشعار بعد الانتهاء فقط). بلاه: JSON كما كان.
  const wantProgress = new URL(req.url).searchParams.get("progress") === "1"
  const run = async (onProgress?: (p: number, t: number) => void) => {
    const r = await fetch(target, { signal: AbortSignal.timeout(10 * 60_000) })
    if (!r.ok || !r.body) return { ok: false as const, error: `phone-http-${r.status}` }
    const total = Number(r.headers.get("content-length") || 0)
    const dir = path.join(os.homedir(), "Downloads", "NexusLink")
    await mkdir(dir, { recursive: true })
    const dest = await freeName(dir, name)
    let moved = 0
    let last = 0
    const counter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        moved += chunk.length
        const now = Date.now()
        if (onProgress && now - last > 300) { last = now; onProgress(moved, total) }
        cb(null, chunk)
      },
    })
    await pipeline(Readable.fromWeb(r.body as import("node:stream/web").ReadableStream), counter, createWriteStream(dest))
    const st = await stat(dest)
    return { ok: true as const, saved: dest, size: st.size }
  }
  if (!wantProgress) {
    try {
      const out = await run()
      return Response.json(out, { status: out.ok ? 200 : 502 })
    } catch {
      return Response.json({ ok: false, error: "phone-media-unreachable" }, { status: 502 })
    }
  }
  const enc = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const line = (o: unknown) => controller.enqueue(enc.encode(JSON.stringify(o) + "\n"))
      try {
        const out = await run((p, t) => line({ p, t }))
        line(out)
      } catch {
        line({ ok: false, error: "phone-media-unreachable" })
      }
      controller.close()
    },
  })
  return new Response(stream, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } })
}
