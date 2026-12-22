import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PLUGIN_NAME = 'zotero-pdf-translator';
const MCP_SERVER_NAME = 'zotero_pdf_translator';
const RECEIPT_NAME = '.zotero-pdf-translator-codex-install.json';
const SKIP_COPY_NAMES = new Set([
  '.git',
  '.github',
  'node_modules',
  'release',
  'tmp',
  'rules',
  'hooks.json',
  'mcp_config.json',
  '.zotero-pdf-translator-install.json',
  RECEIPT_NAME,
]);
const MANAGED_SUBDIRS = ['src', 'scripts', 'skills', 'assets', '.codex-plugin'];

function parseArgs(argv) {
  let home = os.homedir();
  let customDataDir = '';
  let shareAntigravityData = false;
  let skipBuild = false;
  let json = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--skip-build') {
      skipBuild = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--share-antigravity-data') {
      shareAntigravityData = true;
    } else if (arg === '--home') {
      const next = argv[i + 1];
      if (!next) throw new Error('--home 需要传入目录路径');
      home = next;
      i += 1;
    } else if (arg.startsWith('--home=')) {
      const val = arg.slice('--home='.length).trim();
      if (!val) throw new Error('--home 需要传入目录路径');
      home = val;
    } else if (arg === '--data-dir') {
      const next = argv[i + 1];
      if (!next) throw new Error('--data-dir 需要传入目录路径');
      customDataDir = next;
      i += 1;
    } else if (arg.startsWith('--data-dir=')) {
      customDataDir = arg.slice('--data-dir='.length).trim();
    }
  }
  return {
    home: path.resolve(home),
    customDataDir: customDataDir ? path.resolve(customDataDir) : '',
    shareAntigravityData,
    skipBuild,
    json,
  };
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

function tomlBasicString(val) {
  return JSON.stringify(String(val));
}

export function upsertCodexMcpServerToml(existingRaw, serverName, opts) {
  const eol = existingRaw.includes('\r\n') ? '\r\n' : '\n';
  const cleanRaw = existingRaw.replace(/^\uFEFF/, '');
  const lines = cleanRaw ? cleanRaw.split(/\r?\n/) : [];
  const headerRe = new RegExp(`^\\s*\\[\\s*mcp_servers\\.${serverName}(?:\\.|\\s*\\])`);
  const anyTableRe = /^\s*\[/;

  const kept = [];
  let skipping = false;
  for (const line of lines) {
    if (anyTableRe.test(line)) {
      if (headerRe.test(line)) {
        skipping = true;
        continue;
      }
      skipping = false;
    }
    if (!skipping) {
      kept.push(line);
    }
  }

  while (kept.length > 0 && kept[kept.length - 1].trim() === '') {
    kept.pop();
  }

  const block = [
    `[mcp_servers.${serverName}]`,
    `command = ${tomlBasicString(opts.command)}`,
    `args = [${opts.args.map(tomlBasicString).join(', ')}]`,
    `env_vars = [${opts.envVars.map(tomlBasicString).join(', ')}]`,
    `startup_timeout_sec = ${opts.startupTimeoutSec}`,
    `tool_timeout_sec = ${opts.toolTimeoutSec}`,
  ];

  const outLines = kept.length > 0 ? [...kept, '', ...block, ''] : [...block, ''];
  return outLines.join(eol);
}

function atomicWriteFile(filePath, content) {
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, content, 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

function main() {
  assertNodeVersion();

  const { home, customDataDir, shareAntigravityData, skipBuild, json } = parseArgs(
    process.argv.slice(2),
  );
  const sourceDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const packageJsonPath = path.join(sourceDir, 'package.json');

  if (!fs.existsSync(packageJsonPath)) {
    throw new Error('缺少 package.json，请在完整的 zotero-pdf-translator 目录中运行 Codex 安装器');
  }

  const pkgMeta = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'));
  const version = String(pkgMeta.version || '1.8.0');

  const codexHome = path.join(home, '.codex');
  const targetDir = path.join(codexHome, PLUGIN_NAME);
  const dataDir = customDataDir
    ? customDataDir
    : shareAntigravityData
      ? path.join(home, '.gemini', 'antigravity', 'plugin_data', PLUGIN_NAME)
      : path.join(targetDir, 'data');
  const skillTargetDir = path.join(codexHome, 'skills', PLUGIN_NAME);
  const configTomlPath = path.join(codexHome, 'config.toml');
  const receiptPath = path.join(targetDir, RECEIPT_NAME);

  fs.mkdirSync(codexHome, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const isSameDir = path.resolve(sourceDir) === path.resolve(targetDir);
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
        if (firstSegment === 'data') return false;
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

  const nodePath = process.execPath.replace(/\\/g, '/');
  const serverEntry = path.join(targetDir, 'dist', 'mcp-server.mjs').replace(/\\/g, '/');
  const dataDirPosix = dataDir.replace(/\\/g, '/');

  // Update installed .mcp.json with pinned node path & data-dir
  const installedMcpJsonPath = path.join(targetDir, '.mcp.json');
  if (fs.existsSync(installedMcpJsonPath)) {
    const mcpJson = JSON.parse(fs.readFileSync(installedMcpJsonPath, 'utf-8'));
    const srv = mcpJson?.mcpServers?.[MCP_SERVER_NAME];
    if (srv) {
      srv.command = nodePath;
      srv.args = [serverEntry, `--data-dir=${dataDirPosix}`];
      srv.cwd = targetDir.replace(/\\/g, '/');
      fs.writeFileSync(installedMcpJsonPath, JSON.stringify(mcpJson, null, 2) + '\n', 'utf-8');
    }
  }

  // Install Codex Skill (~/.codex/skills/zotero-pdf-translator/SKILL.md)
  const srcSkillDir = path.join(sourceDir, 'skills', PLUGIN_NAME);
  if (fs.existsSync(srcSkillDir)) {
    fs.mkdirSync(skillTargetDir, { recursive: true });
    fs.cpSync(srcSkillDir, skillTargetDir, { recursive: true, force: true });
  }

  // Safely backup & update ~/.codex/config.toml (touches ONLY [mcp_servers.zotero_pdf_translator])
  const existingToml = fs.existsSync(configTomlPath)
    ? fs.readFileSync(configTomlPath, 'utf-8')
    : '';
  if (existingToml) {
    const backupPath = `${configTomlPath}.zpt.bak`;
    fs.writeFileSync(backupPath, existingToml, 'utf-8');
  }

  const nextToml = upsertCodexMcpServerToml(existingToml, MCP_SERVER_NAME, {
    command: nodePath,
    args: [serverEntry, `--data-dir=${dataDirPosix}`],
    envVars: ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY'],
    startupTimeoutSec: 30,
    toolTimeoutSec: 180,
  });
  atomicWriteFile(configTomlPath, nextToml);

  const receipt = {
    id: PLUGIN_NAME,
    target: 'codex',
    mcpServerName: MCP_SERVER_NAME,
    version,
    depsHash,
    installedAt: new Date().toISOString(),
    nodePath,
    targetDir,
    dataDir,
    skillTargetDir,
    configTomlPath,
    platform: process.platform,
  };
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n', 'utf-8');

  if (json) {
    console.log(
      JSON.stringify({
        ok: true,
        ...receipt,
        ranNpmInstall,
        ranBuild,
        usedPrebuiltDist: targetHasDist && !ranBuild,
      }),
    );
  } else {
    console.log(`\n✅ 已安装 文献划词翻译阅读器 · Codex 版 (${PLUGIN_NAME} v${version})`);
    console.log(`   运行目录: ${targetDir}`);
    console.log(`   数据目录: ${dataDir}`);
    console.log(`   Codex Skill: ${skillTargetDir}`);
    console.log(`   MCP 配置已写入: ${configTomlPath} ([mcp_servers.${MCP_SERVER_NAME}])`);
    console.log(`   Node 路径已绑定: ${nodePath}`);
    console.log('\n接下来：');
    console.log('  1. 重启或新开一个 Codex Desktop / Codex CLI 会话即可自动加载该 MCP 服务与技能。');
    console.log('  2. 在 Codex 中直接说：“打开我的 Zotero 文献库读一篇 PDF” 或 “根据多篇文献划重点制作组会 PPT”。');
    console.log('  3. Codex CLI 纯终端用户或需要大屏独立窗口时，可说“在浏览器中打开文献阅读器”，或运行：');
    console.log(`     "${nodePath}" "${serverEntry}" --web --data-dir="${dataDirPosix}"`);
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  try {
    main();
  } catch (err) {
    console.error(`Codex 版安装失败: ${err?.message || err}`);
    process.exit(1);
  }
}
