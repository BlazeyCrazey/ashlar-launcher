import path from 'node:path';
import fs from 'node:fs/promises';
import { getJson, download } from './http.js';
import { readJson, writeJson } from './store.js';
import { allowed, currentPlatform } from './rules.js';

const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
let cached;

/** Mojang's version list. Falls back to the last saved copy when offline. */
export async function getManifest(dirs) {
  if (cached && Date.now() - cached.at < 600_000) return cached.data;
  const file = path.join(dirs.cache, 'version_manifest.json');
  let data;
  try {
    data = await getJson(MANIFEST, { retries: 1, timeout: 15_000 });
    await writeJson(file, data);
  } catch (e) {
    data = await readJson(file, null);
    if (!data) throw e;
  }
  cached = { at: Date.now(), data };
  return data;
}

export const versionFile = (dirs, id, ext = 'json') => path.join(dirs.versions, id, `${id}.${ext}`);

export async function getVanilla(dirs, id) {
  const file = versionFile(dirs, id);
  const entry = (await getManifest(dirs)).versions.find((v) => v.id === id);
  if (!entry) throw new Error(`Minecraft ${id} is not in Mojang's version list.`);
  await download({ url: entry.url, file, sha1: entry.sha1 });
  return readJson(file);
}

/** Read an installed version and merge it with the version it is based on. */
export async function resolveVersion(dirs, id) {
  const child = await readJson(versionFile(dirs, id));
  if (!child.inheritsFrom) return { ...child, jarId: child.id };
  return mergeVersions(await resolveVersion(dirs, child.inheritsFrom), child);
}

/** group:artifact plus classifier: two entries with the same key are versions of one library. */
export function libraryKey(name) {
  const [coords, ext = 'jar'] = name.split('@');
  const [group, artifact, , classifier = ''] = coords.split(':');
  return [group, artifact, classifier, ext].join(':');
}

export function mergeVersions(parent, child) {
  const replaced = new Set(child.libraries?.map((l) => libraryKey(l.name)));
  const merged = { ...parent, ...child, jarId: parent.jarId };
  merged.libraries = [...(child.libraries ?? []), ...(parent.libraries ?? []).filter((l) => !replaced.has(libraryKey(l.name)))];
  if (parent.arguments || child.arguments) {
    merged.arguments = { ...parent.arguments };
    for (const [key, list] of Object.entries(child.arguments ?? {})) merged.arguments[key] = [...(parent.arguments?.[key] ?? []), ...list];
  }
  return merged;
}

export function mavenPath(name) {
  const [coords, ext = 'jar'] = name.split('@');
  const [group, artifact, version, classifier] = coords.split(':');
  return `${group.replaceAll('.', '/')}/${artifact}/${version}/${artifact}-${version}${classifier ? `-${classifier}` : ''}.${ext}`;
}

/** Files to download, classpath entries and old-style native archives for this computer. */
export function librariesFor(version, dirs, platform = currentPlatform()) {
  const files = [], classpath = [], natives = [];
  for (const lib of version.libraries ?? []) {
    if (!allowed(lib.rules, {}, platform) || lib.clientreq === false) continue;
    const classifier = lib.natives?.[platform.name]?.replace('${arch}', platform.arch === 'x86' ? '32' : '64');
    const artifact = lib.downloads?.artifact;
    if (artifact || !lib.downloads) {
      // A library with only "natives" and no downloads block has no main jar.
      if (artifact || !lib.natives) {
        const relative = artifact?.path ?? mavenPath(lib.name);
        const file = path.join(dirs.libraries, relative);
        const url = artifact ? artifact.url : new URL(relative, lib.url ?? 'https://libraries.minecraft.net/').href;
        files.push({ file, url, sha1: artifact?.sha1 ?? lib.sha1, size: artifact?.size ?? lib.size });
        classpath.push(file);
      }
    }
    const native = classifier && lib.downloads?.classifiers?.[classifier];
    if (native) {
      const file = path.join(dirs.libraries, native.path ?? mavenPath(`${lib.name}:${classifier}`));
      files.push({ file, url: native.url, sha1: native.sha1, size: native.size });
      natives.push(file);
    }
  }
  return { files, classpath: [...new Set(classpath)], natives };
}

export const exists = (file) => fs.access(file).then(() => true, () => false);
