import { gunzipSync } from 'node:zlib';

/** Read a gzip-compressed NBT file, such as a world's level.dat, into plain objects. */
export function readNbt(file) {
  const data = gunzipSync(file, { maxOutputLength: 64 * 1024 * 1024 });
  let at = 0;
  const step = (size, read) => { const value = read(at); at += size; return value; };
  const int = () => step(4, (o) => data.readInt32BE(o));
  const text = () => { const size = step(2, (o) => data.readUInt16BE(o)); return step(size, (o) => data.toString('utf8', o, o + size)); };
  const skip = (size) => { const n = int(); if (n < 0) throw new Error('Damaged NBT data.'); at += n * size; return null; };
  const read = {
    1: () => step(1, (o) => data.readInt8(o)), 2: () => step(2, (o) => data.readInt16BE(o)), 3: int, 4: () => step(8, (o) => Number(data.readBigInt64BE(o))),
    5: () => step(4, (o) => data.readFloatBE(o)), 6: () => step(8, (o) => data.readDoubleBE(o)), 7: () => skip(1), 8: text,
    9: () => { const type = step(1, (o) => data[o]), n = int(); return Array.from({ length: Math.max(0, n) }, () => value(type)); },
    10: () => { const out = {}; for (;;) { const type = step(1, (o) => data.readUInt8(o)); if (!type) return out; const key = text(); out[key] = value(type); } },
    11: () => skip(4), 12: () => skip(8),
  };
  function value(type) { if (!read[type]) throw new Error('Damaged NBT data.'); return read[type](); }
  if (step(1, (o) => data.readUInt8(o)) !== 10) throw new Error('Damaged NBT data.');
  text();
  return value(10);
}
