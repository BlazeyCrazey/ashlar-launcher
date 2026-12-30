const EVERY = 6 * 60 * 60 * 1000;

/**
 * Keeps the launcher up to date. `updater` is electron-updater's autoUpdater.
 * status: unsupported | idle | checking | current | downloading | ready | error
 */
export function createUpdates({ updater, supported, automatic, onChange = () => {} }) {
  let state = { status: supported ? 'idle' : 'unsupported' }, timer;
  const set = (next) => { state = next; onChange(state); };

  const setAutomatic = (on) => {
    automatic = on;
    clearInterval(timer);
    if (!supported) return;
    updater.autoInstallOnAppQuit = on;
    if (on) { timer = setInterval(() => check().catch(() => {}), EVERY); timer.unref?.(); }
  };

  async function check() {
    if (!supported) throw new Error('Updates only work in the installed launcher.');
    if (['checking', 'downloading', 'ready'].includes(state.status)) return state;
    set({ status: 'checking' });
    try {
      const result = await updater.checkForUpdates();
      // A found update is downloaded right away; its events set the state from here on.
      if (result?.downloadPromise) result.downloadPromise.catch(() => {});
      else if (state.status === 'checking') set({ status: 'current' });
    } catch (e) {
      const none = e.code === 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' || /No published versions/.test(e.message);
      const message = none ? 'No release has been published yet.' : 'Could not check for updates.';
      set({ status: 'error', message });
      throw new Error(message);
    }
    return state;
  }

  if (supported) {
    updater.autoDownload = true;
    updater.on('update-available', ({ version }) => set({ status: 'downloading', version, percent: 0 }));
    updater.on('download-progress', ({ percent }) => { if (state.status === 'downloading') set({ ...state, percent: Math.floor(percent) }); });
    updater.on('update-downloaded', ({ version }) => set({ status: 'ready', version }));
    updater.on('error', () => { if (state.status === 'downloading') set({ status: 'error', message: 'The update could not be downloaded.' }); });
  }
  setAutomatic(automatic);

  return {
    check, setAutomatic,
    get state() { return { ...state, automatic }; },
    install() {
      if (state.status !== 'ready') throw new Error('There is no update to install yet.');
      updater.quitAndInstall(true, true); // no installer windows; open the launcher again afterwards
    },
  };
}
