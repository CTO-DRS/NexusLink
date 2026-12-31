package com.nexuslink.mobile

import io.socket.client.Ack
import io.socket.client.IO
import io.socket.client.Socket
import io.socket.emitter.Emitter
import org.json.JSONArray
import org.json.JSONObject

/**
 * UnifiedChannel — عميل القناة الموحدة في خدمة الوكيل (عقد §46).
 *
 * قبلها: الخدمة تفتح سوكِت socket.io لكل جسر عبر البوابة
 * (?XTransformPort=3003/3005/3006/3007/3009). الآن في وضع gateway:
 * اتصال خارجي واحد مشترك إلى ?XTransformPort=3012 وقنوات منطقية مسماة
 * (chan:join ثم chan:msg {channel,event,args}) — مرآة عميل الواجهة
 * وعميل Dart. وضع direct يبقى على مسار الجسر القديم حرفيًا: 3012 خلف
 * البوابة على loopback ولا يُبلغ مباشرة من الشبكة.
 * الأمان لا يتغير: رمز الاقتران على البوابة كما هو، وحمولات security
 * المشفرة E2E تمر مغلفة فقط — لا فك ولا إعادة كتابة لمحتواها هنا،
 * ودلالات IP والحجب تفرضها البوابة والخادم عند join كما في §46.
 */

/** اسم القناة المنطقية لمنفذ جسر — مرآة سجل الخادم (unified-channel-core). */
internal fun channelNameForPort(bridgePort: Int): String? = when (bridgePort) {
    3003 -> "comms"
    3004 -> "remote"
    3005 -> "media"
    3006 -> "guard"
    3007 -> "prod"
    3008 -> "automation"
    3009 -> "security"
    else -> null
}

internal const val UNIFIED_PORT = 3012

/** واجهة سوكِت قناة واحدة — نفس سطح Socket الذي تستعمله الخدمة. */
internal interface ChanSocket {
    fun on(event: String, listener: Emitter.Listener): ChanSocket
    fun emit(event: String, vararg args: Any?): ChanSocket
    fun connected(): Boolean
    fun connect(): ChanSocket
    fun disconnect(): ChanSocket
    fun off(): ChanSocket
}

/**
 * فتح قناة جسر: gateway → القناة الموحدة 3012، direct → الجسر القديم حرفيًا.
 * [host]/[port] نقطة نهاية البوابة في gateway، وفي direct يُتصل بمنفذ الجسر.
 */
internal fun chanSocket(
    host: String,
    port: Int,
    mode: String,
    bridgePort: Int,
    pairToken: String,
): ChanSocket {
    val name = channelNameForPort(bridgePort)
    if (mode == "gateway" && name != null) {
        return UnifiedChanSocket(UnifiedTransport.acquire(host, port, pairToken), name)
    }
    return DirectChanSocket(host, bridgePort)
}

private fun socketOptions(query: String?): IO.Options {
    val opts = IO.Options()
    opts.reconnection = true
    opts.reconnectionDelay = 2_000
    opts.reconnectionDelayMax = 15_000
    opts.timeout = 10_000
    if (query != null) opts.query = query
    return opts
}

/** مسار direct القديم كما هو: اتصال socket.io مباشر بمنفذ الجسر. */
private class DirectChanSocket(host: String, bridgePort: Int) : ChanSocket {
    private val socket: Socket = IO.socket("http://$host:$bridgePort", socketOptions(null))

    override fun on(event: String, listener: Emitter.Listener): ChanSocket {
        socket.on(event, listener); return this
    }

    override fun emit(event: String, vararg args: Any?): ChanSocket {
        socket.emit(event, *args); return this
    }

    override fun connected(): Boolean = socket.connected()
    override fun connect(): ChanSocket { socket.connect(); return this }
    override fun disconnect(): ChanSocket { socket.disconnect(); return this }
    override fun off(): ChanSocket { socket.off(); return this }
}

/**
 * النقل المشترك الواحد لكل نقطة نهاية بوابة داخل عملية الخدمة.
 * واجهة Flutter تحمل نقلها المشترك الخاص بها — اتصالان خارجيان للهاتف
 * كله بدل اتصال لكل جسر في كل عملية.
 */
internal class UnifiedTransport private constructor(
    private val key: String,
    host: String,
    port: Int,
    pairToken: String,
) {
    companion object {
        private val pool = HashMap<String, UnifiedTransport>()

        @Synchronized
        fun acquire(host: String, port: Int, pairToken: String): UnifiedTransport {
            // المفتاح في الذاكرة فقط ولا يُسجَّل — الرمز جزء منه كي لا يختلط اقترانان.
            val key = "$host:$port:$pairToken"
            return pool.getOrPut(key) { UnifiedTransport(key, host, port, pairToken) }
        }
    }

    private val socket: Socket = IO.socket(
        "http://$host:$port",
        socketOptions(AgentServicePrefs.gatewayQuery(UNIFIED_PORT, pairToken)),
    )
    private val facades = HashMap<String, MutableSet<UnifiedChanSocket>>()
    private val joined = HashSet<String>()
    private val retryCount = HashMap<String, Int>()
    @Volatile private var transportUp = false
    private val retryHandler = android.os.Handler(android.os.Looper.getMainLooper())

    init {
        socket.on(Socket.EVENT_CONNECT) {
            transportUp = true
            val channels = synchronized(this) { facades.keys.toList() }
            for (channel in channels) join(channel)
        }
        socket.on(Socket.EVENT_DISCONNECT) {
            transportUp = false
            val all: List<UnifiedChanSocket>
            synchronized(this) {
                joined.clear()
                all = facades.values.flatten()
            }
            for (f in all) f.onTransportDown()
        }
        socket.on(Socket.EVENT_CONNECT_ERROR) { args ->
            val all = synchronized(this) { facades.values.flatten() }
            for (f in all) f.dispatch(Socket.EVENT_CONNECT_ERROR, args)
        }
        socket.on("chan:msg") { args ->
            val env = args.firstOrNull() as? JSONObject ?: return@on
            val channel = env.optString("channel")
            val event = env.optString("event")
            if (channel.isEmpty() || event.isEmpty() || event.startsWith("chan:")) return@on
            val arr = env.optJSONArray("args") ?: JSONArray()
            val payload = Array<Any?>(arr.length()) { i -> arr.opt(i) }
            val targets = synchronized(this) { facades[channel]?.toList() } ?: return@on
            for (f in targets) f.dispatch(event, payload)
        }
        socket.on("chan:closed") { args ->
            val channel = (args.firstOrNull() as? JSONObject)?.optString("channel") ?: return@on
            if (channel.isNotEmpty()) onChannelClosed(channel)
        }
        // chan:error للعلم فقط — إعادة المحاولة يقودها ack فاشل عند join أو
        // chan:closed، كي لا تتضاعف المحاولات.
        socket.connect()
    }

    @Synchronized
    fun attach(facade: UnifiedChanSocket) {
        val set = facades.getOrPut(facade.channel) { mutableSetOf() }
        val first = set.isEmpty()
        set.add(facade)
        if (transportUp && first) join(facade.channel)
        if (joined.contains(facade.channel)) facade.onJoined()
    }

    @Synchronized
    fun detach(facade: UnifiedChanSocket) {
        val set = facades[facade.channel] ?: return
        set.remove(facade)
        if (set.isNotEmpty()) return
        facades.remove(facade.channel)
        retryCount.remove(facade.channel)
        if (joined.remove(facade.channel)) {
            try {
                socket.emit("chan:leave", JSONObject().put("channel", facade.channel))
            } catch (_: Exception) {
            }
        }
        if (facades.isEmpty()) {
            synchronized(Companion) { pool.remove(key) }
            try {
                socket.off()
                socket.disconnect()
            } catch (_: Exception) {
            }
        }
    }

    private fun join(channel: String) {
        synchronized(this) {
            if (!transportUp || joined.contains(channel) || !facades.containsKey(channel)) return
        }
        try {
            socket.emit(
                "chan:join",
                JSONObject().put("channel", channel),
                Ack { res ->
                    val ok = (res.firstOrNull() as? JSONObject)?.optBoolean("ok") == true
                    if (ok) {
                        val targets: List<UnifiedChanSocket>
                        synchronized(this) {
                            joined.add(channel)
                            retryCount.remove(channel)
                            targets = facades[channel]?.toList() ?: emptyList()
                        }
                        for (f in targets) f.onJoined()
                    } else {
                        // محجوب سياسة أو جسر لا يُبلغ: لا connect وهمي —
                        // إعادة انضمام بتراجع كما في عميل الويب.
                        scheduleRetry(channel)
                    }
                },
            )
        } catch (_: Exception) {
            scheduleRetry(channel)
        }
    }

    private fun onChannelClosed(channel: String) {
        val targets: List<UnifiedChanSocket>
        synchronized(this) {
            if (!joined.remove(channel)) return
            targets = facades[channel]?.toList() ?: emptyList()
        }
        for (f in targets) f.onTransportDown()
        scheduleRetry(channel)
    }

    private fun scheduleRetry(channel: String) {
        val count: Int
        synchronized(this) {
            if (!facades.containsKey(channel)) return
            count = (retryCount[channel] ?: 0) + 1
            retryCount[channel] = count
        }
        if (count > 30) return // سقف مرآة عميل الويب — النقل نفسه يعيد الاتصال
        retryHandler.postDelayed({ join(channel) }, 1_200)
    }

    @Synchronized
    fun isJoined(channel: String): Boolean = joined.contains(channel)

    fun send(channel: String, event: String, args: Array<out Any?>) {
        if (event.isEmpty() || event.length > 128 || event.startsWith("chan:")) return
        val arr = JSONArray()
        for (a in args) arr.put(a ?: JSONObject.NULL)
        val env = JSONObject().put("channel", channel).put("event", event).put("args", arr)
        // ack أخير كما في socket.io: يُمرَّر مغلفًا ويرد الخادم بنتيجته.
        val ack = args.lastOrNull() as? Ack
        if (ack != null) {
            val trimmed = JSONArray()
            for (i in 0 until args.size - 1) trimmed.put(args[i] ?: JSONObject.NULL)
            env.put("args", trimmed)
            socket.emit("chan:msg", env, ack)
        } else {
            socket.emit("chan:msg", env)
        }
    }

    fun ensureUp() {
        if (!transportUp) {
            try {
                socket.connect()
            } catch (_: Exception) {
            }
        }
    }
}

/**
 * واجهة قناة منطقية واحدة فوق النقل المشترك — سجل معالجاتها مستقل،
 * فتنظيف قناة لا يقتل معالجات قناة أخرى، وoff() لا تمس النقل المشترك.
 */
internal class UnifiedChanSocket(
    private val transport: UnifiedTransport,
    val channel: String,
) : ChanSocket {
    private val handlers = HashMap<String, MutableList<Emitter.Listener>>()
    private val queue = ArrayDeque<Pair<String, Array<out Any?>>>()
    @Volatile private var ready = false
    @Volatile private var attached = false
    @Volatile private var disposed = false

    override fun on(event: String, listener: Emitter.Listener): ChanSocket {
        synchronized(handlers) { handlers.getOrPut(event) { mutableListOf() }.add(listener) }
        if (event == Socket.EVENT_CONNECT && connected()) {
            // معالج سُجّل بعد الجاهزية يُستدعى فورًا — مرآة عميل الويب.
            listener.call()
        }
        return this
    }

    override fun emit(event: String, vararg args: Any?): ChanSocket {
        if (!connected()) {
            synchronized(queue) {
                if (queue.size < 512) queue.addLast(event to args)
            }
            return this
        }
        transport.send(channel, event, args)
        return this
    }

    override fun connected(): Boolean = ready && transport.isJoined(channel)

    override fun connect(): ChanSocket {
        if (disposed) return this
        if (!attached) {
            attached = true
            transport.attach(this)
        }
        transport.ensureUp()
        return this
    }

    override fun disconnect(): ChanSocket {
        if (disposed) return this
        disposed = true
        ready = false
        if (attached) {
            attached = false
            transport.detach(this)
        }
        return this
    }

    override fun off(): ChanSocket {
        synchronized(handlers) { handlers.clear() }
        return this
    }

    internal fun onJoined() {
        if (disposed) return
        val wasReady = ready
        ready = true
        while (true) {
            val item = synchronized(queue) { if (queue.isEmpty()) null else queue.removeFirst() } ?: break
            transport.send(channel, item.first, item.second)
        }
        if (!wasReady) dispatch(Socket.EVENT_CONNECT, emptyArray())
    }

    internal fun onTransportDown() {
        if (disposed || !ready) return
        ready = false
        dispatch(Socket.EVENT_DISCONNECT, emptyArray())
    }

    internal fun dispatch(event: String, args: Array<Any?>) {
        if (disposed) return
        val targets = synchronized(handlers) { handlers[event]?.toList() } ?: return
        for (listener in targets) listener.call(*args)
    }
}
