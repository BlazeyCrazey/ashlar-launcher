import path from 'node:path';
import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import yazl from 'yazl';
import { safeJoin } from './store.js';
import { readNbt } from './nbt.js';

/** One name directly inside a folder: no separators, no drive or stream colons, no dot names. */
export function child(folder, name) {
  if (typeof name !== 'string' || !name || /[\\/:\0]/.test(name) || /^\.+$/.test(name)) throw new Error('Unexpected file name.');
  return safeJoin(folder, name);
}

/** All files below a folder as forward-slash paths. Links are left out. */
export async function walk(folder, base = '') {
  const out = [];
  for (const entry of await fs.readdir(path.join(folder, base), { withFileTypes: true }).catch(() => [])) {
    const name = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...await walk(folder, name)); else if (entry.isFile()) out.push(name);
  }
  return out;
}

/** Write a zip from [{ file | text, as }], through a temporary file. */
export async function writeZip(target, entries) {
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temp = `${target}.part`, zip = new yazl.ZipFile();
  try {
    const written = pipeline(zip.outputStream, createWriteStream(temp));
    const failed = new Promise((_, reject) => zip.on('error', reject));
    for (const e of entries) if (e.file) zip.addFile(e.file, e.as); else zip.addBuffer(Buffer.from(e.text), e.as);
    zip.end();
    await Promise.race([written, failed]);
    await fs.rename(temp, target);
  } finally { await fs.rm(temp, { force: true }); }
}

const MODES = ['Survival', 'Creative', 'Adventure', 'Spectator'];
const saves = (instance) => path.join(instance.gameDir, 'saves');
export const worldPath = (instance, name) => child(saves(instance), name);

export async function listWorlds(instance) {
  const worlds = [];
  for (const entry of await fs.readdir(saves(instance), { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    const folder = path.join(saves(instance), entry.name);
    const level = await fs.readFile(path.join(folder, 'level.dat')).catch(() => null);
    if (!level) continue;
    let info = {};
    try { info = readNbt(level).Data ?? {}; } catch { /* a damaged world can still be backed up or removed */ }
    const icon = await fs.access(path.join(folder, 'icon.png')).then(() => true, () => false);
    worlds.push({ folder: entry.name, name: info.LevelName || entry.name, mode: info.hardcore ? 'Hardcore' : MODES[info.GameType] ?? null, version: info.Version?.Name ?? null, played: info.LastPlayed || (await fs.stat(folder)).mtimeMs, icon });
  }
  return worlds.sort((a, b) => b.played - a.played);
}

export async function backupWorld(instance, name) {
  const folder = worldPath(instance, name);
  const files = (await walk(folder)).filter((f) => f !== 'session.lock');
  if (!files.length) throw new Error('This world has no files.');
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const target = path.join(path.dirname(instance.gameDir), 'backups', `${name}-${stamp}.zip`);
  await writeZip(target, files.map((f) => ({ file: path.join(folder, f), as: `${name}/${f}` })));
  return target;
}

const shots = (instance) => path.join(instance.gameDir, 'screenshots');
export const screenshotPath = (instance, name) => { if (!/\.png$/i.test(name)) throw new Error('Unexpected file name.'); return child(shots(instance), name); };
export async function listScreenshots(instance) {
  const names = (await fs.readdir(shots(instance)).catch(() => [])).filter((n) => /\.png$/i.test(n));
  const all = await Promise.all(names.map(async (name) => ({ name, taken: (await fs.stat(path.join(shots(instance), name))).mtimeMs })));
  return all.sort((a, b) => b.taken - a.taken);
}

/** The newest crash report written after a given time, or null. */
export async function newestCrash(instance, since) {
  const folder = path.join(instance.gameDir, 'crash-reports');
  let newest = null;
  for (const name of await fs.readdir(folder).catch(() => [])) {
    const { mtimeMs } = await fs.stat(path.join(folder, name));
    if (name.endsWith('.txt') && mtimeMs >= since && mtimeMs > (newest?.time ?? 0)) newest = { file: path.join(folder, name), time: mtimeMs };
  }
  return newest?.file ?? null;
}
