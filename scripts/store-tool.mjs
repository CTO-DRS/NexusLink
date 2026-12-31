// §57 أداة مخطط التخزين الخاص — بديل أدوات العميل الخارجي.
// ensure: يفتح القاعدة فيضمن المخطط إضافيًا (جداول/أعمدة/فهارس
// ناقصة، لا مساس بقائم) ثم يغلق. check: يتحقق أن جداول النماذج
// الـ26 كلها موجودة ويعدّ صفوفها. لا حذف ولا إعادة ضبط هنا:
// إعادة الضبط حذف ملف القاعدة يدويًا بعد نسخة احتياطية.
import { createStoreClient } from "../src/lib/nexus/store/index.ts"
import { MODELS } from "../src/lib/nexus/store/models.ts"

const cmd = process.argv[2] ?? "check"
if (!["ensure", "check"].includes(cmd)) {
  console.error(`store-tool: أمر مجهول «${cmd}» — ensure أو check`)
  process.exit(2)
}
const db = createStoreClient()
try {
  const tables = await db.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type='table'")
  const have = new Set(tables.map((t) => t.name))
  const missing = Object.keys(MODELS).filter((m) => !have.has(m))
  if (missing.length) {
    console.error(`store-tool: جداول ناقصة: ${missing.join(", ")}`)
    process.exit(1)
  }
  let rows = 0
  for (const m of Object.keys(MODELS)) {
    const r = await db.$queryRawUnsafe(`SELECT COUNT(*) AS c FROM "${m}"`)
    rows += Number(r[0].c)
  }
  console.log(`store-tool ${cmd}: ${Object.keys(MODELS).length} جدولًا، ${rows} صفًا — المخطط مضمون إضافيًا`)
} finally {
  await db.$disconnect()
}
