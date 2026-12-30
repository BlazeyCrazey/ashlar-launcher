import { $, busy, button, call, el, guard, toast } from './ui.js';
import { app, refresh, reload } from './store.js';
import { keyForm } from './finder.js';
import { renderUpdate } from './app.js';

const ACCENTS = { lichen: 'Lichen', copper: 'Copper', amethyst: 'Amethyst', diamond: 'Diamond', redstone: 'Redstone' };

export function renderSettings(main) {
  const { state } = app, { prefs } = state;
  const set = (changes) => guard(async () => { await call('setPrefs', changes()); await reload(); document.documentElement.dataset.accent = app.state.prefs.accent; });
  const section = (title, ...children) => el('section', { className: 'block' }, el('h2', {}, title), ...children);
  const check = (label, checked, change) => el('label', { className: 'check' }, el('input', { type: 'checkbox', className: 'switch', checked, onchange: change }), label);
  const memory = el('input', { type: 'range', min: 1024, max: Math.max(2048, Math.floor(state.totalMemoryMb * 0.75 / 512) * 512), step: 512, value: prefs.defaultMemoryMb }), shown = el('output');
  const showMemory = () => { shown.textContent = `${(memory.value / 1024).toFixed(1)} GB`; };
  memory.addEventListener('input', showMemory); memory.addEventListener('change', set(() => ({ defaultMemoryMb: Number(memory.value) }))); showMemory();
  main.replaceChildren(el('div', { className: 'page narrow' }, el('h1', {}, 'Settings'),
    section('Look', el('fieldset', { className: 'swatches' }, el('legend', {}, 'Accent color'), Object.entries(ACCENTS).map(([key, label]) => el('label', { 'data-accent': key }, el('input', { type: 'radio', name: 'accent', value: key, checked: prefs.accent === key, onchange: set(() => ({ accent: key })) }), el('span', {}, label))))),
    section('Playing', check('Minimize the launcher while Minecraft runs', prefs.minimizeOnPlay, (e) => set(() => ({ minimizeOnPlay: e.target.checked }))()),
      el('label', {}, el('span', { className: 'split' }, el('span', { className: 'grow' }, 'Memory for new instances'), shown), memory)),
    section('Launcher updates', check('Update automatically', state.update.automatic, guard(async (e) => { await call('setAutoUpdate', e.target.checked); await reload(); })),
      el('div', { className: 'split' }, button('Check for updates', guard(() => call('checkUpdates')), '', { disabled: state.update.status === 'unsupported' }), el('span', { id: 'update-status', className: 'muted grow', role: 'status' }))),
    section('Storage folder', el('p', { className: 'path' }, state.dataDir), el('div', {}, button('Change folder', busy(async () => { if (await call('chooseDataFolder')) { await refresh(); toast('Folder changed. Existing instances stay in the old folder.'); } })))),
    section('CurseForge', state.curseforge ? el('div', { className: 'split' }, el('span', { className: 'grow muted' }, 'Connected with your API key'), button('Remove API key', busy(async () => { await call('setCurseForgeKey', ''); await refresh(); toast('CurseForge key removed'); }))) : keyForm(refresh)),
    el('p', { className: 'muted' }, `Ashlar Launcher ${state.version}. Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.`)));
  renderUpdate();
}
