// §50 — تحقق محوّل إعلان BLE لسطح المكتب: مرآة مستقلة لنواة
// ble_adv_core.rs (حمولة دوّارة، ترميز AD مقسوم، بوابة موافقة وتراجع).
import { createHmac, timingSafeEqual } from "node:crypto"
import assert from "node:assert"

const EPOCH_MS = 15 * 60 * 1000
const UUID_LE = Buffer.from([
  0x01, 0x73, 0x75, 0x78, 0x65, 0x6e, 0x00, 0x80,
  0x00, 0x40, 0x00, 0x73, 0x75, 0x78, 0x65, 0x6e,
])
const epochOf = (t) => Math.floor(t / EPOCH_MS)
const id8 = (token, epoch) =>
  createHmac("sha256", token).update(`nexuslink-ble-v1:${epoch}`).digest().subarray(0, 8)
function build(token, now) {
  if (token.length < 16) throw new Error("token too short")
  const out = Buffer.alloc(13)
  out[0] = 1
  out.writeUInt32BE(epochOf(now), 1)
  id8(token, epochOf(now)).copy(out, 5)
  return out
}
function verify(payload, token, now) {
  if (!payload || payload.length !== 13 || payload[0] !== 1 || token.length < 16) return false
  const epoch = payload.readUInt32BE(1)
  const cur = epochOf(now)
  if (epoch + 1 < cur || epoch > cur + 1) return false
  return timingSafeEqual(id8(token, epoch), payload.subarray(5, 13))
}
const advData = () => Buffer.concat([
  Buffer.from([0x02, 0x01, 0x06, 17, 0x07]), UUID_LE,
])
const scanResponse = (payload) => Buffer.concat([
  Buffer.from([30, 0x21]), UUID_LE, payload,
])
const msUntilRotation = (now) => EPOCH_MS - (now % EPOCH_MS)
class Gate {
  constructor() { this.consent = false; this.failures = 0; this.nextRetry = 0 }
  setConsent(on) { this.consent = on; if (on) { this.failures = 0; this.nextRetry = 0 } }
  mayStart(now) {
    if (!this.consent) return "consent-off"
    if (this.failures >= 8) return "restart-cap"
    if (now < this.nextRetry) return "backing-off"
    return null
  }
  onFailure(now) {
    this.failures++
    this.nextRetry = now + Math.min(1000 << Math.min(this.failures - 1, 6), 60000)
  }
  onSuccess() { this.failures = 0; this.nextRetry = 0 }
}

const token = "pair-token-0123456789abcdef"
const t0 = EPOCH_MS * 100000 + 60000
let passed = 0
const check = (name, cond) => { assert(cond, name); passed++ }

check("حمولة صحيحة تُقبل", verify(build(token, t0), token, t0))
check("تدوير يغيّر المعرّف",
  !build(token, t0).subarray(5).equals(build(token, t0 + EPOCH_MS).subarray(5)))
check("غريب يُرفض", !verify(build("stranger-token-0123456789", t0), token, t0))
check("معاد بعد حقبتين يُرفض", !verify(build(token, t0 - 2 * EPOCH_MS), token, t0))
const tampered = build(token, t0); tampered[12] ^= 1
check("معدَّل يُرفض", !verify(tampered, token, t0))
check("رمز قصير يُرفض بناءً وتحققاً", (() => {
  try { build("short", t0); return false } catch { return !verify(build(token, t0), "short", t0) }
})())
check("إعلان AD ‏21 بايت بأعلام وقائمة UUID",
  advData().length === 21 && advData()[4] === 0x07 && advData().subarray(5).equals(UUID_LE))
const sr = scanResponse(build(token, t0))
check("رد مسح 31 بايت ببيانات خدمة 0x21 وحمولة سليمة",
  sr.length === 31 && sr[0] === 30 && sr[1] === 0x21 &&
  sr.subarray(2, 18).equals(UUID_LE) && verify(sr.subarray(18), token, t0))
check("لا اسم ولا هوية في AD", !advData().includes(Buffer.from("Nexus")) &&
  !sr.includes(Buffer.from("Nexus")))
check("تدوير عند حد الحقبة", msUntilRotation(t0) === EPOCH_MS - 60000 &&
  msUntilRotation(EPOCH_MS * 7) === EPOCH_MS)

const gate = new Gate()
check("موافقة مغلقة افتراضياً تمنع البدء", gate.mayStart(t0) === "consent-off")
gate.setConsent(true)
check("موافقة تسمح", gate.mayStart(t0) === null)
gate.onFailure(t0)
check("فشل يفرض تراجع 1s", gate.mayStart(t0) === "backing-off" &&
  gate.mayStart(t0 + 1000) === null)
gate.onFailure(t0 + 1000)
check("تراجع يتضاعف", gate.nextRetry === t0 + 1000 + 2000)
gate.onSuccess()
check("نجاح يصفّر التراجع", gate.failures === 0 && gate.mayStart(t0) === null)
for (let i = 0; i < 8; i++) gate.onFailure(t0 + i * 120000)
check("سقف محاولات يوقف صراحة", gate.mayStart(t0 + 9999999) === "restart-cap")
gate.setConsent(false)
check("سحب موافقة يمنع فوراً", gate.mayStart(t0 + 9999999) === "consent-off")
gate.setConsent(true)
check("موافقة جديدة تصفّر المحاولات", gate.mayStart(t0) === null)

console.log(`ble-adv-verify: ${passed}/${passed}`)
