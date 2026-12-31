// §50 — نواة منارة BLE: معرّف دوّار لا يكشف هوية ولا موقعاً.
// سطح المكتب يعلن خدمة BLE بحمولة 13 بايت: v + حقبة + معرّف
// HMAC-SHA256(رمز الاقتران، نطاق+حقبة) أول 8 بايت. الهاتف وحده،
// لأنه يملك الرمز، يستطيع التحقق؛ الراصد الغريب يرى بايتات تتغير
// كل 15 دقيقة ولا تربط بجهاز ولا شخص. مرآة BleBeacon.kt حرفياً.
export const BLE_SERVICE_UUID = "6e657875-7300-4000-8000-6e6578757301"
export const BLE_EPOCH_MS = 15 * 60 * 1000
export const BLE_PAYLOAD_BYTES = 13
export const BLE_COOLDOWN_MS = 5 * 60 * 1000
export const BLE_MAX_WAKES_PER_HOUR = 12

export const bleEpochOf = (nowMs: number) => Math.floor(nowMs / BLE_EPOCH_MS)

async function hmac8(pairToken: string, epoch: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(pairToken),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  const sig = await crypto.subtle.sign(
    "HMAC", key, new TextEncoder().encode(`nexuslink-ble-v1:${epoch}`))
  return new Uint8Array(sig).slice(0, 8)
}

/** حمولة الإعلان لحقبة الآن — لا اسم ولا pcId ولا عنوان فيها. */
export async function buildBlePayload(pairToken: string, nowMs: number): Promise<Uint8Array> {
  const epoch = bleEpochOf(nowMs)
  const out = new Uint8Array(BLE_PAYLOAD_BYTES)
  out[0] = 1
  new DataView(out.buffer).setUint32(1, epoch, false)
  out.set(await hmac8(pairToken, epoch), 5)
  return out
}

/** تحقق صارم: شكل وحقبة ±1 ومطابقة ثابتة الزمن. الغريب والمعاد يُرفضان. */
export async function verifyBlePayload(
  payload: Uint8Array | null, pairToken: string, nowMs: number,
): Promise<boolean> {
  if (!payload || payload.length !== BLE_PAYLOAD_BYTES || payload[0] !== 1) return false
  if (pairToken.length < 16) return false
  const epoch = new DataView(payload.buffer, payload.byteOffset).getUint32(1, false)
  const nowEpoch = bleEpochOf(nowMs)
  if (epoch < nowEpoch - 1 || epoch > nowEpoch + 1) return false
  const expected = await hmac8(pairToken, epoch)
  let diff = 0
  for (let i = 0; i < 8; i++) diff |= expected[i] ^ payload[5 + i]
  return diff === 0
}

/** بوابة حدود الإيقاظ: تهدئة 5 دقائق وسقف 12 في الساعة. */
export class BleWakeGate {
  private lastWake = 0
  private windowStart = 0
  private count = 0
  tryAcquire(nowMs: number): boolean {
    if (nowMs - this.lastWake < BLE_COOLDOWN_MS) return false
    if (nowMs - this.windowStart >= 3600_000) { this.windowStart = nowMs; this.count = 0 }
    if (this.count >= BLE_MAX_WAKES_PER_HOUR) return false
    this.lastWake = nowMs
    this.count++
    return true
  }
}
