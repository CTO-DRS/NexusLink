# nexuswire-server — خادم NexusWire v1 المملوك (D3-1 المرحلة ٤ب)

بديل Rust لـ `src/lib/nexus/nexuswire-server.ts` فوق `nexus-core`: البروتوكول كله في النواة، وهذا الـ crate نقل WebSocket وتوجيه للقنوات.

- مصافحة X25519/HKDF، ختم AES-256-GCM، join/joined، msg بـ seq ونافذة تكرار وack، `$ack` لرد التطبيق، ping/pong.
- استئناف بإثبات HMAC وإعادة غير المؤكد، حدود حجم ومعدل لكل قناة، ثلاثة إطارات معبوثة تغلق الجلسة.
- loopback حصرًا، وقاعدة Origin نفسها في `socket-security.ts`، وعنوان العميل من `x-gw-client-ip` عند المرور بالبوابة.
- المعالجات عبر `ChannelHandler` (on_join / on_event). `EchoGuard` معالج مرجعي للتحقق.

التحقق: `bun scripts/nexuswire-rs-verify.mjs` يشغّل الخادم ويختبره بعميل SDK الرسمي (TS): 12/12، وفي بوابة الجودة.

لم يُضمَّن في سطح المكتب بعد: الخطوة التالية ربط معالجات القنوات الحقيقية ثم تشغيله من Tauri بدل خادم TS خلف علم.
