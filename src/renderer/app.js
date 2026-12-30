const $ = (selector) => document.querySelector(selector);
const LOADER = { vanilla: 'Vanilla', fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };
const TINT = { vanilla: 195, fabric: 42, quilt: 285, forge: 215, neoforge: 22 };

const SOURCE = { modrinth: 'Modrinth', curseforge: 'CurseForge' };

let state = { instances: [], running: [] }, selected = null, view = 'instance', tab = 'mods', progress = {}, versions = null, modQuery = '', packQuery = '', sourceName = 'modrinth';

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

function renderUpdate() {
  const { status, version, percent } = state.update, box = $('#update');
  box.hidden = !['downloading', 'ready'].includes(status);
  if (status === 'downloading') box.replaceChildren(`Downloading update ${version}${percent ? ` (${percent}%)` : ''}`);
  if (status === 'ready') box.replaceChildren(`Update ${version} is ready`, el('button', { className: 'primary', onclick: guard(() => call('installUpdate')) }, 'Restart to update'));
  const line = $('#update-status');
  if (line) line.textContent = { unsupported: 'Updates only work in the installed launcher.', checking: 'Checking for updates', current: 'You have the newest version.', downloading: `Downloading ${version}`, ready: `Version ${version} is ready to install.`, error: state.update.message }[status] ?? '';
}

function renderSide() {
  renderUpdate();
  for (const name of ['packs', 'settings']) $(`#${name}`).setAttribute('aria-current', String(view === name));
  $('#list').replaceChildren(...state.instances.map((i) => el('button', {
    'aria-current': String(view === 'instance' && i.id === selected), onclick: () => { view = 'instance'; selected = i.id; modQuery = ''; renderSide(); renderMain(); },
  }, el('strong', {}, i.name), el('small', {}, `${i.game} · ${LOADER[i.loader]}${state.running.includes(i.id) ? ' · playing' : ''}`))));
  $('#account').replaceChildren(...(state.account
    ? [el('span', {}, state.account.name), el('button', { onclick: guard(async () => { await call('signOut'); await refresh(); }) }, 'Sign out')]
    : [el('button', { onclick: guard(signIn) }, 'Sign in with Microsoft')]));
}

function renderMain() {
  if (view === 'packs') return renderPacks();
  if (view === 'settings') return renderLauncherSettings();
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
  renderProgress(instance.id);
}

function renderProgress(id) {
  const bar = $('#progress'), p = progress[id];
  if (!bar) return;
  bar.hidden = state.installing !== id;
  if (bar.hidden) return;
  if (!bar.firstChild) bar.append(el('span'), el('progress', { 'aria-label': 'Install progress' }), el('button', { onclick: () => call('cancelInstall') }, 'Cancel'));
  bar.children[0].textContent = p ? `${p.step}${p.total ? ` ${p.done} of ${p.total}` : ''}` : 'Starting';
  if (p?.total) { bar.children[1].max = p.total; bar.children[1].value = p.done; } else bar.children[1].removeAttribute('value');
}

async function play(id) {
  if (state.installing) throw new Error('Another install is still running.');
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
  const manual = el('div');
  panel.replaceChildren(manual, el('div', { className: 'subhead' }, el('h3', {}, 'Installed'),
    el('button', { onclick: () => { results.scrollIntoView(); results.querySelector('input')?.focus(); } }, 'Add mods')), installed, el('h3', {}, 'Add mods'), results);
  let have = new Set(), redraw = () => {};

  const showManual = async () => {
    const list = await call('listManual', instance.id);
    manual.replaceChildren(...(list.length ? [el('div', { className: 'manual' },
      el('strong', {}, list.length === 1 ? 'One file must be downloaded by hand' : `${list.length} files must be downloaded by hand`),
      el('p', { className: 'muted' }, 'Their authors only allow downloads from the CurseForge website. Save them to your Downloads folder, then add them here.'),
      list.map((m) => el('div', { className: 'mod plain' }, el('div', {}, el('strong', {}, m.title), el('p', {}, m.name)),
        el('button', { onclick: guard(() => call('openManual', instance.id, m.name)) }, 'Open page'))),
      el('div', {}, el('button', { className: 'primary', onclick: guard(async () => {
        const { found, left } = await call('collectManual', instance.id);
        toast(found.length ? `Added ${found.join(', ')}${left ? `. ${left} still missing` : ''}` : 'None of these files are in your Downloads folder yet.');
        await showManual(); await showInstalled(); redraw();
      }) }, 'Add downloaded files')))] : []));
  };

  const showInstalled = async () => {
    const list = await call('listMods', instance.id);
    have = new Set(list.map((m) => m.key));
    const act = (fn) => guard(async (e) => { e.target.disabled = true; try { await fn(); } finally { await showInstalled(); redraw(); } });
    installed.replaceChildren(...(list.length ? list.map((m) => el('div', { className: `mod plain${m.enabled ? '' : ' off'}` },
      el('div', {}, el('strong', {}, m.title), el('p', {}, m.version ?? m.file)),
      el('div', { className: 'buttons' },
        el('button', { onclick: act(() => call('setModEnabled', instance.id, m.file, !m.enabled)) }, m.enabled ? 'Turn off' : 'Turn on'),
        el('button', { onclick: act(() => call('removeMod', instance.id, m.file)) }, 'Remove'))))
      : [el('p', { className: 'muted' }, 'No mods yet.')]));
  };
  await showManual();
  await showInstalled();
  redraw = finder(results, {
    kind: 'mods', empty: `No mods for ${LOADER[instance.loader]} on ${instance.game} match that.`,
    query: () => modQuery, setQuery: (text) => { modQuery = text; },
    search: (text, offset) => call('searchMods', instance.id, sourceName, text, offset),
    action: (h) => {
      const added = have.has(`${sourceName}:${h.id}`), from = sourceName;
      return el('button', { disabled: added, onclick: guard(async (e) => {
        e.target.disabled = true; e.target.textContent = 'Adding';
        try {
          const done = await call('installMod', instance.id, from, h.id);
          toast([done.added.length && `Added ${done.added.join(', ')}`, done.manual.length && `Download by hand: ${done.manual.join(', ')}`].filter(Boolean).join('. '));
        } finally { await showManual(); await showInstalled(); redraw(); }
      }) }, added ? 'Added' : 'Add');
    },
  });
}

/** A search box with a source switch and a result list. Returns a function that redraws the results. */
function finder(box, { kind, empty, query, setQuery, search, action }) {
  const input = el('input', { type: 'search', placeholder: `Search ${kind}`, 'aria-label': `Search ${kind}`, value: query() });
  const source = el('select', { 'aria-label': 'Source' }, Object.entries(SOURCE).map(([value, label]) => el('option', { value }, label)));
  source.value = sourceName;
  const note = el('p', { className: 'note', role: 'status' }), list = el('div'), more = el('button', { className: 'more', hidden: true }, 'Show more');
  box.replaceChildren(el('div', { className: 'finder' }, input, source), note, list, more);
  let hits = [], ticket = 0, timer;
  const draw = () => list.replaceChildren(...hits.map((h) => el('div', { className: 'mod' },
    h.icon ? el('img', { src: h.icon, alt: '', loading: 'lazy' }) : el('div', { className: 'blank' }),
    el('div', {}, el('strong', {}, h.title), ' ', el('span', { className: 'muted' }, `by ${h.author}`), el('p', { title: h.description }, h.description)),
    action(h))));
  const find = guard(async (next = false) => {
    const mine = ++ticket;
    more.hidden = true;
    if (!next) hits = [];
    if (sourceName === 'curseforge' && !state.curseforge) { note.textContent = ''; list.replaceChildren(keyForm(find)); return; }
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
    } catch (e) { if (mine !== ticket) return; note.textContent = `${SOURCE[sourceName]} search did not work.`; throw e; }
  });
  input.addEventListener('input', () => { setQuery(input.value); clearTimeout(timer); timer = setTimeout(find, 300); });
  source.addEventListener('change', () => { sourceName = source.value; find(); });
  more.addEventListener('click', () => find(true));
  find();
  return draw;
}

function keyForm(done) {
  const key = el('input', { type: 'password', autocomplete: 'off', 'aria-label': 'CurseForge API key' });
  const save = el('button', { type: 'submit', className: 'primary' }, 'Save key');
  return el('form', { className: 'keyform', onsubmit: guard(async (e) => {
    e.preventDefault();
    if (!key.value.trim()) return;
    save.disabled = true;
    try { await call('setCurseForgeKey', key.value); state = await call('state'); toast('CurseForge is ready'); done(); } finally { save.disabled = false; }
  }) },
  el('h3', {}, 'Connect CurseForge'),
  el('p', { className: 'muted' }, 'CurseForge only answers apps that have an API key. Get one from its developer site and paste it here. It is encrypted and stays on this computer.'),
  key, el('div', { className: 'buttons' }, save, el('button', { type: 'button', onclick: guard(() => call('openExternal', 'https://console.curseforge.com/')) }, 'Get a key')));
}

function renderPacks() {
  const results = el('div');
  $('#main').replaceChildren(
    el('div', { className: 'head' }, el('h1', {}, 'Modpacks'), el('button', { onclick: guard(() => runPack(() => call('importPack'))) }, 'Import file')),
    el('div', { id: 'progress', className: 'progress', hidden: true }),
    el('section', { id: 'panel', className: 'panel' }, results));
  $('#progress').style.marginTop = '16px';
  renderProgress('pack');
  finder(results, {
    kind: 'modpacks', empty: 'No modpacks match that.', query: () => packQuery, setQuery: (text) => { packQuery = text; },
    search: (text, offset) => call('searchPacks', sourceName, text, offset),
    action: (h) => el('button', { onclick: guard(() => openPack(sourceName, h)) }, 'Install'),
  });
}

async function runPack(start) {
  if (state.installing) throw new Error('Another install is still running.');
  delete progress.pack;
  let made = null;
  try { made = await start(); } finally { state = await call('state'); renderProgress('pack'); }
  if (!made) return;
  view = 'instance'; selected = made.id; tab = 'mods'; modQuery = '';
  await refresh();
  toast(`${made.name} is ready`);
}

const packForm = $('#pack form');
async function openPack(source, hit) {
  const field = packForm.elements, note = $('#pack-note'), submit = packForm.querySelector('[type=submit]'), select = field.namedItem('version');
  $('#pack-title').textContent = hit.title;
  field.namedItem('name').value = hit.title.slice(0, 60);
  select.replaceChildren();
  submit.disabled = true;
  note.textContent = 'Loading versions';
  packForm.onsubmit = guard(async (e) => {
    e.preventDefault();
    const options = { source, project: hit.id, versionId: select.value, name: field.namedItem('name').value };
    $('#pack').close();
    await runPack(() => { const work = call('installPack', options); state.installing = 'pack'; renderProgress('pack'); return work; });
  });
  $('#pack').showModal();
  try {
    const list = await call('packVersions', source, hit.id);
    select.replaceChildren(...list.map((v) => el('option', { value: v.id }, `${v.name} (Minecraft ${v.game})`)));
    if (list.length) select.value = (list.find((v) => v.stable) ?? list[0]).id;
    note.textContent = list.length ? '' : 'This modpack has no files.';
    submit.disabled = !list.length;
  } catch (e) { $('#pack').close(); throw e; }
}
packForm.querySelector('[data-close]').addEventListener('click', () => $('#pack').close());
for (const name of ['packs', 'settings']) $(`#${name}`).addEventListener('click', () => { view = name; renderSide(); renderMain(); });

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
      el('button', { onclick: guard(async () => { if (await call('removeInstance', instance.id)) await refresh(); }) }, 'Remove instance'))));
}

/** Settings for the whole launcher, rather than for one instance. */
function renderLauncherSettings() {
  const automatic = el('input', { type: 'checkbox', checked: state.update.automatic, onchange: guard(async (e) => { await call('setAutoUpdate', e.target.checked); state = await call('state'); }) });
  const key = el('div');
  $('#main').replaceChildren(el('div', { className: 'head' }, el('h1', {}, 'Settings')), el('section', { id: 'panel', className: 'panel' }, el('div', { className: 'settings' },
    el('h3', {}, 'Launcher updates'),
    el('label', { className: 'check' }, automatic, 'Update automatically'),
    el('div', { className: 'buttons' }, el('button', { disabled: state.update.status === 'unsupported', onclick: guard(() => call('checkUpdates')) }, 'Check for updates'), el('span', { id: 'update-status', className: 'muted status', role: 'status' })),
    el('h3', {}, 'Storage folder'),
    el('p', { className: 'path' }, state.dataDir),
    el('div', {}, el('button', { onclick: guard(async () => { if (await call('chooseDataFolder')) { await refresh(); toast('Folder changed. Existing instances stay in the old folder.'); } }) }, 'Change folder')),
    el('h3', {}, 'CurseForge'), key,
    el('p', { className: 'muted' }, `Ashlar Launcher ${state.version}. Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.`))));
  key.replaceChildren(state.curseforge
    ? el('button', { onclick: guard(async () => { await call('setCurseForgeKey', ''); await refresh(); toast('CurseForge key removed'); }) }, 'Remove API key')
    : keyForm(refresh));
  renderUpdate();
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
  view = 'instance';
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

window.ashlar.on('progress', (p) => { progress[p.id] = p; state.installing = p.id; if (view === 'instance' && p.id === selected) renderPlay(); else if (view === 'packs' && p.id === 'pack') renderProgress('pack'); });
window.ashlar.on('log', ({ id, lines }) => {
  if (view !== 'instance' || id !== selected || tab !== 'log') return;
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
  if (code && !stopped) { if (view === 'instance' && id === selected) { tab = 'log'; renderMain(); } toast(`Minecraft closed unexpectedly (code ${code}). The game log may say why.`, true); }
}));
window.ashlar.on('signin', guard(async ({ ok, message }) => { $('#signin').close(); await refresh(); if (!ok) throw new Error(message); toast('Signed in'); }));
window.ashlar.on('state', guard(refresh));
window.ashlar.on('update', (update) => { state.update = update; renderUpdate(); });
guard(refresh)();
