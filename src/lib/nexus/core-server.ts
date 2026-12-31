// NexusLink — نواة الخادم الخاصة §53: قلب مستقل عن Next
// ========================================================
// القلب = الجسور السبعة + القناة الموحدة + NexusWire. كان إقلاعه
// حكرًا على instrumentation داخل عملية Next، فلا قلب بلا واجهة.
// الآن bootCore() واحد يستعمله الطرفان: Next يفوّضه (instrumentation
// رقيق) والمدخل المستقل core/nexus-core.ts يقلع به وحده بلا Next.
// السلوك حرفيًا كما كان: نفس الترتيب، نفس بوابات البيئة
// (comms داخل العملية وNexusWire إيقاف افتراضي)، وفشل جسر لا
// يوقف الباقين. لا استيراد next هنا ولا في المدخل المستقل.
export interface CoreBootResult {
  name: string
  ok: boolean
  error?: string
}

const g = globalThis as unknown as {
  __nexusCoreBooted?: Promise<CoreBootResult[]>
  __nexusCoreResults?: CoreBootResult[]
}

const BOOTS: [string, () => Promise<unknown>][] = [
  ["remote", async () => (await import("./remote-bridge")).ensureRemoteBridge()],
  ["media", async () => (await import("./media-bridge")).ensureMediaBridge()],
  ["guard", async () => (await import("./guard-bridge")).ensureGuardBridge()],
  ["prod", async () => (await import("./productivity-bridge")).ensureProdBridge()],
  ["automation", async () => (await import("./automation-bridge")).ensureAutomationBridge()],
  ["security", async () => (await import("./security-bridge")).ensureSecurityBridge()],
  ["unified", async () => (await import("./unified-channel")).ensureUnifiedChannel()],
  // comms داخل العملية إيقاف افتراضي — ensure يرجع فورًا بلا NEXUS_COMMS_INPROCESS=1
  ["comms", async () => (await import("./comms-bridge")).ensureCommsBridge()],
  // §52 NexusWire إيقاف افتراضي — ensure يرجع فورًا بلا NEXUS_NEXUSWIRE=1
  ["nexuswire", async () => (await import("./nexuswire-server")).ensureNexusWire()],
]

export function coreBridgeNames(): string[] {
  return BOOTS.map(([name]) => name)
}

export function bootCore(): Promise<CoreBootResult[]> {
  if (!g.__nexusCoreBooted) {
    g.__nexusCoreBooted = (async () => {
      const results: CoreBootResult[] = []
      for (const [name, boot] of BOOTS) {
        try {
          await boot()
          results.push({ name, ok: true })
          console.log(`[boot] bridge ${name} started`)
        } catch (e) {
          const error = e instanceof Error ? e.message : String(e)
          results.push({ name, ok: false, error })
          console.error(`[boot] bridge ${name} failed:`, error)
        }
      }
      g.__nexusCoreResults = results
      return results
    })()
  }
  return g.__nexusCoreBooted
}

export function coreStatus() {
  return {
    booted: !!g.__nexusCoreResults,
    bridges: g.__nexusCoreResults ?? [],
  }
}
