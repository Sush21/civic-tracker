// Visitor feedback API: POST /api/feedback (contract: docs/plans/feedback-round-1.md).
// No AWS SDK imports here, so the tests run without it; index.mjs supplies the AWS calls.
//
// Never log the message, the email address, the page, the IP address or its hash. Logs carry
// only the outcome, a reason code, the submission ID, and the kind and language.

import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

// 2,000 Kannada characters take 18,000 bytes once form-encoded (3 UTF-8 bytes, each as %XX).
export const MAX_BODY_BYTES = 24 * 1024;
export const MAX_PAGE = 300;
export const MAX_MESSAGE = 2000;
export const MAX_EMAIL = 254;
export const KINDS = new Set(['error', 'missing', 'question', 'use-place', 'other']);
export const LANGS = new Set(['en', 'kn', 'es']);
export const RATE_LIMIT = 5;
export const RATE_WINDOW_SECONDS = 600;
export const RETENTION_SECONDS = 730 * 24 * 60 * 60; // 2 years
export const ORIGIN_HEADER = 'x-origin-verify';
export const THANKS_PATH = '/feedback/thanks/';
export const ERROR_PATH = '/feedback/error/';
// The allowed origins are configured in one place: the allowed_origins variable in
// infra/terraform/60-feedback, passed in as ALLOWED_ORIGINS. There is no default here,
// so a missing setting refuses every Origin rather than guessing.
// "https://a, https://b" -> exact-match list.
export const parseOrigins = (value) => String(value ?? '').split(',').map((o) => o.trim()).filter(Boolean);

const FIELDS = ['page', 'kind', 'message', 'email', 'lang', 'website'];

// A site path: starts with one "/", no scheme, host, query or fragment.
const PAGE = /^\/(?!\/)[A-Za-z0-9\-._~%/]*$/;
// One plain address: no display name, comments, quotes, spaces, commas, CR or LF.
const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
// Refused in messages: C0 controls other than tab and newline, DEL, C1 controls, and the
// invisible characters that can hide or reorder text: zero-width space (U+200B), LRM and
// RLM (U+200E, U+200F), bidi embeddings and overrides (U+202A-U+202E) and bidi isolates
// (U+2066-U+2069). ZWNJ and ZWJ (U+200C, U+200D) are allowed: Kannada and other Indian
// scripts use them to choose how letters join, so refusing them would refuse real text.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069]/;

const header = (event, name) => {
  const value = event?.headers?.[name];
  return typeof value === 'string' ? value : '';
};

// The raw body as bytes. API Gateway may base64-encode it.
export function bodyBytes(event) {
  const body = typeof event?.body === 'string' ? event.body : '';
  return event?.isBase64Encoded ? Buffer.from(body, 'base64') : Buffer.from(body, 'utf8');
}

// Parses and validates the form. Returns { fields } or { error: '<code>' }, or { trap: true }
// when the spam-trap field is filled.
export function parseForm(bytes) {
  if (bytes.length > MAX_BODY_BYTES) return { error: 'too-large' };
  const params = new URLSearchParams(bytes.toString('utf8'));
  const raw = {};
  for (const name of FIELDS) {
    const all = params.getAll(name);
    if (all.length > 1) return { error: 'duplicate-field' };
    raw[name] = all[0] ?? '';
  }
  if (raw.website !== '') return { trap: true };

  const page = raw.page;
  if (page.length === 0 || page.length > MAX_PAGE || !PAGE.test(page)) return { error: 'page' };
  if (!KINDS.has(raw.kind)) return { error: 'kind' };
  if (!LANGS.has(raw.lang)) return { error: 'lang' };

  const message = raw.message.replace(/\r\n?/g, '\n').normalize('NFC').trim();
  const length = [...message].length;
  if (length < 1 || length > MAX_MESSAGE || CONTROL.test(message)) return { error: 'message' };

  const email = raw.email.trim();
  if (email !== '' && (email.length > MAX_EMAIL || !EMAIL.test(email))) return { error: 'email' };

  const fields = { page, kind: raw.kind, message, lang: raw.lang };
  if (email !== '') fields.email = email;
  return { fields };
}

// Constant-time comparison of the secret header CloudFront adds to every origin request.
export function originSecretMatches(given, expected) {
  if (typeof expected !== 'string' || expected.length < 32 || typeof given !== 'string') return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

// The visitor's IP. CloudFront sets CloudFront-Viewer-Address to "ip:port" (IPv6 is not
// bracketed), overwriting any value the visitor sends. Without it, the direct peer, and
// fromViewer is false so the caller can log that.
export function viewerIp(event) {
  const address = header(event, 'cloudfront-viewer-address');
  const colon = address.lastIndexOf(':');
  if (colon > 0) return { ip: address.slice(0, colon), fromViewer: true };
  return { ip: String(event?.requestContext?.http?.sourceIp ?? 'unknown'), fromViewer: false };
}

// Eight 16-bit groups of an IPv6 address, or null. Expands "::" and a dotted IPv4 tail.
function ipv6Groups(ip) {
  let text = ip.toLowerCase().split('%')[0];
  const dotted = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (dotted) {
    const b = dotted.slice(1).map(Number);
    if (b.some((n) => n > 255)) return null;
    text = text.slice(0, dotted.index) + `${((b[0] << 8) | b[1]).toString(16)}:${((b[2] << 8) | b[3]).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => parseInt(g, 16));
}

// What the per-visitor limit counts. One IPv6 subscriber usually gets a whole /64, and can
// pick any address in it, so IPv6 counts by /64. IPv4 (and IPv4-mapped IPv6) counts per address.
export function limitSubject(ip) {
  if (!ip.includes(':')) return ip;
  const g = ipv6Groups(ip);
  if (!g) return ip.toLowerCase();
  if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) return `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
  return `${g.slice(0, 4).map((n) => n.toString(16)).join(':')}::/64`;
}

// The rate-limit key: a salted hash of the IP (or its /64) and the current 10-minute window.
// The raw IP never leaves this function.
export function rateKey(ip, salt, nowMs) {
  const window = Math.floor(nowMs / 1000 / RATE_WINDOW_SECONDS);
  const hash = createHash('sha256').update(`${salt}\n${limitSubject(ip)}`).digest('hex');
  // Kept one window longer than needed; DynamoDB deletes expired items within a few days,
  // and the window in the key, not the TTL, decides the count.
  return { key: `${hash}#${window}`, expiresAt: (window + 2) * RATE_WINDOW_SECONDS };
}

// The counter for all visitors together, one per UTC day.
export function dayKey(nowMs) {
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const end = Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000) + 86400;
  return { key: `global#${day}`, expiresAt: end + 86400 };
}

export function buildItem(fields, nowMs, id = randomUUID()) {
  return {
    id,
    receivedAt: new Date(nowMs).toISOString(),
    ...fields,
    status: 'new',
    expiresAt: Math.floor(nowMs / 1000) + RETENTION_SECONDS,
  };
}

// The notification sent to the owner. Plain text through the SES simple-message API, so no
// visitor text ever becomes a header. The email address goes only into Reply-To.
export function notification(item) {
  return {
    subject: `Jaagodesh feedback: ${item.kind} (${item.lang})`,
    text: [
      `A visitor sent feedback through jaagodesh.org.`,
      '',
      `ID: ${item.id}`,
      `Received: ${item.receivedAt}`,
      `Page: https://jaagodesh.org${item.page}`,
      `Kind: ${item.kind}`,
      `Language: ${item.lang}`,
      `Reply-To: ${item.email ? 'the visitor (press Reply)' : 'none given'}`,
      '',
      '----- message -----',
      item.message,
      '-------------------',
      '',
      'Nothing from feedback is published automatically.',
      '',
    ].join('\n'),
    replyTo: item.email ? [item.email] : [],
  };
}

// Sent once a day, instead of the notification that passes the daily email limit.
export function pausedNotice({ notifyDailyLimit, dailyLimit, nowMs }) {
  return {
    subject: 'Jaagodesh feedback: notifications paused for today',
    text: [
      `More than ${notifyDailyLimit} feedback messages arrived today (UTC day ${new Date(nowMs).toISOString().slice(0, 10)}).`,
      `No more notification emails will be sent until 00:00 UTC. Messages are still saved, up to ${dailyLimit} a day;`,
      'after that the form answers "try again later".',
      '',
      'Read them in the DynamoDB table civic-tracker-feedback: docs/DEPLOY.md, "Turn on feedback", "Reading feedback".',
      'If this is a flood, see the alarms in the same section.',
      '',
    ].join('\n'),
    replyTo: [],
  };
}

const wantsJson = (event) => /application\/json/i.test(header(event, 'accept'));

function reply(event, status, error) {
  const ok = status === 200;
  if (wantsJson(event)) {
    return {
      statusCode: status,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      body: JSON.stringify(ok ? { ok: true } : { ok: false, error }),
    };
  }
  return {
    statusCode: 303,
    headers: { location: ok ? THANKS_PATH : ERROR_PATH, 'cache-control': 'no-store' },
    body: '',
  };
}

// deps:
//   getSecrets() -> { salt, originSecret }   (from SSM, cached by the caller)
//   countVisit(key, expiresAt) -> number      (atomic add of 1; returns the new count)
//   store(item)                               (fails if the ID exists)
//   notify({ subject, text, replyTo })
//   allowedOrigins (exact Origin values)
//   notifyDailyLimit: above this many a day, store but stop emailing (one notice is sent)
//   dailyLimit: above this many a day, answer 429 before storing
//   now() -> ms, newId() -> string, log(object)
// Both limits are required: they are set in one place, the 60-feedback variables.
export function makeHandler({
  getSecrets, countVisit, store, notify, notifyDailyLimit, dailyLimit,
  allowedOrigins = [],
  now = () => Date.now(),
  newId = () => randomUUID(),
  log = (o) => console.log(JSON.stringify(o)),
}) {
  const origins = new Set(allowedOrigins);
  for (const [name, value] of Object.entries({ notifyDailyLimit, dailyLimit })) {
    if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  }
  return async (event) => {
    let secrets;
    try {
      secrets = await getSecrets();
    } catch (e) {
      log({ outcome: 'failed', reason: 'secrets', error: e?.name ?? 'Error' });
      return reply(event, 500, 'server');
    }

    // Only CloudFront knows this header. Requests straight to the execute-api address stop here.
    if (!originSecretMatches(header(event, ORIGIN_HEADER), secrets?.originSecret)) {
      log({ outcome: 'forbidden', reason: 'origin-secret' });
      return { statusCode: 403, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, body: '{"ok":false,"error":"forbidden"}' };
    }
    if (event?.requestContext?.http?.method !== 'POST') {
      log({ outcome: 'rejected', reason: 'method' });
      return reply(event, 405, 'method');
    }
    if (!origins.has(header(event, 'origin'))) {
      log({ outcome: 'rejected', reason: 'origin' });
      return reply(event, 400, 'origin');
    }
    if (!/^application\/x-www-form-urlencoded\s*(;|$)/i.test(header(event, 'content-type'))) {
      log({ outcome: 'rejected', reason: 'content-type' });
      return reply(event, 400, 'content-type');
    }

    const parsed = parseForm(bodyBytes(event));
    if (parsed.trap) {
      // Looks accepted to the sender; nothing is counted, stored or sent.
      log({ outcome: 'trap' });
      return reply(event, 200);
    }
    if (parsed.error) {
      log({ outcome: 'rejected', reason: parsed.error });
      return reply(event, 400, parsed.error);
    }
    const { fields } = parsed;

    const nowMs = now();
    let item, today;
    try {
      const { ip, fromViewer } = viewerIp(event);
      // The secret matched, so this came through CloudFront, which should have set the header.
      if (!fromViewer) log({ outcome: 'warning', reason: 'no-viewer-address' });
      const visitor = rateKey(ip, secrets.salt, nowMs);
      if (await countVisit(visitor.key, visitor.expiresAt) > RATE_LIMIT) {
        log({ outcome: 'limited', kind: fields.kind, lang: fields.lang });
        return reply(event, 429, 'rate-limited');
      }
      // All visitors together. Atomic, so exactly one request sees notifyDailyLimit + 1.
      const day = dayKey(nowMs);
      today = await countVisit(day.key, day.expiresAt);
      if (today > dailyLimit) {
        log({ outcome: 'capped', kind: fields.kind, lang: fields.lang });
        return reply(event, 429, 'rate-limited');
      }
      item = buildItem(fields, nowMs, newId());
      await store(item);
    } catch (e) {
      // AWS error messages can quote request values, so only the error's name is logged.
      log({ outcome: 'failed', reason: 'storage', error: e?.name ?? 'Error' });
      return reply(event, 500, 'server');
    }

    const done = { outcome: 'stored', id: item.id, kind: item.kind, lang: item.lang };
    if (today > notifyDailyLimit + 1) {
      log({ ...done, notified: false, reason: 'paused' });
      return reply(event, 200);
    }
    const pausing = today === notifyDailyLimit + 1;
    try {
      await notify(pausing ? pausedNotice({ notifyDailyLimit, dailyLimit, nowMs }) : notification(item));
      log(pausing ? { ...done, notified: false, notice: 'pause-sent' } : { ...done, notified: true });
    } catch (e) {
      // The submission is saved; the owner can still read it in DynamoDB.
      log({ ...done, notified: false, ...(pausing && { notice: 'pause-failed' }), error: e?.name ?? 'Error' });
    }
    return reply(event, 200);
  };
}
