// نوافذ تطبيقات الهاتف على الكمبيوتر (عقد §48) — نواة نقية لدورة
// الحياة: موافقة MediaProjection شرط، إيقاف افتراضي، سقف نوافذ،
// إدخال موجه لنافذة قائمة فقط، وإغلاق ينظف. لا ادعاء تجاوز قيود
// أندرويد: تطبيق آمن/DRM أو غير قابل لتعدد النوافذ قد يرفض النظام
// إطلاقه على شاشة افتراضية أو يعرضه أسود — الحالة تُقال كما هي.

export const APP_WINDOWS_MAX = 4
export const APP_WINDOW_PORT_BASE = 3013

export type AppWindowState =
  | "launching" // أُطلقت محاولة التشغيل على الشاشة الافتراضية
  | "streaming" // إطارات تصل من مشفر النافذة
  | "refused" // رفض صريح: بلا موافقة/سقف/حزمة غير صالحة
  | "closed"

export interface AppWindow {
  id: string
  pkg: string
  name: string
  state: AppWindowState
  port: number
  reason?: string
}

const PKG_RE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/

export function validPkg(pkg: unknown): pkg is string {
  return typeof pkg === "string" && pkg.length <= 128 && PKG_RE.test(pkg)
}

export class AppWindowRegistry {
  private windows = new Map<string, AppWindow>()
  private seq = 0

  constructor(
    private enabled: boolean,
    private consent: boolean,
  ) {}

  setEnabled(v: boolean) {
    this.enabled = v
    if (!v) this.closeAll("feature-off")
  }
  setConsent(v: boolean) {
    this.consent = v
    if (!v) this.closeAll("consent-revoked")
  }

  open(pkg: string, name: string): AppWindow {
    const id = `aw-${++this.seq}`
    const refuse = (reason: string): AppWindow => ({
      id, pkg, name, state: "refused", port: 0, reason,
    })
    if (!this.enabled) return refuse("feature-off")
    if (!this.consent) return refuse("no-mediaprojection-consent")
    if (!validPkg(pkg)) return refuse("bad-package")
    const live = [...this.windows.values()].filter((w) => w.state !== "closed")
    if (live.some((w) => w.pkg === pkg)) return refuse("already-open")
    if (live.length >= APP_WINDOWS_MAX) return refuse("window-limit")
    const used = new Set(live.map((w) => w.port))
    let port = APP_WINDOW_PORT_BASE
    while (used.has(port)) port++
    const w: AppWindow = { id, pkg, name, state: "launching", port }
    this.windows.set(id, w)
    return w
  }

  markStreaming(id: string): boolean {
    const w = this.windows.get(id)
    if (!w || w.state !== "launching") return false
    w.state = "streaming"
    return true
  }

  /** إدخال موجه: نافذة قائمة وإحداثيات نسبية داخلها فقط. */
  routeInput(id: string, x: number, y: number): { ok: boolean; reason?: string } {
    const w = this.windows.get(id)
    if (!w || w.state === "closed" || w.state === "refused")
      return { ok: false, reason: "no-window" }
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1))
      return { ok: false, reason: "outside-window" }
    return { ok: true }
  }

  close(id: string): boolean {
    const w = this.windows.get(id)
    if (!w || w.state === "closed") return false
    w.state = "closed"
    this.windows.delete(id)
    return true
  }

  closeAll(reason: string): string[] {
    const ids = [...this.windows.keys()]
    for (const w of this.windows.values()) {
      w.state = "closed"
      w.reason = reason
    }
    this.windows.clear()
    return ids
  }

  list(): AppWindow[] {
    return [...this.windows.values()]
  }
}

/** منفذ نافذة حر من القاعدة ضمن السقف؛ null عند الامتلاء. */
export function allocateWindowPort(usedPorts: Iterable<number>): number | null {
  const used = new Set(usedPorts)
  for (let i = 0; i < APP_WINDOWS_MAX; i++) {
    const port = APP_WINDOW_PORT_BASE + i
    if (!used.has(port)) return port
  }
  return null
}

/**
 * توجيه إطار مستقبل Rust لبطاقة نافذته وحدها: المنفذ يطابق منفذ
 * النافذة وعلامة النافذة قائمة؛ إطار مرآة §47 على المنفذ نفسه أو
 * إطار نافذة أخرى لا يعبر لبطاقة غيره.
 */
export function frameBelongsToWindow(
  frame: { port?: number; window?: boolean },
  win: { port: number },
): boolean {
  return frame.window === true && frame.port === win.port
}
