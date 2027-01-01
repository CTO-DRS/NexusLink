// NexusLink — سجل معالجات الجسور: peer واحد لـ socket.io وNexusWire
// ============================================================
// قبلها: NexusWire يرحّل كل قناة باتصال socket.io داخلي إلى جسرها —
// قفزة ترميز/فك ومصافحة لكل (جلسة × قناة). الآن معالجات الجسر
// تُسجَّل مرة واحدة على BridgeHub، وكل عميل — socket.io مباشر أو
// NexusWire مباشر — peer بنفس الواجهة: id وhandshake وemit وbroadcast
// وon وdisconnect. دلالات الثقة تقرأ handshake نفسه في الحالتين:
// المباشر يحمل عنوان العميل الحقيقي كما حسمته البوابة، فلا تتحول
// loopback الداخلية إلى ثقة. قناة بلا معالج مسجل تبقى على ترحيل
// socket.io القائم حرفيًا (هجرة قناةً قناة).
import type { IncomingHttpHeaders } from "http"

export interface BridgeHandshake {
  address?: string
  headers?: IncomingHttpHeaders
}

export type BridgeHandler = (...args: never[]) => void

export interface BridgePeer {
  readonly id: string
  readonly handshake: BridgeHandshake
  /** حالة لكل peer (دور media مثلًا) — socket.io يشارك socket.data نفسه */
  data: Record<string, unknown>
  emit(event: string, ...args: unknown[]): void
  readonly broadcast: { emit(event: string, ...args: unknown[]): void }
  on(event: string, handler: BridgeHandler): void
  /** قطع من جهة الجسر (جهاز محظور مثلًا) — socket.io فعلي، والمباشر تنظيف كامل */
  disconnect(): void
  /** طلب مع ack ومهلة — socket.io أصلي؛ المباشر يرفض صراحة حتى يدعمه البروتوكول خادمًا→عميلًا */
  request(event: string, data: unknown, timeoutMs: number): Promise<unknown>
}

export interface DirectPeerHandle {
  readonly id: string
  /** حدث وارد من العميل المباشر إلى معالجات الجسر، وack اختياري أخير */
  dispatch(event: string, args: unknown[], ack?: (...res: unknown[]) => void): void
  disconnect(): void
}

type ConnectionHandler = (peer: BridgePeer) => void

/** مركز جسر واحد: كل peersه (socket.io + مباشر) وبث واحد لهم جميعًا */
export class BridgeHub {
  private peers = new Map<string, BridgePeer>()
  private handler: ConnectionHandler | null = null

  onConnection(handler: ConnectionHandler): void {
    this.handler = handler
  }

  get size(): number {
    return this.peers.size
  }

  get(id: string): BridgePeer | null {
    return this.peers.get(id) ?? null
  }

  has(id: string): boolean {
    return this.peers.has(id)
  }

  /** كل الpeers الحاليين — لبث مميز حسب handshake (مثل حافظة prod F6) */
  list(): BridgePeer[] {
    return [...this.peers.values()]
  }

  /** بث لكل peer متصل مهما كان نقله */
  emit(event: string, ...args: unknown[]): void {
    for (const peer of this.peers.values()) {
      try { peer.emit(event, ...args) } catch { /* peer مات — disconnect ينظفه */ }
    }
  }

  emitExcept(exceptId: string, event: string, ...args: unknown[]): void {
    for (const peer of this.peers.values()) {
      if (peer.id === exceptId) continue
      try { peer.emit(event, ...args) } catch { /* كما أعلاه */ }
    }
  }

  /**
   * تسجيل peer جاهز (غلاف socket.io) وتشغيل معالج الاتصال عليه.
   * الإزالة عند disconnect مسؤولية الغلاف عبر remove().
   */
  add(peer: BridgePeer): void {
    this.peers.set(peer.id, peer)
    this.handler?.(peer)
  }

  remove(id: string): void {
    this.peers.delete(id)
  }

  /**
   * عميل مباشر (NexusWire): emit يخرج عبر onOutbound، والأحداث الواردة
   * تصل المعالجات بـ dispatch، وdisconnect يشغّل معالجات الانقطاع مرة
   * واحدة ويزيل الpeer من المركز.
   */
  attachDirect(opts: {
    id: string
    handshake: BridgeHandshake
    onOutbound: (event: string, args: unknown[]) => void
  }): DirectPeerHandle {
    const handlers = new Map<string, BridgeHandler[]>()
    let gone = false
    const disconnectFn = () => {
      if (gone) return
      gone = true
      this.remove(opts.id)
      const list = handlers.get("disconnect") ?? []
      for (const h of list) {
        try { (h as () => void)() } catch { /* تنظيف أخير */ }
      }
      handlers.clear()
    }
    const peer: BridgePeer = {
      id: opts.id,
      handshake: opts.handshake,
      data: {},
      emit: (event, ...args) => { if (!gone) opts.onOutbound(event, args) },
      broadcast: {
        emit: (event, ...args) => this.emitExcept(opts.id, event, ...args),
      },
      on: (event, handler) => {
        const list = handlers.get(event) ?? []
        list.push(handler)
        handlers.set(event, list)
      },
      request: () => Promise.reject(new Error("ack-unsupported-direct")),
      disconnect: disconnectFn,
    }
    this.add(peer)
    return {
      id: opts.id,
      dispatch: (event, args, ack) => {
        if (gone) return
        // §62: أحداث دورة حياة socket.io لا تُحقن من عميل منضم
        if (event === "disconnect" || event === "connect" || event === "error") return
        const list = handlers.get(event)
        if (!list) return
        const full = ack ? [...args, ack] : args
        for (const h of list) {
          try { (h as (...a: unknown[]) => void)(...full) } catch { /* معالج تالف لا يقتل الجلسة */ }
        }
      },
      disconnect: disconnectFn,
    }
  }
}

/** غلاف socket.io بنفس واجهة الpeer — النقل القائم حرفيًا */
export function socketIoPeer(socket: {
  id: string
  handshake: BridgeHandshake
  data?: Record<string, unknown>
  emit(event: string, ...args: unknown[]): unknown
  broadcast: { emit(event: string, ...args: unknown[]): unknown }
  on(event: string, handler: BridgeHandler): unknown
  disconnect(close?: boolean): unknown
  timeout(ms: number): {
    emit(event: string, data: unknown, cb: (err: Error | null, res: unknown) => void): unknown
  }
}, hub?: BridgeHub): BridgePeer {
  return {
    id: socket.id,
    handshake: socket.handshake,
    data: socket.data ?? {},
    emit: (event, ...args) => { socket.emit(event, ...args) },
    // بمركز: البث يصل peers النقلين؛ بلا مركز: socket.io وحده كما كان
    broadcast: { emit: (event, ...args) => {
      if (hub) hub.emitExcept(socket.id, event, ...args)
      else socket.broadcast.emit(event, ...args)
    } },
    on: (event, handler) => { socket.on(event, handler) },
    disconnect: () => { socket.disconnect(true) },
    request: (event, data, timeoutMs) =>
      new Promise((resolve, reject) => {
        socket.timeout(timeoutMs).emit(event, data, (err, res) => {
          if (err) reject(err)
          else resolve(res)
        })
      }),
  }
}

// ── سجل القنوات ذات المعالج المباشر ──
// الجسر يسجّل مركزه عند إقلاعه؛ NexusWire يسأل قبل الترحيل الداخلي.
// غياب التسجيل = القناة لم تُهجَّر بعد، والترحيل socket.io يبقى كما هو.
const directHubs = new Map<string, BridgeHub>()

export function registerDirectHub(channel: string, hub: BridgeHub): void {
  directHubs.set(channel, hub)
}

export function directHubFor(channel: string): BridgeHub | null {
  return directHubs.get(channel) ?? null
}
