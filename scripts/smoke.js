// Installs a real instance and starts it in Mojang's demo mode, then closes it again.
// Usage: node scripts/smoke.js [loader] [game] [--install-only]
import path from 'node:path';
import { layout } from '../src/core/store.js';
import { getManifest } from '../src/core/versions.js';
import { listLoaderVersions, pickLoader } from '../src/core/loaders.js';
import { createInstance } from '../src/core/instances.js';
import { installInstance } from '../src/core/install.js';
import { launch } from '../src/core/launch.js';

const [loader = 'vanilla', wanted] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const dirs = layout(path.resolve('.testdata'));
const game = wanted ?? (await getManifest(dirs)).latest.release;
const loaderVersion = loader === 'vanilla' ? null : pickLoader(await listLoaderVersions(loader, game));
const instance = await createInstance(dirs, { name: `Smoke ${loader}`, game, loader, loaderVersion, memoryMb: 2048 });
console.log(`${loader} ${loaderVersion ?? ''} on ${game}`);
let step;
const started = Date.now();
const install = await installInstance(dirs, instance, { onStatus: (s) => { if (s.step !== step) console.log(`${((Date.now() - started) / 1000).toFixed(0)}s ${(step = s.step)}`); } });
if (process.argv.includes('--install-only')) process.exit(0);

const lines = [];
let exited = null;
const child = await launch({ dirs, instance, install, account: null, memoryMb: 2048, width: 854, height: 480 }, {
  onLog: (l) => lines.push(...l), onExit: (code) => { exited = code; },
});
const ready = () => lines.some((l) => /Created: \d+x\d+.*atlas|Sound engine started|OpenAL initialized/i.test(l));
const limit = Date.now() + 60_000;
while (exited === null && !ready() && Date.now() < limit) await new Promise((r) => setTimeout(r, 250));
const ok = exited === null && ready();
if (exited === null) child.kill();
console.log(lines.slice(ok ? -8 : -40).join('\n'));
console.log(ok ? 'PASS: the game reached its title screen loading stage' : `FAIL: exit code ${exited}`);
process.exit(ok ? 0 : 1);
