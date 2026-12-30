// What the interface is showing, shared by all pages.
import { call } from './ui.js';

export const LOADER = { vanilla: 'Vanilla', fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };
export const SOURCE = { modrinth: 'Modrinth', curseforge: 'CurseForge' };
export const view = { page: 'library', id: null, tab: 'content', kind: 'mods', adding: false, source: 'modrinth', filter: '', sort: 'recent', query: {} };
export const app = { state: null, progress: {}, versions: null, render: () => {}, shell: () => {} };

export const instance = (id = view.id) => app.state.instances.find((i) => i.id === id);
export const reload = async () => { app.state = await call('state'); };
export async function refresh() { await reload(); app.render(); }
export function go(page, changes = {}) { Object.assign(view, { page, ...changes }); app.render(); }
export const openInstance = (id, tab = 'content') => go('instance', { id, tab, kind: 'mods', adding: false, query: {} });
export const subtitle = (i) => `${i.game} · ${LOADER[i.loader]}`;
