#!/usr/bin/env bun
// D3-1 المرحلة ٤أ — تشغيل بيني: nexus-core (Rust عبر JNI) ↔ خادم NexusWire (TypeScript)
// يقلع خادم §52 الحقيقي بمعالج guard مباشر (كما sdk-cli-verify)، ثم يشغّل عميل
// JVM يستدعي libnexus_core بنفس رموز أندرويد. النجاح = النواة المملوكة والخادم
// الحالي يتكلمان NexusWire v1 نفسه على السلك (مصافحة، ختم، join، msg، $ack، عبث).
//   bun scripts/nexus-core-interop.mjs   (يتطلب cargo وjavac/java)
import { execFileSync, spawn } from "node:child_process"
import { mkdtempSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BridgeHub, registerDirectHub } from "../src/lib/nexus/bridge-hub.ts"

const NW_PORT = 31937
process.env.NEXUS_NEXUSWIRE = "1"
process.env.NEXUS_NEXUSWIRE_PORT = String(NW_PORT)

const crate = "core/rust/nexus-core"
execFileSync("cargo", ["build", "--release", "--features", "jni", "--quiet", "--manifest-path", `${crate}/Cargo.toml`], { stdio: "inherit" })
const lib = realpathSync(join(process.env.CARGO_TARGET_DIR || `${crate}/target`, "release", "libnexus_core.so"))
const out = mkdtempSync(join(tmpdir(), "nx-interop-"))
execFileSync("javac", ["-encoding", "UTF-8", "-d", out,
  `${crate}/jni-test/com/nexuslink/mobile/NexusCoreNative.java`, `${crate}/jni-test/JniInterop.java`], { stdio: "inherit" })

let echoes = 0
const guardHub = new BridgeHub()
guardHub.onConnection((peer) => {
  peer.emit("guard:hello", { ip: peer.handshake.address ?? null })
  peer.on("guard:echo", (d, ack) => { echoes++; if (typeof ack === "function") ack(d) })
})
registerDirectHub("guard", guardHub)
const { ensureNexusWire } = await import("../src/lib/nexus/nexuswire-server.ts")
ensureNexusWire()
await new Promise((r) => setTimeout(r, 300))

// spawn غير متزامن: spawnSync يحجب حلقة الأحداث فلا يرد الخادم على العميل
const status = await new Promise((resolve) => {
  const child = spawn("java", ["-Dfile.encoding=UTF-8", `-Dnexus.lib=${lib}`, "-cp", out, "JniInterop", String(NW_PORT)],
    { stdio: "inherit" })
  const timer = setTimeout(() => { child.kill("SIGKILL"); resolve(124) }, 60_000)
  child.on("exit", (code) => { clearTimeout(timer); resolve(code) })
})
const r = { status }
const echoOk = echoes === 1
console.log(`${echoOk ? "✓" : "✗"} معالج TS نفّذ guard:echo مرة واحدة بالضبط (العبث لم يُنفذ) — ${echoes}`)
process.exit(r.status === 0 && echoOk ? 0 : 1)
