import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MICROSOFT_CLIENT_ID } from '../config.js';
import { layout, readJson, writeJson } from '../core/store.js';
import { getManifest } from '../core/versions.js';
import { listLoaderVersions } from '../core/loaders.js';
import * as instances from '../core/instances.js';
import * as mods from '../core/mods.js';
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
const logs = new Map(); // instance id -> recent lines

const send = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };
const useDataFolder = () => { dirs = layout(settings.dataDir ?? path.join(process.env.ASHLAR_HOME ? path.resolve(process.env.ASHLAR_HOME) : app.getPath('userData'), 'data')); };

async function saveSecret(file, text) {
  if (!safeStorage.isEncryptionAvailable()) return; // keep it for this session only
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, safeStorage.encryptString(text));
}
async function loadCurseForge() {
  try { sources.curseforge = curseforge({ key: process.env.ASHLAR_CURSEFORGE_KEY || safeStorage.decryptString(await fs.readFile(keyFile)) }); } catch { delete sources.curseforge; }
}
const source = (name) => {
  if (!['modrinth', 'curseforge'].includes(name)) throw new Error('Unknown source.');
  if (!sources[name]) throw new Error('Add a CurseForge API key first.');
  return sources[name];
};

async function loadAccount() {
  try { account = JSON.parse(safeStorage.decryptString(await fs.readFile(accountFile))); } catch { account = null; }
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
      signInReady: Boolean(MICROSOFT_CLIENT_ID), curseforge: Boolean(sources.curseforge), update: updates.state, dataDir: dirs.root, running: [...running.keys()], installing: installing?.id ?? null, version: app.getVersion(),
    };
  },
  async versions() {
    const { latest, versions } = await getManifest(dirs);
    return { latest, versions: versions.map(({ id, type }) => ({ id, type })) };
  },
  loaderVersions: (loader, game) => listLoaderVersions(loader, game),
  createInstance: (options) => instances.createInstance(dirs, options),
  updateInstance: (id, { name, memoryMb }) => instances.updateInstance(dirs, id, { name, memoryMb }),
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
  async openFolder(id) { const error = await shell.openPath((await get(id)).gameDir); if (error) throw new Error(error); },

  async play(id) {
    notRunning(id);
    return exclusive(id, async ({ signal, onStatus }) => {
      const instance = await get(id);
      const player = await freshAccount();
      const install = await installInstance(dirs, instance, { signal, onStatus });
      signal.throwIfAborted();
      logs.set(id, []);
      const child = await launch({ dirs, instance, install, account: player, memoryMb: instance.memoryMb }, {
        onLog(lines) {
          const kept = logs.get(id) ?? [];
          kept.push(...lines);
          if (kept.length > 2000) kept.splice(0, kept.length - 2000);
          logs.set(id, kept);
          send('log', { id, lines });
        },
        onExit(code) { running.delete(id); send('exit', { id, code, stopped: child.killed }); },
      });
      if (child.exitCode === null) running.set(id, child);
      await instances.updateInstance(dirs, id, { lastPlayed: Date.now() });
      return true;
    });
  },
  cancelInstall() { installing?.controller.abort(); },
  stop(id) { running.get(id)?.kill(); },
  log: (id) => logs.get(id) ?? [],

  async searchMods(id, name, text, offset) {
    const { game, loader } = await get(id);
    return source(name).search({ type: 'mod', text, offset, game, loader });
  },
  installMod: async (id, name, project) => { notRunning(id); return mods.installMod(await get(id), name, source(name), project); },
  listManual: async (id) => mods.listManual(await get(id)),
  async openManual(id, name) {
    const item = (await mods.listManual(await get(id))).find((m) => m.name === name);
    if (item) await openExternal(item.page);
  },
  collectManual: async (id) => { notRunning(id); return mods.collectManual(await get(id), app.getPath('downloads')); },

  searchPacks: (name, text, offset) => source(name).search({ type: 'modpack', text, offset }),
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
  listMods: async (id) => mods.listMods(await get(id)),
  setModEnabled: async (id, file, enabled) => { notRunning(id); return mods.setModEnabled(await get(id), file, enabled); },
  async removeMod(id, file) {
    notRunning(id);
    const instance = await get(id);
    await shell.trashItem(mods.modPath(instance, file));
    await mods.forgetMod(instance, file);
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

function createWindow() {
  win = new BrowserWindow({
    width: 1120, height: 720, minWidth: 820, minHeight: 560, backgroundColor: '#1d2224', title: 'Ashlar Launcher', icon: path.join(here, '../assets/icon.ico'), autoHideMenuBar: true,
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
    createWindow();
    if (app.isPackaged && settings.autoUpdate !== false) setTimeout(() => updates.check().catch((e) => console.error('update', e.message)), 3000);
  });
}
