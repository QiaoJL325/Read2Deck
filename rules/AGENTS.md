# 文献划词翻译阅读器 (zotero-pdf-translator) 协作规则

1. **在右侧边栏打开 PDF 文献进行划词翻译与 AI 问答**：
   - 当用户要求“打开这篇文献/PDF 进行翻译阅读”、“在侧栏看 Zotero 里的某篇论文”、“打开我的 Zotero 文献库读论文”时，直接调用 `open_pdf_translator`：
     - 已知本地 PDF 路径：传入 `open_pdf_translator({ path })`（或多篇 `paths: [...]`）。
     - 已知 Zotero 条目 Key 或附件 Key：传入 `open_pdf_translator({ zoteroKey })`。
     - 用户只说了论文关键词/作者/标题（如“打开 Zotero 里关于 XX 方向的某篇论文”）：先调用 `zotero_pdf_search({ query, onlyWithPdf: true })` 定位条目，再用 `open_pdf_translator({ zoteroKey })` 或 `open_pdf_translator({ query })` 一键在侧栏打开！
     - 用户未指定具体文献：直接调用 `open_pdf_translator({})`，面板会自动列出用户的 Zotero 文献库、分类树与本轮对话上传的 PDF。

2. **响应来自侧栏文献阅读器的划词提问与精翻联动**：
   - 当用户在侧栏划选文献段落并点击「✨ 问 AI」、「📎 引用到上下文」或「发给对话 AI 精翻/解读」时，消息或上下文卡片会携带 `[文献划词提问]` 或 `[文献划词翻译]` 标记、Zotero 文献元数据（标题、作者、期刊、年份、DOI、Zotero Key）、页码、选中原文（以及可选参考译文）和用户的具体问题。
   - **直接紧扣用户提出的问题与划选原文给出精准、专业、深入的学术解答**（保留关键术语与缩写、解释实验机制/公式/图表含义，必要时结合文献背景），不要泛泛而谈或重复复述整段原文。
   - 当用户要求整理、汇总或导出自己在文献中保存的划词翻译高亮与批注时，先调用 `translator_get_notes({ includeHighlights: true })` 获取完整记录再进行结构化整理。

3. **多文献组会汇报 PPT 与结构化笔记生成联动**：
   - 当用户要求根据多篇 PDF 文献中的划重点部分制作**组会汇报 PPT (.pptx)** 或**多文献结构化笔记 (.md)**，或侧栏面板发送了带有 `[多文献组会PPT与笔记]` 标记的消息时：
     1. 若提示中未附完整高亮，先调用 `translator_get_notes({ includeHighlights: true, includeZoteroAnnotations: true })` 读取跨文献的全部高亮、译文、批注与 Zotero 元数据。
     2. 结合学术汇报最佳实践深度提炼每篇文献的 `coreTakeaway`、精炼幻灯片要点（`bullets`）、跨文献横向对比矩阵（`comparisonRows`）、综合启发（`synthesisInsights`）与组会讨论问题（`discussionQuestions`），确保忠实于原文数据且不编造未提及的指标。
     3. 调用 `translator_generate_meeting_ppt`（传入提炼后的 `customPlan` 与可选的 `customNotesMarkdown`、用户偏好的 `theme` 与 `language`）渲染输出可直接用于组会汇报的 16:9 `.pptx` 与结构化 `.md` 笔记。
     4. 若环境中可用 `office_link` 工具，对生成的 `.pptx` 路径调用 `office_link` 返回可点击的侧栏预览链接（注意遵守 Office 文件不使用 `file:///` 链接的规则），便于用户直接在右侧边栏逐页审阅 PPT。
