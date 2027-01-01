//! حالة جلسة طرف واحد — nexuswire-v1 §6: seq صادر، نافذة تكرار، ack تراكمي، مخزن إعادة.
use std::collections::{BTreeMap, BTreeSet, HashMap, VecDeque};

use crate::{DEDUP_WINDOW, REPLAY_CAP, REPLAY_CAP_BYTES, SESSION_ID_BYTES};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Inbound { Ok, Duplicate, ReplayOld }

impl Inbound {
    pub fn as_str(&self) -> &'static str {
        match self { Self::Ok => "ok", Self::Duplicate => "duplicate", Self::ReplayOld => "replay-old" }
    }
}

struct Outbound { channel: u8, seq: u32, frame: Vec<u8> }

pub struct SessionCore {
    pub session: [u8; SESSION_ID_BYTES],
    out_seq: HashMap<u8, u32>,
    seen: HashMap<u8, BTreeSet<u32>>,
    last_in: HashMap<u8, u32>,
    replay: VecDeque<Outbound>,
    replay_bytes: usize,
    acked_out: HashMap<u8, u32>,
    acked_in: BTreeMap<u8, u32>,
    pub duplicates: u64,
    pub replays_dropped: u64,
}

impl SessionCore {
    pub fn new(session: [u8; SESSION_ID_BYTES]) -> Self {
        Self { session, out_seq: HashMap::new(), seen: HashMap::new(), last_in: HashMap::new(),
            replay: VecDeque::new(), replay_bytes: 0, acked_out: HashMap::new(), acked_in: BTreeMap::new(),
            duplicates: 0, replays_dropped: 0 }
    }

    pub fn next_seq(&mut self, channel: u8) -> u32 {
        let s = self.out_seq.entry(channel).or_insert(0);
        *s = s.wrapping_add(1);
        *s
    }

    /// سقف 256 إطارًا و16 MiB، أيهما أقرب.
    pub fn track_outbound(&mut self, channel: u8, seq: u32, frame: Vec<u8>) {
        self.replay_bytes += frame.len();
        self.replay.push_back(Outbound { channel, seq, frame });
        while self.replay.len() > REPLAY_CAP || self.replay_bytes > REPLAY_CAP_BYTES {
            if let Some(o) = self.replay.pop_front() { self.replay_bytes -= o.frame.len(); self.replays_dropped += 1; }
        }
    }

    pub fn on_ack(&mut self, channel: u8, ack: u32) {
        if ack <= *self.acked_out.get(&channel).unwrap_or(&0) { return; }
        self.acked_out.insert(channel, ack);
        let mut freed = 0;
        self.replay.retain(|o| { let keep = !(o.channel == channel && o.seq <= ack); if !keep { freed += o.frame.len(); } keep });
        self.replay_bytes -= freed;
    }

    pub fn unacked_for(&self, resume_ack: &HashMap<u8, u32>) -> Vec<&[u8]> {
        self.replay.iter().filter(|o| o.seq > *resume_ack.get(&o.channel).unwrap_or(&0)).map(|o| o.frame.as_slice()).collect()
    }

    pub fn accept_inbound(&mut self, channel: u8, seq: u32) -> Inbound {
        if seq == 0 { return Inbound::ReplayOld; }
        let set = self.seen.entry(channel).or_default();
        if set.contains(&seq) { self.duplicates += 1; return Inbound::Duplicate; }
        let last = *self.last_in.get(&channel).unwrap_or(&0);
        if last > DEDUP_WINDOW && seq <= last - DEDUP_WINDOW { self.duplicates += 1; return Inbound::ReplayOld; }
        set.insert(seq);
        if seq > last { self.last_in.insert(channel, seq); }
        if set.len() > DEDUP_WINDOW as usize {
            let floor = self.last_in[&channel].saturating_sub(DEDUP_WINDOW);
            *set = set.split_off(&(floor + 1));
        }
        Inbound::Ok
    }

    pub fn note_ack_sent(&mut self, channel: u8, seq: u32) {
        let e = self.acked_in.entry(channel).or_insert(0);
        if seq > *e { *e = seq; }
    }

    /// آخر seq أُكّد فعلًا لكل قناة (لا آخر مقبول) — يُرسل في resume.
    pub fn resume_state(&self) -> BTreeMap<u8, u32> { self.acked_in.clone() }
}
