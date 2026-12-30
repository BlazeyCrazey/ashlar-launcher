import path from 'node:path';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { getJson, getText, download } from './http.js';
import { writeJson } from './store.js';
import { exists, versionFile } from './versions.js';
import { consoleJava } from './java.js';

export const LOADERS = { vanilla: 'Vanilla', fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };
const META = { fabric: 'https://meta.fabricmc.net/v2', quilt: 'https://meta.quiltmc.org/v3' };
const FORGE = 'https://maven.minecraftforge.net/net/minecraftforge/forge';
const NEOFORGE = 'https://maven.neoforged.net';

const compare = (a, b) => a.localeCompare(b, 'en', { numeric: true });

/** The part of a NeoForge version that names the game version: 1.21.4 is 21.4, 26.4.1 is 26.4.1, 26.4 is 26.4.0. */
export function neoForgePrefix(game) {
  const parts = game.split('.');
  if (!parts.every((p) => /^\d+$/.test(p))) return null;
  if (parts[0] === '1') return Number(parts[1]) >= 21 || game === '1.20.2' || /^1\.20\.[3-6]$/.test(game) ? `${parts[1]}.${parts[2] ?? 0}.` : null;
  return `${parts[0]}.${parts[1] ?? 0}.${parts[2] ?? 0}.`;
}

/** Forge's installer can only run unattended from Minecraft 1.13 on. */
export function forgeSupported(game) {
  const [major, minor = 0] = game.split('.').map(Number);
  return major > 1 || (major === 1 && minor >= 13);
}

/** Loader versions for a game version, newest first: [{ version, stable }]. */
export async function listLoaderVersions(loader, game) {
  if (META[loader]) {
    try {
      const list = await getJson(`${META[loader]}/versions/loader/${encodeURIComponent(game)}`);
      return list.map(({ loader: l }) => ({ version: l.version, stable: l.stable ?? !/alpha|beta|pre|rc/i.test(l.version) }));
    } catch (e) {
      if (e.status === 404 || e.status === 400) return [];
      throw e;
    }
  }
  if (loader === 'forge') {
    if (!forgeSupported(game)) return [];
    const [xml, promos] = await Promise.all([
      getText(`${FORGE}/maven-metadata.xml`),
      getJson('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json'),
    ]);
    const recommended = promos.promos[`${game}-recommended`];
    return [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1])
      .filter((v) => v.startsWith(`${game}-`)).map((v) => v.slice(game.length + 1)).sort(compare).reverse()
      .map((version) => ({ version, stable: version === recommended }));
  }
  if (loader === 'neoforge') {
    const prefix = neoForgePrefix(game);
    if (!prefix) return [];
    const { versions } = await getJson(`${NEOFORGE}/api/maven/versions/releases/net/neoforged/neoforge`);
    return versions.filter((v) => v.startsWith(prefix)).sort(compare).reverse().map((version) => ({ version, stable: !/alpha|beta/.test(version) }));
  }
  return [];
}

export const pickLoader = (list) => (list.find((v) => v.stable) ?? list[0])?.version;

function run(command, args, cwd, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, windowsHide: true, signal });
    let output = '';
    const keep = (chunk) => { output = (output + chunk).slice(-4000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`The mod loader installer failed (code ${code}).\n${output.trim()}`))));
  });
}

/** Install a loader and return the version id to launch. The vanilla version and Java must be installed first. */
export async function installLoader(dirs, { loader, game, version, java, signal }) {
  if (loader === 'vanilla') return game;
  if (META[loader]) {
    const id = `${loader}-loader-${version}-${game}`;
    if (!(await exists(versionFile(dirs, id)))) {
      const profile = await getJson(`${META[loader]}/versions/loader/${encodeURIComponent(game)}/${encodeURIComponent(version)}/profile/json`, { signal });
      await writeJson(versionFile(dirs, id), { ...profile, id });
    }
    return id;
  }
  const marker = path.join(dirs.cache, 'loaders', `${loader}-${game}-${version}.txt`);
  if (await exists(marker)) {
    const id = await fs.readFile(marker, 'utf8');
    if (await exists(versionFile(dirs, id))) return id;
  }
  const url = loader === 'forge'
    ? `${FORGE}/${game}-${version}/forge-${game}-${version}-installer.jar`
    : `${NEOFORGE}/releases/net/neoforged/neoforge/${version}/neoforge-${version}-installer.jar`;
  const installer = path.join(dirs.cache, 'installers', path.basename(url));
  const sha1 = (await getText(`${url}.sha1`, { signal })).trim();
  await download({ url, file: installer, sha1, signal });

  // The installers refuse to run in a folder that no launcher has used.
  const profiles = path.join(dirs.root, 'launcher_profiles.json');
  if (!(await exists(profiles))) await writeJson(profiles, { profiles: {} });
  await run(consoleJava(java), ['-jar', installer, '--installClient', dirs.root], path.dirname(installer), signal);

  const names = await fs.readdir(dirs.versions);
  const id = names.find((n) => (loader === 'forge' ? n === `${game}-forge-${version}` : n === `neoforge-${version}`))
    ?? names.find((n) => n.includes(loader) && n.endsWith(version));
  if (!id) throw new Error(`The ${LOADERS[loader]} installer finished, but its version was not found.`);
  await fs.mkdir(path.dirname(marker), { recursive: true });
  await fs.writeFile(marker, id);
  return id;
}
