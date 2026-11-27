// Runs after `npm install`. Newer npm versions can skip dependency install scripts, which leaves
// Electron without its app binary. If that happened, download it now.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const pkgDir = path.join(__dirname, '..', 'node_modules', 'electron');
const exe = path.join(pkgDir, 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

if (!fs.existsSync(pkgDir)) {
  console.log('[game-shelf] electron is not installed yet; skipping.');
} else if (fs.existsSync(exe)) {
  console.log('[game-shelf] Electron is ready.');
} else {
  console.log('[game-shelf] Downloading the Electron app binary…');
  execFileSync(process.execPath, [path.join(pkgDir, 'install.js')], { stdio: 'inherit' });
  console.log(fs.existsSync(exe) ? '[game-shelf] Electron is ready.' : '[game-shelf] Electron download failed; see above.');
}
