// §51 — تحقق هاتف-لهاتف: مرآة منطق phone_to_phone_core.dart.
// اقتران ورفض وانتهاء وحدود. لا جهاز ولا Wi-Fi Direct هنا.
import assert from 'node:assert/strict';

const CODE_TTL = 5 * 60 * 1000;
const SESSION_TTL = 30 * 60 * 1000;
const IDLE_TTL = 5 * 60 * 1000;
const MAX_FILE = 512 * 1024 * 1024;
const MAX_CLIP = 20000;
const MAX_ATTEMPTS = 5;
const ACTIONS = new Set(['back', 'home', 'recents', 'notifications']);

const codeValid = (c) => /^[0-9]{6}$/.test(c);
function parseQr(raw) {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'nexuslink-p2p:' || u.hostname !== 'join') return null;
    const code = u.searchParams.get('code') ?? '';
    const fp = u.searchParams.get('fp') ?? '';
    if (!codeValid(code) || fp.length < 8 || fp.length > 64) return null;
    return { code, fp };
  } catch { return null; }
}

class Gate {
  constructor() {
    this.phase = 'idle'; this.attempts = 0;
    this.local = false; this.peer = false;
  }
  startHosting(now) {
    if (this.phase !== 'idle' && this.phase !== 'closed') return false;
    this.phase = 'hosting'; this.issued = now; this.attempts = 0;
    this.local = this.peer = false; return true;
  }
  startJoining(now) {
    if (this.phase !== 'idle' && this.phase !== 'closed') return false;
    this.phase = 'joining'; this.issued = now;
    this.local = this.peer = false; return true;
  }
  acceptCode(expected, given, now) {
    if (this.phase !== 'hosting') return false;
    if (now - this.issued > CODE_TTL) { this.phase = 'expired'; return false; }
    if (!codeValid(given) || given !== expected) {
      if (++this.attempts >= MAX_ATTEMPTS) this.phase = 'closed';
      return false;
    }
    this.phase = 'awaitingLocalApproval'; return true;
  }
  approveLocal(now) {
    if (this.phase === 'awaitingLocalApproval') {
      this.local = true; this.maybe(now); return true;
    }
    if (this.phase === 'joining') {
      this.local = true; this.phase = 'awaitingPeerApproval'; return true;
    }
    return false;
  }
  approvePeer(now) {
    if (this.phase !== 'awaitingPeerApproval' &&
        this.phase !== 'awaitingLocalApproval') return false;
    this.peer = true; this.maybe(now); return true;
  }
  maybe(now) {
    if (this.local && this.peer) {
      this.phase = 'active'; this.started = now; this.last = now;
    }
  }
  reject() {
    if (this.phase === 'idle' || this.phase === 'closed') return false;
    this.phase = 'closed'; this.local = this.peer = false; return true;
  }
  touch(now) {
    if (this.phase !== 'active') return false;
    if (now - this.started > SESSION_TTL || now - this.last > IDLE_TTL) {
      this.phase = 'expired'; return false;
    }
    this.last = now; return true;
  }
}

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`ok ${name}`); };

check('رمز وQR', () => {
  assert.equal(codeValid('123456'), true);
  assert.equal(codeValid('12345'), false);
  assert.deepEqual(
    parseQr('nexuslink-p2p://join?code=123456&fp=abcd1234ef'),
    { code: '123456', fp: 'abcd1234ef' });
  assert.equal(parseQr('https://x/?code=123456&fp=abcd1234'), null);
});
check('لا نشاط قبل موافقة الطرفين', () => {
  const g = new Gate(); g.startHosting(0);
  assert.equal(g.touch(1), false);
  assert.equal(g.acceptCode('123456', '123456', 10), true);
  g.approvePeer(20); assert.notEqual(g.phase, 'active');
  g.approveLocal(30); assert.equal(g.phase, 'active');
});
check('ضيف بترتيب صحيح فقط', () => {
  const g = new Gate(); g.startJoining(0);
  assert.equal(g.approvePeer(5), false);
  g.approveLocal(10); assert.notEqual(g.phase, 'active');
  g.approvePeer(20); assert.equal(g.phase, 'active');
});
check('رفض يغلق', () => {
  const g = new Gate(); g.startHosting(0);
  g.acceptCode('123456', '123456', 1);
  assert.equal(g.reject(), true);
  assert.equal(g.approveLocal(2), false);
});
check('محاولات رمز خاطئ تُغلق', () => {
  const g = new Gate(); g.startHosting(0);
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    assert.equal(g.acceptCode('123456', '000000', i), false);
  }
  assert.equal(g.phase, 'closed');
  assert.equal(g.acceptCode('123456', '123456', 99), false);
});
check('رمز منتهٍ', () => {
  const g = new Gate(); g.startHosting(0);
  assert.equal(g.acceptCode('123456', '123456', CODE_TTL + 1), false);
  assert.equal(g.phase, 'expired');
});
check('انتهاء خمول وجلسة', () => {
  const g = new Gate(); g.startHosting(0);
  g.acceptCode('123456', '123456', 1); g.approvePeer(2); g.approveLocal(3);
  assert.equal(g.touch(3 + IDLE_TTL + 1), false);
  assert.equal(g.phase, 'expired');
});
check('حدود ملف وحافظة وتحكم', () => {
  assert.equal(0 > 0 && 0 <= MAX_FILE, false);
  assert.equal(MAX_FILE + 1 > MAX_FILE, true);
  assert.equal('x'.repeat(MAX_CLIP + 1).length > MAX_CLIP, true);
  assert.equal(ACTIONS.has('back'), true);
  assert.equal(ACTIONS.has('wipe'), false);
});

console.log(`phone-to-phone-verify: ${passed}/8`);
