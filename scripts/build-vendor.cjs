const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const tsc = path.join(root, 'node_modules/typescript/bin/tsc');
for (const name of ['conf', 'ui']) {
  const config = path.join(root, 'vendor', name, 'tsconfig.earloop.json');
  execFileSync(process.execPath, [tsc, '-p', config], { stdio: 'inherit' });
}

function copyAssets(directory, target) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const from = path.join(directory, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) {
      copyAssets(from, to);
    } else if (/\.(scss|css|svg|png|woff2?|ttf)$/.test(entry.name)) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
    }
  }
}

copyAssets(path.join(root, 'vendor/ui/src'), path.join(root, 'vendor/ui/lib'));
