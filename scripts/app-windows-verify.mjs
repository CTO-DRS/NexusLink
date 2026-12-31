#!/usr/bin/env bun
// نوافذ التطبيقات §48: رفض بلا موافقة/إيقاف، سقف، إدخال موجه، تنظيف.
import assert from "node:assert"
import { AppWindowRegistry, validPkg, APP_WINDOWS_MAX } from "../src/lib/nexus/app-windows-core.ts"

let n = 0
const eq = (a, b) => { assert.equal(a, b); n++ }

// إيقاف افتراضي وبلا موافقة: رفض صريح لا إطلاق
eq(new AppWindowRegistry(false, true).open("com.example.app", "x").reason, "feature-off")
eq(new AppWindowRegistry(true, false).open("com.example.app", "x").reason, "no-mediaprojection-consent")
// حزمة غير صالحة
eq(validPkg("com.example.app"), true)
eq(validPkg("not a pkg; rm"), false)
eq(new AppWindowRegistry(true, true).open("../etc", "x").reason, "bad-package")

const r = new AppWindowRegistry(true, true)
const a = r.open("com.example.a", "أ")
eq(a.state, "launching")
eq(r.open("com.example.a", "أ").reason, "already-open")
eq(r.markStreaming(a.id), true)
eq(r.markStreaming(a.id), false) // لا انتقال مكرر
// إدخال موجه لنافذته فقط وداخل حدودها
eq(r.routeInput(a.id, 0.5, 0.5).ok, true)
eq(r.routeInput(a.id, 1.2, 0.5).reason, "outside-window")
eq(r.routeInput("aw-999", 0.5, 0.5).reason, "no-window")
// سقف النوافذ ومنافذ متميزة
const ports = new Set([a.port])
for (let i = 1; i < APP_WINDOWS_MAX; i++) {
  const w = r.open(`com.example.w${i}`, "w")
  eq(w.state, "launching"); ports.add(w.port)
}
eq(ports.size, APP_WINDOWS_MAX)
eq(r.open("com.example.extra", "x").reason, "window-limit")
// إغلاق ينظف ويحرر المنفذ والحزمة
eq(r.close(a.id), true)
eq(r.close(a.id), false)
eq(r.routeInput(a.id, 0.5, 0.5).reason, "no-window")
const again = r.open("com.example.a", "أ")
eq(again.state, "launching"); eq(again.port, a.port)
// سحب الموافقة أو الإيقاف يغلق الكل
r.setConsent(false)
eq(r.list().length, 0)
const r2 = new AppWindowRegistry(true, true)
r2.open("com.example.b", "ب")
r2.setEnabled(false)
eq(r2.list().length, 0)

console.log(`app-windows-verify: ${n}/${n}`)
