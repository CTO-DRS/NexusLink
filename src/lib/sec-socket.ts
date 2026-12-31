"use client"
// NexusLink — المرحلة 10: عميل قناة الأمان (قناة security الموحدة)
import { channelSocket, type ChannelSocket } from "./unified-socket"

let socket: ChannelSocket | null = null

export function getSecSocket(): ChannelSocket {
  if (!socket) {
    socket = channelSocket("security")
    ;(window as unknown as { __nexusSecSocket?: ChannelSocket }).__nexusSecSocket = socket
  }
  return socket
}
