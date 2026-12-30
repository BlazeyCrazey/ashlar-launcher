// Runs when the app is packed, before the installer is made: compiles the installer's window (Setup.cs).
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const size = (folder) => fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).reduce((sum, f) => sum + fs.statSync(path.join(f.parentPath, f.name)).size, 0);

exports.default = async ({ appOutDir, packager }) => {
  const unpacked = size(appOutDir), { productFilename, version } = packager.appInfo;
  const out = path.join(packager.projectDir, 'dist', 'setup');
  fs.mkdirSync(out, { recursive: true });
  // The packed size is only known later; Electron apps shrink to about a third, and it counts for 10% of the bar.
  fs.writeFileSync(path.join(out, 'Build.cs'), `static class Build { public const string Name = ${JSON.stringify(productFilename)}, Version = ${JSON.stringify(version)}; public const long Unpacked = ${unpacked}L, Packed = ${Math.round(unpacked / 3.1)}L; }\n`);
  execFileSync(path.join(process.env.windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), [
    '/nologo', '/target:winexe', '/optimize', '/codepage:65001', '/warnaserror', `/out:${path.join(out, 'setup-window.exe')}`,
    `/win32icon:${path.join(packager.projectDir, 'src', 'assets', 'icon.ico')}`, `/win32manifest:${path.join(__dirname, 'setup.manifest')}`,
    '/r:System.dll', '/r:System.Core.dll', '/r:System.Drawing.dll', '/r:System.Windows.Forms.dll', path.join(__dirname, 'Setup.cs'), path.join(out, 'Build.cs'),
  ], { stdio: 'inherit' });
};
