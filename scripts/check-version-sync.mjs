#!/usr/bin/env node
// Fails when the platform version files disagree (package.json, tauri.conf.json, Cargo.toml, pubspec, release.yml VERSION env, /api/version CURRENT).
import fs from "node:fs"
const read = (f) => fs.readFileSync(f, "utf8")
const v = {
  "package.json": JSON.parse(read("package.json")).version,
  "tauri.conf.json": JSON.parse(read("apps/desktop/src-tauri/tauri.conf.json")).version,
  "Cargo.toml": read("apps/desktop/src-tauri/Cargo.toml").match(/^version\s*=\s*"([^"]+)"/m)?.[1],
  "pubspec.yaml": read("nexuslink_mobile/pubspec.yaml").match(/^version:\s*([0-9.]+)/m)?.[1],
  "release.yml VERSION": read(".github/workflows/release.yml").match(/^\s*VERSION:\s*"([^"]+)"/m)?.[1],
  "api/version CURRENT (src/lib/nexus/api/version.ts §53)": read("src/lib/nexus/api/version.ts").match(/const CURRENT = "([^"]+)"/)?.[1],
}
const base = v["package.json"]
const bad = Object.entries(v).filter(([, x]) => x !== base)
for (const [k, x] of Object.entries(v)) console.log(`${x === base ? "ok  " : "FAIL"} ${k}: ${x}`)
if (bad.length) { console.error(`version mismatch against package.json (${base})`); process.exit(1) }
