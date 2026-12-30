import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { VERSION } from './version.js';

export const USER_AGENT = `AshlarLauncher/${VERSION}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** fetch with a timeout and retries for network errors, 429 and 5xx. */
export async function request(url, { retries = 3, timeout = 60_000, headers, signal, ...options } = {}) {
  for (let attempt = 0; ; attempt++) {
    let response, error;
    try {
      const signals = [AbortSignal.timeout(timeout), ...(signal ? [signal] : [])];
      response = await fetch(url, { ...options, headers: { 'User-Agent': USER_AGENT, ...headers }, signal: AbortSignal.any(signals) });
      if (response.ok) return response;
      if (response.status !== 429 && response.status < 500) throw httpError(url, response);
    } catch (e) {
      if (signal?.aborted || e.status) throw e;
      error = e;
    }
    if (attempt >= retries) throw error ? new Error(`Could not reach ${new URL(url).host}: ${error.message}`) : httpError(url, response);
    await sleep(400 * 2 ** attempt);
  }
}

function httpError(url, response) {
  return Object.assign(new Error(`${new URL(url).host} answered ${response.status} for ${url}`), { status: response.status });
}

export const getJson = async (url, options) => (await request(url, options)).json();
export const getText = async (url, options) => (await request(url, options)).text();

export async function hashFile(file, algorithm = 'sha1') {
  const hash = createHash(algorithm);
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** True when the file exists and matches the expected hash (or size, or just exists when neither is known). */
export async function isValid(file, { sha1, sha512, size } = {}) {
  try {
    const stat = await fs.stat(file);
    if (size != null && stat.size !== size) return false;
    if (sha512) return (await hashFile(file, 'sha512')) === sha512;
    if (sha1) return (await hashFile(file)) === sha1;
    return stat.size > 0;
  } catch { return false; }
}

/** Download to a temporary file, verify it, then move it into place. */
export async function download({ url, file, sha1, sha512, size, signal }) {
  if (await isValid(file, { sha1, sha512, size })) return false;
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.part`;
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await request(url, { signal, timeout: 300_000 });
        await fs.writeFile(temp, Buffer.from(await response.arrayBuffer()));
        if (!(await isValid(temp, { sha1, sha512, size }))) throw new Error(`Downloaded file failed its integrity check: ${path.basename(file)}`);
        break;
      } catch (e) {
        if (signal?.aborted || e.status || attempt >= 2) throw e;
      }
    }
    await fs.rename(temp, file);
    return true;
  } finally {
    await fs.rm(temp, { force: true });
  }
}

/** Run a worker over items with limited concurrency. After an error it starts nothing new, waits for running work, then throws. */
export async function pool(items, limit, worker) {
  let next = 0, failure;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (!failure && next < items.length) {
      try { await worker(items[next++]); } catch (e) { failure ??= { error: e }; }
    }
  }));
  if (failure) throw failure.error;
}

export async function downloadAll(files, { onProgress, signal, limit = 24 } = {}) {
  // Two entries for one path would race each other on Windows.
  const unique = [...new Map(files.map((f) => [f.file, f])).values()];
  let done = 0;
  onProgress?.(0, unique.length);
  await pool(unique, limit, async (f) => {
    signal?.throwIfAborted();
    await download({ ...f, signal });
    onProgress?.(++done, unique.length);
  });
}
