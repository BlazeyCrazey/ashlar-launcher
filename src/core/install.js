import path from 'node:path';
import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import { download, downloadAll } from './http.js';
import { readJson, safeJoin } from './store.js';
import { getVanilla, resolveVersion, librariesFor, versionFile } from './versions.js';
import { ensureJava } from './java.js';
import { installLoader } from './loaders.js';

/** Download everything an instance needs. onStatus gets { step, done, total }. */
export async function installInstance(dirs, instance, { onStatus = () => {}, signal } = {}) {
  const track = (step) => ({ signal, onProgress: (done, total) => onStatus({ step, done, total }) });
  onStatus({ step: 'Reading version' });
  const vanilla = await getVanilla(dirs, instance.game);
  const clientJar = versionFile(dirs, vanilla.id, 'jar');
  await downloadAll([{ file: clientJar, ...pick(vanilla.downloads.client) }], track('Downloading Minecraft'));
  const java = await ensureJava(dirs, vanilla.javaVersion?.component, track('Installing Java'));

  if (instance.loader !== 'vanilla') onStatus({ step: 'Installing mod loader' });
  const versionId = await installLoader(dirs, { loader: instance.loader, game: instance.game, version: instance.loaderVersion, java, signal });
  const version = await resolveVersion(dirs, versionId);

  const libraries = librariesFor(version, dirs);
  // Libraries without a URL are produced by the Forge installer.
  await downloadAll(libraries.files.filter((f) => f.url), track('Downloading libraries'));

  await installAssets(dirs, version, instance, track('Downloading game assets'));
  const log = version.logging?.client;
  let logConfig;
  if (log) {
    logConfig = safeJoin(path.join(dirs.assets, 'log_configs'), log.file.id);
    await download({ file: logConfig, ...pick(log.file), signal });
  }

  const nativesDir = path.join(dirs.versions, versionId, 'natives');
  await fs.mkdir(nativesDir, { recursive: true });
  for (const archive of libraries.natives) await extractNatives(archive, nativesDir);
  onStatus({ step: 'Ready' });
  return { version, versionId, java, nativesDir, logConfig, clientJar, classpath: libraries.classpath };
}

const pick = ({ url, sha1, size }) => ({ url, sha1, size });

async function installAssets(dirs, version, instance, options) {
  const index = version.assetIndex;
  const file = path.join(dirs.assets, 'indexes', `${index.id}.json`);
  await download({ file, ...pick(index), signal: options.signal });
  const { objects, virtual, map_to_resources: toResources } = await readJson(file);
  const entries = Object.entries(objects).map(([name, { hash, size }]) => ({
    name, size, sha1: hash, url: `https://resources.download.minecraft.net/${hash.slice(0, 2)}/${hash}`,
    file: path.join(dirs.assets, 'objects', hash.slice(0, 2), hash),
  }));
  await downloadAll(entries, { ...options, limit: 48 });
  // Before 1.7.3 the game read assets by name rather than by hash.
  const target = toResources ? path.join(instance.gameDir, 'resources') : virtual ? path.join(dirs.assets, 'virtual', index.id) : null;
  if (target) for (const e of entries) {
    const copy = safeJoin(target, e.name);
    await fs.mkdir(path.dirname(copy), { recursive: true });
    await fs.copyFile(e.file, copy);
  }
}

/** Unpack only library files, flat, so an archive cannot write anywhere else. */
export function extractNatives(archive, target) {
  return new Promise((resolve, reject) => {
    yauzl.open(archive, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(error);
      zip.on('error', reject).on('end', resolve).on('entry', (entry) => {
        const name = path.basename(entry.fileName);
        if (!/\.(dll|so|dylib|jnilib)$/i.test(name)) return zip.readEntry();
        zip.openReadStream(entry, (e, stream) => {
          if (e) return reject(e);
          pipeline(stream, createWriteStream(path.join(target, name))).then(() => zip.readEntry(), reject);
        });
      });
      zip.readEntry();
    });
  });
}
