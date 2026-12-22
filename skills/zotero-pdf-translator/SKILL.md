---
name: zotero-pdf-translator
description: 在右侧边栏打开 PDF 学术文献并进行鼠标划词即时翻译、双语高亮批注与 Zotero 文献库深度联动（浏览文集/标签、一键打开 Zotero PDF、查看与回写 Zotero 笔记与标注、联动 AI 深度精读）。当用户希望在侧栏读文献、划词翻译 PDF 或管理 Zotero 文献精读笔记时使用。
---

# 文献划词翻译阅读器 (zotero-pdf-translator)

## 工具速查

- `open_pdf_translator({ path?, paths?, zoteroKey?, query?, page? })`：在 Antigravity 右侧边栏打开 PDF 划词翻译阅读器。
  - 支持直接传入本地 PDF 绝对路径 `path` / `paths`。
  - 支持传入 `zoteroKey`（Zotero 文献 Key 或附件 Key）直接打开该条目的 PDF 附件并自动加载 Zotero 元数据与笔记。
  - 支持传入 `query` 快速匹配 Zotero 含 PDF 文献并打开。
  - 空参数 `{}` 打开面板，可直接在内置 Zotero 文献库抽屉浏览分类、搜索并打开任意文献。
- `zotero_pdf_search({ query?, collectionKey?, tag?, onlyWithPdf?, limit? })`：检索用户本地 Zotero 文献库（无论 Zotero 桌面端是否正在运行均可无锁读取），返回条目 Key、标题、作者、年份、期刊、DOI、PDF 路径与已有笔记数。
- `translator_get_notes({ path?, zoteroKey? })`：获取某篇文献（或全部文献）已保存的划词翻译高亮、译文批注与 Zotero 笔记摘要，便于 AI 汇总综述、提炼精读笔记或起草论文引用段落。

## 典型协作工作流

1. **找文献 -> 侧栏打开精读**：先调用 `zotero_pdf_search` 列出匹配的 Zotero 论文，再调用 `open_pdf_translator({ zoteroKey })` 在右侧直接打开对应 PDF。
2. **划词即译 -> 高亮与回写 Zotero**：用户在右侧 PDF 上拖选文字即可浮窗即时翻译，一键高亮保存，并可同步写入 Zotero 子笔记或 PDF 标注。
3. **难句精翻 / 综述整理**：用户在侧栏点击「发给对话 AI」或请 AI 调用 `translator_get_notes` 读取全部划词记录，生成结构化精读笔记或文献对比表。
