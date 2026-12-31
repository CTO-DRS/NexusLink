package com.nexuslink.mobile

import android.content.Context
import android.os.Environment
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile

/**
 * VDriveLive — ذاكرة الهاتف الحية للقرص الافتراضي (عقد §49).
 *
 * إيقاف افتراضي: لا عملية بلا موافقة صريحة في إعدادات الهاتف بمهلة
 * وسحب فوري، وقراءة فقط اختيارية. الجذر المصرح به مجلد NexusLinkDrive
 * في التخزين الخارجي، أو التخزين الخارجي كله إن اختار المستخدم النطاق
 * الكامل وكانت صلاحية MANAGE_EXTERNAL_STORAGE ممنوحة فعلًا — بلا صلاحية
 * يرجع للمجلد المصرح ولا يدّعي وصولًا أوسع.
 *
 * كل مسار وارد يُنظَّف ويُحصر داخل الجذر بعد حل الروابط الرمزية؛
 * الهروب والمطلق والمحجوز مرفوضة قبل لمس القرص. حدود: قطعة 256KiB،
 * مداخل 4096، ملف 8GiB، حذف مجلد غير فارغ مرفوض.
 */
object VDriveLive {
    private const val PREFS = "nexus_vdrive_live"
    private const val KEY_ENABLED = "enabled"
    private const val KEY_READ_ONLY = "read_only"
    private const val KEY_FULL = "full_storage"
    private const val KEY_EXPIRES = "expires_at"
    private const val MAX_TTL_MS = 12L * 3600 * 1000
    private const val WIRE_CHUNK = 256 * 1024
    private const val MAX_ENTRIES = 4096
    private const val MAX_FILE = 8L * 1024 * 1024 * 1024
    private val RESERVED = Regex("(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\\..*)?$")

    fun enabled(ctx: Context): Boolean {
        val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return p.getBoolean(KEY_ENABLED, false) &&
            p.getLong(KEY_EXPIRES, 0) > System.currentTimeMillis()
    }
    fun readOnly(ctx: Context): Boolean =
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getBoolean(KEY_READ_ONLY, true)
    fun fullStorage(ctx: Context): Boolean =
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getBoolean(KEY_FULL, false)

    /** منح/سحب من إعدادات الهاتف فقط — لا مسار شبكي يفتح الموافقة. */
    fun setConsent(ctx: Context, on: Boolean, readOnly: Boolean, full: Boolean) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean(KEY_ENABLED, on)
            .putBoolean(KEY_READ_ONLY, readOnly)
            .putBoolean(KEY_FULL, full)
            .putLong(KEY_EXPIRES,
                if (on) System.currentTimeMillis() + MAX_TTL_MS else 0)
            .apply()
    }

    private fun root(ctx: Context): File {
        val ext = Environment.getExternalStorageDirectory()
        val full = fullStorage(ctx) && Environment.isExternalStorageManager()
        val dir = if (full) ext else File(ext, "NexusLinkDrive")
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    /** تنظيف مسار نسبي أو null عند هروب/شكل فاسد — مرآة نواة Rust. */
    internal fun safeRel(raw: String): String? {
        if (raw.length > 1024 || raw.contains('\u0000')) return null
        val unified = raw.replace('\\', '/')
        if (unified.length >= 2 && unified[1] == ':' &&
            unified[0].isLetter()) return null
        if (unified.startsWith("//")) return null
        val parts = ArrayList<String>()
        for (part in unified.split('/')) {
            if (part.isEmpty() || part == ".") continue
            if (part == ".." || part.length > 255 || part.endsWith(".") ||
                part.endsWith(" ") || RESERVED.matches(part)) return null
            parts.add(part)
        }
        if (parts.size > 32) return null
        return parts.joinToString("/")
    }

    private fun resolve(ctx: Context, rel: String): File? {
        val safe = safeRel(rel) ?: return null
        val root = root(ctx)
        val target = if (safe.isEmpty()) root else File(root, safe)
        // أعمق سلف موجود داخل الجذر بعد حل الروابط — رابط هارب مرفوض
        val rootReal = root.canonicalFile
        var probe: File? = target
        while (probe != null) {
            if (probe.exists()) {
                val real = probe.canonicalFile
                return if (real.path == rootReal.path ||
                    real.path.startsWith(rootReal.path + File.separator)) target
                else null
            }
            probe = probe.parentFile
        }
        return null
    }

    private fun err(code: String) = JSONObject().put("ok", false).put("error", code)
    private fun entry(f: File, name: String) = JSONObject()
        .put("name", name).put("isDir", f.isDirectory)
        .put("size", if (f.isDirectory) 0 else f.length())
        .put("mtime", f.lastModified() / 1000)

    /** تنفيذ عملية واحدة واردة من جسر guard — الرد ack واحد دائمًا. */
    fun handle(ctx: Context, req: JSONObject): JSONObject {
        if (!enabled(ctx)) return err("no-consent")
        val op = req.optString("op")
        val write = op !in setOf("stat", "list", "read")
        if (write && readOnly(ctx)) return err("read-only")
        val path = req.optString("path", "")
        val file = resolve(ctx, path) ?: return err("invalid-path")
        return try {
            when (op) {
                "stat" -> {
                    if (!file.exists()) err("not-found")
                    else JSONObject().put("ok", true)
                        .put("entry", entry(file, path.substringAfterLast('/')))
                }
                "list" -> {
                    if (!file.exists()) err("not-found")
                    else if (!file.isDirectory) err("not-dir")
                    else {
                        val kids = (file.listFiles() ?: emptyArray())
                            .sortedBy { it.name }.take(MAX_ENTRIES)
                        val arr = JSONArray()
                        for (k in kids) {
                            if (safeRel(k.name) == k.name) arr.put(entry(k, k.name))
                        }
                        JSONObject().put("ok", true).put("entries", arr)
                    }
                }
                "read" -> {
                    val off = req.optLong("off", 0)
                    val len = req.optInt("len", 0)
                    if (off < 0 || len < 0 || len > WIRE_CHUNK) err("too-large")
                    else if (!file.exists()) err("not-found")
                    else if (file.isDirectory) err("is-dir")
                    else RandomAccessFile(file, "r").use { raf ->
                        if (off >= raf.length()) {
                            JSONObject().put("ok", true).put("dataB64", "")
                        } else {
                            raf.seek(off)
                            val buf = ByteArray(minOf(len.toLong(),
                                raf.length() - off).toInt())
                            raf.readFully(buf)
                            JSONObject().put("ok", true).put("dataB64",
                                Base64.encodeToString(buf, Base64.NO_WRAP))
                        }
                    }
                }
                "write" -> {
                    val off = req.optLong("off", 0)
                    val data = Base64.decode(req.optString("dataB64", ""),
                        Base64.NO_WRAP)
                    if (off < 0 || data.size > WIRE_CHUNK ||
                        off + data.size > MAX_FILE) err("too-large")
                    else if (file.isDirectory) err("is-dir")
                    else {
                        file.parentFile?.mkdirs()
                        RandomAccessFile(file, "rw").use { raf ->
                            raf.seek(off); raf.write(data)
                        }
                        JSONObject().put("ok", true).put("written", data.size)
                    }
                }
                "create" -> when {
                    path.isEmpty() -> err("invalid-path")
                    file.exists() -> err("exists")
                    else -> {
                        file.parentFile?.mkdirs()
                        if (file.createNewFile()) JSONObject().put("ok", true)
                        else err("io")
                    }
                }
                "mkdir" -> when {
                    path.isEmpty() -> err("invalid-path")
                    file.exists() -> err("exists")
                    else -> if (file.mkdirs()) JSONObject().put("ok", true)
                        else err("io")
                }
                "remove" -> when {
                    path.isEmpty() -> err("invalid-path")
                    !file.exists() -> err("not-found")
                    // حذف مجلد غير فارغ مرفوض — File.delete يفرضه أصلًا
                    file.delete() -> JSONObject().put("ok", true)
                    else -> err("io")
                }
                "rename" -> {
                    val to = req.optString("to", "")
                    val target = resolve(ctx, to)
                    when {
                        path.isEmpty() || to.isEmpty() || target == null ->
                            err("invalid-path")
                        !file.exists() -> err("not-found")
                        target.exists() -> err("exists")
                        else -> {
                            target.parentFile?.mkdirs()
                            if (file.renameTo(target)) JSONObject().put("ok", true)
                            else err("io")
                        }
                    }
                }
                "truncate" -> {
                    val size = req.optLong("size", -1)
                    if (size < 0 || size > MAX_FILE) err("too-large")
                    else if (!file.exists()) err("not-found")
                    else if (file.isDirectory) err("is-dir")
                    else {
                        RandomAccessFile(file, "rw").use { it.setLength(size) }
                        JSONObject().put("ok", true)
                    }
                }
                else -> err("invalid-request")
            }
        } catch (e: Exception) {
            // لا محتوى ولا مسار كامل في السجل — رمز خطأ فقط للطالب
            err("io")
        }
    }
}
