// Next طبقة رقيقة فوق القلب §53: الإقلاع نفسه في core-server،
// ويستعمله المدخل المستقل core/nexus-core.ts بلا Next.
// procman يضبط NEXUSLINK_EAGER_BRIDGES=1؛ مكدسات E2E تبقى كسولة كما هي.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  if (process.env.NEXUSLINK_EAGER_BRIDGES !== "1") return
  const { bootCore } = await import("@/lib/nexus/core-server")
  await bootCore()
}
