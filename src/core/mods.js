import path from 'node:path';
import fs from 'node:fs/promises';
import { download, isValid, pool } from './http.js';
import { readJson, writeJson, safeJoin } from './store.js';

/** What can be added to an instance; each kind has its own folder in the game. */
export const KINDS = { mods: /^[^\\/:*?"<>|]+\.jar$/i, resourcepacks: /^[^\\/:*?"<>|]+\.zip$/i, shaderpacks: /^[^\\/:*?"<>|]+\.zip$/i };
const FILE = /^[^\\/:*?"<>|]+\.(jar|zip)$/i;
const DOWNLOAD_HOSTS = /^(cdn\.modrinth\.com|([a-z0-9-]+\.)?forgecdn\.net)$/;
const plain = (name) => name.replace(/\.disabled$/i, '');

const recordFile = (instance) => path.join(path.dirname(instance.gameDir), 'mods.json');
const manualFile = (instance) => path.join(path.dirname(instance.gameDir), 'manual.json');
export function contentDir(instance, kind) {
  if (!Object.hasOwn(KINDS, kind)) throw new Error('Unknown kind of content.');
  return path.join(instance.gameDir, kind);
}
export function contentPath(instance, kind, name) {
  const folder = contentDir(instance, kind);
  if (typeof name !== 'string' || !KINDS[kind].test(plain(name))) throw new Error(`Unexpected file name: ${name}`);
  return path.join(folder, name);
}

export function checkDownloadUrl(url, hosts = DOWNLOAD_HOSTS) {
  const { protocol, hostname } = new URL(url);
  if (protocol !== 'https:' || !hosts.test(hostname)) throw new Error(`Downloads from ${hostname} are not allowed.`);
  return url;
}

/** Which project each file came from: { "source:project": { file, title, version, folder? } }. No folder means mods. */
export async function readRecord(instance) {
  const record = await readJson(recordFile(instance), {});
  // Before CurseForge support, every key was a bare Modrinth id.
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key.includes(':') ? key : `modrinth:${key}`, value]));
}
export const writeRecord = (instance, record) => writeJson(recordFile(instance), record);
const kindOf = (entry) => entry.folder ?? 'mods';

/** Files whose authors only allow downloading them by hand from the website. */
export const listManual = (instance) => readJson(manualFile(instance), []);
export async function addManual(instance, files) {
  const list = await listManual(instance);
  for (const f of files) {
    if (!FILE.test(f.name)) throw new Error(`Unexpected file name: ${f.name}`);
    if (!list.some((m) => m.name === f.name)) list.push({ name: f.name, title: f.title, version: f.version, folder: f.folder, sha1: f.sha1, size: f.size, page: f.page, key: `curseforge:${f.project}` });
  }
  await writeJson(manualFile(instance), list);
}

/** Look for hand-downloaded files, and copy in those that match exactly. */
export async function collectManual(instance, downloads) {
  const list = await listManual(instance), left = [], found = [];
  const record = await readRecord(instance);
  for (const item of list) {
    if (!FILE.test(item.name)) throw new Error(`Unexpected file name: ${item.name}`);
    const from = path.join(downloads, item.name);
    if (!(await isValid(from, item))) { left.push(item); continue; }
    const to = safeJoin(instance.gameDir, item.folder, item.name);
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.copyFile(from, to);
    await replaceRecorded(instance, record, item.key, { file: item.name, title: item.title, version: item.version, folder: item.folder });
    found.push(item.title);
  }
  await writeRecord(instance, record);
  await writeJson(manualFile(instance), left);
  return { found, left: left.length };
}

/** Point a record at its new file and remove the file it replaces. */
async function replaceRecorded(instance, record, key, entry) {
  const old = record[key];
  if (old && old.file !== entry.file && KINDS[kindOf(old)]?.test(old.file)) for (const n of [old.file, `${old.file}.disabled`]) await fs.rm(contentPath(instance, kindOf(old), n), { force: true });
  record[key] = entry;
}

/** Install a mod, resource pack or shader pack, plus the mods it requires. */
export async function installContent(instance, sourceName, source, projectId, kind = 'mods', { checkUrl = checkDownloadUrl } = {}) {
  contentDir(instance, kind);
  const record = await readRecord(instance);
  const added = [], manual = [], seen = new Set();
  const visit = async ({ project, id }) => {
    if (seen.has(project ?? id)) return;
    seen.add(project ?? id);
    if (project && project !== projectId && record[`${sourceName}:${project}`]) return;
    const file = id ? await source.file(project, id) : await source.latest(instance, project, project === projectId ? kind : 'mods');
    if (!file) throw new Error(`No file of this project (or one it needs) fits Minecraft ${instance.game}.`);
    const folder = project === projectId ? kind : 'mods', target = contentPath(instance, folder, file.name);
    seen.add(file.project);
    for (const need of file.requires) await visit(need);
    if (!file.url) { manual.push({ ...file, folder }); return; }
    await download({ url: checkUrl(file.url), file: target, sha1: file.sha1, sha512: file.sha512, size: file.size });
    await replaceRecorded(instance, record, `${sourceName}:${file.project}`, { file: file.name, title: file.title, version: file.version, folder });
    await writeRecord(instance, record);
    added.push(file.title);
  };
  await visit({ project: projectId });
  if (manual.length) await addManual(instance, manual);
  return { added, manual: manual.map((f) => f.title) };
}

export async function listContent(instance, kind = 'mods') {
  const folder = contentDir(instance, kind);
  const names = (await fs.readdir(folder).catch(() => [])).filter((n) => KINDS[kind].test(plain(n)));
  const byFile = new Map(Object.entries(await readRecord(instance)).filter(([, m]) => kindOf(m) === kind).map(([key, m]) => [m.file, { key, ...m }]));
  return names.map((name) => {
    const base = plain(name), known = byFile.get(base);
    return { file: name, enabled: name === base, key: known?.key, title: known?.title ?? base.replace(/\.(jar|zip)$/i, ''), version: known?.version };
  }).sort((a, b) => a.title.localeCompare(b.title));
}

export async function setEnabled(instance, kind, name, enabled) {
  const from = contentPath(instance, kind, name), base = plain(name), to = enabled ? base : `${base}.disabled`;
  if (name !== to) await fs.rename(from, contentPath(instance, kind, to));
}

export async function forgetContent(instance, kind, name) {
  const record = await readRecord(instance);
  for (const [key, m] of Object.entries(record)) if (kindOf(m) === kind && m.file === plain(name)) delete record[key];
  await writeRecord(instance, record);
}

/** Copy the player's own files in. Returns the names that were added. */
export async function addFiles(instance, kind, files) {
  const folder = contentDir(instance, kind), names = files.map((f) => path.basename(f));
  for (const name of names) if (!KINDS[kind].test(name)) throw new Error(`${name} is not the right type of file.`);
  await fs.mkdir(folder, { recursive: true });
  for (const [i, file] of files.entries()) await fs.copyFile(file, contentPath(instance, kind, names[i]));
  return names;
}

/** Newer versions of what is installed and switched on: [{ key, title, from, to }]. */
export async function findUpdates(instance, kind, sources) {
  const known = (await listContent(instance, kind)).filter((m) => m.key && m.enabled && sources[m.key.split(':')[0]]);
  const updates = [];
  await pool(known, 8, async (m) => {
    const [name, project] = m.key.split(':');
    const next = await sources[name].newer(instance, project, m.file, kind).catch((e) => { if (e.status === 404) return null; throw e; });
    if (next) updates.push({ key: m.key, title: m.title, from: m.version ?? m.file, to: next.version });
  });
  return updates.sort((a, b) => a.title.localeCompare(b.title));
}
