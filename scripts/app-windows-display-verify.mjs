#!/usr/bin/env bun
// مستقبل نوافذ التطبيقات متعدد المنافذ §48: تخصيص منفذ لكل نافذة،
// توجيه إطار لبطاقته وحدها، رفض إطار مرآة/نافذة أخرى، إعادة استعمال
// منفذ بعد إغلاق، وامتلاء السقف. عزل المفاتيح نفسه في Rust/Kotlin
// بمفتاح مشتق لكل منفذ — هنا نواة التوجيه والتخصيص النقية.
import assert from "node:assert"
import {
  allocateWindowPort, frameBelongsToWindow,
  APP_WINDOW_PORT_BASE, APP_WINDOWS_MAX,
} from "../src/lib/nexus/app-windows-core.ts"

let n = 0
const eq = (a, b) => { assert.equal(a, b); n++ }

// تخصيص متسلسل من القاعدة بلا تكرار
const used = []
for (let i = 0; i < APP_WINDOWS_MAX; i++) {
  const p = allocateWindowPort(used)
  eq(p, APP_WINDOW_PORT_BASE + i)
  used.push(p)
}
// السقف ممتلئ: رفض صريح
eq(allocateWindowPort(used), null)
// إغلاق نافذة يحرر منفذها لإعادة الاستعمال دون مساس بغيرها
const freed = used.filter((p) => p !== APP_WINDOW_PORT_BASE + 1)
eq(allocateWindowPort(freed), APP_WINDOW_PORT_BASE + 1)
// منافذ غريبة خارج النطاق لا تستهلك خانات النوافذ
eq(allocateWindowPort([9999, 80]), APP_WINDOW_PORT_BASE)

// توجيه: إطار النافذة لبطاقتها وحدها
const win = { port: APP_WINDOW_PORT_BASE + 2 }
eq(frameBelongsToWindow({ port: win.port, window: true }, win), true)
// إطار نافذة أخرى لا يعبر
eq(frameBelongsToWindow({ port: win.port + 1, window: true }, win), false)
// إطار مرآة §47 على المنفذ نفسه لا يعبر لبطاقة نافذة
eq(frameBelongsToWindow({ port: win.port, window: false }, win), false)
// إطار قديم بلا وسم منفذ/نافذة مرفوض لا يُعرض تخمينًا
eq(frameBelongsToWindow({}, win), false)
eq(frameBelongsToWindow({ window: true }, win), false)

console.log(`app-windows-display-verify: ${n}/${n}`)
