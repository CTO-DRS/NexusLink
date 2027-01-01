//! دلو رموز لكل قناة — nexuswire-v1 §1.2. الوقت يُمرَّر صراحة (ms) ليبقى حتميًا.
pub struct RateBucket { rate: f64, burst: f64, tokens: f64, last_ms: u64 }

impl RateBucket {
    pub fn new(rate_per_sec: u32, burst: u32, now_ms: u64) -> Self {
        Self { rate: rate_per_sec as f64, burst: burst as f64, tokens: burst as f64, last_ms: now_ms }
    }
    pub fn take(&mut self, now_ms: u64) -> bool {
        let dt = now_ms.saturating_sub(self.last_ms) as f64 / 1000.0;
        self.tokens = (self.tokens + dt * self.rate).min(self.burst);
        self.last_ms = now_ms;
        if self.tokens < 1.0 { return false; }
        self.tokens -= 1.0;
        true
    }
}
