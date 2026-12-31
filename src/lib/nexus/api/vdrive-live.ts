// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import type { CoreRequest } from "../core-api"
// NexusLink — ترحيل القرص الافتراضي الحي (عقد §49)
// Rust (loopback) ← هنا ← جسر guard ← وكيل الهاتف بـack ومهلة.
// loopback حصرًا: أي واصل عبر البوابة من الشبكة يُرفض قبل أي ترحيل.
import { ensureGuardBridge, guardRequestAgent } from "@/lib/nexus/guard-bridge"
import { guardPcOnly } from "@/lib/nexus/http-guard"
import {
  VDRIVE_LIVE_EVENT, capVDriveLiveReply, parseVDriveLiveRequest,
} from "@/lib/nexus/vdrive-live-core"


export async function POST(req: CoreRequest) {
  if (!guardPcOnly(req, "transfer.denied", "vdrive-live")) {
    return Response.json({ ok: false, error: "pc-only" }, { status: 403 })
  }
  const parsed = parseVDriveLiveRequest(await req.json().catch(() => null))
  if (!parsed) {
    return Response.json({ ok: false, error: "invalid-request" }, { status: 400 })
  }
  ensureGuardBridge()
  try {
    const reply = await guardRequestAgent(VDRIVE_LIVE_EVENT, parsed, parsed.timeoutMs)
    return Response.json(capVDriveLiveReply(parsed.op, reply))
  } catch (e) {
    const error = e instanceof Error ? e.message : "io"
    return Response.json({ ok: false, error }, { status: 502 })
  }
}
