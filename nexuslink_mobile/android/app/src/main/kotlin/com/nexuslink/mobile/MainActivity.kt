package com.nexuslink.mobile

import android.Manifest
import android.app.NotificationManager
import android.content.ComponentName
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel
import java.io.File

/**
 * MainActivity — بوابتا Flutter ⇄ Native:
 *  1) MethodChannel "nexuslink/agent":
 *     الاتصال: startAgent / stopAgent / lastState / deviceInfo
 *     النقل:   publishDownload (نشر في Download/NexusLink + إشعار نظام)
 *     المشاركة: drainShare (قائمة المشاركة "إرسال عبر NexusLink")
 *     الصور:   queryNewPhotos (مسح DCIM/Pictures الجديدة)
 *     G3:      scanQr (ماسح QR محلي ZXing — بلا ML Kit/Firebase/GMS)
 *     فتح:     openPath / openUrl · إشعارات: cancelNotif · حالة الواجهة: setUiAlive
 *     FA-10:   pbkdf2Hash/Verify · secSnapshot · secWipe · secListFiles ·
 *              secLockNow/secUnlock · setLockConfig · setLocked · setAutoStart · setSecFeature · lostStop
 *  2) EventChannel "nexuslink/agent/events": حالة القناة + أحداث النقل/النصوص/الصور/المشاركة/الأمان.
 *
 * ملاحظة FA-10: يرث FlutterFragmentActivity (لا FlutterActivity) — يتطلبه
 * local_auth لبيومترك BiometricPrompt (بصمة/وجه).
 */
class MainActivity : FlutterFragmentActivity() {

    companion object {
        const val METHOD_CH = "nexuslink/agent"
        const val EVENT_CH = "nexuslink/agent/events"

        private val mainHandler = Handler(Looper.getMainLooper())

        /** دفع حدث حالة من الخدمة الخلفية إلى Dart (يُتجاهل إن كانت الواجهة مغلقة). */
        fun pushEvent(state: String, serverKey: String?, detail: String?) {
            val sink = eventSink ?: return
            mainHandler.post {
                try {
                    val payload = HashMap<String, Any?>().apply {
                        put("kind", "state")
                        put("state", state)
                        put("serverKey", serverKey ?: "")
                        put("detail", detail)
                    }
                    sink.success(payload)
                } catch (_: Exception) {
                }
            }
        }

        /** دفع حدث بيانات (نقل/نصوص/صور/مشاركة) إلى Dart. */
        fun pushDataEvent(kind: String, data: Map<String, Any?>) {
            val sink = eventSink ?: return
            mainHandler.post {
                try {
                    val payload = HashMap<String, Any?>().apply {
                        put("kind", kind)
                        put("detail", HashMap(data))
                    }
                    sink.success(payload)
                } catch (_: Exception) {
                }
            }
        }

        /** عناصر مشاركة معلّقة (من قائمة المشاركة) — يسحبها Dart عبر drainShare. */
        val pendingShares = ArrayDeque<HashMap<String, Any?>>()

        fun stashShare(item: HashMap<String, Any?>) {
            synchronized(pendingShares) {
                pendingShares.addLast(item)
                while (pendingShares.size > 10) pendingShares.removeFirst()
            }
        }

        @Volatile
        var eventSink: EventChannel.EventSink? = null
    }

    // ---------- G3: مسح QR الاقتران محليًا (ZXing — صفر سحابة) ----------
    // zxing-android-embedded + com.google.zxing:core: فك ترميز على الجهاز كليًا،
    // بلا Google Play Services ولا ML Kit ولا نماذج تُنزَّل. يُسجَّل المُطلِق
    // كحقل (قبل STARTED — شرط Activity Result API).
    private var pendingQrResult: MethodChannel.Result? = null
    private val qrLauncher = registerForActivityResult(ScanContract()) { res ->
        val r = pendingQrResult
        pendingQrResult = null
        // contents == null ⇒ إلغاء المستخدم أو رفض إذن الكاميرا
        r?.success(res.contents)
    }

    // بث عتادي §47 — إيقاف افتراضي، يبدأ بأمر صريح فقط بعد موافقة النظام
    private var hwEncoder: HwStreamEncoder? = null
    private var pendingHwArgs: Map<String, Any?>? = null
    private var pendingHwResult: MethodChannel.Result? = null
    private val hwProjectionLauncher = registerForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult()
    ) { res ->
        val r = pendingHwResult; val args = pendingHwArgs
        pendingHwResult = null; pendingHwArgs = null
        if (res.resultCode != RESULT_OK || res.data == null || args == null) {
            r?.success(false); return@registerForActivityResult
        }
        try {
            val mgr = getSystemService(MEDIA_PROJECTION_SERVICE)
                as android.media.projection.MediaProjectionManager
            val projection = mgr.getMediaProjection(res.resultCode, res.data!!)
            projection.registerCallback(
                object : android.media.projection.MediaProjection.Callback() {
                    override fun onStop() { hwEncoder?.stop(); hwEncoder = null }
                }, null)
            // المفتاح من SecChannel داخليًا فقط — لا يمر عبر Dart/واجهة.
            // بلا مصافحة أمان لا بث: رفض صريح بدل مفتاح مرتجل.
            val hwKeys = AgentForegroundService.liveInstance?.hwStreamKeys()
            if (hwKeys == null) {
                r?.success(false); return@registerForActivityResult
            }
            // خدمة أمامية قبل createVirtualDisplay (شرط أندرويد 14+)
            ScreenShareService.start(this)
            val enc = HwStreamEncoder(
                projection,
                args["host"] as? String ?: "",
                (args["port"] as? Number)?.toInt() ?: 3013,
                hwKeys[1],
                hwKeys[0],
                (args["width"] as? Number)?.toInt() ?: 1280,
                (args["height"] as? Number)?.toInt() ?: 720,
                (args["fps"] as? Number)?.toInt() ?: 60,
                (args["bitrate"] as? Number)?.toInt() ?: 8_000_000,
                args["hevc"] as? Boolean ?: false,
                args["audio"] as? Boolean ?: false,
            )
            val ok = enc.start()
            hwEncoder = if (ok) enc else null
            if (!ok) ScreenShareService.stop(this)
            r?.success(ok)
        } catch (e: Exception) {
            r?.error("hw_stream_failed", e.message, null)
        }
    }

    // نوافذ التطبيقات §48 — موافقة MediaProjection خاصة بها، إيقاف
    // افتراضي من Dart؛ بلا موافقة لا نافذة ولا شاشة افتراضية.
    private var appWindowProjection:
        android.media.projection.MediaProjection? = null
    private var pendingAppWindow: Map<String, Any?>? = null
    private var pendingAppWindowResult: MethodChannel.Result? = null
    private val appWindowLauncher = registerForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult()
    ) { res ->
        val r = pendingAppWindowResult; val args = pendingAppWindow
        pendingAppWindowResult = null; pendingAppWindow = null
        if (res.resultCode != RESULT_OK || res.data == null || args == null) {
            r?.success(mapOf("ok" to false, "reason" to "no-mediaprojection-consent"))
            return@registerForActivityResult
        }
        try {
            val mgr = getSystemService(MEDIA_PROJECTION_SERVICE)
                as android.media.projection.MediaProjectionManager
            val projection = mgr.getMediaProjection(res.resultCode, res.data!!)
            projection.registerCallback(
                object : android.media.projection.MediaProjection.Callback() {
                    override fun onStop() {
                        AppWindowManager.closeAll()
                        appWindowProjection = null
                    }
                }, null)
            appWindowProjection = projection
            ScreenShareService.start(this)
            r?.success(openAppWindowNow(args))
        } catch (e: Exception) {
            r?.success(mapOf("ok" to false, "reason" to "projection-failed"))
        }
    }

    private fun openAppWindowNow(args: Map<String, Any?>): Map<String, Any?> {
        val (id, reason) = AppWindowManager.open(
            this, appWindowProjection,
            args["pkg"] as? String ?: "",
            args["name"] as? String ?: "",
            args["host"] as? String ?: "",
            (args["width"] as? Number)?.toInt() ?: 1280,
            (args["height"] as? Number)?.toInt() ?: 720,
        )
        return mapOf("ok" to (id != null), "id" to id, "reason" to reason)
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        // جدولة مراقب الصور الدوري (WorkManager — البند 6)
        PhotoSyncWorker.schedule(this)
        // FA-10: الحزام الدوري للخدمة (يُجدول أيضًا في onCreate الخدمة — KEEP idempotent)
        KeepAliveWorker.schedule(this)

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, METHOD_CH).setMethodCallHandler { call, result ->
            when (call.method) {
                "startAgent" -> {
                    val intent = Intent(this, AgentForegroundService::class.java).apply {
                        putExtra("host", call.argument<String>("host") ?: "")
                        putExtra("port", call.argument<Int>("port") ?: 81)
                        putExtra("mode", call.argument<String>("mode") ?: "gateway")
                        putExtra("bridgePort", call.argument<Int>("bridgePort") ?: AgentBridge.GUARD_PORT)
                        putExtra("deviceId", call.argument<String>("deviceId") ?: "")
                        putExtra("deviceName", call.argument<String>("deviceName") ?: "Nexus Android")
                        putExtra("serverKey", call.argument<String>("serverKey") ?: "")
                        putExtra("pairToken", call.argument<String>("pairToken") ?: "")
                        putExtra("pcId", call.argument<String>("pcId") ?: "")
                    }
                    try {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            startForegroundService(intent)
                        } else {
                            startService(intent)
                        }
                        result.success(true)
                    } catch (e: Exception) {
                        result.error("start_failed", e.message, null)
                    }
                }

                "stopAgent" -> {
                    stopService(Intent(this, AgentForegroundService::class.java))
                    result.success(true)
                }

                "lastState" -> result.success(AgentForegroundService.currentState)

                "deviceInfo" -> result.success(readDeviceInfo())

                "scanQr" -> {
                    if (pendingQrResult != null) {
                        result.error("scan_busy", "QR scan already in progress", null)
                    } else {
                        pendingQrResult = result
                        val opts = ScanOptions()
                            .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                            .setPrompt(call.argument<String>("prompt") ?: "")
                            .setBeepEnabled(false)
                            .setOrientationLocked(false)
                        try {
                            qrLauncher.launch(opts)
                        } catch (e: Exception) {
                            pendingQrResult = null
                            result.error("scan_failed", e.message, null)
                        }
                    }
                }

                // ---------- نقل الملفات ----------

                "publishDownload" -> {
                    val tempPath = call.argument<String>("tempPath") ?: ""
                    val displayName = call.argument<String>("displayName") ?: "file"
                    val mime = call.argument<String>("mime") ?: "application/octet-stream"
                    val subPath = call.argument<String>("subPath")
                    Thread {
                        val path = publishDownload(tempPath, displayName, mime, subPath)
                        runOnUiThread {
                            if (path != null) {
                                result.success(mapOf("ok" to true, "path" to path))
                                notifyDownloadDone(displayName, path)
                            } else {
                                result.success(mapOf("ok" to false))
                            }
                        }
                    }.start()
                }

                // ---------- المشاركة (Share Sheet) ----------

                "drainShare" -> {
                    val items = ArrayList<HashMap<String, Any?>>()
                    synchronized(pendingShares) {
                        while (pendingShares.isNotEmpty()) items.add(pendingShares.removeFirst())
                    }
                    // ادمج كل العناصر في قباولة واحدة (نص + ملفات)
                    var text: String? = null
                    val files = ArrayList<HashMap<String, Any?>>()
                    for (it in items) {
                        (it["text"] as? String)?.let { t -> text = ((text ?: "") + t).takeIf { tt -> tt.isNotEmpty() } }
                        (it["files"] as? List<*>)?.forEach { f -> (f as? HashMap<String, Any?>)?.let { files.add(it) } }
                    }
                    result.success(mapOf("text" to text, "files" to files))
                }

                // ---------- الصور التلقائية ----------

                "queryNewPhotos" -> {
                    val since = (call.argument<Number>("since") ?: 0).toLong()
                    val limit = (call.argument<Number>("limit") ?: 200).toInt()
                    Thread {
                        val photos = queryNewPhotos(since, limit)
                        runOnUiThread { result.success(mapOf("photos" to photos)) }
                    }.start()
                }

                // ---------- فتح وأدوات ----------

                "openPath" -> {
                    try {
                        val path = call.argument<String>("path") ?: ""
                        val file = File(path)
                        val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
                        val view = Intent(Intent.ACTION_VIEW).apply {
                            setDataAndType(uri, guessMime(file.name))
                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        startActivity(view)
                        result.success(true)
                    } catch (e: Exception) {
                        result.error("open_failed", e.message, null)
                    }
                }

                "openUrl" -> {
                    try {
                        val url = call.argument<String>("url") ?: ""
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                        result.success(true)
                    } catch (e: Exception) {
                        result.error("open_failed", e.message, null)
                    }
                }

                "cancelNotif" -> {
                    val id = (call.argument<Number>("id") ?: 0).toInt()
                    (getSystemService(NOTIFICATION_SERVICE) as NotificationManager).cancel(id)
                    result.success(true)
                }

                // حافظة الهاتف إن لم تكن موسومة حساسة — الوصف يُفحص قبل
                // المحتوى في الطبقة الأصلية، فلا يصل الحساس إلى Dart أصلاً.
                "readClipboardTextIfNotSensitive" ->
                    result.success(ClipboardSensitivity.readTextIfNotSensitive(this))

                "setUiAlive" -> {
                    AgentForegroundService.uiAlive = call.argument<Boolean>("alive") ?: false
                    result.success(true)
                }

                // ---------- FA-10: الأمان (قفل/بصمة/تشفير/فقدان/مسح) ----------

                "pbkdf2Hash" -> {
                    // مطابق pbkdf2Hash في الويب: PBKDF2-SHA256 150k / 256 بت / ملح 16B
                    try {
                        val secret = call.argument<String>("secret") ?: ""
                        val saltB64 = call.argument<String>("saltB64")
                        val r = SecCrypto.pbkdf2Hash(secret, saltB64)
                        result.success(mapOf("salt" to r.salt, "hash" to r.hash, "iters" to r.iters))
                    } catch (e: Exception) {
                        result.error("pbkdf2_failed", e.message, null)
                    }
                }

                "pbkdf2Verify" -> {
                    try {
                        val secret = call.argument<String>("secret") ?: ""
                        val salt = call.argument<String>("salt") ?: ""
                        val hash = call.argument<String>("hash") ?: ""
                        result.success(SecCrypto.pbkdf2Verify(secret, salt, hash))
                    } catch (e: Exception) {
                        result.error("pbkdf2_failed", e.message, null)
                    }
                }

                "secSnapshot" -> {
                    val snap = AgentForegroundService.liveInstance?.let { svc -> svc.secSnapshot() }
                    result.success(snap ?: emptyMap<String, Any?>())
                }

                "secListFiles" -> {
                    Thread {
                        val files = SecureWipe.listReceived(this).map {
                            mapOf("name" to it.name, "size" to it.size)
                        }
                        runOnUiThread { result.success(mapOf("files" to files)) }
                    }.start()
                }

                "secWipe" -> {
                    val passes = call.argument<Int>("passes") ?: 3
                    val svc = AgentForegroundService.liveInstance
                    if (svc != null) {
                        svc.secWipe(passes)
                        result.success(true)
                    } else {
                        // لا خدمة حية — نفّذ محليًا (المسح لا يحتاج الشبكة)
                        SecureWipe.wipe(this, "local", passes) { done, total, file ->
                            MainActivity.pushDataEvent("wipe", mapOf("event" to "progress", "done" to done, "total" to total, "file" to file, "passes" to passes))
                        }
                        MainActivity.pushDataEvent("wipe", mapOf("event" to "done", "ok" to true, "passes" to passes))
                        result.success(true)
                    }
                }

                "secLockNow" -> {
                    // قفل فوري للتطبيق من زر الواجهة (أو محاكاة أمر الكمبيوتر)
                    val svc = AgentForegroundService.liveInstance
                    if (svc != null) svc.secLockOnly("قفل يدوي من الواجهة")
                    else {
                        getSharedPreferences(LostMode.PREFS, Context.MODE_PRIVATE)
                            .edit().putBoolean("locked", true).apply()
                        MainActivity.pushDataEvent("sec", mapOf("event" to "locked", "reason" to "قفل يدوي"))
                    }
                    result.success(true)
                }

                "secUnlock" -> {
                    AgentForegroundService.liveInstance?.secUnlockApp()
                    result.success(true)
                }

                "setLockConfig" -> {
                    // تكتبه الواجهة بعد حفظ PIN/البصمة — تقرأها الخدمة في sec:lock-state
                    try {
                        getSharedPreferences(SecPrefs.PREFS, Context.MODE_PRIVATE).edit()
                            .putBoolean(SecPrefs.KEY_HAS_PIN, call.argument<Boolean>("hasPin") ?: false)
                            .putBoolean(SecPrefs.KEY_HAS_BIO, call.argument<Boolean>("hasBiometric") ?: false)
                            .putInt(SecPrefs.KEY_AUTO_LOCK, call.argument<Int>("autoLockSec") ?: 60)
                            .apply()
                    } catch (_: Exception) {
                    }
                    result.success(true)
                }

                "setLocked" -> {
                    // حالة قفل الواجهة من Dart (بوابة LockScreen)
                    try {
                        getSharedPreferences(LostMode.PREFS, Context.MODE_PRIVATE)
                            .edit().putBoolean("locked", call.argument<Boolean>("locked") ?: false).apply()
                    } catch (_: Exception) {
                    }
                    result.success(true)
                }

                "setAutoStart" -> {
                    try {
                        getSharedPreferences(AgentServicePrefs.PREFS, Context.MODE_PRIVATE)
                            .edit().putBoolean(AgentServicePrefs.KEY_AUTOSTART, call.argument<Boolean>("on") ?: true).apply()
                    } catch (_: Exception) {
                    }
                    result.success(true)
                }

                "setSecFeature" -> {
                    val feature = call.argument<String>("feature") ?: ""
                    val enabled = call.argument<Boolean>("enabled") ?: true
                    val svc = AgentForegroundService.liveInstance
                    if (svc != null && feature.isNotEmpty()) svc.secSetFeature(feature, enabled)
                    else if (feature.isNotEmpty()) {
                        // لا خدمة — اكتب التفضيل محليًا لتقرأه الخدمة لاحقًا
                        getSharedPreferences(SecPrefs.PREFS, Context.MODE_PRIVATE)
                            .edit().putBoolean("feat_$feature", enabled).apply()
                    }
                    result.success(true)
                }

                "lostStop" -> {
                    LostMode.stop(this)
                    AgentForegroundService.liveInstance?.let { svc -> svc.secEmitLockState() }
                    result.success(true)
                }

                // ---------- FA-8: الوسائط والكاميرا والصوت ----------

                "mediaNotify" -> {
                    val show = call.argument<Boolean>("show") ?: false
                    val title = call.argument<String>("title") ?: "بث نشط"
                    val body = call.argument<String>("body") ?: ""
                    val svc = AgentForegroundService.liveInstance
                    if (show) svc?.notifyMedia(title, body, ongoing = true)
                    else svc?.cancelMediaNotification()
                    result.success(true)
                }

                "babyWake" -> {
                    AgentForegroundService.liveInstance?.setBabyWake(call.argument<Boolean>("on") ?: false)
                    result.success(true)
                }

                "setMediaState" -> {
                    val m = call.argument<Map<String, Any?>>("state") ?: emptyMap()
                    AgentForegroundService.mediaSnapshot = m
                    // دفع فوري (ليس انتظار الـ 30s) — الويب يرى تغيّر الجلسات مباشرة
                    AgentForegroundService.liveInstance?.emitDevStateNow()
                    result.success(true)
                }

                // ---------- FA-7: التحكم عن بعد (الإتاحة + الجلسة) ----------

                "accessibilityStatus" -> {
                    val enabled = try {
                        val setting = Settings.Secure.getString(
                            contentResolver,
                            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
                        ) ?: ""
                        val flat = "$packageName/com.nexuslink.mobile.NexusAccessibilityService"
                        val flatCompat = ComponentName(packageName, NexusAccessibilityService::class.java.name).flattenToString()
                        setting.split(':').any { it.equals(flat, true) || it.equals(flatCompat, true) } || NexusAccessibilityService.isReady
                    } catch (_: Exception) {
                        NexusAccessibilityService.isReady
                    }
                    result.success(mapOf("enabled" to enabled, "ready" to NexusAccessibilityService.isReady))
                }

                // ---------- §48.ز: الطوارئ الذكي (قفل التطبيق يعدّ المحاولات) ----------
                "emergencyStatus" -> result.success(KillMode.status(this))
                "recordUnlockFail" -> result.success(KillMode.recordUnlockFail(this))
                "resetUnlockFails" -> {
                    KillMode.resetUnlockFails(this)
                    result.success(true)
                }

                // ---------- §45: مرآة الإشعارات ----------
                "notifAccessStatus" -> {
                    val on = try {
                        androidx.core.app.NotificationManagerCompat.getEnabledListenerPackages(this).contains(packageName)
                    } catch (_: Exception) { false }
                    result.success(on)
                }
                "openNotifAccessSettings" -> {
                    try {
                        startActivity(Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS"))
                        result.success(true)
                    } catch (e: Exception) {
                        result.error("open_failed", e.message, null)
                    }
                }

                "clipBinaryConsent" -> result.success(ClipBinary.enabled(this))
                "setClipBinaryConsent" -> {
                    ClipBinary.setEnabled(this, call.argument<Boolean>("enabled") == true)
                    result.success(true)
                }
                // D3-1: رابط NexusWire فوق النواة المملوكة (تجريبي، مطفأ افتراضيًا)
                "coreWireStatus" -> result.success(mapOf(
                    "enabled" to getSharedPreferences(AgentServicePrefs.PREFS, MODE_PRIVATE)
                        .getBoolean(NexusWireLink.KEY_ENABLED, false),
                    "available" to NexusCoreNative.available,
                    "state" to NexusWireLink.lastState))
                "setCoreWireConsent" -> {
                    NexusWireLink.setEnabled(this, call.argument<Boolean>("enabled") == true)
                    result.success(NexusWireLink.enabled(this))
                }
                "bleBeaconConsent" -> result.success(BleBeacon.enabled(this))
                "setBleBeaconConsent" -> {
                    val on = call.argument<Boolean>("enabled") == true
                    if (on && !BleBeacon.hasScanPermission(this) &&
                        android.os.Build.VERSION.SDK_INT >= 31) {
                        requestPermissions(arrayOf(Manifest.permission.BLUETOOTH_SCAN), 5011)
                    }
                    BleBeacon.setEnabled(this, on)
                    result.success(BleBeacon.enabled(this))
                }
                "vdriveLiveConsent" -> result.success(VDriveLive.enabled(this))
                "setVdriveLiveConsent" -> {
                    VDriveLive.setConsent(this,
                        call.argument<Boolean>("enabled") == true,
                        call.argument<Boolean>("readOnly") != false,
                        call.argument<Boolean>("fullStorage") == true)
                    result.success(VDriveLive.enabled(this))
                }
                "p2pConsent" -> result.success(PhoneToPhone.enabled(this))
                "setP2pConsent" -> {
                    val on = call.argument<Boolean>("enabled") == true
                    if (on && !PhoneToPhone.hasPermission(this)) {
                        requestPermissions(arrayOf(PhoneToPhone.permissionName()), 5012)
                    }
                    PhoneToPhone.setEnabled(this, on)
                    result.success(PhoneToPhone.enabled(this))
                }
                "p2pStartHost" -> result.success(PhoneToPhone.startHost(this))
                "p2pDiscover" -> result.success(PhoneToPhone.discover(this))
                "p2pJoin" -> result.success(PhoneToPhone.join(
                    this,
                    call.argument<String>("address") ?: "",
                    call.argument<String>("code") ?: "",
                ))
                "p2pApprove" -> result.success(PhoneToPhone.approve(this))
                "p2pReject" -> result.success(PhoneToPhone.reject(this))
                "p2pStop" -> { PhoneToPhone.stop(this); result.success(PhoneToPhone.status()) }
                "p2pStatus" -> result.success(PhoneToPhone.status())
                "p2pSendClipboard" -> result.success(PhoneToPhone.sendClipboard(this))
                "p2pSendFile" -> result.success(
                    PhoneToPhone.sendFile(call.argument<String>("path") ?: ""))
                "p2pControl" -> result.success(
                    PhoneToPhone.sendControl(call.argument<String>("action") ?: ""))
                "notifReplyConsent" -> result.success(NotifReplyRegistry.enabled(this))
                "setNotifReplyConsent" -> {
                    NotifReplyRegistry.setEnabled(this, call.argument<Boolean>("enabled") == true)
                    result.success(true)
                }
                "openAccessibilitySettings" -> {
                    try {
                        startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                        result.success(true)
                    } catch (e: Exception) {
                        result.error("open_failed", e.message, null)
                    }
                }

                // ---------- الجولة 5 (عقد §24/§25): مشاركة الشاشة + مركز رفع القيود ----------

                // خدمة أمامية بنوع mediaProjection — تُستدعى بعد حوار الموافقة
                // (Helper.requestCapturePermission) حصرًا: شرط أندرويد 14+.
                "startScreenShareService" -> {
                    try {
                        ScreenShareService.start(this)
                        result.success(true)
                    } catch (e: Exception) {
                        result.error("fgs_failed", e.message, null)
                    }
                }

                "stopScreenShareService" -> {
                    try {
                        ScreenShareService.stop(this)
                        result.success(true)
                    } catch (e: Exception) {
                        result.error("fgs_failed", e.message, null)
                    }
                }

                "startHwStream" -> {
                    if (hwEncoder?.isRunning == true) {
                        result.success(true)
                    } else {
                        pendingHwArgs = call.arguments as? Map<String, Any?>
                        pendingHwResult = result
                        val mgr = getSystemService(MEDIA_PROJECTION_SERVICE)
                            as android.media.projection.MediaProjectionManager
                        hwProjectionLauncher.launch(mgr.createScreenCaptureIntent())
                    }
                }

                "stopHwStream" -> {
                    hwEncoder?.stop(); hwEncoder = null
                    ScreenShareService.stop(this)
                    result.success(true)
                }

                "hwStreamRunning" -> result.success(hwEncoder?.isRunning == true)

                "launchableApps" -> result.success(AppWindowManager.launchableApps(this))

                "openAppWindow" -> {
                    val args = call.arguments as? Map<String, Any?> ?: emptyMap()
                    if (appWindowProjection != null) {
                        result.success(openAppWindowNow(args))
                    } else {
                        pendingAppWindow = args
                        pendingAppWindowResult = result
                        val mgr = getSystemService(MEDIA_PROJECTION_SERVICE)
                            as android.media.projection.MediaProjectionManager
                        appWindowLauncher.launch(mgr.createScreenCaptureIntent())
                    }
                }

                "closeAppWindow" -> result.success(
                    AppWindowManager.close(call.argument<String>("id") ?: ""))

                "closeAllAppWindows" -> result.success(AppWindowManager.closeAll())

                "appWindows" -> result.success(AppWindowManager.list())

                "appWindowInput" -> result.success(AppWindowManager.input(
                    call.argument<String>("id") ?: "",
                    call.argument<Double>("x") ?: -1.0,
                    call.argument<Double>("y") ?: -1.0,
                    call.argument<Int>("width") ?: 1280,
                    call.argument<Int>("height") ?: 720,
                ))

                // صفحة التطبيق في الإعدادات (App Info) — بوابة «السماح بالإعدادات
                // المقيّدة» (⋮) لأندرويد 13+ عند التثبيت خارج متجر (عقد §25).
                // ---------- إعداد ما بعد الاقتران: حالة كل الأذونات + فتح صفحة كل إذن ----------
                "setupStatus" -> {
                    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                    val pm = getSystemService(Context.POWER_SERVICE) as android.os.PowerManager
                    val accSetting = try {
                        Settings.Secure.getString(contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: ""
                    } catch (_: Exception) { "" }
                    val accFlat = ComponentName(packageName, NexusAccessibilityService::class.java.name).flattenToString()
                    result.success(mapOf(
                        "notifications" to (Build.VERSION.SDK_INT < 33 ||
                            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED),
                        "notifAccess" to try {
                            androidx.core.app.NotificationManagerCompat.getEnabledListenerPackages(this).contains(packageName)
                        } catch (_: Exception) { false },
                        "accessibility" to (accSetting.split(':').any { it.equals(accFlat, true) } || NexusAccessibilityService.isReady),
                        "overlay" to Settings.canDrawOverlays(this),
                        "writeSettings" to Settings.System.canWrite(this),
                        "dnd" to nm.isNotificationPolicyAccessGranted,
                        "battery" to pm.isIgnoringBatteryOptimizations(packageName),
                        "camera" to (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED),
                        "mic" to (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED),
                        "allFiles" to (if (Build.VERSION.SDK_INT >= 30) Environment.isExternalStorageManager()
                            else ContextCompat.checkSelfPermission(this, Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED),
                        "photos" to (ContextCompat.checkSelfPermission(this,
                            if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_IMAGES else Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED),
                    ))
                }
                "openSetupPage" -> {
                    val which = call.argument<String>("which") ?: ""
                    val pkg = Uri.parse("package:$packageName")
                    val intent = when (which) {
                        "notifAccess" -> Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS")
                        "allFiles" -> if (Build.VERSION.SDK_INT >= 30)
                            Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, pkg)
                            else Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg)
                        "accessibility" -> Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
                        "overlay" -> Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pkg)
                        "writeSettings" -> Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, pkg)
                        "dnd" -> Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS)
                        "battery" -> Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkg)
                        else -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg)
                    }
                    try {
                        startActivity(intent)
                        result.success(true)
                    } catch (_: Exception) {
                        try {
                            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg))
                            result.success(true)
                        } catch (e: Exception) {
                            result.error("open_failed", e.message, null)
                        }
                    }
                }
                "requestRuntimePerms" -> {
                    val perms = mutableListOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)
                    if (Build.VERSION.SDK_INT >= 33) {
                        perms += Manifest.permission.POST_NOTIFICATIONS
                        perms += Manifest.permission.READ_MEDIA_IMAGES
                        perms += Manifest.permission.READ_MEDIA_VIDEO
                        perms += Manifest.permission.READ_MEDIA_AUDIO
                    } else {
                        perms += Manifest.permission.READ_EXTERNAL_STORAGE
                    }
                    requestPermissions(perms.toTypedArray(), 4711)
                    result.success(true)
                }

                "openAppDetails" -> {
                    try {
                        startActivity(
                            Intent(
                                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                Uri.fromParts("package", packageName, null),
                            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                        )
                        result.success(true)
                    } catch (e: Exception) {
                        result.error("open_failed", e.message, null)
                    }
                }

                // فحص القيد (أفضل جهد — صادق): AppOps «android:access_restricted_settings»
                // (السلسلة الحرفية من AOSP AppOpsManager.OPSTR_ACCESS_RESTRICTED_SETTINGS).
                // MODE_ERRORED = مقيّد · MODE_ALLOWED/DEFAULT = حرّ (نفس منطق AOSP
                // RestrictedPreferenceHelper: allowed = mode==MODE_ALLOWED || mode==MODE_DEFAULT).
                // على بعض النسخ السلسلة غير متاحة (@SystemApi) → checked=false بلا ادعاء.
                "restrictedSettingsStatus" -> {
                    var restricted = false
                    var checked = false
                    try {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            val ops = getSystemService(Context.APP_OPS_SERVICE) as android.app.AppOpsManager
                            val mode = ops.checkOpNoThrow(
                                "android:access_restricted_settings",
                                android.os.Process.myUid(),
                                packageName,
                            )
                            checked = mode != null
                            restricted = mode != null && mode != android.app.AppOpsManager.MODE_ALLOWED &&
                                mode != android.app.AppOpsManager.MODE_DEFAULT
                        }
                    } catch (_: Exception) {
                        checked = false
                    }
                    result.success(mapOf("restricted" to restricted, "checked" to checked))
                }

                "ctlSnapshot" -> result.success(AgentForegroundService.ctlSnapshot())

                "ctlDecision" -> {
                    val allow = call.argument<Boolean>("allow") ?: false
                    AgentForegroundService.liveInstance?.decideControl(allow)
                        ?: run { // لا خدمة حية — نظّف الحالة المعلقة
                            AgentForegroundService.ctlPendingFrom = null
                            AgentForegroundService.ctlPendingName = null
                        }
                    result.success(true)
                }

                "ctlStop" -> {
                    AgentForegroundService.liveInstance?.phoneStopControl()
                    result.success(true)
                }

                "setCtlConfirm" -> {
                    val enabled = call.argument<Boolean>("enabled") ?: true
                    AgentForegroundService.liveInstance?.setCtlConfirm(enabled)
                        ?: run {
                            // الخدمة غير حية — احفظ الإعداد ليقرأه onCreate
                            try {
                                getSharedPreferences("nexus_ctl", Context.MODE_PRIVATE)
                                    .edit().putBoolean("require_confirm", enabled).apply()
                            } catch (_: Exception) {
                            }
                        }
                    result.success(true)
                }

                // FA-files (عقد §14) — نقطة وسائط الهاتف: الخدمة تعلنها في hello/إعادة الاتصال
                "setMediaEndpoint" -> {
                    val port = call.argument<Int>("port") ?: 0
                    val token = call.argument<String>("token") ?: ""
                    try {
                        getSharedPreferences("nexus_ctl", Context.MODE_PRIVATE)
                            .edit().putInt("media_port", port).putString("media_token", token).apply()
                    } catch (_: Exception) {
                    }
                    AgentForegroundService.liveInstance?.setMediaEndpoint(port, token)
                    result.success(true)
                }

                else -> result.notImplemented()
            }
        }

        EventChannel(flutterEngine.dartExecutor.binaryMessenger, EVENT_CH).setStreamHandler(
            object : EventChannel.StreamHandler {
                override fun onListen(args: Any?, events: EventChannel.EventSink?) {
                    eventSink = events
                    // مزامنة فورية: الحالة الحالية + عروض النقل المخزنة أثناء غياب الواجهة
                    MainActivity.pushEvent(AgentForegroundService.currentState, AgentForegroundService.currentServerKey, null)
                    // FA-10: مزامنة وضع الفقدان وقفل التطبيق فور فتح الواجهة
                    pushDataEvent("lost", mapOf("active" to LostMode.isActive(this@MainActivity), "message" to LostMode.storedMessage(this@MainActivity)))
                    Thread {
                        for (offer in AgentForegroundService.drainOffers()) {
                            try {
                                val map = HashMap<String, Any?>()
                                for (k in offer.keys()) map[k as String] = if (offer.isNull(k)) null else offer.opt(k)
                                pushDataEvent("tx", map)
                            } catch (_: Exception) {
                            }
                        }
                    }.start()
                }

                override fun onCancel(args: Any?) {
                    eventSink = null
                }
            },
        )
    }

    // ------------------------------------------------------------------
    // دورة الحياة: المشاركة وعروض الإشعارات
    // ------------------------------------------------------------------

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        handleIncoming(intent)
    }

    override fun onResume() {
        super.onResume()
        // §48.ز: لا واجهة على جهاز مقتول — الشاشة الحمراء فقط
        if (KillMode.isKilled(this)) KillMode.show(this)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIncoming(intent)
    }

    private fun handleIncoming(intent: Intent?) {
        if (intent == null) return
        when {
            // من إشعار "قبول" → أخبر الواجهة لتبدأ التنزيل
            intent.hasExtra("nexus.offerId") -> {
                val offerId = intent.getStringExtra("nexus.offerId")
                if (offerId != null) {
                    pushDataEvent("txaction", mapOf("id" to offerId, "action" to "accept"))
                }
            }
            // قائمة المشاركة: نص أو ملف(ات) من أي تطبيق (البند 4)
            intent.action == Intent.ACTION_SEND || intent.action == Intent.ACTION_SEND_MULTIPLE -> {
                Thread { stashFromShareIntent(intent); pushDataEvent("share", emptyMap()) }.start()
            }
            // زر "إيقاف البث" من إشعار الوسائط (FA-8)
            // §48: طلب نافذة تطبيق من الكمبيوتر — Dart يفرض الإيقاف
            // الافتراضي ثم يطلب الموافقة عبر القناة.
            intent.hasExtra("nexus.appWindowPkg") -> {
                pushDataEvent("appwindow", mapOf(
                    "pkg" to (intent.getStringExtra("nexus.appWindowPkg") ?: ""),
                    "name" to (intent.getStringExtra("nexus.appWindowName") ?: ""),
                ))
            }
            intent.hasExtra("nexus.mediaStop") -> {
                pushDataEvent("mediastop", emptyMap())
            }
            // FA-9: ودجت الإرسال السريع — إرسال حافظة الهاتف إلى الكمبيوتر
            intent.getStringExtra(NexusWidgets.OPEN_QUICKSEND) == NexusWidgets.OPEN_QUICKSEND_VAL -> {
                pushDataEvent("quicksend", mapOf("from" to "widget"))
            }
        }
    }

    private fun stashFromShareIntent(intent: Intent) {
        val item = HashMap<String, Any?>()
        val files = ArrayList<HashMap<String, Any?>>()
        when (intent.action) {
            Intent.ACTION_SEND -> {
                (intent.getStringExtra(Intent.EXTRA_TEXT))?.let { item["text"] = it }
                @Suppress("DEPRECATION")
                val uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    intent.getParcelableExtra(Intent.EXTRA_STREAM)
                }
                if (uri != null) copyUriToCache(uri)?.let { files.add(it) }
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                @Suppress("DEPRECATION", "UNCHECKED_CAST")
                val uris = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)
                }
                uris?.forEach { u -> copyUriToCache(u)?.let { files.add(it) } }
            }
        }
        if (item["text"] != null || files.isNotEmpty()) {
            item["files"] = files
            stashShare(item)
        }
    }

    private fun copyUriToCache(uri: Uri): HashMap<String, Any?>? {
        return try {
            val nameCol = arrayOf(MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.MIME_TYPE)
            var name = "file_${System.currentTimeMillis()}"
            var size = 0L
            var mime = "application/octet-stream"
            contentResolver.query(uri, nameCol, null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    c.getString(0)?.let { name = it }
                    size = c.getLong(1)
                    c.getString(2)?.let { mime = it }
                }
            }
            val dir = File(cacheDir, "nexus-share").apply { mkdirs() }
            val dst = File(dir, "${System.currentTimeMillis()}_$name")
            contentResolver.openInputStream(uri)?.use { input ->
                dst.outputStream().use { output -> input.copyTo(output) }
            } ?: return null
            if (size <= 0L) size = dst.length()
            hashMapOf(
                "path" to dst.absolutePath,
                "name" to name,
                "size" to size,
                "mime" to mime,
            )
        } catch (_: Exception) {
            null
        }
    }

    // ------------------------------------------------------------------
    // نشر ملف منزّل في Download/NexusLink + إشعار اكتمال (البند 2)
    // ------------------------------------------------------------------

    private fun publishDownload(tempPath: String, displayName: String, mime: String, subPath: String?): String? {
        val temp = File(tempPath)
        if (!temp.exists() || temp.length() == 0L) return null
        // FA-files (عقد §14): مجلد فرعي آمن تحت NexusLink (مزامنة المجلدات: Sync/<الزوج>)
        val sub = subPath?.trim()
            ?.replace("\\", "/")
            ?.split('/')
            ?.filter { it.isNotEmpty() && it != "." && it != ".." && !it.startsWith(".") }
            ?.take(4)
            ?.joinToString("/")
            ?.ifEmpty { null }
        val relPath = if (sub != null) Environment.DIRECTORY_DOWNLOADS + "/NexusLink/$sub" else Environment.DIRECTORY_DOWNLOADS + "/NexusLink"
        val finalName = if (sub != null) "$sub/$displayName" else displayName
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val resolver = contentResolver
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, displayName)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.RELATIVE_PATH, relPath)
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return null
                resolver.openOutputStream(uri)?.use { out ->
                    temp.inputStream().use { it.copyTo(out) }
                } ?: return null
                values.clear()
                values.put(MediaStore.Downloads.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
                "${Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)}/NexusLink/$finalName"
            } else {
                val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), if (sub != null) "NexusLink/$sub" else "NexusLink")
                dir.mkdirs()
                var dst = File(dir, displayName)
                var i = 1
                while (dst.exists()) {
                    val dot = displayName.lastIndexOf('.')
                    val stem = if (dot > 0) displayName.substring(0, dot) else displayName
                    val ext = if (dot > 0) displayName.substring(dot) else ""
                    dst = File(dir, "$stem ($i)$ext")
                    i++
                }
                temp.copyTo(dst)
                dst.absolutePath
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun notifyDownloadDone(name: String, path: String) {
        try {
            val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                android.app.Notification.Builder(this, AgentForegroundService.TX_CHANNEL_ID)
            } else {
                @Suppress("DEPRECATION")
                android.app.Notification.Builder(this)
            }
            builder.setContentTitle("اكتمل استلام الملف")
                .setContentText("$name — حُفظ في Download/NexusLink")
                .setSmallIcon(android.R.drawable.stat_sys_download_done)
                .setAutoCancel(true)
            val id = ("done" + path).hashCode() and 0x7fffffff
            nm.notify(id, builder.build())
        } catch (_: Exception) {
        }
    }

    // ------------------------------------------------------------------
    // مسح الصور الجديدة في DCIM/Pictures (البند 6)
    // ------------------------------------------------------------------

    private fun hasPhotosPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(this, Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED
        } else {
            ContextCompat.checkSelfPermission(this, Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
        }
    }

    private fun queryNewPhotos(since: Long, limit: Int): List<HashMap<String, Any?>> {
        if (!hasPhotosPermission()) return emptyList()
        val out = ArrayList<HashMap<String, Any?>>()
        try {
            val collection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
            } else {
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI
            }
            val proj = arrayOf(
                MediaStore.Images.Media._ID,
                MediaStore.Images.Media.DISPLAY_NAME,
                MediaStore.Images.Media.SIZE,
                MediaStore.Images.Media.DATE_ADDED,
                MediaStore.Images.Media.MIME_TYPE,
                MediaStore.Images.Media.DATA,
            )
            contentResolver.query(collection, proj, null, null, "${MediaStore.Images.Media.DATE_ADDED} ASC")?.use { c ->
                while (c.moveToNext() && out.size < limit) {
                    val dateAdded = c.getLong(3)
                    val dataPath = c.getString(5) ?: ""
                    // DCIM أو Pictures فقط (المراقبة المطلوبة) — ودعم <Q عبر المسار
                    val inScope = dataPath.contains("/DCIM/") || dataPath.contains("/Pictures/") ||
                        dataPath.contains("\\DCIM\\") || dataPath.contains("\\Pictures\\")
                    if (!inScope) continue
                    if (dateAdded <= since) continue
                    try {
                        val uri = Uri.withAppendedPath(collection, c.getString(0))
                        val dir = File(cacheDir, "nexus-photos").apply { mkdirs() }
                        val dst = File(dir, "${dateAdded}_${c.getString(1) ?: "photo.jpg"}")
                        if (!dst.exists() || dst.length() == 0L) {
                            contentResolver.openInputStream(uri)?.use { input ->
                                dst.outputStream().use { input.copyTo(it) }
                            } ?: continue
                        }
                        out.add(
                            hashMapOf(
                                "path" to dst.absolutePath,
                                "name" to (c.getString(1) ?: "photo.jpg"),
                                "size" to (if (c.getLong(2) > 0) c.getLong(2) else dst.length()),
                                "dateAdded" to dateAdded,
                                "mime" to (c.getString(4) ?: "image/jpeg"),
                            ),
                        )
                    } catch (_: Exception) {
                    }
                }
            }
        } catch (_: Exception) {
        }
        return out
    }

    // ------------------------------------------------------------------
    // أدوات
    // ------------------------------------------------------------------

    private fun readDeviceInfo(): Map<String, Any?> {
        val battery = try {
            val bm = getSystemService(BATTERY_SERVICE) as BatteryManager
            bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        } catch (_: Exception) {
            100
        }
        val deviceName = try {
            Settings.Global.getString(contentResolver, "device_name")
        } catch (_: Exception) {
            null
        } ?: Build.DEVICE
        return mapOf(
            "androidId" to (
                Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID) ?: ""
                ),
            "model" to Build.MODEL,
            "manufacturer" to Build.MANUFACTURER,
            "deviceName" to deviceName,
            "os" to "Android ${Build.VERSION.RELEASE} (SDK ${Build.VERSION.SDK_INT})",
            "battery" to battery,
        )
    }

    private fun guessMime(name: String): String {
        val ext = name.substringAfterLast('.', "").lowercase()
        return mapOf(
            "jpg" to "image/jpeg", "jpeg" to "image/jpeg", "png" to "image/png", "gif" to "image/gif", "webp" to "image/webp",
            "mp4" to "video/mp4", "mkv" to "video/x-matroska", "webm" to "video/webm", "mov" to "video/quicktime",
            "mp3" to "audio/mpeg", "wav" to "audio/wav", "m4a" to "audio/mp4", "flac" to "audio/flac", "ogg" to "audio/ogg",
            "pdf" to "application/pdf", "apk" to "application/vnd.android.package-archive", "zip" to "application/zip",
            "txt" to "text/plain", "md" to "text/plain", "csv" to "text/plain", "json" to "text/plain",
        )[ext] ?: "application/octet-stream"
    }
}
