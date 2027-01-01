package com.nexuslink.mobile

import android.Manifest
import android.app.PendingIntent
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.ParcelUuid
import androidx.core.content.ContextCompat
import java.security.MessageDigest
import java.util.UUID
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * §50 — منارة BLE لإيقاظ الهاتف وإعادة الاتصال في Doze.
 *
 * إيقاف افتراضي: لا مسح ولا إذن بلوتوث قبل موافقة صريحة في الإعدادات.
 * سطح المكتب يعلن خدمة BLE بمعرّف دوّار مشتق HMAC من رمز الاقتران
 * المشترك وحقبة 15 دقيقة؛ لا هوية ولا اسم ولا موقع في الإعلان.
 * المسح بـ PendingIntent فيوقظ النظام التطبيق عند مطابقة مرشح الخدمة
 * حتى في Doze، ثم يتحقق المستقبل من المعرّف الدوّار قبل أي إعادة اتصال:
 * منارة غريبة أو معاد تشغيلها من حقبة قديمة تُرفض ولا توقظ الوكيل.
 * حدود: مسح منخفض الطاقة، تهدئة 5 دقائق، وسقف 12 إيقاظاً في الساعة.
 */
object BleBeacon {
    private const val PREFS = "nexus_ble_beacon"
    private const val KEY_ENABLED = "enabled"
    private const val KEY_LAST_WAKE = "lastWakeMs"
    private const val KEY_WAKE_WINDOW = "wakeWindowStartMs"
    private const val KEY_WAKE_COUNT = "wakeCount"
    const val ACTION_WAKE = "com.nexuslink.mobile.BLE_WAKE"
    val SERVICE_UUID: UUID = UUID.fromString("6e657875-7300-4000-8000-6e6578757301")
    const val EPOCH_MS = 15 * 60 * 1000L
    const val COOLDOWN_MS = 5 * 60 * 1000L
    const val MAX_WAKES_PER_HOUR = 12
    const val PAYLOAD_BYTES = 13 // v(1) + epoch BE u32(4) + rotating id(8)

    fun enabled(ctx: Context): Boolean =
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_ENABLED, false)

    fun setEnabled(ctx: Context, on: Boolean) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean(KEY_ENABLED, on).apply()
        if (on) startScan(ctx) else stopScan(ctx)
    }

    fun hasScanPermission(ctx: Context): Boolean =
        Build.VERSION.SDK_INT < 31 ||
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.BLUETOOTH_SCAN) ==
            PackageManager.PERMISSION_GRANTED

    fun epochOf(nowMs: Long): Long = nowMs / EPOCH_MS

    /** المعرّف الدوّار: HMAC-SHA256(رمز الاقتران، نطاق+حقبة) أول 8 بايت. */
    fun rotatingId(pairToken: String, epoch: Long): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(pairToken.toByteArray(Charsets.UTF_8), "HmacSHA256"))
        return mac.doFinal("nexuslink-ble-v1:$epoch".toByteArray(Charsets.UTF_8)).copyOf(8)
    }

    /** حمولة إعلان سطح المكتب — مرآة ble-beacon-core.ts حرفياً. */
    fun buildPayload(pairToken: String, nowMs: Long): ByteArray {
        val epoch = epochOf(nowMs)
        val out = ByteArray(PAYLOAD_BYTES)
        out[0] = 1
        for (i in 0..3) out[1 + i] = (epoch shr (24 - 8 * i)).toByte()
        rotatingId(pairToken, epoch).copyInto(out, 5)
        return out
    }

    /**
     * تحقق صارم: شكل وحقبة حالية ±1 ومعرّف مطابق بمقارنة ثابتة الزمن.
     * الغريب والمعاد من حقبة أقدم والفاسد كلها false.
     */
    fun verify(payload: ByteArray?, pairToken: String, nowMs: Long): Boolean {
        if (payload == null || payload.size != PAYLOAD_BYTES || payload[0] != 1.toByte()) return false
        if (pairToken.length < 16) return false
        var epoch = 0L
        for (i in 0..3) epoch = (epoch shl 8) or (payload[1 + i].toLong() and 0xff)
        val nowEpoch = epochOf(nowMs)
        if (epoch < nowEpoch - 1 || epoch > nowEpoch + 1) return false
        val expected = rotatingId(pairToken, epoch)
        return MessageDigest.isEqual(expected, payload.copyOfRange(5, PAYLOAD_BYTES))
    }

    /** بوابة حدود الإيقاظ: تهدئة وسقف ساعي، تُسجَّل عند القبول فقط. */
    fun tryAcquireWake(ctx: Context, nowMs: Long): Boolean {
        val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (nowMs - p.getLong(KEY_LAST_WAKE, 0) < COOLDOWN_MS) return false
        var window = p.getLong(KEY_WAKE_WINDOW, 0)
        var count = p.getInt(KEY_WAKE_COUNT, 0)
        if (nowMs - window >= 3600_000L) { window = nowMs; count = 0 }
        if (count >= MAX_WAKES_PER_HOUR) return false
        p.edit().putLong(KEY_LAST_WAKE, nowMs).putLong(KEY_WAKE_WINDOW, window)
            .putInt(KEY_WAKE_COUNT, count + 1).apply()
        return true
    }

    private fun wakeIntent(ctx: Context): PendingIntent {
        val i = Intent(ctx, BleWakeReceiver::class.java).setAction(ACTION_WAKE)
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
        return PendingIntent.getBroadcast(ctx, 5010, i, flags)
    }

    /** بدء مسح PendingIntent منخفض الطاقة — بلا موافقة أو إذن: لا شيء. */
    fun startScan(ctx: Context): Boolean {
        if (!enabled(ctx) || !hasScanPermission(ctx)) return false
        val adapter = (ctx.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)
            ?.adapter ?: return false
        if (!adapter.isEnabled) return false
        val scanner = adapter.bluetoothLeScanner ?: return false
        val filter = ScanFilter.Builder()
            .setServiceUuid(ParcelUuid(SERVICE_UUID)).build()
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_POWER)
            .setCallbackType(ScanSettings.CALLBACK_TYPE_FIRST_MATCH)
            .setMatchMode(ScanSettings.MATCH_MODE_STICKY)
            .setNumOfMatches(ScanSettings.MATCH_NUM_ONE_ADVERTISEMENT)
            .setReportDelay(0)
            .build()
        return try {
            // startScan(PendingIntent) يرجع 0 عند النجاح وإلا رمز SCAN_FAILED_* (لا ثابت SCAN_FAILED_SUCCESS في SDK)
            scanner.startScan(listOf(filter), settings, wakeIntent(ctx)) == 0
        } catch (_: SecurityException) { false } catch (_: Exception) { false }
    }

    fun stopScan(ctx: Context) {
        try {
            val adapter = (ctx.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)
                ?.adapter ?: return
            adapter.bluetoothLeScanner?.stopScan(wakeIntent(ctx))
        } catch (_: Exception) { /* إيقاف آمن دائماً */ }
    }
}

/**
 * يستقبل إيقاظ BLE من النظام، يتحقق من المعرّف الدوّار وحدود الإيقاظ،
 * ثم يعيد إقلاع الوكيل بالاتصال المحفوظ نفسه — كمسار BootReceiver.
 * لا محتوى منارة في السجلات، ولا إعادة اتصال لمنارة غير موثقة.
 */
class BleWakeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != BleBeacon.ACTION_WAKE) return
        if (!BleBeacon.enabled(context)) return
        val results = try {
            @Suppress("DEPRECATION")
            intent.getParcelableArrayListExtra<android.bluetooth.le.ScanResult>(
                android.bluetooth.le.BluetoothLeScanner.EXTRA_LIST_SCAN_RESULT)
        } catch (_: Exception) { null } ?: return
        val pairToken = context.getSharedPreferences(AgentServicePrefs.PREFS, Context.MODE_PRIVATE)
            .getString(AgentServicePrefs.KEY_PAIR_TOKEN, "") ?: ""
        val now = System.currentTimeMillis()
        val verified = results.any { r ->
            val data = r.scanRecord?.getServiceData(ParcelUuid(BleBeacon.SERVICE_UUID))
            BleBeacon.verify(data, pairToken, now)
        }
        if (!verified) return
        if (!BleBeacon.tryAcquireWake(context, now)) return
        try {
            val p = context.getSharedPreferences(AgentServicePrefs.PREFS, Context.MODE_PRIVATE)
            val host = p.getString(AgentServicePrefs.KEY_HOST, "") ?: ""
            if (host.isEmpty()) return
            val i = Intent(context, AgentForegroundService::class.java).apply {
                putExtra("host", host)
                putExtra("port", p.getInt(AgentServicePrefs.KEY_PORT, 81))
                putExtra("mode", p.getString(AgentServicePrefs.KEY_MODE, "gateway"))
                putExtra("bridgePort", p.getInt(AgentServicePrefs.KEY_BRIDGE, 3006))
                putExtra("deviceId", p.getString(AgentServicePrefs.KEY_DEVICE_ID, "") ?: "")
                putExtra("deviceName", p.getString(AgentServicePrefs.KEY_DEVICE_NAME, "Nexus Android") ?: "Nexus Android")
                putExtra("serverKey", p.getString(AgentServicePrefs.KEY_SERVER_KEY, "") ?: "")
                putExtra("pairToken", pairToken)
                putExtra("pcId", p.getString(AgentServicePrefs.KEY_PC_ID, "") ?: "")
                putExtra("fromBleWake", true)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(i)
            } else {
                context.startService(i)
            }
        } catch (_: Exception) { /* فشل إقلاع لا يكرر الإيقاظ؛ التهدئة سُجلت */ }
    }
}
