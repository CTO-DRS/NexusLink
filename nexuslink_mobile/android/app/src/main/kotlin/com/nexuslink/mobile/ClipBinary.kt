package com.nexuslink.mobile

import android.content.ClipboardManager
import android.content.Context
import android.util.Base64

/**
 * موافقة صور وملفات الحافظة على الهاتف — مغلقة افتراضيًا، مستقلة عن النص.
 * القراءة تفحص وصف الحافظة أولًا: الموسوم حساساً لا يُلمس محتواه (#136).
 */
object ClipBinary {
    private const val PREFS = "nexus_clip_binary"
    private const val KEY = "enabled"
    const val MAX_BYTES = 8 * 1024 * 1024

    fun enabled(ctx: Context): Boolean =
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY, false)

    fun setEnabled(ctx: Context, on: Boolean) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY, on).apply()
    }

    data class Payload(val kind: String, val mime: String, val dataUrl: String, val size: Int)

    /** صورة PNG/JPEG أو ملف صغير من حافظة الهاتف، أو null. بلا موافقة: null فورًا. */
    fun readIfConsented(ctx: Context): Payload? {
        if (!enabled(ctx)) return null
        val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return null
        if (ClipboardSensitivity.isSensitive(cm.primaryClipDescription)) return null
        val clip = cm.primaryClip ?: return null
        if (clip.itemCount == 0) return null
        val uri = clip.getItemAt(0).uri ?: return null
        val mime = ctx.contentResolver.getType(uri)?.lowercase() ?: return null
        val kind = when (mime) {
            "image/png", "image/jpeg" -> "image"
            else -> if (mime.startsWith("image/")) return null else "file"
        }
        val bytes = try {
            ctx.contentResolver.openInputStream(uri)?.use { it.readBytes() }
        } catch (_: Exception) { null } ?: return null
        if (bytes.isEmpty() || bytes.size > MAX_BYTES) return null
        if (kind == "image") {
            val png = bytes.size > 4 && bytes[0] == 0x89.toByte() && bytes[1] == 0x50.toByte()
            val jpg = bytes.size > 3 && bytes[0] == 0xFF.toByte() && bytes[1] == 0xD8.toByte()
            if ((mime == "image/png" && !png) || (mime == "image/jpeg" && !jpg)) return null
        }
        val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
        return Payload(kind, mime, "data:$mime;base64,$b64", bytes.size)
    }
}
