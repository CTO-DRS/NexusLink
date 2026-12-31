#!/usr/bin/env bun
// §56 مختبر قياس آلي — نواة مقارنة وخط أساس وتشغيل سريع فعلي.
// التشغيل: bun scripts/measure-lab-verify.mjs
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { readFile } from "node:fs/promises"
import {
  summarize, makeReport, validateReport, compareReports, NOT_MEASURED,
} from "../lab/core.mjs"

let pass = 0, fail = 0
const check = (name, ok) => { console.log(`${ok ? "✓" : "✗"} ${name}`); ok ? pass++ : fail++ }
const run = promisify(execFile)

// إحصاء
const s = summarize([5, 1, 3, 2, 4, 100])
check("summarize وسيط وp95 وحدود", s.n === 6 && s.min === 1 && s.median === 4 && s.max === 100)
check("summarize فارغ null", summarize([]) === null)

const env = { platform: "linux", arch: "x64", runtime: "bun test", cpus: 4, quick: false }
const mk = (ack, tput, e = env, scope = "loopback") => {
  const r = makeReport({ env: e, metrics: {
    "wire.ack.latency": { value: ack, unit: "ms", scope },
    "wire.payload.throughput": { value: tput, unit: "MiB/s", scope },
  } })
  r.scope = scope
  return r
}
const base = mk(1, 100)
check("تقرير صالح بلا أخطاء", validateReport(base).length === 0)
check("خانات غير مقاسة بلا أرقام",
  base.notMeasured.length === NOT_MEASURED.length &&
  base.notMeasured.every((x) => x.status === "not-measured" && !("value" in x) && x.needs))
const poisoned = structuredClone(base)
poisoned.notMeasured[0].value = 3
check("رقم مخترع في خانة بطارية يُرفض", validateReport(poisoned).length > 0)

// مقارنة
const same = compareReports(base, mk(1.05, 98))
check("قريب من الأساس stable", same.comparable && same.regressed.length === 0)
const worse = compareReports(base, mk(2, 50))
check("تراجع زمن وإنتاجية يُسمى", worse.regressed.length === 2)
const better = compareReports(base, mk(0.4, 200))
check("تحسن لا يُعد تراجعًا",
  better.regressed.length === 0 && better.rows.every((r) => r.verdict === "improved"))
const noise = compareReports(mk(0.09, 100), mk(0.2, 100))
check("ضجيج أجزاء الميلي ثانية stable لا تراجع",
  noise.rows.find((r) => r.id === "wire.ack.latency").verdict === "stable")
const otherEnv = compareReports(base, mk(0.1, 999, { ...env, platform: "darwin" }))
check("بيئة مختلفة not-comparable لا تفوق",
  !otherEnv.comparable && otherEnv.rows.every((r) => r.verdict === "not-comparable"))
const otherScope = compareReports(base, mk(0.1, 999, env, "wifi"))
check("scope مختلف not-comparable", !otherScope.comparable)

// خط الأساس المحفوظ فعلي وصالح
const baseline = JSON.parse(await readFile(new URL("../lab/baseline.json", import.meta.url), "utf8"))
check("lab/baseline.json صالح وloopback",
  validateReport(baseline).length === 0 && baseline.scope === "loopback" &&
  baseline.env.quick === false)
check("خط الأساس فيه المقاييس الستة",
  Object.keys(baseline.metrics).length === 6 &&
  baseline.metrics["stability.errors"].value >= 0)

// تشغيل سريع فعلي ضد خادم §52؛ مقارنته بخط الأساس الكامل ممنوعة
const { stdout } = await run("bun", ["lab/run.mjs", "--quick"],
  { cwd: new URL("..", import.meta.url).pathname })
const quickReport = JSON.parse(stdout.slice(stdout.indexOf("{")))
check("تشغيل سريع ينتج تقريرًا صالحًا",
  validateReport(quickReport).length === 0 &&
  quickReport.metrics["stability.successRate"].value > 0)
const quickVsFull = compareReports(baseline, quickReport)
check("سريع مقابل كامل not-comparable لا تراجع وهمي",
  !quickVsFull.comparable && quickVsFull.regressed.length === 0)

console.log(`\nmeasure-lab-verify: ${pass}/${pass + fail}`)
process.exit(fail ? 1 : 0)
