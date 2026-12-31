// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import type { CoreRequest } from "../../core-api"
// استلام ملف فُكّ تشفيره على جهاز الاستقبال (الهاتف فك التشفير في متصفحه
// ثم حفظ الناتج — هذا المسار يمثل "حفظ الهاتف للملف محلياً")
import { promises as fs } from "fs"
import path from "path"
import { nexusStorageRoot } from "@/lib/nexus/data-root"
import { guardPcOnly } from "@/lib/nexus/http-guard"
import { publicErrorMessage } from "@/lib/nexus/safe-error"


const RECV = path.join(nexusStorageRoot(), "media", "Download")

export async function POST(req: CoreRequest) {
  // FA-22 (تكليف 51): كتابة ملف مستلم على قرص الكمبيوتر — loopback حصرًا (نمط FA-16)
  if (!guardPcOnly(req, "sec.denied", "secure-recv")) {
    return Response.json({ ok: false, error: "pc-only", detail: "via-gateway-non-loopback" }, { status: 403 })
  }
  try {
    const { name, dataB64, sha256 } = (await req.json()) as { name?: string; dataB64?: string; sha256?: string }
    if (!name || !dataB64) return Response.json({ ok: false, error: "بيانات ناقصة" }, { status: 400 })
    const buf = Buffer.from(dataB64, "base64")
    await fs.mkdir(RECV, { recursive: true })
    const safe = name.replace(/[\\/:*?"<>|]/g, "_")
    const dest = path.join(RECV, `secure-${Date.now().toString(36)}-${safe}`)
    await fs.writeFile(dest, buf)
    return Response.json({ ok: true, saved: path.basename(dest), size: buf.length, sha256: sha256 ?? null })
  } catch (e) {
    return Response.json({ ok: false, error: publicErrorMessage(e) }, { status: 500 })
  }
}
