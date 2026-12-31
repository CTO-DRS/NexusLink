// NexusLink — نواة القناة الموحدة (منطق نقي بلا شبكة)
// ============================================================
// قناة منطقية مسماة لكل جسر (3003..3009) فوق اتصال خارجي واحد عبر
// البوابة :81. هذا الملف: سجل القنوات + حدود الحجم والمعدل + تحقق
// المغلف — قابل للاختبار وحده. الخادم في unified-channel.ts.
// الأمان لا يتغير: البوابة تفرض رمز الاقتران، وقناة security تبقى
// مشفرة E2E (X25519 + AES-256-GCM) كما هي — الترحيل لا يفك شيئًا.

export interface ChannelDef {
  /** الاسم المنطقي الذي يطلبه العميل في chan:join */
  name: string
  /** منفذ الجسر الداخلي (loopback حصرًا) */
  port: number
  /** تجاوز المنفذ بالبيئة (مكدسات E2E معزولة) */
  portEnv?: string
  /** سقف حجم رسالة واحدة بالبايت (تقدير محافظ) */
  maxBytes: number
  /** معدل مستدام رسالة/ثانية لكل عميل في هذه القناة */
  ratePerSec: number
  /** دفعة قصوى فوق المعدل */
  burst: number
}

export const CHANNELS: readonly ChannelDef[] = [
  { name: "comms", port: 3003, maxBytes: 1_000_000, ratePerSec: 120, burst: 240 },
  { name: "remote", port: 3004, maxBytes: 1_000_000, ratePerSec: 600, burst: 1200 },
  { name: "media", port: 3005, maxBytes: 4_500_000, ratePerSec: 300, burst: 600 },
  { name: "guard", port: 3006, maxBytes: 4_500_000, ratePerSec: 120, burst: 240 },
  { name: "prod", port: 3007, portEnv: "NEXUS_PROD_PORT", maxBytes: 4_500_000, ratePerSec: 120, burst: 240 },
  { name: "automation", port: 3008, maxBytes: 1_000_000, ratePerSec: 120, burst: 240 },
  { name: "security", port: 3009, maxBytes: 3_000_000, ratePerSec: 300, burst: 600 },
] as const

const BY_NAME = new Map(CHANNELS.map((c) => [c.name, c]))

export function channelByName(name: unknown): ChannelDef | null {
  return typeof name === "string" ? BY_NAME.get(name) ?? null : null
}

/** منفذ الجسر الفعلي: تجاوز قناة للاختبار ثم تجاوز الجسر ثم الافتراضي */
export function channelPort(def: ChannelDef, env: Record<string, string | undefined> = process.env): number {
  const test = Number(env[`NEXUS_CHAN_PORT_${def.name.toUpperCase()}`])
  if (Number.isInteger(test) && test > 0) return test
  if (def.portEnv) {
    const v = Number(env[def.portEnv])
    if (Number.isInteger(v) && v > 0) return v
  }
  return def.port
}

/** تقدير حجم الحمولة بالبايت — محافظ: ثنائي بحجمه، وغيره بطول JSON */
export function payloadBytes(args: unknown[]): number {
  let total = 0
  for (const a of args) {
    if (a instanceof Uint8Array) total += a.byteLength
    else if (typeof a === "string") total += Buffer.byteLength(a)
    else if (a === null || a === undefined) total += 4
    else {
      try {
        total += Buffer.byteLength(JSON.stringify(a) ?? "")
      } catch {
        return Number.POSITIVE_INFINITY // دائري/غير قابل للتسلسل = مرفوض
      }
    }
    if (total > 16_000_000) return total // قطع مبكر — فوق كل سقف
  }
  return total
}

/** دلو رموز لكل (عميل × قناة): معدل مستدام + دفعة، بلا مؤقتات */
export class RateBucket {
  private tokens: number
  private last: number
  constructor(
    private readonly ratePerSec: number,
    private readonly burst: number,
    now: number = Date.now(),
  ) {
    this.tokens = burst
    this.last = now
  }
  take(now: number = Date.now()): boolean {
    const refill = ((now - this.last) / 1000) * this.ratePerSec
    this.tokens = Math.min(this.burst, this.tokens + Math.max(0, refill))
    this.last = now
    if (this.tokens < 1) return false
    this.tokens -= 1
    return true
  }
}

export type EnvelopeError =
  | "unknown-channel"
  | "not-joined"
  | "bad-event"
  | "too-large"
  | "rate-limited"
  | "bridge-blocked-by-policy"
  | "remote-access-closed"

export interface Envelope {
  channel: string
  event: string
  args: unknown[]
}

/** تحقق مغلف chan:msg قبل أي ترحيل — حدث محجوز chan:* لا يعبر أبدًا */
export function parseEnvelope(raw: unknown): Envelope | EnvelopeError {
  if (!raw || typeof raw !== "object") return "bad-event"
  const r = raw as Record<string, unknown>
  if (!channelByName(r.channel)) return "unknown-channel"
  if (typeof r.event !== "string" || !r.event || r.event.length > 128) return "bad-event"
  if (r.event.startsWith("chan:")) return "bad-event"
  if (!Array.isArray(r.args) || r.args.length > 8) return "bad-event"
  return { channel: r.channel as string, event: r.event, args: r.args }
}
