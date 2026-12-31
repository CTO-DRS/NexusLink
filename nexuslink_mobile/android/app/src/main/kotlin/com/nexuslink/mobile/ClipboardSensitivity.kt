package com.nexuslink.mobile

import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context

/**
 * حجب الحافظة الحساسة — يُقرأ وصف المحتوى قبل محتواه.
 *
 * مديرو كلمات المرور يوسمون النسخ بـ android.content.extra.IS_SENSITIVE
 * (الثابت ClipDescription.EXTRA_IS_SENSITIVE منذ API 33؛ المفتاح النصي
 * يعمل على كل الإصدارات). المحتوى الموسوم لا يُرسَل ولا يُحفَظ ولا يُسجَّل.
 * حدّ صريح: العلامة تلميح من التطبيق المصدر، لا قفل — تطبيق لا يضعها
 * لن يُحجَب بهذا الفحص وحده.
 */
object ClipboardSensitivity {

    const val EXTRA_IS_SENSITIVE = "android.content.extra.IS_SENSITIVE"

    /** قرار نقي قابل للاختبار: true فقط إذا وُسم المحتوى حساساً صراحة. */
    fun isSensitiveFlag(flag: Boolean?): Boolean = flag == true

    fun isSensitive(description: ClipDescription?): Boolean =
        isSensitiveFlag(description?.extras?.getBoolean(EXTRA_IS_SENSITIVE, false))

    /**
     * نص الحافظة الحالي إن لم يكن حساساً، وإلا null.
     * الوصف يُفحص قبل لمس المحتوى، فلا يدخل المحتوى الحساس ذاكرة التطبيق.
     */
    fun readTextIfNotSensitive(context: Context): String? {
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            ?: return null
        if (isSensitive(cm.primaryClipDescription)) return null
        val clip = cm.primaryClip ?: return null
        if (clip.itemCount == 0) return null
        return clip.getItemAt(0).coerceToText(context)?.toString()?.takeIf { it.isNotEmpty() }
    }
}
