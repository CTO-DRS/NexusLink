// §57 محرك التخزين الخاص — سطح Prisma المستعمل فعليًا في المشروع
// (جُرد بالبحث: find/create/update/upsert/delete/count/aggregate/
// groupBy/raw) فوق SQLite مباشرة. العمليات متزامنة داخليًا وتعيد
// وعودًا فلا يتغير أي موقع نداء. خطأ قيد فريد يرمي كما يرمي
// Prisma، وupdate/delete لغير موجود يرمي لا يصمت.
import { randomBytes } from "node:crypto"
import type { Driver } from "./driver"
import { MODELS, type ModelDef } from "./models"
import { decodeRow, encode, fieldOf, orderSql, q, scalarFields, whereSql, type Row } from "./sql"

let counter = 0
function cuid(): string {
  counter = (counter + 1) % 0xffffff
  return `c${Date.now().toString(36)}${counter.toString(36).padStart(4, "0")}${randomBytes(8).toString("hex")}`
}

export class StoreEngine {
  private depth = 0
  private queue: Promise<unknown> = Promise.resolve()
  constructor(private d: Driver) {}

  // §62 بقايا: المعاملة المتزامنة الداخلية (createMany/upsert) بنقاط
  // حفظ عند التداخل بدل BEGIN داخل BEGIN الذي يرمي، وتراجع جزئي
  // لا يهدم معاملة خارجية قائمة.
  private tx<T>(fn: () => T): T {
    if (this.depth > 0) {
      const sp = `nx_sp_${this.depth}`
      this.d.exec(`SAVEPOINT ${sp}`)
      this.depth++
      try { const r = fn(); this.d.exec(`RELEASE ${sp}`); return r }
      catch (e) {
        try { this.d.exec(`ROLLBACK TO ${sp}`); this.d.exec(`RELEASE ${sp}`) } catch { /* منتهية */ }
        throw e
      } finally { this.depth-- }
    }
    this.d.exec("BEGIN IMMEDIATE")
    this.depth++
    try { const r = fn(); this.d.exec("COMMIT"); return r }
    catch (e) { try { this.d.exec("ROLLBACK") } catch { /* منتهية */ } throw e }
    finally { this.depth-- }
  }

  // معاملة $transaction غير المتزامنة: كانت تلتزم فور عودة الوعد
  // قبل تنفيذ العمل، فلا ذرية. الآن تنتظر الاكتمال، وتتسلسل مع
  // غيرها بطابور فلا تتداخل معاملتان على اتصال واحد، والمتداخلة
  // داخلها تمر بنقاط الحفظ. صيغة المصفوفة مرفوضة صراحة: وعودها
  // نُفذت عند إنشائها فادعاء ذريتها كاذب؛ صيغة الدالة هي العقد.
  private async txAsync<T>(fn: () => Promise<T> | T): Promise<T> {
    if (this.depth > 0) return fn()
    const run = async (): Promise<T> => {
      this.d.exec("BEGIN IMMEDIATE")
      this.depth++
      try { const r = await fn(); this.d.exec("COMMIT"); return r }
      catch (e) { try { this.d.exec("ROLLBACK") } catch { /* منتهية */ } throw e }
      finally { this.depth-- }
    }
    const p = this.queue.then(run, run)
    this.queue = p.catch(() => undefined)
    return p
  }

  private rows(model: string, args: Row = {}): Row[] {
    const w = whereSql(model, args.where as Row | undefined)
    let sql = `SELECT * FROM ${q(model)}${w.sql ? ` WHERE ${w.sql}` : ""}${orderSql(model, args.orderBy)}`
    const params = [...w.params]
    if (typeof args.take === "number") { sql += " LIMIT ?"; params.push(args.take) }
    if (typeof args.skip === "number") {
      if (typeof args.take !== "number") sql += " LIMIT -1"
      sql += " OFFSET ?"; params.push(args.skip)
    }
    return this.d.all(sql, params).map((r) => this.shape(model, decodeRow(MODELS[model], r), args))
  }

  private shape(model: string, row: Row, args: Row): Row {
    const m = MODELS[model]
    let out = row
    const select = args.select as Row | undefined
    if (select) {
      out = {}
      for (const [k, v] of Object.entries(select)) if (v) out[k] = row[k]
    }
    const include = args.include as Row | undefined
    if (include) {
      if (select) out = { ...out }
      for (const [relName, relArgs] of Object.entries(include)) {
        if (!relArgs) continue
        const rf = m.fields.find((f) => f.name === relName)
        if (!rf) throw new Error(`store: unknown relation ${model}.${relName}`)
        const target = rf.type.replace("[]", "").replace("?", "")
        const sub = (relArgs === true ? {} : relArgs) as Row
        if (rf.rel) {
          const fk = row[rf.rel.field]
          const found = fk == null ? null
            : this.rows(target, { ...sub, where: { [rf.rel.ref]: fk }, take: 1 })[0] ?? null
          out[relName] = found
        } else {
          const back = MODELS[target].fields.find((f) => f.rel && f.type.replace("?", "") === model)
          if (!back?.rel) throw new Error(`store: no back relation ${target}→${model}`)
          const idField = scalarFields(m).find((f) => f.id)?.name ?? "id"
          out[relName] = this.rows(target, {
            ...sub,
            where: { ...((sub.where as Row) ?? {}), [back.rel.field]: row[idField] },
          })
        }
      }
    }
    return out
  }

  private insertData(model: string, data: Row): Row {
    const m = MODELS[model]
    const now = new Date()
    const row: Row = {}
    for (const f of scalarFields(m)) {
      let v = data[f.name]
      if (v === undefined) {
        if (f.def === "cuid()") v = cuid()
        else if (f.def === "now()" || f.updatedAt) v = now
        else if (f.def === "autoincrement()") continue
        else if (f.def !== undefined) v = JSON.parse(f.def.replace(/'/g, '"')) as unknown
        else if (f.type.endsWith("?")) v = null
        else throw new Error(`store: missing required ${model}.${f.name}`)
      }
      row[f.name] = v
    }
    return row
  }

  private doInsert(model: string, data: Row): Row {
    const m = MODELS[model]
    const row = this.insertData(model, data)
    const cols = Object.keys(row)
    const r = this.d.run(
      `INSERT INTO ${q(model)} (${cols.map(q).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`,
      cols.map((c) => encode(fieldOf(m, c), row[c])),
    )
    const idField = scalarFields(m).find((f) => f.id)
    if (idField && row[idField.name] === undefined) row[idField.name] = r.lastId
    return decodeRow(m, row)
  }

  private updateData(model: string, data: Row): { sets: string[]; params: unknown[] } {
    const m = MODELS[model]
    const sets: string[] = []
    const params: unknown[] = []
    let touchedUpdatedAt = false
    for (const [k, v] of Object.entries(data)) {
      if (v === undefined) continue
      const f = fieldOf(m, k)
      if (!f) throw new Error(`store: unknown field ${model}.${k}`)
      if (f.updatedAt) touchedUpdatedAt = true
      if (v && typeof v === "object" && !(v instanceof Date)) {
        const o = v as Row
        if ("increment" in o) { sets.push(`${q(k)} = ${q(k)} + ?`); params.push(o.increment) }
        else if ("decrement" in o) { sets.push(`${q(k)} = ${q(k)} - ?`); params.push(o.decrement) }
        else if ("set" in o) { sets.push(`${q(k)} = ?`); params.push(encode(f, o.set)) }
        else throw new Error(`store: unsupported update op on ${k}`)
      } else { sets.push(`${q(k)} = ?`); params.push(encode(f, v)) }
    }
    const ua = scalarFields(m).find((f) => f.updatedAt)
    if (ua && !touchedUpdatedAt) { sets.push(`${q(ua.name)} = ?`); params.push(Date.now()) }
    return { sets, params }
  }

  private cascade(model: string, victims: Row[]): void {
    if (!victims.length) return
    const idField = scalarFields(MODELS[model]).find((f) => f.id)?.name ?? "id"
    const ids = victims.map((v) => v[idField])
    for (const [child, cm] of Object.entries(MODELS)) {
      for (const f of cm.fields) {
        if (f.rel?.onDelete === "Cascade" && f.type.replace("?", "") === model) {
          const grand = this.d.all(
            `SELECT * FROM ${q(child)} WHERE ${q(f.rel.field)} IN (${ids.map(() => "?").join(",")})`, ids)
          this.cascade(child, grand)
          this.d.run(`DELETE FROM ${q(child)} WHERE ${q(f.rel.field)} IN (${ids.map(() => "?").join(",")})`, ids)
        }
      }
    }
  }

  delegate(model: string) {
    const d = this.d
    const self = this
    const one = (args: Row = {}) => self.rows(model, { ...args, take: 1 })[0] ?? null
    return {
      findUnique: async (args: Row) => one(args),
      findFirst: async (args: Row = {}) => one(args),
      findMany: async (args: Row = {}) => self.rows(model, args),
      create: async (args: Row) => self.shape(model, self.doInsert(model, args.data as Row), args),
      createMany: async (args: Row) => self.tx(() => {
        let count = 0
        for (const data of args.data as Row[]) {
          try { self.doInsert(model, data); count++ }
          catch (e) { if (!args.skipDuplicates) throw e }
        }
        return { count }
      }),
      update: async (args: Row) => {
        const found = one({ where: args.where })
        if (!found) throw new Error(`store: ${model} record to update not found`)
        const w = whereSql(model, args.where as Row)
        const u = self.updateData(model, args.data as Row)
        if (u.sets.length) d.run(`UPDATE ${q(model)} SET ${u.sets.join(", ")} WHERE ${w.sql}`, [...u.params, ...w.params])
        return one({ where: args.where, select: args.select, include: args.include })
      },
      updateMany: async (args: Row) => {
        const w = whereSql(model, args.where as Row | undefined)
        const u = self.updateData(model, args.data as Row)
        if (!u.sets.length) return { count: 0 }
        const r = d.run(`UPDATE ${q(model)} SET ${u.sets.join(", ")}${w.sql ? ` WHERE ${w.sql}` : ""}`,
          [...u.params, ...w.params])
        return { count: r.changes }
      },
      upsert: async (args: Row) => self.tx(() => {
        const found = one({ where: args.where })
        if (found) {
          const w = whereSql(model, args.where as Row)
          const u = self.updateData(model, (args.update as Row) ?? {})
          if (u.sets.length) d.run(`UPDATE ${q(model)} SET ${u.sets.join(", ")} WHERE ${w.sql}`, [...u.params, ...w.params])
        } else self.doInsert(model, args.create as Row)
        return one({ where: args.where, select: args.select, include: args.include })
      }),
      delete: async (args: Row) => {
        const found = one({ where: args.where })
        if (!found) throw new Error(`store: ${model} record to delete not found`)
        return self.tx(() => {
          self.cascade(model, [found])
          const w = whereSql(model, args.where as Row)
          d.run(`DELETE FROM ${q(model)} WHERE ${w.sql}`, w.params)
          return found
        })
      },
      deleteMany: async (args: Row = {}) => self.tx(() => {
        const w = whereSql(model, args.where as Row | undefined)
        const victims = d.all(`SELECT * FROM ${q(model)}${w.sql ? ` WHERE ${w.sql}` : ""}`, w.params)
        self.cascade(model, victims)
        const r = d.run(`DELETE FROM ${q(model)}${w.sql ? ` WHERE ${w.sql}` : ""}`, w.params)
        return { count: r.changes }
      }),
      count: async (args: Row = {}) => {
        const w = whereSql(model, args.where as Row | undefined)
        const r = d.get(`SELECT COUNT(*) AS c FROM ${q(model)}${w.sql ? ` WHERE ${w.sql}` : ""}`, w.params)
        return Number(r?.c ?? 0)
      },
      aggregate: async (args: Row = {}) => {
        const w = whereSql(model, args.where as Row | undefined)
        const out: Row = {}
        const sel: string[] = []
        const map: [string, string][] = []
        for (const kind of ["_count", "_sum", "_avg", "_min", "_max"]) {
          const spec = args[kind] as Row | undefined
          if (!spec) continue
          out[kind] = {}
          for (const f of Object.keys(spec)) {
            if (!spec[f]) continue
            // §62: معرّف من المخطط حصرًا لا من مدخل — q تهرب الاقتباس
            // لكن التحقق يغلق الباب قبل SQL أصلًا.
            if (f !== "_all" && !fieldOf(MODELS[model], f)) throw new Error(`store: unknown aggregate field ${f}`)
            const fn = kind.slice(1).toUpperCase()
            const alias = `${kind}_${f}`
            sel.push(f === "_all" ? `COUNT(*) AS ${q(alias)}` : `${fn}(${q(f)}) AS ${q(alias)}`)
            map.push([kind, f])
          }
        }
        const r = d.get(`SELECT ${sel.join(", ") || "1"} FROM ${q(model)}${w.sql ? ` WHERE ${w.sql}` : ""}`, w.params) ?? {}
        for (const [kind, f] of map) (out[kind] as Row)[f] = r[`${kind}_${f}`] ?? null
        return out
      },
      groupBy: async (args: Row) => {
        const by = args.by as string[]
        for (const b of by) if (!fieldOf(MODELS[model], b)) throw new Error(`store: unknown groupBy field ${b}`)
        const w = whereSql(model, args.where as Row | undefined)
        const sel = [...by.map(q)]
        const kinds: string[] = []
        for (const kind of ["_count", "_sum", "_avg", "_min", "_max"]) {
          const spec = args[kind] as Row | undefined
          if (!spec) continue
          for (const f of Object.keys(spec)) {
            if (!spec[f]) continue
            if (f !== "_all" && !fieldOf(MODELS[model], f)) throw new Error(`store: unknown aggregate field ${f}`)
            const fn = kind.slice(1).toUpperCase()
            sel.push(f === "_all" ? `COUNT(*) AS ${q(`${kind}_${f}`)}` : `${fn}(${q(f)}) AS ${q(`${kind}_${f}`)}`)
            kinds.push(`${kind}.${f}`)
          }
        }
        let sql = `SELECT ${sel.join(", ")} FROM ${q(model)}${w.sql ? ` WHERE ${w.sql}` : ""} GROUP BY ${by.map(q).join(", ")}`
        const ob = args.orderBy as Row | undefined
        if (ob) {
          const parts: string[] = []
          for (const [k, v] of Object.entries(ob)) {
            if (k === "_count") {
              for (const [f, dir] of Object.entries(v as Row)) parts.push(`${q(`_count_${f}`)} ${dir === "desc" ? "DESC" : "ASC"}`)
            } else parts.push(`${q(k)} ${v === "desc" ? "DESC" : "ASC"}`)
          }
          if (parts.length) sql += ` ORDER BY ${parts.join(", ")}`
        }
        const params = [...w.params]
        if (typeof args.take === "number") { sql += " LIMIT ?"; params.push(args.take) }
        return d.all(sql, params).map((r) => {
          const out: Row = {}
          for (const b of by) out[b] = decodeRow(MODELS[model], { [b]: r[b] })[b]
          for (const k of kinds) {
            const [kind, f] = k.split(".")
            out[kind] = { ...((out[kind] as Row) ?? {}), [f]: r[`${kind}_${f}`] ?? null }
          }
          return out
        })
      },
    }
  }

  client(): Row {
    const out: Row = {}
    for (const name of Object.keys(MODELS)) {
      out[name[0].toLowerCase() + name.slice(1)] = this.delegate(name)
    }
    out.$executeRawUnsafe = async (sql: string, ...params: unknown[]) =>
      this.d.run(sql, params).changes
    out.$queryRawUnsafe = async (sql: string, ...params: unknown[]) =>
      this.d.all(sql, params)
    out.$transaction = async (arg: unknown) => {
      if (typeof arg !== "function") {
        throw new Error("store: $transaction array form is not atomic here; use the function form")
      }
      return this.txAsync(() => (arg as (c: Row) => Promise<unknown>)(out))
    }
    out.$disconnect = async () => this.d.close()
    return out
  }
}
