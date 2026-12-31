// NexusLink — خريطة التنقل الجديدة (إعادة الهيكلة 2026-12-31، docs/ia/system-map.md)
// ============================================================================
// كانت 15 شاشة متساوية في شريط واحد. الآن 6 أقسام حسب طبيعة الاستخدام،
// وكل قسم له شاشات فرعية تظهر كشريط تبويب أعلى المحتوى. معرّفات الشاشات
// (ViewId) لم تتغير — الروابط العميقة ?view= والاختصارات تعمل كما هي.
import { useSyncExternalStore } from "react"
import type { ViewId } from "@/lib/store"
import type { GuardTab } from "@/lib/guard-store"

export type SectionId = "home" | "phone" | "pc" | "protect" | "smart" | "settings"

export interface NavEntry {
  /** مفتاح فريد داخل القسم */
  key: string
  view: ViewId
  /** تبويب الحماية الذي يفتحه هذا المدخل (شاشة الهاتف = guard/touch) */
  guardTab?: GuardTab
  label: string
  hint: string
  /** شاشة متقدمة: تُخفى في «الوضع المبسط» (system-map §5 — لا تعرض ما لا يحتاجه المستخدم) */
  advanced?: boolean
}

export interface NavSection {
  id: SectionId
  label: string
  entries: NavEntry[]
}

export const SECTIONS: NavSection[] = [
  {
    id: "home",
    label: "الرئيسية",
    entries: [{ key: "home", view: "home", label: "الرئيسية", hint: "حالة الربط والمهام والاختصارات" }],
  },
  {
    id: "phone",
    label: "الهاتف",
    entries: [
      { key: "screen", view: "guard", guardTab: "touch", label: "شاشة الهاتف", hint: "عرض الهاتف والتحكم الكامل" },
      { key: "files", view: "files", label: "الملفات", hint: "ملفات الهاتف والنقل للكمبيوتر" },
      { key: "transfers", view: "transfers", label: "النقل", hint: "عمليات الإرسال والاستقبال" },
      { key: "comms", view: "comms", label: "الرسائل والإشعارات", hint: "الرسائل والمكالمات والإشعارات" },
      { key: "media", view: "media", label: "الكاميرا والوسائط", hint: "كاميرا الهاتف والميكروفون والعرض" },
      { key: "devices", view: "devices", label: "الأجهزة", hint: "الأجهزة المقترنة والاقتران" },
    ],
  },
  {
    id: "pc",
    label: "الكمبيوتر",
    entries: [
      { key: "remote", view: "remote", label: "التحكم بالكمبيوتر", hint: "تحكم بالكمبيوتر من الهاتف" },
      { key: "prod", view: "prod", label: "الحافظة والمتابعة", hint: "الحافظة والمتابعة والنسخ الاحتياطي" },
      { key: "storage", view: "storage", label: "التخزين", hint: "مساحة الأجهزة والتنظيف", advanced: true },
    ],
  },
  {
    id: "protect",
    label: "الحماية",
    entries: [
      { key: "guard", view: "guard", label: "حماية الهاتف", hint: "العثور والفقدان والقرب والطوارئ" },
      { key: "security", view: "security", label: "الأمان والخصوصية", hint: "قفل التطبيقات والتشفير والسجل" },
    ],
  },
  {
    id: "smart",
    label: "الأتمتة",
    entries: [
      { key: "automation", view: "automation", label: "الروتينات", hint: "أتمتة حسب الوقت والمكان والحدث" },
      { key: "intel", view: "intel", label: "الذكاء", hint: "البحث الموحد والتحليلات", advanced: true },
      { key: "tools", view: "tools", label: "الأدوات", hint: "المسح والمشاركة والطرفية", advanced: true },
      { key: "simulator", view: "simulator", label: "هاتف افتراضي", hint: "تجربة الميزات بلا هاتف", advanced: true },
    ],
  },
  {
    id: "settings",
    label: "الإعدادات",
    entries: [{ key: "settings", view: "settings", label: "الإعدادات", hint: "التفضيلات والنظام" }],
  },
]

/** المدخل النشط: شاشة الحماية بتبويب اللمس تُحسب «شاشة الهاتف» */
export function activeEntry(view: ViewId, guardTab: GuardTab): { section: NavSection; entry: NavEntry } {
  for (const s of SECTIONS) {
    for (const e of s.entries) {
      if (e.view !== view) continue
      if (e.guardTab && e.guardTab !== guardTab) continue
      if (!e.guardTab && view === "guard" && guardTab === "touch") continue
      return { section: s, entry: e }
    }
  }
  return { section: SECTIONS[0], entry: SECTIONS[0].entries[0] }
}

// ---- الوضع المبسط / الكامل (يُحفظ على هذا الجهاز) ----

export type UiMode = "full" | "simple"
const MODE_KEY = "nexus-ui-mode"
const MODE_EVT = "nexus-ui-mode"

export function getUiMode(): UiMode {
  if (typeof window === "undefined") return "full"
  try { return localStorage.getItem(MODE_KEY) === "simple" ? "simple" : "full" } catch { return "full" }
}
export function setUiMode(m: UiMode) {
  try { localStorage.setItem(MODE_KEY, m) } catch {}
  window.dispatchEvent(new Event(MODE_EVT))
}
function subscribe(cb: () => void) {
  window.addEventListener(MODE_EVT, cb)
  window.addEventListener("storage", cb)
  return () => { window.removeEventListener(MODE_EVT, cb); window.removeEventListener("storage", cb) }
}
export function useUiMode(): UiMode {
  return useSyncExternalStore(subscribe, getUiMode, () => "full")
}
/** الأقسام الظاهرة حسب الوضع — المبسط يخفي الشاشات المتقدمة والأقسام الفارغة */
export function visibleSections(mode: UiMode): NavSection[] {
  if (mode === "full") return SECTIONS
  return SECTIONS.map((s) => ({ ...s, entries: s.entries.filter((e) => !e.advanced) })).filter((s) => s.entries.length > 0)
}
