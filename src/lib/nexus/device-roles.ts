// أدوار الأجهزة (طلب المالك 2026-12-31): «مالك» = كل شيء، «ضيف» = ملفات فقط.
// ============================================================================
// · الضيف يرسل ويستلم ملفات (نقل + تصفح ملفات الهاتف) ولا شيء غيره:
//   لا تحكم بالشاشة (dev/p2p ctl-start مرفوض بسبب "guest")، لا مرآة إشعارات
//   (جسر الاتصالات يسقطها)، ولا فتح تلقائي لشاشة الهاتف على الكمبيوتر.
// · الدور يُحفظ في .zstate/device-roles.json لأن سجل الأجهزة في الذاكرة ويُعاد
//   تسجيله كل تشغيل؛ الافتراضي «مالك» (توافق مع كل الأجهزة المقترنة سابقًا).
// · دور الاقتران القادم يُحدَّد من مربع الاقتران (?role=guest على /api/devices/qr)
//   ويُستهلك مع أول اقتران جديد داخل نافذة الرمز نفسها.
import fs from "node:fs"
import path from "node:path"

export type DeviceRole = "owner" | "guest"

const ROLES_FILE =
  process.env.NEXUSLINK_ROLES_FILE || path.join(process.cwd(), ".zstate", "device-roles.json")

interface RolesState { guests: string[] }

const g = globalThis as unknown as { __nexusPendingRole?: DeviceRole }

function read(): RolesState {
  try {
    const j = JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ ROLES_FILE, "utf8")) as Partial<RolesState>
    return { guests: Array.isArray(j?.guests) ? j.guests.filter((x): x is string => typeof x === "string").slice(0, 500) : [] }
  } catch {
    return { guests: [] }
  }
}

function write(st: RolesState) {
  try {
    fs.mkdirSync(path.dirname(ROLES_FILE), { recursive: true })
    const tmp = `${ROLES_FILE}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(st, null, 2))
    fs.renameSync(tmp, ROLES_FILE)
  } catch { /* مجلد للقراءة فقط — يبقى الدور الافتراضي */ }
}

export function roleOf(deviceId: string | null | undefined): DeviceRole {
  if (!deviceId) return "owner"
  return read().guests.includes(deviceId) ? "guest" : "owner"
}

export function isGuest(deviceId: string | null | undefined): boolean {
  return roleOf(deviceId) === "guest"
}

export function setRole(deviceId: string, role: DeviceRole) {
  if (!deviceId) return
  const st = read()
  const has = st.guests.includes(deviceId)
  if (role === "guest" && !has) st.guests.push(deviceId)
  else if (role === "owner" && has) st.guests = st.guests.filter((x) => x !== deviceId)
  else return
  write(st)
}

export function setPendingPairRole(role: DeviceRole) {
  g.__nexusPendingRole = role
}

/** يُستهلك مرة واحدة مع أول اقتران جديد بعد إصدار الرمز */
export function takePendingPairRole(): DeviceRole {
  const r = g.__nexusPendingRole ?? "owner"
  g.__nexusPendingRole = "owner"
  return r
}
