import os from 'node:os';

const OS = { win32: 'windows', darwin: 'osx', linux: 'linux' };
export const currentPlatform = () => ({
  name: OS[process.platform], version: os.release(), arch: { ia32: 'x86', x64: 'x86_64', arm64: 'arm64' }[process.arch] ?? process.arch,
});

const compareVersions = (a, b) => {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
};

function matches(rule, features, platform) {
  const { os: want } = rule;
  if (want) {
    if (want.name && want.name !== platform.name) return false;
    if (want.arch && want.arch !== platform.arch) return false;
    if (want.version && !new RegExp(want.version).test(platform.version)) return false;
    if (want.versionRange?.min && compareVersions(platform.version, want.versionRange.min) < 0) return false;
    if (want.versionRange?.max && compareVersions(platform.version, want.versionRange.max) >= 0) return false;
  }
  return Object.entries(rule.features ?? {}).every(([key, value]) => Boolean(features[key]) === value);
}

/** Mojang rules: the last matching rule wins; with rules but no match, the answer is no. */
export function allowed(rules, features = {}, platform = currentPlatform()) {
  if (!rules?.length) return true;
  let result = false;
  for (const rule of rules) if (matches(rule, features, platform)) result = rule.action === 'allow';
  return result;
}

export function expandArguments(list = [], values = {}, features = {}, platform = currentPlatform()) {
  return list
    .flatMap((entry) => (typeof entry === 'string' ? [entry] : allowed(entry.rules, features, platform) ? [entry.value].flat() : []))
    .map((text) => text.replace(/\$\{([^}]+)\}/g, (whole, key) => values[key] ?? whole));
}
