// فحص سياسة الرد السريع: رمز استعمال واحد، انتهاء، حدود صورة ونص.
import assert from 'node:assert'
import { ReplyTokens, validImageB64, validReplyText, validReplyToken, MAX_IMAGE_BYTES } from '../mini-services/comms-service/notif-reply-policy.js'

assert.equal(validReplyToken('abcDEF123_-xyzABC456'), true)
assert.equal(validReplyToken('short'), false)
assert.equal(validReplyToken('bad token!!bad token'), false)

const jpg = Buffer.from([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]).toString('base64')
assert.equal(validImageB64(jpg), jpg)
assert.equal(validImageB64(Buffer.from('notjpeg!').toString('base64')), null)
const big = Buffer.alloc(MAX_IMAGE_BYTES + 1); big[0] = 0xff; big[1] = 0xd8
big[big.length - 2] = 0xff; big[big.length - 1] = 0xd9
assert.equal(validImageB64(big.toString('base64')), null)
assert.equal(validImageB64(''), null)

assert.equal(validReplyText('  مرحبا '), 'مرحبا')
assert.equal(validReplyText('   '), null)
assert.equal(validReplyText('x'.repeat(1001)), null)

const t = new ReplyTokens(1000, 2)
assert.equal(t.register('token-aaaaaaaaaaaaaa', 'agent1', 0), true)
assert.equal(t.consume('token-aaaaaaaaaaaaaa', 500), 'agent1')
assert.equal(t.consume('token-aaaaaaaaaaaaaa', 500), null) // استعمال واحد
assert.equal(t.register('token-bbbbbbbbbbbbbb', 'agent1', 0), true)
assert.equal(t.consume('token-bbbbbbbbbbbbbb', 2000), null) // منتهٍ
assert.equal(t.register('bad', 'agent1', 0), false)
t.register('token-cccccccccccccc', 'agent2', 0)
t.dropAgent('agent2')
assert.equal(t.consume('token-cccccccccccccc', 1), null)
console.log('notif-reply-verify: 16/16')
