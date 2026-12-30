import { $, ago, busy, button, call, duration, el, guard, icon, menu, segments, toast } from './ui.js';
import { app, go, instance, LOADER, refresh, reload, SOURCE, view } from './store.js';
import { art, SCENE_NAMES } from './art.js';
import { instanceMenu, playButton, withProgress } from './actions.js';
import { finder } from './finder.js';
import { groupNames, openCreate } from './dialogs.js';

const TABS = { content: 'Content', worlds: 'Worlds', screenshots: 'Screenshots', log: 'Game log', settings: 'Settings' };
const KINDS = { mods: 'Mods', resourcepacks: 'Resource packs', shaderpacks: 'Shaders' };
const picture = (type, id, name, width) => `ashlar-file://${type}/${id}/${encodeURIComponent(name)}?w=${width}`;

export function renderInstance(main) {
  const i = instance(), more = button(icon('more'), () => instanceMenu(more, i), 'icon', { 'aria-label': 'More' }), panel = el('section', { id: 'panel', className: 'page', role: 'tabpanel' });
  main.replaceChildren(
    el('section', { className: 'hero small' }, art(i, 1240, 230, { cube: 18, horizon: 0.4 }), el('div', { className: 'hero-text' },
      el('div', { className: 'plate' }, el('h1', { title: i.name }, i.name), el('span', { className: 'muted' }, `Minecraft ${i.game} · ${LOADER[i.loader]}${i.loaderVersion ? ` ${i.loaderVersion}` : ''}${i.playedMs ? ` · ${duration(i.playedMs)} played` : ''}`)),
      el('div', { className: 'buttons' }, playButton(i, 'big'), more))),
    el('div', { className: 'tabs', role: 'tablist' }, Object.entries(TABS).map(([key, label]) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(key === view.tab), onclick: () => { view.tab = key; view.adding = false; app.render(); } }, label))),
    panel);
  guard({ content: renderContent, worlds: renderWorlds, screenshots: renderScreenshots, log: renderLog, settings: renderSettings }[view.tab])(i, panel);
}

async function renderContent(i, panel) {
  const { kind } = view, noLoader = kind === 'mods' && i.loader === 'vanilla';
  const bar = el('div', { className: 'toolbar' }, segments(KINDS, kind, (k) => { view.kind = k; app.render(); }, 'Kind of content'), el('span', { className: 'grow' }));
  const manual = el('div'), body = el('div');
  panel.replaceChildren(bar, manual, body);
  if (noLoader) return body.replaceChildren(el('div', { className: 'notice' }, el('strong', {}, 'Vanilla Minecraft can’t load mods'), el('p', { className: 'muted' }, 'Add Fabric, Quilt, Forge or NeoForge to this instance to use them.'), el('div', {}, button('Change version', () => openCreate(i), 'primary'))));
  bar.append(button('Add file', busy(async () => { const added = await call('addFiles', i.id, kind); if (added.length) { toast(`Added ${added.join(', ')}`); app.render(); } })),
    view.adding ? button('Done', () => { view.adding = false; app.render(); }, 'primary') : button([icon('plus'), `Get ${KINDS[kind].toLowerCase()}`], () => { view.adding = true; app.render(); }, 'primary'));

  const showManual = async () => {
    const list = await call('listManual', i.id);
    manual.replaceChildren(...(list.length ? [el('div', { className: 'notice warn' },
      el('strong', {}, list.length === 1 ? 'One file must be downloaded by hand' : `${list.length} files must be downloaded by hand`),
      el('p', { className: 'muted' }, 'Their authors only allow downloads from the CurseForge website. Save them to your Downloads folder, then add them here.'),
      list.map((m) => el('div', { className: 'split' }, el('div', { className: 'grow' }, m.title, el('small', {}, m.name)), button('Open page', guard(() => call('openManual', i.id, m.name))))),
      el('div', {}, button('Add downloaded files', busy(async () => {
        const { found, left } = await call('collectManual', i.id);
        toast(found.length ? `Added ${found.join(', ')}${left ? `. ${left} still missing` : ''}` : 'None of these files are in your Downloads folder yet.');
        app.render();
      }), 'primary')))] : []));
  };
  await showManual();

  if (view.adding) {
    let have = new Set((await call('listContent', i.id, kind)).map((m) => m.key));
    const redraw = finder(body, {
      kind, label: KINDS[kind].toLowerCase(), empty: `Nothing for Minecraft ${i.game} matches that.`,
      search: (text, offset) => call('searchContent', i.id, kind, view.source, text, offset),
      action: (h) => {
        const from = view.source, added = have.has(`${from}:${h.id}`);
        return button(added ? 'Added' : 'Add', guard(async (e) => {
          e.currentTarget.disabled = true; e.currentTarget.textContent = 'Adding';
          try {
            const done = await call('installContent', i.id, kind, from, h.id);
            toast([done.added.length && `Added ${done.added.join(', ')}`, done.manual.length && `Download by hand: ${done.manual.join(', ')}`].filter(Boolean).join('. '));
          } finally { await showManual(); have = new Set((await call('listContent', i.id, kind)).map((m) => m.key)); redraw(); }
        }), '', { disabled: added });
      },
    });
    return;
  }

  const list = await call('listContent', i.id, kind);
  if (!list.length) return body.replaceChildren(el('div', { className: 'empty' }, el('h2', {}, `No ${KINDS[kind].toLowerCase()} yet`), el('p', { className: 'muted' }, 'Search Modrinth and CurseForge, or add a file you already have.')));
  const search = el('input', { type: 'search', placeholder: `Filter ${list.length} installed`, 'aria-label': 'Filter installed', oninput: () => draw() }), rows = el('div', { className: 'rows' }), updates = el('div');
  const act = (fn) => guard(async (e) => { e.currentTarget.disabled = true; try { await fn(); } finally { app.render(); } });
  const draw = () => {
    const text = search.value.trim().toLowerCase();
    rows.replaceChildren(...list.filter((m) => `${m.title} ${m.file}`.toLowerCase().includes(text)).map((m) => el('div', { className: `row${m.enabled ? '' : ' off'}` },
      el('input', { type: 'checkbox', className: 'switch', checked: m.enabled, 'aria-label': `Use ${m.title}`, onchange: act(() => call('setEnabled', i.id, kind, m.file, !m.enabled)) }),
      el('div', { className: 'grow' }, el('strong', {}, m.title), el('small', {}, [m.version ?? m.file, m.key && SOURCE[m.key.split(':')[0]]].filter(Boolean).join(' · '))),
      button('Remove', act(() => call('removeContent', i.id, kind, m.file)), 'quiet'))));
  };
  const check = button('Check for updates', busy(async () => {
    const found = await call('findUpdates', i.id, kind);
    updates.replaceChildren(el('div', { className: 'notice' }, el('strong', {}, found.length ? `${found.length} ${found.length === 1 ? 'update' : 'updates'} available` : 'Everything is up to date'),
      found.length ? [el('div', {}, found.map((u) => el('div', { className: 'split' }, el('span', { className: 'grow' }, u.title), el('small', {}, `${u.from} → ${u.to}`)))),
        el('div', {}, button(found.length === 1 ? 'Update' : 'Update all', busy(async () => {
          const done = await withProgress('updates', () => call('applyUpdates', i.id, kind, found.map((u) => u.key)));
          app.render();
          if (done) toast(done.manual.length ? `Updated ${done.updated}. Download by hand: ${done.manual.join(', ')}` : `Updated ${done.updated}`);
        }), 'primary'))] : null));
  }));
  body.replaceChildren(el('div', { className: 'toolbar' }, search, check), updates, rows);
  draw();
}

async function renderWorlds(i, panel) {
  const worlds = await call('listWorlds', i.id);
  if (!worlds.length) return panel.replaceChildren(el('div', { className: 'empty' }, el('h2', {}, 'No worlds yet'), el('p', { className: 'muted' }, 'Worlds you create in this instance show up here, where you can back them up.')));
  panel.replaceChildren(el('div', { className: 'toolbar' }, el('span', { className: 'grow muted' }, worlds.length === 1 ? 'One world' : `${worlds.length} worlds`), button('Open backups', guard(() => call('openBackups', i.id)))),
    el('div', { className: 'rows' }, worlds.map((w) => {
      const more = button(icon('more'), () => menu(more, [['Open folder', guard(() => call('openWorld', i.id, w.folder))], ['Remove', guard(async () => { if (await call('removeWorld', i.id, w.folder, w.name)) app.render(); }), true]]), 'icon', { 'aria-label': `More for ${w.name}` });
      return el('div', { className: 'row' }, w.icon ? el('img', { src: picture('world', i.id, w.folder, 96), alt: '' }) : el('div', { className: 'blank' }),
        el('div', { className: 'grow' }, el('strong', {}, w.name), el('small', {}, [w.mode, w.version, ago(w.played)].filter(Boolean).join(' · '))),
        button('Back up', busy(async () => { const name = await call('backupWorld', i.id, w.folder); toast(`Saved ${name}`, false, { label: 'Show', run: guard(() => call('openBackups', i.id)) }); })), more);
    })));
}

async function renderScreenshots(i, panel) {
  const shots = await call('listScreenshots', i.id);
  if (!shots.length) return panel.replaceChildren(el('div', { className: 'empty' }, el('h2', {}, 'No screenshots yet'), el('p', { className: 'muted' }, 'Press F2 in the game to take one.')));
  panel.replaceChildren(el('div', { className: 'shots' }, shots.map((s) => {
    const more = button(icon('more'), () => menu(more, [['Copy image', guard(async () => { await call('copyScreenshot', i.id, s.name); toast('Copied'); })], ['Move to Recycle Bin', guard(async () => { await call('removeScreenshot', i.id, s.name); app.render(); }), true]]), 'icon', { 'aria-label': `More for ${s.name}` });
    return el('figure', {}, el('button', { type: 'button', className: 'cover', 'aria-label': `Open ${s.name}`, onclick: guard(() => call('openScreenshot', i.id, s.name)) }, el('img', { src: picture('shot', i.id, s.name, 480), alt: '', loading: 'lazy' })), el('figcaption', {}, el('small', { className: 'grow' }, new Date(s.taken).toLocaleString()), more));
  })));
}

async function renderLog(i, panel) {
  const lines = await call('log', i.id);
  if (!lines.length) return panel.replaceChildren(el('div', { className: 'empty' }, el('h2', {}, 'Nothing here yet'), el('p', { className: 'muted' }, 'The game’s output shows up here while you play.')));
  const log = el('pre', { id: 'log' }, `${lines.join('\n')}\n`);
  panel.replaceChildren(el('div', { className: 'toolbar' }, el('span', { className: 'grow muted' }, 'Output of the last session'), button('Copy log', guard(async () => { await navigator.clipboard.writeText(log.textContent); toast('Copied'); }))), log);
  log.scrollTop = log.scrollHeight;
}
export function appendLog(lines) {
  const log = $('#log');
  if (!log) return app.render();
  const following = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.append(`${lines.join('\n')}\n`);
  while (log.childNodes.length > 1000) log.firstChild.remove();
  if (following) log.scrollTop = log.scrollHeight;
}

function renderSettings(i, panel) {
  let { scene, seed } = i;
  const total = app.state.totalMemoryMb, name = el('input', { value: i.name, maxLength: 60 }), group = el('input', { value: i.group ?? '', maxLength: 40, list: undefined, placeholder: 'None' });
  group.setAttribute('list', 'groups');
  const memory = el('input', { type: 'range', min: 1024, max: Math.max(2048, Math.floor(total * 0.75 / 512) * 512), step: 512, value: i.memoryMb }), shown = el('output');
  const showMemory = () => { shown.textContent = `${(memory.value / 1024).toFixed(1)} GB of ${(total / 1024).toFixed(0)} GB`; };
  memory.addEventListener('input', showMemory); showMemory();
  const width = el('input', { type: 'number', min: 200, value: i.width ?? '', placeholder: 'Automatic' }), height = el('input', { type: 'number', min: 200, value: i.height ?? '', placeholder: 'Automatic' });
  const options = el('input', { value: i.javaOptions ?? '', placeholder: 'None', spellcheck: false, className: 'mono' });
  const preview = el('div', { className: 'preview' }), showArt = () => preview.replaceChildren(art({ ...i, scene, seed }, 460, 150, { cube: 14, horizon: 0.45 }));
  const scenes = el('select', { onchange: () => { scene = scenes.value; showArt(); } }, Object.entries(SCENE_NAMES).map(([value, label]) => el('option', { value }, label)));
  scenes.value = scene ?? 'meadow'; showArt();
  panel.replaceChildren(el('datalist', { id: 'groups' }, groupNames().map((value) => el('option', { value }))), el('form', { className: 'form', onsubmit: guard(async (e) => {
    e.preventDefault();
    await call('updateInstance', i.id, { name: name.value, group: group.value, memoryMb: memory.value, width: width.value, height: height.value, javaOptions: options.value, scene: scenes.value, ...(seed !== undefined && { seed }) });
    await refresh();
    toast('Settings saved');
  }) },
  el('div', { className: 'pair' }, el('label', {}, 'Name', name), el('label', {}, 'Group', group)),
  el('div', {}, el('span', { className: 'label' }, 'Cover'), preview, el('div', { className: 'buttons' }, scenes, button('New landscape', () => { seed = Math.floor(Math.random() * 2 ** 32); showArt(); }))),
  el('div', {}, el('span', { className: 'label' }, 'Version'), el('div', { className: 'split' }, el('span', { className: 'grow' }, `Minecraft ${i.game}, ${LOADER[i.loader]} ${i.loaderVersion ?? ''}`), button('Change version', () => openCreate(i)))),
  el('label', {}, el('span', { className: 'split' }, el('span', { className: 'grow' }, 'Maximum memory'), shown), memory),
  el('div', { className: 'pair' }, el('label', {}, 'Window width', width), el('label', {}, 'Window height', height)),
  el('label', {}, 'Extra Java options', options),
  el('div', {}, el('button', { type: 'submit', className: 'primary' }, 'Save settings'))));
}
