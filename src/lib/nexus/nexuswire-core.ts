// NexusLink — NexusWire: نواة بروتوكول النقل الخاص (منطق نقي بلا شبكة)
// =====================================================================
// §52: بديل socket.io قناةً قناة، بهندسة المشروع لا مكتبة جاهزة.
// إطار ثنائي مرقّم فوق WebSocket خام (RFC 6455 حامل فقط)، قنوات
// منطقية بمعرّفات ثابتة، ack صريح، استئناف جلسة بإعادة إرسال ما لم
// يُؤكَّد، حدود حجم ومعدل لكل قناة، ورفض إعادة/تكرار بنافذة seq.
// تشفير الجلسة AES-256-GCM بمفتاح HKDF من X25519 مؤقت — البدائيات
// قياسية مدققة، والبروتوكول والمفاتيح والحدود للمشروع.
// هذا الملف بلا أي import: يعمل في الخادم والمتصفح والهاتف مرآةً.
// المواصفة الكاملة: docs/nexuswire.md

export const NW_VERSION = 1
export const NW_HEADER_BYTES = 26
export const NW_MAX_PAYLOAD = 4_600_000
export const NW_SESSION_ID_BYTES = 8
export const NW_REPLAY_CAP = 256
export const NW_DEDUP_WINDOW = 1024
export const NW_RESUME_TTL_MS = 5 * 60 * 1000

export const NW_TYPE = {
  hello: 1, welcome: 2, resume: 3, msg: 4, ack: 5,
  ping: 6, pong: 7, error: 8, close: 9,
  join: 10, joined: 11, leave: 12,
} as const
export type NwType = (typeof NW_TYPE)[keyof typeof NW_TYPE]
const TYPES = new Set<number>(Object.values(NW_TYPE))

export const NW_FLAG_ACK_REQ = 1
export const NW_FLAG_ENCRYPTED = 2

/** قنوات منطقية بمعرّفات ثابتة على السلك — مرآة CHANNELS في
 *  unified-channel-core (الاسم والحدود حرفيًا؛ محرك التحقق يطابق) */
export interface NwChannelDef {
  id: number
  name: string
  maxBytes: number
  ratePerSec: number
  burst: number
}
export const NW_CHANNELS: readonly NwChannelDef[] = [
  { id: 1, name: "comms", maxBytes: 1_000_000, ratePerSec: 120, burst: 240 },
  { id: 2, name: "remote", maxBytes: 1_000_000, ratePerSec: 600, burst: 1200 },
  { id: 3, name: "media", maxBytes: 4_500_000, ratePerSec: 300, burst: 600 },
  { id: 4, name: "guard", maxBytes: 4_500_000, ratePerSec: 120, burst: 240 },
  { id: 5, name: "prod", maxBytes: 4_500_000, ratePerSec: 120, burst: 240 },
  { id: 6, name: "automation", maxBytes: 1_000_000, ratePerSec: 120, burst: 240 },
  { id: 7, name: "security", maxBytes: 3_000_000, ratePerSec: 300, burst: 600 },
] as const
export const NW_CONTROL = 0

export function nwChannelById(id: number): NwChannelDef | null {
  return NW_CHANNELS.find((c) => c.id === id) ?? null
}
export function nwChannelByName(name: string): NwChannelDef | null {
  return NW_CHANNELS.find((c) => c.name === name) ?? null
}

export interface NwFrame {
  type: NwType
  channelId: number
  flags: number
  seq: number
  ack: number
  sessionId: Uint8Array
  payload: Uint8Array
}

export type NwDecodeError =
  | "too-short" | "bad-magic" | "bad-version" | "bad-type"
  | "bad-channel" | "too-large" | "truncated" | "trailing"

const u32 = (b: Uint8Array, o: number) =>
  ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0
const put32 = (b: Uint8Array, o: number, v: number) => {
  b[o] = (v >>> 24) & 0xff; b[o + 1] = (v >>> 16) & 0xff
  b[o + 2] = (v >>> 8) & 0xff; b[o + 3] = v & 0xff
}

/** ترويسة فقط بطول حمولة معلن — مسار الختم بلا تخصيص حمولة وهمية */
export function nwHeader(type: NwType, channelId: number, flags: number,
  seq: number, ack: number, sessionId: Uint8Array, payloadLen: number): Uint8Array {
  if (payloadLen > NW_MAX_PAYLOAD) throw new Error("nexuswire: payload too large")
  if (sessionId.length !== NW_SESSION_ID_BYTES) throw new Error("nexuswire: session id")
  const out = new Uint8Array(NW_HEADER_BYTES)
  out[0] = 0x4e; out[1] = 0x57 // "NW"
  out[2] = NW_VERSION
  out[3] = type
  out[4] = channelId
  out[5] = flags & 0xff
  put32(out, 6, seq)
  put32(out, 10, ack)
  out.set(sessionId, 14)
  put32(out, 22, payloadLen)
  return out
}

export function nwEncode(f: NwFrame): Uint8Array {
  const out = new Uint8Array(NW_HEADER_BYTES + f.payload.length)
  out.set(nwHeader(f.type, f.channelId, f.flags, f.seq, f.ack,
    f.sessionId, f.payload.length))
  out.set(f.payload, NW_HEADER_BYTES)
  return out
}

export function nwDecode(raw: Uint8Array): NwFrame | NwDecodeError {
  if (raw.length < NW_HEADER_BYTES) return "too-short"
  if (raw[0] !== 0x4e || raw[1] !== 0x57) return "bad-magic"
  if (raw[2] !== NW_VERSION) return "bad-version"
  if (!TYPES.has(raw[3])) return "bad-type"
  const channelId = raw[4]
  if (channelId !== NW_CONTROL && !nwChannelById(channelId)) return "bad-channel"
  const len = u32(raw, 22)
  if (len > NW_MAX_PAYLOAD) return "too-large"
  const def = nwChannelById(channelId)
  if (def && len > def.maxBytes + 65_536) return "too-large"
  if (raw.length < NW_HEADER_BYTES + len) return "truncated"
  if (raw.length > NW_HEADER_BYTES + len) return "trailing"
  return {
    type: raw[3] as NwType, channelId, flags: raw[5],
    seq: u32(raw, 6), ack: u32(raw, 10),
    sessionId: raw.subarray(14, 22),
    payload: raw.subarray(NW_HEADER_BYTES),
  }
}

/** حمولة msg: طول حدث u8 + حدث + JSON args (مصفوفة ≤8، حدث ≤128) */
export function nwEncodeMsg(event: string, args: unknown[]): Uint8Array {
  if (!event || event.startsWith("chan:") || event.startsWith("nw:"))
    throw new Error("nexuswire: bad event")
  if (!Array.isArray(args) || args.length > 8) throw new Error("nexuswire: bad args")
  // NexusWire v1: حقل الطول u8 يعدّ بايتات UTF-8 لا محارف UTF-16 —
  // اسم عربي بـ 65 محرفًا = 130 بايتًا كان يمر فحص length ويتجاوز 128،
  // و128 محرفًا عربيًا = 256 بايتًا كان يلتف إلى 0 فيفسد الإطار.
  const ev = TEXT_ENCODER.encode(event)
  if (ev.length > 128) throw new Error("nexuswire: bad event")
  const body = TEXT_ENCODER.encode(JSON.stringify(args))
  const out = new Uint8Array(1 + ev.length + body.length)
  out[0] = ev.length
  out.set(ev, 1)
  out.set(body, 1 + ev.length)
  return out
}

export function nwDecodeMsg(payload: Uint8Array): { event: string; args: unknown[] } | null {
  if (payload.length < 2) return null
  const evLen = payload[0]
  if (evLen === 0 || evLen > 128 || payload.length < 1 + evLen) return null
  try {
    const event = TEXT_DECODER.decode(payload.subarray(1, 1 + evLen))
    if (event.startsWith("chan:") || event.startsWith("nw:")) return null
    const args = JSON.parse(TEXT_DECODER.decode(payload.subarray(1 + evLen)))
    if (!Array.isArray(args) || args.length > 8) return null
    return { event, args }
  } catch {
    return null
  }
}

const TEXT_ENCODER = new TextEncoder()
const TEXT_DECODER = new TextDecoder()
export const nwEncodeJson = (v: unknown) => TEXT_ENCODER.encode(JSON.stringify(v))
export function nwDecodeJson(payload: Uint8Array): Record<string, unknown> | null {
  try {
    const v = JSON.parse(TEXT_DECODER.decode(payload))
    return v && typeof v === "object" && !Array.isArray(v) ? v : null
  } catch {
    return null
  }
}

/** دلو رموز لكل قناة — مرآة RateBucket في القناة الموحدة */
export class NwRateBucket {
  private tokens: number
  private last: number
  constructor(private rate: number, private burst: number, now = Date.now()) {
    this.tokens = burst
    this.last = now
  }
  take(now = Date.now()): boolean {
    this.tokens = Math.min(this.burst, this.tokens + Math.max(0, ((now - this.last) / 1000) * this.rate))
    this.last = now
    if (this.tokens < 1) return false
    this.tokens -= 1
    return true
  }
}

/**
 * حالة جلسة طرف واحد: seq صادر لكل قناة، نافذة تكرار واردة،
 * ack تراكمي، ومخزن إعادة إرسال لما لم يُؤكَّد (استئناف).
 * seq يبدأ 1؛ 0 يعني «لا شيء» في حقل ack.
 */
export class NwSessionCore {
  readonly sessionId: Uint8Array
  private outSeq = new Map<number, number>()
  private seen = new Map<number, Set<number>>()
  private lastIn = new Map<number, number>()
  private replay: { channelId: number; seq: number; frame: Uint8Array }[] = []
  private ackedOut = new Map<number, number>()
  private ackedIn = new Map<number, number>()
  duplicates = 0
  replaysDropped = 0

  constructor(sessionId: Uint8Array) {
    if (sessionId.length !== NW_SESSION_ID_BYTES) throw new Error("nexuswire: session id")
    this.sessionId = sessionId.slice()
  }

  nextSeq(channelId: number): number {
    const s = ((this.outSeq.get(channelId) ?? 0) + 1) >>> 0
    this.outSeq.set(channelId, s)
    return s
  }

  /** سجّل إطارًا صادرًا قابلًا لإعادة الإرسال عند الاستئناف */
  trackOutbound(channelId: number, seq: number, frame: Uint8Array) {
    this.replay.push({ channelId, seq, frame })
    // §62: سقف بايت لا عدد فقط — 256 إطارًا × 4.5MB نحو 1.15GB
    let bytes = this.replay.reduce((n, r) => n + r.frame.length, 0)
    while (this.replay.length > NW_REPLAY_CAP || bytes > 16 * 1024 * 1024) {
      bytes -= this.replay[0].frame.length
      this.replay.shift()
      this.replaysDropped++
    }
  }

  /** ack تراكمي وارد: حرّر كل seq ≤ ack في القناة */
  onAck(channelId: number, ack: number) {
    if (ack <= (this.ackedOut.get(channelId) ?? 0)) return
    this.ackedOut.set(channelId, ack)
    if (this.replay.length) {
      this.replay = this.replay.filter((r) => !(r.channelId === channelId && r.seq <= ack))
    }
  }

  /** إطارات لم يؤكدها الطرف الآخر بعد آخر ack معروف منه لكل قناة */
  unackedFor(resumeAck: Map<number, number>): Uint8Array[] {
    return this.replay
      .filter((r) => r.seq > (resumeAck.get(r.channelId) ?? 0))
      .map((r) => r.frame)
  }

  /**
   * قبول seq وارد: مكرر داخل النافذة يُرفض، وأقدم من النافذة
   * (إعادة تشغيل قديمة) يُرفض، والجديد يُقبل ولو بفجوة (فقد يُعوَّض
   * بإعادة إرسال المرسل، لا بحجب الجديد).
   */
  acceptInbound(channelId: number, seq: number): "ok" | "duplicate" | "replay-old" {
    if (seq === 0) return "replay-old"
    let set = this.seen.get(channelId)
    if (!set) { set = new Set(); this.seen.set(channelId, set) }
    if (set.has(seq)) { this.duplicates++; return "duplicate" }
    const last = this.lastIn.get(channelId) ?? 0
    if (last > NW_DEDUP_WINDOW && seq <= last - NW_DEDUP_WINDOW) {
      this.duplicates++
      return "replay-old"
    }
    set.add(seq)
    if (seq > last) this.lastIn.set(channelId, seq)
    if (set.size > NW_DEDUP_WINDOW) {
      const floor = (this.lastIn.get(channelId) ?? 0) - NW_DEDUP_WINDOW
      for (const s of set) if (s <= floor) set.delete(s)
    }
    return "ok"
  }

  /** سجّل أن ack أُرسل فعلًا عن seq وارد — أساس الاستئناف */
  noteAckSent(channelId: number, seq: number) {
    if (seq > (this.ackedIn.get(channelId) ?? 0)) this.ackedIn.set(channelId, seq)
  }

  /** آخر seq أُكّد فعلًا لكل قناة — يُرسل في resume، لا آخر مقبول:
   *  مقبول بلا ack يجب أن يعاد إرساله ويسقط مكررًا عند العميل */
  resumeState(): Map<number, number> {
    return new Map(this.ackedIn)
  }
}

export const nwSessionIdHex = (id: Uint8Array) =>
  [...id].map((b) => b.toString(16).padStart(2, "0")).join("")
