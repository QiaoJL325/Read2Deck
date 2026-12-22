import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import {
  computeDocId,
  openLocalPathInOs,
  openNativeFolderPicker,
  openNativePdfPicker,
  ReaderStore,
  resolveDataDir,
  resolveDefaultExportDir,
  sanitizeReadableFileName,
  sanitizeSlug,
  saveNativeFileDialog,
  saveNativeMarkdownDialog,
  toPublicSettings,
  validateLocalPdf,
} from './store.js';
import {
  buildLocalDeckPlan,
  collectStudioPapers,
  enhanceDeckPlanWithLlm,
  filterSelectedPapers,
  formatTodayDate,
  PPT_THEMES,
  renderDeckPlanToPptx,
  renderStructuredNotesMarkdown,
  sanitizeOutputBaseName,
} from './presentation.js';
import { TranslationService } from './translator.js';
import { openUrlInOsBrowser, startWebBridge, type WebBridgeInstance } from './web-bridge.js';
import { ZoteroService } from './zotero.js';
import type {
  HighlightColor,
  MeetingDeckPlan,
  PdfHighlightNote,
  PptThemeId,
  ReportLanguage,
  ReportOutputMode,
  StudioGenerateResult,
  TranslatorSettings,
} from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const APP_VERSION = '1.8.0';
const APP_URI = `ui://zotero-pdf-translator/app-v${APP_VERSION}.html`;
const LEGACY_APP_URI = 'ui://zotero-pdf-translator/app.html';
const DEFAULT_CHUNK_BYTES = 512 * 1024;
const MAX_CHUNK_BYTES = 1024 * 1024;

function getCliArg(prefix: string): string | undefined {
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith(prefix)) {
      return arg.slice(prefix.length).trim();
    }
  }
  return undefined;
}

function getAppHtmlPath(): string {
  const override = process.env.ZOTERO_PDF_TRANSLATOR_APP_HTML?.trim();
  if (override && fs.existsSync(override)) return override;
  return path.join(PLUGIN_ROOT, 'dist', 'app.html');
}

const dataDir = resolveDataDir(getCliArg('--data-dir='));
const store = new ReaderStore(dataDir);
const translator = new TranslationService(dataDir);
const zotero = new ZoteroService();

const binaryTokenMap = new Map<string, string>();
const activeUploads = new Map<
  string,
  { tmpPath: string; cleanName: string; totalChunks: number; received: number; hash: crypto.Hash }
>();

function registerBinaryToken(filePath: string): string {
  for (const [tok, p] of binaryTokenMap.entries()) {
    if (p === filePath) return tok;
  }
  const token = crypto.randomBytes(12).toString('hex');
  binaryTokenMap.set(token, filePath);
  if (binaryTokenMap.size > 40) {
    const oldest = binaryTokenMap.keys().next().value;
    if (oldest) binaryTokenMap.delete(oldest);
  }
  return token;
}

const server = new McpServer({
  name: 'zotero-pdf-translator',
  version: APP_VERSION,
});

interface RegisteredBridgeTool {
  handler: (args: Record<string, unknown>) => Promise<{
    content?: Array<{ type: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  }>;
}
const bridgeTools = new Map<string, RegisteredBridgeTool>();
const origRegisterTool = server.registerTool.bind(server);
(server as unknown as { registerTool: typeof server.registerTool }).registerTool = ((
  name: string,
  config: { inputSchema?: Record<string, z.ZodTypeAny> | z.ZodTypeAny },
  cb: (
    args: Record<string, unknown>,
    extra: unknown,
  ) => Promise<{
    content?: Array<{ type: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  }>,
) => {
  let zodSchema: z.ZodTypeAny | undefined;
  if (config?.inputSchema) {
    zodSchema =
      config.inputSchema instanceof z.ZodType
        ? config.inputSchema
        : z.object(config.inputSchema as Record<string, z.ZodTypeAny>);
  }
  bridgeTools.set(name, {
    handler: async (rawArgs) => {
      const parsed = zodSchema ? (zodSchema.parse(rawArgs ?? {}) as Record<string, unknown>) : rawArgs ?? {};
      return cb(parsed, {});
    },
  });
  return (origRegisterTool as (...a: unknown[]) => unknown)(name, config, cb);
}) as typeof server.registerTool;

let webBridgePromise: Promise<WebBridgeInstance> | null = null;
function ensureWebBridge(port?: number): Promise<WebBridgeInstance> {
  if (!webBridgePromise) {
    webBridgePromise = startWebBridge({
      appVersion: APP_VERSION,
      port,
      readAppHtml: () => {
        const htmlPath = getAppHtmlPath();
        if (!fs.existsSync(htmlPath)) {
          throw new Error(`找不到前端页面文件：${htmlPath}，请先运行 npm run build。`);
        }
        return fs.readFileSync(htmlPath, 'utf-8');
      },
      invokeTool: async (name, args) => {
        const entry = bridgeTools.get(name);
        if (!entry) {
          return { isError: true, content: [{ type: 'text', text: `Unknown tool: ${name}` }] };
        }
        try {
          return await entry.handler(args);
        } catch (err) {
          return {
            isError: true,
            content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
          };
        }
      },
    }).catch((err) => {
      webBridgePromise = null;
      throw err;
    });
  }
  return webBridgePromise;
}

function readAppHtmlResource(uri: string) {
  const htmlPath = getAppHtmlPath();
  if (!fs.existsSync(htmlPath)) {
    throw new Error(`找不到前端页面文件：${htmlPath}，请先运行 npm run build。`);
  }
  const html = fs.readFileSync(htmlPath, 'utf-8');
  return {
    contents: [
      {
        uri,
        mimeType: RESOURCE_MIME_TYPE,
        text: html,
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  };
}

// 1. Register versioned MCP App self-contained HTML UI resource (busts host URI caches on upgrade!)
registerAppResource(
  server,
  `文献划词翻译阅读器 v${APP_VERSION}`,
  APP_URI,
  {
    description:
      '右侧边栏 PDF 学术文献划词翻译、AI 问答与多文献组会 PPT 工坊阅读器：支持鼠标拖选即刻翻译/高亮/提问、划词历史管理、Zotero 7 双向联动与 16:9 组会汇报 PPT 生成',
    mimeType: RESOURCE_MIME_TYPE,
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => readAppHtmlResource(APP_URI),
);

// Legacy unversioned alias pointing to the exact same latest HTML
registerAppResource(
  server,
  '文献划词翻译阅读器',
  LEGACY_APP_URI,
  {
    description: '文献划词翻译阅读器（兼容旧版 URI 别名，始终返回最新版前端 HTML）',
    mimeType: RESOURCE_MIME_TYPE,
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => readAppHtmlResource(LEGACY_APP_URI),
);

// 2. Main entrypoint tool (Model + App + Side Pane + Global Sidebar)
registerAppTool(
  server,
  'open_pdf_translator',
  {
    title: '文献翻译',
    description:
      '在右侧边栏打开 Read2Deck 文献划词翻译阅读器（支持与 Zotero 文献库深度联动）。可传本地 PDF 绝对路径 path / paths，或传 Zotero 条目/附件 key (zoteroKey)，或传关键词 query 自动匹配 Zotero 含 PDF 文献直接打开；不传参数时始终回归原始欢迎主页，可随时选择桌面/本地 PDF、Zotero 文献或最近阅读。',
    inputSchema: {
      path: z.string().optional().describe('可选：单个本地 PDF 文件的绝对路径'),
      paths: z.array(z.string()).optional().describe('可选：一次性导入多篇本地 PDF 到标签页的路径数组'),
      zoteroKey: z
        .string()
        .optional()
        .describe('可选：Zotero 条目 Key 或 PDF 附件 Key（例如 ABCD1234）'),
      query: z
        .string()
        .optional()
        .describe('可选：按标题/作者/关键词搜索 Zotero 含 PDF 文献并直接打开最匹配的一篇'),
      page: z.number().int().min(1).optional().describe('可选：初始跳转页码（从 1 开始）'),
      openInBrowser: z
        .boolean()
        .optional()
        .describe('可选：在默认浏览器中打开本地伴随阅读窗口（适合 Codex CLI 纯终端环境或独立大屏阅读）'),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          {
            type: 'aux_pane',
            title: '文献翻译',
            hideFloatingComposer: true,
          },
          {
            type: 'global',
            title: '文献翻译',
          },
        ],
      },
    },
  },
  async (args) => {
    const settings = store.getSettings();
    const zoteroStatus = await zotero.getStatus(settings);
    const contextPdfs = store.discoverContextPdfs();

    const rawPaths: string[] = [];
    let resolvedZoteroTitle: string | null = null;
    let errorMsg: string | null = null;

    if (args?.zoteroKey?.trim()) {
      const hit = zotero.resolvePdfByZoteroKey(settings, args.zoteroKey.trim().toUpperCase());
      if (hit) {
        rawPaths.push(hit.pdfPath);
        resolvedZoteroTitle = hit.item.title;
      } else {
        errorMsg = `在 Zotero 库中未找到 Key 为 ${args.zoteroKey.trim()} 的可用本地 PDF 附件。`;
      }
    } else if (args?.query?.trim()) {
      try {
        const res = zotero.browseLibrary(settings, {
          query: args.query.trim(),
          onlyWithPdf: true,
          limit: 5,
        });
        const top = res.items.find((i) => i.pdfAttachment?.resolvedPath && i.pdfAttachment.exists);
        if (top?.pdfAttachment?.resolvedPath) {
          rawPaths.push(top.pdfAttachment.resolvedPath);
          resolvedZoteroTitle = top.title;
        } else {
          errorMsg = `在 Zotero 库中未找到包含本地 PDF 且匹配「${args.query.trim()}」的文献。`;
        }
      } catch (err) {
        errorMsg = err instanceof Error ? err.message : String(err);
      }
    }

    if (Array.isArray(args?.paths)) {
      for (const p of args.paths) {
        if (typeof p === 'string' && p.trim()) rawPaths.push(p.trim());
      }
    }
    if (typeof args?.path === 'string' && args.path.trim()) {
      rawPaths.unshift(args.path.trim());
    }

    const initialPaths: string[] = [];
    const skippedErrors: string[] = [];
    let initialPath: string | null = null;
    let resetToWelcome = false;

    if (rawPaths.length > 0) {
      const seen = new Set<string>();
      for (const raw of rawPaths) {
        try {
          const info = validateLocalPdf(raw);
          const key = process.platform === 'win32' ? info.absPath.toLowerCase() : info.absPath;
          if (!seen.has(key)) {
            seen.add(key);
            initialPaths.push(info.absPath);
          }
        } catch (err) {
          skippedErrors.push(err instanceof Error ? err.message : String(err));
        }
      }
      if (initialPaths.length > 0) {
        for (let i = initialPaths.length - 1; i >= 0; i--) {
          const matched = zotero.matchPdfToZotero(settings, initialPaths[i]);
          store.recordOpenedPdf(initialPaths[i], {
            zoteroItemKey: matched?.key,
            zoteroTitle: matched?.title,
          });
        }
        initialPath = initialPaths[0];
        errorMsg = null;
      } else if (!errorMsg) {
        errorMsg = skippedErrors[0] ?? '未找到有效的 PDF 文件。';
      }
    } else if (!errorMsg) {
      // Fresh empty launch (e.g. new conversation / sidebar open): always return to the original Welcome Hub
      // and reset the Studio session (clearing stored references and demoting prior highlights to historical)
      // instead of relying solely on host SessionStart hooks.
      store.clearActivePdf();
      store.resetStudioSession();
      initialPath = null;
      resetToWelcome = true;
    }

    const initialPage = args?.page ?? (initialPath ? store.getLastPage(initialPath) : 1);
    const recentFiles = store.listRecentPdfs();

    const structuredPayload: Record<string, unknown> = {
      initialPath,
      initialPaths,
      initialPage,
      resetToWelcome,
      error: errorMsg,
      skippedErrors,
      zoteroStatus,
      recentFiles,
      contextPdfs,
      localPdfs: store.discoverQuickLocalPdfs(),
      highlightedPaperCount: store.countActiveStudioPapers(),
      settings: toPublicSettings(settings),
    };

    let webUrl: string | undefined;
    if (args?.openInBrowser) {
      try {
        const bridge = await ensureWebBridge();
        webUrl = bridge.createLaunchUrl(structuredPayload);
        structuredPayload.webUrl = webUrl;
        if (process.env.ZPT_NO_AUTO_BROWSER !== '1') {
          await openUrlInOsBrowser(webUrl).catch(() => {});
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errorMsg = errorMsg ? `${errorMsg}；本地浏览器服务启动失败：${msg}` : `本地浏览器服务启动失败：${msg}`;
        structuredPayload.error = errorMsg;
      }
    }

    const baseSummary = errorMsg
      ? `打开文献划词翻译面板提示：${errorMsg}（可在 Zotero 文献库抽屉中手动挑选或检索文献）。`
      : initialPath
        ? `已在「文献翻译」阅读器打开：${resolvedZoteroTitle || path.basename(initialPath)}（${initialPath}）。用户可直接用鼠标拖选 PDF 中任意段落即时翻译、高亮保存并同步到 Zotero 笔记。`
        : `已打开「文献翻译」阅读器（检测到本地 Zotero 库共 ${zoteroStatus.totalItems} 篇文献 / ${zoteroStatus.totalPdfs} 篇含 PDF）。用户可直接浏览 Zotero 分类并一键打开 PDF 划词翻译。`;
    const textSummary = webUrl ? `${baseSummary}\n本地浏览器伴随阅读地址：${webUrl}` : baseSummary;

    return {
      content: [{ type: 'text' as const, text: textSummary }],
      structuredContent: structuredPayload,
    };
  },
);

// 3. Model-visible eager tool: search user's local Zotero library
server.registerTool(
  'zotero_pdf_search',
  {
    title: '检索 Zotero 文献库',
    description:
      '快速检索用户本地 Zotero 文献库（无论 Zotero 桌面端是否运行均可无锁读取），返回文集分类树与匹配的文献条目、DOI、PDF 附件路径与 Zotero Key。找到目标文献后可直接传 zoteroKey 给 open_pdf_translator 在右侧边栏打开精读。',
    inputSchema: {
      query: z.string().optional().describe('关键词（匹配标题、作者、期刊、年份、DOI、标签、摘要）'),
      collectionKey: z.string().optional().describe('可选：按 Zotero 文集 Key 筛选'),
      tag: z.string().optional().describe('可选：按标签筛选'),
      onlyWithPdf: z.boolean().optional().describe('可选：是否只返回包含本地 PDF 附件的文献（默认 false）'),
      limit: z.number().int().min(1).max(50).optional().describe('返回条目上限（默认 20）'),
    },
  },
  async (args) => {
    const settings = store.getSettings();
    const status = await zotero.getStatus(settings);
    if (!status.available) {
      return {
        content: [
          {
            type: 'text' as const,
            text: `未能读取本地 Zotero 文献库：${status.error || status.sqlitePath}`,
          },
        ],
        structuredContent: { status, collections: [], items: [], totalMatched: 0 },
      };
    }

    const res = zotero.browseLibrary(settings, {
      query: args?.query,
      collectionKey: args?.collectionKey,
      tag: args?.tag,
      onlyWithPdf: args?.onlyWithPdf ?? false,
      limit: args?.limit ?? 20,
    });

    const colSummary = res.collections
      .map((c) => `- ${c.name} (key: ${c.key}, ${c.itemCount}篇/${c.pdfCount} PDF)`)
      .join('\n');

    const itemLines = res.items.map((it, idx) => {
      const pdfLabel = it.hasPdf && it.pdfAttachment?.resolvedPath
        ? `PDF: ${it.pdfAttachment.fileName} (attKey: ${it.pdfAttachment.key})`
        : '无本地 PDF';
      return `${idx + 1}. **${it.title}** (${it.year || 'n.d.'}) [${it.key}]\n   - 作者: ${it.authorShort} | 期刊: ${it.publication || '—'} | DOI: ${it.doi || '—'}\n   - ${pdfLabel} | 笔记: ${it.noteCount} | 文集: ${it.collectionNames.join(', ') || '未分类'}`;
    });

    const text = [
      `本地 Zotero 库（${status.dataDir}，共 ${status.totalItems} 篇文献，${status.totalPdfs} 篇含 PDF），本次匹配 ${res.totalMatched} 篇：`,
      '',
      itemLines.length > 0 ? itemLines.join('\n\n') : '（无匹配条目）',
      '',
      res.collections.length > 0 ? `文集列表：\n${colSummary}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    return {
      content: [{ type: 'text' as const, text }],
      structuredContent: {
        status,
        collections: res.collections,
        items: res.items,
        totalMatched: res.totalMatched,
      },
    };
  },
);

// 4. Model-visible eager tool: read saved highlights & translations for AI synthesis
server.registerTool(
  'translator_get_notes',
  {
    title: '读取文献划词翻译笔记',
    description:
      '读取用户在「文献划词翻译」侧栏中保存的 PDF 划词高亮、原文与译文批注，以及对应的 Zotero 文献元数据和已有 Zotero 笔记，便于 AI 整理综述、制作组会汇报 PPT 或撰写结构化精读笔记。传 includeHighlights=true 可一次性获取全部多篇文献的完整划重点内容。',
    inputSchema: {
      path: z.string().optional().describe('可选：指定本地 PDF 路径'),
      zoteroKey: z.string().optional().describe('可选：指定 Zotero 条目 Key 或附件 Key'),
      includeHighlights: z
        .boolean()
        .optional()
        .describe('可选：查询全部文献时是否一并返回每篇文献的完整划重点与译文明细（默认 false）'),
      includeZoteroAnnotations: z
        .boolean()
        .optional()
        .describe('可选：是否同时包含 Zotero PDF 原生高亮标注（默认 true）'),
    },
  },
  async (args) => {
    const settings = store.getSettings();
    let targetPath: string | null = null;
    let zoteroDetail = null;

    if (args?.zoteroKey?.trim()) {
      const resolved = zotero.resolvePdfByZoteroKey(settings, args.zoteroKey.trim().toUpperCase());
      if (resolved) {
        targetPath = resolved.pdfPath;
        zoteroDetail = resolved.item;
      } else {
        zoteroDetail = zotero.getItemDetail(settings, args.zoteroKey.trim().toUpperCase());
      }
    } else if (args?.path?.trim()) {
      const info = validateLocalPdf(args.path.trim());
      targetPath = info.absPath;
      zoteroDetail = zotero.matchPdfToZotero(settings, targetPath);
    }

    if (targetPath || zoteroDetail) {
      const hlFile = targetPath ? store.loadHighlights(computeDocId(targetPath)) : null;
      const highlights = hlFile?.highlights ?? [];
      const hlLines = highlights.map(
        (h, i) =>
          `${i + 1}. [P.${h.pageNum}] (${h.engine}${h.syncedToZotero ? ', 已同步 Zotero' : ''})\n   - 原文: ${h.cleanedText || h.originalText}\n   - 译文: ${h.translatedText}${h.comment ? `\n   - 批注: ${h.comment}` : ''}`,
      );
      const zNoteLines = (zoteroDetail?.notes ?? []).map(
        (n, i) => `${i + 1}. ${n.title} (${n.dateModified})\n${n.plainText.slice(0, 800)}`,
      );

      const header = zoteroDetail
        ? `文献：${zoteroDetail.title} (${zoteroDetail.authorShort}, ${zoteroDetail.year || 'n.d.'}) [Zotero Key: ${zoteroDetail.key}]`
        : `PDF：${targetPath}`;

      const text = [
        header,
        '',
        `=== 划词翻译高亮 (${highlights.length} 条) ===`,
        hlLines.length > 0 ? hlLines.join('\n\n') : '（暂无划词保存记录）',
        zNoteLines.length > 0 ? `\n=== Zotero 已有笔记 (${zNoteLines.length} 条) ===\n${zNoteLines.join('\n\n')}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      return {
        content: [{ type: 'text' as const, text }],
        structuredContent: {
          sourcePath: targetPath,
          zoteroItem: zoteroDetail,
          highlights,
        },
      };
    }

    // List all papers that have saved translation highlights (and optionally Zotero annotations)
    const allFiles = store.listAllHighlightFiles();
    const papers = collectStudioPapers(store, zotero, settings, {
      includeZoteroAnnotatedPapers: args?.includeZoteroAnnotations ?? false,
    });

    if (papers.length === 0) {
      return {
        content: [
          {
            type: 'text' as const,
            text: '目前还没有已保存的划词翻译高亮笔记。请先在右侧「文献翻译」面板打开 PDF，拖选文字并点击「高亮保存」。',
          },
        ],
        structuredContent: { files: [], papers: [] },
      };
    }

    const summaryLines = papers.map((p, idx) => {
      const head = `${idx + 1}. **${p.title}** (${p.authorShort || '—'}, ${p.year || 'n.d.'})${p.zoteroItemKey ? ` [Zotero: ${p.zoteroItemKey}]` : ''} — ${p.highlights.length} 条重点 (docId: ${p.docId})`;
      if (!args?.includeHighlights) {
        return `${head}\n   - 路径: ${p.sourcePath}`;
      }
      const details = p.highlights.map(
        (h, hIdx) =>
          `   ${hIdx + 1}) [P.${h.pageNum} · ${h.color} · ${h.source}] 原文: ${h.cleanedText}\n      译文: ${h.translatedText || '—'}${h.comment ? `\n      批注: ${h.comment}` : ''}`,
      );
      return `${head}\n   - 期刊/DOI: ${p.publication || '—'} | ${p.doi || '—'}\n${details.join('\n')}`;
    });

    return {
      content: [
        {
          type: 'text' as const,
          text: `共找到 ${papers.length} 篇含重点标注的文献：\n\n${summaryLines.join('\n\n')}`,
        },
      ],
      structuredContent: { files: allFiles, papers },
    };
  },
);

// 5. Model-visible eager tool: generate multi-paper lab meeting PPTX & structured notes
const customBulletSchema = z.object({
  tag: z.string().min(1).max(24),
  color: z.enum(['yellow', 'blue', 'green', 'pink', 'purple']).optional(),
  headline: z.string().min(1).max(240),
  detail: z.string().max(260).optional(),
  pageNum: z.number().int().min(1).optional(),
  comment: z.string().max(200).optional(),
});

const customPaperPlanSchema = z.object({
  paperIndex: z.number().int().min(1).optional(),
  docId: z.string().optional(),
  title: z.string().optional(),
  shortTitle: z.string().optional(),
  citationLine: z.string().optional(),
  doi: z.string().optional(),
  keyMetrics: z.array(z.string()).optional(),
  coreTakeaway: z.string().optional(),
  bullets: z.array(customBulletSchema).optional(),
  speakerNotes: z.string().optional(),
});

const customComparisonRowSchema = z.object({
  paperLabel: z.string(),
  focus: z.string(),
  methodOrStrategy: z.string(),
  keyResults: z.string(),
  limitationsOrInsights: z.string(),
});

server.registerTool(
  'translator_generate_meeting_ppt',
  {
    title: '生成多文献组会汇报 PPT 与结构化笔记',
    description:
      '根据用户在多篇 PDF 文献中划重点（高亮译文、个人批注及可选的 Zotero 原生标注），自动生成可直接用于学术组会汇报的 16:9 可编辑 PowerPoint (.pptx) 与结构化精读笔记 (.md)。AI 可直接传入已选文献 docIds/zoteroKeys/paths 一键生成，也可传入 AI 深度提炼后的 customPlan / customNotesMarkdown 获得更高质量的学术汇报排版。',
    inputSchema: {
      docIds: z.array(z.string()).optional().describe('可选：指定纳入的文献 docId 列表（留空则自动包含全部有划重点的文献）'),
      zoteroKeys: z.array(z.string()).optional().describe('可选：指定纳入的 Zotero 条目 Key 列表'),
      paths: z.array(z.string()).optional().describe('可选：指定纳入的本地 PDF 绝对路径列表'),
      reportTitle: z.string().optional().describe('可选：组会汇报主标题'),
      subtitle: z.string().optional().describe('可选：汇报副标题'),
      presenter: z.string().optional().describe('可选：汇报人姓名'),
      dateStr: z.string().optional().describe('可选：汇报日期（默认当天 YYYY-MM-DD）'),
      theme: z
        .enum(['norman_editorial', 'academic_navy', 'nature_teal', 'minimal_slate', 'dark_tech'])
        .optional()
        .describe('可选：PPT 学术配色主题（norman_editorial 学术青墨默认 | academic_navy | nature_teal | minimal_slate | dark_tech）'),
      language: z
        .enum(['zh', 'bilingual', 'en'])
        .optional()
        .describe('可选：汇报语言风格（zh 中文精炼 | bilingual 中英双语对照 | en 英文汇报）'),
      outputMode: z
        .enum(['both', 'ppt', 'notes'])
        .optional()
        .describe('可选：产出内容（both 同时生成 PPT+结构化笔记，默认 | ppt 仅 PPT | notes 仅结构化笔记）'),
      includeZoteroAnnotations: z.boolean().optional().describe('可选：是否合并 Zotero PDF 原生标注（默认 true）'),
      includeOriginalVisuals: z.boolean().optional().describe('可选：是否自动嵌入已缓存的论文真实首页与原图（默认 true）'),
      useLlmSynthesis: z.boolean().optional().describe('可选：是否调用插件内配置的 LLM API 进一步提炼（默认 false）'),
      outputDir: z.string().optional().describe('可选：输出目录（默认保存到桌面「文献组会汇报」文件夹）'),
      outputBaseName: z.string().optional().describe('可选：输出文件基础名（不含扩展名）'),
      customPlan: z
        .object({
          executiveSummary: z.array(z.string()).optional(),
          papers: z.array(customPaperPlanSchema).optional(),
          comparisonRows: z.array(customComparisonRowSchema).optional(),
          synthesisInsights: z.array(z.string()).optional(),
          discussionQuestions: z.array(z.string()).optional(),
          references: z.array(z.string()).optional(),
        })
        .optional()
        .describe('可选：由对话 AI 深度提炼后的结构化汇报大纲，覆盖自动提炼的标题/要点/横向对比与讨论问题'),
      customNotesMarkdown: z
        .string()
        .optional()
        .describe('可选：由对话 AI 撰写的自定义结构化 Markdown 笔记正文（提供时直接写入 .md 文件）'),
    },
  },
  async (args) => {
    const settings = store.getSettings();
    const includeZotero = args?.includeZoteroAnnotations !== false;
    const allPapers = collectStudioPapers(store, zotero, settings, {
      extraReferencePaths: args?.paths,
      extraZoteroKeys: args?.zoteroKeys,
      includeZoteroAnnotatedPapers: includeZotero,
      includeStoredReferences: true,
    });

    const selection: Array<{ docId?: string; sourcePath?: string; zoteroItemKey?: string; allowNoHighlights?: boolean }> = [];
    for (const id of args?.docIds ?? []) selection.push({ docId: id, allowNoHighlights: true });
    for (const key of args?.zoteroKeys ?? []) selection.push({ zoteroItemKey: key, allowNoHighlights: true });
    for (const p of args?.paths ?? []) selection.push({ sourcePath: p, allowNoHighlights: true });

    const selectedPapers = filterSelectedPapers(allPapers, selection.length > 0 ? selection : undefined, {
      includeZoteroAnnotations: includeZotero,
    });

    if (selectedPapers.length === 0 && !args?.customPlan?.papers?.length) {
      return {
        content: [
          {
            type: 'text' as const,
            text: '未找到可用的文献。请在右侧「文献翻译」面板中划选重点，或在组会 PPT 工坊中从 Zotero / 桌面添加参考文献，或在参数中提供 paths / zoteroKeys / customPlan。',
          },
        ],
        structuredContent: { cancelled: true, paperCount: 0, highlightCount: 0, notesMarkdown: '', usedLlm: false },
      };
    }

    const theme: PptThemeId = args?.theme || 'norman_editorial';
    const language: ReportLanguage = args?.language || 'zh';
    const outputMode: ReportOutputMode = args?.outputMode || 'both';
    const dateStr = args?.dateStr?.trim() || formatTodayDate();
    const presenter = args?.presenter?.trim() || store.getLastPresenter() || (language === 'en' ? 'Research Group' : '组会汇报人');

    let plan: MeetingDeckPlan = buildLocalDeckPlan(selectedPapers, {
      reportTitle: args?.reportTitle,
      subtitle: args?.subtitle,
      presenter,
      dateStr,
      theme,
      language,
    });

    let usedLlm = false;
    let llmWarning: string | undefined;

    if (args?.customPlan) {
      const cp = args.customPlan;
      if (cp.executiveSummary?.length) plan.executiveSummary = cp.executiveSummary;
      if (cp.comparisonRows?.length) plan.comparisonRows = cp.comparisonRows;
      if (cp.synthesisInsights?.length) plan.synthesisInsights = cp.synthesisInsights;
      if (cp.discussionQuestions?.length) plan.discussionQuestions = cp.discussionQuestions;
      if (cp.references?.length) plan.references = cp.references;
      if (cp.papers?.length) {
        if (plan.papers.length === 0) {
          plan.papers = cp.papers.map((ap, i) => ({
            paperIndex: ap.paperIndex ?? i + 1,
            docId: ap.docId,
            title: ap.title || ap.shortTitle || `Paper ${i + 1}`,
            shortTitle: ap.shortTitle || ap.title || `Paper ${i + 1}`,
            citationLine: ap.citationLine || '',
            doi: ap.doi,
            keyMetrics: ap.keyMetrics || [],
            coreTakeaway: ap.coreTakeaway || '',
            bullets: (ap.bullets || []).map((b) => ({
              tag: b.tag,
              color: b.color || 'yellow',
              headline: b.headline,
              detail: b.detail,
              pageNum: b.pageNum,
              comment: b.comment,
            })),
            speakerNotes: ap.speakerNotes || '',
          }));
        } else {
          plan.papers = plan.papers.map((bp, i) => {
            const ap = cp.papers?.find((x) => (x.docId && x.docId === bp.docId) || x.paperIndex === bp.paperIndex) || cp.papers?.[i];
            if (!ap) return bp;
            return {
              ...bp,
              shortTitle: ap.shortTitle || bp.shortTitle,
              coreTakeaway: ap.coreTakeaway || bp.coreTakeaway,
              keyMetrics: ap.keyMetrics?.length ? ap.keyMetrics : bp.keyMetrics,
              bullets: ap.bullets?.length
                ? ap.bullets.map((b) => ({
                    tag: b.tag,
                    color: b.color || 'yellow',
                    headline: b.headline,
                    detail: b.detail,
                    pageNum: b.pageNum,
                    comment: b.comment,
                  }))
                : bp.bullets,
              speakerNotes: ap.speakerNotes || bp.speakerNotes,
            };
          });
        }
      }
      usedLlm = true;
    } else if (args?.useLlmSynthesis) {
      const enhanced = await enhanceDeckPlanWithLlm(plan, selectedPapers, settings);
      plan = enhanced.plan;
      usedLlm = enhanced.usedLlm;
      llmWarning = enhanced.warning;
    }

    if (args?.includeOriginalVisuals === false) {
      plan.papers = plan.papers.map((p) => ({ ...p, coverImage: undefined, figures: [] }));
    }

    const outDir = path.resolve(args?.outputDir?.trim() || store.getLastExportDir() || resolveDefaultExportDir());
    fs.mkdirSync(outDir, { recursive: true });
    const baseName = sanitizeOutputBaseName(args?.outputBaseName?.trim() || `${plan.reportTitle}_${dateStr}`);

    const notesMarkdown = args?.customNotesMarkdown?.trim() || renderStructuredNotesMarkdown(plan, selectedPapers);
    let pptPath: string | undefined;
    let notesPath: string | undefined;
    let slideCount: number | undefined;
    let slides: StudioGenerateResult['slides'];

    if (outputMode === 'both' || outputMode === 'ppt') {
      const targetPpt = path.join(outDir, `${baseName}.pptx`);
      const rendered = await renderDeckPlanToPptx(plan, targetPpt);
      pptPath = rendered.savedPath;
      slideCount = rendered.slideCount;
      slides = rendered.slides;
    }
    if (outputMode === 'both' || outputMode === 'notes') {
      const targetMd = path.join(outDir, `${baseName}_结构化笔记.md`);
      fs.writeFileSync(targetMd, notesMarkdown, 'utf8');
      notesPath = targetMd;
    }

    if (args?.presenter?.trim()) store.setLastPresenter(args.presenter.trim());
    store.setLastExportDir(outDir);

    const totalHighlights = selectedPapers.reduce((acc, p) => acc + p.highlights.length, 0);
    const summaryParts = [
      `已成功生成组会文献汇报产物（涵盖 ${plan.papers.length} 篇文献 · ${totalHighlights} 条重点，主题：${PPT_THEMES[theme].name}）：`,
      pptPath ? `- **组会汇报 PPT (.pptx)**（共 ${slideCount} 页，含完整演讲者备注）：${pptPath}` : null,
      notesPath ? `- **多文献结构化笔记 (.md)**：${notesPath}` : null,
      llmWarning ? `- 提示：${llmWarning}` : null,
      pptPath ? '\n提示：如已安装 office-viewer 插件，可调用 office_link 在右侧边栏直接预览生成的 PPTX。' : null,
    ].filter(Boolean);

    const result: StudioGenerateResult = {
      cancelled: false,
      pptPath,
      notesPath,
      slideCount,
      paperCount: plan.papers.length,
      highlightCount: totalHighlights,
      notesMarkdown,
      usedLlm,
      llmWarning,
      slides,
    };

    return {
      content: [{ type: 'text' as const, text: summaryParts.join('\n') }],
      structuredContent: result as unknown as Record<string, unknown>,
    };
  },
);

// ---------------------------------------------------------------------------
// App-only tools (visibility: ['app'])
// ---------------------------------------------------------------------------
const APP_ONLY_META = { ui: { visibility: ['app' as const] } };

server.registerTool(
  'reader_open_pdf',
  {
    description: 'App-only: open a local PDF or Zotero item PDF, match Zotero metadata, load saved highlights.',
    inputSchema: {
      path: z.string().optional(),
      zoteroKey: z.string().optional(),
      page: z.number().int().min(1).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ path: rawPath, zoteroKey, page }) => {
    const settings = store.getSettings();
    let targetPath = rawPath?.trim() || '';
    let zoteroItem = null;

    if (zoteroKey?.trim()) {
      const hit = zotero.resolvePdfByZoteroKey(settings, zoteroKey.trim().toUpperCase());
      if (!hit) {
        throw new Error(`Zotero 条目 ${zoteroKey} 没有可用的本地 PDF 附件。`);
      }
      targetPath = hit.pdfPath;
      zoteroItem = hit.item;
    }

    const info = validateLocalPdf(targetPath);
    if (!zoteroItem) {
      zoteroItem = zotero.matchPdfToZotero(settings, info.absPath);
    }

    const binaryToken = registerBinaryToken(info.absPath);
    const hlFile = store.loadHighlights(info.docId);
    const initialPage = page ?? store.getLastPage(info.absPath);
    const recentFiles = store.recordOpenedPdf(info.absPath, {
      lastPage: initialPage,
      zoteroItemKey: zoteroItem?.key,
      zoteroTitle: zoteroItem?.title,
    });
    const zoteroStatus = await zotero.getStatus(settings);

    const payload = {
      docId: info.docId,
      sourcePath: info.absPath,
      fileName: info.fileName,
      binaryToken,
      totalBytes: info.size,
      initialPage,
      highlights: hlFile?.highlights ?? [],
      zoteroItem,
      zoteroStatus,
      recentFiles,
      contextPdfs: store.discoverContextPdfs(),
      localPdfs: store.discoverQuickLocalPdfs(),
      history: store.listHistory(),
      settings: toPublicSettings(settings),
    };

    return {
      content: [{ type: 'text' as const, text: `Opened ${info.fileName}` }],
      structuredContent: payload,
    };
  },
);

server.registerTool(
  'reader_load_chunk',
  {
    description: 'App-only: stream a byte range of a PDF file.',
    inputSchema: {
      binaryToken: z.string(),
      offset: z.number().int().min(0),
      length: z.number().int().min(1024).max(MAX_CHUNK_BYTES).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ binaryToken, offset, length }) => {
    const filePath = binaryTokenMap.get(binaryToken);
    if (!filePath || !fs.existsSync(filePath)) {
      throw new Error('PDF 文件句柄已失效，请重新打开文献。');
    }
    const st = fs.statSync(filePath);
    const chunkLen = Math.min(length ?? DEFAULT_CHUNK_BYTES, Math.max(0, st.size - offset));
    if (chunkLen <= 0) {
      return {
        content: [{ type: 'text' as const, text: 'EOF' }],
        structuredContent: {
          base64: '',
          offset,
          bytesRead: 0,
          totalBytes: st.size,
          eof: true,
        },
      };
    }
    const buf = Buffer.alloc(chunkLen);
    const fd = fs.openSync(filePath, 'r');
    let bytesRead = 0;
    try {
      bytesRead = fs.readSync(fd, buf, 0, chunkLen, offset);
    } finally {
      fs.closeSync(fd);
    }
    const slice = bytesRead === chunkLen ? buf : buf.subarray(0, bytesRead);
    return {
      content: [{ type: 'text' as const, text: `Read ${bytesRead} bytes` }],
      structuredContent: {
        base64: slice.toString('base64'),
        offset,
        bytesRead,
        totalBytes: st.size,
        eof: offset + bytesRead >= st.size,
      },
    };
  },
);

server.registerTool(
  'reader_get_pdf_asset',
  {
    description: 'App-only: fetch local PDF.js CMap or standard font binary asset.',
    inputSchema: {
      kind: z.enum(['cMapUrl', 'standardFontDataUrl']),
      filename: z.string().min(1).max(160),
    },
    _meta: APP_ONLY_META,
  },
  async ({ kind, filename }) => {
    const safeName = path.basename(filename);
    if (safeName !== filename || safeName.includes('..')) {
      throw new Error(`Invalid PDF asset name: ${filename}`);
    }
    const subDir = kind === 'cMapUrl' ? 'cmaps' : 'standard_fonts';
    const fullPath = path.join(PLUGIN_ROOT, 'dist', 'pdf-assets', subDir, safeName);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`PDF asset not found: ${subDir}/${safeName}`);
    }
    const data = fs.readFileSync(fullPath);
    return {
      content: [{ type: 'text' as const, text: safeName }],
      structuredContent: { base64: data.toString('base64') },
    };
  },
);

const rectSchema = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
});

const pdfRectSchema = z.array(z.number()).min(4).max(4);

function normalizePdfRects(raw?: number[][] | null): Array<[number, number, number, number]> | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const cleaned: Array<[number, number, number, number]> = [];
  for (const r of raw) {
    if (Array.isArray(r) && r.length >= 4 && r.slice(0, 4).every((n) => Number.isFinite(n))) {
      cleaned.push([r[0], r[1], r[2], r[3]]);
    }
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

server.registerTool(
  'reader_translate',
  {
    description: 'App-only: translate selected PDF text using configured translation engine.',
    inputSchema: {
      text: z.string().min(1).max(20000),
      engine: z.enum(['google', 'llm', 'deepl', 'mymemory']).nullish(),
      targetLang: z.enum(['zh-CN', 'en', 'zh-TW', 'ja']).nullish(),
      cleanPdf: z.boolean().nullish(),
      bypassCache: z.boolean().nullish(),
      paperTitle: z.string().nullish(),
      docId: z.string().nullish(),
      sourcePath: z.string().nullish(),
      fileName: z.string().nullish(),
      pageNum: z.number().int().min(1).nullish(),
      rects: z.array(rectSchema).nullish(),
      pdfRects: z.array(pdfRectSchema).nullish(),
      recordHistory: z.boolean().nullish(),
    },
    _meta: APP_ONLY_META,
  },
  async ({
    text,
    engine,
    targetLang,
    cleanPdf,
    bypassCache,
    paperTitle,
    docId,
    sourcePath,
    fileName,
    pageNum,
    rects,
    pdfRects,
    recordHistory,
  }) => {
    const settings = store.getSettings();
    const res = await translator.translate({
      text,
      settings,
      engineOverride: engine ?? undefined,
      targetLangOverride: targetLang ?? undefined,
      cleanPdfOverride: cleanPdf ?? undefined,
      bypassCache: bypassCache ?? undefined,
      paperTitle: paperTitle ?? undefined,
    });
    let history = undefined;
    if (recordHistory !== false && typeof pageNum === 'number' && pageNum >= 1) {
      history = store.addHistoryItem({
        id: `hist_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        docId: docId || undefined,
        sourcePath: sourcePath || undefined,
        fileName: fileName || paperTitle || undefined,
        pageNum,
        originalText: res.originalText,
        cleanedText: res.cleanedText,
        translatedText: res.translatedText,
        engine: res.engineUsed,
        targetLang: res.targetLang,
        rects: Array.isArray(rects) ? rects : undefined,
        pdfRects: normalizePdfRects(pdfRects),
        cached: res.cached,
        timestamp: Date.now(),
      });
    }
    return {
      content: [{ type: 'text' as const, text: res.translatedText }],
      structuredContent: {
        ...(res as unknown as Record<string, unknown>),
        ...(history ? { history } : {}),
      },
    };
  },
);

const highlightSchema = z.object({
  id: z.string().min(1),
  pageNum: z.number().int().min(1),
  originalText: z.string(),
  cleanedText: z.string(),
  translatedText: z.string(),
  engine: z.string(),
  targetLang: z.enum(['zh-CN', 'en', 'zh-TW', 'ja']),
  color: z.enum(['yellow', 'blue', 'green', 'pink', 'purple']),
  comment: z.string().nullish(),
  rects: z.array(rectSchema),
  pdfRects: z.array(pdfRectSchema).nullish(),
  createdAt: z.number(),
  updatedAt: z.number(),
  syncedToZotero: z.boolean().nullish(),
  zoteroNoteKey: z.string().nullish(),
  zoteroAnnotationKey: z.string().nullish(),
});

server.registerTool(
  'reader_save_highlight',
  {
    description: 'App-only: save or update a PDF text highlight and translation note.',
    inputSchema: {
      docId: z.string().min(1),
      sourcePath: z.string().min(1),
      zoteroItemKey: z.string().nullish(),
      zoteroAttachmentKey: z.string().nullish(),
      highlight: highlightSchema,
    },
    _meta: APP_ONLY_META,
  },
  async ({ docId, sourcePath, zoteroItemKey, zoteroAttachmentKey, highlight }) => {
    const cleanNote: PdfHighlightNote = {
      id: highlight.id,
      pageNum: highlight.pageNum,
      originalText: highlight.originalText,
      cleanedText: highlight.cleanedText,
      translatedText: highlight.translatedText,
      engine: highlight.engine,
      targetLang: highlight.targetLang,
      color: highlight.color,
      comment: highlight.comment?.trim() || undefined,
      rects: (highlight.rects || []).filter(
        (r) => Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h),
      ),
      pdfRects: normalizePdfRects(highlight.pdfRects),
      createdAt: highlight.createdAt,
      updatedAt: highlight.updatedAt,
      syncedToZotero: highlight.syncedToZotero ?? undefined,
      zoteroNoteKey: highlight.zoteroNoteKey || undefined,
      zoteroAnnotationKey: highlight.zoteroAnnotationKey || undefined,
    };
    const saved = store.upsertHighlight({
      docId,
      sourcePath,
      zoteroItemKey: zoteroItemKey || undefined,
      zoteroAttachmentKey: zoteroAttachmentKey || undefined,
      highlight: cleanNote,
    });
    return {
      content: [{ type: 'text' as const, text: 'saved' }],
      structuredContent: {
        highlights: saved.highlights,
        updatedAt: saved.updatedAt,
        highlightedPaperCount: store.countActiveStudioPapers(),
      },
    };
  },
);

server.registerTool(
  'reader_delete_history',
  {
    description: 'App-only: delete a single translation history item or clear translation history.',
    inputSchema: {
      id: z.string().nullish(),
      clearAll: z.boolean().nullish(),
      docId: z.string().nullish(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ id, clearAll, docId }) => {
    let history;
    if (clearAll) {
      history = store.clearHistory(docId || undefined);
    } else if (id) {
      history = store.deleteHistoryItem(id);
    } else {
      history = store.listHistory();
    }
    return {
      content: [{ type: 'text' as const, text: `remaining:${history.length}` }],
      structuredContent: { history },
    };
  },
);

server.registerTool(
  'reader_delete_highlight',
  {
    description: 'App-only: delete a saved PDF highlight and translation note.',
    inputSchema: {
      docId: z.string().min(1),
      highlightId: z.string().min(1),
    },
    _meta: APP_ONLY_META,
  },
  async ({ docId, highlightId }) => {
    const saved = store.deleteHighlight(docId, highlightId);
    return {
      content: [{ type: 'text' as const, text: 'deleted' }],
      structuredContent: {
        highlights: saved?.highlights ?? [],
        highlightedPaperCount: store.countActiveStudioPapers(),
      },
    };
  },
);

server.registerTool(
  'reader_clear_highlights',
  {
    description: 'App-only: clear all saved highlights for a single PDF or across all PDFs.',
    inputSchema: {
      docId: z.string().nullish(),
      clearAll: z.boolean().nullish(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ docId, clearAll }) => {
    let clearedDocs = 0;
    if (clearAll) {
      clearedDocs = store.clearAllHighlights().clearedDocs;
    } else if (docId) {
      clearedDocs = store.clearDocHighlights(docId) ? 1 : 0;
    }
    return {
      content: [{ type: 'text' as const, text: `cleared:${clearedDocs}` }],
      structuredContent: {
        ok: true,
        clearedDocs,
        highlights: [],
        highlightedPaperCount: store.countActiveStudioPapers(),
      },
    };
  },
);

server.registerTool(
  'reader_update_last_page',
  {
    description: 'App-only: remember current reading page for a PDF.',
    inputSchema: {
      sourcePath: z.string().min(1),
      pageNum: z.number().int().min(1),
    },
    _meta: APP_ONLY_META,
  },
  async ({ sourcePath, pageNum }) => {
    store.updateLastPage(sourcePath, pageNum);
    return {
      content: [{ type: 'text' as const, text: 'ok' }],
      structuredContent: { ok: true },
    };
  },
);

server.registerTool(
  'reader_close_pdf',
  {
    description: 'App-only: clear active opened PDF state when user closes all open PDFs.',
    inputSchema: {
      sourcePath: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ sourcePath }) => {
    store.clearActivePdf(sourcePath);
    return {
      content: [{ type: 'text' as const, text: 'closed' }],
      structuredContent: { ok: true },
    };
  },
);

server.registerTool(
  'reader_zotero_browse',
  {
    description: 'App-only: browse Zotero collections, tags, and items.',
    inputSchema: {
      query: z.string().optional(),
      collectionKey: z.string().optional(),
      tag: z.string().optional(),
      onlyWithPdf: z.boolean().optional(),
      limit: z.number().int().min(1).max(200).optional(),
      forceRefresh: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ query, collectionKey, tag, onlyWithPdf, limit, forceRefresh }) => {
    const settings = store.getSettings();
    if (forceRefresh) zotero.invalidateCache();
    const status = await zotero.getStatus(settings);
    if (!status.available) {
      return {
        content: [{ type: 'text' as const, text: status.error || 'Zotero unavailable' }],
        structuredContent: {
          status,
          collections: [],
          tags: [],
          items: [],
          totalMatched: 0,
        },
      };
    }
    const res = zotero.browseLibrary(settings, {
      query,
      collectionKey,
      tag,
      onlyWithPdf,
      limit: limit ?? 100,
    });
    return {
      content: [{ type: 'text' as const, text: `Found ${res.totalMatched} items` }],
      structuredContent: {
        status,
        ...res,
      },
    };
  },
);

server.registerTool(
  'reader_zotero_item_detail',
  {
    description: 'App-only: fetch detailed Zotero metadata, notes, annotations and citations.',
    inputSchema: {
      itemKey: z.string().min(1),
      forceRefresh: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ itemKey, forceRefresh }) => {
    const settings = store.getSettings();
    if (forceRefresh) zotero.invalidateCache();
    const item = zotero.getItemDetail(settings, itemKey);
    const status = await zotero.getStatus(settings);
    return {
      content: [{ type: 'text' as const, text: item?.title || 'not found' }],
      structuredContent: { item, status },
    };
  },
);

server.registerTool(
  'reader_zotero_sync_note',
  {
    description: 'App-only: write one or more translation highlights back to Zotero as a child note (and optional PDF highlight annotations).',
    inputSchema: {
      docId: z.string().min(1),
      itemKey: z.string().min(1),
      attachmentKey: z.string().nullish(),
      highlightIds: z.array(z.string()).nullish(),
      mode: z.enum(['append', 'new']).nullish(),
      alsoCreateAnnotation: z.boolean().nullish(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ docId, itemKey, attachmentKey, highlightIds, mode, alsoCreateAnnotation }) => {
    const settings = store.getSettings();
    const hlFile = store.loadHighlights(docId);
    const allHighlights = hlFile?.highlights ?? [];
    const selected =
      highlightIds && highlightIds.length > 0
        ? allHighlights.filter((h) => highlightIds.includes(h.id))
        : allHighlights.filter((h) => !h.syncedToZotero);

    const targets = selected.length > 0 ? selected : allHighlights;
    const syncRes = await zotero.syncHighlightsToZotero({
      settings,
      pluginDataDir: store.dataDir,
      itemKey,
      attachmentKey: attachmentKey || undefined,
      highlights: targets,
      mode: mode ?? 'append',
      alsoCreateAnnotation: alsoCreateAnnotation ?? undefined,
    });

    let updatedHighlights = allHighlights;
    if (syncRes.ok) {
      const saved = store.markHighlightsSynced(
        docId,
        targets.map((h) => h.id),
        syncRes.noteKey,
        syncRes.annotationKeys,
      );
      if (saved) updatedHighlights = saved.highlights;
    }

    const refreshedItem = zotero.getItemDetail(settings, itemKey);
    const status = await zotero.getStatus(settings);
    return {
      content: [{ type: 'text' as const, text: syncRes.message }],
      structuredContent: {
        ...syncRes,
        highlights: updatedHighlights,
        zoteroItem: refreshedItem,
        zoteroStatus: status,
      },
    };
  },
);

server.registerTool(
  'reader_zotero_open_desktop',
  {
    description: 'App-only: launch zotero:// deep link to open paper or exact PDF page in Zotero Desktop.',
    inputSchema: {
      itemKey: z.string().optional(),
      attachmentKey: z.string().optional(),
      page: z.number().int().min(1).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ itemKey, attachmentKey, page }) => {
    const res = await zotero.openInZoteroDesktop({ itemKey, attachmentKey, page });
    return {
      content: [{ type: 'text' as const, text: res.uri }],
      structuredContent: res,
    };
  },
);

server.registerTool(
  'reader_get_settings',
  {
    description: 'App-only: get current public translator & Zotero settings.',
    inputSchema: {},
    _meta: APP_ONLY_META,
  },
  async () => {
    const settings = store.getSettings();
    const zoteroStatus = await zotero.getStatus(settings);
    return {
      content: [{ type: 'text' as const, text: 'ok' }],
      structuredContent: {
        settings: toPublicSettings(settings),
        zoteroStatus,
      },
    };
  },
);

server.registerTool(
  'reader_save_settings',
  {
    description: 'App-only: update translator & Zotero settings.',
    inputSchema: {
      engine: z.enum(['google', 'llm', 'deepl', 'mymemory']).optional(),
      targetLang: z.enum(['zh-CN', 'en', 'zh-TW', 'ja']).optional(),
      selectActionMode: z.enum(['menu', 'auto_translate']).optional(),
      autoTranslateOnSelect: z.boolean().optional(),
      cleanPdfLineBreaks: z.boolean().optional(),
      readingTheme: z.enum(['original', 'sepia', 'dark']).optional(),
      proxyMode: z.enum(['auto', 'direct', 'custom']).optional(),
      customProxyUrl: z.string().optional(),
      llmBaseUrl: z.string().optional(),
      llmApiKey: z.string().optional(),
      clearLlmApiKey: z.boolean().optional(),
      llmModel: z.string().optional(),
      llmSystemPrompt: z.string().optional(),
      deeplApiKey: z.string().optional(),
      clearDeeplApiKey: z.boolean().optional(),
      zoteroDataDir: z.string().optional(),
      zoteroUserId: z.string().optional(),
      zoteroApiKey: z.string().optional(),
      clearZoteroApiKey: z.boolean().optional(),
      zoteroWriteMode: z.enum(['auto', 'web_api', 'local_sqlite']).optional(),
      zoteroAlsoCreatePdfAnnotation: z.boolean().optional(),
      onboardingCompleted: z.boolean().optional(),
      zoteroConnected: z.boolean().optional(),
      desktopScanEnabled: z.boolean().optional(),
      customLocalDir: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (input) => {
    const patch: Partial<TranslatorSettings> = {};
    if (input.engine !== undefined) patch.engine = input.engine;
    if (input.targetLang !== undefined) patch.targetLang = input.targetLang;
    if (input.selectActionMode !== undefined) {
      patch.selectActionMode = input.selectActionMode;
      patch.autoTranslateOnSelect = input.selectActionMode === 'auto_translate';
    } else if (input.autoTranslateOnSelect !== undefined) {
      patch.autoTranslateOnSelect = input.autoTranslateOnSelect;
      patch.selectActionMode = input.autoTranslateOnSelect ? 'auto_translate' : 'menu';
    }
    if (input.cleanPdfLineBreaks !== undefined) patch.cleanPdfLineBreaks = input.cleanPdfLineBreaks;
    if (input.readingTheme !== undefined) patch.readingTheme = input.readingTheme;
    if (input.proxyMode !== undefined) patch.proxyMode = input.proxyMode;
    if (input.customProxyUrl !== undefined) patch.customProxyUrl = input.customProxyUrl;
    if (input.llmBaseUrl !== undefined) patch.llmBaseUrl = input.llmBaseUrl;
    if (input.llmModel !== undefined) patch.llmModel = input.llmModel;
    if (input.llmSystemPrompt !== undefined) patch.llmSystemPrompt = input.llmSystemPrompt;
    if (input.clearLlmApiKey) patch.llmApiKey = '';
    else if (input.llmApiKey && input.llmApiKey.trim()) patch.llmApiKey = input.llmApiKey.trim();

    if (input.clearDeeplApiKey) patch.deeplApiKey = '';
    else if (input.deeplApiKey && input.deeplApiKey.trim()) patch.deeplApiKey = input.deeplApiKey.trim();

    if (input.zoteroDataDir !== undefined) patch.zoteroDataDir = input.zoteroDataDir;
    if (input.zoteroUserId !== undefined) patch.zoteroUserId = input.zoteroUserId;
    if (input.clearZoteroApiKey) patch.zoteroApiKey = '';
    else if (input.zoteroApiKey && input.zoteroApiKey.trim()) patch.zoteroApiKey = input.zoteroApiKey.trim();

    if (input.zoteroWriteMode !== undefined) patch.zoteroWriteMode = input.zoteroWriteMode;
    if (input.zoteroAlsoCreatePdfAnnotation !== undefined) {
      patch.zoteroAlsoCreatePdfAnnotation = input.zoteroAlsoCreatePdfAnnotation;
    }
    if (input.onboardingCompleted !== undefined) {
      patch.onboardingCompleted = input.onboardingCompleted;
    }
    if (input.zoteroConnected !== undefined) {
      patch.zoteroConnected = input.zoteroConnected;
    }
    if (input.desktopScanEnabled !== undefined) {
      patch.desktopScanEnabled = input.desktopScanEnabled;
    }
    if (input.customLocalDir !== undefined) {
      patch.customLocalDir = input.customLocalDir.trim();
    }

    const updated = store.updateSettings(patch);
    zotero.invalidateCache();
    const zoteroStatus = await zotero.getStatus(updated);
    return {
      content: [{ type: 'text' as const, text: 'saved' }],
      structuredContent: {
        settings: toPublicSettings(updated),
        zoteroStatus,
        localPdfs: store.discoverQuickLocalPdfs({ forceRefreshDirs: true }),
      },
    };
  },
);

server.registerTool(
  'reader_test_engine',
  {
    description: 'App-only: run a live sample translation test against the chosen engine.',
    inputSchema: {
      engine: z.enum(['google', 'llm', 'deepl', 'mymemory']).optional(),
      targetLang: z.enum(['zh-CN', 'en', 'zh-TW', 'ja']).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ engine, targetLang }) => {
    const settings = store.getSettings();
    const sample =
      'Organic solar cells achieve high power conversion efficiency through precise nanoscale morphology control.';
    const res = await translator.translate({
      text: sample,
      settings,
      engineOverride: engine,
      targetLangOverride: targetLang,
      bypassCache: true,
    });
    return {
      content: [{ type: 'text' as const, text: res.translatedText }],
      structuredContent: res as unknown as Record<string, unknown>,
    };
  },
);

server.registerTool(
  'reader_pick_folder',
  {
    description: 'App-only: open native OS folder picker for linking user Zotero data directory or custom local PDF folder.',
    inputSchema: {
      kind: z.enum(['zotero', 'local']).optional(),
      initialDir: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ kind, initialDir }) => {
    const title =
      kind === 'zotero'
        ? '选择你的 Zotero 数据目录（包含 zotero.sqlite 的文件夹）'
        : '选择你的本地 PDF 文献文件夹';
    const picked = await openNativeFolderPicker(title, initialDir);
    const hasZoteroSqlite =
      Boolean(picked.path) && fs.existsSync(path.join(picked.path!, 'zotero.sqlite'));
    return {
      content: [{ type: 'text' as const, text: picked.path || picked.error || 'cancelled' }],
      structuredContent: {
        path: picked.path,
        cancelled: picked.cancelled,
        error: picked.error ?? null,
        hasZoteroSqlite,
      },
    };
  },
);

server.registerTool(
  'reader_validate_zotero_dir',
  {
    description: 'App-only: check whether a local folder contains a valid zotero.sqlite database.',
    inputSchema: {
      dir: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ dir }) => {
    const cleaned = dir.trim();
    const resolved = cleaned ? path.resolve(cleaned) : '';
    const sqlitePath = resolved ? path.join(resolved, 'zotero.sqlite') : '';
    const valid = Boolean(sqlitePath && fs.existsSync(sqlitePath));
    return {
      content: [{ type: 'text' as const, text: valid ? 'valid' : 'missing' }],
      structuredContent: {
        valid,
        dir: resolved,
        sqlitePath,
      },
    };
  },
);

server.registerTool(
  'reader_pick_pdf',
  {
    description: 'App-only: open native OS multi-PDF file picker dialog (UTF-8 safe, front-most, defaults to Desktop).',
    inputSchema: {},
    _meta: APP_ONLY_META,
  },
  async () => {
    const picked = await openNativePdfPicker(store.getLastPickerDir());
    const validPaths: string[] = [];
    const skipped: string[] = [];
    for (const p of picked.paths) {
      try {
        const info = validateLocalPdf(p);
        validPaths.push(info.absPath);
      } catch (err) {
        skipped.push(`${path.basename(p)}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (validPaths.length > 0) {
      store.setLastPickerDir(path.dirname(validPaths[0]));
    }
    return {
      content: [{ type: 'text' as const, text: validPaths.join('\n') || picked.error || 'cancelled' }],
      structuredContent: {
        path: validPaths[0] ?? null,
        paths: validPaths,
        skipped,
        cancelled: picked.cancelled,
        error: picked.error ?? null,
      },
    };
  },
);

server.registerTool(
  'reader_upload_pdf',
  {
    description: 'App-only: receive drag-and-drop or browser file-input uploaded PDF chunks.',
    inputSchema: {
      uploadId: z.string().optional(),
      fileName: z.string().min(1).max(240),
      chunkBase64: z.string(),
      chunkIndex: z.number().int().min(0),
      totalChunks: z.number().int().min(1).max(600),
    },
    _meta: APP_ONLY_META,
  },
  async ({ uploadId, fileName, chunkBase64, chunkIndex, totalChunks }) => {
    const id = uploadId || crypto.randomBytes(8).toString('hex');
    let session = activeUploads.get(id);
    if (!session) {
      if (chunkIndex !== 0) {
        throw new Error('上传会话已过期，请重试。');
      }
      if (path.extname(fileName).toLowerCase() !== '.pdf') {
        throw new Error(`仅支持导入 PDF 文件（当前：${fileName}）`);
      }
      const cleanName = sanitizeReadableFileName(fileName);
      const stagingDir = path.join(store.uploadsDir, '.staging');
      fs.mkdirSync(stagingDir, { recursive: true });
      const tmpPath = path.join(stagingDir, `${Date.now()}-${id}.part`);
      fs.writeFileSync(tmpPath, Buffer.alloc(0));
      session = {
        tmpPath,
        cleanName,
        totalChunks,
        received: 0,
        hash: crypto.createHash('sha256'),
      };
      activeUploads.set(id, session);
    }

    try {
      const chunkBuf = Buffer.from(chunkBase64, 'base64');
      if (chunkIndex === 0 && chunkBuf.length >= 5) {
        const head = chunkBuf.subarray(0, 1024).toString('latin1');
        if (!head.includes('%PDF-')) {
          throw new Error(`文件内容不是有效的 PDF 格式：${fileName}`);
        }
      }
      fs.appendFileSync(session.tmpPath, chunkBuf);
      session.hash.update(chunkBuf);
      session.received += 1;

      if (chunkIndex + 1 >= session.totalChunks) {
        const contentHash = session.hash.digest('hex').slice(0, 14);
        const destDir = path.join(store.uploadsDir, contentHash);
        fs.mkdirSync(destDir, { recursive: true });
        const finalPath = path.join(destDir, session.cleanName);
        if (fs.existsSync(finalPath)) {
          // Identical PDF already imported previously — reuse path so highlights & reading progress persist!
          fs.unlinkSync(session.tmpPath);
        } else {
          fs.renameSync(session.tmpPath, finalPath);
        }
        activeUploads.delete(id);
        return {
          content: [{ type: 'text' as const, text: finalPath }],
          structuredContent: {
            done: true,
            uploadId: id,
            path: finalPath,
            fileName: path.basename(finalPath),
          },
        };
      }

      return {
        content: [{ type: 'text' as const, text: `chunk ${chunkIndex + 1}/${totalChunks}` }],
        structuredContent: { done: false, uploadId: id },
      };
    } catch (err) {
      try {
        if (fs.existsSync(session.tmpPath)) fs.unlinkSync(session.tmpPath);
      } catch {
        // ignore
      }
      activeUploads.delete(id);
      throw err;
    }
  },
);

server.registerTool(
  'reader_remove_recent',
  {
    description: 'App-only: remove a PDF entry from the recent files list.',
    inputSchema: {
      path: z.string().min(1),
    },
    _meta: APP_ONLY_META,
  },
  async ({ path: targetPath }) => {
    const recentFiles = store.removeRecentPdf(targetPath);
    return {
      content: [{ type: 'text' as const, text: 'removed' }],
      structuredContent: { recentFiles },
    };
  },
);

server.registerTool(
  'reader_export_markdown',
  {
    description: 'App-only: export all saved translation highlights of the current PDF to a Markdown file.',
    inputSchema: {
      docId: z.string().min(1),
      sourcePath: z.string().min(1),
      zoteroItemKey: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ docId, sourcePath, zoteroItemKey }) => {
    const settings = store.getSettings();
    const hlFile = store.loadHighlights(docId);
    const highlights = [...(hlFile?.highlights ?? [])].sort(
      (a, b) => a.pageNum - b.pageNum || a.createdAt - b.createdAt,
    );
    const zItem = zoteroItemKey
      ? zotero.getItemDetail(settings, zoteroItemKey)
      : zotero.matchPdfToZotero(settings, sourcePath);

    const title = zItem?.title || path.basename(sourcePath, '.pdf');
    const lines: string[] = [`# ${title}`, ''];
    if (zItem) {
      lines.push(`- **作者**: ${zItem.authors.join(', ') || '—'}`);
      if (zItem.publication || zItem.year) {
        lines.push(`- **来源**: ${zItem.publication || '—'} (${zItem.year || 'n.d.'})`);
      }
      if (zItem.doi) lines.push(`- **DOI**: https://doi.org/${zItem.doi}`);
      lines.push(`- **Zotero Key**: \`${zItem.key}\``);
      if (zItem.tags.length > 0) lines.push(`- **标签**: ${zItem.tags.join(', ')}`);
      lines.push('');
    }
    lines.push(`## 划词翻译与精读高亮（共 ${highlights.length} 条）`, '');

    for (const [idx, h] of highlights.entries()) {
      lines.push(`### ${idx + 1}. P.${h.pageNum} (${h.engine})`);
      lines.push('');
      lines.push(`> ${(h.cleanedText || h.originalText).replace(/\n/g, '\n> ')}`);
      lines.push('');
      lines.push(`**译文：** ${h.translatedText}`);
      if (h.comment?.trim()) {
        lines.push('');
        lines.push(`**批注：** ${h.comment.trim()}`);
      }
      lines.push('');
    }

    const defaultDir = path.dirname(sourcePath);
    const defaultName = `${sanitizeSlug(title)}_bilingual_notes.md`;
    const targetPath = await saveNativeMarkdownDialog(defaultDir, defaultName);
    if (!targetPath) {
      return {
        content: [{ type: 'text' as const, text: 'cancelled' }],
        structuredContent: { cancelled: true },
      };
    }
    fs.writeFileSync(targetPath, lines.join('\n'), 'utf8');
    return {
      content: [{ type: 'text' as const, text: targetPath }],
      structuredContent: { cancelled: false, savedPath: targetPath },
    };
  },
);

server.registerTool(
  'reader_prepare_pdf_stream',
  {
    description: 'App-only: prepare a read-only binary stream token for a local PDF without changing active tab or recent files.',
    inputSchema: {
      path: z.string().min(1),
    },
    _meta: APP_ONLY_META,
  },
  async ({ path: rawPath }) => {
    const info = validateLocalPdf(rawPath);
    const binaryToken = registerBinaryToken(info.absPath);
    return {
      content: [{ type: 'text' as const, text: info.docId }],
      structuredContent: {
        docId: info.docId,
        sourcePath: info.absPath,
        binaryToken,
        totalBytes: info.size,
      },
    };
  },
);

server.registerTool(
  'reader_save_paper_visuals',
  {
    description: 'App-only: persist captured PDF Page 1 cover or cropped original paper figure images for PPT embedding.',
    inputSchema: {
      docId: z.string().min(4),
      sourcePath: z.string().min(1),
      kind: z.enum(['cover', 'figure', 'page']),
      pageNum: z.number().int().min(1).nullish(),
      width: z.number().min(1),
      height: z.number().min(1),
      base64: z.string().min(16),
      ext: z.enum(['jpg', 'png']).nullish(),
      caption: z.string().max(300).nullish(),
      label: z.string().max(80).nullish(),
      index: z.number().int().min(0).nullish(),
      replaceFigures: z.boolean().nullish(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const manifest = store.savePaperVisual({
      docId: args.docId,
      sourcePath: args.sourcePath,
      kind: args.kind,
      pageNum: args.pageNum ?? 1,
      width: args.width,
      height: args.height,
      base64: args.base64,
      ext: args.ext ?? 'jpg',
      caption: args.caption ?? undefined,
      label: args.label ?? undefined,
      index: args.index ?? 0,
      replaceFigures: Boolean(args.replaceFigures),
    });
    return {
      content: [{ type: 'text' as const, text: 'saved' }],
      structuredContent: {
        ok: true,
        hasCoverVisual: Boolean(manifest.cover),
        figureCount: manifest.figures.length,
        manifest,
      },
    };
  },
);

server.registerTool(
  'reader_studio_list_papers',
  {
    description: 'App-only: list all papers with saved highlights, Zotero annotations, or added Studio references for the Meeting PPT & Notes Studio.',
    inputSchema: {
      extraPaths: z.array(z.string()).optional(),
      includeZoteroAnnotatedPapers: z.boolean().optional(),
      forceRefresh: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ extraPaths, includeZoteroAnnotatedPapers, forceRefresh }) => {
    const settings = store.getSettings();
    if (forceRefresh) zotero.invalidateCache();
    const papers = collectStudioPapers(store, zotero, settings, {
      extraPaths,
      includeZoteroAnnotatedPapers: includeZoteroAnnotatedPapers !== false,
      includeStoredReferences: true,
    });
    const baseUrl = settings.llmBaseUrl.trim();
    const isLocalLlm = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?/i.test(baseUrl);
    const hasLlmConfigured = Boolean(baseUrl && settings.llmModel.trim() && (settings.llmApiKey.trim() || isLocalLlm));

    return {
      content: [{ type: 'text' as const, text: `Found ${papers.length} papers for Studio` }],
      structuredContent: {
        papers,
        localPdfs: store.discoverQuickLocalPdfs({ forceRefreshDirs: Boolean(forceRefresh) }),
        studioResetAt: store.getStudioResetAt(),
        highlightedPaperCount: store.countActiveStudioPapers(),
        defaultExportDir: store.getLastExportDir() || resolveDefaultExportDir(),
        lastPresenter: store.getLastPresenter(),
        hasLlmConfigured,
        llmModel: settings.llmModel,
      },
    };
  },
);

server.registerTool(
  'reader_studio_reset',
  {
    description: 'App-only: reset Meeting PPT Studio session (clear added references, demote older highlights to historical, reset active badge count).',
    inputSchema: {
      extraPaths: z.array(z.string()).optional(),
      includeZoteroAnnotatedPapers: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ extraPaths, includeZoteroAnnotatedPapers }) => {
    const { studioResetAt } = store.resetStudioSession();
    const settings = store.getSettings();
    const papers = collectStudioPapers(store, zotero, settings, {
      extraPaths,
      includeZoteroAnnotatedPapers: includeZoteroAnnotatedPapers !== false,
      includeStoredReferences: true,
      studioResetAt,
    });
    return {
      content: [{ type: 'text' as const, text: 'reset' }],
      structuredContent: {
        ok: true,
        studioResetAt,
        papers,
        highlightedPaperCount: store.countActiveStudioPapers(),
      },
    };
  },
);

server.registerTool(
  'reader_studio_add_references',
  {
    description: 'App-only: add one or more Zotero items or local/Desktop PDF files as reference papers inside the Meeting PPT Studio.',
    inputSchema: {
      zoteroKeys: z.array(z.string()).optional(),
      paths: z.array(z.string()).optional(),
      addedFrom: z.enum(['zotero', 'local', 'desktop']).optional(),
      roleNote: z.string().max(240).optional(),
      extraPaths: z.array(z.string()).optional(),
      includeZoteroAnnotatedPapers: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ zoteroKeys, paths: rawPaths, addedFrom, roleNote, extraPaths, includeZoteroAnnotatedPapers }) => {
    const settings = store.getSettings();
    const addedIdentities: Array<{ docId: string; zoteroItemKey?: string }> = [];
    const skipped: string[] = [];
    let newlyAddedCount = 0;
    let alreadyExistedCount = 0;

    for (const rawKey of zoteroKeys ?? []) {
      const key = rawKey?.trim().toUpperCase();
      if (!key) continue;
      try {
        const detail = zotero.getItemDetail(settings, key);
        if (!detail) {
          skipped.push(`Zotero 条目 ${key} 未找到`);
          continue;
        }
        const pdfPath =
          detail.pdfAttachment?.resolvedPath && fs.existsSync(detail.pdfAttachment.resolvedPath)
            ? path.resolve(detail.pdfAttachment.resolvedPath)
            : '';
        const docId = pdfPath ? computeDocId(pdfPath) : `zref_${detail.key.toUpperCase()}`;
        const fileName = detail.pdfAttachment?.fileName || (pdfPath ? path.basename(pdfPath) : `${detail.title}.pdf`);
        const res = store.upsertStudioReference({
          docId,
          sourcePath: pdfPath,
          fileName,
          zoteroItemKey: detail.key,
          addedFrom: 'zotero',
          roleNote,
        });
        if (res.existed) alreadyExistedCount += 1;
        else newlyAddedCount += 1;
        addedIdentities.push({ docId: res.entry.docId, zoteroItemKey: detail.key });
      } catch (err) {
        skipped.push(`${key}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    for (const rawPath of rawPaths ?? []) {
      if (!rawPath?.trim()) continue;
      try {
        const info = validateLocalPdf(rawPath);
        let matched = null;
        try {
          matched = zotero.matchPdfToZotero(settings, info.absPath);
        } catch {
          matched = null;
        }
        const res = store.upsertStudioReference({
          docId: info.docId,
          sourcePath: info.absPath,
          fileName: info.fileName,
          zoteroItemKey: matched?.key,
          addedFrom: addedFrom || 'local',
          roleNote,
        });
        if (res.existed) alreadyExistedCount += 1;
        else newlyAddedCount += 1;
        addedIdentities.push({ docId: res.entry.docId, zoteroItemKey: matched?.key });
      } catch (err) {
        skipped.push(`${path.basename(rawPath)}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const papers = collectStudioPapers(store, zotero, settings, {
      extraPaths,
      includeZoteroAnnotatedPapers: includeZoteroAnnotatedPapers !== false,
      includeStoredReferences: true,
    });

    // Resolve canonical docIds after Zotero identity merging so UI selects the exact cards
    const addedDocIds: string[] = [];
    for (const idObj of addedIdentities) {
      const hit = papers.find(
        (p) =>
          p.docId === idObj.docId ||
          (idObj.zoteroItemKey && p.zoteroItemKey?.toUpperCase() === idObj.zoteroItemKey.toUpperCase()),
      );
      if (hit && !addedDocIds.includes(hit.docId)) {
        addedDocIds.push(hit.docId);
      }
    }

    return {
      content: [{ type: 'text' as const, text: `Added ${newlyAddedCount} reference(s)` }],
      structuredContent: {
        addedDocIds,
        newlyAddedCount,
        alreadyExistedCount,
        skipped,
        papers,
        highlightedPaperCount: store.countActiveStudioPapers(),
        localPdfs: store.discoverQuickLocalPdfs(),
      },
    };
  },
);

server.registerTool(
  'reader_studio_remove_reference',
  {
    description: 'App-only: remove a manually added reference paper from the Meeting PPT Studio.',
    inputSchema: {
      docId: z.string().min(1),
      zoteroItemKey: z.string().nullish(),
      extraPaths: z.array(z.string()).optional(),
      includeZoteroAnnotatedPapers: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ docId, zoteroItemKey, extraPaths, includeZoteroAnnotatedPapers }) => {
    store.removeStudioReference(docId, zoteroItemKey || undefined);
    const settings = store.getSettings();
    const papers = collectStudioPapers(store, zotero, settings, {
      extraPaths,
      includeZoteroAnnotatedPapers: includeZoteroAnnotatedPapers !== false,
      includeStoredReferences: true,
    });
    return {
      content: [{ type: 'text' as const, text: 'removed' }],
      structuredContent: {
        ok: true,
        papers,
        highlightedPaperCount: store.countActiveStudioPapers(),
      },
    };
  },
);

server.registerTool(
  'reader_studio_update_reference',
  {
    description: 'App-only: update optional role note or auto-extracted PDF abstract/excerpt metadata for a Studio reference paper.',
    inputSchema: {
      docId: z.string().min(1),
      sourcePath: z.string().nullish(),
      fileName: z.string().nullish(),
      zoteroItemKey: z.string().nullish(),
      roleNote: z.string().max(240).nullish(),
      extractedTitle: z.string().max(280).nullish(),
      extractedAbstract: z.string().max(1800).nullish(),
      extractedSnippet: z.string().max(2200).nullish(),
      extractedDoi: z.string().max(120).nullish(),
      extractedYear: z.string().max(16).nullish(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const patch = {
      roleNote: args.roleNote !== undefined ? args.roleNote ?? '' : undefined,
      extractedTitle: args.extractedTitle !== undefined ? args.extractedTitle ?? '' : undefined,
      extractedAbstract: args.extractedAbstract !== undefined ? args.extractedAbstract ?? '' : undefined,
      extractedSnippet: args.extractedSnippet !== undefined ? args.extractedSnippet ?? '' : undefined,
      extractedDoi: args.extractedDoi !== undefined ? args.extractedDoi ?? '' : undefined,
      extractedYear: args.extractedYear !== undefined ? args.extractedYear ?? '' : undefined,
    };
    let entry = store.updateStudioReference(args.docId, patch);
    if (!entry && (args.sourcePath || args.zoteroItemKey)) {
      const up = store.upsertStudioReference({
        docId: args.docId,
        sourcePath: args.sourcePath || '',
        fileName: args.fileName || (args.sourcePath ? path.basename(args.sourcePath) : `${args.docId}.pdf`),
        zoteroItemKey: args.zoteroItemKey || undefined,
        addedFrom: args.zoteroItemKey ? 'zotero' : 'local',
        roleNote: patch.roleNote,
        extractedTitle: patch.extractedTitle,
        extractedAbstract: patch.extractedAbstract,
        extractedSnippet: patch.extractedSnippet,
        extractedDoi: patch.extractedDoi,
        extractedYear: patch.extractedYear,
      });
      entry = up.entry;
    }
    return {
      content: [{ type: 'text' as const, text: entry ? 'updated' : 'noop' }],
      structuredContent: { ok: Boolean(entry), entry },
    };
  },
);

server.registerTool(
  'reader_studio_generate',
  {
    description: 'App-only: generate a multi-paper group meeting PPTX and/or structured Markdown notes.',
    inputSchema: {
      papers: z.array(
        z.object({
          docId: z.string().optional(),
          sourcePath: z.string().optional(),
          zoteroItemKey: z.string().optional(),
          highlightIds: z.array(z.string()).optional(),
          includeZoteroAnnotations: z.boolean().optional(),
          allowNoHighlights: z.boolean().optional(),
        }),
      ),
      extraPaths: z.array(z.string()).optional(),
      reportTitle: z.string().optional(),
      subtitle: z.string().optional(),
      presenter: z.string().optional(),
      dateStr: z.string().optional(),
      theme: z.enum(['norman_editorial', 'academic_navy', 'nature_teal', 'minimal_slate', 'dark_tech']).optional(),
      language: z.enum(['zh', 'bilingual', 'en']).optional(),
      outputMode: z.enum(['both', 'ppt', 'notes']).optional(),
      includeZoteroAnnotations: z.boolean().optional(),
      includeOriginalVisuals: z.boolean().optional(),
      colors: z.array(z.enum(['yellow', 'blue', 'green', 'pink', 'purple'])).optional(),
      useLlmSynthesis: z.boolean().optional(),
      saveStrategy: z.enum(['quick', 'dialog']).optional(),
      outputDir: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (input) => {
    const settings = store.getSettings();
    const includeZotero = input.includeZoteroAnnotations !== false;
    const explicitPaths = input.papers.map((p) => p.sourcePath).filter((x): x is string => Boolean(x));
    const explicitZKeys = input.papers.map((p) => p.zoteroItemKey).filter((x): x is string => Boolean(x));
    const allPapers = collectStudioPapers(store, zotero, settings, {
      extraPaths: input.extraPaths,
      extraReferencePaths: explicitPaths,
      extraZoteroKeys: explicitZKeys,
      includeZoteroAnnotatedPapers: includeZotero,
      includeStoredReferences: true,
    });

    const selected = filterSelectedPapers(allPapers, input.papers, {
      includeZoteroAnnotations: includeZotero,
      colors: input.colors as HighlightColor[] | undefined,
    });

    if (selected.length === 0) {
      throw new Error('请至少勾选 1 篇文献（含划重点文献或参考补充文献）。');
    }

    const theme: PptThemeId = input.theme || 'norman_editorial';
    const language: ReportLanguage = input.language || 'zh';
    const outputMode: ReportOutputMode = input.outputMode || 'both';
    const dateStr = input.dateStr?.trim() || formatTodayDate();
    const presenter = input.presenter?.trim() || (language === 'en' ? 'Research Group' : '组会汇报人');

    let plan = buildLocalDeckPlan(selected, {
      reportTitle: input.reportTitle,
      subtitle: input.subtitle,
      presenter,
      dateStr,
      theme,
      language,
    });

    let usedLlm = false;
    let llmWarning: string | undefined;
    if (input.useLlmSynthesis) {
      const enhanced = await enhanceDeckPlanWithLlm(plan, selected, settings);
      plan = enhanced.plan;
      usedLlm = enhanced.usedLlm;
      llmWarning = enhanced.warning;
    }

    if (input.includeOriginalVisuals === false) {
      plan.papers = plan.papers.map((p) => ({ ...p, coverImage: undefined, figures: [] }));
    }

    const notesMarkdown = renderStructuredNotesMarkdown(plan, selected);
    const defaultDir = input.outputDir?.trim() || store.getLastExportDir() || resolveDefaultExportDir();
    const baseName = sanitizeOutputBaseName(`${plan.reportTitle}_${dateStr}`);

    let pptPath: string | undefined;
    let notesPath: string | undefined;

    if (input.saveStrategy === 'dialog') {
      if (outputMode === 'both' || outputMode === 'ppt') {
        const chosen = await saveNativeFileDialog({
          defaultDir,
          defaultName: `${baseName}.pptx`,
          title: '保存组会汇报 PPT (PowerPoint)',
          filterLabel: 'PowerPoint 演示文稿',
          ext: 'pptx',
        });
        if (!chosen) {
          const cancelledRes: StudioGenerateResult = {
            cancelled: true,
            paperCount: selected.length,
            highlightCount: selected.reduce((s, p) => s + p.highlights.length, 0),
            notesMarkdown,
            usedLlm,
            llmWarning,
          };
          return {
            content: [{ type: 'text' as const, text: 'cancelled' }],
            structuredContent: cancelledRes as unknown as Record<string, unknown>,
          };
        }
        pptPath = chosen.toLowerCase().endsWith('.pptx') ? chosen : `${chosen}.pptx`;
        if (outputMode === 'both') {
          const parsed = path.parse(pptPath);
          notesPath = path.join(parsed.dir, `${parsed.name}_结构化笔记.md`);
        }
      } else {
        const chosen = await saveNativeFileDialog({
          defaultDir,
          defaultName: `${baseName}_结构化笔记.md`,
          title: '保存多文献结构化笔记 (Markdown)',
          filterLabel: 'Markdown 文件',
          ext: 'md',
        });
        if (!chosen) {
          const cancelledRes: StudioGenerateResult = {
            cancelled: true,
            paperCount: selected.length,
            highlightCount: selected.reduce((s, p) => s + p.highlights.length, 0),
            notesMarkdown,
            usedLlm,
            llmWarning,
          };
          return {
            content: [{ type: 'text' as const, text: 'cancelled' }],
            structuredContent: cancelledRes as unknown as Record<string, unknown>,
          };
        }
        notesPath = chosen.toLowerCase().endsWith('.md') ? chosen : `${chosen}.md`;
      }
    } else {
      fs.mkdirSync(defaultDir, { recursive: true });
      if (outputMode === 'both' || outputMode === 'ppt') {
        pptPath = path.join(defaultDir, `${baseName}.pptx`);
      }
      if (outputMode === 'both' || outputMode === 'notes') {
        notesPath = path.join(defaultDir, `${baseName}_结构化笔记.md`);
      }
    }

    let slideCount: number | undefined;
    let slides: StudioGenerateResult['slides'];
    if (pptPath) {
      const rendered = await renderDeckPlanToPptx(plan, pptPath);
      pptPath = rendered.savedPath;
      slideCount = rendered.slideCount;
      slides = rendered.slides;
    }
    if (notesPath) {
      fs.mkdirSync(path.dirname(notesPath), { recursive: true });
      fs.writeFileSync(notesPath, notesMarkdown, 'utf8');
    }

    if (input.presenter?.trim()) store.setLastPresenter(input.presenter.trim());
    const savedDir = pptPath ? path.dirname(pptPath) : notesPath ? path.dirname(notesPath) : defaultDir;
    store.setLastExportDir(savedDir);

    const resPayload: StudioGenerateResult = {
      cancelled: false,
      pptPath,
      notesPath,
      slideCount,
      paperCount: selected.length,
      highlightCount: selected.reduce((s, p) => s + p.highlights.length, 0),
      notesMarkdown,
      usedLlm,
      llmWarning,
      slides,
    };

    return {
      content: [{ type: 'text' as const, text: pptPath || notesPath || 'ok' }],
      structuredContent: resPayload as unknown as Record<string, unknown>,
    };
  },
);

server.registerTool(
  'reader_open_local_path',
  {
    description: 'App-only: open a generated PPTX/Markdown file or reveal it in OS file explorer.',
    inputSchema: {
      path: z.string().min(1),
      revealInFolder: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ path: targetPath, revealInFolder }) => {
    await openLocalPathInOs(targetPath, Boolean(revealInFolder));
    return {
      content: [{ type: 'text' as const, text: 'opened' }],
      structuredContent: { ok: true },
    };
  },
);

server.registerTool(
  'reader_get_context_docs',
  {
    description: 'App-only: refresh recent PDFs, conversation PDFs, and Zotero status.',
    inputSchema: {
      forceRefresh: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ forceRefresh }) => {
    const settings = store.getSettings();
    const zoteroStatus = await zotero.getStatus(settings);
    return {
      content: [{ type: 'text' as const, text: 'ok' }],
      structuredContent: {
        activePath: store.getActivePath() ?? null,
        recentFiles: store.listRecentPdfs(),
        contextPdfs: store.discoverContextPdfs(),
        localPdfs: store.discoverQuickLocalPdfs({ forceRefreshDirs: Boolean(forceRefresh) }),
        highlightedPaperCount: store.countActiveStudioPapers(),
        history: store.listHistory(),
        zoteroStatus,
      },
    };
  },
);

server.registerTool(
  'reader_open_web_companion',
  {
    description: 'App-only: launch localhost browser companion window with current PDF state.',
    inputSchema: {
      path: z.string().nullish(),
      page: z.number().int().min(1).nullish(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ path: targetPath, page }) => {
    const settings = store.getSettings();
    const zoteroStatus = await zotero.getStatus(settings);
    const initialPath = targetPath?.trim() || null;
    const bridge = await ensureWebBridge();
    const url = bridge.createLaunchUrl({
      initialPath,
      initialPaths: initialPath ? [initialPath] : [],
      initialPage: page ?? (initialPath ? store.getLastPage(initialPath) : 1),
      resetToWelcome: !initialPath,
      zoteroStatus,
      recentFiles: store.listRecentPdfs(),
      contextPdfs: store.discoverContextPdfs(),
      localPdfs: store.discoverQuickLocalPdfs(),
      highlightedPaperCount: store.countActiveStudioPapers(),
      settings: toPublicSettings(settings),
    });
    if (process.env.ZPT_NO_AUTO_BROWSER !== '1') {
      await openUrlInOsBrowser(url);
    }
    return {
      content: [{ type: 'text', text: url }],
      structuredContent: { ok: true, url },
    };
  },
);

async function main(): Promise<void> {
  if (process.argv.includes('--web')) {
    const portArg = getCliArg('--port=');
    const port = portArg ? Number.parseInt(portArg, 10) : 0;
    const initialPathArg = getCliArg('--path=');
    const zoteroKeyArg = getCliArg('--zotero-key=');
    const noOpen = process.argv.includes('--no-open') || process.env.ZPT_NO_AUTO_BROWSER === '1';

    let initialPayload: Record<string, unknown> | undefined;
    if (initialPathArg || zoteroKeyArg) {
      const openEntry = bridgeTools.get('open_pdf_translator');
      if (openEntry) {
        const res = await openEntry.handler({
          path: initialPathArg || undefined,
          zoteroKey: zoteroKeyArg || undefined,
        });
        initialPayload = res.structuredContent;
      }
    }

    const bridge = await ensureWebBridge(Number.isFinite(port) && port >= 0 ? port : 0);
    const launchUrl = bridge.createLaunchUrl(initialPayload);
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify({ ok: true, url: launchUrl, port: bridge.port, dataDir }));
    } else {
      console.log(`\n文献划词翻译阅读器 (Web Companion v${APP_VERSION}) 已启动：`);
      console.log(`  URL: ${launchUrl}`);
      console.log(`  数据目录: ${dataDir}`);
      console.log('  按 Ctrl+C 退出服务。\n');
    }
    if (!noOpen) {
      await openUrlInOsBrowser(launchUrl).catch(() => {});
    }
    const shutdown = () => {
      void bridge.close().finally(() => process.exit(0));
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return;
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('[zotero-pdf-translator] Fatal error:', err);
  process.exit(1);
});
