import { $, ago, button, duration, el, icon } from './ui.js';
import { app, go, openInstance, subtitle, view } from './store.js';
import { art } from './art.js';
import { instanceMenu, playButton } from './actions.js';
import { openCreate } from './dialogs.js';

const SORT = { recent: 'Last played', name: 'Name', time: 'Play time' };
const compare = { recent: () => 0, name: (a, b) => a.name.localeCompare(b.name), time: (a, b) => (b.playedMs ?? 0) - (a.playedMs ?? 0) };

export function renderLibrary(main) {
  const all = app.state.instances;
  if (!all.length) {
    return main.replaceChildren(el('section', { className: 'welcome' }, art({ id: 'welcome', scene: 'meadow', seed: 21 }, 1240, 800, { cube: 26, horizon: 0.42 }),
      el('div', { className: 'plate' }, el('h1', {}, 'Build your first world'), el('p', {}, 'An instance is its own copy of Minecraft, with its own version, mods and worlds. Start from scratch or pick a modpack.'),
        el('div', { className: 'buttons' }, button('New instance', () => openCreate(), 'primary big'), button('Browse modpacks', () => go('discover'), 'big')))));
  }
  const last = all[0], grid = el('div', { className: 'groups' });
  const search = el('input', { type: 'search', placeholder: 'Search your instances', 'aria-label': 'Search your instances', value: view.filter, oninput: () => { view.filter = search.value; draw(); } });
  const sort = el('select', { 'aria-label': 'Sort by', onchange: () => { view.sort = sort.value; draw(); } }, Object.entries(SORT).map(([value, label]) => el('option', { value }, label)));
  sort.value = view.sort;
  const draw = () => {
    const text = view.filter.trim().toLowerCase();
    const shown = all.filter((i) => `${i.name} ${i.game} ${i.loader} ${i.group ?? ''}`.toLowerCase().includes(text)).sort(compare[view.sort]);
    const groups = Map.groupBy(shown, (i) => i.group || '');
    const names = [...groups.keys()].sort((a, b) => (a === '') - (b === '') || a.localeCompare(b));
    grid.replaceChildren(...(shown.length ? names.map((name) => el('section', {}, names.length > 1 || name ? el('h2', {}, name || 'Other instances') : null, el('div', { className: 'cards' }, groups.get(name).map(card))))
      : [el('p', { className: 'muted' }, 'No instances match that.')]));
  };
  main.replaceChildren(
    el('section', { className: 'hero' }, art(last, 1240, 300, { cube: 20, horizon: 0.42 }), el('div', { className: 'hero-text' },
      el('div', { className: 'plate' }, el('span', { className: 'muted' }, last.lastPlayed ? 'Continue playing' : 'Ready to play'), el('h1', {}, last.name), el('span', { className: 'muted' }, `${subtitle(last)} · ${ago(last.lastPlayed)}`)), playButton(last, 'big'))),
    el('div', { className: 'page' }, el('div', { className: 'toolbar' }, search, sort, button([icon('plus'), 'New instance'], () => openCreate())), grid));
  draw();
}

function card(i) {
  const more = button(icon('more'), (e) => { e.stopPropagation(); instanceMenu(more, i); }, 'icon', { 'aria-label': `More for ${i.name}` });
  return el('article', { className: 'card', oncontextmenu: (e) => { e.preventDefault(); instanceMenu(more, i); } },
    el('button', { type: 'button', className: 'cover', onclick: () => openInstance(i.id), 'aria-label': `Open ${i.name}` }, art(i, 300, 150, { cube: 11, horizon: 0.48 })),
    el('div', { className: 'card-text' }, el('strong', { title: i.name }, i.name), el('small', {}, subtitle(i)), el('small', {}, i.playedMs ? `${duration(i.playedMs)} played` : ago(i.lastPlayed))),
    el('div', { className: 'card-actions' }, playButton(i), more));
}
