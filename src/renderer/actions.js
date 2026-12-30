// Things you can do to an instance from more than one page.
import { button, call, guard, icon, menu, toast } from './ui.js';
import { app, go, openInstance, refresh, reload, view } from './store.js';

/** Run something that shows progress in the bar at the bottom. */
export async function withProgress(id, start) {
  if (app.state.installing) throw new Error('Another install is still running.');
  app.state.installing = id;
  delete app.progress[id];
  app.shell();
  try { return await start(); } finally { await reload(); app.shell(); }
}

export const play = guard((id) => withProgress(id, () => call('play', id)));

export function playButton(i, className = '') {
  const running = app.state.running.includes(i.id), installing = app.state.installing === i.id;
  const label = running ? 'Stop' : installing ? 'Installing' : app.state.account ? 'Play' : 'Play demo';
  const node = button([icon(running ? 'stop' : 'play'), label], guard(() => (running ? call('stop', i.id) : play(i.id))), `play ${running ? 'stop' : 'primary'} ${className}`, { disabled: installing, title: app.state.account || running ? '' : 'Sign in to play the full game' });
  node.dataset.play = i.id;
  return node;
}

export function instanceMenu(anchor, i) {
  menu(anchor, [
    ['Open folder', guard(() => call('openFolder', i.id))],
    ['Duplicate', guard(async () => { const made = await withProgress('copy', () => call('duplicateInstance', i.id)); if (made) { await refresh(); toast(`${made.name} is ready`); } })],
    ['Export as modpack', guard(async () => { const done = await withProgress('export', () => call('exportInstance', i.id)); if (done) toast('Modpack exported. Worlds and logs were left out.'); })],
    ['Settings', () => openInstance(i.id, 'settings')],
    ['Remove', guard(async () => { if (await call('removeInstance', i.id)) { await reload(); if (view.id === i.id) view.id = null; go('library'); } }), true],
  ]);
}
