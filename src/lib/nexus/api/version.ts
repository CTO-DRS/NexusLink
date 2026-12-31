// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import { readEnterprisePolicy, isValidSemver, semverGte } from "@/lib/enterprise-policy"

// /api/version — الإصدار + سجل الإصدارات الحقيقي (عقد §16 بند 2 + §23).
// ============================================================
// الإصدار موحّد 0.1.0 (إعادة ترقيم 2026-11-26: المشروع يبدأ من v0.1.0 والوسوم القديمة محفوظة) عبر كل المنصات (tauri.conf.json/Cargo.toml/pubspec/package.json
// — أول minor بعد ختم M4: عقود ما بعد الوسم §41–§49 من TLS الذاتي إلى المرحّل
// سجل الإصدارات = GitHub Releases للمستودع العام (كاش 10 دقائق) — بلا
// مفاتيح API — مُتحداً مع التاريخ المحلي (البعيد يفوز عند التعارض) وفشل الجلب
// (أوفلاين/معدل) يعيد قائمة من الإصدار المحلي وحده.
const CURRENT = "0.1.2"
const RELEASES_API = "https://api.github.com/repos/CTO-DRS/NexusLink/releases?per_page=12"

type HistoryEntry = { version: string; tag: string; date: string; items: string[] }

let cache: { at: number; history: HistoryEntry[] } | null = null
const CACHE_MS = 10 * 60 * 1000

function localHistory(): HistoryEntry[] {
  return [
    {
      version: CURRENT,
      tag: "v0.1.2",
      date: "2026-12-31",
      items: [
        "مزامنة مجلد بين الهاتف والكمبيوتر بالاتجاهين (يدوي أو تلقائي كل 5 دقائق) بلا حذف، والتعارض يُبلَّغ ولا يُلمس",
        "معاينة ملفات PDF من الهاتف داخل البرنامج",
        "أدوار الأجهزة: مالك (كل الميزات) أو ضيف (ملفات فقط)",
        "واجهة وإعدادات معاد تنظيمها، الوضع الليلي/النهاري، شريط تقدم النقل، والرد على الإشعارات من الرئيسية",
      ],
    },
    {
      version: "0.1.1",
      tag: "v0.1.1",
      date: "2026-12-31",
      items: [
        "بمجرد ربط الهاتف: شاشة موافقات واحدة على الهاتف بزر «منح الكل»، والكمبيوتر يفتح شاشة الهاتف بالتحكم الكامل تلقائيًا",
        "إصلاح اتصال الهاتف الحي (الحالة كانت تعلق على «إعادة اتصال»): قنوات الهاتف تشتغل مع إقلاع البرنامج",
        "الإعدادات السريعة تنفذ فعليًا: الكشاف، الصوت، السطوع، عدم الإزعاج، التدوير",
        "المثبّت الصامت على ويندوز لا يعلق عند تعريف الشاشة الافتراضية",
      ],
    },
    {
      version: "0.1.0",
      tag: "v0.1.0",
      date: "2026-12-30",
      items: [
        "أول إصدار: مركز سطح المكتب (Windows وmacOS وLinux) ووكيل أندرويد، كل شيء محلي على شبكتك بلا سحابة",
        "اقتران آمن بالـ QR أو برمز من 6 أرقام بموافقتك، ويختار عنوان الواي فاي تلقائيًا ويخبرك لو الهاتف على بيانات الجوال أو شبكة أخرى",
        "تحكم بالكمبيوتر من هاتفك، مرآة الشاشة، نقل الملفات، الحافظة، الإشعارات، وقفل القرب",
        "تشخيص «الهاتف لا يتصل؟» مع إصلاح جدار الحماية بضغطة، وواجهة بست لغات",
      ],
    },
  ]
}

async function fetchHistory(): Promise<HistoryEntry[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.history
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 4000)
    const r = await fetch(RELEASES_API, {
      signal: ctrl.signal,
      cache: "no-store",
      headers: { "User-Agent": "NexusLink-Server/0.1.0", Accept: "application/vnd.github+json" },
    })
    clearTimeout(timer)
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const arr = (await r.json()) as Array<{
      tag_name?: string
      name?: string
      body?: string
      published_at?: string
      draft?: boolean
    }>
    const history: HistoryEntry[] = arr
      .filter((rel) => !rel.draft)
      .slice(0, 12)
      .map((rel) => ({
        version: (rel.tag_name ?? "").replace(/^v/, ""),
        tag: rel.tag_name ?? "",
        date: (rel.published_at ?? "").slice(0, 10),
        // body = ملاحظات الإصدار — مقسمة أسطرًا (الواجهة تعرضها قائمة)
        items: (rel.body ?? "")
          .split(/\r?\n/)
          .map((l) => l.replace(/^[-*#\s]+/, "").trim())
          .filter(Boolean)
          .slice(0, 10),
      }))
      // الجولات الفاشلة المحفوظة (v2.0.0-fix1/fix2) نُشرت بلا ملاحظات — عقد العرض:
      // لا قائمة ملاحظات فارغة في السجل (كل مدخل يُعرض بملاحظات غير فارغة ≤10)
      .filter((h) => h.version && h.items.length > 0)
    // اتحاد المحلي والبعيد (البعيد يفوز حرفيًا عند التعارض ثم ترتيب تاريخ تنازلي):
    // البعيد يحمل ملاحظات المنشور الحي، والمحلي يضمن التاريخ الغني (1.0→…→الحالي)
    // حتى والإصدارات القديمة غير منشورة — فلا يعود الواصل للشبكة بسجل أفقر من
    // الأوفلاين (إصلاح عقد العرض §16/§23 الذي كشفه فحص «تاريخ ترقية حقيقي ≥3»)
    const local = localHistory()
    const seen = new Set(history.map((h) => h.version))
    for (const h of local) {
      if (!seen.has(h.version)) {
        history.push(h)
        seen.add(h.version)
      }
    }
    history.sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1))
    cache = { at: Date.now(), history }
    return history
  } catch {
    // أوفلاين/محدود المعدل — لا نُخزّن الفشل؛ الإصدار المحلي يكفي بصدق
    return localHistory()
  }
}

export async function GET() {
  const history = await fetchHistory()
  const latest = history[0]?.version ?? CURRENT
  // §47 — ختم الإصدار الأدنى المؤسسي (إعلان لا حجب — الحد 47.و.3):
  // managed.minimumVersion من ملف السياسة v2 يُعلن هنا وفي الامتثال
  // والتقرير — الجهاز تحت الأرضية يُعلَن صاخبًا ولا يُرفض اتصاله.
  const pol = readEnterprisePolicy()
  const minimumVersion = pol.state === "managed" ? pol.minimumVersion : null
  const belowMinimum =
    minimumVersion !== null && isValidSemver(CURRENT) ? !semverGte(CURRENT, minimumVersion) : false
  return Response.json(
    {
      current: CURRENT,
      latest,
      channel: "stable",
      updatedAt: history[0]?.date ?? "",
      portable: true,
      signature: "minisign (Ed25519) — tauri-plugin-updater",
      changelog: history,
      // عقد §34.أ حرفيًا (تكليف 47): الدليل العام يوثق version() → { current, history }
      // — الاسم البديل يكمل العقد للطرف الثالث (changelog يبقى لمستهلكيه القائمين)
      history,
      policy: { minimumVersion, belowMinimum },
      t: Date.now(),
    },
    { headers: { "Cache-Control": "no-store" } },
  )
}
