"use client"
// عقد القشرة §61 — المحول الوحيد بين واجهة الويب وقشرة سطح المكتب.
// اليوم القشرة Tauri (withGlobalTauri في tauri.conf.json)؛ غدًا أي قشرة
// تنفذ السطح نفسه (invoke/listen/dialog) بلا لمس شاشة واحدة.
// خارج القشرة: isShell=false وinvoke يرفض وlisten/dialog يرجعان null،
// والمتصل يتعامل بهدوء كما كان. الأسماء القديمة أسماء مستعارة حرفية.

type ShellGlobal = {
  __TAURI__?: {
    core?: {
      invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>
      Channel?: new <T>() => { onmessage: ((m: T) => void) | null }
    }
    event?: { listen?: <T>(n: string, f: (e: { payload: T }) => void) => Promise<() => void> }
    dialog?: { open?: (o: Record<string, unknown>) => Promise<string | string[] | null> }
  }
}

function shell(): ShellGlobal["__TAURI__"] | undefined {
  if (typeof window === "undefined") return undefined
  return (window as unknown as ShellGlobal).__TAURI__
}

export function isShell(): boolean {
  return !!shell()?.core?.invoke
}

export function shellInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const inv = shell()?.core?.invoke
  if (!inv) return Promise.reject(new Error("لا قشرة سطح مكتب"))
  return inv<T>(cmd, args)
}

/** استماع حدث من القشرة — null خارجها (لا رفض ولا رمي). */
export function shellListen<T>(
  name: string, handler: (e: { payload: T }) => void,
): Promise<(() => void) | null> {
  const listen = shell()?.event?.listen
  if (!listen) return Promise.resolve(null)
  return listen<T>(name, handler)
}

/** حوار فتح أصلي — null خارج القشرة أو عند الإلغاء. */
export async function shellDialogOpen(
  options: Record<string, unknown>,
): Promise<string | string[] | null> {
  const open = shell()?.dialog?.open
  if (!open) return null
  try {
    return await open(options)
  } catch {
    return null
  }
}

/** قناة أحداث أحادية الاتجاه من القشرة (سحب الملفات) — null خارجها. */
export function shellChannel<T>(): { onmessage: ((m: T) => void) | null } | null {
  const Channel = shell()?.core?.Channel
  return Channel ? new Channel<T>() : null
}

// أسماء مستعارة — المستدعون القائمون بلا تغيير
export const isTauri = isShell
export const tauriInvoke = shellInvoke
