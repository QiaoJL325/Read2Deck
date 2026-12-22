---
name: zotero-pdf-translator
description: 在右侧边栏打开 PDF 学术文献并进行鼠标划词即时翻译、双语高亮批注、Zotero 文献库深度联动，以及跨多篇文献一键制作组会汇报 PPT (.pptx) 与多文献结构化笔记 (.md)。当用户希望在侧栏读文献、划词翻译 PDF、管理 Zotero 笔记或基于多篇文献划重点生成组会 PPT/结构化笔记时使用。
---

# 文献划词翻译阅读器 (zotero-pdf-translator)

## 工具速查

- `open_pdf_translator({ path?, paths?, zoteroKey?, query?, page? })`：在 Antigravity 右侧边栏打开 PDF 划词翻译阅读器。
  - 支持直接传入本地 PDF 绝对路径 `path` / `paths`。
  - 支持传入 `zoteroKey`（Zotero 文献 Key 或附件 Key）直接打开该条目的 PDF 附件并自动加载 Zotero 元数据与笔记。
  - 支持传入 `query` 快速匹配 Zotero 含 PDF 文献并打开。
  - 空参数 `{}` 打开面板，可直接在内置 Zotero 文献库抽屉浏览分类、搜索并打开任意文献。
- `zotero_pdf_search({ query?, collectionKey?, tag?, onlyWithPdf?, limit? })`：检索用户本地 Zotero 文献库（无论 Zotero 桌面端是否正在运行均可无锁读取），返回条目 Key、标题、作者、年份、期刊、DOI、PDF 路径与已有笔记数。
- `translator_get_notes({ path?, zoteroKey?, includeHighlights?, includeZoteroAnnotations? })`：获取某篇文献（或全部多篇文献）已保存的划词翻译高亮、译文批注与 Zotero 笔记摘要。传 `includeHighlights: true` 可一次性汇总全部多篇 PDF 的划重点详情。
- `translator_generate_meeting_ppt({ docIds?, zoteroKeys?, paths?, reportTitle?, subtitle?, presenter?, theme?, language?, outputMode?, customPlan?, customNotesMarkdown?, outputDir? })`：基于多篇 PDF 文献划重点一键生成 16:9 学术组会汇报 `.pptx`（含封面、文献总览、单篇精读卡片、横向对比矩阵、综合讨论与参考文献页，并附带完整双语演讲备注）与 Obsidian/Notion 兼容结构化 `.md` 笔记。

## 典型协作工作流

1. **找文献 -> 侧栏打开精读**：先调用 `zotero_pdf_search` 列出匹配的 Zotero 论文，再调用 `open_pdf_translator({ zoteroKey })` 在右侧直接打开对应 PDF。
2. **划词即译 -> 高亮与回写 Zotero**：用户在右侧 PDF 上拖选文字即可浮窗即时翻译，按颜色分类（黄=结论 / 蓝=方法 / 绿=数据 / 粉=局限 / 紫=启发）高亮保存，并可同步写入 Zotero 子笔记或 PDF 标注。
3. **跨文献组会汇报 PPT & 结构化笔记**：在侧栏点击「📊 PPT/笔记」打开组会工坊一键直出，或请对话 AI 先调用 `translator_get_notes({ includeHighlights: true })` 读取多篇文献划重点、深度提炼后调用 `translator_generate_meeting_ppt` 生成高颜值 `.pptx` 与结构化 `.md` 笔记。
