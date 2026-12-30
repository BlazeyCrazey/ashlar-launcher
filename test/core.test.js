import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { allowed, expandArguments } from '../src/core/rules.js';
import { mergeVersions, mavenPath, librariesFor } from '../src/core/versions.js';
import { neoForgePrefix, forgeSupported, pickLoader } from '../src/core/loaders.js';
import { layout, safeJoin } from '../src/core/store.js';
import { createInstance, getInstance, listInstances, updateInstance } from '../src/core/instances.js';
import { buildCommand, plainLog } from '../src/core/launch.js';
import { download, downloadAll } from '../src/core/http.js';
import { listContent, setEnabled } from '../src/core/mods.js';

const windows = { name: 'windows', version: '10.0.19045', arch: 'x86_64' };
const temp = () => fs.mkdtemp(path.join(os.tmpdir(), 'ashlar-test-'));

test('rules: OS, version range and features', () => {
  assert.equal(allowed(undefined), true);
  assert.equal(allowed([{ action: 'allow', os: { name: 'osx' } }], {}, windows), false);
  assert.equal(allowed([{ action: 'allow' }, { action: 'disallow', os: { name: 'windows' } }], {}, windows), false);
  assert.equal(allowed([{ action: 'allow', os: { name: 'windows', versionRange: { min: '10.0.17134' } } }], {}, windows), true);
  assert.equal(allowed([{ action: 'allow', os: { name: 'windows', versionRange: { max: '10.0.17134' } } }], {}, windows), false);
  assert.equal(allowed([{ action: 'allow', features: { is_demo_user: true } }], {}, windows), false);
});

test('arguments: placeholders are filled and unknown ones stay visible', () => {
  assert.deepEqual(expandArguments(['--a', '${x}/b', '${y}', { rules: [{ action: 'allow', features: { f: true } }], value: ['1', '2'] }], { x: 'X' }, { f: true }, windows), ['--a', 'X/b', '${y}', '1', '2']);
});

test('versions: a loader replaces the game’s copy of a library but keeps its natives', () => {
  const merged = mergeVersions(
    { id: '1', jarId: '1', mainClass: 'A', arguments: { game: ['g'], jvm: ['j'] }, libraries: [{ name: 'org.ow2.asm:asm:9.3' }, { name: 'org.lwjgl:lwjgl:3:natives-windows' }] },
    { id: '1-fabric', mainClass: 'B', arguments: { game: [], jvm: ['k'] }, libraries: [{ name: 'org.ow2.asm:asm:9.10' }, { name: 'org.lwjgl:lwjgl:3' }] },
  );
  assert.deepEqual(merged.libraries.map((l) => l.name), ['org.ow2.asm:asm:9.10', 'org.lwjgl:lwjgl:3', 'org.lwjgl:lwjgl:3:natives-windows']);
  assert.deepEqual(merged.arguments, { game: ['g'], jvm: ['j', 'k'] });
  assert.equal(merged.mainClass, 'B');
  assert.equal(merged.jarId, '1');
});

test('libraries: maven paths and old-style natives', () => {
  assert.equal(mavenPath('a.b:c:1:x@zip'), 'a/b/c/1/c-1-x.zip');
  const result = librariesFor({ libraries: [
    { name: 'org.lwjgl:lwjgl-platform:2', natives: { windows: 'natives-windows' }, downloads: { classifiers: { 'natives-windows': { path: 'n.jar', url: 'https://x/n.jar' } } } },
    { name: 'net.fabricmc:loader:1', url: 'https://maven.fabricmc.net/' },
  ] }, layout('root'), windows);
  assert.equal(result.natives.length, 1);
  assert.equal(result.classpath.length, 1);
  assert.equal(result.files[1].url, 'https://maven.fabricmc.net/net/fabricmc/loader/1/loader-1.jar');
});

test('loaders: version names', () => {
  assert.equal(neoForgePrefix('1.21'), '21.0.');
  assert.equal(neoForgePrefix('1.21.4'), '21.4.');
  assert.equal(neoForgePrefix('1.20.4'), '20.4.');
  assert.equal(neoForgePrefix('1.19.2'), null);
  assert.equal(neoForgePrefix('26.4.1'), '26.4.1.');
  assert.equal(neoForgePrefix('26.4'), '26.4.0.');
  assert.equal(forgeSupported('1.12.2'), false);
  assert.equal(forgeSupported('1.13.2'), true);
  assert.equal(forgeSupported('26.4.1'), true);
  assert.equal(pickLoader([{ version: '2', stable: false }, { version: '1', stable: true }]), '1');
});

test('paths cannot leave their folder', () => {
  assert.throws(() => safeJoin('root', '../x'));
  assert.throws(() => safeJoin('root', '../root2/x'));
  assert.ok(safeJoin('root', 'a/b'));
});

test('instances: create, list, update and reject bad input', async () => {
  const dirs = layout(await temp());
  const a = await createInstance(dirs, { name: '  My World!  ', game: '1.21', memoryMb: 2048 });
  assert.match(a.id, /^my-world-[0-9a-f]{8}$/);
  await updateInstance(dirs, a.id, { memoryMb: 3000, name: 'Renamed', id: 'evil' });
  const again = await getInstance(dirs, a.id);
  assert.equal(again.memoryMb, 3000);
  assert.equal(again.id, a.id);
  assert.equal((await listInstances(dirs)).length, 1);
  await assert.rejects(createInstance(dirs, { name: ' ', game: '1.21' }));
  await assert.rejects(createInstance(dirs, { name: 'x', game: '1.21', loader: 'fabric' }));
  await assert.rejects(updateInstance(dirs, a.id, { memoryMb: 'lots' }));
  await assert.rejects(getInstance(dirs, '../../x'));
  await fs.rm(dirs.root, { recursive: true });
});

const fakeInstall = { version: { id: 'v', type: 'release', mainClass: 'Main', assetIndex: { id: '5' }, minecraftArguments: '--username ${auth_player_name} --accessToken ${auth_access_token}' }, java: 'java', nativesDir: 'n', clientJar: 'c.jar', classpath: ['l.jar'] };
test('launch: no account means demo mode; an account means the full game', () => {
  const base = { dirs: layout('r'), instance: { gameDir: 'g' }, install: fakeInstall, memoryMb: 1024 };
  const demo = buildCommand(base).args;
  assert.ok(demo.includes('--demo') && demo.includes('-Xmx1024M'));
  const full = buildCommand({ ...base, account: { name: 'Sam', id: '1', token: 'T', xuid: '', clientId: '' } }).args;
  assert.ok(!full.includes('--demo') && full.includes('Sam') && full.includes('T'));
  assert.equal(full[full.indexOf('-cp') + 1], ['l.jar', 'c.jar'].join(path.delimiter));
});

test('log4j XML becomes plain lines', () => {
  assert.deepEqual(plainLog('<log4j:Event logger="x" timestamp="1" level="INFO" thread="main">\n  <log4j:Message><![CDATA[Hello]]></log4j:Message>\n</log4j:Event>\n'), ['[INFO] Hello']);
});

test('downloads: retried when the server fails, rejected when the hash is wrong', async () => {
  let hits = 0;
  const server = http.createServer((req, res) => { hits++; if (hits === 1) { res.statusCode = 503; res.end(); } else if (req.url === '/missing') { res.statusCode = 404; res.end(); } else res.end('data'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const root = await temp();
  const url = `http://127.0.0.1:${server.address().port}/f`;
  const sha1 = createHash('sha1').update('data').digest('hex');
  try {
    assert.equal(await download({ url, file: path.join(root, 'a'), sha1 }), true);
    assert.equal(await download({ url, file: path.join(root, 'a'), sha1 }), false);
    await assert.rejects(download({ url, file: path.join(root, 'b'), sha1: '0'.repeat(40) }), /integrity/);
    await assert.rejects(downloadAll([{ url: url.replace('/f', '/missing'), file: path.join(root, 'c') }]), /404/);
    assert.deepEqual(await fs.readdir(root), ['a']);
  } finally { server.close(); await fs.rm(root, { recursive: true }); }
});

test('mods: listed and switched on and off', async () => {
  const dirs = layout(await temp());
  const i = await createInstance(dirs, { name: 'm', game: '1.21', loader: 'fabric', loaderVersion: '1' });
  await fs.writeFile(path.join(i.gameDir, 'mods', 'a.jar'), '');
  await setEnabled(i, 'mods', 'a.jar', false);
  assert.deepEqual((await listContent(i)).map((m) => [m.file, m.enabled]), [['a.jar.disabled', false]]);
  await assert.rejects(setEnabled(i, 'mods', '..\\x.jar', true));
  await fs.rm(dirs.root, { recursive: true });
});
