// Adds (or with --remove, removes) a "Game Shelf" entry in the Windows Start menu.
//   npm run shortcut          → Start menu → Game Shelf
//   npm run shortcut:remove   → removes it
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

if (process.platform !== 'win32') { console.log('Start menu shortcuts are Windows-only.'); process.exit(0); }

const root = path.resolve(__dirname, '..');
const programs = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
const lnk = path.join(programs, 'Game Shelf.lnk');

if (process.argv.includes('--remove')) {
  if (fs.existsSync(lnk)) { fs.rmSync(lnk); console.log(`Removed ${lnk}`); } else console.log('No Start menu entry to remove.');
  process.exit(0);
}

const exe = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
if (!fs.existsSync(exe)) { console.error('Run `npm install` first.'); process.exit(1); }

// Paths go through environment variables so quotes and spaces can't break the PowerShell command.
execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
  $s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:GS_LNK)
  $s.TargetPath = $env:GS_EXE
  $s.Arguments = '"' + $env:GS_ROOT + '"'
  $s.WorkingDirectory = $env:GS_ROOT
  $s.IconLocation = $env:GS_ICON + ',0'
  $s.Description = 'Your games on an animated shelf (Ctrl+Alt+G brings it to the front)'
  $s.Save()`], {
  env: { ...process.env, GS_LNK: lnk, GS_EXE: exe, GS_ROOT: root, GS_ICON: path.join(root, 'assets', 'icon.ico') },
  stdio: 'inherit',
});
console.log(`Added "Game Shelf" to the Start menu (${lnk}).`);
