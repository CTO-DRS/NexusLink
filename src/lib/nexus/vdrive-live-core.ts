// NexusLink — تحقق طلبات القرص الافتراضي الحي (عقد §49)
// ترحيل loopback فقط: Rust ← Next ← جسر guard ← وكيل الهاتف بـack.
// هنا تحقق شكل وحدود قبل أن يلمس الطلب الهاتف؛ الموافقة والجذر
// المصرح به يفرضهما الهاتف نفسه، لا هذا الترحيل.

export const VDRIVE_LIVE_EVENT = "vdrive:op"
export const WIRE_CHUNK = 256 * 1024
export const MAX_TIMEOUT_MS = 30_000

const OPS = new Set(["stat", "list", "read", "write", "create", "mkdir", "remove", "rename", "truncate"])
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i

export function safeRelPath(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 1024 || raw.includes("\0")) return null
  const unified = raw.replace(/\\/g, "/")
  if (/^[a-zA-Z]:/.test(unified) || unified.startsWith("//")) return null
  const parts: string[] = []
  for (const part of unified.split("/")) {
    if (part === "" || part === ".") continue
    if (part === ".." || part.length > 255 || part.endsWith(".") || part.endsWith(" ")
      || RESERVED.test(part)) return null
    parts.push(part)
  }
  if (parts.length > 32) return null
  return parts.join("/")
}

export interface VDriveLiveRequest {
  id: number
  op: string
  path: string
  to?: string
  off?: number
  len?: number
  size?: number
  dataB64?: string
  timeoutMs: number
}

export function parseVDriveLiveRequest(raw: unknown): VDriveLiveRequest | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  const id = Number(r.id)
  const op = String(r.op ?? "")
  if (!Number.isSafeInteger(id) || id < 1 || !OPS.has(op)) return null
  const path = safeRelPath(r.path ?? "")
  if (path === null) return null
  const out: VDriveLiveRequest = {
    id, op, path,
    timeoutMs: Math.min(MAX_TIMEOUT_MS, Math.max(100, Number(r.timeoutMs) || 8000)),
  }
  if (op === "rename") {
    const to = safeRelPath(r.to ?? "")
    if (!to || !path || to.startsWith(path + "/")) return null
    out.to = to
  }
  if (op === "read" || op === "write") {
    const off = Number(r.off ?? 0)
    if (!Number.isSafeInteger(off) || off < 0) return null
    out.off = off
  }
  if (op === "read") {
    const len = Number(r.len ?? 0)
    if (!Number.isSafeInteger(len) || len < 0 || len > WIRE_CHUNK) return null
    out.len = len
  }
  if (op === "write") {
    if (typeof r.dataB64 !== "string" || r.dataB64.length > Math.ceil(WIRE_CHUNK / 3) * 4 + 4) return null
    if (Buffer.from(r.dataB64, "base64").length > WIRE_CHUNK) return null
    out.dataB64 = r.dataB64
  }
  if (op === "truncate") {
    const size = Number(r.size ?? -1)
    if (!Number.isSafeInteger(size) || size < 0 || size > 8 * 1024 ** 3) return null
    out.size = size
  }
  if ((op === "create" || op === "mkdir" || op === "remove") && !path) return null
  return out
}

/** رد الهاتف يُسقَّف قبل عودته لـRust: لا قائمة أو بيانات فوق الحد. */
export function capVDriveLiveReply(op: string, raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return { ok: false, error: "bad-reply" }
  const r = raw as Record<string, unknown>
  if (r.ok !== true) return { ok: false, error: String(r.error ?? "io").slice(0, 64) }
  if (op === "list" && Array.isArray(r.entries)) {
    return { ok: true, entries: r.entries.slice(0, 4096) }
  }
  if (op === "read" && typeof r.dataB64 === "string"
    && r.dataB64.length > Math.ceil(WIRE_CHUNK / 3) * 4 + 4) {
    return { ok: false, error: "too-large" }
  }
  return r
}
