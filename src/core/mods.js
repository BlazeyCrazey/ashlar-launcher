import path from 'node:path';
import fs from 'node:fs/promises';
import { getJson, download } from './http.js';
import { readJson, writeJson } from './store.js';

const API = 'https://api.modrinth.com/v2';
const query = (params) => new URLSearchParams(params).toString();
// Quilt runs Fabric mods too.
const loadersFor = (instance) => (instance.loader === 'quilt' ? ['quilt', 'fabric'] : [instance.loader]);
const recordFile = (instance) => path.join(path.dirname(instance.gameDir), 'mods.json');
const modsDir = (instance) => path.join(instance.gameDir, 'mods');
const JAR = /^[^\\/:*?"<>|]+\.jar(\.disabled)?$/i;
const checkName = (name) => { if (!JAR.test(name)) throw new Error('Unexpected mod file name.'); return name; };

export async function searchMods(instance, text = '', offset = 0) {
  if (instance.loader === 'vanilla') return { hits: [], total: 0 };
  const facets = [['project_type:mod'], [`versions:${instance.game}`], loadersFor(instance).map((l) => `categories:${l}`), ['client_side:required', 'client_side:optional']];
  const result = await getJson(`${API}/search?${query({ query: text, limit: 20, offset, index: text ? 'relevance' : 'downloads', facets: JSON.stringify(facets) })}`);
  return { total: result.total_hits, hits: result.hits.map((h) => ({ id: h.project_id, title: h.title, description: h.description, icon: h.icon_url, author: h.author, downloads: h.downloads })) };
}

async function bestVersion(instance, project) {
  const list = await getJson(`${API}/project/${encodeURIComponent(project)}/version?${query({ loaders: JSON.stringify(loadersFor(instance)), game_versions: JSON.stringify([instance.game]) })}`);
  return list.find((v) => v.version_type === 'release') ?? list[0];
}

/** Install a mod and the mods it requires. Returns the titles that were added. */
export async function installMod(instance, projectId) {
  const record = await readJson(recordFile(instance), {});
  const added = [], seen = new Set();
  const visit = async (project, versionId) => {
    if (seen.has(project ?? versionId)) return;
    seen.add(project ?? versionId);
    if (project && project !== projectId && record[project]) return;
    const version = versionId ? await getJson(`${API}/version/${encodeURIComponent(versionId)}`) : await bestVersion(instance, project);
    if (!version) throw new Error(`No file of this mod (or one it needs) fits Minecraft ${instance.game}.`);
    const file = version.files.find((f) => f.primary) ?? version.files[0];
    const name = checkName(file.filename);
    for (const d of version.dependencies) if (d.dependency_type === 'required') await visit(d.project_id, d.version_id);
    const { title } = await getJson(`${API}/project/${version.project_id}`);
    await download({ url: file.url, file: path.join(modsDir(instance), name), sha512: file.hashes.sha512, size: file.size });
    const old = record[version.project_id]?.file;
    if (old && old !== name) for (const n of [old, `${old}.disabled`]) await fs.rm(path.join(modsDir(instance), checkName(n)), { force: true });
    record[version.project_id] = { file: name, title, version: version.version_number };
    await writeJson(recordFile(instance), record);
    added.push(title);
  };
  await visit(projectId);
  return added;
}

export async function listMods(instance) {
  const names = (await fs.readdir(modsDir(instance)).catch(() => [])).filter((n) => JAR.test(n));
  const byFile = new Map(Object.entries(await readJson(recordFile(instance), {})).map(([id, m]) => [m.file, { id, ...m }]));
  return names.map((name) => {
    const base = name.replace(/\.disabled$/i, '');
    const known = byFile.get(base);
    return { file: name, enabled: name === base, id: known?.id, title: known?.title ?? base.replace(/\.jar$/i, ''), version: known?.version };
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
  const record = await readJson(recordFile(instance), {});
  for (const [id, m] of Object.entries(record)) if (m.file === base) delete record[id];
  await writeJson(recordFile(instance), record);
}
