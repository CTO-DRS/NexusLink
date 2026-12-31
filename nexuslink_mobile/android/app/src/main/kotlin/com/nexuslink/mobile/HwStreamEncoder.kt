package com.nexuslink.mobile

import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.projection.MediaProjection
import android.os.Build
import android.util.Base64
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.nio.ByteBuffer
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlin.concurrent.thread

/**
 * بث شاشة عتادي منخفض التأخير (عقد §47) — خلف إيقاف افتراضي، لا يبدأ
 * إلا بأمر صريح من الواجهة بعد موافقة MediaProjection وخدمة أمامية.
 * MediaCodec سطح إدخال H.264/HEVC ← VirtualDisplay ← تجزئة UDP
 * (رأس 36B مرآة hw_stream_core.rs) مع تشفير حمولة AES-256-GCM بمفتاح
 * جلسة يمرره المستدعي من قناة الأمان. صوت النظام اختياري عبر
 * AudioPlaybackCapture (API 29+) مشفر AAC. لا ادعاء زمن/إطارات:
 * القياس على جهاز لم يحدث بعد.
 */
class HwStreamEncoder(
    private val projection: MediaProjection,
    private val host: String,
    private val port: Int,
    private val sessionKey: ByteArray, // 8B
    private val encKey: ByteArray,     // 32B AES-256
    private val width: Int,
    private val height: Int,
    private val fps: Int,
    private val bitrate: Int,
    private val hevc: Boolean,
    private val audio: Boolean,
    // §48: شاشة افتراضية لكل تطبيق بدل مرآة الشاشة الكاملة — المصنع
    // يبنيها على سطح المشفر نفسه؛ غيابه = مرآة MediaProjection كما كان.
    private val displayFactory: ((android.view.Surface) -> VirtualDisplay?)? = null,
) {
    @Volatile private var running = false
    private var codec: MediaCodec? = null
    private var display: VirtualDisplay? = null
    private var socket: DatagramSocket? = null
    private var frameId = 0
    private var audioRecord: AudioRecord? = null
    private var audioCodec: MediaCodec? = null

    val isRunning: Boolean get() = running
    val displayId: Int get() = display?.display?.displayId ?: -1

    fun start(): Boolean {
        if (running || sessionKey.size != 8 || encKey.size != 32) return false
        val mime = if (hevc) MediaFormat.MIMETYPE_VIDEO_HEVC
                   else MediaFormat.MIMETYPE_VIDEO_AVC
        val format = MediaFormat.createVideoFormat(mime, width, height).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT,
                MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
            setInteger(MediaFormat.KEY_FRAME_RATE, fps)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2)
            // تأخير منخفض: بلا B-frames وبلا تخزين مؤقت عند المشفر
            if (Build.VERSION.SDK_INT >= 29) {
                setInteger(MediaFormat.KEY_LATENCY, 0)
                setInteger(MediaFormat.KEY_PRIORITY, 0)
            }
            if (Build.VERSION.SDK_INT >= 31) {
                setInteger(MediaFormat.KEY_MAX_B_FRAMES, 0)
            }
        }
        val c = try { MediaCodec.createEncoderByType(mime) } catch (_: Exception) { return false }
        try {
            c.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            val surface = c.createInputSurface()
            c.start()
            socket = DatagramSocket()
            display = displayFactory?.invoke(surface) ?: projection.createVirtualDisplay(
                "nexuslink-hw", width, height, 320, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                surface, null, null,
            ) ?: run { c.stop(); c.release(); return false }
            codec = c
            running = true
            thread(name = "hw-stream-video", isDaemon = true) { drainVideo(c) }
            if (audio && Build.VERSION.SDK_INT >= 29) startAudio()
            return true
        } catch (_: Exception) {
            stop()
            return false
        }
    }

    private fun drainVideo(c: MediaCodec) {
        val info = MediaCodec.BufferInfo()
        val codecId = if (hevc) 2 else 1
        while (running) {
            val idx = try { c.dequeueOutputBuffer(info, 10_000) } catch (_: Exception) { break }
            if (idx < 0) continue
            val buf = c.getOutputBuffer(idx)
            if (buf != null && info.size > 0) {
                buf.position(info.offset); buf.limit(info.offset + info.size)
                val data = ByteArray(info.size); buf.get(data)
                var flags = 0
                if (info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0) flags = flags or 0x01
                if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) flags = flags or 0x02
                sendFrame(codecId, flags, info.presentationTimeUs, data)
            }
            try { c.releaseOutputBuffer(idx, false) } catch (_: Exception) { break }
        }
    }

    /** صوت النظام الداخلي AAC — يحتاج إذن تسجيل وموافقة الإسقاط نفسها. */
    private fun startAudio() {
        try {
            val config = AudioPlaybackCaptureConfiguration.Builder(projection)
                .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                .addMatchingUsage(AudioAttributes.USAGE_GAME)
                .build()
            val fmt = AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(48_000)
                .setChannelMask(AudioFormat.CHANNEL_IN_STEREO)
                .build()
            val min = AudioRecord.getMinBufferSize(48_000,
                AudioFormat.CHANNEL_IN_STEREO, AudioFormat.ENCODING_PCM_16BIT)
            val rec = AudioRecord.Builder()
                .setAudioFormat(fmt)
                .setBufferSizeInBytes(maxOf(min, 16_384))
                .setAudioPlaybackCaptureConfig(config)
                .build()
            val ac = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
            ac.configure(MediaFormat.createAudioFormat(
                MediaFormat.MIMETYPE_AUDIO_AAC, 48_000, 2).apply {
                setInteger(MediaFormat.KEY_AAC_PROFILE,
                    MediaCodecInfo.CodecProfileLevel.AACObjectLC)
                setInteger(MediaFormat.KEY_BIT_RATE, 128_000)
                setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16_384)
            }, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            ac.start(); rec.startRecording()
            audioRecord = rec; audioCodec = ac
            thread(name = "hw-stream-audio", isDaemon = true) { pumpAudio(rec, ac) }
        } catch (_: Exception) {
            // الصوت اختياري: فشله لا يقتل الفيديو، ويظهر غيابه في الإحصاء
        }
    }

    private fun pumpAudio(rec: AudioRecord, ac: MediaCodec) {
        val pcm = ByteArray(4096)
        val info = MediaCodec.BufferInfo()
        while (running) {
            val n = try { rec.read(pcm, 0, pcm.size) } catch (_: Exception) { break }
            if (n <= 0) continue
            val inIdx = ac.dequeueInputBuffer(10_000)
            if (inIdx >= 0) {
                val inBuf = ac.getInputBuffer(inIdx)!!
                inBuf.clear(); inBuf.put(pcm, 0, n)
                ac.queueInputBuffer(inIdx, 0, n, System.nanoTime() / 1000, 0)
            }
            var outIdx = ac.dequeueOutputBuffer(info, 0)
            while (outIdx >= 0) {
                val outBuf = ac.getOutputBuffer(outIdx)
                if (outBuf != null && info.size > 0) {
                    outBuf.position(info.offset); outBuf.limit(info.offset + info.size)
                    val data = ByteArray(info.size); outBuf.get(data)
                    sendFrame(3, 0x04, info.presentationTimeUs, data)
                }
                ac.releaseOutputBuffer(outIdx, false)
                outIdx = ac.dequeueOutputBuffer(info, 0)
            }
        }
    }

    /**
     * تشفير ثم تجزئة: كل قطعة AES-256-GCM بـ IV مشتق من
     * (frameId, chunkIdx) — لا إعادة استخدام IV تحت المفتاح نفسه ما
     * دام frameId لا يلتف داخل الجلسة. AAD = الرأس قبل الحمولة.
     */
    @Synchronized
    private fun sendFrame(codecId: Int, flags: Int, ptsUs: Long, data: ByteArray) {
        val sock = socket ?: return
        val id = frameId++
        val plainChunk = 1100 - 16 // وسم GCM
        val count = (data.size + plainChunk - 1) / plainChunk
        if (count == 0 || count > 4096) return
        val addr = try { InetAddress.getByName(host) } catch (_: Exception) { return }
        val captureTs = (System.currentTimeMillis() and 0xFFFFFFFFL).toInt()
        for (i in 0 until count) {
            val start = i * plainChunk
            val len = minOf(plainChunk, data.size - start)
            val header = ByteBuffer.allocate(36)
            header.putShort(0x4E48); header.put(1); header.put(codecId.toByte())
            header.put(flags.toByte()); header.put(0)
            header.putInt(id); header.putShort(i.toShort()); header.putShort(count.toShort())
            header.putLong(ptsUs); header.putInt(captureTs)
            header.putShort((len + 16).toShort()); header.put(sessionKey)
            val iv = ByteBuffer.allocate(12).putInt(id).putShort(i.toShort())
                .put(sessionKey, 0, 6).array()
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(encKey, "AES"),
                GCMParameterSpec(128, iv))
            cipher.updateAAD(header.array())
            val ct = cipher.doFinal(data, start, len)
            val packet = header.array() + ct
            try {
                sock.send(DatagramPacket(packet, packet.size, addr, port))
            } catch (_: Exception) {
                return
            }
        }
    }

    fun stop() {
        running = false
        try { display?.release() } catch (_: Exception) {}
        try { audioRecord?.stop(); audioRecord?.release() } catch (_: Exception) {}
        try { audioCodec?.stop(); audioCodec?.release() } catch (_: Exception) {}
        try { codec?.stop(); codec?.release() } catch (_: Exception) {}
        try { socket?.close() } catch (_: Exception) {}
        display = null; codec = null; socket = null
        audioRecord = null; audioCodec = null
    }

    companion object {
        fun b64(s: String): ByteArray = Base64.decode(s, Base64.NO_WRAP)
    }
}
