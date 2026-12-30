# Ashlar Launcher

A Minecraft: Java Edition launcher for Windows. Each instance has its own version, mods and worlds.

This is an early version, still in development.

- Vanilla, Fabric, Quilt, Forge (1.13 and newer) and NeoForge
- Installs the right Java for each version
- Finds and adds mods, resource packs and shaders from Modrinth and CurseForge, along with the mods they need
- Updates installed mods and packs, and turns them on or off
- Installs modpacks from both, or from a `.mrpack` or CurseForge `.zip` file
- Exports an instance as a `.mrpack`, without worlds, logs or account files
- Backs up worlds, and shows screenshots and the game log
- Groups, copies and covers for instances, with their own memory, window size and Java options
- Starts Mojang's demo until you sign in with an account that owns the game

## Run it

    npm install
    npm start

If Electron reports that it is missing, run `node node_modules/electron/install.js` once.

## Microsoft sign-in

Players sign in on Microsoft's own page. The launcher never sees their password. It uses the sign-in to check that the player owns Minecraft: Java Edition, to get their player name, and to start the game. Sign-in tokens are encrypted and kept only on the player's computer. Without a signed-in account that owns the game, only Mojang's demo starts.

Mojang's approval of this launcher's application ID is pending, so sign-in does not finish yet.

If you build your own version, use your own application ID:

1. In the [Azure portal](https://portal.azure.com), under **App registrations**, register an application for **Personal accounts only**.
2. Under **Authentication**, turn on **Allow public client flows**.
3. Put the **Application (client) ID** in `src/config.js`. It is public, not a secret. Never add a client secret.
4. Ask for approval with [Mojang's review form](https://aka.ms/mce-reviewappid).

## CurseForge

CurseForge only answers apps that have an API key. Get one at [console.curseforge.com](https://console.curseforge.com), then choose CurseForge in the launcher's mod or modpack search and paste it in. It is encrypted, stays on your computer, and is only sent to the CurseForge API. Never put a key in this repository.

Some authors only allow downloads from the CurseForge website. The launcher lists those files, opens their pages, and picks the files up from your Downloads folder.

## Updates

The installed launcher checks this repository's releases, downloads a newer version in the background and installs it when you close the launcher. You can turn that off in Settings.

To publish a version:

1. Raise `version` in `package.json` and commit it.
2. Run `npm run dist`.
3. Create a GitHub release tagged `v` plus the version, and attach three files from `dist/`: the installer, its `.blockmap`, and `latest.yml`. Without `latest.yml`, launchers will not see the update.

## Other commands

| Command | What it does |
|---|---|
| `npm test` | Unit tests |
| `npm run smoke -- fabric 1.21.4` | Really installs and starts a version, in `.testdata/` |
| `npm run icon` | Redraws the app icon from `icon.svg` and `icon-small.svg` in `src/assets/` |
| `npm run dist` | Builds the Windows installer in `dist/` |

## Where things are

- `src/core`: installing, launching, sign-in, mods, worlds, export. No Electron code, so it can be tested alone.
- `src/main`: the desktop window and what the interface is allowed to do.
- `src/renderer`: the interface.
- `build`: the installer. `Setup.cs` is its window, compiled with the C# compiler that comes with Windows.

Instances are stored in the app's data folder. You can change that in Settings.
Setting `ASHLAR_HOME` keeps everything in another folder, which is useful for testing.

Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.

## License

[MIT](LICENSE)
