"use client"
// NexusLink — عميل القناة الموحدة لجسر الإنتاجية (قناة prod الموحدة)
import { channelSocket, type ChannelSocket } from "./unified-socket"

let socket: ChannelSocket | null = null

export function getProdSocket(): ChannelSocket {
  if (!socket) {
    socket = channelSocket("prod")
    ;(window as unknown as { __nexusProdSocket?: ChannelSocket }).__nexusProdSocket = socket
  }
  return socket
}

// ---------- الحافظة الموحدة ----------

/** دفع عنصر حافظة من الهاتف (أو الكمبيوتر) — يُبث للجميع ويُخزن */
export function clipPush(d: {
  deviceId?: string; deviceName?: string; kind?: "text" | "image" | "file"
  content?: string; fileName?: string; filePath?: string; size?: number; mode?: "auto" | "manual"
}) {
  getProdSocket().emit("clip:push", d)
}

/** مسح الحافظة الموحدة */
export function clipClear() {
  getProdSocket().emit("clip:clear")
}

// ---------- التسليم: أكمل من حيث توقفت ----------

/** إرسال عنصر تسليم (رابط/فيديو/مقال) — موجود مسبقاً بمعرّف أو جديد */
export function handPush(d: { id?: string; deviceId?: string; deviceName?: string; kind?: string; title?: string; url?: string; position?: number }) {
  getProdSocket().emit("hand:push", d)
}

/** تعليم عنصر كمفتوح على جهاز */
export function handOpened(id: string, openedOn?: string) {
  getProdSocket().emit("hand:opened", { id, openedOn })
}

// ---------- الصور ----------

/** طلب توليد صورة جديدة على الهاتف ثم مزامنتها تلقائياً */
export function photoNewRequest() {
  getProdSocket().emit("photo:new-request")
}

// ---------- الشبكة ----------

/** تبديل الشبكة الحالية (محاكاة انتقال) — يطبّق الملف الشخصي المطابق */
export function netSet(network: string) {
  getProdSocket().emit("net:set", { network })
}
