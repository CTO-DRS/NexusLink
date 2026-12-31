// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import type { CoreRequest } from "../core-api"
import { resolveSafe } from "@/lib/nexus/fs-server"
import { guardPcOnly } from "@/lib/nexus/http-guard"
import { execFile } from "child_process"
import { promisify } from "util"
import { publicErrorMessage } from "@/lib/nexus/safe-error"

const exec = promisify(execFile)

/** Inspect an APK: real zip listing + naive manifest parsing. */
export async function POST(req: CoreRequest) {
  // FA-22 (تكليف 51): فحص APK (تنفيذ unzip) فعل المالك على الكمبيوتر — loopback حصرًا (نمط FA-16)
  if (!guardPcOnly(req, "apk.denied", "apk-inspect")) {
    return Response.json(
      { ok: false, error: "pc-only", detail: "via-gateway-non-loopback" },
      { status: 403 },
    )
  }
  const { deviceId, path } = await req.json()
  try {
    const abs = resolveSafe(deviceId, path)
    const { stdout } = await exec("unzip", ["-l", abs])
    const lines = stdout.trim().split("\n").slice(3)
    const files: { name: string; size: string }[] = []
    for (const ln of lines) {
      const m = ln.trim().match(/^(\d+)\s+[\d-]+\s+[\d:]+\s+(.+)$/)
      if (m) files.push({ size: m[1], name: m[2] })
    }
    const manifest = files.find((f) => f.name.includes("AndroidManifest"))
    return Response.json({
      ok: true,
      fileName: path.split("/").pop(),
      entries: files.length,
      hasManifest: !!manifest,
      files: files.slice(0, 20),
    })
  } catch (e) {
    return Response.json(
      { ok: false, error: publicErrorMessage(e, "تعذر قراءة الحزمة") },
      { status: 400 }
    )
  }
}
