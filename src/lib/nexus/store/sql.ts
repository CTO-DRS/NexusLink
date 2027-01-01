// §57 طبقة تخزين خاصة — بناء SQL من شروط بأسلوب Prisma المستعمل
// فعليًا في المشروع. كل قيمة تمر بمعامل مربوط، وكل اسم عمود يأتي
// من بيانات المخطط لا من مدخل مستخدم.
import { MODELS, type FieldDef, type ModelDef } from "./models"

export type Row = Record<string, unknown>

export function scalarFields(m: ModelDef): FieldDef[] {
  return m.fields.filter((f) => !f.rel && !f.type.endsWith("[]"))
}
export function fieldOf(m: ModelDef, name: string): FieldDef | undefined {
  return scalarFields(m).find((f) => f.name === name)
}
export const q = (s: string) => `"${s.replace(/"/g, '""')}"`

export function encode(f: FieldDef | undefined, v: unknown): unknown {
  if (v === null || v === undefined) return null
  if (v instanceof Date) return v.getTime()
  if (typeof v === "boolean") return v ? 1 : 0
  if (f?.type.startsWith("DateTime") && typeof v === "string") {
    const t = Date.parse(v)
    return Number.isNaN(t) ? v : t
  }
  return v
}

export function decodeRow(m: ModelDef, row: Row): Row {
  const out: Row = {}
  for (const f of scalarFields(m)) {
    const v = row[f.name]
    if (v === null || v === undefined) { out[f.name] = null; continue }
    if (f.type.startsWith("DateTime")) {
      out[f.name] = v instanceof Date ? v : new Date(typeof v === "number" ? v : Date.parse(String(v)))
    } else if (f.type.startsWith("Boolean")) out[f.name] = v === 1 || v === true || v === "1"
    else if (f.type.startsWith("Int") || f.type.startsWith("Float")) out[f.name] = Number(v)
    else out[f.name] = v
  }
  return out
}

type Cond = { sql: string; params: unknown[] }
const OPS: Record<string, string> = {
  equals: "=", lt: "<", lte: "<=", gt: ">", gte: ">=",
}

function fieldCond(m: ModelDef, name: string, val: unknown): Cond {
  const f = fieldOf(m, name)
  if (!f) throw new Error(`store: unknown field ${name}`)
  const col = q(name)
  if (val === null) return { sql: `${col} IS NULL`, params: [] }
  if (val instanceof Date || typeof val !== "object") {
    return { sql: `${col} = ?`, params: [encode(f, val)] }
  }
  const parts: string[] = []
  const params: unknown[] = []
  for (const [op, v] of Object.entries(val as Row)) {
    if (v === undefined) continue
    if (Object.hasOwn(OPS, op)) {
      if (v === null) parts.push(op === "equals" ? `${col} IS NULL` : `${col} IS NOT NULL`)
      else { parts.push(`${col} ${OPS[op]} ?`); params.push(encode(f, v)) }
    } else if (op === "not") {
      if (v === null) parts.push(`${col} IS NOT NULL`)
      else if (typeof v === "object" && !(v instanceof Date)) {
        const inner = fieldCond(m, name, v)
        parts.push(`NOT (${inner.sql})`); params.push(...inner.params)
      } else { parts.push(`${col} <> ?`); params.push(encode(f, v)) }
    } else if (op === "in" || op === "notIn") {
      const arr = (v as unknown[]).filter((x) => x !== undefined)
      if (!arr.length) { parts.push(op === "in" ? "1=0" : "1=1"); continue }
      parts.push(`${col} ${op === "in" ? "IN" : "NOT IN"} (${arr.map(() => "?").join(",")})`)
      params.push(...arr.map((x) => encode(f, x)))
    } else if (op === "contains" || op === "startsWith" || op === "endsWith") {
      const esc = String(v).replace(/[\\%_]/g, (c) => `\\${c}`)
      const pat = op === "contains" ? `%${esc}%` : op === "startsWith" ? `${esc}%` : `%${esc}`
      parts.push(`${col} LIKE ? ESCAPE '\\'`); params.push(pat)
    } else throw new Error(`store: unsupported operator ${op}`)
  }
  // §62: شرط فارغ كان يتحول 1=1 فيمسح deleteMany الجدول كله
  if (!parts.length) throw new Error(`store: empty condition on ${name}`)
  return { sql: `(${parts.join(" AND ")})`, params }
}

export function whereSql(model: string, where: Row | undefined): Cond {
  const m = MODELS[model]
  if (!where) return { sql: "", params: [] }
  const parts: string[] = []
  const params: unknown[] = []
  for (const [k, v] of Object.entries(where)) {
    if (v === undefined) continue
    if (k === "OR" || k === "AND") {
      const subs = (Array.isArray(v) ? v : [v]).map((w) => whereSql(model, w as Row))
      const live = subs.filter((s) => s.sql)
      if (!live.length) throw new Error(`store: empty ${k} condition`)
      if (live.length) {
        parts.push(`(${live.map((s) => s.sql).join(k === "OR" ? " OR " : " AND ")})`)
        params.push(...live.flatMap((s) => s.params))
      }
    } else if (k === "NOT") {
      const sub = whereSql(model, v as Row)
      if (sub.sql) { parts.push(`NOT (${sub.sql})`); params.push(...sub.params) }
    } else if (!fieldOf(m, k) && v && typeof v === "object" && !(v instanceof Date)) {
      // مفتاح مركّب بأسلوب Prisma: feature_deviceId: { feature, deviceId }
      const sub = whereSql(model, v as Row)
      if (sub.sql) { parts.push(sub.sql); params.push(...sub.params) }
    } else {
      const c = fieldCond(m, k, v)
      parts.push(c.sql); params.push(...c.params)
    }
  }
  return { sql: parts.join(" AND "), params }
}

export function orderSql(model: string, orderBy: unknown): string {
  if (!orderBy) return ""
  const m = MODELS[model]
  const list = Array.isArray(orderBy) ? orderBy : [orderBy]
  const parts: string[] = []
  for (const o of list as Row[]) {
    for (const [k, v] of Object.entries(o)) {
      if (!fieldOf(m, k)) throw new Error(`store: unknown order field ${k}`)
      const dir = typeof v === "string" ? v : (v as Row)?.sort
      parts.push(`${q(k)} ${dir === "desc" ? "DESC" : "ASC"}`)
    }
  }
  return parts.length ? ` ORDER BY ${parts.join(", ")}` : ""
}
