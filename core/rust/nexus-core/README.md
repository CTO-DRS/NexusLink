# nexus-core — النواة المملوكة (D3-1، المرحلة ٢)

تنفيذ Rust لـ NexusWire v1 ([المواصفة](../../../docs/nexuswire-v1.md)) بلا شبكة وبلا وقت تشغيل غير متزامن:

| الوحدة | المحتوى |
|---|---|
| `frame` | الإطار 26 بايت، ترتيب أخطاء الفك §1.3، القنوات السبع |
| `msg` | حمولة الحدث (حد 128 بايت UTF-8) |
| `crypto` | X25519 مؤقت، HKDF-SHA256، ختم AES-256-GCM بالترويسة AAD، إثبات الاستئناف HMAC بزمن ثابت، رفض المفتاح منخفض الرتبة، تصفير الأسرار |
| `session` | نافذة تكرار 1024، مخزن إعادة 256 إطارًا/16 MiB، ack تراكمي، حالة الاستئناف |
| `rate` | دلو الرموز لكل قناة (وقت صريح، حتمي) |

```bash
cargo test --manifest-path core/rust/nexus-core/Cargo.toml
```

الاختبارات تقرأ `spec/nexuswire/v1/vectors.json` نفسه الذي يتحقق منه تنفيذ TypeScript، فالتنفيذان متطابقان بايتًا ببايت.
البدائيات من RustCrypto/dalek (Rust خالص، بلا C). الربط بأندرويد عبر JNI هو المرحلة ٣.

## ربط أندرويد (المرحلة ٣)

- `--features jni` يضيف `src/jni.rs`: مقابض `Long` للمصافحة والجلسة (`Endpoint`)، والمفتاح لا يغادر Rust، ولا panic يعبر حدود JNI.
- الطرف Kotlin: `nexuslink_mobile/.../NexusCoreNative.kt`، إيقاف افتراضي (`available=false` بلا .so).
- `android.yml` يبني `libnexus_core.so` لـ arm64-v8a/armeabi-v7a/x86_64 بـ cargo-ndk ويضعها في jniLibs.
- `jni-test/run.sh`: اختبار JNI حقيقي على JVM المضيف بنفس رموز أندرويد (12 فحصًا: مصافحة، إرسال/استقبال، مكرر، عبث ثلاثي = إغلاق، استئناف، مقابض خاطئة بلا انهيار).
- لم يُختبر على جهاز أندرويد حقيقي بعد.

## التشغيل البيني (المرحلة ٤أ)

- `scripts/nexus-core-interop.mjs`: يقلع خادم NexusWire الحقيقي (TypeScript) ويشغّل عميل JVM فوق `libnexus_core` بنفس رموز أندرويد: مصافحة، join، حدث من الخادم، emit مع `$ack`، ورفض العبث. ناجح بالكامل، وفي بوابة الجودة.
- `NexusWireLink.kt`: الرابط نفسه في وكيل أندرويد (OkHttp ينقل البايتات، Rust ينفذ البروتوكول)، يعمل بجانب socket.io خلف مفتاح `nexusCoreWire` (مطفأ افتراضيًا).
