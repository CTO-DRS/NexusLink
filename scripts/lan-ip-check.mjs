#!/usr/bin/env node
// اختبار اختيار عنوان LAN للـ QR (src/lib/nexus/lan-ip.ts) — حالات ويندوز الحقيقية.
// يشغَّل عبر: node --experimental-strip-types scripts/lan-ip-check.mjs  (أو bun)
const { pickLanIpv4 } = await import("../src/lib/nexus/lan-ip.ts")
const A = (address, family = "IPv4", internal = false) => ({ address, family, internal })
const cases = [
  ["Radmin قبل Wi-Fi (بلاغ المالك)", { "Radmin VPN": [A("26.214.87.132")], "Wi-Fi": [A("192.168.1.23")] }, "192.168.1.23"],
  ["Hyper-V قبل Ethernet", { "vEthernet (WSL)": [A("172.29.80.1")], Ethernet: [A("10.0.0.5")] }, "10.0.0.5"],
  ["169.254 يُتجاهل", { Ethernet: [A("169.254.10.2")], "Wi-Fi": [A("192.168.0.9")] }, "192.168.0.9"],
  ["Tailscale آخرًا", { Tailscale: [A("100.101.1.2")], "Wi-Fi": [A("10.1.1.4")] }, "10.1.1.4"],
  ["العائلة الرقمية (Node 18)", { "Wi-Fi": [A("192.168.2.4", 4)] }, "192.168.2.4"],
  ["IPv6 والداخلي يُتجاهلان", { lo: [A("127.0.0.1", "IPv4", true)], "Wi-Fi": [A("fe80::1", "IPv6")] }, null],
  ["VPN وحده أفضل من لا شيء", { "Radmin VPN": [A("26.1.2.3")] }, "26.1.2.3"],
]
let bad = 0
for (const [name, ifs, want] of cases) {
  const got = pickLanIpv4(ifs)
  if (got !== want) { console.error(`✗ ${name}: ${got} ≠ ${want}`); bad++ } else console.log(`✓ ${name}`)
}
if (bad) process.exit(1)
console.log(`✓ lan-ip-check ${cases.length}/${cases.length}`)
