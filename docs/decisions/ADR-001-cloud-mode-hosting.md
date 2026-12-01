# ADR-001: Optional Cloud Mode on Cloudflare Workers + D1

Date: 2026-11-27 (recorded 2026-12-01). Status: accepted and shipped in v0.1.1.

**Context.** The product is local-first. The owner wanted a shareable hosted links page with visit stats and lead capture, without giving up the "no cloud, no accounts, no telemetry by default" promise.

**Options.** (1) No hosted piece. (2) Third-party link-in-bio service. (3) Own Worker + D1 on the owner's free Cloudflare account. (4) Self-hosted server.

**Decision.** Option 3, strictly opt-in and off by default, with an explicit disclosure and a delete-everything action. No IPs, user agents or cookies stored; owner key stored only as a SHA-256 hash.

**Benefits.** Zero cost on the free tier, no server to run, same-origin proxy keeps the CSP tight.

**Trade-offs and risks.** Depends on one provider; handle squatting is bounded only by rate limits; the owner key lives in local storage (see `docs/security-review-cloud-mode.md`).

**Revisit when.** Free-tier limits are hit, a custom domain is bought, payments are added (needs a merchant account), or the key needs rotation.
