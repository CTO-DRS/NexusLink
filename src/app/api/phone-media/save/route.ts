// نقل ملف من الهاتف إلى الكمبيوتر — نفس نمط وكيل القائمة (FA-18):
// الوجهة والرمز من حالة السيرفر حصرًا (agentMedia) — العميل يرسل مسار الملف
// على الهاتف كقيمة فقط، والهاتف يرفض «..». الحفظ في ~/Downloads/NexusLink
// باسم لا يكتب فوق ملف موجود. loopback حصرًا (guardPcOnly).
import { NextRequest, NextResponse } from "next/server"
import { createWriteStream } from "node:fs"
import { mkdir, stat } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { agentMedia } from "@/lib/nexus/guard-bridge"
import { guardPcOnly } from "@/lib/nexus/http-guard"

export const dynamic = "force-dynamic"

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

export async function POST(req: NextRequest) {
  if (!guardPcOnly(req, "prod.denied", "phone-media-save")) {
    return NextResponse.json({ ok: false, error: "pc-only" }, { status: 403 })
  }
  const media = agentMedia()
  if (!media?.lanIp || !media.port || !media.token) {
    return NextResponse.json({ ok: false, error: "phone-media-offline" }, { status: 503 })
  }
  const body = (await req.json().catch(() => null)) as { path?: unknown } | null
  const src = String(body?.path ?? "").slice(0, 1024)
  if (!src.startsWith("/storage/") || src.includes("..")) {
    return NextResponse.json({ ok: false, error: "bad-path" }, { status: 400 })
  }
  // اسم آمن: آخر جزء فقط، بلا فواصل مسار أو محارف تحكم
  const rawName = src.split("/").filter(Boolean).pop() ?? "file"
  // eslint-disable-next-line no-control-regex
  const name = rawName.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 200) || "file"
  const target = `http://${media.lanIp}:${media.port}/stream?token=${encodeURIComponent(media.token)}&path=${encodeURIComponent(src)}`
  try {
    const r = await fetch(target, { signal: AbortSignal.timeout(10 * 60_000) })
    if (!r.ok || !r.body) {
      return NextResponse.json({ ok: false, error: `phone-http-${r.status}` }, { status: 502 })
    }
    const dir = path.join(os.homedir(), "Downloads", "NexusLink")
    await mkdir(dir, { recursive: true })
    const dest = await freeName(dir, name)
    await pipeline(Readable.fromWeb(r.body as import("node:stream/web").ReadableStream), createWriteStream(dest))
    const st = await stat(dest)
    return NextResponse.json({ ok: true, saved: dest, size: st.size })
  } catch {
    return NextResponse.json({ ok: false, error: "phone-media-unreachable" }, { status: 502 })
  }
}
