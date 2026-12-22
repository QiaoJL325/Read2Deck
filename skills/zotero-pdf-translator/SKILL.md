---
name: zotero-pdf-translator
description: 在侧栏（Antigravity / Codex Desktop MCP App）或本地浏览器伴随窗口（Codex CLI）中打开学术 PDF 进行鼠标划词即时翻译、向 AI 提问、双语高亮批注、Zotero 7 文献库双向联动，以及跨多篇文献一键制作 16:9 组会汇报 PPT (.pptx) 与多文献结构化精读笔记 (.md)。当用户希望读 PDF 论文、划词翻译、管理 Zotero 笔记或基于多篇文献划重点生成组会 PPT/结构化笔记时使用。
---

# 文献划词翻译阅读器 (zotero-pdf-translator)

同时支持 **Google Antigravity** 与 **OpenAI Codex（Desktop App / CLI）**。

## 工具速查

- `open_pdf_translator({ path?, paths?, zoteroKey?, query?, page?, openInBrowser? })`：打开 PDF 划词翻译阅读器。
  - 支持直接传入本地 PDF 绝对路径 `path` / `paths`。
  - 支持传入 `zoteroKey`（Zotero 文献 Key 或附件 Key）直接打开该条目的 PDF 附件并自动加载 Zotero 元数据与笔记。
  - 支持传入 `query` 快速匹配 Zotero 含 PDF 文献并打开。
  - 空参数 `{}` 打开面板，可直接在内置 Zotero 文献库抽屉浏览分类、搜索并打开任意文献。
  - **Codex CLI / 独立大屏窗口**：在纯终端环境（Codex CLI）或用户希望用独立浏览器大窗口阅读时，传 `openInBrowser: true` 即可自动启动本地伴随阅读服务并打开浏览器，同时返回可点击的 `http://127.0.0.1:...` 地址；在 Codex Desktop 中渲染为内联卡片时，可提示用户点击展开到侧栏标签页或在右上角菜单点击「在浏览器窗口打开」。
- `zotero_pdf_search({ query?, collectionKey?, tag?, onlyWithPdf?, limit? })`：检索用户本地 Zotero 文献库（无论 Zotero 桌面端是否正在运行均可无锁读取），返回条目 Key、标题、作者、年份、期刊、DOI、PDF 路径与已有笔记数。
- `translator_get_notes({ path?, zoteroKey?, includeHighlights?, includeZoteroAnnotations? })`：获取某篇文献（或全部多篇文献）已保存的划词翻译高亮、译文批注与 Zotero 笔记摘要。传 `includeHighlights: true` 可一次性汇总全部多篇 PDF 的划重点详情。
- `translator_generate_meeting_ppt({ docIds?, zoteroKeys?, paths?, reportTitle?, subtitle?, presenter?, theme?, language?, outputMode?, customPlan?, customNotesMarkdown?, outputDir? })`：基于多篇 PDF 文献划重点（含参考对比文献）一键生成 16:9 学术编辑风组会汇报 `.pptx`（自动嵌入论文真实首页与原图、学术三线表对比矩阵、完整双语演讲备注）与 Obsidian/Notion 兼容结构化 `.md` 笔记。

## 典型协作工作流

1. **找文献 -> 打开精读**：先调用 `zotero_pdf_search` 列出匹配的 Zotero 论文，再调用 `open_pdf_translator({ zoteroKey })`（Codex CLI 环境加 `openInBrowser: true`）直接打开对应 PDF。
2. **划词即译 -> 高亮与回写 Zotero**：用户在 PDF 上拖选文字即可即时翻译、向 AI 提问或按 5 色语义高亮保存，并可同步写入 Zotero 子笔记或 PDF 原生标注。
3. **跨文献组会汇报 PPT & 结构化笔记**：用户在阅读器点击「组会 PPT」打开工坊一键直出，或请 AI 先调用 `translator_get_notes({ includeHighlights: true })` 读取多篇文献划重点、深度提炼后调用 `translator_generate_meeting_ppt` 渲染成稿。
