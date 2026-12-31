// §57 طبقة تخزين خاصة — المدخل. الافتراضي محركنا فوق SQLite
// المدمج؛ NEXUS_STORE=prisma رجوع صريح لعميل Prisma ما دامت
// حزمه موجودة (تخرج بعد إثبات جهاز/حزمة، لا قبل).
import { openStore } from "./driver"
import { StoreEngine } from "./engine"
import type { Row } from "./sql"

export function createStoreClient(): Row {
  return new StoreEngine(openStore(process.env.DATABASE_URL)).client()
}
