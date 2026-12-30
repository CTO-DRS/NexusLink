#!/usr/bin/env node
// اختبار اختيار عنوان LAN للـ QR (src/lib/nexus/lan-ip.ts) — حالات ويندوز الحقيقية.
// يشغَّل عبر: node --experimental-strip-types scripts/lan-ip-check.mjs  (أو bun)
const { pickLanIpv4, rankLanIpv4 } = await import("../src/lib/nexus/lan-ip.ts")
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
// قائمة payload.hosts (QR متعدد العناوين): الترتيب الكامل، بلا تكرار، والحد 4 في المسار
const multi = [
  ["Radmin + Wi-Fi + WSL", { "Radmin VPN": [A("26.214.87.132")], "vEthernet (WSL)": [A("172.29.80.1")], "Wi-Fi": [A("192.168.1.23")] },
    ["192.168.1.23", "172.29.80.1", "26.214.87.132"]],
  ["تكرار العنوان على محولين", { "Wi-Fi": [A("192.168.1.23")], "Wi-Fi 2": [A("192.168.1.23")], Ethernet: [A("10.0.0.5")] },
    ["192.168.1.23", "10.0.0.5"]],
  ["ستة محولات ⇐ أول أربعة", { a: [A("10.0.0.1")], b: [A("10.0.0.2")], c: [A("10.0.0.3")], d: [A("10.0.0.4")], e: [A("10.0.0.5")], f: [A("10.0.0.6")] },
    ["10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4"], 4],
]
for (const [name, ifs, want, cap] of multi) {
  const got = rankLanIpv4(ifs).slice(0, cap ?? 99)
  if (JSON.stringify(got) !== JSON.stringify(want)) { console.error(`✗ hosts ${name}: ${got} ≠ ${want}`); bad++ } else console.log(`✓ hosts ${name}`)
}
if (bad) process.exit(1)
console.log(`✓ lan-ip-check ${cases.length + multi.length}/${cases.length + multi.length}`)
