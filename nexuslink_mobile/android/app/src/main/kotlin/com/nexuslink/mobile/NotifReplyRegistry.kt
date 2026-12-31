package com.nexuslink.mobile

import android.app.PendingIntent
import android.app.RemoteInput
import android.content.Context
import android.content.Intent
import android.os.Bundle
import java.security.SecureRandom
import java.util.Base64

/**
 * رد سريع ثنائي الاتجاه: يحتفظ بفعل RemoteInput في الذاكرة فقط.
 * إيقاف افتراضي؛ لا يعمل إلا بموافقة صريحة من إعدادات التطبيق،
 * وكل رمز استعمال واحد وينتهي بعد عشر دقائق. لا يُخزَّن محتوى إشعار.
 */
object NotifReplyRegistry {
    const val PREFS = "nexus_notif_reply"
    const val KEY_ENABLED = "enabled"
    private const val TTL_MS = 10 * 60 * 1000L
    private const val MAX_TOKENS = 32
    const val MAX_REPLY_CHARS = 1000

    private data class Entry(
        val intent: PendingIntent,
        val inputs: Array<RemoteInput>,
        val expiresAt: Long,
    )

    private val entries = LinkedHashMap<String, Entry>()
    private val random = SecureRandom()

    fun enabled(ctx: Context): Boolean = try {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_ENABLED, false)
    } catch (_: Exception) { false }

    fun setEnabled(ctx: Context, on: Boolean) {
        try {
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putBoolean(KEY_ENABLED, on).apply()
        } catch (_: Exception) { }
        if (!on) synchronized(entries) { entries.clear() }
    }

    /** يسجّل فعل رد حرّ ويعيد رمزاً مؤقتاً، أو null بلا موافقة/بلا فعل صالح. */
    fun register(ctx: Context, intent: PendingIntent?, inputs: Array<RemoteInput>?): String? {
        if (!enabled(ctx) || intent == null || inputs.isNullOrEmpty()) return null
        if (inputs.none { it.allowFreeFormInput }) return null
        val bytes = ByteArray(18).also { random.nextBytes(it) }
        val token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
        synchronized(entries) {
            val now = System.currentTimeMillis()
            entries.entries.removeAll { now > it.value.expiresAt }
            while (entries.size >= MAX_TOKENS) entries.remove(entries.keys.first())
            entries[token] = Entry(intent, inputs, now + TTL_MS)
        }
        return token
    }

    /** ينفّذ الرد فعلياً عبر RemoteInput. يعيد سبب الرفض أو null عند النجاح. */
    fun execute(ctx: Context, token: String, text: String): String? {
        if (!enabled(ctx)) return "consent-off"
        val clean = text.trim()
        if (clean.isEmpty() || clean.length > MAX_REPLY_CHARS) return "bad-text"
        val entry = synchronized(entries) { entries.remove(token) } ?: return "unknown-or-expired"
        if (System.currentTimeMillis() > entry.expiresAt) return "expired"
        return try {
            val results = Bundle()
            for (input in entry.inputs) {
                if (input.allowFreeFormInput) results.putCharSequence(input.resultKey, clean)
            }
            val fill = Intent()
            RemoteInput.addResultsToIntent(entry.inputs, fill, results)
            entry.intent.send(ctx, 0, fill)
            null
        } catch (_: PendingIntent.CanceledException) {
            "canceled"
        } catch (_: Exception) {
            "send-failed"
        }
    }
}
