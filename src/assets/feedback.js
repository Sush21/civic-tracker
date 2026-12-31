// Sends the feedback form with fetch and shows the result on the page. The form works without this file: the server
// then answers with a redirect to /feedback/thanks/ or /feedback/error/. Messages are set with textContent only.
(() => {
  const form = document.querySelector('form.fbform');
  if (!form || !window.fetch || !window.FormData || !window.URLSearchParams) return;
  const say = form.dataset, status = document.getElementById('fb-status'), button = form.querySelector('button[type="submit"]');
  // Where each error is shown. The field gets aria-invalid and its error text joins its description.
  const spots = {
    kind: { field: document.getElementById('fb-kinds'), err: document.getElementById('fb-kinds-err'), focus: () => form.querySelector('input[name="kind"]') },
    message: { field: document.getElementById('fb-msg'), err: document.getElementById('fb-msg-err') },
    email: { field: document.getElementById('fb-email'), err: document.getElementById('fb-email-err') },
  };
  // One message for each error code the server can send (infra/feedback-api/feedback.mjs).
  // The visitor cannot fix origin, content-type, duplicate-field, page, lang or method, so those say to try later.
  const codes = {
    kind: ['kind', 'errkind'], message: ['message', 'errmessage'], 'too-large': ['message', 'errtoolarge'], email: ['email', 'erremail'],
    'rate-limited': [null, 'errrate'], network: [null, 'errnetwork'],
    origin: [null, 'errserver'], 'content-type': [null, 'errserver'], 'duplicate-field': [null, 'errserver'], page: [null, 'errserver'],
    lang: [null, 'errserver'], method: [null, 'errserver'], server: [null, 'errserver'], forbidden: [null, 'errserver'],
  };
  const described = (el, id, on) => {
    const ids = (el.getAttribute('aria-describedby') || '').split(' ').filter((x) => x && x !== id);
    if (on) ids.push(id);
    if (ids.length) el.setAttribute('aria-describedby', ids.join(' ')); else el.removeAttribute('aria-describedby');
  };
  const clear = () => {
    for (const s of Object.values(spots)) {
      s.err.hidden = true; s.err.textContent = ''; described(s.field, s.err.id, false);
      if (s.field.tagName === 'FIELDSET') form.querySelectorAll('input[name="kind"]').forEach((r) => r.removeAttribute('aria-invalid'));
      else s.field.removeAttribute('aria-invalid');
    }
  };
  const fail = (code) => {
    const [where, key] = codes[code] || codes.server, text = say[key];
    status.textContent = text;
    const s = where && spots[where];
    if (!s) return;
    s.err.textContent = text; s.err.hidden = false; described(s.field, s.err.id, true);
    if (s.field.tagName === 'FIELDSET') form.querySelectorAll('input[name="kind"]').forEach((r) => r.setAttribute('aria-invalid', 'true'));
    else s.field.setAttribute('aria-invalid', 'true');
    (s.focus ? s.focus() : s.field).focus();
  };
  let busy = false;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    // aria-disabled, not disabled: a disabled button loses focus, which would drop to the page (WCAG 2.2 SC 2.4.3).
    busy = true; button.setAttribute('aria-disabled', 'true'); clear(); status.textContent = say.sending;
    let code = 'network';
    try {
      const r = await fetch(form.getAttribute('action'), { method: 'POST', headers: { Accept: 'application/json' }, body: new URLSearchParams(new FormData(form)), credentials: 'same-origin' });
      const reply = await r.json().catch(() => ({}));
      if (r.ok && reply.ok) { form.reset(); status.textContent = say.sent; return; }
      code = typeof reply.error === 'string' ? reply.error : r.status === 429 ? 'rate-limited' : 'server';
    } catch { code = 'network'; } finally { busy = false; button.removeAttribute('aria-disabled'); }
    if (code) fail(code);
  });
})();
