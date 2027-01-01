// فحص وثائق الإصدار: أرقام وروابط من المصدر، لا ادعاء غير مقاس.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}`); };
const read = (f) => readFileSync(f, 'utf8');

const pkg = JSON.parse(read('package.json'));
const doc = read('docs/owned-system.md');
const readme = read('README.md');
const contract = read('docs/protocol-contract.md');
const lock = read('bun.lock');
const baseline = JSON.parse(read('lab/baseline.json'));

ok('إصدار المصدر في الوثيقة يطابق package.json', doc.includes(pkg.version) && readme.includes(pkg.version));
ok('العقود حتى §63 في المصدر والوثيقة', contract.includes('§63') && doc.includes('§63'));
ok('عدد الاعتماديات يطابق package.json',
  doc.includes(`${Object.keys(pkg.dependencies).length} إنتاجية`) &&
  doc.includes(`${Object.keys(pkg.devDependencies).length} تطويرية`));
ok('صفر Radix وPrisma وcmdk وsonner في القفل',
  !/radix|prisma|cmdk|sonner/i.test(lock));
ok('أرقام خط الأساس من baseline.json حرفيًا',
  doc.includes(String(baseline.metrics['wire.ack.latency'].value)) &&
  doc.includes(String(baseline.metrics['wire.payload.throughput'].value)));
ok('لا رقم فحص قديم ولا زمن بث مدعى في README',
  !readme.includes('2136') && !/P95 ≈ 13/.test(readme));
ok('بوابات التفعيل مذكورة', doc.includes('قياس جهازين') && doc.includes('لا تفوق'));

for (const f of ['README.md', 'docs/owned-system.md']) {
  const broken = [...read(f).matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)]
    .map((m) => m[1]).filter((l) => !/^(https?:|mailto:)/.test(l))
    .filter((l) => !existsSync(normalize(join(dirname(f), l))));
  ok(`روابط ${f} كلها موجودة`, broken.length === 0);
  if (broken.length) console.log('  مكسورة:', broken.join(', '));
}

console.log(`\n${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
