// NexusLink — مسارات API فوق القلب المستقل §53
// =================================================
// معالجات /api/* تعيش في src/lib/nexus/api/ بلا أي استيراد next:
// طلب ويب قياسي ورد قياسي (Response). Next واجهة رقيقة:
// كل src/app/api/**/route.ts يعيد تصدير المعالج نفسه، والمدخل
// المستقل core/nexus-core.ts يخدم المسارات نفسها من القلب وحده
// عبر dispatchCoreApi. سلوك المسار واحد في السطحين حرفيًا،
// وحراس http-guard (x-gw-client-ip) يعملون كما كانوا: المحوّل
// يمرر الترويسات كما وصلت ولا يخترع عنوان عميل.
import type { IncomingMessage, ServerResponse } from "http"
import { CORE_API_ROUTES } from "./api-registry"
import { originAllowed } from "./socket-security"

/** طلب المعالجات: Request قياسي + nextUrl كما كانت تقرأه المسارات. */
export type CoreRequest = Request & { nextUrl: URL }

export type CoreApiHandler = (req: CoreRequest) => Promise<Response> | Response

type RouteModule = Partial<Record<string, CoreApiHandler>>

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]

/** عدد المسارات المسجلة في القلب — للتحقق والعقود. */
export function coreApiRouteCount(): number {
  return Object.keys(CORE_API_ROUTES).length
}

/** طلب مُحوَّل داخليًا بنفس nextUrl — تمرير claim إلى assist حرفيًا. */
export function makeCoreRequest(url: string, init: RequestInit): CoreRequest {
  return withNextUrl(new Request(url, init))
}

function withNextUrl(req: Request): CoreRequest {
  const r = req as CoreRequest
  if (!r.nextUrl) {
    Object.defineProperty(r, "nextUrl", { value: new URL(req.url), enumerable: true })
  }
  return r
}

/**
 * توجيه طلب /api/* إلى معالجه في القلب.
 * يعيد null لما ليس /api (الصحة/الحالة لصاحب الخادم)،
 * و404 لمسار غير مسجل، و405 لطريقة غير معرّفة على مسار مسجل.
 */
export async function dispatchCoreApi(req: Request): Promise<Response | null> {
  // §62: حرس CSRF كان في وسيط Next فقط — القلب المستقل بلا Next
  // كان يقبل POST من أي موقع يزوره المالك بثقة loopback.
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = req.headers.get("origin")
    if (origin && !originAllowed(origin)) {
      let sameHost = false
      try { sameHost = new URL(origin).host === req.headers.get("host") } catch { /* رفض */ }
      if (!sameHost) return Response.json({ ok: false, error: "cross-origin-blocked" }, { status: 403 })
    }
  }
  const url = new URL(req.url)
  if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) return null
  const load = CORE_API_ROUTES[url.pathname]
  if (!load) {
    return Response.json({ ok: false, error: "not-found" }, { status: 404 })
  }
  const mod = (await load()) as RouteModule
  const handler = mod[req.method]
  if (!handler) {
    const allow = METHODS.filter((m) => typeof mod[m] === "function")
    return Response.json(
      { ok: false, error: "method-not-allowed" },
      { status: 405, headers: { Allow: allow.join(", ") } },
    )
  }
  return handler(withNextUrl(req))
}

/**
 * محوّل Node http → طلب ويب للمدخل المستقل. الجسم يتدفق كما هو
 * (رفع ملفات بلا حد جديد)، والرد يتدفق راجعًا بحالته وترويساته.
 * خطأ المعالج 500 عام بلا تسريب تفاصيل.
 */
export async function handleCoreApiNode(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const host = req.headers.host || "127.0.0.1"
  const url = `http://${host}${req.url || "/"}`
  if (!url.includes("/api/") && !url.endsWith("/api")) return false
  try {
    const headers = new Headers()
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) for (const item of v) headers.append(k, item)
      else if (v !== undefined) headers.set(k, v)
    }
    const method = req.method || "GET"
    const hasBody = method !== "GET" && method !== "HEAD"
    const request = new Request(url, {
      method,
      headers,
      body: hasBody ? (req as unknown as BodyInit) : undefined,
      // @ts-expect-error — duplex مطلوب لتدفق جسم Node في fetch القياسي
      duplex: hasBody ? "half" : undefined,
    })
    const response = await dispatchCoreApi(request)
    if (!response) return false
    const outHeaders: Record<string, string> = {}
    response.headers.forEach((v, k) => {
      if (k !== "content-length" && k !== "content-encoding") outHeaders[k] = v
    })
    res.writeHead(response.status, outHeaders)
    if (response.body) {
      const reader = response.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        res.write(Buffer.from(value))
      }
    }
    res.end()
    return true
  } catch (e) {
    console.error("[core-api] handler failed:", e instanceof Error ? e.message : String(e))
    if (!res.headersSent) {
      res.writeHead(500, { "content-type": "application/json" })
    }
    res.end(JSON.stringify({ ok: false, error: "core-api-error" }))
    return true
  }
}
