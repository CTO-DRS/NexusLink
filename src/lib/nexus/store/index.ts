// §57 طبقة تخزين خاصة — المدخل. محركنا فوق SQLite المدمج حصرًا؛
// خرجت حزم العميل الخارجي وأدوات مخططه من الاعتماديات والبناء،
// ومصدر حقيقة المخطط models.ts (ملف المخطط القديم مرجع مجمّد لا
// يستعمله البناء). الرجوع: عكس دمج هذه الشريحة في git.
import { openStore } from "./driver"
import { StoreEngine } from "./engine"
import type { StoreClient } from "./client-types"

export type { StoreClient } from "./client-types"
export type * from "./client-types"

export function createStoreClient(url: string | undefined = process.env.DATABASE_URL): StoreClient {
  return new StoreEngine(openStore(url)).client() as unknown as StoreClient
}
