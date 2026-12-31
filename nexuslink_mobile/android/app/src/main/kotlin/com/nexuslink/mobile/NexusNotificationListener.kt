package com.nexuslink.mobile

import android.app.Notification
import android.content.pm.PackageManager
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.graphics.Bitmap
import android.util.Base64
import java.io.ByteArrayOutputStream

/**
 * §45 — مرآة الإشعارات الحقيقية: هاتف → جسر الاتصالات 3003 → الكمبيوتر.
 *
 * لا تعمل إلا إذا منح المستخدم «الوصول إلى الإشعارات» من إعدادات النظام
 * (لا يمكن لأي تطبيق منحه لنفسه)، وبوجود وكيل Nexus حي ومقترن. ترسل العنوان
 * والنص المختصرين فقط — بلا صور ولا أزرار ولا محتوى الإشعارات الجارية/الصامتة.
 */
class NexusNotificationListener : NotificationListenerService() {

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val n = sbn ?: return
        if (n.packageName == packageName) return // لا صدى لإشعارات Nexus نفسها
        if (n.isOngoing) return // تشغيل موسيقى/تنزيلات/خدمات أمامية
        val notif = n.notification ?: return
        if (notif.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
        if (notif.visibility == Notification.VISIBILITY_SECRET) return // إشعار سري: لا يغادر الهاتف
        val ex = notif.extras ?: return
        val title = ex.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
        val body = (ex.getCharSequence(Notification.EXTRA_BIG_TEXT)
            ?: ex.getCharSequence(Notification.EXTRA_TEXT))?.toString()?.trim().orEmpty()
        if (title.isEmpty() && body.isEmpty()) return
        val appName = try {
            val pm = packageManager
            pm.getApplicationLabel(pm.getApplicationInfo(n.packageName, 0)).toString()
        } catch (_: PackageManager.NameNotFoundException) {
            n.packageName
        } catch (_: Exception) {
            n.packageName
        }
        // رد سريع وصورة مصغرة: فقط بموافقة صريحة (إيقاف افتراضي).
        var replyToken: String? = null
        var imageB64: String? = null
        if (NotifReplyRegistry.enabled(this)) {
            val action = notif.actions?.firstOrNull { a ->
                a.remoteInputs?.any { it.allowFreeFormInput } == true
            }
            if (action != null) {
                replyToken = NotifReplyRegistry.register(this, action.actionIntent, action.remoteInputs)
            }
            imageB64 = thumbnailB64(ex)
        }
        AgentForegroundService.mirrorNotification(
            n.packageName,
            appName.take(60),
            title.take(200),
            body.take(600),
            replyToken,
            imageB64,
        )
    }

    /** صورة الإشعار مصغّرة JPEG بحد 64KB، أو null. لا تُحفظ على القرص. */
    private fun thumbnailB64(ex: android.os.Bundle): String? {
        val bmp = try {
            @Suppress("DEPRECATION")
            (ex.getParcelable<Bitmap>(Notification.EXTRA_PICTURE)
                ?: ex.getParcelable<Bitmap>(Notification.EXTRA_LARGE_ICON))
        } catch (_: Exception) { null } ?: return null
        return try {
            val scale = minOf(1f, 256f / maxOf(bmp.width, bmp.height).coerceAtLeast(1))
            val small = if (scale < 1f) {
                Bitmap.createScaledBitmap(
                    bmp,
                    (bmp.width * scale).toInt().coerceAtLeast(1),
                    (bmp.height * scale).toInt().coerceAtLeast(1),
                    true,
                )
            } else bmp
            val out = ByteArrayOutputStream()
            small.compress(Bitmap.CompressFormat.JPEG, 70, out)
            val bytes = out.toByteArray()
            if (bytes.isEmpty() || bytes.size > 64 * 1024) null
            else Base64.encodeToString(bytes, Base64.NO_WRAP)
        } catch (_: Exception) { null }
    }
}
