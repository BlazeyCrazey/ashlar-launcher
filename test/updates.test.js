import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createUpdates } from '../src/main/updates.js';

function setup(checkForUpdates, automatic = true) {
  const updater = Object.assign(new EventEmitter(), { checkForUpdates, installed: null, quitAndInstall(...args) { this.installed = args; } });
  const seen = [];
  return { updater, seen, updates: createUpdates({ updater, supported: true, automatic, onChange: (s) => seen.push(s.status) }) };
}

test('updates: found, downloaded, then installed only on request', async () => {
  const { updater, updates, seen } = setup(async () => { updater.emit('update-available', { version: '2.0.0' }); return { downloadPromise: Promise.resolve() }; });
  assert.throws(() => updates.install(), /no update/);
  await updates.check();
  updater.emit('download-progress', { percent: 41.7 });
  assert.equal(updates.state.percent, 41);
  updater.emit('update-downloaded', { version: '2.0.0' });
  assert.deepEqual(seen, ['checking', 'downloading', 'downloading', 'ready']);
  await updates.check(); // a finished download is not thrown away
  assert.equal(updates.state.status, 'ready');
  assert.equal(updater.installed, null);
  updates.install();
  assert.deepEqual(updater.installed, [true, true]);
});

test('updates: up to date, no releases, offline and failed downloads', async () => {
  const current = setup(async () => ({}));
  await current.updates.check();
  assert.equal(current.updates.state.status, 'current');
  const none = setup(async () => { throw new Error('No published versions on GitHub'); });
  await assert.rejects(none.updates.check(), /No release/);
  const offline = setup(async () => { throw new Error('net::ERR'); });
  await assert.rejects(offline.updates.check(), /Could not check/);
  const broken = setup(async () => { broken.updater.emit('update-available', { version: '2' }); return { downloadPromise: Promise.reject(new Error('sha512')) }; });
  await broken.updates.check();
  broken.updater.emit('error', new Error('sha512'));
  assert.equal(broken.updates.state.status, 'error');
});

test('updates: the automatic setting controls installing on quit', () => {
  const { updater, updates } = setup(async () => ({}), false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  updates.setAutomatic(true);
  assert.equal(updater.autoInstallOnAppQuit, true);
  updates.setAutomatic(false);
  const dev = createUpdates({ updater: null, supported: false, automatic: true });
  assert.equal(dev.state.status, 'unsupported');
});
