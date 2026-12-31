// سياسة الرد السريع والصور المصغرة — نقية وقابلة للاختبار.
// لا محتوى يُخزَّن هنا: رمز رد مؤقت وصورة عابرة فقط.
export const REPLY_TTL_MS = 10 * 60 * 1000
export const MAX_IMAGE_BYTES = 64 * 1024
export const MAX_REPLY_CHARS = 1000
const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/

export function validReplyToken(t) { return typeof t === 'string' && TOKEN_RE.test(t) }

/** صورة JPEG base64 ضمن الحد وببصمة JPEG فعلية، وإلا null. */
export function validImageB64(s) {
  if (typeof s !== 'string' || !s || s.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4) return null
  let buf
  try { buf = Buffer.from(s, 'base64') } catch { return null }
  if (!buf.length || buf.length > MAX_IMAGE_BYTES) return null
  if (buf[0] !== 0xff || buf[1] !== 0xd8 || buf[buf.length - 2] !== 0xff || buf[buf.length - 1] !== 0xd9) return null
  return s
}

export function validReplyText(t) {
  if (typeof t !== 'string') return null
  const v = t.trim()
  return v && v.length <= MAX_REPLY_CHARS ? v : null
}

/** سجل رموز: رمز ← وكيل، انتهاء، استعمال واحد. */
export class ReplyTokens {
  constructor(ttlMs = REPLY_TTL_MS, max = 64) { this.ttlMs = ttlMs; this.max = max; this.map = new Map() }
  register(token, agentId, now = Date.now()) {
    if (!validReplyToken(token) || !agentId) return false
    this.prune(now)
    if (this.map.size >= this.max) return false
    this.map.set(token, { agentId, exp: now + this.ttlMs })
    return true
  }
  /** يستهلك الرمز مرة واحدة؛ منتهٍ/مجهول = null. */
  consume(token, now = Date.now()) {
    const e = this.map.get(token)
    if (!e) return null
    this.map.delete(token)
    return now <= e.exp ? e.agentId : null
  }
  dropAgent(agentId) { for (const [k, v] of this.map) if (v.agentId === agentId) this.map.delete(k) }
  prune(now = Date.now()) { for (const [k, v] of this.map) if (now > v.exp) this.map.delete(k) }
}
