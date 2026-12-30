import fs from 'node:fs/promises';
import path from 'node:path';

export async function readJson(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch (e) {
    if (e.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw e;
  }
}

/** Write through a temporary file so a crash cannot leave half a file behind. */
export async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${Math.random().toString(36).slice(2)}.tmp`;
  await fs.writeFile(temp, JSON.stringify(value, null, 2));
  await fs.rename(temp, file);
}

/** Join and refuse any result outside the root. */
export function safeJoin(root, ...parts) {
  const base = path.resolve(root);
  const full = path.resolve(base, ...parts);
  if (full !== base && !full.startsWith(base + path.sep)) throw new Error(`Unsafe path: ${parts.join('/')}`);
  return full;
}

/** Folder layout below the data folder. */
export function layout(root) {
  const at = (...p) => path.join(root, ...p);
  return {
    root, versions: at('versions'), libraries: at('libraries'), assets: at('assets'),
    runtimes: at('runtimes'), instances: at('instances'), cache: at('cache'),
  };
}
