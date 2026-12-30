import path from 'node:path';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { readJson, writeJson } from './store.js';
import { LOADERS } from './loaders.js';

const ID = /^[a-z0-9-]{1,80}$/;
const folder = (dirs, id) => {
  if (!ID.test(id)) throw new Error('Unknown instance.');
  return path.join(dirs.instances, id);
};
const withPaths = (dirs, data) => ({ ...data, gameDir: path.join(folder(dirs, data.id), 'minecraft') });
const clean = (name) => {
  const text = String(name ?? '').trim().slice(0, 60);
  if (!text) throw new Error('Give the instance a name.');
  return text;
};
const memory = (value) => {
  const mb = Math.round(Number(value));
  if (!(mb >= 512 && mb <= 65536)) throw new Error('Memory must be between 512 and 65536 MB.');
  return mb;
};

export async function listInstances(dirs) {
  const names = await fs.readdir(dirs.instances).catch(() => []);
  const all = await Promise.all(names.filter((n) => ID.test(n)).map((n) => readJson(path.join(dirs.instances, n, 'instance.json'), null).catch(() => null)));
  return all.filter(Boolean).map((i) => withPaths(dirs, i)).sort((a, b) => (b.lastPlayed ?? b.created) - (a.lastPlayed ?? a.created));
}

export async function getInstance(dirs, id) {
  return withPaths(dirs, await readJson(path.join(folder(dirs, id), 'instance.json')));
}

/** Create an instance. It only becomes visible once `prepare` has filled its folder; if that fails, the folder is removed. */
export async function createInstance(dirs, { name, game, loader = 'vanilla', loaderVersion = null, memoryMb = 4096, pack }, prepare) {
  if (!LOADERS[loader]) throw new Error('Unknown mod loader.');
  if (loader !== 'vanilla' && !loaderVersion) throw new Error(`${LOADERS[loader]} is not available for Minecraft ${game}.`);
  const title = clean(name);
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'instance';
  const data = { id: `${slug}-${randomUUID().slice(0, 8)}`, name: title, game, loader, loaderVersion, memoryMb: memory(memoryMb), created: Date.now(), lastPlayed: null, ...(pack && { pack }) };
  await fs.mkdir(path.join(folder(dirs, data.id), 'minecraft', 'mods'), { recursive: true });
  try { await prepare?.(withPaths(dirs, data)); } catch (e) {
    await fs.rm(folder(dirs, data.id), { recursive: true, force: true, maxRetries: 3 });
    throw e;
  }
  await writeJson(path.join(folder(dirs, data.id), 'instance.json'), data);
  return withPaths(dirs, data);
}

export async function updateInstance(dirs, id, changes) {
  const { gameDir, ...data } = await getInstance(dirs, id);
  if ('name' in changes) data.name = clean(changes.name);
  if ('memoryMb' in changes) data.memoryMb = memory(changes.memoryMb);
  if ('lastPlayed' in changes) data.lastPlayed = changes.lastPlayed;
  await writeJson(path.join(folder(dirs, id), 'instance.json'), data);
  return withPaths(dirs, data);
}

export const instanceFolder = folder;
