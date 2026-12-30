// The search used for mods, packs, shaders and modpacks.
import { $, button, call, count, el, guard, segments, toast } from './ui.js';
import { app, reload, SOURCE, view } from './store.js';

/** Returns a function that draws the results again, for when something was installed. */
export function finder(box, { kind, label, empty, search, action }) {
  const input = el('input', { type: 'search', placeholder: `Search ${label}`, 'aria-label': `Search ${label}`, value: view.query[kind] ?? '' });
  const sources = el('div'), note = el('p', { className: 'muted', role: 'status' }), list = el('div', { className: 'rows' }), more = button('Show more', () => find(true), '', { hidden: true });
  box.replaceChildren(el('div', { className: 'toolbar' }, input, sources), note, list, more);
  let hits = [], ticket = 0, timer;
  const showSources = () => sources.replaceChildren(segments(SOURCE, view.source, (name) => { view.source = name; showSources(); find(); }, 'Source'));
  const draw = () => list.replaceChildren(...hits.map((h) => el('div', { className: 'row' },
    h.icon ? el('img', { src: h.icon, alt: '', loading: 'lazy' }) : el('div', { className: 'blank' }),
    el('div', { className: 'grow' }, el('strong', {}, h.title), el('p', { title: h.description }, h.description), el('small', {}, `${h.author} · ${count(h.downloads ?? 0)} downloads`)),
    action(h))));
  const find = guard(async (next = false) => {
    const mine = ++ticket;
    more.hidden = true;
    if (!next) hits = [];
    if (view.source === 'curseforge' && !app.state.curseforge) { note.textContent = ''; list.replaceChildren(keyForm(find)); return; }
    note.textContent = 'Searching';
    if (!next) draw();
    try {
      const found = await search(input.value.trim(), hits.length);
      if (mine !== ticket) return;
      const known = new Set(hits.map((h) => h.id));
      hits.push(...found.hits.filter((h) => !known.has(h.id)));
      note.textContent = hits.length ? '' : empty;
      more.hidden = !found.hits.length || hits.length >= found.total;
      draw();
    } catch (e) { if (mine !== ticket) return; note.textContent = `${SOURCE[view.source]} search did not work.`; throw e; }
  });
  input.addEventListener('input', () => { view.query[kind] = input.value; clearTimeout(timer); timer = setTimeout(find, 300); });
  showSources();
  find();
  return draw;
}

export function keyForm(done) {
  const key = el('input', { type: 'password', autocomplete: 'off', 'aria-label': 'CurseForge API key' }), save = el('button', { type: 'submit', className: 'primary' }, 'Save key');
  return el('form', { className: 'notice', onsubmit: guard(async (e) => {
    e.preventDefault();
    if (!key.value.trim()) return;
    save.disabled = true;
    try { await call('setCurseForgeKey', key.value); await reload(); toast('CurseForge is ready'); done(); } finally { save.disabled = false; }
  }) },
  el('strong', {}, 'Connect CurseForge'),
  el('p', { className: 'muted' }, 'CurseForge only answers apps that have an API key. Get one from its developer site and paste it here. It is encrypted and stays on this computer.'),
  key, el('div', { className: 'buttons' }, save, button('Get a key', guard(() => call('openExternal', 'https://console.curseforge.com/')))));
}
