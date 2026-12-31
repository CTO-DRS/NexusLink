// §49 — تحقق ترحيل القرص الحي: حدود ومسارات وردود مسقوفة.
// مرآة مستقلة لمنطق vdrive-live-core.ts.
import assert from "node:assert"
const WIRE = 256 * 1024
const OPS = new Set(["stat","list","read","write","create","mkdir","remove","rename","truncate"])
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i
function safeRelPath(raw) {
  if (typeof raw !== "string" || raw.length > 1024 || raw.includes("\0")) return null
  const u = raw.replace(/\\/g, "/")
  if (/^[a-zA-Z]:/.test(u) || u.startsWith("//")) return null
  const parts = []
  for (const part of u.split("/")) {
    if (part === "" || part === ".") continue
    if (part === ".." || part.length > 255 || part.endsWith(".") ||
        part.endsWith(" ") || RESERVED.test(part)) return null
    parts.push(part)
  }
  return parts.length > 32 ? null : parts.join("/")
}
function parse(raw) {
  if (!raw || typeof raw !== "object") return null
  if (!Number.isSafeInteger(raw.id) || raw.id < 1 || !OPS.has(raw.op)) return null
  const path = safeRelPath(raw.path ?? "")
  if (path === null) return null
  if (raw.op === "read" && (raw.len < 0 || raw.len > WIRE)) return null
  if (raw.op === "write" &&
      Buffer.from(String(raw.dataB64 ?? ""), "base64").length > WIRE) return null
  if (raw.op === "rename") {
    const to = safeRelPath(raw.to ?? "")
    if (!to || !path || to.startsWith(path + "/")) return null
  }
  return { ...raw, path, timeoutMs: Math.min(30000, Math.max(100, raw.timeoutMs || 8000)) }
}
let passed = 0
const check = (n, c) => { assert(c, n); passed++ }
check("طلب صالح يمر", parse({ id: 1, op: "list", path: "DCIM" })?.path === "DCIM")
check("هروب يُرفض", parse({ id: 1, op: "read", path: "../etc", len: 1 }) === null)
check("محرك يُرفض", parse({ id: 1, op: "stat", path: "C:/x" }) === null)
check("محجوز يُرفض", parse({ id: 1, op: "create", path: "CON.txt" }) === null)
check("عملية مجهولة تُرفض", parse({ id: 1, op: "exec", path: "a" }) === null)
check("قراءة فوق قطعة السلك تُرفض",
  parse({ id: 1, op: "read", path: "a", len: WIRE + 1 }) === null)
check("كتابة فوق قطعة السلك تُرفض", parse({ id: 1, op: "write", path: "a",
  dataB64: Buffer.alloc(WIRE + 1).toString("base64") }) === null)
check("إعادة تسمية لداخل النفس تُرفض",
  parse({ id: 1, op: "rename", path: "a", to: "a/b" }) === null)
check("مهلة تُحصَر", parse({ id: 1, op: "stat", path: "a", timeoutMs: 999999 })
  .timeoutMs === 30000)
check("معرّف فاسد يُرفض", parse({ id: 0, op: "stat", path: "a" }) === null)
console.log(`vdrive-live-verify: ${passed}/10`)
