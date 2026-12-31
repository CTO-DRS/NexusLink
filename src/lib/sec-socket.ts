"use client"
// NexusLink — المرحلة 10: عميل قناة الأمان (قناة security الموحدة)
// §52: بمفتاح محلي nexuslink.nexuswire.security=1 يمر عبر NexusWire
// بترحيل مباشر؛ حمولات E2E مغلفة كما هي لا تُفك في النقل. حذفه
// يرجع قناة socket.io الموحدة حرفيًا.
import { channelSocket, type ChannelSocket } from "./unified-socket"
import { nexusWireChannelSocket, nexusWireEnabled } from "./nexuswire-socket"

let socket: ChannelSocket | null = null

export function getSecSocket(): ChannelSocket {
  if (!socket) {
    socket = nexusWireEnabled("security")
      ? nexusWireChannelSocket("security")
      : channelSocket("security")
    ;(window as unknown as { __nexusSecSocket?: ChannelSocket }).__nexusSecSocket = socket
  }
  return socket
}
