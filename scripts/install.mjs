import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PLUGIN_NAME = 'zotero-pdf-translator';
const RECEIPT_NAME = '.zotero-pdf-translator-install.json';
const SKIP_COPY_NAMES = new Set([
  '.git',
  '.github',
  '.codex-plugin',
  '.mcp.json',
  'node_modules',
  'release',
  'tmp',
  RECEIPT_NAME,
]);
const MANAGED_SUBDIRS = ['src', 'scripts', 'rules', 'skills', 'assets'];

function parseArgs(argv) {
  let home = os.homedir();
  let skipBuild = false;
  let json = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--skip-build') {
      skipBuild = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--home') {
      const next = argv[i + 1];
      if (!next) throw new Error('--home 需要传入目录路径');
      home = next;
      i += 1;
    } else if (arg.startsWith('--home=')) {
      const val = arg.slice('--home='.length).trim();
      if (!val) throw new Error('--home 需要传入目录路径');
      home = val;
    }
  }
  return { home: path.resolve(home), skipBuild, json };
}

function assertNodeVersion() {
  const [majorStr, minorStr] = process.versions.node.split('.');
  const major = Number(majorStr);
  const minor = Number(minorStr);
  if (!Number.isFinite(major) || major < 22 || (major === 22 && minor < 5)) {
    throw new Error(
      `需要 Node.js 22.5.0 或更高版本（内置 node:sqlite），当前版本为 ${process.version}`,
    );
  }
}

function computeDepsHash(dir) {
  const lockPath = path.join(dir, 'package-lock.json');
  const pkgPath = path.join(dir, 'package.json');
  const hash = crypto.createHash('sha256');
  if (fs.existsSync(lockPath)) hash.update(fs.readFileSync(lockPath));
  else if (fs.existsSync(pkgPath)) hash.update(fs.readFileSync(pkgPath));
  return hash.digest('hex').slice(0, 16);
}

function resolveNpmCommand() {
  const nodeDir = path.dirname(process.execPath);
  const envPathKey =
    Object.keys(process.env).find((k) => k.toLowerCase() === 'path') || 'PATH';
  const currentPath = process.env[envPathKey] || '';
  const pathSep = process.platform === 'win32' ? ';' : ':';
  const env = {
    ...process.env,
    [envPathKey]: `${nodeDir}${pathSep}${currentPath}`,
  };

  const npmCliCandidates =
    process.platform === 'win32'
      ? [path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js')]
      : [
          path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
          path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
        ];
  for (const cliPath of npmCliCandidates) {
    if (fs.existsSync(cliPath)) {
      return { command: process.execPath, prefixArgs: [cliPath], shell: false, env };
    }
  }

  const siblingNpm = path.join(nodeDir, process.platform === 'win32' ? 'npm.cmd' : 'npm');
  if (fs.existsSync(siblingNpm)) {
    return { command: siblingNpm, prefixArgs: [], shell: process.platform === 'win32', env };
  }

  return { command: 'npm', prefixArgs: [], shell: process.platform === 'win32', env };
}

function runNpm(args, cwd, quiet, allowFail = false) {
  const npm = resolveNpmCommand();
  const res = spawnSync(npm.command, [...npm.prefixArgs, ...args], {
    cwd,
    env: npm.env,
    stdio: quiet ? 'pipe' : 'inherit',
    shell: npm.shell,
    encoding: 'utf-8',
  });
  if (res.error) {
    if (allowFail) return false;
    throw res.error;
  }
  if (res.status !== 0) {
    if (allowFail) return false;
    const detail = quiet ? `\n${res.stderr || res.stdout || ''}`.trim() : '';
    throw new Error(
      `npm ${args.join(' ')} 执行失败 (退出码 ${res.status})${detail ? `: ${detail}` : ''}`,
    );
  }
  return true;
}

function pruneStaleEntries(srcDir, dstDir) {
  if (!fs.existsSync(srcDir) || !fs.existsSync(dstDir)) return;
  for (const entry of fs.readdirSync(dstDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (!fs.existsSync(srcPath)) {
      try {
        fs.rmSync(dstPath, { recursive: true, force: true });
      } catch (err) {
        if (err?.code !== 'EPERM' && err?.code !== 'EBUSY') throw err;
      }
    } else if (entry.isDirectory()) {
      pruneStaleEntries(srcPath, dstPath);
    }
  }
}

function hasPrebuiltDist(dir) {
  return (
    fs.existsSync(path.join(dir, 'dist', 'mcp-server.mjs')) &&
    fs.existsSync(path.join(dir, 'dist', 'app.html')) &&
    fs.existsSync(path.join(dir, 'dist', 'pdf-assets', 'cmaps'))
  );
}

function main() {
  assertNodeVersion();

  const { home, skipBuild, json } = parseArgs(process.argv.slice(2));
  const sourceDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const pluginJsonPath = path.join(sourceDir, 'plugin.json');
  const packageJsonPath = path.join(sourceDir, 'package.json');

  if (!fs.existsSync(pluginJsonPath) || !fs.existsSync(packageJsonPath)) {
    throw new Error('缺少 plugin.json 或 package.json，请在完整的 zotero-pdf-translator 目录中运行安装器');
  }

  const pluginMeta = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf-8'));
  const pkgMeta = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'));
  if (pluginMeta.name !== PLUGIN_NAME) {
    throw new Error(`plugin.json 的 name 应为 "${PLUGIN_NAME}"，实际为 "${pluginMeta.name}"`);
  }

  const version = String(pluginMeta.version || pkgMeta.version || '1.0.0');
  const targetDir = path.join(home, '.gemini', 'config', 'plugins', PLUGIN_NAME);
  const isSameDir = path.resolve(sourceDir) === path.resolve(targetDir);
  const receiptPath = path.join(targetDir, RECEIPT_NAME);
  const sourceHasDist = hasPrebuiltDist(sourceDir);

  let prevReceipt = null;
  if (fs.existsSync(receiptPath)) {
    try {
      prevReceipt = JSON.parse(fs.readFileSync(receiptPath, 'utf-8'));
    } catch {
      prevReceipt = null;
    }
  }

  if (!isSameDir) {
    fs.mkdirSync(targetDir, { recursive: true });
    fs.cpSync(sourceDir, targetDir, {
      recursive: true,
      force: true,
      filter: (src) => {
        const rel = path.relative(sourceDir, src);
        if (!rel) return true;
        const firstSegment = rel.split(path.sep)[0];
        if (firstSegment === 'dist' && !sourceHasDist) return false;
        return !SKIP_COPY_NAMES.has(firstSegment);
      },
    });
    for (const sub of MANAGED_SUBDIRS) {
      pruneStaleEntries(path.join(sourceDir, sub), path.join(targetDir, sub));
    }
  }

  const depsHash = computeDepsHash(targetDir);
  const targetHasDist = hasPrebuiltDist(targetDir);
  let ranNpmInstall = false;
  let ranBuild = false;

  const hasNodeModules = fs.existsSync(path.join(targetDir, 'node_modules'));
  const depsChanged = !prevReceipt || prevReceipt.depsHash !== depsHash;
  const needBuild = !skipBuild && !targetHasDist;

  if (!hasNodeModules || depsChanged) {
    if (!needBuild && targetHasDist) {
      // Prebuilt release package: install runtime dependencies only (faster, no esbuild needed)
      runNpm(['install', '--omit=dev', '--no-audit', '--no-fund'], targetDir, json);
    } else {
      const hasLock = fs.existsSync(path.join(targetDir, 'package-lock.json'));
      const ciOk = hasLock ? runNpm(['ci', '--no-audit', '--no-fund'], targetDir, json, true) : false;
      if (!ciOk) {
        runNpm(['install', '--no-audit', '--no-fund'], targetDir, json);
      }
    }
    ranNpmInstall = true;
  }

  if (needBuild) {
    runNpm(['run', 'build'], targetDir, json);
    ranBuild = true;
  }

  // Pin exact Node executable path into installed mcp_config.json and hooks.json
  const nodePath = process.execPath.replace(/\\/g, '/');

  const mcpConfigPath = path.join(targetDir, 'mcp_config.json');
  if (fs.existsSync(mcpConfigPath)) {
    const mcpConfig = JSON.parse(fs.readFileSync(mcpConfigPath, 'utf-8'));
    const readerServer = mcpConfig?.mcpServers?.reader;
    if (readerServer) {
      readerServer.command = nodePath;
      fs.writeFileSync(mcpConfigPath, JSON.stringify(mcpConfig, null, 2) + '\n', 'utf-8');
    }
  }

  const hooksPath = path.join(targetDir, 'hooks.json');
  if (fs.existsSync(hooksPath)) {
    const hooksRaw = fs.readFileSync(hooksPath, 'utf-8');
    const updatedHooks = hooksRaw.replace(
      /"command":\s*"(?:node|\\"[^"]+\\")\s+scripts\/context-hook\.mjs"/g,
      `"command": "\\"${nodePath}\\" scripts/context-hook.mjs"`,
    );
    if (updatedHooks !== hooksRaw) {
      fs.writeFileSync(hooksPath, updatedHooks, 'utf-8');
    }
  }

  const receipt = {
    id: PLUGIN_NAME,
    version,
    depsHash,
    installedAt: new Date().toISOString(),
    nodePath,
    platform: process.platform,
  };
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n', 'utf-8');

  if (json) {
    console.log(
      JSON.stringify({
        ok: true,
        ...receipt,
        targetDir,
        ranNpmInstall,
        ranBuild,
        usedPrebuiltDist: targetHasDist && !ranBuild,
      }),
    );
  } else {
    console.log(`\n✅ 已安装 文献划词翻译阅读器 (${PLUGIN_NAME} v${version}) -> ${targetDir}`);
    console.log(`   Node 路径已自动绑定为: ${nodePath}`);
    console.log('\n接下来：');
    console.log('  1. 在 Antigravity 对话窗口右侧边栏点击「+」→ 选择「文献翻译」即可打开。');
    console.log('  2. 若尚未显示新插件，刷新界面或重启一次 Antigravity 即可自动加载。');
  }
}

try {
  main();
} catch (err) {
  console.error(`安装失败: ${err?.message || err}`);
  process.exit(1);
}
