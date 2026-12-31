#!/usr/bin/env bun
// حارس الحافظة الشاملة: تصنيف، حدود، نوع مرفوض، حساس، موافقة مغلقة، حلقة.
import assert from "node:assert"
import { guardClip, ClipLoopGuard, clipFingerprint, CLIP_IMAGE_MAX } from "../src/lib/nexus/clip-guard.ts"

let n = 0
const eq = (a, b) => { assert.equal(a, b); n++ }

// نص ورابط
eq(guardClip({ kind: "text", content: "مرحبا" }, false).kind, "text")
eq(guardClip({ kind: "text", content: "https://example.com/x" }, false).kind, "link")
eq(guardClip({ kind: "link", content: "ليس رابطاً" }, false).kind, "text")
// حساس محجوب حتى مع موافقة
eq(guardClip({ kind: "text", content: "سر", sensitive: true }, true).ok, false)
// نوع غير مدرج وفارغ
eq(guardClip({ kind: "video", content: "x" }, true).ok, false)
eq(guardClip({ kind: "text", content: "" }, true).ok, false)
// بصمة غير مطابقة
eq(guardClip({ kind: "text", content: "أ", fp: "0".repeat(64) }, false).ok, false)
eq(guardClip({ kind: "text", content: "أ", fp: clipFingerprint("text", "أ") }, false).ok, true)

const png = "data:image/png;base64," + Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString("base64")
const jpg = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0xff, 1, 2]).toString("base64")
// موافقة مغلقة ترفض الثنائي، مفتوحة تقبل PNG وJPEG
eq(guardClip({ kind: "image", content: png }, false).reason, "binary-consent-off")
eq(guardClip({ kind: "image", content: png }, true).ok, true)
eq(guardClip({ kind: "image", content: jpg }, true).ok, true)
// ادعاء PNG بمحتوى آخر، وGIF مرفوض
eq(guardClip({ kind: "image", content: "data:image/png;base64," + Buffer.from("GIF89a").toString("base64") }, true).ok, false)
eq(guardClip({ kind: "image", content: "data:image/gif;base64," + Buffer.from("GIF89a").toString("base64") }, true).ok, false)
// حد الحجم
const big = Buffer.alloc(CLIP_IMAGE_MAX + 1); big[0] = 0x89; big[1] = 0x50; big[2] = 0x4e; big[3] = 0x47
eq(guardClip({ kind: "image", content: "data:image/png;base64," + big.toString("base64") }, true).reason, "too-large")
// ملف صغير مقبول، تنفيذي مرفوض
const txt = "data:text/plain;base64," + Buffer.from("hello").toString("base64")
eq(guardClip({ kind: "file", content: txt }, true).ok, true)
const exe = "data:application/octet-stream;base64," + Buffer.from([0x4d, 0x5a, 1, 2]).toString("base64")
eq(guardClip({ kind: "file", content: exe }, true).reason, "executable")

// حلقة: صدى من جهاز آخر داخل النافذة، نفس الجهاز حر، وبعد النافذة حر
const loop = new ClipLoopGuard(15000)
loop.record("fp1", "phone", 1000)
eq(loop.isEcho("fp1", "pc", 2000), true)
eq(loop.isEcho("fp1", "phone", 2000), false)
eq(loop.isEcho("fp1", "pc", 20000), false)
eq(loop.isEcho("fp2", "pc", 2000), false)

console.log(`clip-guard-verify: ${n}/${n}`)
