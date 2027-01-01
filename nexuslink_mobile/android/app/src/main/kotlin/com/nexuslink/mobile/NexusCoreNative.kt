package com.nexuslink.mobile

import android.util.Log

/**
 * NexusCoreNative — جسر JNI إلى النواة المملوكة nexus-core (Rust، قرار D3-1 المرحلة ٣).
 *
 * تنفيذ NexusWire v1 واحد لكل المنصات: نفس الكود الذي يمر متجهات
 * spec/nexuswire/v1/vectors.json. المفتاح لا يغادر Rust؛ Kotlin يرى مقابض
 * (Long) وإطارات وبايتات صريحة فقط، ويحرر كل مقبض صراحة.
 *
 * إيقاف افتراضي: الوكيل ما زال على socket.io حتى إثبات جهازين. [available]
 * يكون false إن لم تُحزم libnexus_core.so، فلا انهيار ولا تغيير سلوك.
 *
 * receive يرجع `[status] ‖ header(26) ‖ plaintext`؛
 * status: 0 جديد · 1 مكرر · 2 أقدم من النافذة · 3 مرفوض · 4 مرفوض ويجب إغلاق الجلسة.
 */
object NexusCoreNative {
    const val STATUS_NEW = 0
    const val STATUS_DUPLICATE = 1
    const val STATUS_REPLAY_OLD = 2
    const val STATUS_REJECTED = 3
    const val STATUS_CLOSE = 4
    const val HEADER_BYTES = 26

    val available: Boolean by lazy {
        try {
            System.loadLibrary("nexus_core")
            protocolVersion() == 1
        } catch (t: Throwable) {
            Log.i("NexusCore", "nexus-core غير محزومة — البقاء على المسار الحالي: ${t.message}")
            false
        }
    }

    @JvmStatic external fun protocolVersion(): Int
    @JvmStatic external fun handshakeNew(): Long
    @JvmStatic external fun handshakePublic(h: Long): ByteArray?
    @JvmStatic external fun handshakeNonce(h: Long): ByteArray?
    @JvmStatic external fun handshakeFree(h: Long)
    /** يستهلك المصافحة دائمًا. يرجع مقبض الجلسة أو 0. */
    @JvmStatic external fun establish(h: Long, peerPub: ByteArray, peerNonce: ByteArray, isClient: Boolean, session: ByteArray): Long
    @JvmStatic external fun send(s: Long, type: Int, channel: Int, flags: Int, ack: Int, plaintext: ByteArray): ByteArray?
    /** إطار تحكم مختوم بلا رقم (join/leave/ack/ping). */
    @JvmStatic external fun sendControl(s: Long, type: Int, channel: Int, ack: Int, plaintext: ByteArray): ByteArray?
    @JvmStatic external fun receive(s: Long, raw: ByteArray): ByteArray?
    @JvmStatic external fun noteAckSent(s: Long, channel: Int, seq: Int)
    @JvmStatic external fun resumeProof(s: Long, nonce: ByteArray): ByteArray?
    @JvmStatic external fun endpointFree(s: Long)
    @JvmStatic external fun encodeMsg(event: String, argsJson: String): ByteArray?
    @JvmStatic external fun decodeMsg(payload: ByteArray): String?
}
