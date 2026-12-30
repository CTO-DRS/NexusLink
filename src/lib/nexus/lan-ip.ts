// اختيار عنوان IPv4 الذي يصل له الهاتف على شبكة Wi-Fi المنزلية.
//
// بلاغ المالك 2026-12-30: الـ QR حمل 26.214.87.132 (محول Radmin VPN) لأن
// الاختيار السابق كان «أول IPv4 غير داخلي» — ترتيب المحولات في ويندوز يضع
// محولات VPN/الآلات الافتراضية قبل Wi-Fi أحيانًا، فيفشل الاقتران.
// القاعدة: عناوين RFC1918 الخاصة أولًا، والمحولات الافتراضية/VPN آخرًا،
// و169.254 (بلا DHCP) لا تُختار أبدًا.

export interface IfaceAddr {
  address: string
  family: string | number
  internal: boolean
}

const VIRTUAL_NAME =
  /(vethernet|hyper-v|virtualbox|vbox|vmware|vmnet|radmin|hamachi|zerotier|tailscale|wireguard|openvpn|tap-|tap\d|tun\d|utun|wsl|docker|br-|virbr|npcap|loopback|bluetooth|nordlynx|proton|mullvad|anyconnect|fortinet|globalprotect)/i

function privateRank(ip: string): number {
  const [a, b] = ip.split(".").map(Number)
  if (a === 192 && b === 168) return 0 // الأشيع للراوترات المنزلية
  if (a === 10) return 1
  if (a === 172 && b >= 16 && b <= 31) return 2 // Docker/WSL غالبًا هنا — بعد 10/192
  if (a === 100 && b >= 64 && b <= 127) return 5 // CGNAT (Tailscale)
  return 4 // عام/غير خاص (مثل 26.x لـ Radmin)
}

/** يعيد أفضل عنوان LAN، أو null. */
export function pickLanIpv4(ifaces: Record<string, IfaceAddr[] | undefined>): string | null {
  return rankLanIpv4(ifaces)[0] ?? null
}

/** كل المرشحين مرتبين (الأفضل أولًا) — للعرض أو المحاولة المتعاقبة. */
export function rankLanIpv4(ifaces: Record<string, IfaceAddr[] | undefined>): string[] {
  const cands: { ip: string; score: number; order: number }[] = []
  let order = 0
  for (const [name, list] of Object.entries(ifaces)) {
    for (const a of list ?? []) {
      const fam = typeof a.family === "number" ? `IPv${a.family}` : a.family
      if (!a || a.internal || fam !== "IPv4") continue
      if (a.address.startsWith("169.254.") || a.address.startsWith("127.")) continue
      const virtual = VIRTUAL_NAME.test(name)
      cands.push({ ip: a.address, score: privateRank(a.address) + (virtual ? 10 : 0), order: order++ })
    }
  }
  cands.sort((x, y) => x.score - y.score || x.order - y.order)
  return [...new Set(cands.map((c) => c.ip))]
}

/** وصف كل عنوان IPv4 مرشح (للتشخيص): اسم المحول، خاص/عام، افتراضي/VPN — مرتبة كالاختيار. */
export function describeLanIpv4(ifaces: Record<string, IfaceAddr[] | undefined>): { name: string; address: string; private: boolean; virtual: boolean }[] {
  const order = rankLanIpv4(ifaces)
  const out: { name: string; address: string; private: boolean; virtual: boolean }[] = []
  for (const ip of order) {
    const name = Object.entries(ifaces).find(([, l]) => (l ?? []).some((a) => a.address === ip))?.[0] ?? ""
    out.push({ name, address: ip, private: privateRank(ip) <= 2, virtual: VIRTUAL_NAME.test(name) })
  }
  return out
}
