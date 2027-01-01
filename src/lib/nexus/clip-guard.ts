// حارس الحافظة الشاملة — تصنيف وحدود وبصمة ومنع حلقة.
// نقي بلا حالة خارجية عدا سجل الحلقة. لا محتوى في أي سجل هنا.
import { createHash } from "node:crypto"

export const CLIP_TEXT_MAX = 1_000_000
export const CLIP_IMAGE_MAX = 8 * 1024 * 1024
export const CLIP_FILE_MAX = 8 * 1024 * 1024

export type ClipKind = "text" | "link" | "image" | "file"

export interface ClipInput {
  kind?: string
  content?: string
  mime?: string
  fileName?: string
  sensitive?: boolean
  fp?: string
}

export type ClipVerdict =
  | { ok: true; kind: ClipKind; content: string; mime: string | null; size: number; fp: string; binary: boolean }
  | { ok: false; reason: string }

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47]
const JPEG_MAGIC = [0xff, 0xd8, 0xff]

function sniffImage(bytes: Buffer): "image/png" | "image/jpeg" | null {
  if (PNG_MAGIC.every((b, i) => bytes[i] === b)) return "image/png"
  if (JPEG_MAGIC.every((b, i) => bytes[i] === b)) return "image/jpeg"
  return null
}

export function clipFingerprint(kind: string, content: string): string {
  return createHash("sha256").update(kind).update("\0").update(content).digest("hex")
}

/** تصنيف نص: رابط وحده في سطر واحد = link، غيره text. */
export function classifyText(content: string): "text" | "link" {
  const t = content.trim()
  return /^https?:\/\/\S+$/.test(t) && !t.includes("\n") ? "link" : "text"
}

/**
 * فحص حمولة حافظة قبل أي حفظ أو ترحيل.
 * binaryConsent: موافقة الصور والملفات المستقلة — مغلقة افتراضيًا عند المستدعي.
 * الحساس يُرفض قبل قراءة المحتوى فعليًا عند المصدر (#136)؛ هنا خط ثانٍ.
 */
export function guardClip(input: ClipInput, binaryConsent: boolean): ClipVerdict {
  if (input?.sensitive === true) return { ok: false, reason: "sensitive" }
  const kind = input?.kind
  const content = typeof input?.content === "string" ? input.content : ""
  if (!content) return { ok: false, reason: "empty" }

  if (kind === "text" || kind === "link") {
    if (content.length > CLIP_TEXT_MAX) return { ok: false, reason: "too-large" }
    const real = classifyText(content)
    const fp = clipFingerprint(real, content)
    if (input.fp && input.fp !== fp) return { ok: false, reason: "fp-mismatch" }
    return { ok: true, kind: real, content, mime: null, size: content.length, fp, binary: false }
  }

  if (kind === "image" || kind === "file") {
    if (!binaryConsent) return { ok: false, reason: "binary-consent-off" }
    const m = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([\s\S]+)$/.exec(content)
    if (!m) return { ok: false, reason: "bad-data-url" }
    const mime = (input.mime || m[1]).toLowerCase()
    if (mime !== m[1].toLowerCase()) return { ok: false, reason: "mime-mismatch" }
    let bytes: Buffer
    try {
      bytes = Buffer.from(m[2], "base64")
    } catch {
      return { ok: false, reason: "bad-base64" }
    }
    if (bytes.length === 0) return { ok: false, reason: "empty" }
    if (kind === "image") {
      if (bytes.length > CLIP_IMAGE_MAX) return { ok: false, reason: "too-large" }
      const sniffed = sniffImage(bytes)
      if (!sniffed) return { ok: false, reason: "image-type-not-allowed" }
      if (sniffed !== mime) return { ok: false, reason: "mime-mismatch" }
    } else {
      if (bytes.length > CLIP_FILE_MAX) return { ok: false, reason: "too-large" }
      if (mime.startsWith("image/") && !sniffImage(bytes)) {
        return { ok: false, reason: "image-type-not-allowed" }
      }
      // تنفيذيات مرفوضة مهما ادّعت النوع
      if (bytes[0] === 0x4d && bytes[1] === 0x5a) return { ok: false, reason: "executable" }
      if (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) {
        return { ok: false, reason: "executable" }
      }
    }
    const fp = clipFingerprint(kind, content)
    if (input.fp && input.fp !== fp) return { ok: false, reason: "fp-mismatch" }
    return { ok: true, kind, content, mime, size: bytes.length, fp, binary: true }
  }

  return { ok: false, reason: "kind-not-allowed" }
}

/**
 * منع حلقة الاتجاهين: بصمة طُبّقت للتو من جهاز، فإذا عادت من جهاز آخر
 * خلال النافذة فهي صدى التطبيق لا نسخة جديدة. نفس الجهاز يعيد النسخ بحرية.
 */
export class ClipLoopGuard {
  private last: { fp: string; deviceId: string; at: number } | null = null
  constructor(private windowMs = 15_000) {}

  /** true = صدى يجب إسقاطه */
  isEcho(fp: string, deviceId: string, now = Date.now()): boolean {
    const l = this.last
    return !!l && l.fp === fp && l.deviceId !== deviceId && now - l.at < this.windowMs
  }

  record(fp: string, deviceId: string, now = Date.now()): void {
    this.last = { fp, deviceId, at: now }
  }
}
