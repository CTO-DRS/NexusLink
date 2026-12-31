// تشغيل جسور الوقت الحقيقي عند إقلاع الخادم (الحزمة المكتبية).
// كانت الجسور (3004..3009) تُقلع كسولًا فقط حين تفتح واجهة الكمبيوتر شاشتها —
// فوكيل الهاتف يصل البوابة ثم 502 ECONNREFUSED ويبقى على «إعادة اتصال» للأبد،
// فلا نقل ولا كاميرا ولا تحكم (بلاغ المالك 2026-12-31، كشفه win-install-smoke).
// procman يضبط NEXUSLINK_EAGER_BRIDGES=1؛ مكدسات E2E تبقى كسولة كما هي.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  if (process.env.NEXUSLINK_EAGER_BRIDGES !== "1") return
  const boots: [string, () => Promise<unknown>][] = [
    ["remote", async () => (await import("@/lib/nexus/remote-bridge")).ensureRemoteBridge()],
    ["media", async () => (await import("@/lib/nexus/media-bridge")).ensureMediaBridge()],
    ["guard", async () => (await import("@/lib/nexus/guard-bridge")).ensureGuardBridge()],
    ["prod", async () => (await import("@/lib/nexus/productivity-bridge")).ensureProdBridge()],
    ["automation", async () => (await import("@/lib/nexus/automation-bridge")).ensureAutomationBridge()],
    ["security", async () => (await import("@/lib/nexus/security-bridge")).ensureSecurityBridge()],
    ["unified", async () => (await import("@/lib/nexus/unified-channel")).ensureUnifiedChannel()],
    // §52 NexusWire إيقاف افتراضي — ensure يرجع فورًا بلا NEXUS_NEXUSWIRE=1
    // comms داخل العملية إيقاف افتراضي — ensure يرجع فورًا بلا NEXUS_COMMS_INPROCESS=1
    ["comms", async () => (await import("@/lib/nexus/comms-bridge")).ensureCommsBridge()],
    ["nexuswire", async () => (await import("@/lib/nexus/nexuswire-server")).ensureNexusWire()],
  ]
  for (const [name, boot] of boots) {
    try {
      await boot()
      console.log(`[boot] bridge ${name} started`)
    } catch (e) {
      console.error(`[boot] bridge ${name} failed:`, e instanceof Error ? e.message : e)
    }
  }
}
