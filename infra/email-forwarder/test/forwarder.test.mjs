// Run: node --test infra/email-forwarder/test/forwarder.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_BYTES, dropReason, makeHandler, rewrite } from '../forwarder.mjs';

const FROM = 'contact@jaagodesh.org';
const ID = 'abc123def456ghi789';
const decodeFrom = (out) => out.toString('latin1').match(/^From: (.*) <contact@jaagodesh\.org>/m)[1]
  .split(' ').map((w) => Buffer.from(w.slice(10, -2), 'base64').toString('utf8')).join('');
const msg = (headers, body = 'Hello\r\n') => Buffer.from(`${headers.join('\r\n')}\r\n\r\n${body}`, 'utf8');

test('From becomes ours, the sender moves to Reply-To, the body is untouched', () => {
  const body = 'Line one\r\n\r\nLine two with ₹ and ಕನ್ನಡ\r\n';
  const out = rewrite(msg(['From: "A Person" <person@example.org>', 'To: contact@jaagodesh.org', 'Subject: Ward 12', 'Return-Path: <x@example.org>', 'Sender: s@example.org', 'DKIM-Signature: v=1; a=rsa-sha256;', '\tb=abc'], body), FROM);
  const text = out.toString('latin1');
  assert.equal(decodeFrom(out), 'person@example.org via jaagodesh.org');
  assert.match(text, /^Reply-To: "A Person" <person@example\.org>\r$/m);
  assert.match(text, /^To: contact@jaagodesh\.org\r$/m);
  assert.match(text, /^Subject: Ward 12\r$/m);
  assert.doesNotMatch(text, /^(Return-Path|Sender|DKIM-Signature):/im);
  assert.doesNotMatch(text, /b=abc/);
  assert.equal(text.match(/^From:/gm).length, 1);
  assert.ok(out.subarray(out.indexOf('\r\n\r\n') + 4).equals(Buffer.from(body, 'utf8')));
});

test('an existing Reply-To is kept, and folded headers stay whole', () => {
  const out = rewrite(msg(['From: Person', ' <person@example.org>', 'Reply-To: other@example.org', 'Subject: a', ' folded subject']), FROM).toString('latin1');
  assert.equal(out.match(/^Reply-To:/gm).length, 1);
  assert.match(out, /^Reply-To: other@example\.org\r$/m);
  assert.match(out, /^Subject: a\r\n folded subject\r$/m);
});

test('a bare address, plain LF line endings and no From all work', () => {
  const lf = rewrite(Buffer.from('From: person@example.org\nSubject: x\n\nbody\n'), FROM);
  assert.equal(decodeFrom(lf), 'person@example.org via jaagodesh.org');
  assert.match(lf.toString(), /^Reply-To: person@example\.org\n/m);
  assert.ok(lf.toString().endsWith('\n\nbody\n'));
  const none = rewrite(msg(['Subject: x']), FROM);
  assert.equal(decodeFrom(none), 'Unknown sender via jaagodesh.org');
  assert.doesNotMatch(none.toString(), /Reply-To/);
});

test('a hostile From cannot add headers or break the encoded name', () => {
  const out = rewrite(msg(['From: "x\r\nBcc: evil@example.org" <=?UTF-8?B?ZXZpbA==?=@example.org>']), FROM).toString('latin1');
  assert.doesNotMatch(out, /^Bcc:/im);
  const from = out.match(/^From: .*$/m)[0];
  assert.ok(from.split(' ').slice(1, -1).every((w) => /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/.test(w) && w.length <= 75), from);
});

test('long and non-Latin sender addresses are split into valid encoded words', () => {
  const out = rewrite(msg([`From: <${'ಕ'.repeat(40)}@example.org>`]), FROM).toString('latin1');
  const words = out.match(/^From: (.*) </m)[1].split(' ');
  assert.ok(words.length > 1 && words.every((w) => w.length <= 75));
});

test('virus and DMARC reject verdicts are dropped; others are forwarded', () => {
  assert.equal(dropReason({ virusVerdict: { status: 'FAIL' } }), 'virus');
  assert.equal(dropReason({ dmarcVerdict: { status: 'FAIL' }, dmarcPolicy: 'REJECT' }), 'dmarc-reject');
  assert.equal(dropReason({ dmarcVerdict: { status: 'FAIL' }, dmarcPolicy: 'quarantine' }), null);
  assert.equal(dropReason({ spamVerdict: { status: 'FAIL' }, virusVerdict: { status: 'PASS' } }), null);
});

const event = (receipt = {}, id = ID) => ({ Records: [{ ses: { mail: { messageId: id, timestamp: '2026-12-26T10:00:00Z' }, receipt } }] });
const harness = (raw, sendImpl = async () => {}) => {
  const sent = [], logs = [];
  const handler = makeHandler({ fromAddress: FROM, getMessage: async () => raw, send: async (m) => { sent.push(m); return sendImpl(m, sent.length); }, log: (o) => logs.push(o) });
  return { handler, sent, logs };
};

test('a normal message is forwarded once and the log holds no address or content', async () => {
  const h = harness(msg(['From: person@example.org', 'Subject: Secret'], 'private text'));
  await h.handler(event());
  assert.equal(h.sent.length, 1);
  assert.deepEqual(h.logs, [{ id: ID, outcome: 'forwarded', bytes: h.logs[0].bytes }]);
  assert.doesNotMatch(JSON.stringify(h.logs), /@|Secret|private/);
});

test('a virus is never fetched or sent', async () => {
  let fetched = false;
  const handler = makeHandler({ fromAddress: FROM, getMessage: async () => { fetched = true; }, send: async () => assert.fail('sent'), log: () => {} });
  await handler(event({ virusVerdict: { status: 'FAIL' } }));
  assert.equal(fetched, false);
});

test('too large to forward: a short notice goes instead, naming only the ID and size', async () => {
  const big = Buffer.alloc(MAX_BYTES + 1, 'a');
  const h = harness(big);
  await h.handler(event());
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].toString(), new RegExp(`too large to forward[\\s\\S]*${ID}`));
  assert.equal(h.logs[0].outcome, 'notice-sent');
});

test('SES refusing the forward also sends the notice', async () => {
  const h = harness(msg(['From: person@example.org']), async (_m, n) => { if (n === 1) throw Object.assign(new Error('x'), { name: 'MessageRejected' }); });
  await h.handler(event());
  assert.equal(h.sent.length, 2);
  assert.equal(h.logs[0].outcome, 'notice-sent');
});

test('other failures are retried by Lambda and never leak the error text', async () => {
  const h = harness(msg(['From: person@example.org']), async () => { throw Object.assign(new Error('Email address is not verified: me@example.com'), { name: 'AccessDeniedException' }); });
  await assert.rejects(h.handler(event()), (e) => e.message === 'forwarding failed: AccessDeniedException');
  assert.doesNotMatch(JSON.stringify(h.logs), /@/);
});

test('a malformed message ID is skipped before any S3 read', async () => {
  const h = harness(Buffer.from(''));
  await h.handler(event({}, '../other/key'));
  assert.equal(h.sent.length, 0);
  assert.deepEqual(h.logs, [{ outcome: 'skipped', reason: 'no valid message id' }]);
});
