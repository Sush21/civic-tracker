// Run: node --test infra/feedback-api/test/feedback.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MAX_BODY_BYTES, RATE_LIMIT, RETENTION_SECONDS, dayKey, limitSubject, makeHandler, notification, originSecretMatches, parseForm, parseOrigins, rateKey, viewerIp,
} from '../feedback.mjs';

const SECRET = 'o'.repeat(40);
const SALT = 's'.repeat(40);
const IP = '203.0.113.7';
const NOW = Date.UTC(2026, 11, 30, 10, 0, 0);
const EMAIL = 'visitor@example.org';
// The default of allowed_origins in infra/terraform/60-feedback/variables.tf.
const ORIGINS = ['https://jaagodesh.org', 'https://www.jaagodesh.org'];
// Test values for the two daily limits (the real ones are 60-feedback variables).
const NOTIFY_DAILY = 3;
const DAILY = 6;
const MESSAGE = 'Ward 104 road total looks wrong ಕನ್ನಡ';

const form = (over = {}) => new URLSearchParams({ page: '/bengaluru/ward/104/', kind: 'error', message: MESSAGE, email: EMAIL, lang: 'kn', website: '', ...over }).toString();
const event = ({ body = form(), headers = {}, method = 'POST', base64 = false } = {}) => ({
  headers: {
    'x-origin-verify': SECRET,
    origin: 'https://jaagodesh.org',
    'content-type': 'application/x-www-form-urlencoded',
    accept: 'application/json',
    'cloudfront-viewer-address': `${IP}:51234`,
    ...headers,
  },
  body: base64 ? Buffer.from(body).toString('base64') : body,
  isBase64Encoded: base64,
  requestContext: { http: { method, sourceIp: '130.176.1.1' } },
});

const harness = (over = {}) => {
  const counts = new Map(), stored = [], sent = [], logs = [];
  const handler = makeHandler({
    allowedOrigins: ORIGINS,
    notifyDailyLimit: NOTIFY_DAILY,
    dailyLimit: DAILY,
    getSecrets: async () => ({ salt: SALT, originSecret: SECRET }),
    countVisit: async (key) => { counts.set(key, (counts.get(key) ?? 0) + 1); return counts.get(key); },
    store: async (item) => { stored.push(item); },
    notify: async (m) => { sent.push(m); },
    now: () => NOW,
    newId: () => 'id-1',
    log: (o) => logs.push(o),
    ...over,
  });
  return { handler, counts, stored, sent, logs };
};
const json = (res) => JSON.parse(res.body);

test('a valid submission is stored once, notified once, and answered with ok', async () => {
  const h = harness();
  const res = await h.handler(event());
  assert.equal(res.statusCode, 200);
  assert.deepEqual(json(res), { ok: true });
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.deepEqual(h.stored, [{
    id: 'id-1', receivedAt: '2026-12-30T10:00:00.000Z', page: '/bengaluru/ward/104/', kind: 'error',
    message: MESSAGE, email: EMAIL, lang: 'kn', status: 'new', expiresAt: NOW / 1000 + RETENTION_SECONDS,
  }]);
  assert.equal(h.sent.length, 1);
  assert.deepEqual(h.sent[0].replyTo, [EMAIL]);
  assert.match(h.sent[0].text, /Ward 104 road total looks wrong/);
});

test('without Accept: application/json the replies are 303 redirects to the static pages', async () => {
  const ok = await harness().handler(event({ headers: { accept: 'text/html,*/*' } }));
  assert.equal(ok.statusCode, 303);
  assert.equal(ok.headers.location, '/feedback/thanks/');
  const bad = await harness().handler(event({ headers: { accept: 'text/html' }, body: form({ kind: 'rant' }) }));
  assert.equal(bad.statusCode, 303);
  assert.equal(bad.headers.location, '/feedback/error/');
});

test('base64 bodies from API Gateway are decoded', async () => {
  const h = harness();
  assert.equal((await h.handler(event({ base64: true }))).statusCode, 200);
  assert.equal(h.stored[0].message, MESSAGE);
});

test('the email is optional; without it nothing is stored for it and there is no Reply-To', async () => {
  const h = harness();
  await h.handler(event({ body: form({ email: '' }) }));
  assert.equal('email' in h.stored[0], false);
  assert.deepEqual(h.sent[0].replyTo, []);
  assert.match(h.sent[0].text, /Reply-To: none given/);
});

test('each field is validated, with a code per field', () => {
  const cases = [
    [{ page: '' }, 'page'], [{ page: 'bengaluru/' }, 'page'], [{ page: '//evil.example/' }, 'page'],
    [{ page: 'https://evil.example/' }, 'page'], [{ page: '/a?b=c' }, 'page'], [{ page: '/a#x' }, 'page'],
    [{ page: '/' + 'a'.repeat(300) }, 'page'], [{ page: '/a b' }, 'page'],
    [{ kind: '' }, 'kind'], [{ kind: 'Error' }, 'kind'], [{ kind: 'spam' }, 'kind'],
    [{ lang: '' }, 'lang'], [{ lang: 'fr' }, 'lang'], [{ lang: 'EN' }, 'lang'],
    [{ message: '' }, 'message'], [{ message: '   \n ' }, 'message'], [{ message: 'x'.repeat(2001) }, 'message'],
    [{ message: 'bell\u0007' }, 'message'], [{ message: 'nul\u0000' }, 'message'],
    [{ email: 'not-an-email' }, 'email'], [{ email: 'a@b.org, c@d.org' }, 'email'], [{ email: 'a@b.org\r\nBcc: c@d.org' }, 'email'],
    [{ email: 'a@b.org\nx' }, 'email'], [{ email: 'Name <a@b.org>' }, 'email'], [{ email: '"a b"@b.org' }, 'email'],
    [{ email: 'a@b' }, 'email'], [{ email: `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.org` }, 'email'],
  ];
  for (const [over, code] of cases) assert.deepEqual(parseForm(Buffer.from(form(over))), { error: code }, JSON.stringify(over));
});

test('limits are inclusive: 300-character page, 2,000-character message (code points), 254-character email', () => {
  const page = '/' + 'a'.repeat(299);
  const message = 'x'.repeat(2000);
  const email = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(60)}.${'d'.repeat(60)}.org`;
  assert.equal(email.length, 254);
  const out = parseForm(Buffer.from(form({ page, message, email })));
  assert.ok(out.fields && out.fields.page === page && out.fields.email === email && [...out.fields.message].length === 2000, JSON.stringify(out.error));
});

test('the 24 KB cap fits 2,000 Kannada characters (18,000 encoded bytes) plus the other fields', () => {
  const message = 'ಕ'.repeat(2000);
  const body = form({ message, email: `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(60)}.${'d'.repeat(60)}.org`, page: '/' + 'a'.repeat(299) });
  assert.ok(Buffer.byteLength(body) > 18000 && Buffer.byteLength(body) <= MAX_BODY_BYTES);
  assert.equal([...parseForm(Buffer.from(body)).fields.message].length, 2000);
  assert.deepEqual(parseForm(Buffer.from(form({ message: 'ಕ'.repeat(2001) }))), { error: 'message' });
});

test('C1 controls and bidi or zero-width characters are refused; ZWNJ and ZWJ, used in Kannada, are allowed', () => {
  for (const ch of ['\u0080', '\u0085', '\u009F', '\u200B', '\u200E', '\u200F', '\u202A', '\u202B', '\u202C', '\u202D', '\u202E', '\u2066', '\u2067', '\u2068', '\u2069']) {
    assert.deepEqual(parseForm(Buffer.from(form({ message: `total ${ch}is fine` }))), { error: 'message' }, ch.codePointAt(0).toString(16));
  }
  for (const ch of ['\u200C', '\u200D', '\u00A0', '\u00E9']) assert.ok(parseForm(Buffer.from(form({ message: `ಕ್${ch}ಷ` }))).fields, ch.codePointAt(0).toString(16));
});

test('messages keep their line breaks, normalised to \\n, and are trimmed', () => {
  const out = parseForm(Buffer.from(form({ message: '  line one\r\nline two\rthree\t ' })));
  assert.equal(out.fields.message, 'line one\nline two\nthree');
});

test('a repeated field is refused rather than guessed', () => {
  assert.deepEqual(parseForm(Buffer.from(form() + '&kind=other')), { error: 'duplicate-field' });
});

test('bodies over 24 KB are refused before parsing', async () => {
  const body = form({ message: 'x' }) + '&pad=' + 'p'.repeat(MAX_BODY_BYTES);
  assert.equal(MAX_BODY_BYTES, 24 * 1024);
  const h = harness();
  const res = await h.handler(event({ body }));
  assert.equal(res.statusCode, 400);
  assert.deepEqual(json(res), { ok: false, error: 'too-large' });
  assert.equal(h.stored.length, 0);
});

test('the spam trap answers as if accepted and stores, counts and sends nothing', async () => {
  for (const accept of ['application/json', 'text/html']) {
    const h = harness();
    const res = await h.handler(event({ headers: { accept }, body: form({ website: 'http://spam.example', kind: 'bogus' }) }));
    assert.equal(res.statusCode, accept === 'text/html' ? 303 : 200);
    if (accept === 'text/html') assert.equal(res.headers.location, '/feedback/thanks/');
    assert.equal(h.stored.length + h.sent.length + h.counts.size, 0);
    assert.deepEqual(h.logs, [{ outcome: 'trap' }]);
  }
});

test('the Origin header must be exactly one of the allowed origins (apex and www)', async () => {
  for (const origin of ORIGINS) assert.equal((await harness().handler(event({ headers: { origin } }))).statusCode, 200, origin);
  for (const origin of [undefined, '', 'null', 'https://evil.example', 'http://jaagodesh.org', 'http://www.jaagodesh.org', 'https://jaagodesh.org/',
    'https://jaagodesh.org.evil.example', 'https://evil.jaagodesh.org', 'https://jaagodesh.org, https://evil.example', 'HTTPS://JAAGODESH.ORG']) {
    const h = harness();
    const res = await h.handler(event({ headers: { origin } }));
    assert.equal(res.statusCode, 400, String(origin));
    assert.deepEqual(json(res), { ok: false, error: 'origin' });
    assert.equal(h.stored.length, 0);
  }
});

test('the allowed origins come from one configured list', async () => {
  assert.deepEqual(parseOrigins(' https://a.example , https://b.example,'), ['https://a.example', 'https://b.example']);
  assert.deepEqual(parseOrigins(''), []);
  assert.deepEqual(parseOrigins(undefined), []);
  const unset = harness({ allowedOrigins: parseOrigins(undefined) });
  assert.deepEqual(json(await unset.handler(event())), { ok: false, error: 'origin' }, 'no setting refuses every Origin');
  const only = harness({ allowedOrigins: ['https://www.jaagodesh.org'] });
  assert.equal((await only.handler(event({ headers: { origin: 'https://jaagodesh.org' } }))).statusCode, 400);
  assert.equal((await only.handler(event({ headers: { origin: 'https://www.jaagodesh.org' } }))).statusCode, 200);
});

test('only form-urlencoded bodies are accepted', async () => {
  for (const type of [undefined, 'application/json', 'text/plain', 'multipart/form-data; boundary=x', 'application/x-www-form-urlencodedx']) {
    const res = await harness().handler(event({ headers: { 'content-type': type } }));
    assert.deepEqual(json(res), { ok: false, error: 'content-type' }, String(type));
  }
  assert.equal((await harness().handler(event({ headers: { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' } }))).statusCode, 200);
});

test('requests without CloudFront\'s secret header are refused before anything else', async () => {
  for (const value of [undefined, '', 'wrong', SECRET + 'x']) {
    const h = harness();
    const res = await h.handler(event({ headers: { 'x-origin-verify': value } }));
    assert.equal(res.statusCode, 403);
    assert.equal(h.stored.length + h.counts.size, 0);
  }
  assert.equal(originSecretMatches(SECRET, 'short'), false, 'a short configured secret fails closed');
  assert.equal(originSecretMatches(SECRET, undefined), false);
});

test('only POST is handled', async () => {
  const res = await harness().handler(event({ method: 'GET' }));
  assert.equal(res.statusCode, 405);
});

test('the sixth submission in 10 minutes from one visitor gets 429; another visitor is unaffected', async () => {
  const h = harness();
  for (let i = 0; i < RATE_LIMIT; i++) assert.equal((await h.handler(event())).statusCode, 200);
  const sixth = await h.handler(event());
  assert.equal(sixth.statusCode, 429);
  assert.deepEqual(json(sixth), { ok: false, error: 'rate-limited' });
  assert.equal(h.stored.length, RATE_LIMIT);
  assert.equal((await h.handler(event({ headers: { 'cloudfront-viewer-address': '198.51.100.1:443' } }))).statusCode, 200);
  const html = await h.handler(event({ headers: { accept: 'text/html' } }));
  assert.equal(html.headers.location, '/feedback/error/');
});

test('the rate key is a salted hash per 10-minute window and never contains the IP', () => {
  const a = rateKey(IP, SALT, NOW);
  assert.doesNotMatch(a.key, /203|113/);
  assert.match(a.key, /^[0-9a-f]{64}#\d+$/);
  assert.notEqual(rateKey(IP, 'other-salt', NOW).key, a.key);
  assert.equal(rateKey(IP, SALT, NOW + 599_000).key, a.key);
  assert.notEqual(rateKey(IP, SALT, NOW + 600_000).key, a.key);
  assert.ok(a.expiresAt > NOW / 1000 + 600 && a.expiresAt <= NOW / 1000 + 1200);
});

test('the visitor IP comes from CloudFront-Viewer-Address, IPv4 or IPv6, else the direct peer', () => {
  assert.deepEqual(viewerIp({ headers: { 'cloudfront-viewer-address': '203.0.113.7:443' } }), { ip: '203.0.113.7', fromViewer: true });
  assert.deepEqual(viewerIp({ headers: { 'cloudfront-viewer-address': '2001:db8::1:51234' } }), { ip: '2001:db8::1', fromViewer: true });
  assert.deepEqual(viewerIp({ headers: {}, requestContext: { http: { sourceIp: '130.176.1.1' } } }), { ip: '130.176.1.1', fromViewer: false });
});

test('IPv6 counts by /64, with "::" expanded first; IPv4 is unchanged', () => {
  assert.equal(rateKey('2001:db8:1:2::1', SALT, NOW).key, rateKey('2001:db8:1:2:ffff::9', SALT, NOW).key);
  assert.equal(rateKey('2001:db8:1:2::1', SALT, NOW).key, rateKey('2001:0DB8:0001:0002:0:0:0:1', SALT, NOW).key);
  assert.notEqual(rateKey('2001:db8:1:2::1', SALT, NOW).key, rateKey('2001:db8:1:3::1', SALT, NOW).key);
  assert.equal(limitSubject('2001:db8:1:2::1'), '2001:db8:1:2::/64');
  assert.equal(limitSubject('2001:db8::'), '2001:db8:0:0::/64');
  assert.equal(limitSubject('::1'), '0:0:0:0::/64');
  assert.equal(limitSubject('::ffff:203.0.113.7'), '203.0.113.7', 'IPv4-mapped counts as the IPv4 address');
  assert.equal(limitSubject('203.0.113.7'), '203.0.113.7');
  assert.notEqual(rateKey('203.0.113.7', SALT, NOW).key, rateKey('203.0.113.8', SALT, NOW).key);
  assert.equal(limitSubject('not:an::ip::'), 'not:an::ip::', 'unparseable values are hashed as given');
});

test('a missing CloudFront-Viewer-Address after the secret matched is logged, and the request still works', async () => {
  const h = harness();
  const res = await h.handler(event({ headers: { 'cloudfront-viewer-address': undefined } }));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(h.logs[0], { outcome: 'warning', reason: 'no-viewer-address' });
});

test('daily limits: above notifyDailyLimit one pause notice, then no emails; above dailyLimit 429 before storing', async () => {
  const h = harness();
  const results = [];
  for (let i = 0; i < DAILY + 2; i++) {
    // A new visitor each time, so only the daily limits apply.
    const res = await h.handler(event({ headers: { 'cloudfront-viewer-address': `198.51.100.${i}:443` } }));
    results.push(res.statusCode);
  }
  assert.deepEqual(results, [200, 200, 200, 200, 200, 200, 429, 429]);
  assert.equal(h.stored.length, DAILY);
  assert.equal(h.sent.length, NOTIFY_DAILY + 1);
  assert.equal(h.sent.slice(0, NOTIFY_DAILY).every((m) => m.subject.startsWith('Jaagodesh feedback: error')), true);
  assert.equal(h.sent[NOTIFY_DAILY].subject, 'Jaagodesh feedback: notifications paused for today');
  assert.doesNotMatch(h.sent[NOTIFY_DAILY].text, /Ward|@/);
  assert.deepEqual(h.sent[NOTIFY_DAILY].replyTo, []);
  assert.deepEqual(h.logs.map((l) => l.notice ?? l.reason ?? l.outcome), ['stored', 'stored', 'stored', 'pause-sent', 'paused', 'paused', 'capped', 'capped']);
});

test('the daily counter is one key per UTC day, kept a day past its end', () => {
  const d = dayKey(Date.UTC(2026, 11, 30, 23, 59, 59));
  assert.equal(d.key, 'global#2026-12-30');
  assert.equal(d.expiresAt, Date.UTC(2027, 0, 1) / 1000);
  assert.equal(dayKey(Date.UTC(2026, 11, 31, 0, 0, 0)).key, 'global#2026-12-31');
});

test('the daily limits are required positive integers', () => {
  for (const bad of [undefined, NaN, 0, -1, 2.5]) {
    assert.throws(() => makeHandler({ notifyDailyLimit: bad, dailyLimit: 10 }), /notifyDailyLimit/);
    assert.throws(() => makeHandler({ notifyDailyLimit: 10, dailyLimit: bad }), /dailyLimit/);
  }
});

test('logs never hold the message, email, page, IP or its hash', async () => {
  const h = harness();
  for (let i = 0; i <= RATE_LIMIT; i++) await h.handler(event());
  await h.handler(event({ body: form({ email: 'bad email@example.org' }) }));
  const text = JSON.stringify(h.logs);
  const hash = rateKey(IP, SALT, NOW).key.split('#')[0];
  for (const secret of [MESSAGE, 'Ward', EMAIL, '@', '/bengaluru', IP, hash, SALT, SECRET]) assert.ok(!text.includes(secret), secret);
  assert.deepEqual(h.logs[0], { outcome: 'stored', id: 'id-1', kind: 'error', lang: 'kn', notified: true });
  assert.deepEqual(h.logs.at(-2), { outcome: 'limited', kind: 'error', lang: 'kn' });
  assert.deepEqual(h.logs.at(-1), { outcome: 'rejected', reason: 'email' });
});

test('a failed notification still counts as received; only the error name is logged', async () => {
  const h = harness({ notify: async () => { throw Object.assign(new Error(`not verified: ${EMAIL}`), { name: 'MessageRejected' }); } });
  const res = await h.handler(event());
  assert.equal(res.statusCode, 200);
  assert.equal(h.stored.length, 1);
  assert.deepEqual(h.logs, [{ outcome: 'stored', id: 'id-1', kind: 'error', lang: 'kn', notified: false, error: 'MessageRejected' }]);
});

test('storage or secret failures answer 500 "server" and send nothing', async () => {
  const fail = async () => { throw Object.assign(new Error(`boom ${EMAIL}`), { name: 'ProvisionedThroughputExceededException' }); };
  for (const over of [{ store: fail }, { countVisit: fail }, { getSecrets: fail }]) {
    const h = harness(over);
    const res = await h.handler(event());
    assert.equal(res.statusCode, 500);
    assert.deepEqual(json(res), { ok: false, error: 'server' });
    assert.equal(h.sent.length, 0);
    assert.doesNotMatch(JSON.stringify(h.logs), /@/);
  }
  const html = await harness({ store: fail }).handler(event({ headers: { accept: 'text/html' } }));
  assert.equal(html.headers.location, '/feedback/error/');
});

test('the notification carries the submission in the body and the email only as Reply-To', () => {
  const n = notification({ id: 'id-1', receivedAt: 'T', page: '/redwood-city/', kind: 'question', lang: 'es', message: 'Hola\nSubject: x', email: EMAIL, status: 'new' });
  assert.equal(n.subject, 'Jaagodesh feedback: question (es)');
  assert.ok(!n.subject.includes('Hola') && !n.text.includes(EMAIL));
  assert.match(n.text, /Page: https:\/\/jaagodesh\.org\/redwood-city\//);
  assert.deepEqual(n.replyTo, [EMAIL]);
});
