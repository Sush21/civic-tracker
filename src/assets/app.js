// Lookup (static index, no server) and the guess widget. Pages work without this file.
(() => {
  const body = document.body, input = document.getElementById('q'), out = document.getElementById('results');
  if (input && out) {
    let index = null;
    const load = () => index || (index = fetch(body.dataset.index).then((r) => r.json()));
    const norm = (s) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
    const run = async () => {
      const q = norm(input.value.trim());
      if (q.length < 2) { out.replaceChildren(); return; }
      const words = q.split(/\s+/);
      const hits = (await load()).filter((e) => { const h = norm(e.t + ' ' + (e.a || '')); return words.every((w) => h.includes(w)); }).slice(0, 8);
      out.replaceChildren(...(hits.length ? hits : [{ t: body.dataset.noresults }]).map((e) => {
        const li = document.createElement('li'), el = document.createElement(e.u ? 'a' : 'span');
        if (e.u) el.href = e.u; el.textContent = e.t; li.append(el);
        if (e.k) { const s = document.createElement('small'); s.textContent = e.k; li.append(s); }
        return li;
      }));
    };
    input.addEventListener('focus', load, { once: true });
    input.addEventListener('input', run);
    input.form.addEventListener('submit', (e) => { e.preventDefault(); const a = out.querySelector('a'); if (a) location.href = a.href; });
    const q = new URLSearchParams(location.search).get('q'); if (q) { input.value = q; run(); }
  }
  for (const g of document.querySelectorAll('.guess')) {
    const range = g.querySelector('input'), o = g.querySelector('output');
    range.addEventListener('input', () => (o.textContent = range.value));
    g.querySelector('button').addEventListener('click', () => (g.querySelector('.ans').hidden = false));
  }
})();
