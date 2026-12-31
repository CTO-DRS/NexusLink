"use client"
// NexusLink — عرض بث الشاشة العتادي §47 عبر WebCodecs
// الإطارات تصل مفكوكة التشفير ومجمعة من مستقبل Rust حدثًا
// (hw-stream-frame)؛ الفك هنا VideoDecoder عتادي حيث يدعمه WebView.
// خلف الإيقاف الافتراضي نفسه: بلا NEXUS_HW_STREAM=1 في سطح المكتب
// لا مقبس ولا أحداث، وتظهر الحالة صريحة بدل شاشة سوداء صامتة.
// لا يمس بث WebRTC الحالي. أبعاد الترميز من أول إطار إعدادات/مفتاحي
// عبر وصف Annex B — WebCodecs يقبل avc1/hevc بصيغة annexb في Chromium.
import { useEffect, useRef, useState } from "react"
import { MonitorPlay } from "lucide-react"
import { Badge } from "@/components/ui/badge"

type HwFrame = {
  codec: number; flags: number; frameId: number; ptsUs: number; dataB64: string
}
type HwState = {
  enabled: boolean; keyInstalled: boolean; frames: number
  decryptFailures: number; noKey: number
}

const FLAG_KEYFRAME = 0x01
const FLAG_CONFIG = 0x02
const FLAG_AUDIO = 0x04

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function HwStreamView() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [state, setState] = useState<HwState | null>(null)
  const [supported] = useState(
    () => typeof window !== "undefined" && "VideoDecoder" in window,
  )
  const [shown, setShown] = useState(0)

  useEffect(() => {
    const tauri = (window as unknown as {
      __TAURI__?: {
        core?: { invoke?: (c: string) => Promise<unknown> }
        event?: { listen?: <T>(n: string, f: (e: { payload: T }) => void) => Promise<() => void> }
      }
    }).__TAURI__
    if (!tauri?.core?.invoke) return
    let alive = true
    const poll = async () => {
      try {
        const s = (await tauri.core!.invoke!("hw_stream_state")) as HwState
        if (alive) setState(s)
      } catch { /* خارج Tauri */ }
    }
    void poll()
    const iv = setInterval(poll, 2000)

    let decoder: VideoDecoder | null = null
    let configuredFor = 0
    let unlisten: (() => void) | undefined
    if (supported && tauri.event?.listen) {
      void tauri.event.listen<HwFrame>("hw-stream-frame", (e) => {
        const f = e.payload
        if (f.flags & FLAG_AUDIO) return // الصوت مسار لاحق موثق في العقد
        const data = b64ToBytes(f.dataB64)
        try {
          if (!decoder || configuredFor !== f.codec) {
            decoder?.close()
            decoder = new VideoDecoder({
              output: (frame) => {
                const canvas = canvasRef.current
                const ctx = canvas?.getContext("2d")
                if (canvas && ctx) {
                  if (canvas.width !== frame.displayWidth) canvas.width = frame.displayWidth
                  if (canvas.height !== frame.displayHeight) canvas.height = frame.displayHeight
                  ctx.drawImage(frame, 0, 0)
                  setShown((n) => n + 1)
                }
                frame.close()
              },
              error: () => { decoder = null; configuredFor = 0 },
            })
            decoder.configure({
              codec: f.codec === 2 ? "hev1.1.6.L93.B0" : "avc1.640028",
              hardwareAcceleration: "prefer-hardware",
              optimizeForLatency: true,
            } as VideoDecoderConfig)
            configuredFor = f.codec
          }
          const isKey = (f.flags & (FLAG_KEYFRAME | FLAG_CONFIG)) !== 0
          if (decoder.state === "configured") {
            decoder.decode(new EncodedVideoChunk({
              type: isKey ? "key" : "delta",
              timestamp: f.ptsUs,
              data,
            }))
          }
        } catch {
          decoder = null; configuredFor = 0
        }
      }).then((u) => { unlisten = u })
    }
    return () => {
      alive = false
      clearInterval(iv)
      unlisten?.()
      try { decoder?.close() } catch { /* مغلق */ }
    }
  }, [supported])

  return (
    <div className="rounded-2xl border border-border bg-card p-3 space-y-2" dir="rtl">
      <div className="flex items-center gap-2">
        <MonitorPlay className="w-4 h-4 text-primary" />
        <span className="text-sm font-bold flex-1">بث الشاشة العتادي (تجريبي)</span>
        <Badge variant={state?.enabled ? "default" : "secondary"}>
          {state?.enabled ? "المستقبل يعمل" : "موقوف افتراضيًا"}
        </Badge>
      </div>
      {supported ? (
        <canvas ref={canvasRef} className="w-full rounded-xl bg-black aspect-video" />
      ) : (
        <p className="text-xs text-muted-foreground">
          هذا WebView لا يدعم WebCodecs — العرض العتادي غير متاح هنا،
          وبث WebRTC الحالي يعمل كما هو.
        </p>
      )}
      <p className="text-[11px] text-muted-foreground">
        {state
          ? `إطارات مفكوكة ${state.frames} · معروضة ${shown} · فشل فك ${state.decryptFailures} · بلا مفتاح ${state.noKey} · المفتاح ${state.keyInstalled ? "مثبت بالذاكرة" : "غير مثبت بعد"}`
          : "الحالة من تطبيق سطح المكتب فقط؛ التفعيل بـ NEXUS_HW_STREAM=1 حتى قياس جهاز حقيقي."}
      </p>
    </div>
  )
}
