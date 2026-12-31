"use client"
// NexusLink — اتصال القناة الموحدة مع جسر Nexus Protocol + إجراءات الطرف المرسل
import { channelSocket, type ChannelSocket } from "./unified-socket"
import { nexusWireChannelSocket, nexusWireEnabled } from "./nexuswire-socket"

let socket: ChannelSocket | null = null

export function getCommsSocket(): ChannelSocket {
  if (!socket) {
    socket = nexusWireEnabled("comms") ? nexusWireChannelSocket("comms") : channelSocket("comms")
  }
  return socket
}

// ---------- إجراءات: الكمبيوتر → الهاتف ----------

/** رد سريع من إشعار (للتطبيقات الداعمة) */
export function quickReply(
  n: { id: string; appId: string; appName: string; replyToken?: string | null },
  text: string,
) {
  if (n.replyToken) {
    // رد حقيقي: الجسر يوجّهه لوكيل الهاتف الذي ينفّذ RemoteInput.
    getCommsSocket().emit("notif:reply", { token: n.replyToken, text })
    return
  }
  getCommsSocket().emit("phone:reply-action", {
    notifId: n.id,
    appId: n.appId,
    appName: n.appName,
    text,
  })
}

/** إرسال SMS من الكمبيوتر */
export function sendSmsToPhone(messageId: string, address: string, body: string, contactName?: string | null) {
  getCommsSocket().emit("phone:sms-send", { messageId, address, body, contactName: contactName ?? undefined })
}

/** طلب اتصال صادر من الكمبيوتر */
export function dialFromPc(callId: string, number: string, contactName?: string | null) {
  getCommsSocket().emit("phone:call-dial", { callId, number, contactName: contactName ?? undefined })
}

export function answerCall(callId: string) {
  getCommsSocket().emit("phone:call-answer", { callId })
}

export function rejectCall(callId: string) {
  getCommsSocket().emit("phone:call-reject", { callId })
}

export function endCallOnPhone(callId: string, durationSec: number, direction: "in" | "out", number: string, contactName?: string | null) {
  getCommsSocket().emit("phone:call-end", { callId, durationSec, direction, number, contactName: contactName ?? undefined })
}

/** مزامنة وضع عدم الإزعاج → الهاتف */
export function pushDndToPhone(enabled: boolean) {
  getCommsSocket().emit("phone:dnd-set", { enabled })
}

/** أزرار محاكي الهاتف */
export function simulate(kind: string) {
  getCommsSocket().emit("phone:simulate", { kind })
}

export function setAutoMode(enabled: boolean) {
  getCommsSocket().emit("phone:auto-mode", { enabled })
}
