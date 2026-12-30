import path from 'node:path';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { expandArguments } from './rules.js';
import { VERSION } from './version.js';

/** Split extra Java options the way a shell would, keeping quoted parts together. */
export function splitOptions(text = '') {
  return [...text.matchAll(/(?:[^\s"]+|"[^"]*")+/g)].map(([part]) => part.replaceAll('"', ''));
}

/** Build the Java command line. Without an account the game starts in Mojang's own demo mode. */
export function buildCommand({ dirs, instance, install, account, memoryMb = 4096, width, height, javaOptions }) {
  const { version, nativesDir, logConfig, clientJar, classpath } = install;
  // Demo mode arrived in 1.3; older versions would ignore the flag and start the full game.
  if (!account && new Date(version.releaseTime) < new Date('2012-07-25')) throw new Error('This version has no demo. Sign in to play it.');
  const features = { is_demo_user: !account, has_custom_resolution: Boolean(width && height) };
  const legacyAssets = path.join(dirs.assets, 'virtual', version.assetIndex.id);
  const values = {
    auth_player_name: account?.name ?? 'Player',
    auth_uuid: account?.id ?? '00000000000000000000000000000000',
    auth_access_token: account?.token ?? '0', auth_session: account ? `token:${account.token}:${account.id}` : '-',
    auth_xuid: account?.xuid ?? '', clientid: account?.clientId ?? '',
    user_type: account ? 'msa' : 'legacy', user_properties: '{}',
    version_name: version.id, version_type: version.type, game_directory: instance.gameDir,
    assets_root: dirs.assets, assets_index_name: version.assetIndex.id, game_assets: legacyAssets,
    natives_directory: nativesDir, library_directory: dirs.libraries, classpath_separator: path.delimiter,
    launcher_name: 'AshlarLauncher', launcher_version: VERSION,
    classpath: [...classpath, clientJar].join(path.delimiter),
    resolution_width: String(width ?? ''), resolution_height: String(height ?? ''),
  };
  const expand = (list) => expandArguments(list, values, features);
  const jvm = version.arguments?.jvm ? expand(version.arguments.jvm)
    : expand(['-Djava.library.path=${natives_directory}', '-Dminecraft.launcher.brand=${launcher_name}', '-cp', '${classpath}']);
  const game = version.arguments?.game ? expand(version.arguments.game) : expand(version.minecraftArguments.split(' '));
  if (!version.arguments?.game) {
    if (!account) game.push('--demo');
    if (width && height) game.push('--width', String(width), '--height', String(height));
  }
  const logging = logConfig ? [version.logging.client.argument.replace('${path}', logConfig)] : [];
  // Mojang's tuned defaults first; the instance's memory setting goes last and wins.
  const tuning = expand(version.arguments?.['default-user-jvm']);
  const memory = [`-Xmx${memoryMb}M`, ...splitOptions(javaOptions)];
  return { command: install.java, args: [...tuning, ...memory, ...jvm, ...logging, version.mainClass, ...game], cwd: instance.gameDir };
}

/** log4j's XML output, turned back into plain lines. */
export function plainLog(text) {
  return text
    .replace(/[ \t]*<log4j:Event[^>]*?level="(\w+)"[^>]*?>\s*(?:<log4j:Message>)?\s*/g, '[$1] ')
    .replace(/<!\[CDATA\[|\]\]>|<\/?log4j:[^>]*>/g, '')
    .split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim());
}

export async function launch(options, { onLog = () => {}, onExit = () => {} } = {}) {
  const { command, args, cwd } = buildCommand(options);
  await fs.mkdir(cwd, { recursive: true });
  const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  const secret = options.account?.token;
  for (const stream of [child.stdout, child.stderr]) {
    let rest = '';
    stream.setEncoding('utf8').on('data', (chunk) => {
      const text = rest + chunk;
      const end = text.lastIndexOf('\n') + 1;
      rest = text.slice(end);
      const lines = plainLog(text.slice(0, end)).map((l) => (secret ? l.replaceAll(secret, '[hidden]') : l));
      if (lines.length) onLog(lines);
    });
  }
  await new Promise((resolve, reject) => child.once('spawn', resolve).once('error', reject));
  child.once('close', (code) => onExit(code));
  return child;
}
