// Forwards mail that SES stored in S3. No AWS SDK imports here, so the tests run without it;
// index.mjs supplies the AWS calls.
//
// Never log message contents, subjects or addresses: they can hold personal data. Logs carry
// only the SES message ID, sizes and the outcome.

// SES accepts at most 40 MB per message. Leave room for the headers this adds.
export const MAX_BYTES = 39 * 1024 * 1024;

// Bcc never belongs in received mail; the rest would make SES refuse the message or fail checks.
const DROPPED_HEADERS = new Set(['from', 'bcc', 'return-path', 'sender', 'dkim-signature']);

// Why a message must not be forwarded, or null. Uses only what SES puts in the event.
// Bounces and other feedback come from an empty sender or from amazonses.com (SES uses
// regional subdomains of it). Forwarding
// them could bounce again and loop.
export function dropReason(mail = {}, receipt = {}) {
  const source = String(mail.source ?? '').trim().toLowerCase();
  const domain = source.includes('@') ? source.slice(source.lastIndexOf('@') + 1).replace(/>$/, '') : '';
  if (source === '' || source === '<>' || domain === 'amazonses.com' || domain.endsWith('.amazonses.com')) return 'feedback';
  if (receipt.virusVerdict?.status !== 'PASS') return 'virus';
  if (receipt.spamVerdict?.status === 'FAIL') return 'spam';
  if (receipt.dmarcVerdict?.status === 'FAIL' && String(receipt.dmarcPolicy).toLowerCase() === 'reject') return 'dmarc-reject';
  return null;
}

// The sender's domain did not vouch for this message: DMARC failed, or neither SPF nor DKIM passed.
export const unverified = (receipt = {}) =>
  receipt.dmarcVerdict?.status === 'FAIL' || (receipt.spfVerdict?.status !== 'PASS' && receipt.dkimVerdict?.status !== 'PASS');

const UNVERIFIED = 'Unverified: ';

// Splits the header block into fields, each with its folded continuation lines.
function headerFields(text) {
  const fields = [];
  for (const line of text.split(/(?<=\n)/)) {
    if (/^[ \t]/.test(line) && fields.length) fields[fields.length - 1].text += line;
    else fields.push({ name: line.slice(0, Math.max(0, line.indexOf(':'))).trim().toLowerCase(), text: line });
  }
  return fields;
}

const fieldValue = (field) => field.text.slice(field.text.indexOf(':') + 1).replace(/\r?\n[ \t]+/g, ' ').trim();

// RFC 2047 encoded words of at most 45 bytes each, split between characters.
function encodedWords(s) {
  const words = [];
  let chunk = '';
  for (const ch of s) {
    if (Buffer.byteLength(chunk + ch) > 45) { words.push(chunk); chunk = ''; }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w).toString('base64')}?=`).join(' ');
}

// Returns the message to send: From is our address (so DMARC passes), the original sender
// moves to Reply-To unless there already is one, and headers that would break sending go.
// With unverified set, "Unverified: " starts the sender label and the Subject.
export function rewrite(raw, fromAddress, { unverified: warn = false } = {}) {
  const crlf = raw.indexOf('\r\n\r\n'), lf = raw.indexOf('\n\n');
  const end = crlf !== -1 && (lf === -1 || crlf < lf) ? crlf + 2 : lf !== -1 ? lf + 1 : raw.length;
  // latin1 keeps every byte as it was, including UTF-8 in headers.
  const fields = headerFields(raw.subarray(0, end).toString('latin1'));
  const eol = fields.some((f) => f.text.endsWith('\r\n')) ? '\r\n' : '\n';
  const from = fields.find((f) => f.name === 'from');
  const hasReplyTo = fields.some((f) => f.name === 'reply-to');

  const sender = from ? /<([^<>\s]+@[^<>\s]+)>/.exec(fieldValue(from))?.[1] ?? /[^\s<>",;]+@[^\s<>",;]+/.exec(fieldValue(from))?.[0] : null;
  const label = (warn ? UNVERIFIED : '') + `${sender ? Buffer.from(sender, 'latin1').toString('utf8') : 'Unknown sender'}`.slice(0, 64) + ' via jaagodesh.org';

  const kept = fields.filter((f) => f.name && !DROPPED_HEADERS.has(f.name)).map((f) => {
    const text = f.text.endsWith('\n') ? f.text : f.text + eol;
    return warn && f.name === 'subject' ? text.replace(/^([^:]*:)[ \t]*/, `$1 ${UNVERIFIED}`) : text;
  });
  const added = [`From: ${encodedWords(label)} <${fromAddress}>${eol}`];
  if (warn && !fields.some((f) => f.name === 'subject')) added.push(`Subject: ${UNVERIFIED.trim()}${eol}`);
  if (from && !hasReplyTo) added.push(`Reply-To:${from.text.slice(from.text.indexOf(':') + 1).replace(/\r?\n?$/, '')}${eol}`);

  return Buffer.concat([Buffer.from(added.join('') + kept.join(''), 'latin1'), raw.subarray(end)]);
}

// A short note sent instead of a message that is too large to forward.
export function tooLargeNotice({ id, bytes, receivedAt, fromAddress }) {
  const mb = (bytes / 1024 / 1024).toFixed(1);
  return Buffer.from([
    `From: Jaagodesh mail forwarder <${fromAddress}>`,
    `To: <${fromAddress}>`,
    'Subject: A message was too large to forward',
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    '',
    `A message to ${fromAddress} (${mb} MB, received ${receivedAt}) was too large to forward.`,
    `It is kept for 30 days under the message ID ${id}.`,
    'docs/DEPLOY.md, "Turn on email", explains how to download it.',
    '',
  ].join('\r\n'));
}

const SES_ID = /^[A-Za-z0-9]{10,128}$/;

// deps: getMessage(id) -> Buffer, send(Buffer), log(object).
export function makeHandler({ getMessage, send, fromAddress, log = (o) => console.log(JSON.stringify(o)) }) {
  return async (event) => {
    for (const record of event?.Records ?? []) {
      const { mail = {}, receipt = {} } = record.ses ?? {};
      const id = String(mail.messageId ?? '');
      if (!SES_ID.test(id)) { log({ outcome: 'skipped', reason: 'no valid message id' }); continue; }
      const reason = dropReason(mail, receipt);
      if (reason) { log({ id, outcome: 'dropped', reason }); continue; }

      try {
        const raw = await getMessage(id);
        const message = raw.length <= MAX_BYTES ? rewrite(raw, fromAddress, { unverified: unverified(receipt) }) : null;
        if (message && message.length <= MAX_BYTES) {
          try {
            await send(message);
            log({ id, outcome: 'forwarded', bytes: raw.length });
            continue;
          } catch (e) {
            if (e?.name !== 'MessageRejected') throw e;
          }
        }
        await send(tooLargeNotice({ id, bytes: raw.length, receivedAt: mail.timestamp ?? 'unknown', fromAddress }));
        log({ id, outcome: 'notice-sent', bytes: raw.length });
      } catch (e) {
        // AWS error messages can quote addresses, so only the error's name leaves this function.
        log({ id, outcome: 'failed', error: e?.name ?? 'Error' });
        throw new Error(`forwarding failed: ${e?.name ?? 'Error'}`);
      }
    }
  };
}
