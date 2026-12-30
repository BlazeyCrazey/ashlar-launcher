import path from 'node:path';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { readJson, writeJson } from './store.js';
import { LOADERS } from './loaders.js';

export const SCENES = ['meadow', 'desert', 'snow', 'nether', 'end', 'cave', 'ocean', 'autumn'];
const ID = /^[a-z0-9-]{1,80}$/;
const folder = (dirs, id) => {
  if (!ID.test(id)) throw new Error('Unknown instance.');
  return path.join(dirs.instances, id);
};
const file = (dirs, id) => path.join(folder(dirs, id), 'instance.json');
const withPaths = (dirs, data) => ({ ...data, gameDir: path.join(folder(dirs, data.id), 'minecraft') });

const line = (value, max) => String(value ?? '').trim().slice(0, max);
const between = (value, min, max, message) => {
  const number = Math.round(Number(value));
  if (!(number >= min && number <= max)) throw new Error(message);
  return number;
};
const size = (value, what) => (value === null || value === '' || value === undefined ? null : between(value, 200, 16384, `The window ${what} must be between 200 and 16384.`));
/** How each field a player may change is checked. */
const FIELDS = {
  name: (v) => { const text = line(v, 60); if (!text) throw new Error('Give the instance a name.'); return text; },
  group: (v) => line(v, 40),
  memoryMb: (v) => between(v, 512, 65536, 'Memory must be between 512 and 65536 MB.'),
  javaOptions: (v) => line(v, 2000),
  width: (v) => size(v, 'width'), height: (v) => size(v, 'height'),
  scene: (v) => { if (!SCENES.includes(v)) throw new Error('Unknown scene.'); return v; },
  seed: (v) => between(v, 0, 2 ** 32 - 1, 'Unknown scene.'),
  lastPlayed: (v) => v, playedMs: (v) => v,
};
const checkLoader = ({ game, loader, loaderVersion }) => {
  if (!Object.hasOwn(LOADERS, loader)) throw new Error('Unknown mod loader.');
  if (!line(game, 60)) throw new Error('Choose a Minecraft version.');
  if (loader !== 'vanilla' && !loaderVersion) throw new Error(`${LOADERS[loader]} is not available for Minecraft ${game}.`);
  return { game, loader, loaderVersion: loader === 'vanilla' ? null : loaderVersion };
};
const newSeed = () => Math.floor(Math.random() * 2 ** 32);
const newId = (name) => `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'instance'}-${randomUUID().slice(0, 8)}`;

export async function listInstances(dirs) {
  const names = await fs.readdir(dirs.instances).catch(() => []);
  const all = await Promise.all(names.filter((n) => ID.test(n)).map((n) => readJson(file(dirs, n), null).catch(() => null)));
  return all.filter(Boolean).map((i) => withPaths(dirs, i)).sort((a, b) => (b.lastPlayed ?? b.created) - (a.lastPlayed ?? a.created));
}

export const getInstance = async (dirs, id) => withPaths(dirs, await readJson(file(dirs, id)));

/** Create an instance. It only becomes visible once `prepare` has filled its folder; if that fails, the folder is removed. */
export async function createInstance(dirs, { name, game, loader = 'vanilla', loaderVersion = null, memoryMb = 4096, pack, ...extra }, prepare) {
  const title = FIELDS.name(name), seed = newSeed();
  const data = { id: newId(title), name: title, ...checkLoader({ game, loader, loaderVersion }), memoryMb: FIELDS.memoryMb(memoryMb), scene: SCENES[seed % SCENES.length], seed, created: Date.now(), lastPlayed: null, playedMs: 0, ...(pack && { pack }) };
  for (const key of ['group', 'javaOptions', 'width', 'height', 'scene']) if (extra[key] !== undefined) data[key] = FIELDS[key](extra[key]);
  await fs.mkdir(path.join(folder(dirs, data.id), 'minecraft', 'mods'), { recursive: true });
  try { await prepare?.(withPaths(dirs, data)); } catch (e) {
    await fs.rm(folder(dirs, data.id), { recursive: true, force: true, maxRetries: 3 });
    throw e;
  }
  await writeJson(file(dirs, data.id), data);
  return withPaths(dirs, data);
}

export async function updateInstance(dirs, id, changes) {
  const { gameDir, ...data } = await getInstance(dirs, id);
  for (const [key, check] of Object.entries(FIELDS)) if (changes[key] !== undefined) data[key] = check(changes[key]);
  if (changes.game !== undefined) Object.assign(data, checkLoader(changes));
  await writeJson(file(dirs, id), data);
  return withPaths(dirs, data);
}

export async function duplicateInstance(dirs, id) {
  const { gameDir, id: _, created, lastPlayed, playedMs, ...source } = await getInstance(dirs, id);
  return createInstance(dirs, { ...source, name: `${source.name.slice(0, 55)} copy` }, async (copy) => {
    await fs.cp(gameDir, copy.gameDir, { recursive: true });
    for (const name of ['mods.json', 'manual.json']) await fs.copyFile(path.join(folder(dirs, id), name), path.join(folder(dirs, copy.id), name)).catch((e) => { if (e.code !== 'ENOENT') throw e; });
  });
}

export const instanceFolder = folder;
