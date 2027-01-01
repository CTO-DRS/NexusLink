// معالج مسار فوق القلب المستقل §53 — Next يعيد تصديره والقلب يخدمه وحده.
import type { CoreRequest } from "../../core-api"
import { io } from "socket.io-client"
import { loadPersistedFires } from "@/lib/nexus/automation-persist"
import { ensureAutomationBridge, automationBridgeStatus } from "@/lib/nexus/automation-bridge"
import { publicErrorMessage } from "@/lib/nexus/safe-error"
import { directHubFor } from "@/lib/nexus/bridge-hub"


// API عام 2.0 — واجهة REST للأتمتة (عقد §34.أ — M3.1)
// ============================================================
// واجهة عامة فوق محرك الروتينات القائم: كل عمليات الكتابة تمر عبر مقبس
// الجسر (3008) — **نفس تعقيم sanitizeRule حرفيًا، صفر ازدواج تحقق** —
// والقراءة لحظة الاتصال من auto:state. هذا هو المسار نفسه الذي تستخدمه
// الواجهة، فما يرفضه المحرر يرفضه الـAPI والـSDK والـCLI بالسبب نفسه.

type BridgeSocket = Pick<ReturnType<typeof io>, "emit" | "on" | "once" | "off">

function withBridge<T>(fn: (socket: BridgeSocket) => Promise<T>, timeoutMs = 6000): Promise<T> {
  const boot = ensureAutomationBridge()
  if (!boot?.booted && !automationBridgeStatus()?.booted) {
    return Promise.reject(new Error("جسر الروتينات غير جاهز"))
  }
  // §58: NEXUS_UNIFIED_DIRECT=1 يصل معالجات automation مباشرة
  // بلا عميل socket.io داخلي؛ حذفه يرجع الاتصال حرفيًا. نفس
  // التعقيم والرفض المسبب لأن المعالجات نفسها في الحالتين.
  const hub = process.env.NEXUS_UNIFIED_DIRECT === "1" ? directHubFor("automation") : null
  if (hub) {
    return new Promise<T>((resolve, reject) => {
      const listeners = new Map<string, Set<(...a: never[]) => void>>()
      // حالة الاتصال الأولى تصل قبل تسجيل المستمع — تُحجز وتُسلَّم
      // عند أول تسجيل لحدثها، كما يفعل مقبس socket.io بعد connect.
      const buffered = new Map<string, unknown[][]>()
      const handle = hub.attachDirect({
        id: `api:automation:${Math.random().toString(36).slice(2)}`,
        handshake: { address: "127.0.0.1", headers: {} },
        onOutbound: (event, args) => {
          const set = listeners.get(event)
          if (!set?.size) {
            const q = buffered.get(event) ?? []
            q.push(args); buffered.set(event, q)
            return
          }
          for (const h of [...set]) (h as (...a: unknown[]) => void)(...args)
        },
      })
      const socket: BridgeSocket = {
        emit: ((event: string, ...args: unknown[]) => {
          const ack = typeof args[args.length - 1] === "function"
            ? args.pop() as (...res: unknown[]) => void : undefined
          handle.dispatch(event, args, ack)
          return socket
        }) as BridgeSocket["emit"],
        on: ((event: string, h: (...a: never[]) => void) => {
          const set = listeners.get(event) ?? new Set()
          set.add(h); listeners.set(event, set)
          for (const args of buffered.get(event) ?? []) {
            ;(h as (...a: unknown[]) => void)(...args)
          }
          buffered.delete(event)
          return socket
        }) as BridgeSocket["on"],
        once: ((event: string, h: (...a: never[]) => void) => {
          const wrap = ((...a: never[]) => {
            listeners.get(event)?.delete(wrap)
            h(...a)
          }) as (...a: never[]) => void
          const q = buffered.get(event)
          if (q?.length) {
            buffered.delete(event)
            queueMicrotask(() => (h as (...a: unknown[]) => void)(...q[0]))
            return socket
          }
          const set = listeners.get(event) ?? new Set()
          set.add(wrap); listeners.set(event, set)
          return socket
        }) as BridgeSocket["once"],
        off: ((event: string, h: (...a: never[]) => void) => {
          listeners.get(event)?.delete(h)
          return socket
        }) as BridgeSocket["off"],
      }
      const timer = setTimeout(() => {
        handle.disconnect()
        reject(new Error("انتهت مهلة جسر الروتينات"))
      }, timeoutMs)
      fn(socket).then(
        (v) => { clearTimeout(timer); handle.disconnect(); resolve(v) },
        (e) => { clearTimeout(timer); handle.disconnect(); reject(e) },
      )
    })
  }
  return new Promise<T>((resolve, reject) => {
    const socket = io("http://127.0.0.1:3008", { transports: ["websocket"], timeout: 3000 })
    const done = (fn2: () => void) => {
      clearTimeout(timer)
      try { socket.close() } catch { /* ignore */ }
      fn2()
    }
    const timer = setTimeout(() => done(() => reject(new Error("انتهت مهلة جسر الروتينات"))), timeoutMs)
    socket.on("connect_error", () => done(() => reject(new Error("فشل الاتصال بجسر الروتينات"))))
    socket.on("connect", () => { fn(socket).then((v) => done(() => resolve(v))).catch((e) => done(() => reject(e))) })
  })
}

/** انتظار auto:state التالي (أو الأول عند الاتصال) */
function waitState(socket: BridgeSocket): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    socket.once("auto:state", (s: Record<string, unknown>) => resolve(s))
  })
}

/** انتظار auto:state الذي يحوي (أو لا يحوي) معرفًا — أو auto:rejected مسببًا */
function waitSettled(socket: BridgeSocket, id: string, want: boolean): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const finish = (fn: () => void) => { socket.off("auto:state", onState); socket.off("auto:rejected", onRej); fn() }
    const onState = (s: Record<string, unknown>) => {
      const has = ((s.rules as { id: string }[] | undefined) ?? []).some((r) => r.id === id)
      if (has === want) finish(() => resolve(s))
    }
    const onRej = (d: { error?: string }) => finish(() => reject(new Error(String(d.error ?? "مرفوض"))))
    socket.on("auto:state", onState)
    socket.on("auto:rejected", onRej)
  })
}

/** انتظار auto:state الذي يحوي (أو لا يحوي) اسمًا — للقواعد الجديدة بلا معرف */
function waitNamed(socket: BridgeSocket, name: string, want: boolean): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const finish = (fn: () => void) => { socket.off("auto:state", onState); socket.off("auto:rejected", onRej); fn() }
    const onState = (s: Record<string, unknown>) => {
      const has = ((s.rules as { name?: string }[] | undefined) ?? []).some((r) => r.name === name)
      if (has === want) finish(() => resolve(s))
    }
    const onRej = (d: { error?: string }) => finish(() => reject(new Error(String(d.error ?? "مرفوض"))))
    socket.on("auto:state", onState)
    socket.on("auto:rejected", onRej)
  })
}

export async function GET() {
  try {
    const state = await withBridge<Record<string, unknown>>(async (socket) => waitState(socket))
    return Response.json({
      rules: state.rules ?? [],
      stats: state.stats ?? null,
      alerts: { unseen: (state.alerts as { unseen?: number } | undefined)?.unseen ?? 0 },
      bootedAt: state.bootedAt ?? null,
    })
  } catch (e) {
    return Response.json({ error: publicErrorMessage(e) }, { status: 503 })
  }
}

export async function POST(req: CoreRequest) {
  const body = await req.json().catch(() => ({}))
  const action = String(body.action ?? "")
  try {
    if (action === "fires") {
      // الإطلاقات المرسوخة من SQLite (مصدر الحقيقة الدائم — عقد §26.ح)
      const fires = (await loadPersistedFires()) ?? []
      return Response.json({ fires })
    }
    if (action === "upsert") {
      const rule = body.rule && typeof body.rule === "object" ? body.rule : null
      if (!rule) return Response.json({ error: "قاعدة مفقودة أو غير صالحة" }, { status: 400 })
      const wantId = typeof (rule as { id?: string }).id === "string" ? (rule as { id?: string }).id?.trim() : ""
      const name = String((rule as { name?: string }).name ?? "")
      const out = await withBridge<Record<string, unknown>>(async (socket) => {
        if (wantId) {
          socket.emit("rule:upsert", { rule })
          return await waitSettled(socket, String(wantId), true)
        }
        // قاعدة جديدة بلا معرف: انتظر state تحوي الاسم (حالة الاتصال الأولى لا تكفي)
        socket.emit("rule:upsert", { rule })
        return await waitNamed(socket, name, true)
      }) as Record<string, unknown>
      const created = ((out.rules as { name?: string; id?: string }[] | undefined) ?? [])
        .find((r) => r.name === name)
      return Response.json({ ok: true, rule: created ?? null })
    }
    if (action === "delete") {
      const id = String(body.id ?? "").trim()
      if (!id) return Response.json({ error: "معرف مفقود" }, { status: 400 })
      await withBridge(async (socket) => {
        socket.emit("rule:delete", { id })
        return await waitSettled(socket, id, false)
      })
      return Response.json({ ok: true })
    }
    if (action === "toggle") {
      const id = String(body.id ?? "").trim()
      if (!id) return Response.json({ error: "معرف مفقود" }, { status: 400 })
      await withBridge(async (socket) => {
        socket.emit("rule:toggle", { id, enabled: Boolean(body.enabled) })
        // لا تأكيد لاحق مطلوب — الحالة التالية تكفي (بث عام)
        await waitState(socket)
        return true
      })
      return Response.json({ ok: true })
    }
    if (action === "run") {
      // تشغيل يدوي عبر rule:run-now — نفس مسار زر الواجهة حرفيًا (بما فيه
      // الفرض اللحظي §35.ب: قاعدة تكامل ميت لا يُنفّذ فعلها ويثبّت الرفض).
      // **الإقرار (ack) بعد الحسم**: انتظار ack الجسر بدل waitState —
      // الدرس الموثق (§35): waitState يلتقط الحالة الابتدائية للمقبس فيُغلق
      // الاتصال قبل معالجة run-now فتضيع العملية صامتة.
      const id = String(body.id ?? "").trim()
      if (!id) return Response.json({ error: "معرف مفقود" }, { status: 400 })
      const out = await withBridge<Record<string, unknown>>(async (socket) =>
        new Promise<Record<string, unknown>>((resolve) => {
          socket.emit("rule:run-now", { id }, (resp: Record<string, unknown>) => resolve(resp ?? { ok: true }))
        }),
      )
      if (out?.ok === false) {
        return Response.json({ ok: false, error: String(out.error ?? "مرفوض") }, { status: 404 })
      }
      return Response.json({ ok: true })
    }
    return Response.json({ error: `إجراء غير معروف: ${action}` }, { status: 400 })
  } catch (e) {
    // رفض الجسر (تعقيم/قواعد §26.ي/§33.ج) يعود 400 مسببًا — نفس سبب الواجهة
    return Response.json({ error: publicErrorMessage(e) }, { status: 400 })
  }
}
