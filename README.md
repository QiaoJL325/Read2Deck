# 文献划词翻译阅读器 (`zotero-pdf-translator`)

[![CI](https://github.com/QiaoJL325/zotero-pdf-translator/actions/workflows/ci.yml/badge.svg)](https://github.com/QiaoJL325/zotero-pdf-translator/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 22.5](https://img.shields.io/badge/Node.js-%3E%3D22.5-green.svg)](https://nodejs.org/)

一款面向 **Google Antigravity** 与 **OpenAI Codex（Desktop App / CLI）** 的学术 PDF 划词翻译、AI 精读与组会 PPT 制作插件（基于官方 **MCP Apps** 协议），与 **Zotero 7** 文献库深度双向联动。

> 在对话右侧打开 PDF 论文，鼠标拖选任意段落即可选择 **「译 翻译」**、**「✨ 向当前对话 AI 提问」** 或 **「📎 累计引用到聊天输入框」**，并将双语高亮与精读笔记一键回写到 Zotero；更可跨多篇文献划重点一键制作 **16:9 学术组会汇报 PPT (`.pptx`)** 与 **多文献结构化精读笔记 (`.md`)**。

---

## 核心特性

### 1. 侧栏 PDF 精读、划词即译与直接向 AI 提问
- **高清分页、护眼模式与精准文本层**：内置 PDF.js 高清渲染、完整中文 CMap/标准字体支持与像素级对齐 `TextLayer`，双栏学术论文也能流畅拖选；支持 **纸白 / 温暖护眼 / 暗色夜读** 三种纸张模式一键切换与阅读进度条。
- **四通道极速导入桌面 / 本地 PDF**：
  - **系统原生多选选择器**（默认直达桌面，完整支持中文路径、OneDrive 桌面、`.lnk` 快捷方式与置顶弹窗）；
  - **桌面与下载 PDF 一键直开**（欢迎页与「打开 ▾」菜单自动列出桌面/下载文件夹最近的 PDF）；
  - **全窗口拖拽导入 & 网页文件选择器备用通道**（带实时进度条，按内容哈希去重，重复导入同一 PDF 自动保留所有高亮与阅读页码）；
  - **粘贴路径即开**（支持带引号路径与 `file:///` 链接，欢迎页支持 `Ctrl+V` 直接打开）。
- **划词四选一操作条（默认）**：鼠标拖选段落后，选区旁立即弹出毛玻璃浮条（支持单键快捷键）：
  - **`译 翻译 (T)`**：弹出可拖动/可固定（📌）的翻译浮窗，支持实时切换目标语言与翻译引擎、字数统计、复制清洗后原文、在线编辑译文、5 色高亮保存与防裁切自动定位。
  - **`✨ 问 AI (A)`**：无需先翻译，直接打开自定义提问浮窗（内置「深度解读」「解释术语/机理」「提炼数据结论」「分析局限性」「学术精翻」快捷词，单击填入、双击直发），按 `Enter` 直接发送到当前对话让 AI 解答。
  - **`📎 引用 (Q)`**：把选中段落（附带页码与 Zotero 文献信息）挂载到聊天输入框上下文，支持**跨页多段累计引用**与逐条管理。
  - **`复制 (C)`**：一键复制已智能修复 PDF 断行与跨行连字符的干净学术原文。
- **双模式一键切换**：顶部按钮可随时在 **「选单」**（弹出翻译/问 AI/引用/复制条）和 **「即译」**（松开鼠标直接出译文）间切换。
- **PDF 学术断行/连字符智能修复**：精准合并双栏 PDF 跨行断词（如 `de-\nvices` → `devices`、`inter-\nface` → `interface`），同时保留 `non-halogenated`、`p-type`、`mini-module`、`self-assembled` 等真实复合词。
- **多标签页、页内快查与高效快捷键**：支持多篇 PDF 标签切换（中键/按钮关闭、`全部关闭`）、`Ctrl+F` 悬浮快速查找、`Ctrl+滚轮` 保位缩放、高亮笔记关键词+颜色筛选、`Ctrl+O` / `Ctrl+W` / `Z` / `[` / `]` 快捷键与导出双语 Markdown 精读笔记。

### 2. 多翻译引擎（开箱即用 + 自定义大模型精翻）
- **Google 翻译（默认）**：自动感知 Windows 系统代理及环境变量代理（如 Clash/Mihomo），零配置毫秒级响应；网络不可达时自动回退 **MyMemory**。
- **自定义大模型 LLM（OpenAI 兼容接口）**：内置 **DeepSeek / OpenAI / 硅基流动 / Gemini / Ollama 本地模型** 一键预设与自定义科研精翻 Prompt，保留专业缩写、化学式与公式。
- **DeepL API**：自动识别 Free (`:fx`) 与 Pro Key。
- **本地持久化翻译缓存**：重复划词 0ms 秒出，内置「🧪 测试当前翻译引擎」按钮。

### 3. 深度 Zotero 7 双向联动
- **无锁直读本地库**：自动识别 Zotero 数据目录（读取 `prefs.js`，也支持在设置中自定义），采用 **WAL 感知只读快照** 配合 Node.js 内置 `node:sqlite` 读取——**无论 Zotero 桌面端是否正在运行均可秒开且绝不锁库**。
- **侧栏内置 Zotero 文献库浏览器**：完整展示层级文集树（Collections）、高频标签、标题/作者/期刊/DOI/摘要实时搜索、「仅 PDF」过滤，点击直接打开 PDF。
- **反向自动关联元数据**：打开本地或拖入的 PDF 自动匹配 Zotero 条目（支持路径、`storage/<KEY>` 与文件名模糊匹配），展示作者/期刊/DOI、**一键翻译摘要**、复制 APA / GB/T 7714 / BibTeX、查看已有子笔记与标注，以及点击 **`↗ Zotero`** 在 Zotero 桌面端定位条目或跳转到当前页。
- **双向回写 Zotero 笔记与 PDF 高亮标注**：
  - **Zotero Web API v3（推荐实时同步）**：在「设置」填入 User ID 与 API Key 后，Zotero 运行中也能实时创建/追加 `[文献划词翻译笔记]` 子笔记及原生 PDF 高亮标注并云同步。
  - **零配置安全写入本地库**：未配置 Web API 时，若 Zotero 桌面端已关闭，自动滚动备份原库并事务写入本地子笔记与原生 PDF 高亮标注；若 Zotero 正在运行，自动保护数据库免于锁冲突并提示切换 Web API 或一键复制富文本笔记。

### 4. 多文献组会汇报 PPT 与结构化笔记工坊（快捷键 `P`）
- **多文献划重点与参考补充（极简无堆叠工坊）**：点击顶栏 **`组会 PPT`**（或按 `P`）自动汇总全部已划重点的 PDF 与可选的 **Zotero 原生 PDF 标注**；通过单行轻操作条中的 **`+ 添加参考文献`**（内嵌 `Zotero 文献库 | 桌面 / 本地 PDF` 统一切换面板，并支持直接拖拽桌面 PDF 到弹窗）可随时补充参考对比文献，通过 **`筛选 ▾`** 统一管理 Zotero 标注、当前标签页与 5 色语义重点筛选。
- **16:9 现代学术编辑风组会 PPT (`.pptx`) 一键直出（蒸馏 Norman Paper2PPT 学术视觉规范）**：
  - **真实论文首页 + 原文图表自动嵌入**：基于内置 PDF.js 零依赖提取每篇 PDF 真实第 1 页（作为封面右侧主视觉）及正文 `Fig. N` / `Figure N` 高清原图（保留完整坐标轴、图例与原比例），彻底告别枯燥纯文字卡片；
  - **多样化全画布学术构图**：**封面页（左文右真实首页原貌）→ 研究主线与文献总览（含跨文献量化指标速览带）→ 分篇精读页（60% 原文实图 + 侧栏实底解读 + 底部墨蓝结论带，或非对称左锚点布局，按字宽精确防溢出）→ 学术三线表横向对比矩阵（附下方规律总结带）→ 综合结论与组会讨论 → 斜体规范参考文献 + Q&A 收束页**；
  - 幻灯片视觉清爽，同时把完整原文、译文、页码与个人批注完整保存在 **PowerPoint 演讲者备注栏（Speaker Notes）**；
  - 内置 **5 套科研编辑配色主题**（`学术青墨 (Norman 风 · 推荐)` / `经典墨蓝` / `Nature 期刊青` / `瑞士极简` / `暗场报告厅`）与 **3 种汇报语言**（`中文` / `中英双语对照` / `English Seminar`），支持一键直存桌面「文献组会汇报」或自定义另存为路径，并在弹窗内即时预览幻灯片大纲、打开 PPT 或打开所在文件夹。
- **Obsidian / Notion 兼容结构化笔记 (`.md`)**：同步输出含 YAML Frontmatter、文献总览表、横向对比表、按维度分组的分篇双语精读笔记、组会讨论 Checklist 与标准参考文献的结构化 Markdown。
- **双模式 AI 深度提炼**：既可在工坊内开启已配置的外部大模型 API 深度提炼要点，也可点击 **`✨ 交给对话 AI 深度制作`**（或直接对 Antigravity 说*“根据我在多篇文献划的重点帮我做一份组会 PPT 和结构化笔记”*），由对话 AI 深度提炼并调用 `translator_generate_meeting_ppt` 渲染成稿。

---

## 工作流架构

```mermaid
flowchart LR
  U["用户在侧栏拖选 PDF 文字"] --> Bar["划词操作条"]
  Bar -->|"译 翻译"| Tr["MCP Server 多引擎翻译<br/>(Google / 自定义 LLM / DeepL / 缓存)"]
  Bar -->|"✨ 问 AI / 📎 引用"| Chat["Antigravity 当前对话 AI<br/>(自动附带页码 + Zotero 元数据)"]
  Tr --> HL["本地高亮持久化"]
  HL -->|"同步回写"| Zot["Zotero 7 文献库<br/>(Web API v3 / 安全离线 SQLite)"]
  HL -->|"跨多篇汇总 (快捷键 P)"| Studio["组会 PPT & 结构化笔记工坊<br/>(5 套学术编辑主题 · 原文实图 .pptx + .md)"]
  Zot -->|"WAL 无锁快照浏览"| Reader["侧栏 PDF 阅读器<br/>(PDF.js + TextLayer)"]
```

---

## 快速安装

### 环境要求
- **Google Antigravity** 或 **OpenAI Codex**（Codex Desktop App / Codex CLI / IDE 扩展）
- **Node.js `>= 22.5.0`**（使用内置 `node:sqlite`，无需编译 C++ 原生模块）
- （可选）本地已安装 **Zotero 7**（未安装 Zotero 也可作为纯本地 PDF 划词翻译与 AI 阅读器使用）

### 安装到 Google Antigravity
1. 前往 [Releases 页面](https://github.com/QiaoJL325/zotero-pdf-translator/releases) 下载最新的 `zotero-pdf-translator-v*.zip` 并解压（或 `git clone` 本仓库）。
2. 在目录内运行一键安装器：
   ```bash
   node scripts/install.mjs
   ```
3. 安装脚本会自动将插件部署到 `~/.gemini/config/plugins/zotero-pdf-translator`，安装运行时依赖并自动绑定本机 Node.js 路径。

### 安装到 OpenAI Codex（Desktop App & CLI）
1. 在解压后的发布包目录或源码目录运行 Codex 专用一键安装器：
   ```bash
   node scripts/install-codex.mjs
   ```
   *(若你在同一台电脑上同时使用 Antigravity 和 Codex，想共享同一份高亮译文、历史与 Zotero 配置，可加参数：`node scripts/install-codex.mjs --share-antigravity-data`)*
2. 安装器会自动完成：
   - 部署运行目录至 `~/.codex/zotero-pdf-translator` 并绑定本机 Node.js 路径；
   - 自动备份并向 `~/.codex/config.toml` 安全注册 `[mcp_servers.zotero_pdf_translator]`；
   - 自动安装 Codex 技能 `~/.codex/skills/zotero-pdf-translator/SKILL.md`。
3. 重启或新开 Codex 会话后：
   - **Codex Desktop**：直接对 Codex 说 *“打开我的 Zotero 文献库读一篇 PDF”*，将在对话内直接渲染交互式 MCP App（可一键展开至右侧标签页或在右上角菜单弹出浏览器窗口）；
   - **Codex CLI（终端）**：说 *“在浏览器中打开文献阅读器”*（调用 `open_pdf_translator({ openInBrowser: true })`），或直接在终端运行 `npm run web` 启动本地浏览器伴随阅读器，与 Codex CLI 共享同一份高亮笔记、Zotero 检索与组会 PPT 工具！

### 卸载
```bash
# Antigravity 卸载（默认保留高亮笔记与设置数据；加 --purge-data 一并删除）
node scripts/uninstall.mjs

# Codex 卸载（自动清理 config.toml 中的本服务段与技能，默认保留数据）
node scripts/uninstall-codex.mjs
```

---

## 使用指南

1. **打开侧栏阅读器**：
   - 在 Antigravity 对话窗口右侧辅助面板点击 **`+` →「文献翻译」**（建议从对话侧边栏打开，以启用「✨ 问 AI」和「📎 引用」对话联动）。
   - 或直接在对话里对 AI 说：*“打开我的 Zotero 文献库，挑一篇关于 XX 的 PDF 开始精读”*。
2. **浏览与打开 PDF**：
   - 点击左上角 **`Zotero`** 展开 Zotero 文集树和文献列表，点击任意含 PDF 条目即刻打开；
   - 也可点击 **`打开 ▾`** 多选本地 PDF、一键打开桌面/最近阅读文献，或直接将 PDF 文件拖拽进阅读窗口。
3. **划词翻译 / 直接向 AI 提问**：
   - 拖选任意段落，点击 **`译 翻译`** 立即查看译文并高亮保存，或点击 **`✨ 问 AI`** 直接输入问题发送到当前对话；
   - 点击 **`📎 引用`** 可把多处段落累计挂载到聊天输入框后再统一提问。
4. **一键制作组会 PPT 与结构化笔记**：
   - 在多篇 PDF 中用不同颜色高亮保存重点（黄=核心结论、蓝=方法机制、绿=关键数据、粉=局限思考、紫=背景启发）；
   - 点击顶栏 **`组会 PPT`**（或按 `P`）勾选文献，也可点击 **`+ 添加参考文献`** 从 Zotero 或桌面/本地补充更多对比参考文献（支持直接拖入 PDF）；选好主题后一键输出可直接汇报的 `.pptx`（含完整演讲者备注）与 `.md` 结构化笔记；或点击 **`✦ 交给对话 AI 深度制作`** 让 Antigravity 深度提炼后直接生成。
5. **配置阅读偏好、自定义大模型与 Zotero 云同步**：
   - 点击右上角 **阅读偏好与设置** 图标，可直接切换划词模式（选单/即译）与纸张模式（纸白/护眼/暗阅），或进入设置一键套用 DeepSeek / OpenAI / 硅基流动 / Gemini / Ollama 预设并填入 Zotero User ID 与 API Key（在 [zotero.org/settings/keys](https://www.zotero.org/settings/keys) 创建并勾选读写权限）以支持实时云同步。

---

## 隐私与安全说明

- **所有数据留在本地**：你的 API Key、划词高亮与翻译缓存仅保存在本机 `~/.gemini/antigravity/plugin_data/zotero-pdf-translator/`，绝不会上传到第三方中转服务器。
- **保护 Zotero 数据库安全**：读取 Zotero 库时始终先复制临时 WAL 快照只读打开，绝不锁库；本地回写前自动校验 Zotero 进程状态并保留最近 3 份滚动备份。

---

## 开发与测试

```bash
npm install
npm run typecheck      # TypeScript 类型检查
npm run build          # 构建 dist/mcp-server.mjs 与单文件 dist/app.html
npm test               # 运行完全离线可复现的 Mock Zotero 端到端测试
npm test -- --live-translate  # 附加测试实网翻译与缓存
npm run package:release       # 在 release/ 生成可分发压缩包与 SHA256SUMS.txt
```

## License

[MIT](./LICENSE) © 2026 QiaoJL325
