// §57 سائق SQLite مدمج في بيئة التشغيل — bun:sqlite تحت Bun
// وnode:sqlite تحت Node 22+؛ صفر حزم خارجية. القاعدة نفسها
// ملف SQLite الذي كان Prisma يقرأه، فلا نقل بيانات ولا فقد.
import { mkdirSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, isAbsolute, join } from "node:path"
import { MODELS, type FieldDef } from "./models"
import { q, scalarFields, type Row } from "./sql"

export interface Driver {
  all(sql: string, params: unknown[]): Row[]
  get(sql: string, params: unknown[]): Row | undefined
  run(sql: string, params: unknown[]): { changes: number; lastId: number }
  exec(sql: string): void
  close(): void
}

function openRaw(path: string): Driver {
  const req = createRequire(import.meta.url)
  try {
    const { Database } = req("bun:sqlite")
    const db = new Database(path, { create: true })
    return {
      all: (s, p) => db.query(s).all(...(p as never[])) as Row[],
      get: (s, p) => (db.query(s).get(...(p as never[])) ?? undefined) as Row | undefined,
      run: (s, p) => {
        const r = db.query(s).run(...(p as never[]))
        return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) }
      },
      exec: (s) => db.exec(s),
      close: () => db.close(),
    }
  } catch { /* ليست Bun — جرّب Node */ }
  const { DatabaseSync } = req("node:sqlite")
  const db = new DatabaseSync(path)
  return {
    all: (s, p) => db.prepare(s).all(...(p as never[])) as Row[],
    get: (s, p) => db.prepare(s).get(...(p as never[])) as Row | undefined,
    run: (s, p) => {
      const r = db.prepare(s).run(...(p as never[]))
      return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) }
    },
    exec: (s) => db.exec(s),
    close: () => db.close(),
  }
}

// DATABASE_URL بأسلوب Prisma: file:مسار. النسبي يُحسم من مجلد
// prisma/ كما يفعل Prisma، والمطلق كما تضعه الحزمة الموزعة.
export function resolveDbPath(url: string | undefined): string {
  const raw = url && url.trim() ? url.trim() : "file:../db/custom.db"
  if (!raw.startsWith("file:")) throw new Error("store: DATABASE_URL must be file:… (SQLite)")
  let p = decodeURIComponent(raw.slice(5).split("?")[0])
  if (p === ":memory:") return p
  if (!isAbsolute(p)) p = join(process.cwd(), "prisma", p)
  return p
}

const SQL_TYPE: Record<string, string> = {
  String: "TEXT", Int: "INTEGER", Float: "REAL", Boolean: "BOOLEAN", DateTime: "DATETIME",
}
function columnDef(f: FieldDef): string {
  const base = f.type.replace("?", "")
  let s = `${q(f.name)} ${SQL_TYPE[base] ?? "TEXT"}`
  if (f.id) s += base === "Int" && f.def === "autoincrement()" ? " PRIMARY KEY AUTOINCREMENT" : " PRIMARY KEY"
  if (!f.type.endsWith("?") && !f.id) s += " NOT NULL"
  if (f.def !== undefined && !["cuid()", "now()", "autoincrement()"].includes(f.def)) {
    s += ` DEFAULT ${f.def}`
  } else if (f.def === "now()") s += " DEFAULT CURRENT_TIMESTAMP"
  return s
}

// ضمان إضافي بحت (§23): جداول وأعمدة وفهارس ناقصة تُنشأ، ولا
// يُحذف ولا يُعدَّل قائم. قاعدة قديمة تنقصها أعمدة أحدث (وجدنا
// ProdState بلا clipBinary في بذرة المستودع) تعمل بلا كسر.
export function ensureSchema(d: Driver): void {
  for (const [name, m] of Object.entries(MODELS)) {
    const cols = scalarFields(m).map(columnDef).join(", ")
    d.exec(`CREATE TABLE IF NOT EXISTS ${q(name)} (${cols})`)
    const have = new Set(d.all(`PRAGMA table_info(${q(name)})`, []).map((r) => String(r.name)))
    for (const f of scalarFields(m)) {
      if (have.has(f.name)) continue
      const base = f.type.replace("?", "")
      let def = `${q(f.name)} ${SQL_TYPE[base] ?? "TEXT"}`
      if (!f.type.endsWith("?")) {
        const dflt = f.def !== undefined && !["cuid()", "now()", "autoincrement()"].includes(f.def)
          ? f.def : base === "String" ? "''" : "0"
        def += ` NOT NULL DEFAULT ${dflt}`
      }
      d.exec(`ALTER TABLE ${q(name)} ADD COLUMN ${def}`)
    }
    for (const f of scalarFields(m)) {
      if (f.unique) d.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ${q(`${name}_${f.name}_key`)} ON ${q(name)}(${q(f.name)})`)
    }
    for (const u of m.uniques) {
      d.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ${q(`${name}_${u.join("_")}_key`)} ON ${q(name)}(${u.map(q).join(", ")})`)
    }
    for (const ix of m.indexes) {
      d.exec(`CREATE INDEX IF NOT EXISTS ${q(`${name}_${ix.join("_")}_idx`)} ON ${q(name)}(${ix.map(q).join(", ")})`)
    }
  }
}

export function openStore(url: string | undefined): Driver {
  const path = resolveDbPath(url)
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true })
  const d = openRaw(path)
  d.exec("PRAGMA busy_timeout = 5000")
  ensureSchema(d)
  return d
}
