# مختبر القياس §56

يقارن كل إصدار بسابقه برقم، لا بانطباع. ما يُقاس محليًا يُقاس
ويُذكر كما هو؛ ما يحتاج جهازين يبقى خانة `not-measured`
باسمها وطريقتها، ولا رقم لها قبل جهازين حقيقيين.

## التشغيل

```
bun lab/run.mjs                          # قياس كامل، تقرير JSON
bun lab/run.mjs --quick                  # عينات أقل، للفحص السريع
bun lab/run.mjs --baseline lab/baseline.json   # مقارنة بخط الأساس
bun lab/run.mjs --save-baseline lab/baseline.json
node cli/nexus.mjs measure [--quick]     # نفس المختبر من CLI
```

خروج `2` عند تراجع فوق العتبة (افتراضي 20٪ وحد مطلق لكل
مقياس، فلا يطلق ضجيج أجزاء الميلي ثانية إنذارًا). `--out`
يكتب التقرير ملفًا. سطر إقلاع الخادم يسبق JSON في الإخراج.

## ما يُقاس (loopback حصرًا)

| المقياس | الطريقة |
|---|---|
| `wire.ack.latency` | 200 ack متسلسلة على guard، وسيط وp95، بعد إحماء يُرمى |
| `wire.payload.throughput` | حمولة 64KiB × 60 على remote، ack لكل إطار مشفر |
| `stream.payload.latency` | حمولة 128KiB على media؛ زمن حمولة محلي لا بث جهاز |
| `transfer.loopback.throughput` | 32MiB قطع 4MiB إلى sink HTTP محلي؛ كلفة خادم لا Wi-Fi |
| `stability.successRate` / `stability.errors` | 8 عملاء × 25 ack متزامنة، الأخطاء تُعد |

## ما لا يُقاس هنا

`battery.drain` و`stream.device.latency` و
`transfer.wifi.throughput` ومنافسون `scrcpy` و`KDE Connect`
و`LocalSend`: كلها في `notMeasured` بطريقة قياسها المطلوبة
(جهازان نفسيهما، شبكة واحدة، إعداد واحد). إدخال رقم في خانة
غير مقاسة يجعل التقرير غير صالح عند `validateReport`.

## قواعد المقارنة

- اختلاف `scope` أو المنصة أو المعمارية أو سريع/كامل =
  `not-comparable`، لا حكم تفوق من بيئتين مختلفتين.
- التراجع يحتاج نسبة فوق العتبة وفرقًا مطلقًا فوق حد المقياس.
- خط الأساس `lab/baseline.json` قياس فعلي محفوظ ببيئته
  وتاريخه؛ تجديده قرار صريح بـ`--save-baseline` لا تلقائي.
- لا ادعاء سرعة أو تفوق على منافس من أرقام loopback.

إثبات: `scripts/measure-lab-verify.mjs` في quality CI.
