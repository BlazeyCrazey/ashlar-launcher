import path from 'node:path';
import fs from 'node:fs/promises';
import { download, downloadAll } from './http.js';
import { safeJoin } from './store.js';
import { createInstance } from './instances.js';
import { neoForgePrefix, forgeSupported } from './loaders.js';
import { KINDS, addManual, checkDownloadUrl, writeRecord } from './mods.js';
import { eachEntry, readEntry, writeEntry } from './zip.js';

// The hosts that Modrinth's pack format allows.
const MRPACK_HOSTS = /^(cdn\.modrinth\.com|github\.com|raw\.githubusercontent\.com|gitlab\.com)$/;
const MRPACK_LOADERS = { 'fabric-loader': 'fabric', 'quilt-loader': 'quilt', forge: 'forge', neoforge: 'neoforge' };

/** Join a path from a pack to the game folder. Colons would reach drives or hidden streams on Windows. */
export function packPath(gameDir, name) {
  if (!name || /[:\0]/.test(name)) throw new Error(`Unsafe path in modpack: ${name}`);
  const target = safeJoin(gameDir, name);
  if (target === path.resolve(gameDir)) throw new Error(`Unsafe path in modpack: ${name}`);
  return target;
}

export function readModrinthIndex(index) {
  if (index.formatVersion !== 1 || index.game !== 'minecraft') throw new Error('This modpack uses a format that is not supported.');
  const [key, loader] = Object.entries(MRPACK_LOADERS).find(([k]) => index.dependencies[k]) ?? [];
  return { name: index.name, version: index.versionId, game: index.dependencies.minecraft, loader: loader ?? 'vanilla', loaderVersion: key ? index.dependencies[key] : null, overrides: ['overrides/', 'client-overrides/'] };
}

export function readCurseForgeManifest(manifest) {
  if (manifest.manifestType !== 'minecraftModpack' || manifest.manifestVersion !== 1) throw new Error('This modpack uses a format that is not supported.');
  const { version: game, modLoaders = [] } = manifest.minecraft;
  const id = (modLoaders.find((l) => l.primary) ?? modLoaders[0])?.id;
  const [, loader, loaderVersion] = id?.match(/^(forge|neoforge|fabric|quilt)-(.+)$/) ?? [];
  if (id && !loader) throw new Error(`This modpack needs an unknown mod loader: ${id}`);
  return { name: manifest.name, version: manifest.version, game, loader: loader ?? 'vanilla', loaderVersion: loaderVersion ?? null, overrides: [`${(manifest.overrides ?? 'overrides').replace(/\/+$/, '')}/`] };
}

/** Create an instance from a .mrpack file or a CurseForge .zip file. */
export async function importPack(dirs, archive, { sources, name, pack, onStatus = () => {}, signal, checkUrl = checkDownloadUrl } = {}) {
  onStatus({ step: 'Reading modpack' });
  const modrinthText = await readEntry(archive, 'modrinth.index.json');
  const curseText = modrinthText ? null : await readEntry(archive, 'manifest.json');
  if (!modrinthText && !curseText) throw new Error('This is not a Modrinth or CurseForge modpack.');
  const data = JSON.parse(modrinthText ?? curseText);
  const info = modrinthText ? readModrinthIndex(data) : readCurseForgeManifest(data);
  if (info.loader === 'forge' && !forgeSupported(info.game)) throw new Error(`This modpack needs Forge for Minecraft ${info.game}. Ashlar supports Forge from 1.13 on.`);
  if (info.loader === 'neoforge' && !neoForgePrefix(info.game)) throw new Error(`NeoForge for Minecraft ${info.game} is not supported.`);

  const track = (step) => ({ signal, onProgress: (done, total) => onStatus({ step, done, total }) });
  const record = {};
  let files = [], manual = [];
  if (modrinthText) {
    const chosen = data.files.filter((f) => f.env?.client !== 'unsupported');
    files = chosen.map((f) => ({ path: f.path, url: checkUrl(f.downloads[0], MRPACK_HOSTS), sha1: f.hashes.sha1, sha512: f.hashes.sha512, size: f.fileSize }));
    const projects = new Map(files.map((f) => [f.path, f.url.match(/^https:\/\/cdn\.modrinth\.com\/data\/([^/]+)\//)?.[1]]));
    const titles = await sources.modrinth.titles([...new Set([...projects.values()].filter(Boolean))]).catch(() => ({})); // names are only for show
    for (const [file, project] of projects) {
      const [, folder, name] = file.match(/^(mods|resourcepacks|shaderpacks)\/([^/]+)$/) ?? [];
      if (project && folder && KINDS[folder].test(name)) record[`modrinth:${project}`] = { file: name, title: titles[project] ?? name.replace(/\.\w+$/, ''), folder };
    }
  } else {
    if (!sources.curseforge) throw new Error('Add a CurseForge API key first. CurseForge modpacks only list file numbers, which need the key to look up.');
    onStatus({ step: 'Looking up mods' });
    const found = await sources.curseforge.files(data.files);
    manual = found.filter((f) => !f.url);
    files = found.filter((f) => f.url).map((f) => ({ path: `${f.folder}/${f.name}`, url: checkUrl(f.url), sha1: f.sha1, size: f.size }));
    for (const f of found) if (f.url) record[`curseforge:${f.project}`] = { file: f.name, title: f.title, version: f.version, folder: f.folder };
  }

  return createInstance(dirs, { name: name || info.name, game: info.game, loader: info.loader, loaderVersion: info.loaderVersion, pack: { ...pack, name: info.name, version: info.version } }, async (instance) => {
    await downloadAll(files.map(({ path: p, ...f }) => ({ ...f, file: packPath(instance.gameDir, p) })), track('Downloading mods'));
    onStatus({ step: 'Copying settings' });
    for (const prefix of info.overrides) await eachEntry(archive, (entry) => {
      signal?.throwIfAborted();
      if (!entry.fileName.startsWith(prefix)) return null;
      const target = packPath(instance.gameDir, entry.fileName.slice(prefix.length));
      return (stream) => writeEntry(stream, target);
    });
    await writeRecord(instance, record);
    if (manual.length) await addManual(instance, manual);
  });
}

/** Download one version of a modpack and create an instance from it. */
export async function installPack(dirs, { sourceName, project, versionId, ...options }) {
  const { sources, signal, onStatus = () => {}, checkUrl = checkDownloadUrl } = options;
  const version = (await sources[sourceName].packVersions(project)).find((v) => v.id === versionId);
  if (!version) throw new Error('That version of the modpack is no longer available.');
  if (!version.url) throw new Error('This author only allows downloads from the CurseForge website. Download the modpack there, then use Import file.');
  onStatus({ step: 'Downloading modpack' });
  const archive = path.join(dirs.cache, 'packs', `${sourceName}-${versionId.replace(/\W/g, '')}.zip`);
  await download({ url: checkUrl(version.url), file: archive, sha1: version.sha1, size: version.size, signal });
  try { return await importPack(dirs, archive, { ...options, pack: { source: sourceName, project, versionId } }); } finally { await fs.rm(archive, { force: true }); }
}
