import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PLUGIN_NAME = 'zotero-pdf-translator';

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

function main() {
  const { home, purgeData } = parseArgs(process.argv.slice(2));
  const pluginDir = path.join(home, '.gemini', 'config', 'plugins', PLUGIN_NAME);
  const dataDir = path.join(home, '.gemini', 'antigravity', 'plugin_data', PLUGIN_NAME);

  if (fs.existsSync(pluginDir)) {
    fs.rmSync(pluginDir, { recursive: true, force: true });
    console.log(`已移除插件目录: ${pluginDir}`);
  } else {
    console.log(`未发现已安装的插件目录: ${pluginDir}`);
  }

  if (purgeData) {
    if (fs.existsSync(dataDir)) {
      fs.rmSync(dataDir, { recursive: true, force: true });
      console.log(`已清除持久化数据目录: ${dataDir}`);
    }
  } else if (fs.existsSync(dataDir)) {
    console.log(`已保留你的高亮译文与设置数据目录: ${dataDir}（如需一并清除请加 --purge-data）`);
  }
}

try {
  main();
} catch (err) {
  console.error(`卸载失败: ${err?.message || err}`);
  process.exit(1);
}
