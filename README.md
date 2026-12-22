<div align="center">

<img src="./assets/logo.svg" alt="Read2Deck Logo" width="76" height="76" />

# Read2Deck

**From PDF Highlights to Group Meeting Slides — Right Inside Your AI Agent.**

一款运行在 **Google Antigravity** 与 **OpenAI Codex（Desktop App / CLI）** 侧边栏的学术 PDF 划词翻译、AI 精读与组会汇报工作台（基于官方 **MCP Apps** 协议），与 **Zotero 7** 深度双向联动。

[![CI](https://github.com/QiaoJL325/Read2Deck/actions/workflows/ci.yml/badge.svg)](https://github.com/QiaoJL325/Read2Deck/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/QiaoJL325/Read2Deck?color=0b57d0)](https://github.com/QiaoJL325/Read2Deck/releases)
[![Antigravity + Codex](https://img.shields.io/badge/Host-Antigravity%20%7C%20OpenAI%20Codex-1f1f1f)](https://github.com/QiaoJL325/Read2Deck)
[![Node.js >= 22.5](https://img.shields.io/badge/Node.js-%3E%3D22.5-146c2e)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

<br/>

<img src="./docs/preview.png" alt="Read2Deck Gemini Minimalist UI (Light & Dark Mode)" width="100%" />

</div>

---

> **为什么做 Read2Deck？**
> 读英文论文时反复在 PDF 阅读器、翻译软件、Zotero、AI 对话框和 PowerPoint 之间切窗口太耗心智了。
> **Read2Deck** 把整套学术阅读闭环直接搬进 Antigravity / Codex 侧边栏：**打开 Zotero PDF → 鼠标拖选即刻翻译或向当前对话 AI 提问 → 5 色高亮回写 Zotero → 勾选多篇论文与参考对比文献，一键生成含论文真实原图与学术三线表的 16:9 组会 PPT (`.pptx`) 与结构化精读笔记 (`.md`)**。

---

## 核心特性

### 1. 侧栏极简 PDF 精读、划词即译与直接向 AI 提问
- **Google Gemini 极简无堆叠界面**：清爽克制的亮色/暗色双主题与窄侧栏自适应排布，无干扰色块；内置 PDF.js 高清渲染、完整中文 CMap/字体与像素级 `TextLayer`，支持 **纸白 / 温暖护眼 / 暗色夜读** 三种纸张模式。
- **四通道极速导入桌面 / 本地 PDF**：系统原生多选选择器（支持中文路径、OneDrive 桌面与 `.lnk` 快捷方式）、桌面与下载 PDF 自动发现、全窗口拖拽导入 & 网页选择器零阻塞上传，以及路径粘贴即开；按内容 SHA-256 去重，重复导入同一论文不丢高亮。
- **划词即刻操作条（支持单键快捷键）**：
  - **`翻译 (T)`**：可拖动/固定（📌）浮窗，支持实时切换目标语言与引擎、智能修复双栏 PDF 断行与跨行连字符（保留 `non-halogenated`、`p-type`、`mini-module` 等复合词）、在线编辑译文与 5 色高亮保存；
  - **`✦ 问 AI (A)`**：无需先翻译，内置「深度解读」「解释术语/机理」「提炼数据结论」「分析局限性」「学术精翻」快捷提问词，自动携带页码与 Zotero 元数据直发当前对话；
  - **`引用 (Q)`**：支持跨页多段累计挂载到聊天输入框上下文；
  - **`高亮 (H)` / `复制 (C)`**：一键纯高亮标记或复制清洗后的干净原文。
- **双模式随心切**：右上角阅读偏好菜单可在 **「选单」**（弹出操作条）与 **「即译」**（松开鼠标直接出译文）间一键切换。

### 2. 多翻译引擎（开箱即用 + 自定义大模型精翻）
- **Google 翻译（默认）**：自动感知系统代理与环境变量代理，零配置毫秒响应，网络不可达时自动回退 **MyMemory**。
- **自定义大模型 LLM（OpenAI 兼容接口）**：内置 **DeepSeek / OpenAI / 硅基流动 / Gemini / Ollama 本地模型** 一键预设与自定义科研精翻 Prompt。
- **DeepL API**：自动识别 Free (`:fx`) 与 Pro Key。
- **本地持久化翻译缓存与历史管理**：重复划词 0ms 秒出，划词历史支持单条删除、一键清空与一键转永久高亮。

### 3. 深度 Zotero 7 无锁双向联动
- **WAL 快照无锁直读**：自动识别本地 Zotero 数据目录，使用 Node.js 内置 `node:sqlite` 无锁快照读取——**无论 Zotero 桌面端是否正在运行均可秒开且绝不锁库**。
- **内置文献库浏览器**：层级文集树（Collections）、高频标签、标题/作者/期刊/DOI/摘要实时搜索与排序，点击直开 PDF。
- **双向回写笔记与原生 PDF 标注**：
  - 配置 **Zotero Web API v3** 后运行时实时云同步子笔记与原生 PDF 高亮标注；
  - 未配置 Web API 时，Zotero 关闭状态自动滚动备份并事务写入本地库；Zotero 运行中自动弹出三选一引导（一键复制富文本笔记 `Ctrl+V` 粘贴 / 配置 Web API / 重试）。
- **元数据与引用一键复制**：自动反向关联本地/拖拽 PDF，支持 **一键翻译摘要**、复制 APA / GB/T 7714 / BibTeX、以及点击 `Zotero ↗` 在桌面端定位到当前页。

### 4. 多文献组会汇报 PPT 与结构化笔记工坊（快捷键 `P`）
- **跨多篇划重点 + 随时补充参考对比文献**：自动聚合全部已划重点的 PDF 与可选 Zotero 原生标注；点击 **`+ 添加参考文献`** 可在工坊内直接检索 Zotero 文献库或从桌面/本地添加未划重点的参考论文（支持直接拖拽 PDF 到弹窗），自动提取 PDF 摘要、结论、真实第 1 页封面与正文原图，支持填写「参考定位备注」与按 5 色语义标签筛选。
- **16:9 学术编辑风组会 PPT (`.pptx`) 一键直出**：
  - **真实论文首页 + 原文高清图表自动嵌入**：基于内置 PDF.js 零外部依赖裁切正文 `Fig. N` / `Figure N` 原图（保留完整坐标轴与图例），封面采用左文右真实首页原貌构图；
  - **专业学术版式**：封面 → 文献总览与量化指标速览 → 60% 原图 + 侧栏解读 + 底部结论带分篇精读页 → Nature/Science 风格 **学术三线表横向对比矩阵** → 综合总结与组会讨论 → 规范斜体参考文献 + Q&A 页；完整原文、译文与个人批注自动写入 PowerPoint **演讲者备注栏（Speaker Notes）**；
  - 内置 **5 套学术配色主题**（`学术青墨 · 推荐` / `经典墨蓝` / `Nature 青` / `瑞士极简` / `暗场报告厅`）与 **3 种语言**（`中文` / `中英双语` / `English Seminar`）。
- **Obsidian / Notion 兼容结构化笔记 (`.md`) & 双模式 AI 精炼**：同步导出完整双语结构化 Markdown，支持内置外部 LLM 提炼或点击 **`✦ 交给对话 AI 深度制作`** 由 Antigravity / Codex 深度策划后直出成稿。

---

## 工作流架构

```mermaid
flowchart LR
  U["侧栏 / 浏览器拖选 PDF 文字"] --> Bar["划词操作条"]
  Bar -->|"翻译"| Tr["本地 MCP Server 多引擎翻译<br/>(Google / 自定义 LLM / DeepL / 缓存)"]
  Bar -->|"✦ 问 AI / 引用"| Chat["Antigravity / Codex 当前对话 AI<br/>(自动附带页码 + Zotero 元数据)"]
  Tr --> HL["本地高亮持久化"]
  HL -->|"双向回写"| Zot["Zotero 7 文献库<br/>(Web API v3 / 无锁快照)"]
  HL -->|"跨多篇汇总 (快捷键 P)"| Studio["Read2Deck 组会 PPT 工坊<br/>(5 套学术主题 · 原文实图 .pptx + .md)"]
  Zot -->|"分类 / 搜索 / 摘要"| Reader["Gemini 极简风 PDF 阅读器<br/>(PDF.js v6 + TextLayer)"]
```

---

## 快速安装

### 环境要求
- **Google Antigravity** 或 **OpenAI Codex**（Codex Desktop App / Codex CLI / IDE 扩展）
- **Node.js `>= 22.5.0`**（使用内置 `node:sqlite`，无需编译 C++ 原生模块）
- （可选）本地已安装 **Zotero 7**（未安装 Zotero 也可作为纯本地 PDF 划词翻译与组会 PPT 工具使用）

> 从 [Releases 页面](https://github.com/QiaoJL325/Read2Deck/releases) 下载最新 `zotero-pdf-translator-v*.zip` 解压，或克隆源码仓库：
> ```bash
> git clone https://github.com/QiaoJL325/Read2Deck.git
> cd Read2Deck
> ```

### 方式一：安装到 Google Antigravity
```bash
node scripts/install.mjs
```
安装器会自动部署到 `~/.gemini/config/plugins/zotero-pdf-translator` 并绑定本机 Node.js 路径。在对话右侧边栏点击 **`+` →「文献翻译」** 即可打开。

### 方式二：安装到 OpenAI Codex（Desktop App & CLI）
```bash
node scripts/install-codex.mjs

# 如本机同时使用 Antigravity 并希望共享高亮译文、历史与 Zotero 设置：
node scripts/install-codex.mjs --share-antigravity-data
```
安装器会自动完成：
1. 部署运行目录至 `~/.codex/zotero-pdf-translator` 并绑定本机 Node.js 路径；
2. 备份并向 `~/.codex/config.toml` 安全写入 `[mcp_servers.zotero_pdf_translator]`；
3. 自动安装 Codex 技能 `~/.codex/skills/zotero-pdf-translator/SKILL.md`。

重启或新开 Codex 会话后：
- **Codex Desktop**：直接说 *“打开我的 Zotero 文献库读一篇 PDF”*，将在对话内直接渲染交互式 MCP App（支持一键展开侧栏大屏或在右上角菜单弹出浏览器窗口）；
- **Codex CLI（纯终端）**：说 *“在浏览器中打开文献阅读器”*（调用 `open_pdf_translator({ openInBrowser: true })`），或直接在终端运行 `npm run web` 启动本地浏览器伴随阅读器，与 Codex CLI 共享同一份高亮与 Zotero 数据。

### 卸载
```bash
# Antigravity 卸载（默认保留高亮笔记与设置；加 --purge-data 一并清除）
node scripts/uninstall.mjs

# Codex 卸载（自动清理 config.toml 对应配置与技能，默认保留数据）
node scripts/uninstall-codex.mjs
```

---

## 隐私与安全说明

- **数据完全留在本地**：所有 API Key、划词高亮、翻译缓存与组会参考清单仅保存在本机数据目录，绝不上传任何第三方中转服务器。
- **保护 Zotero 数据库**：读取 Zotero 时始终复制临时 WAL 快照只读打开，绝不锁库；本地回写前自动校验 Zotero 进程并保留滚动备份。
- **Web Companion 仅限本机回环**：本地浏览器伴随服务严格绑定 `127.0.0.1` 随机端口并强制 128-bit 会话 Token 校验，拒绝任何未授权访问。

---

## 开发与测试

```bash
npm install
npm run typecheck             # TypeScript 类型检查
npm run build                 # 构建 dist/mcp-server.mjs 与单文件 dist/app.html
npm test                      # 运行完全离线可复现的 Mock Zotero + Web Bridge 端到端测试
npm test -- --live-translate  # 附加测试实网翻译与缓存
npm run web                   # 独立启动本地浏览器伴随阅读器
npm run package:release       # 在 release/ 生成可分发压缩包与 SHA256SUMS.txt
```

## License

[MIT](./LICENSE) © 2026 QiaoJL325
