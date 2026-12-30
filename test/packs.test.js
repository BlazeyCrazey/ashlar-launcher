import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { layout } from '../src/core/store.js';
import { listInstances, createInstance } from '../src/core/instances.js';
import { importPack, installPack, packPath, readCurseForgeManifest, readModrinthIndex } from '../src/core/packs.js';
import { checkDownloadUrl, collectManual, installContent, listManual, listContent } from '../src/core/mods.js';
import { curseforge } from '../src/core/sources/curseforge.js';

const sha1 = (text) => createHash('sha1').update(text).digest('hex');
const any = (url) => url;

/** A minimal zip file with uncompressed entries. */
function zip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const n = Buffer.from(name), data = Buffer.from(content);
    const local = Buffer.alloc(30), central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(n.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, n, data); centrals.push(central, n);
    offset += 30 + n.length + data.length;
  }
  const directory = Buffer.concat(centrals), end = Buffer.alloc(22), count = Object.keys(entries).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** Stands in for the CurseForge API and its download server. */
async function fakeCurseForge() {
  const seen = { apiKeys: new Set(), downloadKeys: new Set(), queries: [] };
  let origin;
  const file = (id, modId, name, extra = {}) => ({ id, modId, fileName: name, displayName: name, fileLength: name.length, releaseType: 1, fileDate: '2026-01-01T00:00:00Z', gameVersions: ['1.21.1', 'Fabric'], downloadUrl: `${origin}/dl/${name}`, hashes: [{ algo: 2, value: 'md5' }, { algo: 1, value: sha1(name) }], dependencies: [], ...extra });
  const mod = (id, name, classId = 6) => ({ id, name, classId, summary: 's', links: { websiteUrl: `https://www.curseforge.com/minecraft/mc-mods/${name}` }, authors: [{ name: 'a' }] });
  const files = () => [
    file(11, 1, 'main.jar', { dependencies: [{ modId: 2, relationType: 3 }, { modId: 9, relationType: 2 }] }),
    file(12, 1, 'main-beta.jar', { releaseType: 2, fileDate: '2026-06-01T00:00:00Z' }),
    file(21, 2, 'library.jar'), file(31, 3, 'blocked.jar', { downloadUrl: null }), file(41, 4, 'pretty.zip'),
  ];
  const mods = [mod(1, 'main'), mod(2, 'library'), mod(3, 'blocked'), mod(4, 'pretty', 12)];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, origin), key = req.headers['x-api-key'];
    if (url.pathname.startsWith('/dl/')) { if (key) seen.downloadKeys.add(key); return res.end(path.basename(url.pathname)); }
    if (key !== 'good') { res.statusCode = 403; return res.end(); }
    seen.apiKeys.add(key); seen.queries.push(url.search);
    let body = '';
    for await (const part of req) body += part;
    const send = (data, more) => res.end(JSON.stringify({ data, ...more }));
    const parts = url.pathname.split('/').slice(2);
    if (parts[1] === 'search') return send(mods.slice(0, 2), { pagination: { totalCount: 2 } });
    if (parts[1] === 'files') return send(files().filter((f) => JSON.parse(body).fileIds.includes(f.id)));
    if (parts.length === 1) return send(mods.filter((m) => JSON.parse(body).modIds.includes(m.id)));
    if (parts.length === 2) return send(mods.find((m) => m.id === Number(parts[1])));
    if (parts.length === 3) return send(files().filter((f) => f.modId === Number(parts[1])));
    return send(files().find((f) => f.id === Number(parts[3])));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${server.address().port}`;
  return { base: origin, seen, close: () => server.close() };
}
async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ashlar-pack-'));
  const fake = await fakeCurseForge();
  t.after(async () => { fake.close(); await fs.rm(root, { recursive: true, force: true }); });
  return { root, dirs: layout(path.join(root, 'data')), fake, source: curseforge({ key: 'good', base: fake.base }) };
}
const manifest = (files) => JSON.stringify({ manifestType: 'minecraftModpack', manifestVersion: 1, name: 'Pack', version: '1', overrides: 'overrides', minecraft: { version: '1.21.1', modLoaders: [{ id: 'fabric-0.16.0', primary: true }] }, files });

test('CurseForge: search, install with required mods, key kept away from downloads', async (t) => {
  const { dirs, fake, source } = await setup(t);
  const instance = await createInstance(dirs, { name: 'x', game: '1.21.1', loader: 'fabric', loaderVersion: '1' });
  assert.deepEqual((await source.search({ kind: 'mods', text: 'a b', game: '1.21.1', loader: 'quilt' })).hits.map((h) => h.id), ['1', '2']);
  assert.match(fake.seen.queries[0], /modLoaderType=4/);
  const result = await installContent(instance, 'curseforge', source, '1', 'mods', { checkUrl: any });
  assert.deepEqual(result, { added: ['library', 'main'], manual: [] });
  assert.deepEqual((await listContent(instance)).map((m) => [m.file, m.key]), [['library.jar', 'curseforge:2'], ['main.jar', 'curseforge:1']]);
  assert.equal(fake.seen.downloadKeys.size, 0);
  await assert.rejects(curseforge({ key: 'bad', base: fake.base }).check(), /did not accept/);
});

test('CurseForge: files that must be downloaded by hand are listed and then picked up', async (t) => {
  const { root, dirs, source } = await setup(t);
  const instance = await createInstance(dirs, { name: 'x', game: '1.21.1', loader: 'fabric', loaderVersion: '1' });
  assert.deepEqual(await installContent(instance, 'curseforge', source, '3', 'mods', { checkUrl: any }), { added: [], manual: ['blocked'] });
  assert.equal((await listManual(instance))[0].page, 'https://www.curseforge.com/minecraft/mc-mods/blocked/download/31');
  await fs.writeFile(path.join(root, 'blocked.jar'), 'wrong file!');
  assert.deepEqual(await collectManual(instance, root), { found: [], left: 1 });
  await fs.writeFile(path.join(root, 'blocked.jar'), 'blocked.jar');
  assert.deepEqual(await collectManual(instance, root), { found: ['blocked'], left: 0 });
  assert.equal((await listContent(instance))[0].key, 'curseforge:3');
});

test('CurseForge modpack: mods, resource packs, settings and blocked files', async (t) => {
  const { root, dirs, source } = await setup(t);
  const archive = path.join(root, 'pack.zip');
  await fs.writeFile(archive, zip({ 'manifest.json': manifest([{ projectID: 1, fileID: 11 }, { projectID: 3, fileID: 31 }, { projectID: 4, fileID: 41 }]), 'overrides/config/a.txt': 'hello', 'other.txt': 'no' }));
  await assert.rejects(importPack(dirs, archive, { sources: {} }), /API key/);
  const made = await importPack(dirs, archive, { sources: { curseforge: source }, checkUrl: any });
  assert.deepEqual([made.name, made.game, made.loader, made.loaderVersion], ['Pack', '1.21.1', 'fabric', '0.16.0']);
  assert.equal(await fs.readFile(path.join(made.gameDir, 'config/a.txt'), 'utf8'), 'hello');
  assert.equal(await fs.readFile(path.join(made.gameDir, 'resourcepacks/pretty.zip'), 'utf8'), 'pretty.zip');
  assert.deepEqual((await listContent(made)).map((m) => m.title), ['main']);
  assert.deepEqual((await listManual(made)).map((m) => m.name), ['blocked.jar']);
});

test('Modrinth modpack: client files only, overrides in order', async (t) => {
  const { root, dirs } = await setup(t);
  const archive = path.join(root, 'pack.mrpack');
  const index = { formatVersion: 1, game: 'minecraft', name: 'M', versionId: '2', dependencies: { minecraft: '1.21.1', neoforge: '21.1.5' }, files: [{ path: 'mods/server.jar', env: { client: 'unsupported' }, downloads: ['https://cdn.modrinth.com/x'], hashes: {} }] };
  await fs.writeFile(archive, zip({ 'modrinth.index.json': JSON.stringify(index), 'overrides/o.txt': 'one', 'client-overrides/o.txt': 'two', 'server-overrides/s.txt': 'x' }));
  const made = await importPack(dirs, archive, { sources: { modrinth: { titles: async () => ({}) } } });
  assert.deepEqual([made.loader, made.loaderVersion], ['neoforge', '21.1.5']);
  assert.deepEqual((await fs.readdir(made.gameDir)).sort(), ['mods', 'o.txt']);
  assert.equal(await fs.readFile(path.join(made.gameDir, 'o.txt'), 'utf8'), 'two');
});

test('hostile modpacks are refused and leave nothing behind', async (t) => {
  const { root, dirs, source } = await setup(t);
  const archive = path.join(root, 'bad.zip');
  for (const name of ['overrides/../../../evil.txt', 'overrides/C:/evil.txt', 'overrides/a.txt:stream']) {
    await fs.writeFile(archive, zip({ 'manifest.json': manifest([]), [name]: 'x' }));
    await assert.rejects(importPack(dirs, archive, { sources: { curseforge: source } }), undefined, name);
  }
  const index = { formatVersion: 1, game: 'minecraft', name: 'M', versionId: '2', dependencies: { minecraft: '1.21.1' }, files: [{ path: 'mods/a.jar', downloads: ['https://evil.example/a.jar'], hashes: {} }] };
  await fs.writeFile(archive, zip({ 'modrinth.index.json': JSON.stringify(index) }));
  await assert.rejects(importPack(dirs, archive, { sources: {} }), /not allowed/);
  await fs.writeFile(archive, 'not a zip');
  await assert.rejects(importPack(dirs, archive, { sources: {} }), /zip/);
  assert.deepEqual(await listInstances(dirs), []);
  assert.deepEqual(await fs.readdir(dirs.instances).catch(() => []), []);
  assert.throws(() => packPath('game', '..\\..\\x'));
  assert.throws(() => packPath('game', '.'));
  assert.throws(() => checkDownloadUrl('https://forgecdn.net.evil.example/x'));
  assert.throws(() => checkDownloadUrl('http://edge.forgecdn.net/x'));
  assert.ok(checkDownloadUrl('https://edge.forgecdn.net/files/1/2/x.jar'));
});

test('modpack formats: loaders are read, unsupported ones refused', async (t) => {
  const { dirs, source } = await setup(t);
  const read = (id, version = '1.21.1') => readCurseForgeManifest({ manifestType: 'minecraftModpack', manifestVersion: 1, minecraft: { version, modLoaders: id ? [{ id }] : [] } });
  assert.deepEqual([read('neoforge-21.1.1').loader, read('neoforge-21.1.1').loaderVersion], ['neoforge', '21.1.1']);
  assert.equal(read(null).loader, 'vanilla');
  assert.throws(() => read('liteloader-1'));
  assert.throws(() => readModrinthIndex({ formatVersion: 2, game: 'minecraft' }));
  await assert.rejects(installPack(dirs, { sourceName: 'curseforge', project: '3', versionId: '31', sources: { curseforge: source } }), /only allows downloads/);
});
