// §53 إثبات فك Next عن القلب: إقلاع فعلي للنواة المستقلة بلا Next،
// نقطة صحة ترد، جسور تستمع، ولا استيراد next في ملفات القلب.
import { spawn } from "child_process"
import { readFileSync } from "fs"
import net from "net"

let pass = 0, fail = 0
const ok = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? "✓" : "✗"} ${name}`) }

for (const f of ["src/lib/nexus/core-server.ts", "core/nexus-core.ts"]) {
  const src = readFileSync(f, "utf8")
  ok(`${f} بلا استيراد next`, !/from\s+["']next/.test(src) && !/require\(["']next/.test(src))
}
const instr = readFileSync("src/instrumentation.ts", "utf8")
ok("instrumentation يفوّض bootCore", instr.includes("bootCore") && !instr.includes("ensureRemoteBridge"))

const CORE_PORT = 3918
const child = spawn("bun", ["core/nexus-core.ts"], {
  env: { ...process.env, NEXUS_CORE_PORT: String(CORE_PORT), NEXUS_NEXUSWIRE: "1", NEXUS_COMMS_INPROCESS: "1" },
  stdio: ["ignore", "pipe", "pipe"],
})
let out = ""
child.stdout.on("data", (d) => { out += d })
child.stderr.on("data", (d) => { out += d })

const waitHealth = async () => {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${CORE_PORT}/health`)
      if (r.ok) return await r.json()
    } catch {}
    await new Promise((r) => setTimeout(r, 500))
  }
  return null
}
const listening = (port) => new Promise((res) => {
  const s = net.connect(port, "127.0.0.1")
  s.once("connect", () => { s.end(); res(true) })
  s.once("error", () => res(false))
  setTimeout(() => { s.destroy(); res(false) }, 1500)
})

try {
  const health = await waitHealth()
  ok("القلب أقلع بلا Next وصحة ترد", !!health)
  ok("تسعة جسور في الحالة", health?.bridges?.length === 9)
  ok("كل الجسور ناجحة", health?.bridges?.every((b) => b.ok))
  for (const [name, port] of [["comms", 3003], ["remote", 3004], ["media", 3005], ["guard", 3006], ["prod", 3007], ["automation", 3008], ["security", 3009], ["unified", 3012], ["nexuswire", 3017]]) {
    ok(`جسر ${name} يستمع على ${port}`, await listening(port))
  }
  ok("سجل الإقلاع يعلن بلا Next", out.includes("without Next"))
} finally {
  child.kill("SIGTERM")
  await new Promise((r) => setTimeout(r, 800))
  child.kill("SIGKILL")
}
console.log(`core-decouple-verify: ${pass}/${pass + fail}`)
process.exit(fail ? 1 : 0)
