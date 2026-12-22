import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const version = pkg.version || '1.0.0';
const releaseDir = path.join(rootDir, 'release');
const bundleName = `zotero-pdf-translator-v${version}`;
const stageDir = path.join(releaseDir, bundleName);
const zipPath = path.join(releaseDir, `${bundleName}.zip`);

// Ensure dist/ is built
if (
  !fs.existsSync(path.join(rootDir, 'dist', 'mcp-server.mjs')) ||
  !fs.existsSync(path.join(rootDir, 'dist', 'app.html'))
) {
  throw new Error('缺少 dist/ 构建产物，请先运行 npm run build');
}

fs.rmSync(stageDir, { recursive: true, force: true });
fs.mkdirSync(stageDir, { recursive: true });
if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

const INCLUDE_ITEMS = [
  'plugin.json',
  '.codex-plugin',
  '.mcp.json',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'mcp_config.json',
  'hooks.json',
  'README.md',
  'CHANGELOG.md',
  'LICENSE',
  'assets',
  'rules',
  'skills',
  'scripts',
  'src',
  'dist',
];

for (const item of INCLUDE_ITEMS) {
  const srcPath = path.join(rootDir, item);
  if (!fs.existsSync(srcPath)) continue;
  fs.cpSync(srcPath, path.join(stageDir, item), { recursive: true });
}

if (process.platform === 'win32') {
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Compress-Archive -Path '${stageDir.replace(/'/g, "''")}' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`,
    ],
    { stdio: 'inherit', windowsHide: true },
  );
} else {
  execFileSync('zip', ['-r', '-q', zipPath, bundleName], {
    cwd: releaseDir,
    stdio: 'inherit',
  });
}

const hash = crypto
  .createHash('sha256')
  .update(fs.readFileSync(zipPath))
  .digest('hex');
const shaPath = path.join(releaseDir, 'SHA256SUMS.txt');
fs.writeFileSync(shaPath, `${hash}  ${path.basename(zipPath)}\n`, 'utf8');

// Clean staging folder so release/ only holds final distributables
fs.rmSync(stageDir, { recursive: true, force: true });

const sizeMb = (fs.statSync(zipPath).size / (1024 * 1024)).toFixed(2);
console.log(`Packaged release archive successfully:`);
console.log(`  - ${zipPath} (${sizeMb} MiB)`);
console.log(`  - ${shaPath} (sha256: ${hash.slice(0, 16)}...)`);
