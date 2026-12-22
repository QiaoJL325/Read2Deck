import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN_NAME = 'zotero-pdf-translator';
const MCP_SERVER_NAME = 'zotero_pdf_translator';

function parseArgs(argv) {
  let home = os.homedir();
  let purgeData = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--purge-data') {
      purgeData = true;
    } else if (arg === '--home') {
      const next = argv[i + 1];
      if (!next) throw new Error('--home 需要传入目录路径');
      home = next;
      i += 1;
    } else if (arg.startsWith('--home=')) {
      home = arg.slice('--home='.length).trim();
    }
  }
  return { home: path.resolve(home), purgeData };
}

export function removeCodexMcpServerToml(existingRaw, serverName) {
  const eol = existingRaw.includes('\r\n') ? '\r\n' : '\n';
  const cleanRaw = existingRaw.replace(/^\uFEFF/, '');
  const lines = cleanRaw.split(/\r?\n/);
  const headerRe = new RegExp(`^\\s*\\[\\s*mcp_servers\\.${serverName}(?:\\.|\\s*\\])`);
  const anyTableRe = /^\s*\[/;

  const kept = [];
  let skipping = false;
  let removed = false;
  for (const line of lines) {
    if (anyTableRe.test(line)) {
      if (headerRe.test(line)) {
        skipping = true;
        removed = true;
        continue;
      }
      skipping = false;
    }
    if (!skipping) kept.push(line);
  }
  while (kept.length > 0 && kept[kept.length - 1].trim() === '') {
    kept.pop();
  }
  return { removed, text: kept.length > 0 ? kept.join(eol) + eol : '' };
}

function main() {
  const { home, purgeData } = parseArgs(process.argv.slice(2));
  const codexHome = path.join(home, '.codex');
  const targetDir = path.join(codexHome, PLUGIN_NAME);
  const dataDir = path.join(targetDir, 'data');
  const skillDir = path.join(codexHome, 'skills', PLUGIN_NAME);
  const configTomlPath = path.join(codexHome, 'config.toml');

  if (fs.existsSync(configTomlPath)) {
    const raw = fs.readFileSync(configTomlPath, 'utf-8');
    const { removed, text } = removeCodexMcpServerToml(raw, MCP_SERVER_NAME);
    if (removed) {
      fs.writeFileSync(`${configTomlPath}.zpt.bak`, raw, 'utf-8');
      const tmpPath = `${configTomlPath}.tmp-${process.pid}-${Date.now()}`;
      fs.writeFileSync(tmpPath, text, 'utf-8');
      fs.renameSync(tmpPath, configTomlPath);
      console.log(`已从 ${configTomlPath} 移除 [mcp_servers.${MCP_SERVER_NAME}]`);
    }
  }

  if (fs.existsSync(skillDir)) {
    fs.rmSync(skillDir, { recursive: true, force: true });
    console.log(`已移除 Codex Skill: ${skillDir}`);
  }

  if (fs.existsSync(targetDir)) {
    if (purgeData || !fs.existsSync(dataDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true });
      console.log(`已移除 Codex 插件目录: ${targetDir}`);
    } else {
      for (const entry of fs.readdirSync(targetDir)) {
        if (entry === 'data') continue;
        fs.rmSync(path.join(targetDir, entry), { recursive: true, force: true });
      }
      console.log(`已移除 Codex 插件程序文件，保留高亮与设置数据目录: ${dataDir}（如需一并清除请加 --purge-data）`);
    }
  } else {
    console.log(`未发现已安装的 Codex 插件目录: ${targetDir}`);
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  try {
    main();
  } catch (err) {
    console.error(`Codex 版卸载失败: ${err?.message || err}`);
    process.exit(1);
  }
}
