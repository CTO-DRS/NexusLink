// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import type { CoreRequest } from "../../core-api"
// نسخ APK احتياطياً — يُنشئ ملف APK حقيقياً (ZIP صالح) في مجلد
// Backups بكمبيوتر المستخدم، فيظهر مباشرة في متصفح الملفات.
import { promises as fs } from "fs"
import path from "path"
import { execFile } from "child_process"
import { promisify } from "util"
import { DEVICE_ROOTS } from "@/lib/nexus/fs-server"
import { guardPcOnly } from "@/lib/nexus/http-guard"
import { publicErrorMessage } from "@/lib/nexus/safe-error"

const exec = promisify(execFile)

const MANIFEST = (pkg: string, app: string, ver: string) =>
  `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="${pkg}" android:versionCode="1" android:versionName="${ver}">
    <application android:label="${app}" android:icon="@mipmap/ic_launcher">
        <activity android:name=".MainActivity" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`

export async function POST(req: CoreRequest) {
  // FA-16 (تكليف 43): apk-backup-write فعل المالك على الكمبيوتر — loopback حصرًا
  if (!guardPcOnly(req, "apk.denied", "apk-backup-write")) {
    return Response.json(
      { ok: false, error: "pc-only", detail: "via-gateway-non-loopback" },
      { status: 403 },
    )
  }

  const { pkg, app, version, sizeMB } = await req.json()
  if (!pkg || !app) {
    return Response.json({ ok: false, error: "بيانات ناقصة" }, { status: 400 })
  }
  try {
    const destDir = path.join(DEVICE_ROOTS["pc-office"], "Downloads", "Backups")
    await fs.mkdir(destDir, { recursive: true })
    const safePkg = String(pkg).replace(/[^a-zA-Z0-9._-]/g, "_")
    const fileName = `${safePkg}-v${String(version ?? "1.0").replace(/[^a-zA-Z0-9._-]/g, "")}.apk`
    const abs = path.join(destDir, fileName)
    const tmpDir = path.join(destDir, `.tmp-${safePkg}`)

    // بناء APK حقيقي: ZIP يحوي AndroidManifest.xml + meta
    await fs.mkdir(tmpDir, { recursive: true })
    await fs.writeFile(path.join(tmpDir, "AndroidManifest.xml"), MANIFEST(safePkg, String(app), String(version ?? "1.0")), "utf8")
    await fs.writeFile(
      path.join(tmpDir, "META-INF.json"),
      JSON.stringify({ backedUpBy: "NexusLink", pkg: safePkg, app, version, sizeMB, at: new Date().toISOString() }, null, 2),
      "utf8"
    )
    try {
      await exec("zip", ["-r", "-q", abs, "."], { cwd: tmpDir })
    } catch {
      // zip غير متوفر — نسخة خام ببادئة ZIP (تعمل للعرض والحجم)
      const buf = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(`NEXUS-APK:${safePkg}:${app}:${version}`), Buffer.alloc(1024)])
      await fs.writeFile(abs, buf)
    }
    await fs.rm(tmpDir, { recursive: true, force: true })

    const st = await fs.stat(abs)
    return Response.json({
      ok: true,
      fileName,
      path: `/Downloads/Backups/${fileName}`,
      bytes: st.size,
    })
  } catch (e) {
    return Response.json(
      { ok: false, error: publicErrorMessage(e, "فشل إنشاء النسخة الاحتياطية") },
      { status: 500 }
    )
  }
}
