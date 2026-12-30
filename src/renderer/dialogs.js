import { $, call, el, guard, toast } from './ui.js';
import { app, LOADER, openInstance, refresh, reload, view } from './store.js';
import { withProgress } from './actions.js';

// New instance, and changing the version of an existing one.
const form = $('#create form'), field = (name) => form.elements.namedItem(name), note = $('#create-note'), submit = form.querySelector('[type=submit]');
let ticket = 0, editing = null;

export const openCreate = guard(async (instance = null) => {
  editing = instance;
  form.reset();
  $('#create-title').textContent = editing ? 'Change version' : 'New instance';
  submit.textContent = editing ? 'Change version' : 'Create instance';
  $('#name-row').hidden = $('#group-row').hidden = Boolean(editing);
  field('name').value = editing?.name ?? '';
  $('#group-names').replaceChildren(...groupNames().map((value) => el('option', { value })));
  $('#create').showModal();
  note.textContent = app.versions ? '' : 'Loading versions';
  submit.disabled = true;
  try { app.versions ??= await call('versions'); } catch (e) { $('#create').close(); throw e; }
  if (editing) { field('snapshots').checked = app.versions.versions.find((v) => v.id === editing.game)?.type !== 'release'; field('loader').value = editing.loader; }
  fillVersions(editing?.game);
  await fillLoaders();
  if (editing?.loaderVersion && [...field('loaderVersion').options].some((o) => o.value === editing.loaderVersion)) field('loaderVersion').value = editing.loaderVersion;
});
export const groupNames = () => [...new Set(app.state.instances.map((i) => i.group).filter(Boolean))].sort();

function fillVersions(wanted = field('game').value) {
  const all = field('snapshots').checked, select = field('game');
  select.replaceChildren(...app.versions.versions.filter((v) => all || v.type === 'release').map((v) => el('option', { value: v.id }, v.id)));
  select.value = wanted;
  if (!select.value) select.value = app.versions.latest.release;
}
const fillLoaders = guard(async () => {
  const mine = ++ticket, loader = field('loader').value, game = field('game').value, select = field('loaderVersion');
  select.replaceChildren();
  $('#loader-row').hidden = true;
  submit.disabled = loader !== 'vanilla';
  note.textContent = '';
  if (loader !== 'vanilla') {
    note.textContent = `Looking up ${LOADER[loader]} versions`;
    let list;
    try { list = await call('loaderVersions', loader, game); } catch (e) { if (mine === ticket) note.textContent = `${LOADER[loader]} could not be reached.`; throw e; }
    if (mine !== ticket) return;
    if (!list.length) { note.textContent = `${LOADER[loader]} isn’t available for Minecraft ${game}. Pick another version.`; return; }
    select.replaceChildren(...list.slice(0, 100).map((v) => el('option', { value: v.version }, v.version)));
    select.value = (list.find((v) => v.stable) ?? list[0]).version;
    $('#loader-row').hidden = false;
    submit.disabled = false;
  }
  note.textContent = editing ? 'Mods made for another version may stop working. Back up your worlds first: older versions can’t open newer worlds.' : '';
});
field('snapshots').addEventListener('change', () => { fillVersions(); fillLoaders(); });
field('game').addEventListener('change', fillLoaders);
field('loader').addEventListener('change', fillLoaders);
form.addEventListener('submit', guard(async (e) => {
  e.preventDefault();
  const version = { game: field('game').value, loader: field('loader').value, loaderVersion: field('loaderVersion').value || null };
  const made = editing ? await call('updateInstance', editing.id, version) : await call('createInstance', { name: field('name').value, group: field('group').value, ...version });
  $('#create').close();
  await reload();
  openInstance(made.id, editing ? 'settings' : 'content');
}));

// Installing a modpack.
const packForm = $('#pack form');
let choice = null;
export async function openPack(source, hit) {
  const select = packForm.elements.namedItem('version'), packNote = $('#pack-note'), go = packForm.querySelector('[type=submit]');
  choice = { source, project: hit.id };
  $('#pack-title').textContent = hit.title;
  packForm.elements.namedItem('name').value = hit.title.slice(0, 60);
  select.replaceChildren();
  go.disabled = true;
  packNote.textContent = 'Loading versions';
  $('#pack').showModal();
  try {
    const list = await call('packVersions', source, hit.id);
    if (choice.project !== hit.id) return;
    select.replaceChildren(...list.map((v) => el('option', { value: v.id }, `${v.name} (Minecraft ${v.game})`)));
    if (list.length) select.value = (list.find((v) => v.stable) ?? list[0]).id;
    packNote.textContent = list.length ? '' : 'This modpack has no files.';
    go.disabled = !list.length;
  } catch (e) { $('#pack').close(); throw e; }
}
packForm.addEventListener('submit', guard(async (e) => {
  e.preventDefault();
  $('#pack').close();
  await addPack(() => call('installPack', { ...choice, versionId: packForm.elements.namedItem('version').value, name: packForm.elements.namedItem('name').value }));
}));
export async function addPack(start) {
  const made = await withProgress('pack', start);
  if (!made) return;
  await reload();
  if (view.page === 'discover') openInstance(made.id); else await refresh();
  toast(`${made.name} is ready`);
}

// Signing in.
export const signIn = guard(async () => {
  const { code, url } = await call('signIn');
  $('#code').textContent = code;
  $('#signin-open').onclick = guard(async () => { await navigator.clipboard.writeText(code); await call('openExternal', url); });
  $('#signin').showModal();
});
$('#signin').addEventListener('close', () => call('cancelSignIn'));
for (const close of document.querySelectorAll('[data-close]')) close.addEventListener('click', () => close.closest('dialog').close());
