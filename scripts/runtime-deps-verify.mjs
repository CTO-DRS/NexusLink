#!/usr/bin/env node
// NexusLink — حارس اعتماديات وقت التشغيل (المرحلة ٠ من «المنظومة المملوكة»)
// يتحقق من أن الحزمة تحمل اسم المشروع لا اسم قالب البداية، وأن اعتماديات
// الإنتاج خالية من أي SDK سحابي أو ذكاء اصطناعي خارجي (ادعاء «بلا سحابة»).
// أدوات التطوير (مثل سكربتات الترجمة) مسموح لها في devDependencies فقط.
import { readFileSync } from "node:fs"

const pkg = JSON.parse(readFileSync("package.json", "utf8"))
const lock = readFileSync("bun.lock", "utf8")
let fail = 0
const ok = (name, cond) => { console.log(`${cond ? "✓" : "✗"} ${name}`); if (!cond) fail++ }

// أنماط محظورة في dependencies: SDKs سحابية/ذكاء خارجي/تتبع
const BANNED = [
  /^z-ai-web-dev-sdk$/, /^openai$/, /^@anthropic-ai\//, /^@google\/(generative-ai|genai)$/,
  /^firebase(-admin)?$/, /^@firebase\//, /^@supabase\//, /^aws-sdk$/, /^@aws-sdk\//,
  /^@sentry\//, /^posthog/, /^mixpanel/, /^@vercel\/analytics$/, /^@segment\//,
]

ok("اسم الحزمة nexuslink (لا اسم القالب)", pkg.name === "nexuslink")
ok("اسم مساحة العمل في bun.lock يطابق", /"workspaces":\s*{\s*"":\s*{\s*"name":\s*"nexuslink"/.test(lock))
const prod = Object.keys(pkg.dependencies || {})
const hits = prod.filter((d) => BANNED.some((re) => re.test(d)))
ok(`صفر SDK سحابي في اعتماديات الإنتاج${hits.length ? ` — وُجد: ${hits.join(", ")}` : ""}`, hits.length === 0)

// قسم dependencies في القفل يطابق package.json (لا بقايا منقولة)
const m = lock.match(/"workspaces":\s*{\s*"":\s*{[\s\S]*?"dependencies":\s*{([\s\S]*?)}/)
const lockProd = m ? [...m[1].matchAll(/"([^"]+)":/g)].map((x) => x[1]) : []
ok("اعتماديات الإنتاج في القفل = package.json",
  lockProd.length === prod.length && prod.every((d) => lockProd.includes(d)))

if (fail) { console.error(`\n${fail} فحص فشل`); process.exit(1) }
console.log("\nحارس الاعتماديات: نجاح")
