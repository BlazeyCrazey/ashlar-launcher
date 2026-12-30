import path from 'node:path';
import fs from 'node:fs/promises';
import { hashFile } from './http.js';
import { walk, writeZip } from './files.js';

const LOADER_KEY = { fabric: 'fabric-loader', quilt: 'quilt-loader', forge: 'forge', neoforge: 'neoforge' };
const HOSTED = /^(mods|resourcepacks|shaderpacks)\/[^/]+\.(jar|zip)$/i;
// Worlds, logs, caches and anything that could hold account data stay out of a shared pack.
const SHARED = /^(mods|resourcepacks|shaderpacks|config|defaultconfigs|kubejs|scripts)\/|^(options|optionsshaders|optionsof)\.txt$/i;

/** Write the instance as a .mrpack. Files that Modrinth hosts are linked; the rest are packed in. */
export async function exportPack(instance, target, modrinth) {
  const files = (await walk(instance.gameDir)).filter((f) => SHARED.test(f) && !f.endsWith('.disabled'));
  const hashes = new Map();
  for (const f of files) if (HOSTED.test(f)) hashes.set(f, await hashFile(path.join(instance.gameDir, f)));
  const hosted = await modrinth.byHash([...new Set(hashes.values())]);
  const linked = [], packed = [];
  for (const f of files) {
    const match = hosted[hashes.get(f)];
    if (match) linked.push({ path: f, hashes: { sha1: match.hashes.sha1, sha512: match.hashes.sha512 }, env: { client: 'required', server: 'unsupported' }, downloads: [match.url], fileSize: match.size });
    else packed.push({ file: path.join(instance.gameDir, f), as: `overrides/${f}` });
  }
  const index = {
    formatVersion: 1, game: 'minecraft', versionId: '1.0.0', name: instance.name, files: linked,
    dependencies: { minecraft: instance.game, ...(LOADER_KEY[instance.loader] && { [LOADER_KEY[instance.loader]]: instance.loaderVersion }) },
  };
  await fs.mkdir(path.dirname(target), { recursive: true });
  await writeZip(target, [{ text: JSON.stringify(index, null, 2), as: 'modrinth.index.json' }, ...packed]);
  return { linked: linked.length, packed: packed.length };
}
