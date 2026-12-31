// §57 فحص طبقة التخزين الخاصة — على نسخة من بذرة المستودع
// الحقيقية (قاعدة Prisma قائمة) وعلى قاعدة فارغة. لا يمس الأصل.
import { copyFileSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

let pass = 0, fail = 0
const ok = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? "✓" : "✗"} ${name}`) }
const dir = mkdtempSync(join(tmpdir(), "nx-store-"))
const seedCopy = join(dir, "seed.db")
copyFileSync(new URL("../db/custom.db", import.meta.url), seedCopy)

process.env.DATABASE_URL = `file:${seedCopy}`
const { createStoreClient } = await import("../src/lib/nexus/store/index.ts")
const db = createStoreClient()

const clipsBefore = await db.prodClip.count()
ok("بذرة قائمة تُقرأ", clipsBefore > 0)
const state = await db.prodState.findUnique({ where: { id: "main" } })
ok("عمود ناقص في بذرة قديمة أُضيف إضافيًا", state && state.clipBinary === false)
ok("تاريخ يعود Date وبوليان يعود boolean",
  state.updatedAt instanceof Date && typeof state.photoSync === "boolean")

const clip = await db.prodClip.create({ data: { deviceId: "verify", deviceName: "فحص", content: "مرحبا" } })
ok("إنشاء بمعرف مولّد وافتراضيات", !!clip.id && clip.kind === "text" && clip.createdAt instanceof Date)
const upd = await db.prodClip.update({ where: { id: clip.id }, data: { size: { increment: 5 } } })
ok("increment", upd.size === 5)
const found = await db.prodClip.findMany({
  where: { OR: [{ content: { contains: "مرحب" } }, { deviceId: { in: ["nope"] } }] },
  orderBy: { createdAt: "desc" }, take: 5, select: { id: true, content: true },
})
ok("where OR/contains/in وselect", found.some((c) => c.id === clip.id) && !("deviceId" in found[0]))

const conv = await db.nexusConversation.upsert({
  where: { address: "+966500000000" },
  update: { unread: { increment: 1 } },
  create: { address: "+966500000000", unread: 1 },
})
const conv2 = await db.nexusConversation.upsert({
  where: { address: "+966500000000" },
  update: { unread: { increment: 1 } },
  create: { address: "+966500000000", unread: 1 },
})
ok("upsert ينشئ ثم يحدّث", conv.id === conv2.id && conv2.unread === 2)
await db.nexusMessage.create({ data: { conversationId: conv.id, body: "سلام", direction: "in" } })
const withMsgs = await db.nexusConversation.findUnique({
  where: { id: conv.id }, include: { messages: { orderBy: { createdAt: "asc" } } },
})
ok("include علاقة لأكثر", withMsgs.messages.length === 1 && withMsgs.messages[0].body === "سلام")
const msgInc = await db.nexusMessage.findFirst({ where: { conversationId: conv.id }, include: { conversation: { select: { address: true } } } })
ok("include علاقة لواحد", msgInc.conversation.address === "+966500000000")
await db.nexusConversation.delete({ where: { id: conv.id } })
ok("حذف متسلسل Cascade", (await db.nexusMessage.count({ where: { conversationId: conv.id } })) === 0)

const agg = await db.prodClip.aggregate({ _count: { _all: true }, _sum: { size: true } })
ok("aggregate", agg._count._all === clipsBefore + 1 && agg._sum.size >= 5)
const grp = await db.prodClip.groupBy({ by: ["deviceId"], _count: { _all: true }, orderBy: { _count: { deviceId: "desc" } }, take: 3 })
ok("groupBy", grp.length > 0 && grp[0]._count._all >= 1)

let threw = false
try { await db.prodClip.update({ where: { id: "غير-موجود" }, data: { size: 1 } }) } catch { threw = true }
ok("update لغير موجود يرمي لا يصمت", threw)
threw = false
try { await db.nexusContact.create({ data: { name: "أ", phone: "+1" } }); await db.nexusContact.create({ data: { name: "ب", phone: "+1" } }) } catch { threw = true }
ok("قيد فريد يرمي", threw)
const many = await db.nexusContact.createMany({
  data: [{ name: "ج", phone: "+1" }, { name: "د", phone: "+2" }], skipDuplicates: true,
})
ok("createMany skipDuplicates", many.count === 1)
ok("raw query/execute", (await db.$queryRawUnsafe("PRAGMA table_info(\"ProdClip\")")).length > 5
  && (await db.$executeRawUnsafe("UPDATE \"ProdClip\" SET \"size\" = \"size\" WHERE \"id\" = ?", clip.id)) === 1)
await db.prodClip.delete({ where: { id: clip.id } })
ok("لا فقد: عدّ البذرة عاد كما كان", (await db.prodClip.count()) === clipsBefore)
await db.$disconnect()

// قاعدة فارغة: كل الجداول تنشأ وتعمل
process.env.DATABASE_URL = `file:${join(dir, "fresh.db")}`
const db2 = createStoreClient()
const s2 = await db2.prodState.upsert({ where: { id: "main" }, update: {}, create: { id: "main" } })
ok("قاعدة فارغة تنشأ بافتراضيات المخطط", s2.network === "منزل-5GHz" && s2.clipMode === "auto")
const tables = await db2.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type='table'")
ok("كل نماذج المخطط جداول", tables.length >= 26)
await db2.$disconnect()
rmSync(dir, { recursive: true, force: true })
console.log(`\nstore-verify: ${pass}/${pass + fail}`)
process.exit(fail ? 1 : 0)
