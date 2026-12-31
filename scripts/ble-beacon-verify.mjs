// §50 — تحقق منارة BLE: تدوير ورفض غريب/معاد وحدود إيقاظ.
// مرآة مستقلة لمنطق ble-beacon-core.ts وBleBeacon.kt بـ node crypto.
import { createHmac, timingSafeEqual } from "node:crypto"
import assert from "node:assert"

const EPOCH_MS = 15 * 60 * 1000
const COOLDOWN_MS = 5 * 60 * 1000
const MAX_WAKES = 12
const epochOf = (t) => Math.floor(t / EPOCH_MS)
const id8 = (token, epoch) =>
  createHmac("sha256", token).update(`nexuslink-ble-v1:${epoch}`).digest().subarray(0, 8)
function build(token, now) {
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
  if (epoch < cur - 1 || epoch > cur + 1) return false
  return timingSafeEqual(id8(token, epoch), payload.subarray(5, 13))
}
class Gate {
  constructor() { this.last = 0; this.win = 0; this.n = 0 }
  tryAcquire(now) {
    if (now - this.last < COOLDOWN_MS) return false
    if (now - this.win >= 3600_000) { this.win = now; this.n = 0 }
    if (this.n >= MAX_WAKES) return false
    this.last = now; this.n++; return true
  }
}

const token = "pair-token-0123456789abcdef"
const t0 = EPOCH_MS * 100000 + 60000
let passed = 0
const check = (name, cond) => { assert(cond, name); passed++ }

check("حمولة صحيحة تُقبل", verify(build(token, t0), token, t0))
check("حقبة سابقة ضمن ±1 تُقبل", verify(build(token, t0 - EPOCH_MS), token, t0))
check("تدوير: حقبة جديدة معرّف مختلف",
  !build(token, t0).subarray(5).equals(build(token, t0 + EPOCH_MS).subarray(5)))
check("معاد تشغيلها بعد حقبتين تُرفض", !verify(build(token, t0 - 2 * EPOCH_MS), token, t0))
check("منارة غريبة برمز آخر تُرفض", !verify(build("stranger-token-0123456789", t0), token, t0))
const tampered = build(token, t0); tampered[12] ^= 1
check("معرّف معدَّل يُرفض", !verify(tampered, token, t0))
check("شكل فاسد يُرفض", !verify(Buffer.alloc(12), token, t0) && !verify(null, token, t0))
check("رمز قصير يُرفض", !verify(build("short", t0), "short", t0))
check("حمولة بلا هوية: 13 بايت فقط", build(token, t0).length === 13)

const gate = new Gate()
check("إيقاظ أول يقبل", gate.tryAcquire(t0))
check("تهدئة ترفض الفوري", !gate.tryAcquire(t0 + 60000))
check("بعد التهدئة يقبل", gate.tryAcquire(t0 + COOLDOWN_MS))
const gate2 = new Gate()
let accepted = 0
for (let i = 0; i < 12; i++) if (gate2.tryAcquire(t0 + i * COOLDOWN_MS)) accepted++
check("سقف ساعي 12", accepted === 12 && !gate2.tryAcquire(t0 + 11 * COOLDOWN_MS + 1000))
check("نافذة جديدة بعد ساعة", gate2.tryAcquire(t0 + 3600_000 + COOLDOWN_MS))

console.log(`ble-beacon-verify: ${passed}/14`)
