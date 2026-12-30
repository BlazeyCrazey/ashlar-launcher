const $ = (selector) => document.querySelector(selector);
const LOADER = { vanilla: 'Vanilla', fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };
const TINT = { vanilla: 195, fabric: 42, quilt: 285, forge: 215, neoforge: 22 };

let state = { instances: [], running: [] }, selected = null, tab = 'mods', progress = {}, versions = null, modQuery = '';

/** Build an element. Text always goes in as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

let toastTimer;
function toast(message, error = false) {
  const box = $('#toast');
  box.textContent = message;
  box.className = `show${error ? ' error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.className = ''; }, error ? 12000 : 4000);
}
async function call(name, ...args) {
  const { value, error } = await window.ashlar.call(name, ...args);
  if (error) throw new Error(error);
  return value;
}
const guard = (fn) => async (...args) => { try { return await fn(...args); } catch (e) { toast(e.message, true); } };
const current = () => state.instances.find((i) => i.id === selected);

async function refresh() {
  state = await call('state');
  if (!current()) selected = state.instances[0]?.id ?? null;
  renderSide();
  renderMain();
}

/** A wall of cut stone, always the same for one instance. */
function wall(instance) {
  let seed = [...instance.id].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 1600 196');
  svg.setAttribute('preserveAspectRatio', 'xMinYMin slice');
  svg.setAttribute('aria-hidden', 'true');
  for (let y = 0; y < 196;) {
    const height = 30 + Math.floor(random() * 3) * 12;
    for (let x = -random() * 90; x < 1600;) {
      const width = 60 + random() * 130;
      const rect = document.createElementNS(ns, 'rect');
      for (const [k, v] of Object.entries({ x, y, width: width - 3, height: height - 3, fill: `hsl(${TINT[instance.loader]} ${10 + random() * 14}% ${21 + random() * 13}%)` })) rect.setAttribute(k, v);
      svg.append(rect);
      x += width;
    }
    y += height;
  }
  return svg;
}

function renderSide() {
  $('#list').replaceChildren(...state.instances.map((i) => el('button', {
    'aria-current': String(i.id === selected), onclick: () => { selected = i.id; modQuery = ''; renderSide(); renderMain(); },
  }, el('strong', {}, i.name), el('small', {}, `${i.game} · ${LOADER[i.loader]}${state.running.includes(i.id) ? ' · playing' : ''}`))));
  $('#account').replaceChildren(...(state.account
    ? [el('span', {}, state.account.name), el('button', { onclick: guard(async () => { await call('signOut'); await refresh(); }) }, 'Sign out')]
    : [el('button', { onclick: guard(signIn) }, 'Sign in with Microsoft')]));
}

function renderMain() {
  const instance = current();
  if (!instance) {
    const art = $('.brand svg').cloneNode(true);
    return $('#main').replaceChildren(el('div', { className: 'empty' }, art, el('h1', {}, 'Lay the first block'),
      el('p', { className: 'muted' }, 'An instance is its own copy of Minecraft, with its own version, mods and worlds.'),
      el('button', { className: 'primary', onclick: openCreate }, 'New instance')));
  }
  const tabs = { mods: 'Mods', log: 'Game log', settings: 'Settings' };
  $('#main').replaceChildren(
    el('div', { className: 'wall' }, wall(instance), el('div', { className: 'wall-text' },
      el('div', { className: 'plate' }, el('h1', { title: instance.name }, instance.name),
        el('div', { className: 'wall-meta' }, `Minecraft ${instance.game} · ${LOADER[instance.loader]}${instance.loaderVersion ? ` ${instance.loaderVersion}` : ''}`)),
      el('button', { id: 'play' }))),
    el('div', { id: 'progress', className: 'progress', hidden: true }),
    el('div', { className: 'tabs', role: 'tablist' }, Object.entries(tabs).map(([key, label]) => el('button', { role: 'tab', 'aria-selected': String(key === tab), onclick: () => { tab = key; renderMain(); } }, label))),
    el('section', { id: 'panel', className: 'panel', role: 'tabpanel' }));
  renderPlay();
  guard({ mods: renderMods, log: renderLog, settings: renderSettings }[tab])(instance);
}

function renderPlay() {
  const instance = current(), button = $('#play');
  if (!instance || !button) return;
  const isRunning = state.running.includes(instance.id), isInstalling = state.installing === instance.id;
  button.className = `play primary${isRunning ? ' stop' : ''}`;
  button.textContent = isRunning ? 'Stop' : isInstalling ? 'Installing' : state.account ? 'Play' : 'Play demo';
  button.title = !state.account && !isRunning ? 'Sign in to play the full game' : '';
  button.disabled = isInstalling;
  button.onclick = guard(() => (isRunning ? call('stop', instance.id) : play(instance.id)));
  const bar = $('#progress'), p = progress[instance.id];
  bar.hidden = !isInstalling;
  if (!isInstalling) return;
  if (!bar.firstChild) bar.append(el('span'), el('progress', { 'aria-label': 'Install progress' }), el('button', { onclick: () => call('cancelInstall') }, 'Cancel'));
  bar.children[0].textContent = p ? `${p.step}${p.total ? ` ${p.done} of ${p.total}` : ''}` : 'Starting';
  if (p?.total) { bar.children[1].max = p.total; bar.children[1].value = p.done; } else bar.children[1].removeAttribute('value');
}

async function play(id) {
  if (state.installing) throw new Error('Another instance is still installing.');
  state.installing = id;
  delete progress[id];
  renderPlay();
  try { await call('play', id); } finally {
    state = await call('state');
    renderSide();
    renderPlay();
  }
}

async function renderMods(instance) {
  const panel = $('#panel');
  if (instance.loader === 'vanilla') {
    return panel.replaceChildren(el('p', { className: 'muted' }, 'Vanilla Minecraft can’t load mods. Create an instance with Fabric, Quilt, Forge or NeoForge to add some.'));
  }
  const installed = el('div'), results = el('div');
  const search = el('input', { type: 'search', placeholder: 'Search Modrinth', 'aria-label': 'Search mods on Modrinth', value: modQuery });
  panel.replaceChildren(el('h3', {}, 'Installed'), installed, el('h3', {}, 'Add mods'), search, el('p', { className: 'note' }, ''), results);
  const note = panel.querySelector('.note');
  let have = new Set(), hits = [], ticket = 0;

  const showInstalled = async () => {
    const list = await call('listMods', instance.id);
    have = new Set(list.map((m) => m.id));
    const act = (fn) => guard(async (e) => { e.target.disabled = true; try { await fn(); } finally { await showInstalled(); showResults(); } });
    installed.replaceChildren(...(list.length ? list.map((m) => el('div', { className: `mod plain${m.enabled ? '' : ' off'}` },
      el('div', {}, el('strong', {}, m.title), el('p', {}, m.version ?? m.file)),
      el('div', { className: 'buttons' },
        el('button', { onclick: act(() => call('setModEnabled', instance.id, m.file, !m.enabled)) }, m.enabled ? 'Turn off' : 'Turn on'),
        el('button', { onclick: act(() => call('removeMod', instance.id, m.file)) }, 'Remove'))))
      : [el('p', { className: 'muted' }, 'No mods yet.')]));
  };
  const showResults = () => results.replaceChildren(...hits.map((h) => el('div', { className: 'mod' },
    h.icon ? el('img', { src: h.icon, alt: '', loading: 'lazy' }) : el('div', { className: 'blank' }),
    el('div', {}, el('strong', {}, h.title), ' ', el('span', { className: 'muted' }, `by ${h.author}`), el('p', { title: h.description }, h.description)),
    el('button', { disabled: have.has(h.id), onclick: guard(async (e) => {
      e.target.disabled = true; e.target.textContent = 'Adding';
      try { const added = await call('installMod', instance.id, h.id); toast(`Added ${added.join(', ')}`); } finally { await showInstalled(); showResults(); }
    }) }, have.has(h.id) ? 'Added' : 'Add'))));
  const find = guard(async () => {
    const mine = ++ticket;
    note.textContent = 'Searching';
    try {
      const found = await call('searchMods', instance.id, search.value.trim(), 0);
      if (mine !== ticket) return;
      ({ hits } = found);
      note.textContent = found.total ? '' : `No mods for ${LOADER[instance.loader]} on ${instance.game} match that.`;
      showResults();
    } catch (e) { if (mine === ticket) note.textContent = 'Modrinth could not be reached.'; throw e; }
  });
  let timer;
  search.addEventListener('input', () => { modQuery = search.value; clearTimeout(timer); timer = setTimeout(find, 300); });
  await showInstalled();
  await find();
}

async function renderLog(instance) {
  const lines = await call('log', instance.id);
  $('#panel').replaceChildren(lines.length ? el('pre', { id: 'log' }, `${lines.join('\n')}\n`) : el('p', { className: 'muted' }, 'The game’s output shows up here while you play.'));
  $('#panel').scrollTop = 1e9;
}

function renderSettings(instance) {
  const name = el('input', { value: instance.name, maxLength: 60 });
  const memory = el('input', { type: 'number', min: 512, max: 65536, step: 512, value: instance.memoryMb });
  $('#panel').replaceChildren(el('div', { className: 'settings' },
    el('label', {}, 'Name', name), el('label', {}, 'Maximum memory (MB)', memory),
    el('div', { className: 'buttons' },
      el('button', { className: 'primary', onclick: guard(async () => { await call('updateInstance', instance.id, { name: name.value, memoryMb: memory.value }); await refresh(); toast('Settings saved'); }) }, 'Save settings'),
      el('button', { onclick: guard(() => call('openFolder', instance.id)) }, 'Open folder'),
      el('button', { onclick: guard(async () => { if (await call('removeInstance', instance.id)) await refresh(); }) }, 'Remove instance')),
    el('h3', {}, 'All instances'),
    el('div', {}, el('div', { className: 'muted' }, 'Stored in'), el('div', { className: 'path' }, state.dataDir)),
    el('div', {}, el('button', { onclick: guard(async () => { if (await call('chooseDataFolder')) { await refresh(); toast('Folder changed. Existing instances stay in the old folder.'); } }) }, 'Change folder')),
    el('p', { className: 'muted' }, `Ashlar Launcher ${state.version}. Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.`)));
}

const form = $('#create form'), field = form.elements;
let loaderTicket = 0;
const openCreate = guard(async () => {
  form.reset();
  $('#create').showModal();
  field.namedItem('name').focus();
  $('#create-note').textContent = versions ? '' : 'Loading versions';
  try { versions ??= await call('versions'); } catch (e) { $('#create').close(); throw e; }
  fillVersions();
  await fillLoaders();
});
function fillVersions() {
  const all = field.namedItem('snapshots').checked, select = field.namedItem('game'), before = select.value;
  select.replaceChildren(...versions.versions.filter((v) => all || v.type === 'release').map((v) => el('option', { value: v.id }, v.id)));
  select.value = before;
  if (!select.value) select.value = versions.latest.release;
}
const fillLoaders = guard(async () => {
  const mine = ++loaderTicket, loader = field.namedItem('loader').value, game = field.namedItem('game').value;
  const select = field.namedItem('loaderVersion'), note = $('#create-note'), submit = form.querySelector('[type=submit]');
  select.replaceChildren();
  $('#loader-row').hidden = true;
  submit.disabled = loader !== 'vanilla';
  note.textContent = '';
  if (loader === 'vanilla') return;
  note.textContent = `Looking up ${LOADER[loader]} versions`;
  let list;
  try { list = await call('loaderVersions', loader, game); } catch (e) { if (mine === loaderTicket) note.textContent = `${LOADER[loader]} could not be reached.`; throw e; }
  if (mine !== loaderTicket) return;
  if (!list.length) { note.textContent = `${LOADER[loader]} isn’t available for Minecraft ${game}. Pick another version.`; return; }
  note.textContent = '';
  select.replaceChildren(...list.slice(0, 100).map((v) => el('option', { value: v.version }, v.version)));
  select.value = (list.find((v) => v.stable) ?? list[0]).version;
  $('#loader-row').hidden = false;
  submit.disabled = false;
});
field.namedItem('snapshots').addEventListener('change', () => { fillVersions(); fillLoaders(); });
field.namedItem('game').addEventListener('change', fillLoaders);
field.namedItem('loader').addEventListener('change', fillLoaders);
form.addEventListener('submit', guard(async (e) => {
  e.preventDefault();
  const value = (n) => field.namedItem(n).value;
  const made = await call('createInstance', { name: value('name'), game: value('game'), loader: value('loader'), loaderVersion: value('loaderVersion') || null });
  $('#create').close();
  selected = made.id;
  modQuery = '';
  await refresh();
}));
form.querySelector('[data-close]').addEventListener('click', () => $('#create').close());
$('#new').addEventListener('click', openCreate);

async function signIn() {
  const { code, url } = await call('signIn');
  $('#code').textContent = code;
  $('#signin-open').onclick = guard(async () => { await navigator.clipboard.writeText(code); await call('openExternal', url); });
  $('#signin').showModal();
}
$('#signin-cancel').addEventListener('click', () => $('#signin').close());
$('#signin').addEventListener('close', () => call('cancelSignIn'));

window.ashlar.on('progress', (p) => { progress[p.id] = p; state.installing = p.id; if (p.id === selected) renderPlay(); });
window.ashlar.on('log', ({ id, lines }) => {
  if (id !== selected || tab !== 'log') return;
  const log = $('#log'), panel = $('#panel');
  if (!log) return guard(renderLog)(current());
  const following = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 40;
  log.append(`${lines.join('\n')}\n`);
  while (log.childNodes.length > 1000) log.firstChild.remove();
  if (following) panel.scrollTop = panel.scrollHeight;
});
window.ashlar.on('exit', guard(async ({ id, code, stopped }) => {
  state = await call('state');
  renderSide();
  renderPlay();
  if (code && !stopped) { if (id === selected) { tab = 'log'; renderMain(); } toast(`Minecraft closed unexpectedly (code ${code}). The game log may say why.`, true); }
}));
window.ashlar.on('signin', guard(async ({ ok, message }) => { $('#signin').close(); await refresh(); if (!ok) throw new Error(message); toast('Signed in'); }));
window.ashlar.on('state', guard(refresh));
guard(refresh)();
