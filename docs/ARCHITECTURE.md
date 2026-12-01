# NexusLink architecture

A modular monolith per surface, chosen for its simplicity: no distributed system is needed for a local-first device hub. This file records what exists today; it does not propose a restructure.

## Modules and ownership

| Module | Path | Responsibility |
|---|---|---|
| Web app (Next.js) | `src/app`, `src/components`, `src/lib`, `src/hooks` | Hub UI, local API routes, i18n (`src/lib/i18n*`, Arabic text is the source key) |
| Desktop shell | `apps/desktop` (Tauri) | Packaging, native resources, updater |
| Local services | `mini-services/{gateway,comms-service,relay,remote-service}` | Pairing gateway, notifications/SMS mirror, relay, remote control |
| Android agent | `nexuslink_mobile` (Flutter: `lib/{core,data,domain,presentation,state}`) | Phone-side agent and UI; no Google cloud SDKs (CI guard) |
| Cloud Mode (optional, off by default) | `cloud/worker`, `src/lib/cloud-mode.ts`, `src/components/nexus/settings/cloud-mode-card.tsx`, `nexuslink_mobile/lib/{data/cloud_mode.dart,presentation/cloud_mode_card.dart}` | Hosted links page and stats on Cloudflare Worker + D1. See `docs/design/CLOUD-MODE.md` |
| Developer card | `src/components/nexus/settings/developer-card.tsx`, `src/lib/developer-*.ts`, `nexuslink_mobile/lib/presentation/developer_card.dart` | About-the-developer card, shared link/theme data on both clients |
| SDK / CLI | `sdk`, `cli` | MIT-licensed open set (`docs/OPEN-COMPONENTS.md`) |

## Boundaries and rules

- Cloud Mode is the only code that may contact a hosted service, and only after explicit opt-in. The web CSP is `connect-src 'self'`; outbound calls go through the same-origin `/api/cloud` proxy. While off, zero requests are sent.
- The Worker never stores IP addresses, user agents or cookies. Rate limits are keyed by handle.
- Feature code stays with its feature (the Cloud Mode card owns its settings). Shared UI lives in `src/components/ui` only when used by more than one feature.
- Storage keys are stable (`nexus.cloud.v1`, `nexus.devcard.theme`, `nexus.devcard.anim`). Changing a key needs a migration.
- Every UI string exists in 6 languages (ar/en/fr/es/de/ru); CI enforces it.
- Versions must agree across package.json, tauri.conf.json, Cargo.toml, pubspec.yaml, release.yml `VERSION` and `/api/version`; CI enforces it (`scripts/check-version-sync.mjs`).

## Quality gates (CI)

Lint, `tsc`, production build, e2e/i18n guard, secret scan, CodeQL, version sync, Android analyze + build + zero-cloud check, Worker tests (`node --test cloud/worker/worker.test.mjs`).

## Decisions

Impactful decisions are recorded in `docs/decisions/` (ADR-NNN files). Open owner decisions: D2-1, D2-2, D2-3.
