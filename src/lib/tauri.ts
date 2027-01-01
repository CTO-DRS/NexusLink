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

// §62 بقايا: قائمة سماح صريحة — المحول كان يمرر أي اسم أمر،
// فXSS في webview يرث كل أوامر ACL. القائمة هي المستعمل فعليًا
// في src (جُردت بالبحث)؛ أمر جديد يُضاف هنا بوعي لا بالصدفة.
export const SHELL_COMMANDS: ReadonlySet<string> = new Set([
  "ble_adv_start", "ble_adv_state", "ble_adv_stop", "clip_apply",
  "clip_send_now", "diag_export", "diag_idle_state", "diag_sidecar_ports",
  "diag_speed_test", "files_context_menu", "files_reveal", "files_stream_cancel",
  "files_stream_open", "gyro_config", "gyro_config_set", "hw_stream_close_window",
  "hw_stream_set_key", "hw_stream_state", "input_exec", "input_open_permissions",
  "input_permission", "input_session", "lock_clear_pin", "lock_now_cmd",
  "lock_set_pin", "lock_state", "media_answer", "media_ice",
  "media_kind_stop", "media_open_player", "media_open_sound_settings", "media_screen_answer",
  "media_screen_ice", "media_screen_stop", "media_status", "media_vcam_install",
  "media_vcam_start", "media_vcam_status", "media_vcam_stop", "power_request",
  "system_mac", "tablet_config", "tablet_config_set", "updater_check_now",
  "updater_state", "vdisplay_disable", "vdisplay_enable",
])
export const SHELL_EVENTS: ReadonlySet<string> = new Set([
  "desktop://input-error", "desktop://input-session", "desktop://power", "hw-stream-frame",
  "media://state", "media://vcam-start",
])

function shell(): ShellGlobal["__TAURI__"] | undefined {
  if (typeof window === "undefined") return undefined
  return (window as unknown as ShellGlobal).__TAURI__
}

export function isShell(): boolean {
  return !!shell()?.core?.invoke
}

export function shellInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!SHELL_COMMANDS.has(cmd)) return Promise.reject(new Error(`أمر قشرة غير مسموح: ${cmd}`))
  const inv = shell()?.core?.invoke
  if (!inv) return Promise.reject(new Error("لا قشرة سطح مكتب"))
  return inv<T>(cmd, args)
}

/** استماع حدث من القشرة — null خارجها (لا رفض ولا رمي). */
export function shellListen<T>(
  name: string, handler: (e: { payload: T }) => void,
): Promise<(() => void) | null> {
  if (!SHELL_EVENTS.has(name)) return Promise.resolve(null)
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
