package com.nexuslink.mobile

import android.app.ActivityOptions
import android.content.Context
import android.content.Intent
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.projection.MediaProjection
import android.os.Build
import android.view.Surface

/**
 * نوافذ تطبيقات الهاتف على الكمبيوتر (عقد §48) — إيقاف افتراضي،
 * لا فتح إلا بموافقة MediaProjection صريحة ومفتاح مفعّل.
 *
 * لكل نافذة شاشة افتراضية عامة بسطح مشفرها العتادي (§47) ومنفذ
 * UDP خاص، ويُحاول إطلاق التطبيق عليها بـ setLaunchDisplayId.
 * حد صريح لا يُتجاوز: تطبيق غير قابل لتعدد النوافذ أو آمن/DRM قد
 * يرفض النظام إطلاقه على الشاشة الافتراضية أو يعيده للشاشة
 * الرئيسية أو يعرضه أسود — الحالة تُعلن كما هي ولا يُدّعى نجاح.
 * الإدخال الموجه للشاشة يحتاج GestureDescription.setDisplayId
 * (API 34+)؛ دونها يُرفض صراحة بدل لمس الشاشة الرئيسية بالخطأ.
 */
object AppWindowManager {
    const val MAX_WINDOWS = 4
    const val PORT_BASE = 3013

    data class Window(
        val id: String,
        val pkg: String,
        val name: String,
        val port: Int,
        val encoder: HwStreamEncoder,
    ) {
        val displayId: Int get() = encoder.displayId
    }

    private val windows = LinkedHashMap<String, Window>()
    private var seq = 0

    @Synchronized
    fun list(): List<Map<String, Any?>> = windows.values.map {
        mapOf(
            "id" to it.id, "pkg" to it.pkg, "name" to it.name,
            "port" to it.port, "displayId" to it.displayId,
            "running" to it.encoder.isRunning,
        )
    }

    /** تطبيقات قابلة للتشغيل: لها نية إطلاق، مرتبة بالاسم. */
    fun launchableApps(ctx: Context): List<Map<String, String>> {
        val pm = ctx.packageManager
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        return pm.queryIntentActivities(intent, 0)
            .map {
                mapOf(
                    "pkg" to it.activityInfo.packageName,
                    "name" to it.loadLabel(pm).toString(),
                )
            }
            .distinctBy { it["pkg"] }
            .sortedBy { it["name"] }
    }

    /**
     * فتح نافذة. يعيد (id, reason): reason فارغ عند بدء المحاولة.
     * الرفض قبل أي إنشاء: بلا موافقة/سقف/حزمة مكررة/لا نية إطلاق.
     */
    @Synchronized
    fun open(
        ctx: Context,
        projection: MediaProjection?,
        pkg: String,
        name: String,
        host: String,
        width: Int = 1280,
        height: Int = 720,
    ): Pair<String?, String> {
        if (projection == null) return null to "no-mediaprojection-consent"
        if (windows.values.any { it.pkg == pkg }) return null to "already-open"
        if (windows.size >= MAX_WINDOWS) return null to "window-limit"
        val launch = ctx.packageManager.getLaunchIntentForPackage(pkg)
            ?: return null to "not-launchable"
        val used = windows.values.map { it.port }.toSet()
        var port = PORT_BASE
        while (port in used) port++
        // مفتاح مشتق لمنفذ هذه النافذة وحده — عزل عن باقي النوافذ
        // والمرآة، يطابق خانة مستقبل Rust على الكمبيوتر.
        val keys = AgentForegroundService.liveInstance?.hwStreamWindowKeys(port)
            ?: return null to "no-sec-handshake"
        val dm = ctx.getSystemService(Context.DISPLAY_SERVICE) as DisplayManager
        val enc = HwStreamEncoder(
            projection,
            host.ifBlank { AgentForegroundService.liveInstance?.pcHost() ?: "" },
            port, keys[1], keys[0],
            width, height, 60, 8_000_000, false, false,
        ) { surface: Surface ->
            // شاشة عامة: بلا PUBLIC لا يقبل النظام إطلاق تطبيق آخر عليها
            dm.createVirtualDisplay(
                "nexuslink-app-$pkg", width, height, 320, surface,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_PUBLIC or
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_PRESENTATION,
            )
        }
        if (!enc.start() || enc.displayId < 0) {
            enc.stop()
            return null to "virtual-display-failed"
        }
        val id = "aw-${++seq}"
        windows[id] = Window(id, pkg, name, port, enc)
        // محاولة إطلاق على الشاشة الافتراضية — النظام قد يرفض أو
        // يعيد التطبيق للرئيسية؛ لا نملك إثبات موضعه بلا صلاحية
        // مميزة، فالحالة «محاولة» حتى تصل إطارات ويؤكدها المستخدم.
        try {
            val opts = ActivityOptions.makeBasic()
                .setLaunchDisplayId(enc.displayId)
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ctx.startActivity(launch, opts.toBundle())
        } catch (_: Exception) {
            closeLocked(id)
            return null to "launch-refused"
        }
        return id to ""
    }

    /** إدخال موجه لشاشة النافذة — رفض صريح دون API 34 أو إتاحة. */
    @Synchronized
    fun input(id: String, xRatio: Double, yRatio: Double, width: Int, height: Int): String {
        val w = windows[id] ?: return "no-window"
        if (xRatio !in 0.0..1.0 || yRatio !in 0.0..1.0) return "outside-window"
        if (Build.VERSION.SDK_INT < 34) return "display-input-unsupported"
        val svc = NexusAccessibilityService.instance ?: return "accessibility-off"
        return if (svc.tapOnDisplay(
                w.displayId, (xRatio * width).toFloat(), (yRatio * height).toFloat(),
            )
        ) "" else "input-refused"
    }

    @Synchronized
    fun close(id: String): Boolean = closeLocked(id)

    private fun closeLocked(id: String): Boolean {
        val w = windows.remove(id) ?: return false
        // إغلاق ينظف: المشفر يحرر الشاشة الافتراضية وسطحها والمنفذ
        w.encoder.stop()
        return true
    }

    @Synchronized
    fun closeAll(): Int {
        val ids = windows.keys.toList()
        ids.forEach { closeLocked(it) }
        return ids.size
    }
}
