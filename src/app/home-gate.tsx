"use client"
// NexusLink — بوابة الرئيسية في التصدير الثابت §60
// في وضع Next يفصل الخادم /?desktop=1 عن الموقع بلا وميض (page.tsx).
// في التصدير الثابت لا خادم صفحات، فيفصل العميل بنفس العقد حرفيًا:
// desktop أو app في الاستعلام = التطبيق، وغيره = الموقع الرسمي.
// Suspense يمنع رسم الطرف الخاطئ لحظة؛ الفراغ قصير ومحلي.
import { Suspense } from "react"
import { useSearchParams } from "next/navigation"
import dynamic from "next/dynamic"

const NexusApp = dynamic(() => import("@/components/nexus/nexus-app").then((m) => m.NexusApp))
const SiteHome = dynamic(() => import("@/components/site/site-home").then((m) => m.SiteHome))

function Gate() {
  const sp = useSearchParams()
  const appMode = sp.has("desktop") || sp.has("app")
  return appMode ? <NexusApp /> : <SiteHome />
}

export function HomeGate() {
  return (
    <Suspense fallback={null}>
      <Gate />
    </Suspense>
  )
}
