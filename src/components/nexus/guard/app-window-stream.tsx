"use client"
// عرض بث نافذة تطبيق §48 داخل بطاقتها — إطارات مستقبل Rust
// متعدد المنافذ موسومة بمنفذها؛ كل بطاقة تفك WebCodecs إطارات
// منفذها وحدها (frameBelongsToWindow) فلا يعبر إطار نافذة لأخرى
// ولا إطار المرآة لبطاقة. إغلاق البطاقة يفك المفكك ويلغي الاستماع
// ويأمر مستقبل Rust بتصفير مفتاح النافذة وإسقاط ما في الطريق.
import { useEffect, useRef, useState } from "react"
import { frameBelongsToWindow } from "@/lib/nexus/app-windows-core"

type HwFrame = {
  port?: number; window?: boolean
  codec: number; flags: number; frameId: number; ptsUs: number; dataB64: string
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

export function AppWindowStream({ port }: { port: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [shown, setShown] = useState(0)
  const [supported] = useState(
    () => typeof window !== "undefined" && "VideoDecoder" in window,
  )

  useEffect(() => {
    const tauri = (window as unknown as {
      __TAURI__?: {
        core?: { invoke?: (c: string, a?: Record<string, unknown>) => Promise<unknown> }
        event?: { listen?: <T>(n: string, f: (e: { payload: T }) => void) => Promise<() => void> }
      }
    }).__TAURI__
    if (!supported || !tauri?.event?.listen) return
    let decoder: VideoDecoder | null = null
    let configuredFor = 0
    let unlisten: (() => void) | undefined
    void tauri.event.listen<HwFrame>("hw-stream-frame", (e) => {
      const f = e.payload
      if (!frameBelongsToWindow(f, { port })) return
      if (f.flags & FLAG_AUDIO) return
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
    return () => {
      unlisten?.()
      try { decoder?.close() } catch { /* مغلق */ }
      // لا تصفير مفتاح هنا: فك التركيب قد يكون تبديل تبويب، والمفتاح
      // يُسلَّم عند المصافحة فقط. التصفير عند إغلاق النافذة صراحة
      // في اللوحة (hw_stream_close_window).
    }
  }, [port, supported])

  if (!supported) {
    return (
      <p className="mt-3 text-center text-[11px] text-muted-foreground">
        هذا WebView لا يدعم WebCodecs — بث النافذة غير معروض هنا.
      </p>
    )
  }
  return (
    <div className="mt-3 space-y-1">
      <canvas ref={canvasRef} className="w-full rounded-xl bg-black aspect-video" />
      <p className="text-center text-[10px] text-muted-foreground">
        {shown > 0
          ? `إطارات معروضة في هذه البطاقة ${shown} · منفذ ${port}`
          : `بانتظار إطارات النافذة على منفذ ${port} — تطبيق آمن/DRM قد يظهر أسود`}
      </p>
    </div>
  )
}
