// NexusLink — خادم واجهة خاص §59
// ================================
// يخدم البناء الثابت فوق القلب §53 بلا Next: أصول _next/static
// وpublic وتصدير out/ إن وجد، وبديل SPA لصفحات التطبيق الخمس.
// إيقاف افتراضي (NEXUS_UI_SERVER=1)؛ Next يبقى عاملًا والرجوع
// حذف العلم حرفيًا. الترويسات الأمنية وCSP بالـnonce كما في
// next.config.ts وproxy.ts حرفيًا، وحارس مسار يرفض الهروب.
import { createReadStream, existsSync, readFileSync, realpathSync, statSync } from "fs"
import { join, normalize, resolve, sep } from "path"
import { randomBytes } from "crypto"
import type { IncomingMessage, ServerResponse } from "http"

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
  ".wasm": "application/wasm",
  ".map": "application/json",
}

const SECURITY = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "SAMEORIGIN",
  "referrer-policy": "no-referrer",
  "permissions-policy":
    "camera=(self), microphone=(self), clipboard-write=(self), geolocation=(), payment=(), usb=(), interest-cohort=()",
}

function csp(nonce: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "frame-src 'self' blob:",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join("; ")
}

export interface UiRoots {
  /** جذر التصدير الثابت out/ إن وجد، وإلا جذر المشروع */
  root: string
  staticDir: string
  /** أصول .next عند غياب الأصل من التصدير — لا خلط إن وجد في out */
  staticFallback: string
  publicDir: string
}

export function uiRoots(cwd = process.cwd()): UiRoots {
  const out = join(cwd, "out")
  return {
    // §62: بلا تصدير ثابت لا يُخدم جذر المشروع — كان root=cwd فيصل
    // /.env وdb/*.db وdata/ لأي واصل عبر البوابة. الجذر out حصرًا؛
    // غيابه يعني صفحات غير موجودة وpublic/static فقط.
    root: out,
    // أصول التصدير نفسه أولًا: .next قد يكون من بناء standalone أحدث
    // أو أقدم، وخلطهما يكسر الصفحات بصمت.
    staticDir: existsSync(join(out, "_next", "static"))
      ? join(out, "_next", "static")
      : join(cwd, ".next", "static"),
    staticFallback: join(cwd, ".next", "static"),
    publicDir: join(cwd, "public"),
  }
}

function safeJoin(base: string, urlPath: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(urlPath)
  } catch {
    return null // ترميز فاسد (%zz) كان يرمي ويُسقط الطلب بلا رد
  }
  if (decoded.includes("\0")) return null
  const clean = normalize(decoded).replace(/^(\.\.[/\\])+/, "")
  // ملف مخفي في أي مقطع (.env/.git) لا يُخدم ولو داخل out/public
  if (clean.split(/[/\\]/).some((seg) => seg.startsWith(".") && seg !== "." && seg !== "..")) return null
  const full = resolve(base, "." + sep + clean)
  return full === resolve(base) || full.startsWith(resolve(base) + sep) ? full : null
}

function isFile(p: string | null): p is string {
  try {
    return !!p && statSync(p).isFile()
  } catch {
    return false
  }
}

// §62 بقايا: safeJoin يفحص المسار المعجمي فقط، فsymlink داخل
// out/public يشير خارج الجذر كان يُخدم. الحل بالمسار الحقيقي:
// الملف وجذره يُحلان بـrealpath ولا يُخدم إلا داخل الجذر الحقيقي.
function containedFile(base: string, p: string | null): string | null {
  if (!isFile(p)) return null
  try {
    const realBase = realpathSync(base)
    const real = realpathSync(p)
    return real === realBase || real.startsWith(realBase + sep) ? real : null
  } catch {
    return null
  }
}

/** يحل مسار طلب إلى ملف على القرص، أو null إن لم يوجد/هرب */
export function resolveUiFile(roots: UiRoots, urlPath: string): string | null {
  // §62: امتداد خارج قائمة MIME لا يُخدم (.db/.env/.sqlite ولو نُسخ
  // داخل out بالخطأ) — الواجهة لا تحتاج غيرها.
  const ext = urlPath.slice(urlPath.lastIndexOf(".")).toLowerCase()
  if (/\.[a-z0-9]+$/i.test(urlPath) && !(ext in MIME)) return null
  if (urlPath.startsWith("/_next/static/")) {
    const rel = urlPath.slice("/_next/static".length)
    const f = containedFile(roots.staticDir, safeJoin(roots.staticDir, rel))
    if (f) return f
    return containedFile(roots.staticFallback, safeJoin(roots.staticFallback, rel))
  }
  const inRoot = containedFile(roots.root, safeJoin(roots.root, urlPath))
  if (inRoot) return inRoot
  const inPublic = containedFile(roots.publicDir, safeJoin(roots.publicDir, urlPath))
  if (inPublic) return inPublic
  // صفحة تطبيق بلا امتداد: <path>.html ثم <path>/index.html ثم بديل SPA
  if (!/\.[a-z0-9]+$/i.test(urlPath)) {
    const html = containedFile(roots.root, safeJoin(roots.root, urlPath + ".html"))
    if (html) return html
    const idx = containedFile(roots.root, safeJoin(roots.root, join(urlPath, "index.html")))
    if (idx) return idx
    return containedFile(roots.root, join(roots.root, "index.html"))
  }
  return null
}

export function uiServerEnabled(): boolean {
  return process.env.NEXUS_UI_SERVER === "1"
}

/** يخدم طلب واجهة؛ يعيد false إن لم يكن له (API/صحة/غير موجود) */
export function handleUiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  roots: UiRoots = uiRoots(),
): boolean {
  if (req.method !== "GET" && req.method !== "HEAD") return false
  const urlPath = (req.url ?? "/").split("?")[0]
  if (urlPath.startsWith("/api/") || urlPath === "/health" || urlPath === "/status") return false
  const file = resolveUiFile(roots, urlPath === "/" ? "/index.html" : urlPath)
  if (!file) return false
  const ext = file.slice(file.lastIndexOf(".")).toLowerCase()
  const nonce = randomBytes(16).toString("base64")
  const headers: Record<string, string> = {
    ...SECURITY,
    "content-type": MIME[ext] ?? "application/octet-stream",
    "content-security-policy": csp(nonce),
    "cache-control": urlPath.startsWith("/_next/static/")
      ? "public, max-age=31536000, immutable"
      : ext === ".html"
        ? "no-cache"
        : "public, max-age=3600",
  }
  if (ext === ".html") {
    // حقن nonce في وسوم script بلا nonce كي تعمل تحت CSP الصارمة
    const html = readFileSync(file, "utf8").replace(
      /<script(?![^>]*\bnonce=)/g,
      `<script nonce="${nonce}"`,
    )
    res.writeHead(200, headers)
    res.end(req.method === "HEAD" ? undefined : html)
    return true
  }
  headers["content-length"] = String(statSync(file).size)
  res.writeHead(200, headers)
  if (req.method === "HEAD") res.end()
  else createReadStream(file).pipe(res)
  return true
}
