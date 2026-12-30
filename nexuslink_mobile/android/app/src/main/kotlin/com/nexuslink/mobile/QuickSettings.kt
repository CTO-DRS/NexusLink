package com.nexuslink.mobile

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.provider.Settings

/**
 * dev:qs — تنفيذ حقيقي لإعدادات الهاتف السريعة من الكمبيوتر.
 *
 * ما يسمح به أندرويد للتطبيقات يُنفَّذ مباشرة (الكشاف، الصوت، السطوع، عدم الإزعاج،
 * التدوير التلقائي). ما يمنعه أندرويد 10+ (Wi-Fi، بلوتوث، بيانات الجوال، نقطة الاتصال،
 * موفر الطاقة) تُفتح لوحته في الهاتف ليؤكده المستخدم بلمسة — والرد يقول ذلك بصدق.
 */
object QuickSettings {

    /** يعيد نص الرد الصادق لما حصل فعلًا على الهاتف. */
    fun apply(ctx: Context, key: String, value: Any?): String {
        val on = when (value) {
            is Boolean -> value
            is Number -> value.toInt() != 0
            else -> false
        }
        val level = (value as? Number)?.toInt()
        return try {
            when (key) {
                "flashlight" -> torch(ctx, on)
                "volMedia" -> volume(ctx, AudioManager.STREAM_MUSIC, level ?: 50, "الوسائط")
                "volRing" -> volume(ctx, AudioManager.STREAM_RING, level ?: 50, "الرنين")
                "brightness" -> brightness(ctx, level ?: 50)
                "dnd" -> dnd(ctx, on)
                "rotate" -> rotate(ctx, on)
                "wifi" -> panel(ctx, if (Build.VERSION.SDK_INT >= 29) Settings.Panel.ACTION_WIFI else Settings.ACTION_WIFI_SETTINGS, "Wi-Fi")
                "data" -> panel(ctx, if (Build.VERSION.SDK_INT >= 29) Settings.Panel.ACTION_INTERNET_CONNECTIVITY else Settings.ACTION_DATA_ROAMING_SETTINGS, "بيانات الجوال")
                "bluetooth" -> panel(ctx, Settings.ACTION_BLUETOOTH_SETTINGS, "البلوتوث")
                "hotspot" -> panel(ctx, Settings.ACTION_WIRELESS_SETTINGS, "نقطة الاتصال")
                "saver" -> panel(ctx, Settings.ACTION_BATTERY_SAVER_SETTINGS, "موفر الطاقة")
                else -> "إعداد غير معروف: $key"
            }
        } catch (e: Exception) {
            "تعذّر تنفيذ «$key» على الهاتف: ${e.message ?: e.javaClass.simpleName}"
        }
    }

    private fun torch(ctx: Context, on: Boolean): String {
        val cm = ctx.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        val id = cm.cameraIdList.firstOrNull { id ->
            cm.getCameraCharacteristics(id).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
        } ?: return "هذا الهاتف بلا كشاف"
        cm.setTorchMode(id, on)
        return if (on) "الكشاف شغّال" else "الكشاف مطفأ"
    }

    private fun volume(ctx: Context, stream: Int, pct: Int, label: String): String {
        val am = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val max = am.getStreamMaxVolume(stream)
        val v = (pct.coerceIn(0, 100) * max + 50) / 100
        am.setStreamVolume(stream, v, 0)
        return "صوت $label ${pct.coerceIn(0, 100)}%"
    }

    private fun brightness(ctx: Context, pct: Int): String {
        if (!Settings.System.canWrite(ctx)) {
            open(ctx, Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.parse("package:${ctx.packageName}")))
            return "السطوع يحتاج إذن «تعديل إعدادات النظام» — طُلب فتح صفحته في الهاتف"
        }
        Settings.System.putInt(ctx.contentResolver, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL)
        Settings.System.putInt(ctx.contentResolver, Settings.System.SCREEN_BRIGHTNESS, (pct.coerceIn(0, 100) * 255) / 100)
        return "السطوع ${pct.coerceIn(0, 100)}%"
    }

    private fun dnd(ctx: Context, on: Boolean): String {
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (!nm.isNotificationPolicyAccessGranted) {
            open(ctx, Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS))
            return "«عدم الإزعاج» يحتاج إذن الوصول له — طُلب فتح صفحته في الهاتف"
        }
        nm.setInterruptionFilter(if (on) NotificationManager.INTERRUPTION_FILTER_PRIORITY else NotificationManager.INTERRUPTION_FILTER_ALL)
        return if (on) "عدم الإزعاج مفعّل" else "عدم الإزعاج مطفأ"
    }

    private fun rotate(ctx: Context, on: Boolean): String {
        if (!Settings.System.canWrite(ctx)) {
            open(ctx, Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.parse("package:${ctx.packageName}")))
            return "التدوير يحتاج إذن «تعديل إعدادات النظام» — طُلب فتح صفحته في الهاتف"
        }
        Settings.System.putInt(ctx.contentResolver, Settings.System.ACCELEROMETER_ROTATION, if (on) 1 else 0)
        return if (on) "التدوير التلقائي مفعّل" else "التدوير التلقائي مطفأ"
    }

    private fun panel(ctx: Context, action: String, label: String): String {
        open(ctx, Intent(action))
        return "أندرويد لا يسمح للتطبيقات بتغيير $label مباشرة — طُلب فتح لوحته في الهاتف لتأكيده بلمسة"
    }

    private fun open(ctx: Context, i: Intent) {
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(i)
    }
}
