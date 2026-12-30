import { $, button, call, el, guard, icon, toast } from './ui.js';
import { app, go, instance, openInstance, refresh, reload, view } from './store.js';
import { art } from './art.js';
import { playButton } from './actions.js';
import { renderLibrary } from './library.js';
import { appendLog, renderInstance } from './instance.js';
import { renderSettings } from './settings.js';
import { finder } from './finder.js';
import { addPack, openCreate, openPack, signIn } from './dialogs.js';

function renderDiscover(main) {
  const results = el('div');
  main.replaceChildren(el('div', { className: 'page' }, el('div', { className: 'split title' }, el('h1', { className: 'grow' }, 'Modpacks'), button('Import file', guard(() => addPack(() => call('importPack'))))), results));
  finder(results, { kind: 'modpacks', label: 'modpacks', empty: 'No modpacks match that.', search: (text, offset) => call('searchPacks', view.source, text, offset), action: (h) => button('Install', guard(() => openPack(view.source, h))) });
}
const PAGES = { library: renderLibrary, discover: renderDiscover, settings: renderSettings, instance: renderInstance };

app.render = () => {
  if (view.page === 'instance' && !instance()) view.page = 'library';
  const main = $('#main'), key = [view.page, view.id, view.tab, view.kind, view.adding].join(), top = main.dataset.key === key ? main.scrollTop : 0;
  main.dataset.key = key;
  document.documentElement.dataset.accent = app.state.prefs.accent;
  PAGES[view.page](main);
  main.scrollTop = top;
  app.shell();
};

/** The parts around the page: navigation, account, update notice, play buttons and progress. */
app.shell = () => {
  const { state } = app;
  for (const b of document.querySelectorAll('[data-page]')) b.setAttribute('aria-current', String(b.dataset.page === view.page));
  $('#recent').replaceChildren(...state.instances.slice(0, 5).map((i) => el('button', { type: 'button', title: i.name, 'aria-label': i.name, 'aria-current': String(view.page === 'instance' && view.id === i.id), className: state.running.includes(i.id) ? 'running' : '', onclick: () => openInstance(i.id) }, art(i, 44, 44, { cube: 6, horizon: 0.45 }))));
  $('#account').replaceChildren(icon('user'), el('span', {}, state.account?.name ?? 'Sign in'));
  $('#account').title = state.account ? 'Sign out' : 'Sign in with Microsoft';
  for (const old of document.querySelectorAll('[data-play]')) {
    const i = instance(old.dataset.play);
    if (i) old.replaceWith(playButton(i, old.classList.contains('big') ? 'big' : ''));
  }
  renderProgress();
  renderUpdate();
};

function renderProgress() {
  const dock = $('#dock'), id = app.state.installing, p = app.progress[id];
  dock.hidden = !id;
  if (!id) return;
  const [label, bar] = dock.children;
  label.textContent = [instance(id)?.name, p ? `${p.step}${p.total ? ` ${p.done} of ${p.total}` : ''}` : 'Starting'].filter(Boolean).join(': ');
  if (p?.total) { bar.max = p.total; bar.value = p.done; } else bar.removeAttribute('value');
  dock.lastElementChild.hidden = ['copy', 'export'].includes(id);
}

export function renderUpdate() {
  const { status, version, percent, message } = app.state.update, box = $('#update');
  box.hidden = status !== 'ready';
  if (status === 'ready') box.replaceChildren(el('span', {}, `Ashlar Launcher ${version} is ready`), button('Restart to update', guard(() => call('installUpdate')), 'primary'));
  const line = $('#update-status');
  if (line) line.textContent = { unsupported: 'Updates only work in the installed launcher.', checking: 'Checking for updates', current: 'You have the newest version.', downloading: `Downloading ${version}${percent ? ` (${percent}%)` : ''}`, ready: `Version ${version} is ready to install.`, error: message }[status] ?? '';
}

for (const b of document.querySelectorAll('[data-page]')) { b.prepend(icon(b.dataset.page)); b.addEventListener('click', () => go(b.dataset.page)); }
$('#new').prepend(icon('plus'));
$('#new').addEventListener('click', () => openCreate());
$('#account').addEventListener('click', guard(async () => { if (!app.state.account) return signIn(); await call('signOut'); await refresh(); toast('Signed out'); }));
$('#cancel').addEventListener('click', () => call('cancelInstall'));

window.ashlar.on('progress', (p) => { app.progress[p.id] = p; if (app.state?.installing === p.id) renderProgress(); });
window.ashlar.on('log', ({ id, lines }) => { if (view.page === 'instance' && id === view.id && view.tab === 'log') appendLog(lines); });
window.ashlar.on('exit', guard(async ({ id, code, stopped, crash }) => {
  await reload();
  app.shell();
  if (code && !stopped) toast(`Minecraft closed unexpectedly (code ${code}).`, true, crash ? { label: 'Open crash report', run: guard(() => call('openCrash', id)) } : { label: 'Open game log', run: () => openInstance(id, 'log') });
}));
window.ashlar.on('signin', guard(async ({ ok, message }) => { $('#signin').close(); await refresh(); if (!ok) throw new Error(message); toast('Signed in'); }));
window.ashlar.on('state', guard(refresh));
window.ashlar.on('update', (update) => { if (app.state) { app.state.update = update; renderUpdate(); } });
guard(refresh)();
