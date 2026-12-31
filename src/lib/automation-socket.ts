"use client"
// NexusLink — عميل القناة الموحدة لمحرك الروتينات (عقد §26 — قناة automation الموحدة)
import { channelSocket, type ChannelSocket } from "./unified-socket"
import { nexusWireChannelSocket, nexusWireEnabled } from "./nexuswire-socket"
import type { AutoRule, AutoTrigger } from "./nexus/automation-types"

let socket: ChannelSocket | null = null

export function getAutomationSocket(): ChannelSocket {
  if (!socket) {
    // §52 NexusWire إيقاف افتراضي: مفتاح محلي صريح فقط، وإلا socket.io
    socket = nexusWireEnabled("automation")
      ? nexusWireChannelSocket("automation")
      : channelSocket("automation")
    // تسهيل التشخيص والاختبار من الكونسول
    ;(window as unknown as { __nexusAutoSocket?: ChannelSocket }).__nexusAutoSocket = socket
  }
  return socket
}

/** طلب لقطة الحالة الكاملة من المحرك. */
export function autoRefresh() {
  getAutomationSocket().emit("rules:list")
}

/** إنشاء/تعديل قاعدة (id موجود = تعديل). */
export function autoRuleUpsert(rule: Omit<AutoRule, "createdAt" | "lastFiredAt" | "fireCount" | "id"> & { id?: string }) {
  getAutomationSocket().emit("rule:upsert", { rule, id: rule.id })
}

/** حذف قاعدة. */
export function autoRuleDelete(id: string) {
  getAutomationSocket().emit("rule:delete", { id })
}

/** تفعيل/تعطيل قاعدة. */
export function autoRuleToggle(id: string, enabled: boolean) {
  getAutomationSocket().emit("rule:toggle", { id, enabled })
}

/** تشغيل قاعدة يدويًا الآن (اختبار). */
export function autoRuleRunNow(id: string) {
  getAutomationSocket().emit("rule:run-now", { id })
}

/** تفريغ سجل التشغيل. */
export function autoLogClear() {
  getAutomationSocket().emit("log:clear")
}

/** تعليم كل التنبيهات غير المرئية كمقروءة (§26.ح) — رسوخًا في SQLite. */
export function autoAlertsMarkSeen() {
  getAutomationSocket().emit("alerts:mark-seen")
}

/** فحص التاريخ الحي لمشغّل تاريخي من المحرر (§26.ي) — قراءة محضة: النتيجة عبر
 *  auto:test-result للمطالب حصرًا (لا سجل ولا ترسيخ ولا مسٍّ للتسليح). */
export function autoTestTrigger(trigger: AutoTrigger) {
  getAutomationSocket().emit("rule:test", { trigger })
}
