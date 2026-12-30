import path from 'node:path';
import fs from 'node:fs/promises';
import { getJson, downloadAll } from './http.js';
import { readJson, writeJson, safeJoin } from './store.js';
import { exists } from './versions.js';

const INDEX = 'https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json';

function platformKey() {
  if (process.platform === 'win32') return { x64: 'windows-x64', ia32: 'windows-x86', arm64: 'windows-arm64' }[process.arch];
  if (process.platform === 'darwin') return process.arch === 'arm64' ? 'mac-os-arm64' : 'mac-os';
  return process.arch === 'ia32' ? 'linux-i386' : 'linux';
}
const EXECUTABLE = { win32: 'bin/javaw.exe', darwin: 'jre.bundle/Contents/Home/bin/java', linux: 'bin/java' }[process.platform];

/** Install Mojang's own Java build for this version, and return the path of its executable. */
export async function ensureJava(dirs, component = 'jre-legacy', options = {}) {
  const root = path.join(dirs.runtimes, component);
  const marker = path.join(root, '.ashlar.json');
  const java = path.join(root, EXECUTABLE);
  const installed = await readJson(marker, null);
  let entry;
  try {
    entry = (await getJson(INDEX, { signal: options.signal }))[platformKey()]?.[component]?.[0];
  } catch (e) {
    if (installed && (await exists(java))) return java; // offline, but already installed
    throw e;
  }
  if (!entry) throw new Error(`Mojang does not offer Java "${component}" for this computer.`);
  if (installed?.sha1 === entry.manifest.sha1 && (await exists(java))) return java;

  const { files } = await getJson(entry.manifest.url, { signal: options.signal });
  const downloads = [];
  for (const [name, item] of Object.entries(files)) {
    const file = safeJoin(root, name);
    if (item.type === 'directory') await fs.mkdir(file, { recursive: true });
    else if (item.type === 'file') downloads.push({ file, ...item.downloads.raw, executable: item.executable });
  }
  await downloadAll(downloads, options);
  if (process.platform !== 'win32') {
    for (const f of downloads) if (f.executable) await fs.chmod(f.file, 0o755);
    for (const [name, item] of Object.entries(files)) {
      if (item.type !== 'link') continue;
      const file = safeJoin(root, name);
      safeJoin(root, path.dirname(name), item.target);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.symlink(item.target, file).catch((e) => { if (e.code !== 'EEXIST') throw e; });
    }
  }
  await writeJson(marker, { sha1: entry.manifest.sha1, version: entry.version.name });
  return java;
}

/** The console build of Java, used for mod loader installers. */
export const consoleJava = (java) => java.replace(/javaw\.exe$/, 'java.exe');
