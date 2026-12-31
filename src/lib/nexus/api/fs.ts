// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import type { CoreRequest } from "../core-api"
import { listDir, runOps, searchFs, dirStats, OpsPayload } from "@/lib/nexus/fs-server"
import { guardPcOnly } from "@/lib/nexus/http-guard"
import { publicErrorMessage } from "@/lib/nexus/safe-error"


export async function GET(req: CoreRequest) {
  const sp = req.nextUrl.searchParams
  const deviceId = sp.get("device") || "galaxy-s24"
  const vpath = sp.get("path") || "/"
  const q = sp.get("q")

  try {
    if (q) {
      const results = await searchFs(deviceId, q)
      return Response.json({ entries: results, path: vpath })
    }
    const entries = await listDir(deviceId, vpath)
    return Response.json({ entries, path: vpath })
  } catch (e) {
    return Response.json(
      { error: publicErrorMessage(e, "خطأ في القراءة") },
      { status: 400 }
    )
  }
}

export async function POST(req: CoreRequest) {
  // FA-14 (تكليف 41): كل عمليات runOps مدمرة على قرص الكمبيوتر
  // (mkdir/rename/delete/copy/move/zip/extract) — loopback حصرًا (عقيدة FA-13 على HTTP)
  if (!guardPcOnly(req, "fs.denied", "runOps")) {
    return Response.json(
      { ok: false, error: "pc-only", detail: "via-gateway-non-loopback" },
      { status: 403 },
    )
  }
  const body = (await req.json().catch(() => null)) as OpsPayload | null
  if (!body) return Response.json({ error: "طلب غير صالح" }, { status: 400 })
  try {
    const r = await runOps(body)
    if (!r.ok) return Response.json(r, { status: 400 })
    return Response.json(r)
  } catch (e) {
    return Response.json(
      { ok: false, message: publicErrorMessage(e, "فشلت العملية") },
      { status: 500 }
    )
  }
}

// quick dir stats used by the file browser footer
export async function PUT(req: CoreRequest) {
  const { deviceId, path } = await req.json()
  try {
    const s = await dirStats(deviceId, path || "/")
    return Response.json(s)
  } catch {
    return Response.json({ bytes: 0, count: 0, dirs: 0 })
  }
}
