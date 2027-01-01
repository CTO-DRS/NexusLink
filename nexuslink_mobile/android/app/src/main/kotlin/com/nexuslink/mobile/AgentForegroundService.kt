package com.nexuslink.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.ServiceInfo
import android.hardware.display.DisplayManager
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import io.socket.client.Socket
import io.socket.emitter.Emitter
import org.json.JSONObject

/**
 * AgentForegroundService — قلب "وكيل الجهاز".
 *
 * خدمة أمامية (Foreground Service, type=dataSync) تملك اتصالين socket.io دائمين:
 *  · جسر الحماية 3006 (القناة الحاضنة): حضور guard:hello-phone {name, deviceId}،
 *    منارة prox:beacon كل 5s، تقرير dev:state كل 30s، أوامر dev:*،
 *    وعروض نقل الملفات tx:offer → إشعار نظام (قبول/رفض) + بث إلى الواجهة.
 *  · جسر الإنتاجية 3007: النصوص/الروابط السريعة clip:new و hand:new → بث إلى
 *    الواجهة + إشعار نظام عندما تكون الواجهة غير حية.
 *
 * إعادة اتصال تلقائية مدمجة + watchdog كل 15 ثانية — START_STICKY.
 */
class AgentForegroundService : Service() {

    companion object {
        const val CHANNEL_ID = "nexus_agent_channel"
        const val TX_CHANNEL_ID = "nexus_tx_channel"
        const val CTL_CHANNEL_ID = "nexus_ctl_channel"
        const val MEDIA_CHANNEL_ID = "nexus_media_channel"
        const val NOTIF_ID = 4201
        const val CTL_NOTIF_ID = 4310
        const val MEDIA_NOTIF_ID = 4401

        /** FA-clipboard-sync — النسخة الحية: معلنة أصلًا في قسم FA-7 أدناه (liveInstance). */

        /** FA-clipboard-sync (عقد §11.ج): آخر نص كُتب في حافظة الهاتف قادمًا من الكمبيوتر
         *  — كي لا تعيده مراقبة الإتاحة إلى الكمبيوتر (حرس حلقة). */
        @Volatile
        var clipLastFromPc: String? = null

        /** FA-clipboard-sync: آخر نص أرسلته مراقبة الإتاحة إلى الكمبيوتر — كي لا يعيد إرسال نفسه. */
        @Volatile
        var clipLastSentToPc: String? = null

        /** FA-clipboard-sync (§11.أ): مراقبة الإتاحة تدفع نص حافظة الهاتف إلى الحافظة الموحدة.
         *  تعمل فقط إذا كانت خدمة الوكيل حية ومتصلة بجسر الإنتاجية، مع حرس الحلقة أعلاه. */
        fun pushClipBinaryFromAccessibility(payload: ClipBinary.Payload) {
            val svc = liveInstance ?: return
            svc.pushClipBinary(payload)
        }

        fun pushClipTextFromAccessibility(text: String) {
            if (text.isEmpty() || text == clipLastFromPc || text == clipLastSentToPc) return
            val svc = liveInstance ?: return
            svc.pushClipText(text)
        }

        /** §45 — مرآة الإشعارات: يستدعيها NexusNotificationListener (لا شيء إن لم يكن الوكيل حيًا). */
        fun mirrorNotification(
            pkg: String, appName: String, title: String, body: String,
            replyToken: String? = null, imageB64: String? = null,
        ) {
            val svc = liveInstance ?: return
            svc.main.post { svc.emitNotif(pkg, appName, title, body, replyToken, imageB64) }
        }

        private const val BEACON_MS = 5_000L
        private const val STATE_MS = 30_000L
        private const val WATCHDOG_MS = 15_000L
        private const val RELOCATE_AFTER_MS = 20_000L
        private const val RELOCATE_EVERY_MS = 30_000L

        /** FA-10: إيقاع الخمول — شاشة مطفأة وواجهة ميتة → نبض خفيف (بطارية < 3%/يوم). */
        private const val BEACON_IDLE_MS = 60_000L
        private const val STATE_IDLE_MS = 120_000L

        /** حالة القناة الحالية: stopped|connecting|online|offline|reconnecting */
        @Volatile
        var currentState: String = "stopped"
            private set

        @Volatile
        var currentServerKey: String? = null
            private set

        /** هل واجهة Flutter حية؟ (تُضبط من Dart عبر setUiAlive) */
        @Volatile
        var uiAlive: Boolean = false

        /** مخزن عروض النقل الأخيرة — تُصبّ في الواجهة عند إعادة فتحها. */
        val offerBacklog = ArrayDeque<JSONObject>()
        private const val BACKLOG_MAX = 20

        fun stashOffer(o: JSONObject) {
            synchronized(offerBacklog) {
                offerBacklog.addLast(JSONObject(o.toString()))
                while (offerBacklog.size > BACKLOG_MAX) offerBacklog.removeFirst()
            }
        }

        fun drainOffers(): List<JSONObject> {
            synchronized(offerBacklog) {
                val out = ArrayList<JSONObject>(offerBacklog)
                offerBacklog.clear()
                return out
            }
        }

        // ----------------------------------------------------------
        // FA-7 — جلسة التحكم باللمس (بوابة الحقن)
        // ----------------------------------------------------------

        /** النسخة الحية للخدمة — للوصول من MainActivity (قرار الحوار/الإيقاف). */
        @Volatile
        var liveInstance: AgentForegroundService? = null

        /** جلسة تحكم نشطة؟ لا جلسة = لا حقن لمس/نص إطلاقًا (بوابة الأمان). */
        @Volatile
        var ctlActive: Boolean = false

        @Volatile
        var ctlController: String? = null

        @Volatile
        var ctlName: String? = null

        /** طلب تأكيد معلّق (بعد dev:ctl-start وقبل قرار المستخدم). */
        @Volatile
        var ctlPendingFrom: String? = null

        @Volatile
        var ctlPendingName: String? = null

        /** طلب تأكيد عند بدء كل جلسة (افتراضي مفعّل — يكتبه Dart عبر setCtlConfirm). */
        @Volatile
        var ctlRequireConfirm: Boolean = true

        /** لقطة حالة الجلسة للواجهة (MethodChannel). */
        fun ctlSnapshot(): Map<String, Any?> = mapOf(
            "active" to ctlActive,
            "controller" to (ctlController ?: ""),
            "name" to (ctlName ?: ""),
            "requireConfirm" to ctlRequireConfirm,
        )

        /** إقرار تنفيذ إيماءة — من NexusAccessibilityService إلى السيرفر. */
        fun forwardTouchAck(seq: Int, op: String, ok: Boolean, err: String?) {
            liveInstance?.emitTouchAck(seq, op, ok, err)
        }

        // ----------------------------------------------------------
        // FA-8 — حالة الوسائط + إشعار البث + WakeLock مراقبة الأطفال
        // ----------------------------------------------------------

        /** لقطة جلسات الوسائط الحية في Dart (cam/mic/baby/watch/sensors) — تُبث في dev:state. */
        @Volatile
        var mediaSnapshot: Map<String, Any?> = emptyMap()

        fun mediaJson(): JSONObject {
            val o = JSONObject()
            for ((k, v) in mediaSnapshot) {
                try {
                    when (v) {
                        null -> {}
                        is Int -> o.put(k, v)
                        is Long -> o.put(k, v)
                        is Boolean -> o.put(k, v)
                        is String -> o.put(k, v)
                        is Double -> o.put(k, v)
                        is Float -> o.put(k, v.toDouble())
                    }
                } catch (_: Exception) {
                }
            }
            return o
        }
    }

    // §46: قنوات منطقية فوق اتصال موحد واحد في gateway، جسور قديمة في direct
    private var socket: ChanSocket? = null
    private var prodSocket: ChanSocket? = null
    private var mediaSocket: ChanSocket? = null
    private var commsSocket: ChanSocket? = null // §45 جسر الاتصالات 3003 (مرآة الإشعارات)

    /** FA-10: عميل قناة الأمان المشفرة 3009 — يعمل بلا واجهة إطلاقًا. */
    private var sec: SecChannel? = null

    private var host = ""
    private var port = 81
    private var mode = "gateway"
    // G1 — رمز اقتران البوابة الإلزامي (من QR عبر Flutter، أو المحفوظ للإقلاع التلقائي)
    private var pairToken = ""
    // P1 — stable PC identity (§44): lets the agent find the PC again after its IP changes
    private var pcId = ""
    private var offlineSince = 0L
    private var lastLocateAt = 0L
    @Volatile private var locating = false
    private var bridgePort = 3006
    private var deviceId = ""
    private var deviceName = "Nexus Android"

    // FA-files (عقد §14) — نقطة وسائط الهاتف (تُعلن في hello وتُحدّث ديناميكيًا)
    private var mediaPort = 0
    private var mediaToken = ""

    private val main = Handler(Looper.getMainLooper())
    private var beaconRun: Runnable? = null
    private var stateRun: Runnable? = null
    private var watchdogRun: Runnable? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        createTxChannel()
        createCtlChannel()
        createMediaChannel()
        liveInstance = this
        loadCtlPrefs()
        registerDisplayListener()
        // FA-10: الحزام الدوري — يعيد الخدمة إن قتلها النظام رغم START_STICKY
        KeepAliveWorker.schedule(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // أفعال الإشعار (رفض عرض نقل / قرار تحكم) — تُعالج ثم نخرج مبكرًا
        // (بدونها نُعيد فتح سوكِتات جديدة فوق القائمة — تكرار اتصال)
        if (intent?.hasExtra("nexus.action") == true) {
            startForegroundCompat()
            handleServiceAction(intent)
            return START_STICKY
        }
        intent?.let { i ->
            host = i.getStringExtra("host") ?: host
            port = i.getIntExtra("port", port)
            mode = i.getStringExtra("mode") ?: mode
            bridgePort = i.getIntExtra("bridgePort", bridgePort)
            deviceId = i.getStringExtra("deviceId") ?: deviceId
            deviceName = i.getStringExtra("deviceName") ?: deviceName
            pairToken = i.getStringExtra("pairToken") ?: pairToken
            i.getStringExtra("pcId")?.takeIf { it.isNotEmpty() }?.let { pcId = it }
        }
        if (pcId.isEmpty()) {
            pcId = try {
                getSharedPreferences(AgentServicePrefs.PREFS, Context.MODE_PRIVATE)
                    .getString(AgentServicePrefs.KEY_PC_ID, "") ?: ""
            } catch (_: Exception) { "" }
        }
        currentServerKey = "$host:$port"

        startForegroundCompat()
        // §48.ز: الجهاز المقتول يعيد شاشته عند كل إقلاع للخدمة
        if (KillMode.isKilled(this)) KillMode.show(this)
        // FA-10: احفظ الاتصال الأخير للإقلاع التلقائي (BootReceiver يقرأه)
        try {
            getSharedPreferences(AgentServicePrefs.PREFS, Context.MODE_PRIVATE).edit()
                .putString(AgentServicePrefs.KEY_HOST, host)
                .putInt(AgentServicePrefs.KEY_PORT, port)
                .putString(AgentServicePrefs.KEY_MODE, mode)
                .putInt(AgentServicePrefs.KEY_BRIDGE, bridgePort)
                .putString(AgentServicePrefs.KEY_DEVICE_ID, deviceId)
                .putString(AgentServicePrefs.KEY_DEVICE_NAME, deviceName)
                .putString(AgentServicePrefs.KEY_SERVER_KEY, currentServerKey ?: "")
                .putString(AgentServicePrefs.KEY_PAIR_TOKEN, pairToken)
                .putString(AgentServicePrefs.KEY_PC_ID, pcId)
                .apply()
        } catch (_: Exception) {
        }
        val fresh = socket?.connected() != true
        if (fresh) {
            setState("connecting")
            connect()
            connectProd()
            connectMedia()
            connectSec()
            connectComms()
            connectCoreWire()
        }

        // إعادة البدء إن قتلها النظام
        return START_STICKY
    }

    // ------------------------------------------------------------------
    // FA-10 — قناة الأمان المشفرة 3009 (عقد §4.6 + §9)
    // ------------------------------------------------------------------

    private fun connectSec() {
        if (deviceId.isEmpty()) return // بلا معرّف موثوق لا قناة أمان
        if (sec == null) sec = SecChannel(this, deviceId, deviceName)
        sec?.connect(host, port, mode, AgentBridge.SEC_PORT, pairToken)
    }

    /** إشعار نص مشفر وصل والواجهة ميتة (قناة 3009). */
    fun notifySecClip(text: String) {
        try {
            notifyTx(
                id = 7800 + (text.hashCode() and 0x7fffffff) % 200,
                title = "نص مشفر من الكمبيوتر",
                body = text.take(160),
                offerId = null,
            )
        } catch (_: Exception) {
        }
    }

    /** الوكيل العام — من LostMode (خيط الموقع). */
    fun emitLostState(location: JSONObject?) {
        sec?.emitLostState(location)
    }

    // ---------- §48.ز: الطوارئ الذكي ----------

    private fun handleGuardArm(data: JSONObject) {
        if (KillMode.isKilled(this)) return
        if (!KillMode.storeRules(this, data)) return
        val st = KillMode.status(this)
        socket?.emit(
            AgentBridge.EV_DEV_ACKED,
            JSONObject().put("text", "الطوارئ الذكي: القواعد خُزّنت على الهاتف (حد ${st["unlockFailLimit"]} محاولات · الشريحة ${st["simChangeAction"]})"),
        )
        sec?.audit("lock", "guard:arm — قواعد التصعيد الذاتي مخزنة محليًا", "info")
        MainActivity.pushDataEvent("kill", st)
    }

    /** فحص الشريحة الدوري (مع تقرير الحالة) — يعمل بلا شبكة أيضًا. */
    fun checkSimNow() {
        when (KillMode.checkSim(this)) {
            "warn" -> {
                socket?.emit(AgentBridge.EV_DEV_ACKED, JSONObject().put("text", "تنبيه الطوارئ: تغيّرت شريحة الهاتف"))
                sec?.audit("lock", "تغيّرت شريحة الهاتف (قاعدة warn)", "warn")
            }
            else -> {}
        }
    }

    /** يُستدعى من KillMode.kill — إبلاغ صادق للكمبيوتر إن كانت القناة حية. */
    fun onSelfKilled(reason: String) {
        try {
            socket?.emit(AgentBridge.EV_DEV_ACKED, JSONObject().put("text", "الطوارئ الذكي: الهاتف عطّل نفسه ($reason)"))
            sec?.audit("lock", "قتل نهائي على الهاتف: $reason", "warn")
        } catch (_: Exception) {
        }
    }

    // ---------- FA-10: وكلاء الواجهة إلى قناة الأمان (MethodChannel) ----------

    /** مفاتيح بث §47 داخليًا من SecChannel — null بلا مصافحة. */
    fun hwStreamKeys(): Array<ByteArray>? = sec?.hwStreamKeys()
    fun hwStreamWindowKeys(port: Int): Array<ByteArray>? = sec?.hwStreamWindowKeys(port)
    fun pcHost(): String = host

    fun secSnapshot(): Map<String, Any?> = sec?.snapshot() ?: mapOf(
        "online" to false, "kexDone" to false, "sasEmoji" to "", "sasHex" to "",
        "fingerprint" to SecCrypto.fingerprintOf(SecCrypto.loadOrGenerateIdentity(this).pub),
        "peerId" to "", "peerName" to "", "epoch" to 0,
        "lost" to LostMode.isActive(this), "lostMessage" to LostMode.storedMessage(this),
        "suite" to SecCrypto.SUITE,
    )

    fun secWipe(passes: Int) {
        sec?.wipe(passes) ?: run {
            // لا قناة حية — نفّذ محليًا فقط (المسح لا يحتاج الشبكة)
            Thread {
                SecureWipe.wipe(this, deviceId.ifEmpty { "local" }, passes) { done, total, file ->
                    MainActivity.pushDataEvent("wipe", mapOf("event" to "progress", "done" to done, "total" to total, "file" to file, "passes" to passes))
                }
                MainActivity.pushDataEvent("wipe", mapOf("event" to "done", "ok" to true, "passes" to passes))
            }.start()
        }
    }

    fun secLockOnly(reason: String) {
        sec?.lockAppOnly(reason) ?: run {
            try {
                getSharedPreferences(LostMode.PREFS, Context.MODE_PRIVATE)
                    .edit().putBoolean("locked", true).apply()
            } catch (_: Exception) {
            }
            MainActivity.pushDataEvent("sec", mapOf("event" to "locked", "reason" to reason))
        }
    }

    fun secUnlockApp() {
        sec?.unlockApp()
        LostMode.stop(this)
    }

    fun secSetFeature(feature: String, enabled: Boolean) {
        sec?.setFeatureEnabled(feature, enabled)
        MainActivity.pushDataEvent("sec", mapOf("event" to "feature", "feature" to feature, "enabled" to enabled))
    }

    fun secEmitLockState() {
        sec?.emitLockState(null)
    }

    // ------------------------------------------------------------------
    // الاتصال الدائم — جسر الحماية 3006
    // ------------------------------------------------------------------

    private fun connect() {
        try {
            // §46: gateway → قناة guard منطقية فوق الاتصال الموحد 3012
            val s = chanSocket(host, port, mode, bridgePort, pairToken)
            socket = s

            s.on(Socket.EVENT_CONNECT, onConnect)
            s.on(Socket.EVENT_DISCONNECT) {
                setState("offline")
                // انقطاع القناة = نهاية الجلسة دائمًا (من يتحكم لم يعد متصلًا)
                main.post {
                    endControlSession("disconnected")
                    // لا رنين يتيم بعد فقدان القناة
                    FindMyPhone.shutdown(this@AgentForegroundService)
                }
            }
            s.on(Socket.EVENT_CONNECT_ERROR) { setState("reconnecting") }

            // أوامر الكمبيوتر → الهاتف: إقرار الاستلام (التنفيذ الكامل في مرحلة الحماية)
            for (cmd in AgentBridge.PC_COMMANDS) {
                s.on(cmd) { args -> main.post { if (!KillMode.isKilled(this@AgentForegroundService)) ackCommand(cmd, args) } }
            }

            // ==== §48.ز: الطوارئ الذكي — قواعد التصعيد الذاتي + القتل من الخادم ====
            s.on(AgentBridge.EV_GUARD_ARM) { args ->
                val data = args.firstOrNull() as? JSONObject ?: return@on
                main.post { handleGuardArm(data) }
            }
            s.on(AgentBridge.EV_DEV_KILL) { _ ->
                main.post {
                    val ctx = this@AgentForegroundService
                    if (!KillMode.isKilled(ctx)) KillMode.kill(ctx, "server") else KillMode.show(ctx)
                }
            }

            // ==== FA-7: جلسة التحكم + أوامر اللمس/النص/الأزرار + فتح التطبيقات ====
            s.on(AgentBridge.EV_CTL_START) { args ->
                val data = args.firstOrNull() as? JSONObject ?: return@on
                main.post { handleCtlStart(data) }
            }
            s.on(AgentBridge.EV_CTL_STOP) { _ ->
                main.post { endControlSession("stopped") }
            }
            s.on(AgentBridge.EV_TOUCH) { args ->
                val data = args.firstOrNull() as? JSONObject ?: return@on
                // اللمس على المعالج الرئيسي — dispatchGesture يتطلبه عمليًا للحساسية القصوى
                main.post { handleTouch(data) }
            }
            s.on(AgentBridge.EV_TEXT) { args ->
                val data = args.firstOrNull() as? JSONObject ?: return@on
                main.post { handleText(data) }
            }
            s.on(AgentBridge.EV_KEY) { args ->
                val data = args.firstOrNull() as? JSONObject ?: return@on
                main.post { handleKey(data) }
            }
            s.on(AgentBridge.EV_APP) { args ->
                val data = args.firstOrNull() as? JSONObject ?: return@on
                main.post { handleAppOpen(data) }
            }

            // عروض نقل الملفات (عقد §8): إشعار نظام + بث إلى الواجهة
            s.on(AgentBridge.EV_TX_OFFER) { args ->
                val data = args.firstOrNull() as? JSONObject ?: return@on
                main.post { handleTxOffer(data) }
            }
            // أوامر الكمبيوتر على مهام التنزيل — تُبث للواجهة فقط (المحرك يعيش فيها)
            for (ev in listOf(AgentBridge.EV_TX_PAUSE, AgentBridge.EV_TX_RESUME, AgentBridge.EV_TX_CANCEL)) {
                s.on(ev) { args ->
                    val data = args.firstOrNull() as? JSONObject ?: return@on
                    main.post {
                        MainActivity.pushDataEvent("txcmd", mapOf(
                            "event" to ev,
                            "id" to data.optString("id"),
                        ))
                    }
                }
            }

            // §49 قرص افتراضي حي: عملية ملف واحدة بـack، على خيط خلفي
            // كي لا تعلّق قراءة كبيرة خيط الخدمة الرئيسي. الموافقة والجذر
            // المصرح به يفرضهما VDriveLive، وغيابهما رد no-consent.
            s.on("vdrive:op") { args ->
                val data = args.firstOrNull() as? JSONObject
                val ack = args.lastOrNull() as? io.socket.client.Ack
                Thread {
                    val reply = if (data == null || KillMode.isKilled(this))
                        JSONObject().put("ok", false).put("error", "no-consent")
                    else VDriveLive.handle(this, data)
                    ack?.call(reply)
                }.start()
            }
            s.connect()
            startWatchdog()
        } catch (e: Exception) {
            setState("offline")
            android.util.Log.e(TAG, "connect failed", e)
        }
    }

    // ------------------------------------------------------------------
    // جسر الإنتاجية 3007 — النصوص/الروابط السريعة
    // ------------------------------------------------------------------

    private fun connectProd() {
        val prodPort = AgentBridge.PROD_PORT
        try {
            val s = chanSocket(host, port, mode, prodPort, pairToken)
            prodSocket = s

            s.on(Socket.EVENT_CONNECT) {
                android.util.Log.i(TAG, "prod bridge online")
            }
            s.on(AgentBridge.EV_CLIP_NEW) { args ->
                val data = args.firstOrNull() as? JSONObject ?: return@on
                // FA-clipboard-sync (§11.ج): تجاهل صدى الحافظة الخاص بالهاتف نفسه
                if (data.optString("deviceId") == deviceId) return@on
                main.post {
                    MainActivity.pushDataEvent("clip", mapOf(
                        "id" to data.optString("id"),
                        "deviceId" to data.optString("deviceId"),
                        "deviceName" to data.optString("deviceName"),
                        "kind" to data.optString("kind"),
                        "content" to data.optString("content"),
                        "fileName" to if (data.has("fileName")) data.optString("fileName") else null,
                        "size" to data.optLong("size"),
                        "mode" to data.optString("mode"),
                        "createdAt" to data.optLong("createdAt"),
                    ))
                    if (data.optString("kind") == "text") {
                        val content = data.optString("content")
                        if (content.isNotEmpty()) {
                            // FA-clipboard-sync (§11.ب): الهاتف يضعها في حافظته فورًا —
                            // الكتابة في الحافظة مسموحة دائمًا من الخدمة (قيود Android 10+ على القراءة فقط).
                            // يعمل حتى لو كانت واجهة Flutter ميتة — اختبار النجاح: لصق فوري.
                            try {
                                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
                                cm.setPrimaryClip(android.content.ClipData.newPlainText("NexusLink", content))
                                clipLastFromPc = content
                            } catch (_: Exception) {
                            }
                            if (!uiAlive) {
                                notifyTx(
                                    id = 7300 + (data.optString("id").hashCode() and 0x7fffffff) % 300,
                                    title = "نص من ${data.optString("deviceName", "الكمبيوتر")} — جاهز للّصق",
                                    body = content.take(160),
                                    offerId = null,
                                )
                            }
                        }
                    } else if (data.optString("kind") == "image" || data.optString("kind") == "file") {
                        // حافظة شاملة: تطبيق قابل للصق عبر Uri من FileProvider
                        // عند موافقة الهاتف؛ بلا موافقة لا يُكتب شيء.
                        var applied = false
                        if (ClipBinary.enabled(this@AgentForegroundService)) {
                            try {
                                val content = data.optString("content")
                                val comma = content.indexOf(',')
                                val mime = data.optString("mime").ifEmpty { "application/octet-stream" }
                                if (comma > 0) {
                                    val bytes = android.util.Base64.decode(content.substring(comma + 1), android.util.Base64.DEFAULT)
                                    if (bytes.isNotEmpty() && bytes.size <= ClipBinary.MAX_BYTES) {
                                        val ext = when (mime) { "image/png" -> "png"; "image/jpeg" -> "jpg"; else -> "bin" }
                                        val f = java.io.File(cacheDir, "clip-incoming.$ext")
                                        f.writeBytes(bytes)
                                        val uri = androidx.core.content.FileProvider.getUriForFile(
                                            this@AgentForegroundService, "$packageName.fileprovider", f)
                                        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
                                        cm.setPrimaryClip(android.content.ClipData.newUri(contentResolver, "NexusLink", uri))
                                        applied = true
                                    }
                                }
                            } catch (_: Exception) { applied = false }
                        }
                        if (!uiAlive) {
                            val label = if (data.optString("kind") == "image") "صورة" else "ملف"
                            notifyTx(
                                id = 7300 + (data.optString("id").hashCode() and 0x7fffffff) % 300,
                                title = "$label من ${data.optString("deviceName", "الكمبيوتر")}",
                                body = if (applied) "جاهز للّصق" else "وصل — فعّل صور وملفات الحافظة للّصق",
                                offerId = null,
                            )
                        }
                    } else if (!uiAlive) {
                        val label = if (data.optString("kind") == "image") "صورة" else "ملف"
                        notifyTx(
                            id = 7300 + (data.optString("id").hashCode() and 0x7fffffff) % 300,
                            title = "$label من ${data.optString("deviceName", "الكمبيوتر")}",
                            body = data.optString("fileName").ifEmpty { "وصل إلى الحافظة الموحدة" }.take(160),
                            offerId = null,
                        )
                    }
                }
            }
            s.on(AgentBridge.EV_HAND_NEW) { args ->
                val data = args.firstOrNull() as? JSONObject ?: return@on
                main.post {
                    MainActivity.pushDataEvent("hand", mapOf(
                        "id" to data.optString("id"),
                        "deviceId" to data.optString("deviceId"),
                        "deviceName" to data.optString("deviceName"),
                        "kind" to data.optString("kind"),
                        "title" to data.optString("title"),
                        "url" to data.optString("url"),
                        "status" to data.optString("status"),
                        "createdAt" to data.optLong("createdAt"),
                    ))
                    if (!uiAlive) {
                        notifyTx(
                            id = 7600 + (data.optString("id").hashCode() and 0x7fffffff) % 300,
                            title = "رابط من ${data.optString("deviceName", "الكمبيوتر")}",
                            body = data.optString("title").ifEmpty { data.optString("url") }.take(160),
                            offerId = null,
                        )
                    }
                }
            }
            s.connect()
        } catch (e: Exception) {
            android.util.Log.e(TAG, "prod connect failed", e)
        }
    }

    // ------------------------------------------------------------------
    // جسر الوسائط 3005 — مصراع التطبيق المغلق (عقد §4.3)
    // ------------------------------------------------------------------

    /**
     * سوكِت الوسائط للخدمة: بلا تسجيل role (الواجهة الحية تسجّل نفسها من Dart).
     * وظيفته الوحيدة: التقاط cam:shutter عندما تكون الواجهة ميتة → إشعار
     * "افتح التطبيق" (الكاميرا من الخلفية محظورة على Android 11+ بلا نوع camera).
     */
    // ------------------------------------------------------------------
    // §45 جسر الاتصالات 3003 — مرآة الإشعارات (هاتف → كمبيوتر)
    // ------------------------------------------------------------------

    // D3-1 المرحلة ٤أ: رابط NexusWire فوق nexus-core بجانب socket.io — إيقاف افتراضي مزدوج
    @Volatile private var coreWire: NexusWireLink? = null

    private fun connectCoreWire() {
        if (!NexusWireLink.enabled(this) || mode != "gateway") return
        coreWire?.close()
        val link = NexusWireLink(host, port, pairToken, onState = { st ->
            android.util.Log.i("NexusWireLink", "حالة الرابط: $st")
            if (st == "connected") coreWire?.join("guard")
        })
        coreWire = link
        link.connect()
    }

    private fun connectComms() {
        val commsPort = AgentBridge.COMMS_PORT
        try {
            commsSocket?.off(); commsSocket?.disconnect()
            val s = chanSocket(host, port, mode, commsPort, pairToken)
            commsSocket = s
            s.on(Socket.EVENT_CONNECT) {
                s.emit(
                    "phone:hello-agent",
                    JSONObject().put("name", deviceName).put("deviceId", deviceId)
                        .put("features", org.json.JSONArray().put("notif")),
                )
            }
            // رد من الكمبيوتر: ينفَّذ RemoteInput فعلياً، والنتيجة بلا محتوى.
            s.on("notif:reply") { args ->
                val data = args.firstOrNull() as? JSONObject
                val token = data?.optString("token").orEmpty()
                val text = data?.optString("text").orEmpty()
                val reason = NotifReplyRegistry.execute(this, token, text)
                s.emit(
                    "notif:reply-result",
                    JSONObject().put("token", token).put("ok", reason == null)
                        .put("reason", reason ?: ""),
                )
            }
            s.connect()
        } catch (e: Exception) {
            android.util.Log.w(TAG, "comms bridge: ${e.message}")
        }
    }

    internal fun emitNotif(
        pkg: String, appName: String, title: String, body: String,
        replyToken: String? = null, imageB64: String? = null,
    ) {
        val s = commsSocket ?: return
        if (!s.connected()) return // بلا طابور: إشعار فائت أثناء الانقطاع لا يُعاد لاحقًا
        val payload = JSONObject().put("app", pkg).put("appName", appName)
            .put("title", title).put("body", body)
        if (replyToken != null) payload.put("replyToken", replyToken)
        if (imageB64 != null) payload.put("imageB64", imageB64)
        s.emit("phone:notif", payload)
    }

    private fun connectMedia() {
        val mediaPort = 3005
        try {
            val s = chanSocket(host, port, mode, mediaPort, pairToken)
            mediaSocket = s
            s.on("cam:shutter") { args ->
                val data = args.firstOrNull() as? JSONObject
                if (uiAlive) return@on // الواجهة حية — Dart يتولى الالتقاط بنفسه
                main.post {
                    val timer = try { data?.optInt("timer", 0) ?: 0 } catch (_: Exception) { 0 }
                    notifyMedia(
                        title = "طلب التقاط صورة من الكمبيوتر",
                        body = if (timer > 0) "التقاط بعد $timer ثانية — افتح تطبيق NexusLink أولاً" else "افتح تطبيق NexusLink للالتقاط",
                        ongoing = false,
                        id = 4402,
                    )
                    try {
                        socket?.emit(
                            AgentBridge.EV_DEV_ACKED,
                            JSONObject().put("text", "طلب مصراع وصل والواجهة مغلقة — صُدر إشعار لفتح التطبيق"),
                        )
                    } catch (_: Exception) {
                    }
                }
            }
            s.connect()
        } catch (e: Exception) {
            android.util.Log.e(TAG, "media connect failed", e)
        }
    }

    // ------------------------------------------------------------------
    // FA-8 — واجهة Dart (الإشعار + WakeLock + لقطة الحالة)
    // ------------------------------------------------------------------

    /** إشعار بث الوسائط (كاميرا/ميكروفون نشط) — يديره Dart عند بدء/إيقاف الجلسات. */
    fun notifyMedia(title: String, body: String, ongoing: Boolean, id: Int = MEDIA_NOTIF_ID) {
        try {
            val contentIntent = PendingIntent.getActivity(
                this, id,
                Intent(this, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_SINGLE_TOP
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(this, MEDIA_CHANNEL_ID)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(this)
            }
            builder.setContentTitle(title)
                .setContentText(body)
                .setSmallIcon(android.R.drawable.ic_menu_camera)
                .setContentIntent(contentIntent)
                .setOngoing(ongoing)
                .setOnlyAlertOnce(ongoing)
            if (ongoing) builder.addAction(
                0, "إيقاف البث",
                PendingIntent.getActivity(
                    this, id + 1,
                    Intent(this, MainActivity::class.java).apply {
                        flags = Intent.FLAG_ACTIVITY_SINGLE_TOP
                        putExtra("nexus.mediaStop", true)
                    },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                ),
            )
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
                .notify(id, builder.build())
        } catch (_: Exception) {
        }
    }

    fun cancelMediaNotification(id: Int = MEDIA_NOTIF_ID) {
        try {
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(id)
        } catch (_: Exception) {
        }
    }

    /** WakeLock جزئي طوال مراقبة الأطفال — يمنع Doze من تعطيل بث الصوت والشاشة مطفأة. */
    private var babyWake: PowerManager.WakeLock? = null

    fun setBabyWake(on: Boolean) {
        try {
            if (on) {
                if (babyWake?.isHeld == true) return
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                babyWake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "NexusLink:baby-monitor")
                    .apply { acquire(12 * 60 * 60 * 1000L) } // حتى 12 ساعة
            } else {
                babyWake?.let { if (it.isHeld) try { it.release() } catch (_: Exception) {} }
                babyWake = null
            }
        } catch (_: Exception) {
        }
    }

    private fun handleTxOffer(data: JSONObject) {
        stashOffer(data)
        MainActivity.pushDataEvent("tx", mapOf(
            "id" to data.optString("id"),
            "fileName" to data.optString("fileName"),
            "size" to data.optLong("size"),
            "mime" to if (data.has("mime")) data.optString("mime") else null,
            "from" to data.optString("from"),
            "srcDeviceId" to data.optString("srcDeviceId"),
            "srcVPath" to data.optString("srcVPath"),
            "at" to data.optLong("at"),
        ))
        val id = data.optString("id").hashCode() and 0x7fffffff
        val sizeMb = data.optLong("size") / (1024.0 * 1024.0)
        val sizeLabel = if (sizeMb >= 1024) {
            String.format("%.1fGB", sizeMb / 1024)
        } else String.format("%.1fMB", sizeMb)
        notifyTx(
            id = id,
            title = "ملف وارد من ${data.optString("from", "الكمبيوتر")}",
            body = "${data.optString("fileName")} — $sizeLabel",
            offerId = data.optString("id"),
        )
    }

    /** إشعار نقل: قبول يفتح التطبيق، رفض يُرسل مباشرة عبر القناة الدائمة. */
    private fun notifyTx(id: Int, title: String, body: String, offerId: String?) {
        try {
            val contentIntent = PendingIntent.getActivity(
                this, id,
                Intent(this, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_SINGLE_TOP
                    offerId?.let { putExtra("nexus.offerId", it) }
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )

            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(this, TX_CHANNEL_ID)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(this)
            }
            builder.setContentTitle(title)
                .setContentText(body)
                .setSmallIcon(android.R.drawable.stat_sys_download)
                .setContentIntent(contentIntent)
                .setAutoCancel(true)

            if (offerId != null) {
                // قبول → افتح التطبيق ليبدأ التنزيل بالمحرك الكامل
                builder.addAction(
                    0, "قبول",
                    contentIntent,
                )
                // رفض → الخدمة ترفض مباشرة عبر القناة الدائمة
                val rejectIntent = PendingIntent.getService(
                    this, id + 1,
                    Intent(this, AgentForegroundService::class.java).apply {
                        putExtra("nexus.action", "reject")
                        putExtra("nexus.offerId", offerId)
                    },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
                builder.addAction(0, "رفض", rejectIntent)
            }

            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
                .notify(id, builder.build())
        } catch (_: Exception) {
        }
    }

    private fun handleServiceAction(intent: Intent?) {
        when (intent?.getStringExtra("nexus.action")) {
            "reject" -> {
                val offerId = intent.getStringExtra("nexus.offerId") ?: return
                try {
                    socket?.emit(AgentBridge.EV_TX_REJECT, JSONObject().put("id", offerId))
                    (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
                        .cancel(offerId.hashCode() and 0x7fffffff)
                } catch (_: Exception) {
                }
            }
            "ctl-allow" -> {
                val from = ctlPendingFrom
                val name = ctlPendingName
                ctlPendingFrom = null
                ctlPendingName = null
                cancelCtlNotification()
                if (from != null) acceptControl(from, name ?: "الكمبيوتر")
            }
            "ctl-deny" -> {
                val from = ctlPendingFrom
                val name = ctlPendingName
                ctlPendingFrom = null
                ctlPendingName = null
                cancelCtlNotification()
                if (from != null) {
                    pushCtlToUi("state", mapOf("active" to false, "controller" to from, "reason" to "denied"))
                    emitCtlState(false, "denied", from, name)
                }
            }
        }
    }

    // ------------------------------------------------------------------
    // FA-7 — جلسة التحكم باللمس والحقن (عقد §4.8)
    // ------------------------------------------------------------------

    private fun pushCtlToUi(event: String, data: Map<String, Any?>) {
        val m = HashMap<String, Any?>(data)
        m["event"] = event
        MainActivity.pushDataEvent("ctl", m)
    }

    private fun emitCtlState(active: Boolean, reason: String, controller: String?, name: String?) {
        try {
            val o = JSONObject()
                .put("active", active)
                .put("reason", reason)
                .put("at", System.currentTimeMillis())
            if (!controller.isNullOrEmpty()) o.put("controller", controller)
            if (!name.isNullOrEmpty()) o.put("name", name)
            socket?.emit(AgentBridge.EV_CTL_STATE, o)
        } catch (_: Exception) {
        }
    }

    private fun handleCtlStart(data: JSONObject) {
        val from = data.optString("from")
        val name = data.optString("name").ifEmpty { "الكمبيوتر" }
        if (from.isEmpty()) return
        if (ctlActive) {
            // الجلسة الواحدة فقط في الوقت نفسه — بلّغ بأن الخط مشغول
            emitCtlState(true, "busy", ctlController, ctlName)
            return
        }
        if (ctlRequireConfirm) {
            ctlPendingFrom = from
            ctlPendingName = name
            notifyCtlRequest(name)
            pushCtlToUi("start-request", mapOf("controller" to from, "name" to name))
            // لا حالة بعد — القرار قادم من الإشعار أو حوار الواجهة
        } else {
            acceptControl(from, name)
        }
    }

    /** إشعار طلب تحكم IMPORTANCE_HIGH بأزرار سماح/رفض — القرار عبر PendingIntent.getService. */
    private fun notifyCtlRequest(name: String) {
        try {
            val allowIntent = PendingIntent.getService(
                this, CTL_NOTIF_ID,
                Intent(this, AgentForegroundService::class.java).apply {
                    putExtra("nexus.action", "ctl-allow")
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val denyIntent = PendingIntent.getService(
                this, CTL_NOTIF_ID + 1,
                Intent(this, AgentForegroundService::class.java).apply {
                    putExtra("nexus.action", "ctl-deny")
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val openIntent = PendingIntent.getActivity(
                this, CTL_NOTIF_ID + 2,
                Intent(this, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_SINGLE_TOP
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(this, CTL_CHANNEL_ID)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(this)
            }
            builder.setContentTitle("طلب تحكم باللمس من «$name»")
                .setContentText("سيتمكن من اللمس وكتابة النص على هاتفك — اسمح أو ارفض")
                .setSmallIcon(android.R.drawable.ic_menu_manage)
                .setContentIntent(openIntent)
                .setPriority(Notification.PRIORITY_HIGH)
                .setAutoCancel(true)
                .addAction(0, "سماح", allowIntent)
                .addAction(0, "رفض", denyIntent)
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
                .notify(CTL_NOTIF_ID, builder.build())
        } catch (_: Exception) {
        }
    }

    private fun cancelCtlNotification() {
        try {
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
                .cancel(CTL_NOTIF_ID)
        } catch (_: Exception) {
        }
    }

    private fun acceptControl(from: String, name: String) {
        ctlActive = true
        ctlController = from
        ctlName = name
        cancelCtlNotification()
        pushCtlToUi("state", mapOf("active" to true, "controller" to from, "name" to name, "reason" to "confirmed"))
        emitCtlState(true, "confirmed", from, name)
        emitDevState()
        android.util.Log.i(TAG, "control session started by $from ($name)")
    }

    private fun endControlSession(reason: String) {
        if (!ctlActive) return
        val c = ctlController
        val n = ctlName
        ctlActive = false
        ctlController = null
        ctlName = null
        cancelCtlNotification()
        pushCtlToUi("state", mapOf("active" to false, "controller" to (c ?: ""), "reason" to reason))
        emitCtlState(false, reason, c, n)
        emitDevState()
        android.util.Log.i(TAG, "control session ended: $reason")
    }

    /** قرار حوار الواجهة (MethodChannel — MainActivity). */
    fun decideControl(allow: Boolean) {
        val from = ctlPendingFrom
        val name = ctlPendingName
        ctlPendingFrom = null
        ctlPendingName = null
        cancelCtlNotification()
        if (allow && from != null) {
            acceptControl(from, name ?: "الكمبيوتر")
        } else if (from != null) {
            pushCtlToUi("state", mapOf("active" to false, "controller" to from, "reason" to "denied"))
            emitCtlState(false, "denied", from, name)
        }
    }

    /** زر القطع الفوري من التطبيق (البند 6). */
    fun phoneStopControl() {
        endControlSession("phone-stop")
    }

    private fun emitTouchAck(seq: Int, op: String, ok: Boolean, err: String?) {
        try {
            val o = JSONObject().put("op", op).put("ok", ok)
            if (seq > 0) o.put("seq", seq)
            if (err != null) o.put("err", err)
            socket?.emit(AgentBridge.EV_TOUCH_ACK, o)
        } catch (_: Exception) {
        }
    }

    private fun handleTouch(data: JSONObject) {
        if (!ctlActive) return // بوابة الجلسة — لا جلسة، لا حقن
        val svc = NexusAccessibilityService.instance
        val op = data.optString("op")
        val seq = data.optInt("seq", 0)
        if (svc == null) {
            emitTouchAck(seq, op, false, "accessibility-off")
            return
        }
        val x = data.optDouble("x", 0.0).toFloat()
        val y = data.optDouble("y", 0.0).toFloat()
        when (op) {
            "tap" -> svc.tap(x, y, seq)
            "long" -> svc.longPress(x, y, data.optLong("durationMs", 700), seq)
            "swipe" -> svc.swipe(
                x, y,
                data.optDouble("x2", x.toDouble()).toFloat(),
                data.optDouble("y2", y.toDouble()).toFloat(),
                data.optLong("durationMs", 300), "swipe", seq,
            )
            "scroll" -> svc.scroll(
                x, y,
                data.optDouble("x2", x.toDouble()).toFloat() - x,
                data.optDouble("y2", y.toDouble()).toFloat() - y,
                data.optLong("durationMs", 300), seq,
            )
            "down" -> svc.touchDown(x, y)
            "move" -> svc.touchMove(x, y)
            "up" -> svc.touchUp(x, y)
            else -> if (seq > 0) emitTouchAck(seq, op, false, "unknown-op")
        }
    }

    private fun handleText(data: JSONObject) {
        if (!ctlActive) return
        val svc = NexusAccessibilityService.instance
        if (svc == null) {
            emitTouchAck(0, "text", false, "accessibility-off")
            return
        }
        svc.setText(data.optString("text"), 0)
    }

    private fun handleKey(data: JSONObject) {
        if (!ctlActive) return
        val svc = NexusAccessibilityService.instance
        if (svc == null) {
            emitTouchAck(0, "key", false, "accessibility-off")
            return
        }
        svc.keyAction(data.optString("action"), 0)
    }

    /** فتح تطبيق بالحزمة (البند: افتح تطبيقًا من الويب) — لا يحتاج الإتاحة. */
    private fun handleAppOpen(data: JSONObject) {
        val action = data.optString("action", "open")
        val pkg = data.optString("pkg")
        // §48 نوافذ التطبيقات: فتح يحتاج موافقة MediaProjection في
        // الواجهة، إغلاق/إدخال مباشران على المدير. إيقاف افتراضي
        // يفرضه Dart قبل الفتح؛ هنا لا فتح بلا واجهة وموافقة.
        when (action) {
            "window-open" -> {
                val i = Intent(this, MainActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    putExtra("nexus.appWindowPkg", pkg)
                    putExtra("nexus.appWindowName", data.optString("name", pkg))
                }
                try { startActivity(i) } catch (_: Exception) {}
                socket?.emit(AgentBridge.EV_DEV_ACKED, JSONObject().put(
                    "text", "نافذة تطبيق: أكّد الموافقة على الهاتف إن ظهرت"))
                return
            }
            "window-close" -> {
                val ok = AppWindowManager.close(data.optString("id"))
                socket?.emit(AgentBridge.EV_DEV_ACKED, JSONObject().put(
                    "text", if (ok) "أُغلقت نافذة التطبيق ونُظفت شاشتها" else "لا نافذة بهذا المعرف"))
                return
            }
            "window-input" -> {
                val reason = AppWindowManager.input(
                    data.optString("id"), data.optDouble("x", -1.0),
                    data.optDouble("y", -1.0), 1280, 720)
                if (reason.isNotEmpty()) socket?.emit(
                    AgentBridge.EV_DEV_ACKED,
                    JSONObject().put("text", "إدخال نافذة مرفوض: $reason"))
                return
            }
        }
        if (action != "open" || pkg.isEmpty()) {
            socket?.emit(AgentBridge.EV_DEV_ACKED, JSONObject().put("text", "أمر تطبيق غير مدعوم — تجاهُل"))
            return
        }
        try {
            val intent = packageManager.getLaunchIntentForPackage(pkg)
            if (intent != null) {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                startActivity(intent)
                socket?.emit(
                    AgentBridge.EV_DEV_ACKED,
                    JSONObject().put("text", "فُتح تطبيق ${data.optString("name", pkg)} من الكمبيوتر"),
                )
            } else {
                socket?.emit(
                    AgentBridge.EV_DEV_ACKED,
                    JSONObject().put("text", "تعذّر فتح ${data.optString("name", pkg)} — التطبيق غير مثبت على الهاتف"),
                )
            }
        } catch (e: Exception) {
            socket?.emit(
                AgentBridge.EV_DEV_ACKED,
                JSONObject().put("text", "خطأ في فتح $pkg: ${e.message?.take(60) ?: "مجهول"}"),
            )
        }
    }

    // ------------------------------------------------------------------
    // FA-7 — أبعاد الشاشة الحقيقية (تحويل إحداثيات الويب)
    // ------------------------------------------------------------------

    private fun emitScreen() {
        try {
            val m = NexusAccessibilityService.instance?.screenInfo()
                ?: NexusAccessibilityService.metricsFromContext(this)
                ?: return
            socket?.emit(
                AgentBridge.EV_DEV_SCREEN,
                JSONObject()
                    .put("w", m.first)
                    .put("h", m.second)
                    .put("density", m.third),
            )
        } catch (_: Exception) {
        }
    }

    private fun registerDisplayListener() {
        try {
            val dm = getSystemService(Context.DISPLAY_SERVICE) as DisplayManager
            dm.registerDisplayListener(
                object : DisplayManager.DisplayListener {
                    override fun onDisplayAdded(displayId: Int) {}
                    override fun onDisplayRemoved(displayId: Int) {}
                    override fun onDisplayChanged(displayId: Int) {
                        // تدوير الشاشة أو تغيّر الكثافة → أبلغ الويب بأبعاد جديدة
                        main.post { emitScreen() }
                    }
                },
                main,
            )
        } catch (_: Exception) {
        }
    }

    // ------------------------------------------------------------------
    // FA-7 — إعداد طلب التأكيد (يُحفظ محليًا)
    // ------------------------------------------------------------------

    private fun loadCtlPrefs() {
        try {
            val p = getSharedPreferences("nexus_ctl", Context.MODE_PRIVATE)
            ctlRequireConfirm = p.getBoolean("require_confirm", true)
            mediaPort = p.getInt("media_port", 0)
            mediaToken = p.getString("media_token", "") ?: ""
        } catch (_: Exception) {
        }
    }

    /** FA-files — حدّث نقطة الوسائط (من الواجهة عبر MethodChannel) وأعد الإعلان فورًا. */
    fun setMediaEndpoint(port: Int, token: String) {
        mediaPort = port
        mediaToken = token
        if (port > 0 && token.length >= 8) {
            socket?.emit(AgentBridge.EV_GUARD_MEDIA, JSONObject().put("port", port).put("token", token))
        }
    }

    fun setCtlConfirm(enabled: Boolean) {
        ctlRequireConfirm = enabled
        try {
            getSharedPreferences("nexus_ctl", Context.MODE_PRIVATE)
                .edit().putBoolean("require_confirm", enabled).apply()
        } catch (_: Exception) {
        }
    }

    private val onConnect = Emitter.Listener {
        main.post {
            setState("online")
            // 1) تسجيل الحضور لدى جسر الحماية (بمعرّف الجهاز — يفعّل عروض النقل)
            //    + FA-files: نقطة الوسائط (port/token) ليصل بث الفيديو من سطح المكتب
            val hello = JSONObject()
                .put("name", deviceName)
                .put("deviceId", deviceId)
            if (mediaPort > 0 && mediaToken.length >= 8) {
                hello.put("media", JSONObject().put("port", mediaPort).put("token", mediaToken))
            }
            socket?.emit(AgentBridge.EV_HELLO_PHONE, hello)
            // 2) أبعاد الشاشة الحقيقية (أساس تحويل إحداثيات الويب — عقد §4.8)
            emitScreen()
            // 3) بدء المنارة + تقرير الحالة
            startBeacons()
        }
    }

    private fun ackCommand(cmd: String, args: Array<Any?>) {
        val data = args.firstOrNull() as? JSONObject
        // ---- FA-8: تنفيذ حقيقي لأوامر «أين هاتفي» (تعمل حتى مع انطفاء التطبيق) ----
        when (cmd) {
            AgentBridge.EV_RING -> {
                val text = FindMyPhone.startRing(this)
                socket?.emit(AgentBridge.EV_DEV_ACKED, JSONObject().put("text", "«أين هاتفي»: $text"))
                android.util.Log.i(TAG, "dev:ring executed")
                return
            }
            AgentBridge.EV_RING_STOP -> {
                val text = FindMyPhone.stopRing(this)
                socket?.emit(AgentBridge.EV_DEV_ACKED, JSONObject().put("text", "«أين هاتفي»: $text"))
                android.util.Log.i(TAG, "dev:ring-stop executed")
                return
            }
            AgentBridge.EV_LIGHT -> {
                val on = data?.optBoolean("on", true) ?: true
                val text = FindMyPhone.lightScreen(this, on)
                socket?.emit(AgentBridge.EV_DEV_ACKED, JSONObject().put("text", "«الإضاءة»: $text"))
                android.util.Log.i(TAG, "dev:light executed (on=$on)")
                return
            }
            // ---- FA-10: وضع الفقدان الكامل + المسح الآمن — تنفيذ حقيقي ----
            AgentBridge.EV_LOST -> {
                val on = data?.optBoolean("on", false) ?: false
                if (on) {
                    val msg = data?.optString("message", "") ?: ""
                    LostMode.start(this, msg, locate = true)
                    sec?.emitLockState(null)
                    socket?.emit(
                        AgentBridge.EV_DEV_ACKED,
                        JSONObject().put("text", "وضع الفقدان مفعّل: قفل + رسالة على الشاشة + جمع الموقع — «${msg.take(40)}»"),
                    )
                    sec?.audit("lock", "وضع الفقدان مفعّل عبر dev:lost من جسر الحماية", "warn")
                } else {
                    LostMode.stop(this)
                    sec?.emitLockState(null)
                    socket?.emit(AgentBridge.EV_DEV_ACKED, JSONObject().put("text", "أُلغي وضع الفقدان — الهاتف فُتح"))
                    sec?.audit("unlock", "أُلغي وضع الفقدان عبر dev:lost-off", "info")
                }
                android.util.Log.i(TAG, "dev:lost executed (on=$on)")
                return
            }
            AgentBridge.EV_LOST_OFF -> {
                LostMode.stop(this)
                sec?.emitLockState(null)
                socket?.emit(AgentBridge.EV_DEV_ACKED, JSONObject().put("text", "أُلغي وضع الفقدان — الهاتف فُتح"))
                sec?.audit("unlock", "أُلغي وضع الفقدان عبر dev:lost-off", "info")
                android.util.Log.i(TAG, "dev:lost-off executed")
                return
            }
            // dev:qs — الإعدادات السريعة تُنفَّذ فعليًا (QuickSettings.kt) والرد يصف ما حصل
            "dev:qs" -> {
                val key = data?.optString("key", "") ?: ""
                val value = data?.opt("value")
                val text = QuickSettings.apply(this, key, value)
                socket?.emit(AgentBridge.EV_DEV_ACKED, JSONObject().put("text", text).put("key", key))
                android.util.Log.i(TAG, "dev:qs $key executed")
                return
            }
            AgentBridge.EV_WIPE -> {
                val passes = data?.optInt("passes", 3) ?: 3
                socket?.emit(AgentBridge.EV_DEV_ACKED, JSONObject().put("text", "بدأ المسح الآمن للملفات المستلمة بـ $passes تمريرات"))
                sec?.wipe(passes)
                android.util.Log.i(TAG, "dev:wipe executed (passes=$passes)")
                return
            }
        }
        val detail = when {
            data == null -> ""
            cmd == AgentBridge.EV_LOST && data.optBoolean("on") -> " — «${data.optString("message")}»"
            else -> ""
        }
        val text = "استُلم أمر «$cmd»$detail على $deviceName — الوكيل حي"
        socket?.emit(AgentBridge.EV_DEV_ACKED, JSONObject().put("text", text))
        android.util.Log.i(TAG, "$cmd $detail")
    }

    // ------------------------------------------------------------------
    // المنارة وتقرير الحالة
    // ------------------------------------------------------------------

    private fun startBeacons() {
        stopTimers()

        beaconRun = object : Runnable {
            override fun run() {
                try {
                    if (socket?.connected() == true) {
                        // الموقع الحقيقي لـ RSSI يحتاج صلاحيات الموقع — قناة LAN الوثيقة تكفي
                        // لإثبات القرب عمليًا؛ القيمة أدناه ثابتة توحيديًا حتى مرحلة الحماية.
                        socket?.emit(
                            AgentBridge.EV_BEACON,
                            JSONObject()
                                .put("rssi", -52)
                                .put("device", deviceName),
                        )
                    }
                } catch (_: Exception) {
                }
                // FA-10: سياسة الخمول — بلا شاشة وبلا واجهة → منارة كل 60ث بدل 5ث
                val idle = isIdle()
                main.postDelayed(this, if (idle) BEACON_IDLE_MS else BEACON_MS)
            }
        }
        main.postDelayed(beaconRun!!, BEACON_MS)

        stateRun = object : Runnable {
            override fun run() {
                try {
                    emitDevState()
                } catch (_: Exception) {
                }
                // FA-10: تقرير الحالة في الخمول كل 120ث بدل 30ث
                val idle = isIdle()
                main.postDelayed(this, if (idle) STATE_IDLE_MS else STATE_MS)
            }
        }
        main.postDelayed(stateRun!!, STATE_MS)
    }

    /** خمول = الشاشة مطفأة والواجهة ميتة (لا رنين، لا جلسة تحكم، لا بث). */
    private fun isIdle(): Boolean {
        if (FindMyPhone.isRinging() || ctlActive) return false
        return try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            val quiet = !pm.isInteractive
            quiet && !uiAlive
        } catch (_: Exception) {
            false
        }
    }

    /** تقرير الحالة الدوري + بعد جلسة التحكم والإتاحة (البند 6 — مؤشر الحالة). */
    private fun emitDevState() {
        // §48.ز: فحص الشريحة مع كل دورة تقرير — حتى بلا اتصال (التصعيد محلي)
        try { checkSimNow() } catch (_: Exception) {
        }
        try {
            if (socket?.connected() != true) return
            socket?.emit(
                AgentBridge.EV_DEV_STATE,
                JSONObject()
                    .put("deviceId", deviceId)
                    .put("name", deviceName)
                    .put("battery", readBattery())
                    .put("source", "agent")
                    .put("accessibility", NexusAccessibilityService.isReady)
                    .put("ctl", JSONObject(ctlSnapshot()))
                    .put("media", mediaJson())
                    .put("find", JSONObject().put("ringing", FindMyPhone.isRinging()))
                    .put("emergency", JSONObject(KillMode.status(this)))
                    .put("at", System.currentTimeMillis()),
            )
        } catch (_: Exception) {
        }
    }

    /** دفع فوري لتقرير الحالة (تغيّر جلسات الوسائط من Dart — FA-8). */
    fun emitDevStateNow() {
        main.post { emitDevState() }
    }

    private fun readBattery(): Int = try {
        val bm = getSystemService(BATTERY_SERVICE) as BatteryManager
        bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
    } catch (_: Exception) {
        100
    }

    // ------------------------------------------------------------------
    // حارس الاتصال (watchdog)
    // ------------------------------------------------------------------

    private fun startWatchdog() {
        if (watchdogRun != null) return
        watchdogRun = object : Runnable {
            override fun run() {
                try {
                    val s = socket
                    if (s != null && !s.connected()) {
                        android.util.Log.w(TAG, "watchdog: reconnecting…")
                        s.connect()
                        setState("reconnecting")
                        val now = System.currentTimeMillis()
                        if (offlineSince == 0L) offlineSince = now
                        maybeRelocate(now)
                    } else if (s != null) {
                        offlineSince = 0L
                    }
                    val p = prodSocket
                    if (p != null && !p.connected()) p.connect()
                    val m = mediaSocket
                    if (m != null && !m.connected()) m.connect()
                    // FA-10: قناة الأمان تدخل نفس الحارس
                    sec?.ensureAlive()
                } catch (_: Exception) {
                }
                main.postDelayed(this, WATCHDOG_MS)
            }
        }
        main.postDelayed(watchdogRun!!, WATCHDOG_MS)
    }

    /**
     * P1: after the main channel has been offline for [RELOCATE_AFTER_MS], look for
     * the PC by pcId on the LAN (BeaconLocator, background thread). Only in gateway
     * mode (the beacon announces the gateway port). If the address changed, move every
     * channel to it, keeping the same pair token (it never comes from the beacon).
     */
    private fun maybeRelocate(now: Long) {
        if (mode != "gateway" || pcId.isEmpty() || locating) return
        if (now - offlineSince < RELOCATE_AFTER_MS || now - lastLocateAt < RELOCATE_EVERY_MS) return
        locating = true
        lastLocateAt = now
        val wanted = pcId
        Thread({
            val hit = try { BeaconLocator.find(wanted) } catch (_: Exception) { null }
            main.post {
                locating = false
                if (hit != null && wanted == pcId && socket?.connected() != true &&
                    (hit.host != host || hit.port != port)) {
                    relocateTo(hit.host, hit.port)
                }
            }
        }, "nexus-relocate").start()
    }

    private fun relocateTo(newHost: String, newPort: Int) {
        android.util.Log.i(TAG, "relocate: $host:$port → $newHost:$newPort (pcId)")
        try {
            socket?.off(); socket?.disconnect()
            prodSocket?.off(); prodSocket?.disconnect()
            mediaSocket?.off(); mediaSocket?.disconnect()
            commsSocket?.off(); commsSocket?.disconnect()
            sec?.shutdown()
        } catch (_: Exception) {
        }
        socket = null
        prodSocket = null
        mediaSocket = null
        commsSocket = null
        sec = null
        host = newHost
        port = newPort
        offlineSince = 0L
        // the boot/keep-alive restart uses the new address too; serverKey (the pairing identity) is unchanged
        try {
            getSharedPreferences(AgentServicePrefs.PREFS, Context.MODE_PRIVATE).edit()
                .putString(AgentServicePrefs.KEY_HOST, host)
                .putInt(AgentServicePrefs.KEY_PORT, port)
                .apply()
        } catch (_: Exception) {
        }
        setState("connecting")
        connect()
        connectProd()
        connectMedia()
        connectSec()
        connectComms()
    }

    // ------------------------------------------------------------------
    // الحالة والإشعار
    // ------------------------------------------------------------------

    private fun setState(s: String) {
        currentState = s
        MainActivity.pushEvent(s, currentServerKey, null)
        updateNotification(s)
        // FA-9: تحديث ودجت حالة الاتصال على الشاشة الرئيسية
        try { NexusWidgets.updateConnectionWidget(this, s) } catch (_: Exception) {}
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                CHANNEL_ID,
                "NexusLink — قناة الجهاز",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "حالة الاتصال الدائم بسيرفر NexusLink"
                setShowBadge(false)
            }
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
                .createNotificationChannel(ch)
        }
    }

    private fun createTxChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                TX_CHANNEL_ID,
                "NexusLink — نقل الملفات",
                NotificationManager.IMPORTANCE_DEFAULT,
            ).apply {
                description = "عروض الملفات الواردة واكتمال الاستلام"
            }
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
                .createNotificationChannel(ch)
        }
    }

    private fun createCtlChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                CTL_CHANNEL_ID,
                "NexusLink — التحكم عن بعد",
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = "طلبات بدء جلسات التحكم باللمس من الكمبيوتر"
                setShowBadge(true)
            }
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
                .createNotificationChannel(ch)
        }
    }

    private fun createMediaChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                MEDIA_CHANNEL_ID,
                "NexusLink — البث والوسائط",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "إشعار استمرار بث الكاميرا/الميكروفون وطلبات التصوير عن بعد"
                setShowBadge(false)
            }
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
                .createNotificationChannel(ch)
        }
    }

    private fun startForegroundCompat() {
        val n = buildNotification("connecting")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIF_ID, n)
        }
    }

    private fun updateNotification(state: String) {
        try {
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
                .notify(NOTIF_ID, buildNotification(state))
        } catch (_: Exception) {
        }
    }

    private fun buildNotification(state: String): Notification {
        val label = when (state) {
            "online" -> "متصل بـ ${currentServerKey ?: "السيرفر"}"
            "connecting" -> "جارٍ الاتصال…"
            "reconnecting" -> "إعادة اتصال…"
            "offline" -> "غير متصل — محاولة تلقائية…"
            else -> "متوقف"
        }
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        return builder
            .setContentTitle("NexusLink Agent")
            .setContentText(label)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build()
    }

    // ------------------------------------------------------------------
    // تنظيف
    // ------------------------------------------------------------------

    private fun stopTimers() {
        beaconRun?.let { main.removeCallbacks(it) }
        beaconRun = null
        stateRun?.let { main.removeCallbacks(it) }
        stateRun = null
    }

    override fun onDestroy() {
        stopTimers()
        watchdogRun?.let { main.removeCallbacks(it) }
        watchdogRun = null
        coreWire?.close(); coreWire = null
        try {
            FindMyPhone.shutdown(this)
            setBabyWake(false)
            socket?.off()
            socket?.disconnect()
            prodSocket?.off()
            prodSocket?.disconnect()
            mediaSocket?.off()
            mediaSocket?.disconnect()
            commsSocket?.off()
            commsSocket?.disconnect()
            sec?.shutdown() // FA-10
        } catch (_: Exception) {
        }
        socket = null
        prodSocket = null
        mediaSocket = null
        sec = null
        liveInstance = null // FA-clipboard-sync — بلا نسخة بائدة
        setState("stopped")
        super.onDestroy()
    }

    /** FA-clipboard-sync (§11.أ): دفع نص حافظة الهاتف إلى الحافظة الموحدة عبر جسر الإنتاجية
     *  3007 (clip:push) — يصل الكمبيوتر عبر الويبفيو ووضع في حافظة النظام (clip_apply).
     *  الحرس النهائي هنا يمنع السباق مع التغييرات المتتالية. */
    fun pushClipText(text: String) {
        if (text.isEmpty() || text == clipLastFromPc || text == clipLastSentToPc) return
        val s = prodSocket ?: return
        clipLastSentToPc = text
        try {
            s.emit("clip:push", JSONObject().apply {
                put("deviceId", deviceId)
                put("deviceName", deviceName)
                put("kind", "text")
                put("content", text)
                put("size", text.length)
                put("mode", "auto")
            })
            android.util.Log.i(TAG, "clip pushed to unified clipboard (${text.length} chars)")
        } catch (_: Exception) {
        }
    }

    fun pushClipBinary(payload: ClipBinary.Payload) {
        if (!ClipBinary.enabled(this)) return
        val s = prodSocket ?: return
        try {
            s.emit("clip:push", JSONObject().apply {
                put("deviceId", deviceId)
                put("deviceName", deviceName)
                put("kind", payload.kind)
                put("mime", payload.mime)
                put("content", payload.dataUrl)
                put("size", payload.size)
                put("mode", "auto")
            })
        } catch (_: Exception) {
        }
    }

    private val TAG = "NexusAgent"
}

/** ثوابت الأحداث — مرآة حرفية لجسري الحماية (3006) والإنتاجية (3007) في عقد البروتوكول. */
object AgentBridge {
    const val GUARD_PORT = 3006
    const val PROD_PORT = 3007
    const val COMMS_PORT = 3003
    const val SEC_PORT = 3009

    const val EV_HELLO_PHONE = "guard:hello-phone"
    const val EV_GUARD_ARM = "guard:arm"
    const val EV_DEV_KILL = "dev:kill"
    const val EV_GUARD_MEDIA = "guard:media"
    const val EV_BEACON = "prox:beacon"
    const val EV_DEV_STATE = "dev:state"
    const val EV_DEV_ACKED = "dev:acked"
    const val EV_LOST = "dev:lost"
    const val EV_LOST_OFF = "dev:lost-off"
    const val EV_WIPE = "dev:wipe"
    const val EV_RING = "dev:ring"
    const val EV_RING_STOP = "dev:ring-stop"
    const val EV_LIGHT = "dev:light"

    // نقل الملفات (عقد §8)
    const val EV_TX_OFFER = "tx:offer"
    const val EV_TX_ACCEPT = "tx:accept"
    const val EV_TX_REJECT = "tx:reject"
    const val EV_TX_PROGRESS = "tx:progress"
    const val EV_TX_STATE = "tx:state"
    const val EV_TX_PAUSE = "tx:pause"
    const val EV_TX_RESUME = "tx:resume"
    const val EV_TX_CANCEL = "tx:cancel"

    // FA-7 — التحكم باللمس والحقن (عقد §4.8)
    const val EV_CTL_START = "dev:ctl-start"
    const val EV_CTL_STOP = "dev:ctl-stop"
    const val EV_CTL_STATE = "dev:ctl-state"
    const val EV_TOUCH = "dev:touch"
    const val EV_TEXT = "dev:text"
    const val EV_KEY = "dev:key"
    const val EV_TOUCH_ACK = "dev:touch-ack"
    const val EV_DEV_SCREEN = "dev:screen"
    const val EV_APP = "dev:app"

    // الإنتاجية (عقد §4.5)
    const val EV_CLIP_NEW = "clip:new"
    const val EV_HAND_NEW = "hand:new"

    val PC_COMMANDS = listOf(
        "dev:ring", "dev:ring-stop", "dev:light", "dev:lost", "dev:lost-off",
        "dev:wipe", "dev:alarm", "dev:qs",
    )
}
