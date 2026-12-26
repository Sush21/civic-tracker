// Search over small static files: wards and kinds first, then contractor names, then works.
// Pages work without this file. Text is set with textContent only, so source text can never become markup.
(() => {
  const form = document.querySelector('form.lookup'), input = document.getElementById('q'), list = document.getElementById('results'), found = document.getElementById('found');
  if (!form || !input) return;
  const say = form.dataset, files = new Map(), MAX = 30;
  const get = (url) => {
    if (!files.has(url)) files.set(url, fetch(url).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).catch((e) => { files.delete(url); throw e; }));
    return files.get(url);
  };
  const norm = (s) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[\u0ce6-\u0cef]/g, (d) => d.charCodeAt(0) - 0xce6);   // Kannada digits too
  const listed = (s) => (s || '').split(',').filter(Boolean).map(norm);
  const wardWords = listed(say.wardwords), skip = [...wardWords, ...listed(say.numberwords)];
  // "ward-65" and "ward65" become two words. A work code such as 065-21-000012 does not start with a ward word, so it stays whole.
  const split = (w) => { const m = w.match(/^(\D+?)[-_:]*(\d{1,3})$/); return m && skip.includes(m[1]) ? [m[1], m[2]] : [w]; };
  const fill = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m);
  const plural = (s, n) => { const [a, b = a] = s.split('|'); return fill(n === 1 ? a : b, { n }); };
  const show = (text, rows = []) => {
    found.textContent = text;
    list.replaceChildren(...rows.map(([title, kind, path, lang]) => {
      const li = document.createElement('li'), a = document.createElement('a'), small = document.createElement('small');
      a.href = say.base + path; a.textContent = title; if (lang) a.lang = lang;
      small.textContent = kind; li.append(a, small);
      return li;
    }));
  };
  let turn = 0;
  // deep: also load contractor names and works. Typing searches only the small first file.
  const run = async (deep) => {
    const mine = ++turn;
    const all = norm(input.value).replace(/[.,#]/g, ' ').trim().split(/\s+/).filter(Boolean).flatMap(split);
    const num = all.find((w) => /^\d{1,3}$/.test(w)), words = all.filter((w) => w !== num && !(num && skip.includes(w)));
    const ward = num && all.some((w) => wardWords.includes(w));      // "ward 65 drain" means ward 65; "80 feet road" may not
    const inWard = (code) => code && Number(code) === Number(num);
    const whole = num && new RegExp(`(^|\\D)0*${num}(\\D|$)`);
    if (!num && all.join('').length < 2) return show(deep ? say.searchshort : '');
    const has = (text) => { const h = norm(text); return words.every((w) => h.includes(w)); };
    const slow = setTimeout(() => { if (mine === turn) found.textContent = say.searchwait; }, 1000);      // said only when it takes a while
    try {
      const core = await get(say.index);
      const wards = num && !words.length ? core.items.filter((e) => inWard(e[4])) : [];
      let rows = wards.length ? [] : core.items.filter((e) => has(`${e[0]} ${e[3]}`) && (!num || inWard(e[4]) || (!e[4] && whole.test(e[0]))));
      rows = [...wards, ...rows].map((e) => [e[0], e[1], e[2], e[5]]);
      const more = !wards.length && core.shards.length > 0;
      if (more && deep) {
        if (core.people) rows.push(...(await Promise.all(core.people.map(get))).flat().filter((p) => has(`${p[0]} ${p[1]}`) && (!num || p[1].includes(num))).map((p) => [p[0], `${core.contractor} · ${p[1] ? fill(core.code, { code: p[1] }) : core.noCode}`, p[2], 'en']));
        const near = core.shards.filter((s) => !ward || (Number(num) >= s.from && Number(num) <= s.to));
        for (const [i, part] of (await Promise.all(near.map((s) => get(s.url)))).entries()) {
          for (const [id, code, work, text] of part) if ((!num || inWard(code) || (!ward && whole.test(text))) && has(`${text} ${work}`))
            rows.push([text.length > 160 ? `${text.slice(0, 160)}…` : text, `${work} · ${fill(core.ward, { code, map: core.sets[near[i].set] })}`, `/work/${id}/`, 'en']);
        }
      }
      if (mine !== turn) return;
      const n = rows.length, hint = more && !deep;
      show([n > MAX ? fill(say.searchmore, { shown: MAX, n }) : n ? plural(say.searchfound, n) : hint ? '' : say.searchnone,
        wards.length && say.wardmaphelp ? (wards.length > 1 ? say.wardmaphelp : say.wardmapone) : '', hint ? say.searchdeep : ''].filter(Boolean).join(' '), rows.slice(0, MAX));
    } catch { if (mine === turn) show(say.searchfail); } finally { clearTimeout(slow); }
  };
  let timer, back = 0;                                           // back: how often the person went to the search box
  input.addEventListener('focus', () => { back++; });
  input.addEventListener('input', () => { back++; clearTimeout(timer); timer = setTimeout(run, 400, false); });
  form.addEventListener('submit', async (e) => { e.preventDefault(); clearTimeout(timer); const was = back, done = run(true), mine = turn; await done; if (mine === turn && was === back) found.focus(); });
  const q = new URLSearchParams(location.search).get('q');
  if (q) { input.value = q; run(true); }
})();
