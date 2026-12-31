// SPDX-License-Identifier: MIT
// مختبر قياس NexusLink §56 — نواة نقية: إحصاء وتقارير ومقارنة.
// لا قياس هنا ولا أرقام مخترعة: ما لم يُقَس يبقى not-measured باسمه وطريقته.

export const LAB_SCHEMA = "nexuslink.measure/1"

/** اتجاه المقياس: lower أسرع/أقل أفضل، higher أكثر أفضل. */
export const METRIC_DIRECTIONS = {
  "wire.ack.latency": "lower",
  "wire.payload.throughput": "higher",
  "stream.payload.latency": "lower",
  "transfer.loopback.throughput": "higher",
  "stability.successRate": "higher",
  "stability.errors": "lower",
}

/** حد مطلق تحتَه الفرق ضجيج قياس لا تراجع، مهما كبرت نسبته. */
export const METRIC_FLOORS = {
  "wire.ack.latency": 0.5, // ms
  "stream.payload.latency": 0.5, // ms
  "wire.payload.throughput": 5, // MiB/s
  "transfer.loopback.throughput": 25, // MiB/s
  "stability.successRate": 1, // %
  "stability.errors": 0,
}

/** خانات لا تُقاس محليًا: جهازان حقيقيان شرطها، ولا رقم قبل ذلك. */
export const NOT_MEASURED = [
  { id: "battery.drain", needs: "هاتف حقيقي بجلسة مقاسة وبطارية مرصودة قبل/بعد" },
  { id: "stream.device.latency", needs: "هاتف وكمبيوتر على شبكة واحدة وقياس p95 من الطرف للطرف" },
  { id: "transfer.wifi.throughput", needs: "جهازان على Wi-Fi واحدة ونسبة من سرعة الرابط الفعلية" },
  { id: "competitor.scrcpy", needs: "scrcpy مثبت على الجهازين نفسيهما وبنفس الشبكة والإعداد" },
  { id: "competitor.kdeconnect", needs: "KDE Connect على الجهازين نفسيهما وبنفس الشبكة" },
  { id: "competitor.localsend", needs: "LocalSend على الجهازين نفسيهما وبنفس الملف والشبكة" },
]

export function summarize(samples) {
  const xs = [...samples].filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  if (!xs.length) return null
  const at = (q) => xs[Math.min(xs.length - 1, Math.floor(q * xs.length))]
  return {
    n: xs.length,
    min: round(xs[0]),
    median: round(at(0.5)),
    p95: round(at(0.95)),
    max: round(xs[xs.length - 1]),
  }
}

const round = (x) => Math.round(x * 1000) / 1000

export function makeReport({ env, metrics, generatedAt }) {
  return {
    schema: LAB_SCHEMA,
    generatedAt: generatedAt ?? new Date().toISOString(),
    scope: "loopback",
    env,
    metrics,
    notMeasured: NOT_MEASURED.map((s) => ({ ...s, status: "not-measured" })),
  }
}

export function validateReport(r) {
  const errs = []
  if (!r || typeof r !== "object") return ["التقرير ليس كائنًا"]
  if (r.schema !== LAB_SCHEMA) errs.push(`schema غير معروف: ${r.schema}`)
  if (!r.scope) errs.push("scope مفقود")
  if (!r.env?.platform || !r.env?.arch) errs.push("env ناقص (platform/arch)")
  if (!r.metrics || typeof r.metrics !== "object") errs.push("metrics مفقودة")
  else for (const [id, m] of Object.entries(r.metrics)) {
    if (!Number.isFinite(m?.value)) errs.push(`${id}: value غير رقمي`)
    if (!m?.unit) errs.push(`${id}: unit مفقودة`)
    if (m?.scope !== r.scope) errs.push(`${id}: scope المقياس لا يطابق scope التقرير`)
  }
  for (const s of r.notMeasured ?? []) {
    if (s.status !== "not-measured") errs.push(`${s.id}: حالة غير not-measured`)
    if ("value" in s) errs.push(`${s.id}: رقم في خانة غير مقاسة`)
  }
  return errs
}

/**
 * مقارنة إصدار بخط أساس. اختلاف scope أو المنصة = not-comparable،
 * لا حكم تفوق من بيئتين مختلفتين. التراجع فوق العتبة يُسمى باسمه.
 */
export function compareReports(baseline, current, { regressionPct = 20 } = {}) {
  const rows = []
  const comparable =
    baseline?.scope === current?.scope &&
    baseline?.env?.platform === current?.env?.platform &&
    baseline?.env?.arch === current?.env?.arch &&
    // سريع مقابل كامل: عينات وإحماء مختلفان، فلا حكم تراجع منهما
    Boolean(baseline?.env?.quick) === Boolean(current?.env?.quick)
  const ids = new Set([
    ...Object.keys(baseline?.metrics ?? {}),
    ...Object.keys(current?.metrics ?? {}),
  ])
  for (const id of [...ids].sort()) {
    const b = baseline?.metrics?.[id]
    const c = current?.metrics?.[id]
    if (!comparable || !b || !c || b.unit !== c.unit) {
      rows.push({ id, verdict: "not-comparable", baseline: b?.value ?? null, current: c?.value ?? null })
      continue
    }
    const dir = METRIC_DIRECTIONS[id] ?? "lower"
    const deltaPct = b.value === 0 ? 0 : round(((c.value - b.value) / Math.abs(b.value)) * 100)
    const worse = dir === "lower" ? deltaPct : -deltaPct
    const absDelta = Math.abs(c.value - b.value)
    const aboveFloor = absDelta > (METRIC_FLOORS[id] ?? 0)
    const verdict =
      worse > regressionPct && aboveFloor ? "regressed" :
      worse < -regressionPct && aboveFloor ? "improved" : "stable"
    rows.push({ id, verdict, baseline: b.value, current: c.value, unit: c.unit, deltaPct })
  }
  return {
    comparable,
    regressionPct,
    rows,
    regressed: rows.filter((r) => r.verdict === "regressed").map((r) => r.id),
  }
}
