package com.nexuslink.mobile

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.wifi.p2p.WifiP2pConfig
import android.net.wifi.p2p.WifiP2pDevice
import android.net.wifi.p2p.WifiP2pManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.Executors
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * §51 — هاتف-لهاتف: مركز مصغر مؤقت عبر Wi-Fi Direct بلا كمبيوتر.
 *
 * إيقاف افتراضي: لا اكتشاف ولا مجموعة ولا مقبس قبل موافقة صريحة في
 * الإعدادات، وكل جلسة تحتاج رمز اقتران 6 أرقام (أو QR يحمله) وموافقة
 * صاحب الهاتف المضيف على الضيف بعينه. التشفير كما القائم: X25519 مؤقت
 * لكل جلسة + HKDF-SHA256 مربوط بالرمز + AES-256-GCM بإطارات مرقمة
 * وفحص إعادة (SecCrypto). رمز خاطئ يعني مفتاحاً خاطئاً فتفشل الإطارات.
 *
 * حدود صريحة: Wi-Fi Direct يحتاج إذن أجهزة قريبة (أندرويد 13+) أو
 * موقعاً دقيقاً قبلها، وقد يقطع اتصال Wi-Fi العادي أثناء المجموعة،
 * وبعض الأجهزة تفرض تأكيد نظام عند الاتصال. لا يعمل والشاشة مطفأة
 * طويلاً بلا خدمة أمامية — الجلسة مؤقتة بمهلة 30 دقيقة وخمول 5.
 */
object PhoneToPhone {
    private const val PREFS = "nexus_p2p"
    private const val KEY_ENABLED = "enabled"
    const val PORT = 3014
    private const val CODE_TTL_MS = 5 * 60 * 1000L
    private const val SESSION_TTL_MS = 30 * 60 * 1000L
    private const val IDLE_TTL_MS = 5 * 60 * 1000L
    private const val MAX_FILE_BYTES = 512L * 1024 * 1024
    private const val CHUNK_BYTES = 256 * 1024
    private const val MAX_CLIP_CHARS = 20000
    private const val MAX_FRAME_BYTES = 512 * 1024
    private const val MAX_CONTROL_PER_MINUTE = 120
    private const val MAX_PAIR_ATTEMPTS = 5
    private val CONTROL_ACTIONS = setOf("back", "home", "recents", "notifications")

    @Volatile var phase: String = "idle"; private set
    @Volatile var lastError: String? = null; private set
    @Volatile var peerName: String? = null; private set
    @Volatile var hostCode: String? = null; private set
    @Volatile var hostQr: String? = null; private set

    private val io = Executors.newCachedThreadPool()
    private val main = Handler(Looper.getMainLooper())
    private var manager: WifiP2pManager? = null
    private var channel: WifiP2pManager.Channel? = null
    private var receiver: android.content.BroadcastReceiver? = null
    private var server: ServerSocket? = null
    private var socket: Socket? = null
    private var out: DataOutputStream? = null
    private var sessionKey: ByteArray? = null
    private var myPub: ByteArray? = null
    private var sendSeq = 0
    private var recvSeq = 0
    private var codeIssuedAt = 0L
    private var sessionStartedAt = 0L
    private var lastActivityAt = 0L
    private var pairAttempts = 0
    private var pendingCode: String? = null
    private var isHost = false
    private var peers: List<WifiP2pDevice> = emptyList()
    private var controlWindowStart = 0L
    private var controlCount = 0
    private var expiryTimer: Runnable? = null

    fun enabled(ctx: Context): Boolean =
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_ENABLED, false)

    fun setEnabled(ctx: Context, on: Boolean) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean(KEY_ENABLED, on).apply()
        if (!on) stop(ctx)
    }

    fun hasPermission(ctx: Context): Boolean {
        val perm = if (Build.VERSION.SDK_INT >= 33) {
            Manifest.permission.NEARBY_WIFI_DEVICES
        } else {
            Manifest.permission.ACCESS_FINE_LOCATION
        }
        return ContextCompat.checkSelfPermission(ctx, perm) ==
            PackageManager.PERMISSION_GRANTED
    }

    fun permissionName(): String =
        if (Build.VERSION.SDK_INT >= 33) Manifest.permission.NEARBY_WIFI_DEVICES
        else Manifest.permission.ACCESS_FINE_LOCATION

    private fun ensureManager(ctx: Context): Boolean {
        if (manager != null) return true
        val mgr = ctx.getSystemService(Context.WIFI_P2P_SERVICE) as? WifiP2pManager
            ?: return false
        manager = mgr
        channel = mgr.initialize(ctx, Looper.getMainLooper(), null)
        val filter = IntentFilter().apply {
            addAction(WifiP2pManager.WIFI_P2P_PEERS_CHANGED_ACTION)
            addAction(WifiP2pManager.WIFI_P2P_CONNECTION_CHANGED_ACTION)
        }
        val rcv = object : android.content.BroadcastReceiver() {
            override fun onReceive(c: Context, intent: android.content.Intent) {
                when (intent.action) {
                    WifiP2pManager.WIFI_P2P_PEERS_CHANGED_ACTION -> requestPeers()
                    WifiP2pManager.WIFI_P2P_CONNECTION_CHANGED_ACTION ->
                        requestConnectionInfo(ctx)
                }
            }
        }
        receiver = rcv
        ContextCompat.registerReceiver(
            ctx, rcv, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        return true
    }

    private fun requestPeers() {
        val mgr = manager ?: return
        val ch = channel ?: return
        try {
            mgr.requestPeers(ch) { list -> peers = list.deviceList.toList() }
        } catch (_: SecurityException) {
            lastError = "permission-denied"
        }
    }

    private fun requestConnectionInfo(ctx: Context) {
        val mgr = manager ?: return
        val ch = channel ?: return
        try {
            mgr.requestConnectionInfo(ch) { info ->
                if (!info.groupFormed || socket != null) return@requestConnectionInfo
                // مالك المجموعة قد يكون أي الطرفين بتفاوض النظام؛
                // المالك يستمع وغير المالك يتصل، وأدوار الاقتران ثابتة.
                if (info.isGroupOwner) {
                    if (phase == "hosting" || phase == "joining") acceptLoop(ctx)
                } else {
                    val addr = info.groupOwnerAddress?.hostAddress ?: return@requestConnectionInfo
                    if (phase == "hosting" || phase == "joining") connectSocket(ctx, addr)
                }
            }
        } catch (_: SecurityException) {
            lastError = "permission-denied"
        }
    }

    /** المضيف: مجموعة Wi-Fi Direct + رمز وQR. لا جلسة قبل موافقته على ضيف. */
    fun startHost(ctx: Context): Map<String, Any?> {
        if (!enabled(ctx)) return mapOf("ok" to false, "error" to "consent-off")
        if (!hasPermission(ctx)) return mapOf("ok" to false, "error" to "permission-denied")
        if (!ensureManager(ctx)) return mapOf("ok" to false, "error" to "wifi-direct-unsupported")
        stopSessionOnly()
        isHost = true
        val code = "%06d".format(SecureRandom().nextInt(1000000))
        hostCode = code
        pendingCode = code
        codeIssuedAt = System.currentTimeMillis()
        pairAttempts = 0
        val identity = SecCrypto.generateIdentity()
        myPub = identity.pub
        pendingPriv = identity.priv
        hostQr = "nexuslink-p2p://join?code=$code&fp=" +
            SecCrypto.fingerprintOf(identity.pub).replace(" ", "")
        phase = "hosting"
        lastError = null
        try {
            manager?.createGroup(channel, object : WifiP2pManager.ActionListener {
                override fun onSuccess() { requestConnectionInfo(ctx) }
                override fun onFailure(reason: Int) {
                    lastError = "create-group-$reason"
                    phase = "idle"
                }
            })
        } catch (_: SecurityException) {
            lastError = "permission-denied"
            phase = "idle"
        }
        return status()
    }

    private var pendingPriv: ByteArray? = null

    /** الضيف: اكتشاف مضيفين قريبين. القائمة أسماء وعناوين أجهزة فقط. */
    fun discover(ctx: Context): Map<String, Any?> {
        if (!enabled(ctx)) return mapOf("ok" to false, "error" to "consent-off")
        if (!hasPermission(ctx)) return mapOf("ok" to false, "error" to "permission-denied")
        if (!ensureManager(ctx)) return mapOf("ok" to false, "error" to "wifi-direct-unsupported")
        try {
            manager?.discoverPeers(channel, object : WifiP2pManager.ActionListener {
                override fun onSuccess() { requestPeers() }
                override fun onFailure(reason: Int) { lastError = "discover-$reason" }
            })
        } catch (_: SecurityException) {
            lastError = "permission-denied"
        }
        return status()
    }

    fun peerList(): List<Map<String, String>> =
        peers.map { mapOf("name" to (it.deviceName ?: ""), "address" to it.deviceAddress) }

    /** الضيف يوافق محلياً بلمسة الانضمام وإدخال الرمز؛ المضيف يوافق لاحقاً. */
    fun join(ctx: Context, address: String, code: String): Map<String, Any?> {
        if (!enabled(ctx)) return mapOf("ok" to false, "error" to "consent-off")
        if (!hasPermission(ctx)) return mapOf("ok" to false, "error" to "permission-denied")
        if (code.length != 6 || !code.all { it.isDigit() }) {
            return mapOf("ok" to false, "error" to "bad-code")
        }
        if (!ensureManager(ctx)) return mapOf("ok" to false, "error" to "wifi-direct-unsupported")
        stopSessionOnly()
        isHost = false
        pendingCode = code
        val identity = SecCrypto.generateIdentity()
        myPub = identity.pub
        pendingPriv = identity.priv
        phase = "joining"
        lastError = null
        val config = WifiP2pConfig().apply { deviceAddress = address }
        try {
            manager?.connect(channel, config, object : WifiP2pManager.ActionListener {
                override fun onSuccess() { requestConnectionInfo(ctx) }
                override fun onFailure(reason: Int) {
                    lastError = "connect-$reason"
                    phase = "idle"
                }
            })
        } catch (_: SecurityException) {
            lastError = "permission-denied"
            phase = "idle"
        }
        return status()
    }

    private fun acceptLoop(ctx: Context) {
        if (server != null) return
        io.execute {
            try {
                val srv = ServerSocket(PORT)
                server = srv
                val accepted = srv.accept()
                socket = accepted
                handshake(ctx, accepted)
            } catch (e: Exception) {
                if (phase == "hosting" || phase == "awaitingLocalApproval") {
                    lastError = "accept-failed"
                }
            }
        }
    }

    private fun connectSocket(ctx: Context, address: String) {
        io.execute {
            try {
                val s = Socket()
                s.connect(InetSocketAddress(address, PORT), 15000)
                socket = s
                handshake(ctx, s)
            } catch (e: Exception) {
                lastError = "socket-failed"
                phase = "idle"
            }
        }
    }

    private fun codeProof(code: String, pub: ByteArray): String {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(SecCrypto.sha256(SecCrypto.utf8(code)), "HmacSHA256"))
        return SecCrypto.toHex(mac.doFinal(pub))
    }

    /**
     * مصافحة: كل طرف يرسل مفتاحه العام المؤقت وإثبات معرفة الرمز.
     * المضيف يتحقق من الإثبات ومهلة الرمز وسقف المحاولات قبل أي موافقة.
     */
    private fun handshake(ctx: Context, s: Socket) {
        val code = pendingCode ?: return fail("no-code")
        val priv = pendingPriv ?: return fail("no-key")
        val pub = myPub ?: return fail("no-key")
        try {
            val input = DataInputStream(s.getInputStream())
            val output = DataOutputStream(s.getOutputStream())
            out = output
            val hello = JSONObject()
                .put("kind", "hello")
                .put("pub", SecCrypto.toB64(pub))
                .put("proof", codeProof(code, pub))
                .put("name", Build.MODEL ?: "Android")
            writePlain(output, hello)
            val peerHello = readPlain(input) ?: return fail("bad-hello")
            val peerPub = SecCrypto.fromB64(peerHello.optString("pub"))
            if (peerPub.size != 32) return fail("bad-peer-key")
            // الطرفان يتحققان من إثبات الرمز: ضيف برمز خاطئ يُرفض،
            // ومضيف منتحل لا يعرف الرمز المعروض يُرفض كذلك.
            val expected = codeProof(code, peerPub)
            val given = peerHello.optString("proof")
            if (!MessageDigest.isEqual(
                    SecCrypto.utf8(expected), SecCrypto.utf8(given))) {
                if (isHost && ++pairAttempts >= MAX_PAIR_ATTEMPTS) stop(ctx)
                return fail("bad-code")
            }
            if (isHost &&
                System.currentTimeMillis() - codeIssuedAt > CODE_TTL_MS) {
                return fail("code-expired")
            }
            peerName = peerHello.optString("name").take(64)
            val shared = SecCrypto.ecdh(priv, peerPub)
            val base = SecCrypto.deriveSessionKey(
                shared,
                SecCrypto.fingerprintOf(pub),
                SecCrypto.fingerprintOf(peerPub),
            )
            // ربط المفتاح بالرمز: من لا يعرفه لا يفك إطاراً واحداً.
            sessionKey = SecCrypto.hkdfSha256(
                base, SecCrypto.utf8("nexuslink-p2p-v1"),
                SecCrypto.utf8("p2p-session|$code"), 32,
            )
            shared.fill(0); base.fill(0); priv.fill(0); pendingPriv = null
            sendSeq = 0; recvSeq = 0
            if (isHost) {
                phase = "awaitingLocalApproval"
            } else {
                phase = "awaitingPeerApproval"
                sendSealed(JSONObject().put("kind", "join-request"))
            }
            readLoop(ctx, input)
        } catch (e: Exception) {
            fail("handshake-failed")
        }
    }

    private fun fail(error: String) {
        lastError = error
        stopSessionOnly()
        phase = "idle"
    }

    /** موافقة المضيف على الضيف الواصل. قبلها لا ملف ولا حافظة ولا تحكم. */
    fun approve(ctx: Context): Map<String, Any?> {
        if (phase != "awaitingLocalApproval") {
            return mapOf("ok" to false, "error" to "nothing-to-approve")
        }
        phase = "active"
        sessionStartedAt = System.currentTimeMillis()
        lastActivityAt = sessionStartedAt
        armExpiry(ctx)
        io.execute { sendSealed(JSONObject().put("kind", "approved")) }
        return status()
    }

    fun reject(ctx: Context): Map<String, Any?> {
        io.execute {
            try { sendSealed(JSONObject().put("kind", "rejected")) } catch (_: Exception) {}
        }
        stop(ctx)
        return status()
    }

    private fun armExpiry(ctx: Context) {
        expiryTimer?.let { main.removeCallbacks(it) }
        val timer = object : Runnable {
            override fun run() {
                if (phase != "active") return
                val now = System.currentTimeMillis()
                if (now - sessionStartedAt > SESSION_TTL_MS ||
                    now - lastActivityAt > IDLE_TTL_MS) {
                    lastError = "session-expired"
                    stop(ctx)
                    phase = "expired"
                    return
                }
                main.postDelayed(this, 30000)
            }
        }
        expiryTimer = timer
        main.postDelayed(timer, 30000)
    }

    private fun touch(): Boolean {
        if (phase != "active") return false
        val now = System.currentTimeMillis()
        if (now - sessionStartedAt > SESSION_TTL_MS ||
            now - lastActivityAt > IDLE_TTL_MS) {
            phase = "expired"
            return false
        }
        lastActivityAt = now
        return true
    }

    private fun writePlain(output: DataOutputStream, json: JSONObject) {
        val bytes = SecCrypto.utf8(json.toString())
        output.writeInt(bytes.size)
        output.write(bytes)
        output.flush()
    }

    private fun readPlain(input: DataInputStream): JSONObject? {
        val len = input.readInt()
        if (len <= 0 || len > MAX_FRAME_BYTES) return null
        val bytes = ByteArray(len)
        input.readFully(bytes)
        return JSONObject(String(bytes, Charsets.UTF_8))
    }

    @Synchronized
    private fun sendSealed(payload: JSONObject): Boolean {
        val key = sessionKey ?: return false
        val output = out ?: return false
        return try {
            val seq = ++sendSeq
            val sealed = SecCrypto.seal(
                key, SecCrypto.utf8(payload.toString()), seq, "p2p|frame")
            val frame = JSONObject()
                .put("seq", seq)
                .put("iv", SecCrypto.toB64(sealed.iv))
                .put("ct", SecCrypto.toB64(sealed.ct))
            writePlain(output, frame)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun readLoop(ctx: Context, input: DataInputStream) {
        var fileOut: java.io.FileOutputStream? = null
        var fileDigest: MessageDigest? = null
        var fileExpectedSha: String? = null
        var fileReceived = 0L
        var fileDeclared = 0L
        try {
            while (true) {
                val frame = readPlain(input) ?: break
                val key = sessionKey ?: break
                val seq = frame.optInt("seq", 0)
                val plain = try {
                    SecCrypto.open(
                        key, frame.optString("iv"), frame.optString("ct"),
                        seq, "p2p|frame", recvSeq)
                } catch (_: Exception) {
                    break // مفتاح خاطئ أو إعادة أو عبث: إغلاق، لا قبول جزئي
                }
                recvSeq = seq
                val msg = JSONObject(String(plain, Charsets.UTF_8))
                when (msg.optString("kind")) {
                    "join-request" -> { /* المضيف يقرر من الواجهة */ }
                    "approved" -> {
                        if (phase == "awaitingPeerApproval") {
                            phase = "active"
                            sessionStartedAt = System.currentTimeMillis()
                            lastActivityAt = sessionStartedAt
                            armExpiry(ctx)
                        }
                    }
                    "rejected" -> { lastError = "peer-rejected"; break }
                    "clip" -> {
                        if (!touch()) break
                        val text = msg.optString("text")
                        if (text.isNotEmpty() && text.length <= MAX_CLIP_CHARS) {
                            main.post {
                                val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE)
                                    as ClipboardManager
                                cm.setPrimaryClip(ClipData.newPlainText("NexusLink", text))
                            }
                        }
                    }
                    "control" -> {
                        if (!touch()) break
                        val action = msg.optString("action")
                        if (action in CONTROL_ACTIONS && allowControl()) {
                            NexusAccessibilityService.instance?.keyAction(action, seq)
                        }
                    }
                    "file-start" -> {
                        if (!touch()) break
                        val size = msg.optLong("size", 0)
                        if (size <= 0 || size > MAX_FILE_BYTES) break
                        val safeName = msg.optString("name")
                            .substringAfterLast('/').substringAfterLast('\\')
                            .take(128).ifEmpty { "file" }
                        val dir = File(ctx.getExternalFilesDir(null), "NexusLinkP2P")
                        dir.mkdirs()
                        fileOut = java.io.FileOutputStream(File(dir, safeName))
                        fileDigest = MessageDigest.getInstance("SHA-256")
                        fileExpectedSha = msg.optString("sha256")
                        fileReceived = 0
                        fileDeclared = size
                    }
                    "file-chunk" -> {
                        val sink = fileOut ?: break
                        val data = SecCrypto.fromB64(msg.optString("data"))
                        if (data.size > CHUNK_BYTES) break
                        fileReceived += data.size
                        if (fileReceived > fileDeclared ||
                            fileReceived > MAX_FILE_BYTES) break
                        sink.write(data)
                        fileDigest?.update(data)
                        lastActivityAt = System.currentTimeMillis()
                    }
                    "file-end" -> {
                        val sink = fileOut ?: break
                        sink.close(); fileOut = null
                        val sha = fileDigest?.digest()
                            ?.joinToString("") { "%02x".format(it) }
                        if (sha == null || sha != fileExpectedSha ||
                            fileReceived != fileDeclared) {
                            lastError = "file-integrity-failed"
                        }
                        fileDigest = null
                    }
                    else -> break // نوع مجهول: إغلاق
                }
            }
        } catch (_: Exception) {
            // انقطاع الطرف الآخر أو إغلاق محلي
        } finally {
            try { fileOut?.close() } catch (_: Exception) {}
            if (phase == "active" || phase.startsWith("awaiting")) {
                phase = "closed"
            }
            stopSessionOnly()
        }
    }

    private fun allowControl(): Boolean {
        val now = System.currentTimeMillis()
        if (now - controlWindowStart >= 60000) {
            controlWindowStart = now
            controlCount = 0
        }
        if (controlCount >= MAX_CONTROL_PER_MINUTE) return false
        controlCount++
        return true
    }

    /** إرسال حافظة نصية غير حساسة فقط — الحساس لا يُقرأ أصلاً (§136). */
    fun sendClipboard(ctx: Context): Map<String, Any?> {
        if (!touch()) return mapOf("ok" to false, "error" to "no-active-session")
        val text = ClipboardSensitivity.readTextIfNotSensitive(ctx)
            ?: return mapOf("ok" to false, "error" to "sensitive-or-empty")
        if (text.length > MAX_CLIP_CHARS) {
            return mapOf("ok" to false, "error" to "clipboard-too-large")
        }
        io.execute { sendSealed(JSONObject().put("kind", "clip").put("text", text)) }
        return mapOf("ok" to true)
    }

    fun sendControl(action: String): Map<String, Any?> {
        if (action !in CONTROL_ACTIONS) {
            return mapOf("ok" to false, "error" to "unknown-action")
        }
        if (!touch()) return mapOf("ok" to false, "error" to "no-active-session")
        io.execute {
            sendSealed(JSONObject().put("kind", "control").put("action", action))
        }
        return mapOf("ok" to true)
    }

    /** إرسال ملف مجزأ ببصمة SHA-256 يتحقق منها المستقبل قبل القبول. */
    fun sendFile(path: String): Map<String, Any?> {
        if (!touch()) return mapOf("ok" to false, "error" to "no-active-session")
        val file = File(path)
        if (!file.isFile) return mapOf("ok" to false, "error" to "file-not-found")
        if (file.length() <= 0 || file.length() > MAX_FILE_BYTES) {
            return mapOf("ok" to false, "error" to "file-too-large")
        }
        io.execute {
            val digest = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { input ->
                val buf = ByteArray(CHUNK_BYTES)
                while (true) {
                    val n = input.read(buf)
                    if (n <= 0) break
                    digest.update(buf, 0, n)
                }
            }
            val sha = digest.digest().joinToString("") { "%02x".format(it) }
            sendSealed(JSONObject()
                .put("kind", "file-start")
                .put("name", file.name)
                .put("size", file.length())
                .put("sha256", sha))
            file.inputStream().use { input ->
                val buf = ByteArray(CHUNK_BYTES)
                var idx = 0
                while (true) {
                    val n = input.read(buf)
                    if (n <= 0) break
                    sendSealed(JSONObject()
                        .put("kind", "file-chunk")
                        .put("idx", idx++)
                        .put("data", SecCrypto.toB64(buf.copyOf(n))))
                    lastActivityAt = System.currentTimeMillis()
                }
            }
            sendSealed(JSONObject().put("kind", "file-end"))
        }
        return mapOf("ok" to true)
    }

    fun status(): Map<String, Any?> = mapOf(
        "ok" to true,
        "phase" to phase,
        "error" to lastError,
        "peer" to peerName,
        "code" to hostCode,
        "qr" to hostQr,
        "peers" to peerList(),
    )

    private fun stopSessionOnly() {
        expiryTimer?.let { main.removeCallbacks(it) }
        expiryTimer = null
        try { socket?.close() } catch (_: Exception) {}
        try { server?.close() } catch (_: Exception) {}
        socket = null; server = null; out = null
        sessionKey?.fill(0); sessionKey = null
        pendingPriv?.fill(0); pendingPriv = null
        pendingCode = null
        sendSeq = 0; recvSeq = 0
    }

    /** إيقاف كامل: مقبس ومجموعة ومفاتيح ورمز. لا بقايا جلسة. */
    fun stop(ctx: Context) {
        stopSessionOnly()
        hostCode = null; hostQr = null; peerName = null
        try {
            manager?.removeGroup(channel, null)
        } catch (_: Exception) {}
        receiver?.let {
            try { ctx.unregisterReceiver(it) } catch (_: Exception) {}
        }
        receiver = null; manager = null; channel = null
        peers = emptyList()
        if (phase != "expired") phase = "idle"
    }
}
