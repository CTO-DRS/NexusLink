// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
// GET /api/comms/contacts — جهات الاتصال (مزامنة من الهاتف)
import { db } from "@/lib/db"
import { ensureSeed, serContact } from "@/lib/nexus/comms-server"


export async function GET() {
  await ensureSeed()
  const rows = await db.nexusContact.findMany({ orderBy: [{ favorite: "desc" }, { name: "asc" }] })
  return Response.json({ contacts: rows.map(serContact) })
}
