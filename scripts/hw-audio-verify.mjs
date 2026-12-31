#!/usr/bin/env bun
// تشغيل صوت البث العتادي §47: إيقاف/كتم افتراضي، مزامنة مع مرساة
// الفيديو، إسقاط قديم وإعادة تثبيت، سقف طابور، ورفض pts فاسد.
import assert from "node:assert"
import { HwAudioSync } from "../src/lib/nexus/hw-audio-core.ts"

let n = 0
const eq = (a, b) => { assert.equal(a, b); n++ }
const near = (a, b) => { assert.ok(Math.abs(a - b) < 0.001, `${a} !~= ${b}`); n++ }
const DUR = 1024 / 48000 // إطار AAC واحد

// إيقاف افتراضي وكتم افتراضي: لا إطار يمر
const s = new HwAudioSync()
eq(s.plan(1_000_000, 10, DUR).play, false)
s.setEnabled(true)
eq(s.plan(1_000_000, 10, DUR).reason, "muted")
eq(s.droppedMuted, 1)

// رفع الكتم صريحًا: أول إطار بعد هامش البدء، والتالي بفارق pts
s.setMuted(false)
const a = s.plan(1_000_000, 10, DUR)
eq(a.play, true); near(a.startAtSec, 10.08)
const b = s.plan(1_021_333, 10.01, DUR)
eq(b.play, true); near(b.startAtSec, 10.08 + 0.021333)

// مزامنة مع مرساة الفيديو: صوت بنفس pts الفيديو يبدأ عند زمنها
const v = new HwAudioSync(); v.setEnabled(true); v.setMuted(false)
v.noteVideo(5_000_000, 20)
const c = v.plan(5_000_000, 20.02, DUR)
eq(c.play, true); near(c.startAtSec, 20.03) // لا بدء في الماضي
const d = v.plan(5_100_000, 20.05, DUR)
eq(d.play, true); near(d.startAtSec, 20.1)

// قديم فوق حد التأخير: يُسقط ويُعاد التثبيت، والتالي يمر
const e = v.plan(5_100_000, 21.0, DUR)
eq(e.play, false); eq(e.reason, "stale"); eq(v.resyncs, 1)
eq(v.plan(5_121_333, 21.0, DUR).play, true)

// قفزة أمامية (انحراف ساعة): إسقاط وإعادة تثبيت لا انتظار صامت
const f = v.plan(9_000_000, 21.1, DUR)
eq(f.play, false); eq(f.reason, "stale")

// سقف الطابور: إطارات أسرع من الزمن الحقيقي تُسقط فوق 600ms مجدولة
const q = new HwAudioSync(); q.setEnabled(true); q.setMuted(false)
let last
for (let i = 0; i < 60; i++) last = q.plan(1_000_000 + i * 21_333, 30, DUR)
eq(last.play, false); eq(last.reason, "queue")
assert.ok(q.droppedQueue > 0); n++

// pts فاسد مرفوض، والكتم أثناء التشغيل يوقف ويصفّر المرساة
eq(q.plan(-1, 30, DUR).reason, "bad-pts")
eq(q.plan(Number.NaN, 30, DUR).reason, "bad-pts")
q.setMuted(true)
eq(q.plan(2_000_000, 31, DUR).reason, "muted")
q.setMuted(false)
eq(q.plan(2_000_000, 31, DUR).play, true)

// الإيقاف يعيد كل شيء: لا تشغيل بعده بلا تفعيل جديد
q.setEnabled(false)
eq(q.plan(2_100_000, 32, DUR).reason, "off")

console.log(`hw-audio-verify: ${n}/${n}`)
