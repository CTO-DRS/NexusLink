// NexusLink — نواة تشغيل صوت البث العتادي §47 (نقية، قابلة للاختبار)
// الصوت AAC-LC ‏48kHz ستيريو يصل مفكوك التشفير ومجمّعًا من مستقبل
// Rust؛ هنا قرار الجدولة فقط: مزامنة مع مرساة pts الفيديو، حد تأخير
// يسقط القديم، سقف طابور، وكتم/إيقاف افتراضي لا يمر معه إطار.
// لا ادعاء مزامنة مقاسة: pts الصوت من ساعة الهاتف الرتيبة وpts
// الفيديو من سطح MediaCodec — التقارب يُقاس على جهاز حقيقي.
export const HW_AUDIO_SAMPLE_RATE = 48_000
export const HW_AUDIO_CHANNELS = 2
/** أقدم من هذا خلف زمن التشغيل يُسقط ويُعاد تثبيت المرساة. */
export const HW_AUDIO_MAX_LATE_MS = 300
/** أبعد من هذا أمام زمن التشغيل انحراف ساعة: إعادة تثبيت. */
export const HW_AUDIO_MAX_AHEAD_MS = 2_000
/** سقف صوت مجدول لم يُسمع بعد؛ فوقه يُسقط الجديد لا القديم المسموع. */
export const HW_AUDIO_MAX_QUEUE_MS = 600
/** هامش بدء بعد أول إطار حتى لا يبدأ التشغيل متقطعًا. */
export const HW_AUDIO_START_LEAD_MS = 80

export type HwAudioDecision =
  | { play: true; startAtSec: number }
  | { play: false; reason: "off" | "muted" | "stale" | "queue" | "bad-pts" }

export class HwAudioSync {
  enabled = false // إيقاف افتراضي: لا تشغيل إلا بفعل صريح
  muted = true // كتم افتراضي حتى بعد التفعيل، رفع الكتم صريح
  played = 0
  droppedStale = 0
  droppedQueue = 0
  droppedMuted = 0
  resyncs = 0
  private anchorPtsUs: number | null = null
  private anchorCtxSec = 0
  private videoPtsUs: number | null = null
  private videoCtxSec = 0
  private scheduledEndSec = 0

  setEnabled(on: boolean) {
    this.enabled = on
    if (!on) this.reset()
  }

  setMuted(m: boolean) {
    this.muted = m
    if (m) this.reset()
  }

  reset() {
    this.anchorPtsUs = null
    this.scheduledEndSec = 0
  }

  /** مرساة الفيديو: أول إطار معروض وكل قفزة كبيرة بعده. */
  noteVideo(ptsUs: number, ctxNowSec: number) {
    if (!Number.isFinite(ptsUs) || ptsUs < 0) return
    if (this.videoPtsUs === null ||
        Math.abs(ptsUs - this.videoPtsUs) > 2_000_000) {
      this.videoPtsUs = ptsUs
      this.videoCtxSec = ctxNowSec
    }
  }

  /**
   * قرار إطار صوت واحد. durationSec مدة الإطار المفكوك (~21ms لـAAC).
   * الهدف زمنيًا من مرساة الفيديو إن وجدت، وإلا من أول إطار صوت.
   */
  plan(ptsUs: number, ctxNowSec: number, durationSec: number): HwAudioDecision {
    if (!this.enabled) return { play: false, reason: "off" }
    if (this.muted) { this.droppedMuted++; return { play: false, reason: "muted" } }
    if (!Number.isFinite(ptsUs) || ptsUs < 0 ||
        !Number.isFinite(durationSec) || durationSec <= 0 || durationSec > 1) {
      return { play: false, reason: "bad-pts" }
    }
    if (this.anchorPtsUs === null) {
      // أول إطار: ثبّت على مرساة الفيديو إن سبقت، وإلا ابدأ من الآن.
      if (this.videoPtsUs !== null) {
        this.anchorPtsUs = this.videoPtsUs
        this.anchorCtxSec = this.videoCtxSec
      } else {
        this.anchorPtsUs = ptsUs
        this.anchorCtxSec = ctxNowSec + HW_AUDIO_START_LEAD_MS / 1000
      }
    }
    let target = this.anchorCtxSec + (ptsUs - this.anchorPtsUs) / 1e6
    const lateMs = (ctxNowSec - target) * 1000
    const aheadMs = (target - ctxNowSec) * 1000
    if (lateMs > HW_AUDIO_MAX_LATE_MS || aheadMs > HW_AUDIO_MAX_AHEAD_MS) {
      // انحراف لا يُلاحق: أسقط هذا الإطار وأعد التثبيت على التالي.
      this.droppedStale++
      this.resyncs++
      this.anchorPtsUs = ptsUs
      this.anchorCtxSec = ctxNowSec + HW_AUDIO_START_LEAD_MS / 1000
      this.scheduledEndSec = 0
      return { play: false, reason: "stale" }
    }
    if ((this.scheduledEndSec - ctxNowSec) * 1000 > HW_AUDIO_MAX_QUEUE_MS) {
      this.droppedQueue++
      return { play: false, reason: "queue" }
    }
    // لا تداخل مع مجدول سابق قريب، ولا بدء في الماضي.
    let start = Math.max(target, ctxNowSec + 0.01)
    if (this.scheduledEndSec > start &&
        this.scheduledEndSec - start < 0.1) {
      start = this.scheduledEndSec
    }
    this.scheduledEndSec = start + durationSec
    this.played++
    return { play: true, startAtSec: start }
  }
}
