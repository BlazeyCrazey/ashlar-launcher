import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeImage, protocol, safeStorage, shell } from 'electron';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MICROSOFT_CLIENT_ID } from '../config.js';
import { layout, readJson, writeJson } from '../core/store.js';
import { getManifest } from '../core/versions.js';
import { listLoaderVersions } from '../core/loaders.js';
import * as instances from '../core/instances.js';
import * as mods from '../core/mods.js';
import * as files from '../core/files.js';
import { exportPack } from '../core/export.js';
import { installInstance } from '../core/install.js';
import { launch } from '../core/launch.js';
import { modrinth } from '../core/sources/modrinth.js';
import { curseforge } from '../core/sources/curseforge.js';
import { importPack, installPack } from '../core/packs.js';
import electronUpdater from 'electron-updater';
import { createUpdates } from './updates.js';
import { startSignIn, finishSignIn, refreshAccount } from '../core/auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
if (process.env.ASHLAR_HOME) app.setPath('userData', path.resolve(process.env.ASHLAR_HOME, 'app'));
const settingsFile = path.join(app.getPath('userData'), 'settings.json');
const accountFile = path.join(app.getPath('userData'), 'account.bin');
const keyFile = path.join(app.getPath('userData'), 'curseforge.bin');
const sources = { modrinth: modrinth() }; // curseforge joins once there is a key

let win, dirs, settings, updates, account = null, signIn = null, installing = null;
const running = new Map(); // instance id -> child process
const crashes = new Map(); // instance id -> newest crash report
const logs = new Map(); // instance id -> recent lines

const send = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };
const useDataFolder = () => { dirs = layout(settings.dataDir ?? path.join(process.env.ASHLAR_HOME ? path.resolve(process.env.ASHLAR_HOME) : app.getPath('userData'), 'data')); };

/** Read an encrypted file, or null when there is none or it cannot be read. */
async function readSecret(file) {
  try {
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(await fs.readFile(file));
    if (shouldReEncrypt) await saveSecret(file, result).catch((e) => console.error('re-encrypt', e.message));
    return result;
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('Could not read', path.basename(file), e.message);
    return null;
  }
}
async function saveSecret(file, text) {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) return; // keep it for this session only
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, await safeStorage.encryptStringAsync(text));
}
async function loadCurseForge() {
  const key = process.env.ASHLAR_CURSEFORGE_KEY || await readSecret(keyFile);
  if (key) sources.curseforge = curseforge({ key });
}
const source = (name) => {
  if (!['modrinth', 'curseforge'].includes(name)) throw new Error('Unknown source.');
  if (!sources[name]) throw new Error('Add a CurseForge API key first.');
  return sources[name];
};

async function loadAccount() {
  try { account = JSON.parse(await readSecret(accountFile)); } catch { account = null; }
}
async function saveAccount(value) {
  account = value;
  if (!value) return fs.rm(accountFile, { force: true });
  await saveSecret(accountFile, JSON.stringify(value));
}
async function freshAccount() {
  if (!account || account.expires > Date.now() + 300_000) return account;
  try { await saveAccount(await refreshAccount(MICROSOFT_CLIENT_ID, account.refreshToken)); } catch (e) {
    if (e.expired) { await saveAccount(null); send('state'); throw e; }
    // Offline: this account's ownership was checked before, and single-player still works.
  }
  return account;
}

const openExternal = (url) => {
  const { protocol, hostname } = new URL(url);
  if (protocol === 'https:' && ['modrinth.com', 'www.curseforge.com', 'console.curseforge.com', 'www.microsoft.com', 'microsoft.com', 'login.microsoftonline.com'].includes(hostname)) return shell.openExternal(url);
  throw new Error('That link is not allowed.');
};

const get = (id) => instances.getInstance(dirs, id);
const notRunning = (id) => { if (running.has(id) || installing?.id === id) throw new Error('Close the game first.'); };
const open = async (target) => { const error = await shell.openPath(target); if (error) throw new Error(error); };
const ACCENTS = ['lichen', 'copper', 'amethyst', 'diamond', 'redstone'];
const prefs = () => ({ accent: settings.accent ?? 'lichen', minimizeOnPlay: settings.minimizeOnPlay ?? false, defaultMemoryMb: settings.defaultMemoryMb ?? 4096 });
const EDITABLE = ['name', 'group', 'memoryMb', 'javaOptions', 'width', 'height', 'scene', 'seed', 'game', 'loader', 'loaderVersion'];

/** One install at a time; reports progress under the given id. Returns null when cancelled. */
async function exclusive(id, work) {
  if (installing) throw new Error('Another install is still running.');
  const controller = new AbortController();
  installing = { id, controller };
  let last = 0;
  const onStatus = (s) => { if (s.done === undefined || s.done === s.total || Date.now() - last > 80) { last = Date.now(); send('progress', { id, ...s }); } };
  try { return await work({ signal: controller.signal, onStatus }); } catch (e) {
    if (controller.signal.aborted) return null;
    throw e;
  } finally { installing = null; }
}

const api = {
  async state() {
    return {
      instances: await instances.listInstances(dirs), account: account && { id: account.id, name: account.name },
      signInReady: Boolean(MICROSOFT_CLIENT_ID), curseforge: Boolean(sources.curseforge), update: updates.state, prefs: prefs(), totalMemoryMb: Math.floor(os.totalmem() / 1048576), dataDir: dirs.root, running: [...running.keys()], installing: installing?.id ?? null, version: app.getVersion(),
    };
  },
  async versions() {
    const { latest, versions } = await getManifest(dirs);
    return { latest, versions: versions.map(({ id, type }) => ({ id, type })) };
  },
  loaderVersions: (loader, game) => listLoaderVersions(loader, game),
  async setPrefs(changes) {
    if (changes.accent !== undefined && !ACCENTS.includes(changes.accent)) throw new Error('Unknown color.');
    if (changes.defaultMemoryMb !== undefined && !(changes.defaultMemoryMb >= 512 && changes.defaultMemoryMb <= 65536)) throw new Error('Memory must be between 512 and 65536 MB.');
    for (const key of ['accent', 'minimizeOnPlay', 'defaultMemoryMb']) if (changes[key] !== undefined) settings[key] = changes[key];
    await writeJson(settingsFile, settings);
    return prefs();
  },
  createInstance: ({ name, group, game, loader, loaderVersion }) => instances.createInstance(dirs, { name, group, game, loader, loaderVersion, memoryMb: prefs().defaultMemoryMb }),
  updateInstance(id, changes) {
    if ('game' in changes) notRunning(id);
    return instances.updateInstance(dirs, id, Object.fromEntries(EDITABLE.filter((k) => k in changes).map((k) => [k, changes[k]])));
  },
  duplicateInstance(id) {
    notRunning(id);
    return exclusive('copy', ({ onStatus }) => { onStatus({ step: 'Copying instance' }); return instances.duplicateInstance(dirs, id); });
  },
  async exportInstance(id) {
    const instance = await get(id);
    const { canceled, filePath } = await dialog.showSaveDialog(win, { title: 'Export as modpack', defaultPath: path.join(app.getPath('downloads'), `${instance.name.replace(/[\\/:*?"<>|]/g, '_')}.mrpack`), filters: [{ name: 'Modrinth modpack', extensions: ['mrpack'] }] });
    return canceled ? null : exclusive('export', ({ onStatus }) => { onStatus({ step: 'Exporting modpack' }); return exportPack(instance, filePath, sources.modrinth); });
  },
  async removeInstance(id) {
    notRunning(id);
    const instance = await get(id);
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning', buttons: ['Move to Recycle Bin', 'Cancel'], defaultId: 1, cancelId: 1,
      message: `Remove “${instance.name}”?`, detail: 'Its worlds, mods and settings go to the Recycle Bin.',
    });
    if (response !== 0) return false;
    await shell.trashItem(instances.instanceFolder(dirs, id));
    logs.delete(id);
    return true;
  },
  openFolder: async (id) => open((await get(id)).gameDir),

  async play(id) {
    notRunning(id);
    return exclusive(id, async ({ signal, onStatus }) => {
      const instance = await get(id);
      const player = await freshAccount();
      const install = await installInstance(dirs, instance, { signal, onStatus });
      signal.throwIfAborted();
      logs.set(id, []);
      crashes.delete(id);
      const started = Date.now();
      await instances.updateInstance(dirs, id, { lastPlayed: started });
      const child = await launch({ dirs, instance, install, account: player, memoryMb: instance.memoryMb, width: instance.width, height: instance.height, javaOptions: instance.javaOptions }, {
        onLog(lines) {
          const kept = logs.get(id) ?? [];
          kept.push(...lines);
          if (kept.length > 2000) kept.splice(0, kept.length - 2000);
          logs.set(id, kept);
          send('log', { id, lines });
        },
        async onExit(code) {
          running.delete(id);
          if (win?.isMinimized() && prefs().minimizeOnPlay) win.restore();
          const crash = code ? await files.newestCrash(instance, started).catch(() => null) : null;
          if (crash) crashes.set(id, crash);
          try { await instances.updateInstance(dirs, id, { playedMs: ((await get(id)).playedMs ?? 0) + Date.now() - started }); } catch (e) { console.error('playtime', e.message); }
          send('exit', { id, code, stopped: child.killed, crash: Boolean(crash) });
        },
      });
      if (child.exitCode === null) running.set(id, child);
      if (prefs().minimizeOnPlay && running.has(id)) win?.minimize();
      return true;
    });
  },
  cancelInstall() { installing?.controller.abort(); },
  stop(id) { running.get(id)?.kill(); },
  log: (id) => logs.get(id) ?? [],

  openCrash: (id) => (crashes.has(id) ? open(crashes.get(id)) : undefined),

  async searchContent(id, kind, name, text, offset) {
    const { game, loader } = await get(id);
    return source(name).search({ kind, text, offset, game, loader });
  },
  installContent: async (id, kind, name, project) => { notRunning(id); return mods.installContent(await get(id), name, source(name), project, kind); },
  listContent: async (id, kind) => mods.listContent(await get(id), kind),
  setEnabled: async (id, kind, file, enabled) => { notRunning(id); return mods.setEnabled(await get(id), kind, file, enabled); },
  async removeContent(id, kind, file) {
    notRunning(id);
    const instance = await get(id);
    await shell.trashItem(mods.contentPath(instance, kind, file));
    await mods.forgetContent(instance, kind, file);
  },
  async addFiles(id, kind) {
    notRunning(id);
    const instance = await get(id);
    const { canceled, filePaths } = await dialog.showOpenDialog(win, { title: 'Add files', properties: ['openFile', 'multiSelections'], filters: [kind === 'mods' ? { name: 'Mods', extensions: ['jar'] } : { name: 'Packs', extensions: ['zip'] }] });
    return canceled ? [] : mods.addFiles(instance, kind, filePaths);
  },
  findUpdates: async (id, kind) => mods.findUpdates(await get(id), kind, sources),
  async applyUpdates(id, kind, keys) {
    notRunning(id);
    const instance = await get(id);
    return exclusive('updates', async ({ signal, onStatus }) => {
      const manual = [];
      for (const [i, key] of keys.entries()) {
        signal.throwIfAborted();
        onStatus({ step: 'Updating', done: i, total: keys.length });
        const [name, project] = key.split(':');
        manual.push(...(await mods.installContent(instance, name, source(name), project, kind)).manual);
      }
      return { updated: keys.length - manual.length, manual };
    });
  },

  listWorlds: async (id) => files.listWorlds(await get(id)),
  openWorld: async (id, name) => open(files.worldPath(await get(id), name)),
  async backupWorld(id, name) { notRunning(id); return path.basename(await files.backupWorld(await get(id), name)); },
  openBackups: async (id) => { const folder = path.join(instances.instanceFolder(dirs, id), 'backups'); await fs.mkdir(folder, { recursive: true }); await open(folder); },
  async removeWorld(id, name, title) {
    notRunning(id);
    const target = files.worldPath(await get(id), name);
    const { response } = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Move to Recycle Bin', 'Cancel'], defaultId: 1, cancelId: 1, message: `Remove the world “${String(title).slice(0, 80)}”?`, detail: 'It goes to the Recycle Bin.' });
    if (response !== 0) return false;
    await shell.trashItem(target);
    return true;
  },
  listScreenshots: async (id) => files.listScreenshots(await get(id)),
  openScreenshot: async (id, name) => open(files.screenshotPath(await get(id), name)),
  copyScreenshot: async (id, name) => clipboard.writeImage(nativeImage.createFromPath(files.screenshotPath(await get(id), name))),
  removeScreenshot: async (id, name) => shell.trashItem(files.screenshotPath(await get(id), name)),

  listManual: async (id) => mods.listManual(await get(id)),
  async openManual(id, name) {
    const item = (await mods.listManual(await get(id))).find((m) => m.name === name);
    if (item) await openExternal(item.page);
  },
  collectManual: async (id) => { notRunning(id); return mods.collectManual(await get(id), app.getPath('downloads')); },

  searchPacks: (name, text, offset) => source(name).search({ kind: 'modpacks', text, offset }),
  packVersions: (name, project) => source(name).packVersions(project),
  installPack: (options) => exclusive('pack', (track) => installPack(dirs, {
    sourceName: options.source, project: options.project, versionId: options.versionId, name: options.name, sources: { ...sources, [options.source]: source(options.source) }, ...track,
  })),
  async importPack() {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, { title: 'Import a modpack', properties: ['openFile'], filters: [{ name: 'Modpacks', extensions: ['mrpack', 'zip'] }] });
    return canceled ? null : exclusive('pack', (track) => importPack(dirs, filePaths[0], { sources, ...track }));
  },

  checkUpdates: () => updates.check(),
  async setAutoUpdate(on) {
    settings.autoUpdate = Boolean(on);
    await writeJson(settingsFile, settings);
    updates.setAutomatic(settings.autoUpdate);
  },
  installUpdate() {
    if (running.size) throw new Error('Close Minecraft first, then update.');
    if (installing) throw new Error('Wait until the install has finished, then update.');
    updates.install();
  },

  async setCurseForgeKey(value) {
    const key = String(value ?? '').trim();
    if (!key) { await fs.rm(keyFile, { force: true }); delete sources.curseforge; return; }
    if (!/^[\x21-\x7e]+$/.test(key)) throw new Error('That does not look like an API key.');
    const candidate = curseforge({ key });
    await candidate.check();
    await saveSecret(keyFile, key);
    sources.curseforge = candidate;
  },
  async signIn() {
    if (!MICROSOFT_CLIENT_ID) throw new Error('Sign-in is not set up in this build yet. See README.md.');
    signIn?.abort();
    const controller = signIn = new AbortController();
    const start = await startSignIn(MICROSOFT_CLIENT_ID, controller.signal);
    finishSignIn(MICROSOFT_CLIENT_ID, start, controller.signal)
      .then(async (value) => { await saveAccount(value); send('signin', { ok: true }); })
      .catch((e) => { if (!controller.signal.aborted) send('signin', { ok: false, message: e.message }); });
    return { code: start.code, url: start.url };
  },
  cancelSignIn() { signIn?.abort(); },
  signOut: () => saveAccount(null),
  openExternal,

  async chooseDataFolder() {
    if (running.size || installing) throw new Error('Close the game first.');
    const { canceled, filePaths } = await dialog.showOpenDialog(win, { title: 'Choose where instances and game files are kept', properties: ['openDirectory', 'createDirectory'] });
    if (canceled) return false;
    settings.dataDir = path.basename(filePaths[0]) === 'AshlarLauncher' ? filePaths[0] : path.join(filePaths[0], 'AshlarLauncher');
    await writeJson(settingsFile, settings);
    useDataFolder();
    return true;
  },
};

ipcMain.handle('api', async (event, name, ...args) => {
  if (event.senderFrame !== win?.webContents.mainFrame || !Object.hasOwn(api, name)) return { error: 'Not allowed.' };
  try { return { value: await api[name](...args) }; } catch (e) {
    console.error(name, e);
    return { error: e.message };
  }
});

/** Pictures from an instance, for the interface: ashlar-file://shot/<instance>/<name> or ashlar-file://world/<instance>/<world>. */
protocol.registerSchemesAsPrivileged([{ scheme: 'ashlar-file', privileges: { standard: true, secure: true } }]);
async function picture(request) {
  try {
    const url = new URL(request.url), [id, name] = url.pathname.slice(1).split('/').map(decodeURIComponent);
    const instance = await get(id);
    const file = url.hostname === 'shot' ? files.screenshotPath(instance, name) : path.join(files.worldPath(instance, name), 'icon.png');
    const image = nativeImage.createFromBuffer(await fs.readFile(file));
    if (image.isEmpty()) return new Response(null, { status: 404 });
    const width = Math.min(Number(url.searchParams.get('w')) || 480, image.getSize().width);
    return new Response(image.resize({ width }).toJPEG(85), { headers: { 'Content-Type': 'image/jpeg' } });
  } catch { return new Response(null, { status: 404 }); }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1240, height: 800, minWidth: 900, minHeight: 600, backgroundColor: '#14191b', titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#a9b8b8', height: 40 }, title: 'Ashlar Launcher', icon: path.join(here, '../assets/icon.ico'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(here, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', (e) => {
    if (!running.size && !installing) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question', buttons: ['Keep open', 'Quit launcher'], defaultId: 0, cancelId: 0,
      message: installing ? 'An install is still running.' : 'Minecraft is still running.',
      detail: installing ? 'Quitting stops it. Finished game downloads are kept, but a modpack has to be installed again.' : 'The game may close or lose its log if you quit the launcher.',
    });
    if (choice === 0) e.preventDefault(); else installing?.controller.abort();
  });
  win.loadFile(path.join(here, '../renderer/index.html'));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.focus(); });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(async () => {
    settings = await readJson(settingsFile, {}).catch(() => ({}));
    useDataFolder();
    await loadAccount();
    await loadCurseForge();
    updates = createUpdates({
      updater: app.isPackaged ? electronUpdater.autoUpdater : null, supported: app.isPackaged,
      automatic: settings.autoUpdate !== false, onChange: () => send('update', updates.state),
    });
    protocol.handle('ashlar-file', picture);
    createWindow();
    if (app.isPackaged && settings.autoUpdate !== false) setTimeout(() => updates.check().catch((e) => console.error('update', e.message)), 3000);
  });
}
