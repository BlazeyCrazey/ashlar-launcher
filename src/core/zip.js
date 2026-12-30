import path from 'node:path';
import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';

/** Go through a zip file. The visitor returns a function to receive an entry's stream, or nothing to skip it. */
export function eachEntry(file, visitor) {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(new Error('This file is not a readable zip archive.'));
      const fail = (e) => { zip.close(); reject(e); };
      zip.on('error', fail).on('end', resolve).on('entry', (entry) => {
        let take;
        try { take = entry.fileName.endsWith('/') ? null : visitor(entry); } catch (e) { return fail(e); }
        if (!take) return zip.readEntry();
        zip.openReadStream(entry, (e, stream) => (e ? fail(e) : Promise.resolve(take(stream)).then(() => zip.readEntry(), fail)));
      });
      zip.readEntry();
    });
  });
}

export async function writeEntry(stream, target) {
  await fs.mkdir(path.dirname(target), { recursive: true });
  await pipeline(stream, createWriteStream(target));
}

/** Read one small text file from the top of the archive, or null. */
export async function readEntry(file, name, limit = 20_000_000) {
  let text = null;
  await eachEntry(file, (entry) => entry.fileName === name && (async (stream) => {
    if (entry.uncompressedSize > limit) throw new Error(`${name} is too large.`);
    const parts = [];
    for await (const part of stream) parts.push(part);
    text = Buffer.concat(parts).toString('utf8');
  }));
  return text;
}
