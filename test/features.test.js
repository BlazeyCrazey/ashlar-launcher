import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { layout } from '../src/core/store.js';
import { createInstance, duplicateInstance, getInstance, listInstances, updateInstance } from '../src/core/instances.js';
import { addFiles, findUpdates, installContent, listContent, readRecord, setEnabled, writeRecord } from '../src/core/mods.js';
import { backupWorld, listScreenshots, listWorlds, newestCrash, screenshotPath, worldPath } from '../src/core/files.js';
import { exportPack } from '../src/core/export.js';
import { importPack } from '../src/core/packs.js';
import { hashFile } from '../src/core/http.js';
import { splitOptions } from '../src/core/launch.js';
import { eachEntry } from '../src/core/zip.js';

async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ashlar-feat-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dirs = layout(root);
  return { root, dirs, instance: await createInstance(dirs, { name: 'One', game: '1.21.1', loader: 'fabric', loaderVersion: '0.16.0' }) };
}
const put = async (file, text) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); };
const tag = (type, name, body) => Buffer.concat([Buffer.from([type, 0, name.length]), Buffer.from(name), body]);
const str = (s) => Buffer.concat([Buffer.from([0, s.length]), Buffer.from(s)]);
const level = gzipSync(Buffer.concat([tag(10, '', Buffer.alloc(0)), tag(10, 'Data', Buffer.alloc(0)),
  tag(8, 'LevelName', str('My Castle')), tag(3, 'GameType', Buffer.from([0, 0, 0, 1])), tag(12, 'Skip', Buffer.concat([Buffer.from([0, 0, 0, 1]), Buffer.alloc(8)])),
  tag(9, 'List', Buffer.concat([Buffer.from([8, 0, 0, 0, 1]), str('x')])), tag(4, 'LastPlayed', Buffer.from([0, 0, 1, 0x8b, 0, 0, 0, 0])), Buffer.from([0, 0])]));

test('worlds: names come from the world, backups are complete, paths are safe', async (t) => {
  const { instance } = await setup(t);
  await put(path.join(instance.gameDir, 'saves/castle/level.dat'), level);
  await put(path.join(instance.gameDir, 'saves/castle/region/r.0.0.mca'), 'chunks');
  await put(path.join(instance.gameDir, 'saves/castle/session.lock'), 'x');
  await put(path.join(instance.gameDir, 'saves/broken/level.dat'), 'garbage');
  await put(path.join(instance.gameDir, 'saves/not-a-world/readme.txt'), 'x');
  const worlds = await listWorlds(instance);
  assert.deepEqual(worlds.map((w) => w.name).sort(), ['My Castle', 'broken']);
  assert.equal(worlds.find((w) => w.folder === 'castle').mode, 'Creative');
  const names = [];
  await eachEntry(await backupWorld(instance, 'castle'), (e) => { names.push(e.fileName); return null; });
  assert.deepEqual(names.sort(), ['castle/level.dat', 'castle/region/r.0.0.mca']);
  for (const bad of ['..', '../x', 'a:b', '', '.']) assert.throws(() => worldPath(instance, bad));
  assert.throws(() => screenshotPath(instance, 'x.exe'));
});

test('screenshots and crash reports', async (t) => {
  const { instance } = await setup(t);
  await put(path.join(instance.gameDir, 'screenshots/a.png'), 'x');
  await put(path.join(instance.gameDir, 'screenshots/note.txt'), 'x');
  assert.deepEqual((await listScreenshots(instance)).map((s) => s.name), ['a.png']);
  assert.equal(await newestCrash(instance, 0), null);
  await put(path.join(instance.gameDir, 'crash-reports/crash.txt'), 'x');
  assert.match(await newestCrash(instance, 0), /crash\.txt$/);
  assert.equal(await newestCrash(instance, Date.now() + 60_000), null);
});

test('instances: every setting is checked, versions can change, copies are independent', async (t) => {
  const { dirs, instance } = await setup(t);
  await updateInstance(dirs, instance.id, { group: ' Friends ', javaOptions: '-Dx=1', width: '1280', height: 720, scene: 'end', seed: 5 });
  await assert.rejects(updateInstance(dirs, instance.id, { width: 5 }));
  await assert.rejects(updateInstance(dirs, instance.id, { scene: 'moon' }));
  await assert.rejects(updateInstance(dirs, instance.id, { game: '1.21.2', loader: 'forge' }));
  await updateInstance(dirs, instance.id, { game: '1.21.4', loader: 'vanilla', loaderVersion: 'x' });
  const now = await getInstance(dirs, instance.id);
  assert.deepEqual([now.group, now.width, now.height, now.scene, now.game, now.loaderVersion], ['Friends', 1280, 720, 'end', '1.21.4', null]);
  await updateInstance(dirs, instance.id, { width: '', playedMs: 5000 });
  await put(path.join(instance.gameDir, 'saves/w/level.dat'), level);
  await writeRecord(instance, { 'modrinth:A': { file: 'a.jar', title: 'A' } });
  const copy = await duplicateInstance(dirs, instance.id);
  assert.deepEqual([copy.name, copy.group, copy.width, copy.playedMs], ['One copy', 'Friends', null, 0]);
  assert.equal((await listWorlds(copy)).length, 1);
  assert.ok((await readRecord(copy))['modrinth:A']);
  assert.equal((await listInstances(dirs)).length, 2);
});

test('content: resource packs and shaders are kept apart from mods', async (t) => {
  const { root, instance } = await setup(t);
  await put(path.join(root, 'pack.zip'), 'x');
  await put(path.join(root, 'mod.jar'), 'x');
  await addFiles(instance, 'resourcepacks', [path.join(root, 'pack.zip')]);
  await addFiles(instance, 'mods', [path.join(root, 'mod.jar')]);
  await assert.rejects(addFiles(instance, 'mods', [path.join(root, 'pack.zip')]), /right type/);
  await setEnabled(instance, 'resourcepacks', 'pack.zip', false);
  assert.deepEqual((await listContent(instance, 'resourcepacks')).map((c) => [c.file, c.enabled]), [['pack.zip.disabled', false]]);
  assert.equal((await listContent(instance, 'mods')).length, 1);
  await assert.rejects(listContent(instance, '../saves'));
});

test('updates: only newer files of switched-on content, and the old file goes away', async (t) => {
  const { instance } = await setup(t);
  for (const f of ['a-1.jar', 'b-1.jar', 'c-1.jar.disabled', 'own.jar']) await put(path.join(instance.gameDir, 'mods', f), 'x');
  await writeRecord(instance, { 'modrinth:A': { file: 'a-1.jar', title: 'A', version: '1' }, 'modrinth:B': { file: 'b-1.jar', title: 'B' }, 'modrinth:C': { file: 'c-1.jar', title: 'C' }, 'curseforge:9': { file: 'own.jar', title: 'Own' } });
  const source = { newer: async (_i, id) => (id === 'A' ? { version: '2' } : null) };
  assert.deepEqual(await findUpdates(instance, 'mods', { modrinth: source }), [{ key: 'modrinth:A', title: 'A', from: '1', to: '2' }]);
  await put(path.join(instance.gameDir, 'mods/a-2.jar'), 'new'); // already in place, so nothing is downloaded
  const sha1 = await hashFile(path.join(instance.gameDir, 'mods/a-2.jar'));
  await installContent(instance, 'modrinth', { latest: async () => ({ project: 'A', name: 'a-2.jar', title: 'A', version: '2', url: 'https://cdn.modrinth.com/a', sha1, requires: [] }) }, 'A', 'mods');
  assert.deepEqual((await listContent(instance)).map((m) => m.file).sort(), ['a-2.jar', 'b-1.jar', 'c-1.jar.disabled', 'own.jar']);
});

test('export: a shared pack leaves out worlds and private files, and can be imported again', async (t) => {
  const { root, dirs, instance } = await setup(t);
  for (const f of ['mods/own.jar', 'mods/off.jar.disabled', 'config/a.txt', 'options.txt', 'saves/w/level.dat', 'logs/latest.log', 'servers.dat', 'launcher_accounts.json']) await put(path.join(instance.gameDir, f), f);
  const target = path.join(root, 'out.mrpack');
  assert.deepEqual(await exportPack(instance, target, { byHash: async () => ({}) }), { linked: 0, packed: 3 });
  const names = [];
  await eachEntry(target, (e) => { names.push(e.fileName); return null; });
  assert.deepEqual(names.sort(), ['modrinth.index.json', 'overrides/config/a.txt', 'overrides/mods/own.jar', 'overrides/options.txt']);
  const back = await importPack(dirs, target, { sources: { modrinth: { titles: async () => ({}) } } });
  assert.deepEqual([back.name, back.game, back.loader, back.loaderVersion], ['One', '1.21.1', 'fabric', '0.16.0']);
});

test('Java options are split like a shell would', () => {
  assert.deepEqual(splitOptions(' -Xms1G  -Dpath="C:/My Games/x" '), ['-Xms1G', '-Dpath=C:/My Games/x']);
  assert.deepEqual(splitOptions(''), []);
});
