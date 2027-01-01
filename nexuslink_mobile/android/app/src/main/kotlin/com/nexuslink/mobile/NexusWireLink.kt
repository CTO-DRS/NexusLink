package com.nexuslink.mobile

import android.content.Context
import android.util.Base64
import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONArray
import org.json.JSONObject
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * NexusWireLink — رابط الوكيل إلى خادم NexusWire (§52) فوق النواة المملوكة nexus-core.
 *
 * D3-1 المرحلة ٤أ: كل ما على السلك (مصافحة X25519/HKDF، ختم AES-256-GCM، seq/ack،
 * نافذة التكرار، إثبات الاستئناف) تنفذه Rust عبر [NexusCoreNative]؛ Kotlin ينقل بايتات فقط.
 * نفس المسار مُثبت على المضيف ضد خادم TS الحقيقي (scripts/nexus-core-interop.mjs).
 *
 * إيقاف افتراضي مزدوج: مفتاح [KEY_ENABLED] في تفضيلات الوكيل (false) و[NexusCoreNative.available].
 * مسارات socket.io الحالية لا تُمس؛ الرابط يعمل بجانبها حتى قياس جهازين (docs/device-measure.md).
 */
class NexusWireLink(
    private val host: String,
    private val port: Int,
    private val pairToken: String,
    private val onEvent: (channel: String, event: String, args: JSONArray) -> Unit = { _, _, _ -> },
    private val onState: (String) -> Unit = {},
) {
    companion object {
        const val KEY_ENABLED = "nexusCoreWire"
        const val WIRE_PORT = 3017
        private const val TAG = "NexusWireLink"
        private const val HELLO = 1; private const val WELCOME = 2; private const val MSG = 4
        private const val ACK = 5; private const val ERROR = 8
        private const val JOIN = 10; private const val JOINED = 11
        private val CHANNELS = mapOf("comms" to 1, "remote" to 2, "media" to 3, "guard" to 4,
            "prod" to 5, "automation" to 6, "security" to 7)

        /** آخر حالة للرابط (للعرض في الإعدادات فقط، لا محتوى). */
        @Volatile var lastState: String = "off"

        fun setEnabled(ctx: Context, on: Boolean) {
            ctx.getSharedPreferences(AgentServicePrefs.PREFS, Context.MODE_PRIVATE)
                .edit().putBoolean(KEY_ENABLED, on).apply()
            if (!on) lastState = "off"
        }

        fun enabled(ctx: Context): Boolean =
            ctx.getSharedPreferences(AgentServicePrefs.PREFS, Context.MODE_PRIVATE)
                .getBoolean(KEY_ENABLED, false) && NexusCoreNative.available
    }

    private fun state(s: String) { lastState = s; onState(s) }

    private val client = OkHttpClient.Builder().pingInterval(20, TimeUnit.SECONDS).build()
    @Volatile private var ws: WebSocket? = null
    @Volatile private var endpoint = 0L
    @Volatile private var handshake = 0L
    private val joined = ConcurrentHashMap.newKeySet<String>()
    private val pendingAcks = ConcurrentHashMap<Int, (JSONArray) -> Unit>()
    private val lastSeq = AtomicInteger(0)

    fun connect() {
        if (!NexusCoreNative.available) { state("core-unavailable"); return }
        val url = "ws://$host:$port/?" + AgentServicePrefs.gatewayQuery(WIRE_PORT, pairToken)
        ws = client.newWebSocket(Request.Builder().url(url).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) = sendHello(webSocket)
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) = onFrame(bytes.toByteArray())
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                Log.w(TAG, "فشل الرابط: ${t.message}"); state("failed"); release()
            }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { state("closed"); release() }
        })
    }

    private fun header(type: Int, len: Int): ByteArray = ByteBuffer.allocate(26).apply {
        put(0x4e); put(0x57); put(1); put(type.toByte()); put(0); put(0)
        putInt(0); putInt(0); put(ByteArray(8)); putInt(len)
    }.array()

    private fun sendHello(w: WebSocket) {
        val h = NexusCoreNative.handshakeNew()
        handshake = h
        val body = JSONObject()
            .put("pub", Base64.encodeToString(NexusCoreNative.handshakePublic(h), Base64.NO_WRAP))
            .put("nonce", Base64.encodeToString(NexusCoreNative.handshakeNonce(h), Base64.NO_WRAP))
            .toString().toByteArray(Charsets.UTF_8)
        w.send((header(HELLO, body.size) + body).let { ByteString.of(*it) })
    }

    private fun onFrame(raw: ByteArray) {
        if (raw.size < 26) return
        if (endpoint == 0L) {
            if (raw[3].toInt() != WELCOME) { state("rejected"); close(); return }
            val j = JSONObject(String(raw, 26, raw.size - 26, Charsets.UTF_8))
            val sid = j.getString("session").chunked(2).map { it.toInt(16).toByte() }.toByteArray()
            val ep = NexusCoreNative.establish(handshake,
                Base64.decode(j.getString("pub"), Base64.NO_WRAP),
                Base64.decode(j.getString("nonce"), Base64.NO_WRAP), true, sid)
            handshake = 0L // استُهلكت داخل Rust
            if (ep == 0L) { state("handshake-failed"); close(); return }
            endpoint = ep
            state("connected")
            return
        }
        val r = NexusCoreNative.receive(endpoint, raw) ?: return
        when (r[0].toInt()) {
            NexusCoreNative.STATUS_CLOSE -> { state("tamper-close"); close(); return }
            NexusCoreNative.STATUS_NEW -> Unit
            else -> return // مكرر/قديم/مرفوض: لا تنفيذ
        }
        val type = r[4].toInt(); val channelId = r[5].toInt() and 0xff
        val seq = ByteBuffer.wrap(r, 7, 4).int
        val payload = r.copyOfRange(1 + NexusCoreNative.HEADER_BYTES, r.size)
        when (type) {
            JOINED -> JSONObject(String(payload, Charsets.UTF_8)).optString("channel").let { if (it.isNotEmpty()) joined.add(it) }
            ERROR -> Log.w(TAG, "خطأ من الخادم: ${String(payload, Charsets.UTF_8)}")
            MSG -> {
                if (seq > 0) { // ack تراكمي فوري للنقل
                    ws?.send(NexusCoreNative.sendControl(endpoint, ACK, channelId, seq, ByteArray(0))!!.let { ByteString.of(*it) })
                    NexusCoreNative.noteAckSent(endpoint, channelId, seq)
                }
                val m = NexusCoreNative.decodeMsg(payload)?.let(::JSONObject) ?: return
                val args = m.getJSONArray("args")
                if (m.getString("event") == "\$ack") {
                    pendingAcks.remove(args.optInt(0))?.invoke(args.optJSONArray(1) ?: JSONArray())
                } else {
                    val name = CHANNELS.entries.firstOrNull { it.value == channelId }?.key ?: return
                    onEvent(name, m.getString("event"), args)
                }
            }
        }
    }

    fun join(channel: String): Boolean {
        val ep = endpoint; val w = ws ?: return false
        if (ep == 0L || channel !in CHANNELS) return false
        val f = NexusCoreNative.sendControl(ep, JOIN, 0, 0, JSONObject().put("channel", channel).toString().toByteArray()) ?: return false
        return w.send(f.let { ByteString.of(*it) })
    }

    /** emit بقناة منضمة؛ onAck (اختياري) يستقبل رد التطبيق ($ack). */
    fun emit(channel: String, event: String, args: JSONArray, onAck: ((JSONArray) -> Unit)? = null): Boolean {
        val ep = endpoint; val w = ws ?: return false
        val id = CHANNELS[channel] ?: return false
        if (ep == 0L || channel !in joined) return false
        val body = NexusCoreNative.encodeMsg(event, args.toString()) ?: return false
        val frame = NexusCoreNative.send(ep, MSG, id, if (onAck != null) 1 else 0, 0, body) ?: return false
        val seq = ByteBuffer.wrap(frame, 6, 4).int
        lastSeq.set(seq)
        if (onAck != null) pendingAcks[seq] = onAck
        return w.send(frame.let { ByteString.of(*it) })
    }

    fun isJoined(channel: String) = channel in joined

    fun close() {
        try { ws?.close(1000, "bye") } catch (_: Exception) {}
        release()
    }

    @Synchronized private fun release() {
        if (endpoint != 0L) { NexusCoreNative.endpointFree(endpoint); endpoint = 0L }
        if (handshake != 0L) { NexusCoreNative.handshakeFree(handshake); handshake = 0L }
        joined.clear(); pendingAcks.clear(); ws = null
    }
}
