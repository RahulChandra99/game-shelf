// Regenerates the README screenshots from the demo library (fictional games only):
//   npm run screenshots   → docs/screenshots/*.png
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const electron = require('electron'); // path to the Electron binary when required from Node
const out = path.join(root, 'docs', 'screenshots');

const r = spawnSync(electron, [root, '--demo'], {
  env: { ...process.env, GAME_SHELF_SCREENSHOTS: out },
  stdio: 'inherit',
});
process.exit(r.status ?? 1);
