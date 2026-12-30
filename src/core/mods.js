import path from 'node:path';
import fs from 'node:fs/promises';
import { download, isValid } from './http.js';
import { readJson, writeJson, safeJoin } from './store.js';

const recordFile = (instance) => path.join(path.dirname(instance.gameDir), 'mods.json');
const manualFile = (instance) => path.join(path.dirname(instance.gameDir), 'manual.json');
const modsDir = (instance) => path.join(instance.gameDir, 'mods');
const JAR = /^[^\\/:*?"<>|]+\.jar(\.disabled)?$/i;
const FILE = /^[^\\/:*?"<>|]+\.(jar|zip)$/i;
const DOWNLOAD_HOSTS = /^(cdn\.modrinth\.com|([a-z0-9-]+\.)?forgecdn\.net)$/;
const checkName = (name, pattern = JAR) => { if (!pattern.test(name)) throw new Error(`Unexpected file name: ${name}`); return name; };

export function checkDownloadUrl(url, hosts = DOWNLOAD_HOSTS) {
  const { protocol, hostname } = new URL(url);
  if (protocol !== 'https:' || !hosts.test(hostname)) throw new Error(`Downloads from ${hostname} are not allowed.`);
  return url;
}

/** Which project each mod file came from: { "source:project": { file, title, version } }. */
export async function readRecord(instance) {
  const record = await readJson(recordFile(instance), {});
  // Before CurseForge support, every key was a bare Modrinth id.
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key.includes(':') ? key : `modrinth:${key}`, value]));
}
export const writeRecord = (instance, record) => writeJson(recordFile(instance), record);

/** Files whose authors only allow downloading them by hand from the website. */
export const listManual = (instance) => readJson(manualFile(instance), []);
export async function addManual(instance, files) {
  const list = await listManual(instance);
  for (const f of files) {
    checkName(f.name, FILE);
    if (!list.some((m) => m.name === f.name)) list.push({ name: f.name, title: f.title, version: f.version, folder: f.folder, sha1: f.sha1, size: f.size, page: f.page, key: `curseforge:${f.project}` });
  }
  await writeJson(manualFile(instance), list);
}

/** Look for hand-downloaded files, and copy in those that match exactly. */
export async function collectManual(instance, downloads) {
  const list = await listManual(instance), left = [], found = [];
  const record = await readRecord(instance);
  for (const item of list) {
    const from = path.join(downloads, checkName(item.name, FILE));
    if (!(await isValid(from, item))) { left.push(item); continue; }
    const to = safeJoin(instance.gameDir, item.folder, item.name);
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.copyFile(from, to);
    if (item.folder === 'mods') record[item.key] = { file: item.name, title: item.title, version: item.version };
    found.push(item.title);
  }
  await writeRecord(instance, record);
  await writeJson(manualFile(instance), left);
  return { found, left: left.length };
}

/** Install a mod and the mods it requires. */
export async function installMod(instance, sourceName, source, projectId, { checkUrl = checkDownloadUrl } = {}) {
  const record = await readRecord(instance);
  const added = [], manual = [], seen = new Set();
  const visit = async ({ project, id }) => {
    if (seen.has(project ?? id)) return;
    seen.add(project ?? id);
    if (project && project !== projectId && record[`${sourceName}:${project}`]) return;
    const file = id ? await source.file(project, id) : await source.latest(instance, project);
    if (!file) throw new Error(`No file of this mod (or one it needs) fits Minecraft ${instance.game}.`);
    checkName(file.name);
    seen.add(file.project);
    for (const need of file.requires) await visit(need);
    if (!file.url) { manual.push(file); return; }
    await download({ url: checkUrl(file.url), file: path.join(modsDir(instance), file.name), sha1: file.sha1, sha512: file.sha512, size: file.size });
    const key = `${sourceName}:${file.project}`, old = record[key]?.file;
    if (old && old !== file.name) for (const n of [old, `${old}.disabled`]) await fs.rm(path.join(modsDir(instance), checkName(n)), { force: true });
    record[key] = { file: file.name, title: file.title, version: file.version };
    await writeRecord(instance, record);
    added.push(file.title);
  };
  await visit({ project: projectId });
  if (manual.length) await addManual(instance, manual);
  return { added, manual: manual.map((f) => f.title) };
}

export async function listMods(instance) {
  const names = (await fs.readdir(modsDir(instance)).catch(() => [])).filter((n) => JAR.test(n));
  const byFile = new Map(Object.entries(await readRecord(instance)).map(([key, m]) => [m.file, { key, ...m }]));
  return names.map((name) => {
    const base = name.replace(/\.disabled$/i, '');
    const known = byFile.get(base);
    return { file: name, enabled: name === base, key: known?.key, title: known?.title ?? base.replace(/\.jar$/i, ''), version: known?.version };
  }).sort((a, b) => a.title.localeCompare(b.title));
}

export async function setModEnabled(instance, name, enabled) {
  const base = checkName(name).replace(/\.disabled$/i, '');
  const target = enabled ? base : `${base}.disabled`;
  if (name !== target) await fs.rename(path.join(modsDir(instance), name), path.join(modsDir(instance), target));
}

export const modPath = (instance, name) => path.join(modsDir(instance), checkName(name));

export async function forgetMod(instance, name) {
  const base = name.replace(/\.disabled$/i, '');
  const record = await readRecord(instance);
  for (const [key, m] of Object.entries(record)) if (m.file === base) delete record[key];
  await writeRecord(instance, record);
}
