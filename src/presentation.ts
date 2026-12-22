import fs from 'node:fs';
import path from 'node:path';
import PptxGenJS from 'pptxgenjs';
import { computeDocId, type ReaderStore } from './store.js';
import { proxyAwareRequest } from './translator.js';
import type { ZoteroService } from './zotero.js';
import type {
  ComparisonRow,
  HighlightColor,
  HighlightSemanticCategory,
  MeetingDeckPlan,
  MeetingSlideBullet,
  MeetingSlidePaperSection,
  PptThemeId,
  ReportLanguage,
  StudioHighlightItem,
  StudioPaperSummary,
  StudioSlidePreview,
  TranslatorSettings,
  ZoteroItemDetail,
} from './types.js';

export interface ColorSemantics {
  category: HighlightSemanticCategory;
  zhLabel: string;
  enLabel: string;
  hex: string;
  softHex: string;
}

export const COLOR_SEMANTICS: Record<HighlightColor, ColorSemantics> = {
  yellow: {
    category: 'finding',
    zhLabel: '核心结论',
    enLabel: 'Key Finding',
    hex: 'D97706',
    softHex: 'FEF3C7',
  },
  blue: {
    category: 'method',
    zhLabel: '方法机制',
    enLabel: 'Method / Mechanism',
    hex: '2563EB',
    softHex: 'DBEAFE',
  },
  green: {
    category: 'data',
    zhLabel: '关键数据',
    enLabel: 'Key Data',
    hex: '16A34A',
    softHex: 'DCFCE7',
  },
  pink: {
    category: 'question',
    zhLabel: '局限思考',
    enLabel: 'Limitation / Q&A',
    hex: 'E11D48',
    softHex: 'FFE4E6',
  },
  purple: {
    category: 'background',
    zhLabel: '背景启发',
    enLabel: 'Context / Insight',
    hex: '7C3AED',
    softHex: 'EDE9FE',
  },
};

export interface ThemePalette {
  id: PptThemeId;
  name: string;
  isDark: boolean;
  bg: string;
  coverBg: string;
  coverText: string;
  coverMuted: string;
  primary: string;
  accent: string;
  highlight: string;
  surface: string;
  cardBg: string;
  border: string;
  text: string;
  muted: string;
  badgeBg: string;
  badgeText: string;
  tableAltBg: string;
}

export const PPT_THEMES: Record<PptThemeId, ThemePalette> = {
  academic_navy: {
    id: 'academic_navy',
    name: '学术深蓝',
    isDark: false,
    bg: 'F8FAFC',
    coverBg: '1B365D',
    coverText: 'FFFFFF',
    coverMuted: 'CBD5E1',
    primary: '1B365D',
    accent: '2563EB',
    highlight: 'D97706',
    surface: 'EFF6FF',
    cardBg: 'FFFFFF',
    border: 'DCE4F0',
    text: '0F172A',
    muted: '475569',
    badgeBg: 'E0ECFF',
    badgeText: '1E40AF',
    tableAltBg: 'F1F5F9',
  },
  nature_teal: {
    id: 'nature_teal',
    name: 'Nature 青绿',
    isDark: false,
    bg: 'F6FAFA',
    coverBg: '0F4C5C',
    coverText: 'FFFFFF',
    coverMuted: 'CCFBF1',
    primary: '0F4C5C',
    accent: '0D9488',
    highlight: 'E07A5F',
    surface: 'ECFEFF',
    cardBg: 'FFFFFF',
    border: 'D5E8E8',
    text: '0F2930',
    muted: '47656E',
    badgeBg: 'CCFBF1',
    badgeText: '115E59',
    tableAltBg: 'EEF7F7',
  },
  minimal_slate: {
    id: 'minimal_slate',
    name: '极简灰白',
    isDark: false,
    bg: 'F9FAFB',
    coverBg: '18181B',
    coverText: 'FAFAFA',
    coverMuted: 'A1A1AA',
    primary: '1E293B',
    accent: '4F46E5',
    highlight: '0EA5E9',
    surface: 'F1F5F9',
    cardBg: 'FFFFFF',
    border: 'E2E8F0',
    text: '111827',
    muted: '64748B',
    badgeBg: 'EEF2FF',
    badgeText: '3730A3',
    tableAltBg: 'F3F4F6',
  },
  dark_tech: {
    id: 'dark_tech',
    name: '深邃暗黑',
    isDark: true,
    bg: '0F172A',
    coverBg: '090E1A',
    coverText: 'F8FAFC',
    coverMuted: '94A3B8',
    primary: '1E293B',
    accent: '38BDF8',
    highlight: 'A78BFA',
    surface: '162033',
    cardBg: '1E293B',
    border: '334155',
    text: 'F1F5F9',
    muted: '94A3B8',
    badgeBg: '172554',
    badgeText: '7DD3FC',
    tableAltBg: '172033',
  },
};

function createPptxInstance(): PptxGenJS {
  const Mod = PptxGenJS as unknown as (new () => PptxGenJS) | { default?: new () => PptxGenJS };
  const Ctor = typeof Mod === 'function' ? Mod : Mod.default;
  if (!Ctor) {
    throw new Error('PptxGenJS 初始化失败，请重新运行 npm install');
  }
  return new Ctor();
}

export function mapHexToHighlightColor(hex?: string): HighlightColor {
  const raw = (hex || '').toLowerCase();
  if (raw.includes('2ea8') || raw.includes('38bd') || raw.includes('3b82') || raw.includes('2563')) {
    return 'blue';
  }
  if (raw.includes('5fb2') || raw.includes('4ade') || raw.includes('16a3') || raw.includes('22c5')) {
    return 'green';
  }
  if (raw.includes('ff66') || raw.includes('fb71') || raw.includes('e11d') || raw.includes('f43f') || raw.includes('ef44')) {
    return 'pink';
  }
  if (raw.includes('a28a') || raw.includes('a78b') || raw.includes('8b5c') || raw.includes('7c3a')) {
    return 'purple';
  }
  return 'yellow';
}

export function formatTodayDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function sanitizeOutputBaseName(title: string): string {
  const cleaned = title
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/^[._]+|[._]+$/g, '');
  return (cleaned || '组会文献汇报').slice(0, 64);
}

/**
 * Truncate text cleanly along natural Chinese/English punctuation or word boundaries.
 */
export function condenseText(raw: string, maxChars: number): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (!normalized || normalized.length <= maxChars) return normalized;

  // Prefer cutting at a natural sentence boundary inside [maxChars * 0.55, maxChars]
  const slice = normalized.slice(0, maxChars);
  const minPos = Math.floor(maxChars * 0.52);
  const sentenceBreak = Math.max(
    slice.lastIndexOf('。'),
    slice.lastIndexOf('；'),
    slice.lastIndexOf('！'),
    slice.lastIndexOf('？'),
    slice.lastIndexOf('. '),
    slice.lastIndexOf('; '),
  );
  if (sentenceBreak >= minPos) {
    return slice.slice(0, sentenceBreak + 1).trim();
  }

  const clauseBreak = Math.max(
    slice.lastIndexOf('，'),
    slice.lastIndexOf(', '),
    slice.lastIndexOf(' '),
  );
  if (clauseBreak >= minPos) {
    return `${slice.slice(0, clauseBreak).trim().replace(/[,，;；:：]+$/, '')}…`;
  }
  return `${slice.slice(0, Math.max(1, maxChars - 1)).trim()}…`;
}

/**
 * Extract salient quantitative performance/statistical metrics from highlighted passages.
 */
export function extractKeyMetrics(texts: string[], limit = 4): string[] {
  const combined = texts.join(' ; ');
  const patterns: RegExp[] = [
    /\b(?:PCE|EQE|IQE|FF|Voc|Jsc|IC50|EC50|AUC|F1|RMSE|MAE|R2|R²|T80|T90)\s*(?:of|=|:|≈|~|up to|reached|reaches)?\s*\d+(?:\.\d+)?\s*(?:%|eV|meV|V|mV|mA\s*cm[-−]?2|mA\/cm2|nM|µM|μM|mM|h|hrs|hours|K|°C)?/gi,
    /\b\d+(?:\.\d+)?\s*(?:%|wt%|mol%|vol%|cm2|cm²|mm2|mm²|nm|µm|μm|meV|eV|mV|mA\/cm2|mA\s*cm[-−]?2|kJ\/mol|kcal\/mol|MHz|GHz|nM|µM|μM|mg\/mL|h\b|hours|cycles|×|fold)\b/gi,
    /\bp\s*[<≤=]\s*0\.\d+/gi,
  ];

  const found: string[] = [];
  const seen = new Set<string>();
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(combined)) !== null) {
      const cleaned = m[0].replace(/\s+/g, ' ').trim();
      if (cleaned.length < 2 || cleaned.length > 26) continue;
      const norm = cleaned.toLowerCase().replace(/\s+/g, '');
      if (seen.has(norm)) continue;
      // Avoid adding bare "20.8%" if we already captured "PCE of 20.8%"
      const isSubset = found.some((existing) => existing.toLowerCase().replace(/\s+/g, '').includes(norm));
      if (isSubset) continue;
      seen.add(norm);
      found.push(cleaned);
      if (found.length >= limit) return found;
    }
  }
  return found;
}

function buildPaperCitationLine(p: StudioPaperSummary): string {
  const parts = [p.authorShort, p.year, p.publication].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : p.fileName;
}

function buildReferenceLine(p: StudioPaperSummary, idx: number): string {
  if (p.citations?.apa) {
    return `[${idx}] ${p.citations.apa}`;
  }
  const authorPart = p.authors.length > 0 ? p.authors.slice(0, 4).join(', ') + (p.authors.length > 4 ? ' et al.' : '') : p.authorShort || 'Unknown';
  const yearPart = p.year ? ` (${p.year})` : '';
  const pubPart = p.publication ? ` ${p.publication}.` : '';
  const doiPart = p.doi ? ` https://doi.org/${p.doi}` : '';
  return `[${idx}] ${authorPart}${yearPart}. ${p.title}.${pubPart}${doiPart}`;
}

/**
 * Gather all multi-paper highlight bundles from plugin storage + optional open tabs + Zotero annotations.
 */
export function collectStudioPapers(
  store: ReaderStore,
  zotero: ZoteroService,
  settings: TranslatorSettings,
  options: {
    extraPaths?: string[];
    includeZoteroAnnotatedPapers?: boolean;
  } = {},
): StudioPaperSummary[] {
  const byDocId = new Map<string, StudioPaperSummary>();

  const buildFromSource = (params: {
    docId: string;
    sourcePath: string;
    fileName: string;
    zoteroItemKey?: string;
    updatedAt: number;
    pluginHighlights: Array<{
      id: string;
      pageNum: number;
      originalText: string;
      cleanedText: string;
      translatedText: string;
      color: HighlightColor;
      comment?: string;
      createdAt: number;
      zoteroAnnotationKey?: string;
    }>;
    zItemOverride?: ZoteroItemDetail | null;
  }): StudioPaperSummary => {
    let zItem = params.zItemOverride ?? null;
    if (!zItem && params.zoteroItemKey) {
      try {
        zItem = zotero.getItemDetail(settings, params.zoteroItemKey);
      } catch {
        zItem = null;
      }
    }
    if (!zItem && params.sourcePath) {
      try {
        zItem = zotero.matchPdfToZotero(settings, params.sourcePath);
      } catch {
        zItem = null;
      }
    }

    const syncedAnnKeys = new Set(
      params.pluginHighlights.map((h) => h.zoteroAnnotationKey).filter(Boolean) as string[],
    );

    const items: StudioHighlightItem[] = params.pluginHighlights.map((h) => ({
      id: h.id,
      source: 'plugin',
      pageNum: h.pageNum,
      originalText: h.originalText,
      cleanedText: h.cleanedText || h.originalText,
      translatedText: h.translatedText || '',
      color: h.color || 'yellow',
      category: COLOR_SEMANTICS[h.color || 'yellow'].category,
      comment: h.comment?.trim() || undefined,
      createdAt: h.createdAt || params.updatedAt,
    }));

    let zAnnCount = 0;
    if (zItem?.annotations?.length) {
      for (const ann of zItem.annotations) {
        if (syncedAnnKeys.has(ann.key)) continue;
        const orig = (ann.text || '').trim();
        const comm = (ann.comment || '').trim();
        if (!orig && !comm) continue;
        const color = mapHexToHighlightColor(ann.color);
        zAnnCount += 1;
        items.push({
          id: `zann_${ann.key}`,
          source: 'zotero',
          pageNum: Math.max(1, (ann.pageIndex ?? 0) + 1),
          originalText: orig || comm,
          cleanedText: orig || comm,
          translatedText: comm && orig ? comm : '',
          color,
          category: COLOR_SEMANTICS[color].category,
          comment: comm && !orig ? undefined : comm || undefined,
          createdAt: Date.parse(ann.dateModified || '') || params.updatedAt,
        });
      }
    }

    items.sort((a, b) => a.pageNum - b.pageNum || a.createdAt - b.createdAt);

    return {
      docId: params.docId,
      sourcePath: params.sourcePath,
      fileName: params.fileName,
      title: zItem?.title || params.fileName.replace(/\.pdf$/i, ''),
      authors: zItem?.authors ?? [],
      authorShort: zItem?.authorShort || '',
      year: zItem?.year || '',
      publication: zItem?.publication || '',
      doi: zItem?.doi || '',
      abstract: zItem?.abstract || '',
      tags: zItem?.tags ?? [],
      zoteroItemKey: zItem?.key || params.zoteroItemKey,
      citations: zItem?.citations,
      updatedAt: params.updatedAt,
      pluginHighlightCount: params.pluginHighlights.length,
      zoteroAnnotationCount: zAnnCount,
      highlights: items,
    };
  };

  // 1. All papers with saved plugin highlights
  const allHighlightFiles = store.listAllHighlightFiles();
  for (const f of allHighlightFiles) {
    const summary = buildFromSource({
      docId: f.docId,
      sourcePath: f.sourcePath,
      fileName: f.fileName || path.basename(f.sourcePath),
      zoteroItemKey: f.zoteroItemKey,
      updatedAt: f.updatedAt || Date.now(),
      pluginHighlights: f.highlights,
    });
    byDocId.set(summary.docId, summary);
  }

  // 2. Extra paths (e.g. currently open tabs that may only have Zotero annotations)
  for (const rawPath of options.extraPaths ?? []) {
    if (!rawPath) continue;
    const absPath = path.resolve(rawPath);
    const docId = computeDocId(absPath);
    if (byDocId.has(docId)) continue;
    const hlFile = store.loadHighlights(docId);
    const summary = buildFromSource({
      docId,
      sourcePath: absPath,
      fileName: path.basename(absPath),
      zoteroItemKey: hlFile?.zoteroItemKey,
      updatedAt: hlFile?.updatedAt || Date.now(),
      pluginHighlights: hlFile?.highlights ?? [],
    });
    if (summary.highlights.length > 0) {
      byDocId.set(docId, summary);
    }
  }

  // 3. Optionally discover additional Zotero library papers that have native PDF annotations
  if (options.includeZoteroAnnotatedPapers !== false) {
    try {
      const browse = zotero.browseLibrary(settings, { onlyWithPdf: true, limit: 200 });
      for (const item of browse.items) {
        if (item.annotationCount <= 0 || !item.pdfAttachment?.resolvedPath) continue;
        const absPath = path.resolve(item.pdfAttachment.resolvedPath);
        const docId = computeDocId(absPath);
        if (byDocId.has(docId)) continue;
        const detail = zotero.getItemDetail(settings, item.key);
        if (!detail) continue;
        const summary = buildFromSource({
          docId,
          sourcePath: absPath,
          fileName: item.pdfAttachment.fileName || path.basename(absPath),
          zoteroItemKey: detail.key,
          updatedAt: Date.parse(detail.dateModified || '') || Date.now(),
          pluginHighlights: [],
          zItemOverride: detail,
        });
        if (summary.highlights.length > 0) {
          byDocId.set(docId, summary);
        }
      }
    } catch {
      // Zotero unavailable; silently skip
    }
  }

  return Array.from(byDocId.values()).sort(
    (a, b) => b.pluginHighlightCount - a.pluginHighlightCount || b.updatedAt - a.updatedAt,
  );
}

/**
 * Filter paper summaries based on user selection criteria.
 */
export function filterSelectedPapers(
  allPapers: StudioPaperSummary[],
  selection?: Array<{
    docId?: string;
    sourcePath?: string;
    zoteroItemKey?: string;
    highlightIds?: string[];
    includeZoteroAnnotations?: boolean;
  }>,
  options: {
    includeZoteroAnnotations?: boolean;
    colors?: HighlightColor[];
  } = {},
): StudioPaperSummary[] {
  const colorSet = options.colors && options.colors.length > 0 ? new Set(options.colors) : null;
  const globalIncludeZ = options.includeZoteroAnnotations !== false;

  const filterHighlights = (
    p: StudioPaperSummary,
    allowedIds?: string[],
    includeZ = globalIncludeZ,
  ): StudioPaperSummary | null => {
    const idSet = allowedIds && allowedIds.length > 0 ? new Set(allowedIds) : null;
    const filtered = p.highlights.filter((h) => {
      if (!includeZ && h.source === 'zotero') return false;
      if (colorSet && !colorSet.has(h.color)) return false;
      if (idSet && !idSet.has(h.id)) return false;
      return true;
    });
    if (filtered.length === 0) return null;
    return {
      ...p,
      highlights: filtered,
      pluginHighlightCount: filtered.filter((h) => h.source === 'plugin').length,
      zoteroAnnotationCount: filtered.filter((h) => h.source === 'zotero').length,
    };
  };

  if (!selection || selection.length === 0) {
    return allPapers
      .map((p) => filterHighlights(p, undefined, globalIncludeZ))
      .filter((p): p is StudioPaperSummary => p !== null);
  }

  const out: StudioPaperSummary[] = [];
  const used = new Set<string>();
  for (const sel of selection) {
    const match = allPapers.find((p) => {
      if (sel.docId && p.docId === sel.docId) return true;
      if (sel.zoteroItemKey && p.zoteroItemKey?.toUpperCase() === sel.zoteroItemKey.toUpperCase()) return true;
      if (sel.sourcePath) {
        const a = path.resolve(p.sourcePath).toLowerCase();
        const b = path.resolve(sel.sourcePath).toLowerCase();
        if (a === b) return true;
      }
      return false;
    });
    if (!match || used.has(match.docId)) continue;
    const narrowed = filterHighlights(
      match,
      sel.highlightIds,
      sel.includeZoteroAnnotations ?? globalIncludeZ,
    );
    if (narrowed) {
      used.add(match.docId);
      out.push(narrowed);
    }
  }
  return out;
}

/**
 * Deterministic local synthesis engine (fast, zero-API, high academic structure).
 */
export function buildLocalDeckPlan(
  papers: StudioPaperSummary[],
  opts: {
    reportTitle?: string;
    subtitle?: string;
    presenter?: string;
    dateStr?: string;
    theme?: PptThemeId;
    language?: ReportLanguage;
  },
): MeetingDeckPlan {
  const language: ReportLanguage = opts.language || 'zh';
  const theme: PptThemeId = opts.theme && PPT_THEMES[opts.theme] ? opts.theme : 'academic_navy';
  const dateStr = opts.dateStr?.trim() || formatTodayDate();
  const presenter = opts.presenter?.trim() || (language === 'en' ? 'Research Group Member' : '组会汇报人');
  const isEn = language === 'en';

  const totalHighlights = papers.reduce((acc, p) => acc + p.highlights.length, 0);
  const years = papers
    .map((p) => parseInt(p.year, 10))
    .filter((y) => Number.isFinite(y) && y > 1900);
  const yearRange =
    years.length > 0
      ? Math.min(...years) === Math.max(...years)
        ? `${years[0]}`
        : `${Math.min(...years)}–${Math.max(...years)}`
      : '';

  const defaultTitle =
    papers.length === 1
      ? condenseText(papers[0].title, 44)
      : isEn
        ? `Literature Group Meeting (${papers.length} Papers)`
        : `文献精读组会汇报（${papers.length} 篇专题汇总）`;
  const reportTitle = opts.reportTitle?.trim() || defaultTitle;
  const subtitle =
    opts.subtitle?.trim() ||
    (isEn
      ? `Synthesized from ${papers.length} papers · ${totalHighlights} curated highlights${yearRange ? ` · ${yearRange}` : ''}`
      : `基于 ${papers.length} 篇核心文献 · ${totalHighlights} 条精读划重点整理${yearRange ? ` · ${yearRange}` : ''}`);

  const paperSections: MeetingSlidePaperSection[] = papers.map((p, idx) => {
    const paperIndex = idx + 1;
    const allTexts = p.highlights.flatMap((h) => [h.cleanedText, h.translatedText, h.comment || '']);
    const keyMetrics = extractKeyMetrics(allTexts, 4);

    // Choose core takeaway: prefer yellow finding or first comment or first highlight
    const leadHl =
      p.highlights.find((h) => h.color === 'yellow') ||
      p.highlights.find((h) => Boolean(h.comment)) ||
      p.highlights[0];
    const leadRaw = isEn
      ? leadHl?.cleanedText || p.abstract || p.title
      : leadHl?.comment || leadHl?.translatedText || leadHl?.cleanedText || p.abstract || p.title;
    const coreTakeaway = condenseText(leadRaw, isEn ? 145 : 78);

    const bullets: MeetingSlideBullet[] = p.highlights.map((h) => {
      const sem = COLOR_SEMANTICS[h.color] || COLOR_SEMANTICS.yellow;
      const tag = isEn ? sem.enLabel : sem.zhLabel;
      const cleanOrig = h.cleanedText || h.originalText;
      const cleanTrans = (h.translatedText || '').trim();

      let headline = '';
      let detail: string | undefined;

      if (language === 'en') {
        headline = condenseText(cleanOrig, 155);
        if (h.comment) detail = condenseText(h.comment, 100);
      } else if (language === 'bilingual') {
        headline = condenseText(cleanTrans || cleanOrig, 76);
        if (cleanTrans && cleanOrig && cleanOrig !== cleanTrans) {
          detail = condenseText(cleanOrig, 105);
        }
      } else {
        headline = condenseText(cleanTrans || cleanOrig, 92);
        if (!cleanTrans && h.comment) {
          detail = condenseText(h.comment, 75);
        }
      }

      return {
        tag,
        color: h.color,
        headline,
        detail,
        pageNum: h.pageNum,
        comment: h.comment ? condenseText(h.comment, 68) : undefined,
      };
    });

    const speakerLines: string[] = [
      `【文献 [${paperIndex}]】${p.title}`,
      `来源：${buildPaperCitationLine(p)}${p.doi ? ` | DOI: ${p.doi}` : ''}`,
      '',
      '=== 完整划重点与演讲参考 ===',
    ];
    for (const [hIdx, h] of p.highlights.entries()) {
      const sem = COLOR_SEMANTICS[h.color] || COLOR_SEMANTICS.yellow;
      speakerLines.push(`${hIdx + 1}. [P.${h.pageNum} · ${sem.zhLabel}]`);
      speakerLines.push(`原文：${h.cleanedText || h.originalText}`);
      if (h.translatedText) speakerLines.push(`译文：${h.translatedText}`);
      if (h.comment) speakerLines.push(`个人批注：${h.comment}`);
      speakerLines.push('');
    }

    return {
      paperIndex,
      docId: p.docId,
      title: p.title,
      shortTitle: condenseText(p.title, 48),
      citationLine: buildPaperCitationLine(p),
      doi: p.doi || undefined,
      keyMetrics,
      coreTakeaway,
      bullets,
      speakerNotes: speakerLines.join('\n').trim(),
    };
  });

  // Cross-paper comparison matrix
  const comparisonRows: ComparisonRow[] = papers.map((p, idx) => {
    const methodHl = p.highlights.find((h) => h.color === 'blue');
    const dataHl = p.highlights.find((h) => h.color === 'green') || p.highlights.find((h) => h.color === 'yellow');
    const limitHl = p.highlights.find((h) => h.color === 'pink') || p.highlights.find((h) => Boolean(h.comment));
    const section = paperSections[idx];

    const pickText = (h?: StudioHighlightItem): string => {
      if (!h) return '';
      return isEn ? h.cleanedText : h.translatedText || h.cleanedText;
    };

    const labelBase = p.authorShort && p.year ? `[${idx + 1}] ${p.authorShort} (${p.year})` : `[${idx + 1}] ${condenseText(p.title, 22)}`;
    const metricsHint = section.keyMetrics.length > 0 ? section.keyMetrics.slice(0, 2).join(' · ') : '';

    return {
      paperLabel: labelBase,
      focus: condenseText(p.tags.slice(0, 3).join(' / ') || section.shortTitle, 38),
      methodOrStrategy: condenseText(pickText(methodHl) || section.coreTakeaway, 54),
      keyResults: condenseText(
        metricsHint && pickText(dataHl)
          ? `${metricsHint} — ${pickText(dataHl)}`
          : metricsHint || pickText(dataHl) || section.coreTakeaway,
        58,
      ),
      limitationsOrInsights: condenseText(
        limitHl?.comment || pickText(limitHl) || (isEn ? 'See speaker notes & discussion' : '待结合组内实验进一步验证'),
        52,
      ),
    };
  });

  // Executive summary
  const allMetrics = extractKeyMetrics(
    papers.flatMap((p) => p.highlights.map((h) => `${h.cleanedText} ${h.translatedText}`)),
    4,
  );
  const venues = Array.from(new Set(papers.map((p) => p.publication).filter(Boolean))).slice(0, 3);

  const executiveSummary: string[] = isEn
    ? [
        `Reviewed ${papers.length} selected studies (${totalHighlights} key highlights)${yearRange ? ` spanning ${yearRange}` : ''}.`,
        venues.length > 0 ? `Key venues covered: ${venues.join(', ')}.` : `Direct synthesis of curated PDF excerpts and reading notes.`,
        allMetrics.length > 0
          ? `Salient quantitative benchmarks: ${allMetrics.join(' · ')}.`
          : `Structured by core findings, methodology, data, and open questions.`,
        paperSections[0] ? `Headline takeaway: ${condenseText(paperSections[0].coreTakeaway, 95)}` : '',
      ].filter(Boolean)
    : [
        `本次组会汇总 ${papers.length} 篇核心文献，共提炼 ${totalHighlights} 条精读划重点${yearRange ? `（${yearRange}）` : ''}。`,
        venues.length > 0
          ? `主要来源期刊：${venues.join('、')}。`
          : `基于多篇 PDF 划词译文、页码定位与个人批注自动结构化整合。`,
        allMetrics.length > 0
          ? `核心量化指标速览：${allMetrics.join(' · ')}。`
          : `按「核心结论 / 方法机制 / 关键数据 / 局限思考」维度分层呈现。`,
        paperSections[0] ? `重点速览：${condenseText(paperSections[0].coreTakeaway, 58)}` : '',
      ].filter(Boolean);

  // Synthesis insights
  const synthesisInsights: string[] = [];
  for (const s of paperSections.slice(0, 4)) {
    synthesisInsights.push(`[${s.paperIndex}] ${condenseText(s.coreTakeaway, isEn ? 110 : 62)}`);
  }
  const commentsPool = papers
    .flatMap((p, idx) =>
      p.highlights
        .filter((h) => h.comment)
        .map((h) => `[${idx + 1} P.${h.pageNum}] ${condenseText(h.comment!, isEn ? 95 : 54)}`),
    )
    .slice(0, 2);
  for (const c of commentsPool) {
    if (synthesisInsights.length < 5) synthesisInsights.push(c);
  }
  if (synthesisInsights.length === 0) {
    synthesisInsights.push(
      isEn
        ? 'All selected literature highlights have been structured with page-level traceability.'
        : '所有文献划重点已按主题结构化整理，完整原文与页码保存在备注栏。',
    );
  }

  // Discussion questions (derived from pink/purple highlights & personal comments)
  const discussionQuestions: string[] = [];
  for (const [idx, p] of papers.entries()) {
    for (const h of p.highlights) {
      if (h.color === 'pink' || h.color === 'purple' || (h.comment && /[?？]|待|为什么|如何|能否|局限|不足|问题/.test(h.comment))) {
        const text = h.comment || (isEn ? h.cleanedText : h.translatedText || h.cleanedText);
        discussionQuestions.push(`[${idx + 1} P.${h.pageNum}] ${condenseText(text, isEn ? 105 : 56)}`);
      }
      if (discussionQuestions.length >= 4) break;
    }
    if (discussionQuestions.length >= 4) break;
  }

  const defaultQuestions = isEn
    ? [
        'Which methodological innovations from these studies can be directly transferred to our current experimental workflow?',
        'How comparable are the reported metrics across different test protocols and sample conditions?',
        'What are the key bottlenecks or failure modes that remain unresolved in these papers?',
      ]
    : [
        '上述文献中的关键策略或表征方法，哪些最适合迁移到我们课题组当前的实验体系中？',
        '不同文献之间的测试条件与基准指标是否具有直接可比性？是否存在隐含前提假设？',
        '针对文献暴露出的瓶颈或局限性，我们下一步可以设计怎样的对照实验进行验证？',
      ];
  for (const dq of defaultQuestions) {
    if (discussionQuestions.length >= 4) break;
    discussionQuestions.push(dq);
  }

  const references = papers.map((p, idx) => buildReferenceLine(p, idx + 1));

  return {
    reportTitle,
    subtitle,
    presenter,
    dateStr,
    theme,
    language,
    executiveSummary,
    papers: paperSections,
    comparisonRows,
    synthesisInsights,
    discussionQuestions,
    references,
    usedLlmSynthesis: false,
  };
}

/**
 * Optionally enhance the deck plan with the user's configured OpenAI-compatible LLM.
 * Gracefully falls back to the local plan if anything fails.
 */
export async function enhanceDeckPlanWithLlm(
  basePlan: MeetingDeckPlan,
  papers: StudioPaperSummary[],
  settings: TranslatorSettings,
): Promise<{ plan: MeetingDeckPlan; usedLlm: boolean; warning?: string }> {
  const baseUrl = settings.llmBaseUrl.trim().replace(/\/+$/, '');
  const model = settings.llmModel.trim();
  const apiKey = settings.llmApiKey.trim();
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?/i.test(baseUrl);

  if (!baseUrl || !model || (!apiKey && !isLocal)) {
    return {
      plan: basePlan,
      usedLlm: false,
      warning: '未配置大模型 API（可在「设置」中填入 DeepSeek/OpenAI/Gemini/Ollama），已使用本地智能排版引擎生成。',
    };
  }

  const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  const langInstruction =
    basePlan.language === 'en'
      ? 'Output concise academic English for all slide texts.'
      : basePlan.language === 'bilingual'
        ? 'Output concise academic Chinese in headline fields and short key English phrase in detail fields.'
        : 'Output concise, idiomatic academic Chinese (保留关键英文专业术语与缩写) for all slide texts.';

  const compactInput = papers.map((p, idx) => ({
    paperIndex: idx + 1,
    title: p.title,
    authorShort: p.authorShort,
    year: p.year,
    publication: p.publication,
    highlights: p.highlights.slice(0, 12).map((h) => ({
      pageNum: h.pageNum,
      color: h.color,
      category: COLOR_SEMANTICS[h.color].zhLabel,
      original: condenseText(h.cleanedText, 240),
      translation: condenseText(h.translatedText, 200),
      comment: h.comment || '',
    })),
  }));

  const systemPrompt =
    `你是一位顶尖科研课题组导师兼学术汇报设计师。请根据用户从多篇文献 PDF 中划出的重点内容，提炼一份适合课题组组会汇报的精炼 PPT 大纲 JSON。` +
    `${langInstruction} 要求：\n` +
    `1) 每条 slide bullet 必须高度精炼（中文不超过 55 字，英文不超过 120 字符），拒绝长段落堆砌，保留核心数值、机理、专业缩写；\n` +
    `2) 严格忠实于用户提供的文献摘录与数据，绝对不要编造原文中没有的数值或实验结果；\n` +
    `3) 仅输出合法 JSON 对象，不要包含额外解释文本。`;

  const userPrompt = JSON.stringify(
    {
      reportTitle: basePlan.reportTitle,
      language: basePlan.language,
      papers: compactInput,
      requiredJsonSchema: {
        executiveSummary: ['3-4 crisp sentences summarizing all papers'],
        papers: [
          {
            paperIndex: 1,
            shortTitle: '<= 36 chars crisp title',
            coreTakeaway: '1 high-signal sentence (<= 65 chars)',
            keyMetrics: ['up to 4 short quantitative metrics from the text'],
            bullets: [
              {
                tag: '核心结论 | 方法机制 | 关键数据 | 局限思考 | 背景启发',
                color: 'yellow | blue | green | pink | purple',
                headline: 'crisp slide bullet <= 55 chars',
                detail: 'optional short English quote or sub-point',
                pageNum: 1,
                comment: 'optional user comment summary',
              },
            ],
          },
        ],
        comparisonRows: [
          {
            paperLabel: '[1] Author (Year)',
            focus: '<= 30 chars',
            methodOrStrategy: '<= 45 chars',
            keyResults: '<= 48 chars',
            limitationsOrInsights: '<= 45 chars',
          },
        ],
        synthesisInsights: ['3-5 cross-paper insights'],
        discussionQuestions: ['3-4 sharp group-meeting discussion questions'],
      },
    },
    null,
    2,
  );

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await proxyAwareRequest(endpoint, settings, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        temperature: 0.25,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      timeoutMs: 60_000,
    });

    if (res.status < 200 || res.status >= 300) {
      throw new Error(`HTTP ${res.status}: ${res.body.slice(0, 180)}`);
    }

    const parsedResp = JSON.parse(res.body) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = parsedResp.choices?.[0]?.message?.content?.trim() || '';
    const jsonMatch = rawContent.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const jsonStr = (jsonMatch ? jsonMatch[1] : rawContent).trim();
    const firstBrace = jsonStr.indexOf('{');
    const lastBrace = jsonStr.lastIndexOf('}');
    if (firstBrace < 0 || lastBrace <= firstBrace) {
      throw new Error('模型未返回有效 JSON 结构');
    }
    const ai = JSON.parse(jsonStr.slice(firstBrace, lastBrace + 1)) as Partial<MeetingDeckPlan>;

    const merged: MeetingDeckPlan = {
      ...basePlan,
      executiveSummary:
        Array.isArray(ai.executiveSummary) && ai.executiveSummary.length > 0
          ? ai.executiveSummary.map((s) => condenseText(String(s), 95)).slice(0, 4)
          : basePlan.executiveSummary,
      synthesisInsights:
        Array.isArray(ai.synthesisInsights) && ai.synthesisInsights.length > 0
          ? ai.synthesisInsights.map((s) => condenseText(String(s), 95)).slice(0, 5)
          : basePlan.synthesisInsights,
      discussionQuestions:
        Array.isArray(ai.discussionQuestions) && ai.discussionQuestions.length > 0
          ? ai.discussionQuestions.map((s) => condenseText(String(s), 95)).slice(0, 4)
          : basePlan.discussionQuestions,
      comparisonRows:
        Array.isArray(ai.comparisonRows) && ai.comparisonRows.length === basePlan.papers.length
          ? ai.comparisonRows.map((r, i) => ({
              paperLabel: String(r.paperLabel || basePlan.comparisonRows[i]?.paperLabel || `[${i + 1}]`),
              focus: condenseText(String(r.focus || basePlan.comparisonRows[i]?.focus || '—'), 40),
              methodOrStrategy: condenseText(
                String(r.methodOrStrategy || basePlan.comparisonRows[i]?.methodOrStrategy || '—'),
                56,
              ),
              keyResults: condenseText(
                String(r.keyResults || basePlan.comparisonRows[i]?.keyResults || '—'),
                60,
              ),
              limitationsOrInsights: condenseText(
                String(r.limitationsOrInsights || basePlan.comparisonRows[i]?.limitationsOrInsights || '—'),
                54,
              ),
            }))
          : basePlan.comparisonRows,
      papers: basePlan.papers.map((bp, i) => {
        const aiPaper = Array.isArray(ai.papers)
          ? ai.papers.find((ap) => ap.paperIndex === bp.paperIndex) || ai.papers[i]
          : undefined;
        if (!aiPaper) return bp;

        const validBullets: MeetingSlideBullet[] =
          Array.isArray(aiPaper.bullets) && aiPaper.bullets.length > 0
            ? aiPaper.bullets
                .filter((b) => b && typeof b.headline === 'string' && b.headline.trim())
                .slice(0, 12)
                .map((b) => {
                  const col: HighlightColor =
                    b.color && COLOR_SEMANTICS[b.color] ? b.color : 'yellow';
                  return {
                    tag: String(b.tag || COLOR_SEMANTICS[col].zhLabel).slice(0, 16),
                    color: col,
                    headline: condenseText(String(b.headline), 92),
                    detail: b.detail ? condenseText(String(b.detail), 105) : undefined,
                    pageNum: typeof b.pageNum === 'number' && b.pageNum > 0 ? Math.floor(b.pageNum) : undefined,
                    comment: b.comment ? condenseText(String(b.comment), 68) : undefined,
                  };
                })
            : bp.bullets;

        return {
          ...bp,
          shortTitle: aiPaper.shortTitle ? condenseText(String(aiPaper.shortTitle), 48) : bp.shortTitle,
          coreTakeaway: aiPaper.coreTakeaway ? condenseText(String(aiPaper.coreTakeaway), 92) : bp.coreTakeaway,
          keyMetrics:
            Array.isArray(aiPaper.keyMetrics) && aiPaper.keyMetrics.length > 0
              ? aiPaper.keyMetrics.map((m) => String(m).slice(0, 26)).slice(0, 4)
              : bp.keyMetrics,
          bullets: validBullets,
        };
      }),
      usedLlmSynthesis: true,
      llmModelUsed: model,
    };

    return { plan: merged, usedLlm: true };
  } catch (err) {
    return {
      plan: basePlan,
      usedLlm: false,
      warning: `大模型提炼调用失败（${err instanceof Error ? err.message : String(err)}），已自动回退至本地智能引擎生成。`,
    };
  }
}

/**
 * Render a polished, obsidian/notion-ready structured Markdown reading note across multiple papers.
 */
export function renderStructuredNotesMarkdown(
  plan: MeetingDeckPlan,
  papers: StudioPaperSummary[],
): string {
  const totalHl = papers.reduce((acc, p) => acc + p.highlights.length, 0);
  const allTags = Array.from(new Set(papers.flatMap((p) => p.tags))).slice(0, 12);
  const lines: string[] = [
    '---',
    `title: "${plan.reportTitle.replace(/"/g, '\\"')}"`,
    `date: ${plan.dateStr}`,
    `presenter: "${plan.presenter.replace(/"/g, '\\"')}"`,
    `papers: ${papers.length}`,
    `highlights: ${totalHl}`,
    `theme: ${plan.theme}`,
    `tags: [${['literature-notes', 'group-meeting', ...allTags.map((t) => `"${t.replace(/"/g, '\\"')}"`)].join(', ')}]`,
    '---',
    '',
    `# ${plan.reportTitle}`,
    '',
    `> **汇报副标题**：${plan.subtitle}  `,
    `> **汇报人**：${plan.presenter} · **日期**：${plan.dateStr} · **文献数**：${papers.length} 篇 · **划重点**：${totalHl} 条${plan.usedLlmSynthesis ? ` · **AI 提炼**：${plan.llmModelUsed}` : ''}`,
    '',
    '## 一、核心摘要与汇报主线',
    '',
    ...plan.executiveSummary.map((s) => `- ${s}`),
    '',
    '## 二、入选文献总览表',
    '',
    '| # | 文献标题 | 作者 / 年份 | 期刊 / 来源 | 重点数 | DOI / Zotero |',
    '| :---: | :--- | :--- | :--- | :---: | :--- |',
  ];

  for (const [idx, p] of papers.entries()) {
    const safeTitle = p.title.replace(/\|/g, '\\|');
    const authYr = [p.authorShort || '—', p.year || 'n.d.'].join(' · ').replace(/\|/g, '\\|');
    const pub = (p.publication || '—').replace(/\|/g, '\\|');
    const refCell = [
      p.doi ? `[DOI](https://doi.org/${p.doi})` : '',
      p.zoteroItemKey ? `\`${p.zoteroItemKey}\`` : '',
    ]
      .filter(Boolean)
      .join(' / ') || '—';
    lines.push(`| [${idx + 1}] | ${safeTitle} | ${authYr} | ${pub} | ${p.highlights.length} | ${refCell} |`);
  }

  if (plan.comparisonRows.length >= 2) {
    lines.push(
      '',
      '## 三、多篇文献横向对比矩阵',
      '',
      '| 文献 | 研究焦点 | 核心策略 / 方法 | 关键发现与指标 | 局限性与个人思考 |',
      '| :--- | :--- | :--- | :--- | :--- |',
    );
    for (const r of plan.comparisonRows) {
      const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
      lines.push(
        `| **${esc(r.paperLabel)}** | ${esc(r.focus)} | ${esc(r.methodOrStrategy)} | ${esc(r.keyResults)} | ${esc(r.limitationsOrInsights)} |`,
      );
    }
  }

  lines.push('', '## 四、分篇精读结构化笔记', '');

  for (const [idx, p] of papers.entries()) {
    const sec = plan.papers[idx];
    lines.push(`### [${idx + 1}] ${p.title}`, '');
    lines.push(`- **作者**：${p.authors.length > 0 ? p.authors.join(', ') : p.authorShort || '—'}`);
    lines.push(`- **期刊与年份**：${p.publication || '—'} (${p.year || 'n.d.'})`);
    if (p.doi) lines.push(`- **DOI**：https://doi.org/${p.doi}`);
    if (p.zoteroItemKey) lines.push(`- **Zotero Key**：\`${p.zoteroItemKey}\``);
    if (p.tags.length > 0) lines.push(`- **标签**：${p.tags.map((t) => `#${t}`).join(' ')}`);
    if (sec?.keyMetrics.length) {
      lines.push(`- **核心指标**：${sec.keyMetrics.map((m) => `\`${m}\``).join(' · ')}`);
    }
    if (sec?.coreTakeaway) {
      lines.push('', `> **核心一句话结论**：${sec.coreTakeaway}`);
    }

    // Group highlights by semantic category in logical reading order
    const categoryOrder: HighlightColor[] = ['yellow', 'blue', 'green', 'pink', 'purple'];
    for (const col of categoryOrder) {
      const group = p.highlights.filter((h) => h.color === col);
      if (group.length === 0) continue;
      const sem = COLOR_SEMANTICS[col];
      lines.push('', `#### ${sem.zhLabel} (${sem.enLabel} · ${group.length} 条)`, '');
      for (const h of group) {
        const srcBadge = h.source === 'zotero' ? 'Zotero 标注' : '划词高亮';
        lines.push(`- **[P.${h.pageNum} · ${srcBadge}]** ${h.translatedText || h.cleanedText}`);
        if (h.translatedText && h.cleanedText && h.cleanedText !== h.translatedText) {
          lines.push(`  > ${h.cleanedText.replace(/\n/g, '\n  > ')}`);
        }
        if (h.comment) {
          lines.push(`  - 💡 **个人批注**：${h.comment}`);
        }
      }
    }
    lines.push('');
  }

  lines.push('## 五、综合洞察与组会讨论提纲', '');
  lines.push('### 核心总结与启发', '');
  for (const [i, insight] of plan.synthesisInsights.entries()) {
    lines.push(`${i + 1}. ${insight}`);
  }
  lines.push('', '### 组会讨论问题与后续行动', '');
  for (const q of plan.discussionQuestions) {
    lines.push(`- [ ] ${q}`);
  }

  lines.push('', '## 六、参考文献 (References)', '');
  for (const ref of plan.references) {
    lines.push(ref);
  }
  lines.push('');

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// 16:9 Academic Widescreen PPTX Renderer (PptxGenJS 4.x)
// ---------------------------------------------------------------------------
const SLIDE_W = 13.333;
const SLIDE_H = 7.5;
const MARGIN_X = 0.55;
const CONTENT_W = SLIDE_W - MARGIN_X * 2; // 12.233"

function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

export async function renderDeckPlanToPptx(
  plan: MeetingDeckPlan,
  outputPath: string,
): Promise<{ savedPath: string; slideCount: number; slides: StudioSlidePreview[] }> {
  const palette = PPT_THEMES[plan.theme] || PPT_THEMES.academic_navy;
  const fontMain = plan.language === 'en' ? 'Calibri' : 'Microsoft YaHei';
  const fontLatin = 'Calibri';

  const pptx = createPptxInstance();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = plan.presenter || 'Zotero PDF Translator';
  pptx.company = 'Literature Group Meeting';
  pptx.subject = plan.subtitle;
  pptx.title = plan.reportTitle;
  pptx.theme = { headFontFace: fontMain, bodyFontFace: fontMain };

  // Pre-compute total slide count for accurate "X / Total" page numbering
  const overviewChunks = chunkArray(plan.papers, 6);
  const paperSlideSpecs: Array<{
    paper: MeetingSlidePaperSection;
    bullets: MeetingSlideBullet[];
    partIdx: number;
    partTotal: number;
  }> = [];
  for (const paper of plan.papers) {
    const bulletChunks = paper.bullets.length > 0 ? chunkArray(paper.bullets, 4) : [[]];
    bulletChunks.forEach((bChunk, pIdx) => {
      paperSlideSpecs.push({
        paper,
        bullets: bChunk,
        partIdx: pIdx + 1,
        partTotal: bulletChunks.length,
      });
    });
  }
  const comparisonChunks = plan.comparisonRows.length >= 2 ? chunkArray(plan.comparisonRows, 4) : [];
  const refChunks = chunkArray(plan.references, 8);

  const totalSlides =
    1 + // Cover
    Math.max(1, overviewChunks.length) + // Overview
    paperSlideSpecs.length +
    comparisonChunks.length +
    1 + // Synthesis & Discussion
    Math.max(1, refChunks.length); // References

  const previews: StudioSlidePreview[] = [];
  let slideIdx = 0;

  const addStandardChrome = (
    slide: PptxGenJS.Slide,
    headerTitle: string,
    headerBadge: string,
    rightMeta: string,
    footerCenter: string,
  ) => {
    slide.background = { color: palette.bg };

    // Top crisp header bar
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: SLIDE_W,
      h: 0.84,
      fill: { color: palette.isDark ? palette.primary : 'FFFFFF' },
      line: { color: palette.border, width: 0.75 },
    });
    // Left brand accent stripe
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: 0.12,
      h: 0.84,
      fill: { color: palette.accent },
      line: { type: 'none' },
    });

    // Badge pill
    slide.addShape(pptx.ShapeType.roundRect, {
      x: MARGIN_X - 0.15,
      y: 0.21,
      w: 0.86,
      h: 0.42,
      rectRadius: 0.08,
      fill: { color: palette.accent },
      line: { type: 'none' },
    });
    slide.addText(headerBadge, {
      x: MARGIN_X - 0.15,
      y: 0.21,
      w: 0.86,
      h: 0.42,
      fontFace: fontLatin,
      fontSize: 12,
      bold: true,
      color: 'FFFFFF',
      align: 'center',
      valign: 'middle',
      margin: 0,
    });

    // Header Title
    slide.addText(headerTitle, {
      x: MARGIN_X + 0.86,
      y: 0.14,
      w: rightMeta ? 7.6 : 11.2,
      h: 0.56,
      fontFace: fontMain,
      fontSize: headerTitle.length > 34 ? 17 : 20,
      bold: true,
      color: palette.isDark ? 'F8FAFC' : palette.primary,
      valign: 'middle',
      margin: 0,
    });

    // Optional right-aligned citation/meta pill
    if (rightMeta) {
      slide.addShape(pptx.ShapeType.roundRect, {
        x: SLIDE_W - MARGIN_X - 3.65,
        y: 0.22,
        w: 3.65,
        h: 0.4,
        rectRadius: 0.08,
        fill: { color: palette.badgeBg },
        line: { type: 'none' },
      });
      slide.addText(condenseText(rightMeta, 38), {
        x: SLIDE_W - MARGIN_X - 3.58,
        y: 0.22,
        w: 3.51,
        h: 0.4,
        fontFace: fontMain,
        fontSize: 10,
        bold: true,
        color: palette.badgeText,
        align: 'center',
        valign: 'middle',
        margin: 0,
      });
    }

    // Bottom subtle divider + footer
    slide.addShape(pptx.ShapeType.line, {
      x: MARGIN_X,
      y: 7.06,
      w: CONTENT_W,
      h: 0,
      line: { color: palette.border, width: 0.75 },
    });
    slide.addText(condenseText(plan.reportTitle, 40), {
      x: MARGIN_X,
      y: 7.12,
      w: 4.5,
      h: 0.28,
      fontFace: fontMain,
      fontSize: 9.5,
      color: palette.muted,
      valign: 'middle',
      margin: 0,
    });
    if (footerCenter) {
      slide.addText(condenseText(footerCenter, 54), {
        x: 5.1,
        y: 7.12,
        w: 5.8,
        h: 0.28,
        fontFace: fontLatin,
        fontSize: 9,
        color: palette.muted,
        align: 'center',
        valign: 'middle',
        margin: 0,
      });
    }
    slide.addText(`${slideIdx} / ${totalSlides}`, {
      x: SLIDE_W - MARGIN_X - 1.4,
      y: 7.12,
      w: 1.4,
      h: 0.28,
      fontFace: fontLatin,
      fontSize: 9.5,
      bold: true,
      color: palette.muted,
      align: 'right',
      valign: 'middle',
      margin: 0,
    });
  };

  // =========================================================================
  // Slide 1: Cover Slide
  // =========================================================================
  {
    slideIdx += 1;
    const slide = pptx.addSlide();
    slide.background = { color: palette.coverBg };
    previews.push({
      index: slideIdx,
      title: plan.reportTitle,
      kind: 'cover',
      meta: `${plan.papers.length} 篇文献 · ${plan.dateStr}`,
    });

    // Architectural decorative geometric accents on the right
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: 0.24,
      h: SLIDE_H,
      fill: { color: palette.accent },
      line: { type: 'none' },
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: 9.85,
      y: 0,
      w: 3.483,
      h: SLIDE_H,
      fill: { color: palette.isDark ? '111C33' : palette.accent, transparency: palette.isDark ? 10 : 86 },
      line: { type: 'none' },
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: 9.85,
      y: 0,
      w: 0.06,
      h: SLIDE_H,
      fill: { color: palette.highlight },
      line: { type: 'none' },
    });

    // Kicker pill
    const kicker = plan.language === 'en' ? 'GROUP MEETING · LITERATURE REVIEW' : '学术组会文献汇报 · LITERATURE REVIEW';
    slide.addShape(pptx.ShapeType.roundRect, {
      x: 0.9,
      y: 1.05,
      w: 4.1,
      h: 0.42,
      rectRadius: 0.2,
      fill: { color: palette.accent, transparency: 72 },
      line: { color: palette.accent, width: 1 },
    });
    slide.addText(kicker, {
      x: 1.02,
      y: 1.05,
      w: 3.86,
      h: 0.42,
      fontFace: fontMain,
      fontSize: 11,
      bold: true,
      color: palette.coverText,
      valign: 'middle',
      margin: 0,
    });

    // Main Report Title
    const titleFontSize = plan.reportTitle.length > 34 ? 28 : plan.reportTitle.length > 22 ? 33 : 38;
    slide.addText(plan.reportTitle, {
      x: 0.9,
      y: 1.78,
      w: 8.5,
      h: 2.05,
      fontFace: fontMain,
      fontSize: titleFontSize,
      bold: true,
      color: palette.coverText,
      valign: 'top',
      margin: 0,
    });

    // Subtitle
    slide.addText(plan.subtitle, {
      x: 0.9,
      y: 3.92,
      w: 8.4,
      h: 0.85,
      fontFace: fontMain,
      fontSize: 15,
      color: palette.coverMuted,
      valign: 'top',
      margin: 0,
    });

    // Divider line
    slide.addShape(pptx.ShapeType.line, {
      x: 0.9,
      y: 5.25,
      w: 7.8,
      h: 0,
      line: { color: palette.coverMuted, width: 0.75, transparency: 55 },
    });

    // Presenter & Date
    const presenterLine =
      plan.language === 'en'
        ? `Presenter: ${plan.presenter}   |   Date: ${plan.dateStr}`
        : `汇报人：${plan.presenter}     |     日期：${plan.dateStr}`;
    slide.addText(presenterLine, {
      x: 0.9,
      y: 5.5,
      w: 8.4,
      h: 0.45,
      fontFace: fontMain,
      fontSize: 13.5,
      color: palette.coverText,
      valign: 'middle',
      margin: 0,
    });

    // Right side KPI cards
    const totalBullets = plan.papers.reduce((s, p) => s + p.bullets.length, 0);
    const kpis = [
      {
        num: String(plan.papers.length),
        label: plan.language === 'en' ? 'Curated Papers' : '精读文献篇数',
        color: palette.accent,
      },
      {
        num: String(totalBullets),
        label: plan.language === 'en' ? 'Key Highlights' : '划重点条目',
        color: palette.highlight,
      },
      {
        num: String(totalSlides),
        label: plan.language === 'en' ? 'Total Slides' : '汇报总页数',
        color: '10B981',
      },
    ];
    kpis.forEach((kpi, idx) => {
      const y = 1.45 + idx * 1.65;
      slide.addShape(pptx.ShapeType.roundRect, {
        x: 10.3,
        y,
        w: 2.55,
        h: 1.32,
        rectRadius: 0.12,
        fill: { color: 'FFFFFF', transparency: 89 },
        line: { color: 'FFFFFF', width: 0.75, transparency: 72 },
      });
      slide.addShape(pptx.ShapeType.rect, {
        x: 10.3,
        y: y + 0.22,
        w: 0.08,
        h: 0.88,
        fill: { color: kpi.color },
        line: { type: 'none' },
      });
      slide.addText(kpi.num, {
        x: 10.55,
        y: y + 0.15,
        w: 2.1,
        h: 0.62,
        fontFace: fontLatin,
        fontSize: 30,
        bold: true,
        color: palette.coverText,
        valign: 'middle',
        margin: 0,
      });
      slide.addText(kpi.label, {
        x: 10.55,
        y: y + 0.78,
        w: 2.1,
        h: 0.36,
        fontFace: fontMain,
        fontSize: 11.5,
        color: palette.coverMuted,
        valign: 'middle',
        margin: 0,
      });
    });

    slide.addNotes(
      `【封面页演讲提示】\n汇报主题：${plan.reportTitle}\n${plan.subtitle}\n本次汇报涵盖 ${plan.papers.length} 篇文献，可先简述本次组会调研动机与整体脉络。`,
    );
  }

  // =========================================================================
  // Slide 2+: Literature Overview & Agenda
  // =========================================================================
  const ovPages = overviewChunks.length > 0 ? overviewChunks : [[]];
  ovPages.forEach((chunk, ovIdx) => {
    slideIdx += 1;
    const slide = pptx.addSlide();
    const titleText =
      plan.language === 'en'
        ? `Literature Overview & Agenda${ovPages.length > 1 ? ` (${ovIdx + 1}/${ovPages.length})` : ''}`
        : `汇报主线与入选文献总览${ovPages.length > 1 ? ` (${ovIdx + 1}/${ovPages.length})` : ''}`;
    addStandardChrome(
      slide,
      titleText,
      'OVERVIEW',
      plan.language === 'en' ? `${plan.papers.length} Selected Papers` : `共入选 ${plan.papers.length} 篇文献`,
      '',
    );
    previews.push({
      index: slideIdx,
      title: titleText,
      kind: 'overview',
      meta: `${chunk.length} 篇文献目录`,
    });

    // Left executive summary column
    slide.addShape(pptx.ShapeType.roundRect, {
      x: MARGIN_X,
      y: 1.08,
      w: 4.05,
      h: 5.76,
      rectRadius: 0.1,
      fill: { color: palette.cardBg },
      line: { color: palette.border, width: 1 },
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: MARGIN_X,
      y: 1.08,
      w: 4.05,
      h: 0.08,
      fill: { color: palette.accent },
      line: { type: 'none' },
    });
    slide.addText(plan.language === 'en' ? 'Executive Summary' : '核心汇报主线', {
      x: MARGIN_X + 0.22,
      y: 1.28,
      w: 3.6,
      h: 0.4,
      fontFace: fontMain,
      fontSize: 15,
      bold: true,
      color: palette.isDark ? palette.accent : palette.primary,
      margin: 0,
    });

    plan.executiveSummary.slice(0, 4).forEach((line, i) => {
      const itemY = 1.85 + i * 1.18;
      slide.addShape(pptx.ShapeType.ellipse, {
        x: MARGIN_X + 0.22,
        y: itemY + 0.07,
        w: 0.24,
        h: 0.24,
        fill: { color: palette.accent },
        line: { type: 'none' },
      });
      slide.addText(String(i + 1), {
        x: MARGIN_X + 0.22,
        y: itemY + 0.07,
        w: 0.24,
        h: 0.24,
        fontFace: fontLatin,
        fontSize: 10,
        bold: true,
        color: 'FFFFFF',
        align: 'center',
        valign: 'middle',
        margin: 0,
      });
      slide.addText(line, {
        x: MARGIN_X + 0.56,
        y: itemY,
        w: 3.28,
        h: 1.05,
        fontFace: fontMain,
        fontSize: 11.5,
        color: palette.text,
        valign: 'top',
        margin: 0,
      });
    });

    // Right paper index cards
    const rightX = MARGIN_X + 4.3;
    const rightW = CONTENT_W - 4.3;
    const cardGap = 0.14;
    const cardH = Math.min(0.95, (5.76 - cardGap * Math.max(0, chunk.length - 1)) / Math.max(1, chunk.length));

    chunk.forEach((p, idx) => {
      const y = 1.08 + idx * (cardH + cardGap);
      slide.addShape(pptx.ShapeType.roundRect, {
        x: rightX,
        y,
        w: rightW,
        h: cardH,
        rectRadius: 0.08,
        fill: { color: palette.cardBg },
        line: { color: palette.border, width: 1 },
      });
      slide.addShape(pptx.ShapeType.roundRect, {
        x: rightX + 0.14,
        y: y + Math.max(0.12, (cardH - 0.44) / 2),
        w: 0.52,
        h: 0.44,
        rectRadius: 0.08,
        fill: { color: palette.badgeBg },
        line: { type: 'none' },
      });
      slide.addText(`0${p.paperIndex}`.slice(-2), {
        x: rightX + 0.14,
        y: y + Math.max(0.12, (cardH - 0.44) / 2),
        w: 0.52,
        h: 0.44,
        fontFace: fontLatin,
        fontSize: 13,
        bold: true,
        color: palette.badgeText,
        align: 'center',
        valign: 'middle',
        margin: 0,
      });

      slide.addText(condenseText(p.title, 72), {
        x: rightX + 0.8,
        y: y + 0.08,
        w: rightW - 2.05,
        h: cardH * 0.54,
        fontFace: fontMain,
        fontSize: 12,
        bold: true,
        color: palette.text,
        valign: 'middle',
        margin: 0,
      });
      slide.addText(condenseText(p.citationLine, 64), {
        x: rightX + 0.8,
        y: y + cardH * 0.56,
        w: rightW - 2.05,
        h: cardH * 0.36,
        fontFace: fontMain,
        fontSize: 10,
        color: palette.muted,
        valign: 'middle',
        margin: 0,
      });

      // Highlight count chip on far right
      slide.addShape(pptx.ShapeType.roundRect, {
        x: rightX + rightW - 1.12,
        y: y + Math.max(0.14, (cardH - 0.34) / 2),
        w: 0.96,
        h: 0.34,
        rectRadius: 0.15,
        fill: { color: palette.surface },
        line: { color: palette.border, width: 0.75 },
      });
      slide.addText(`${p.bullets.length} ${plan.language === 'en' ? 'pts' : '条重点'}`, {
        x: rightX + rightW - 1.12,
        y: y + Math.max(0.14, (cardH - 0.34) / 2),
        w: 0.96,
        h: 0.34,
        fontFace: fontMain,
        fontSize: 9.5,
        bold: true,
        color: palette.accent,
        align: 'center',
        valign: 'middle',
        margin: 0,
      });
    });

    slide.addNotes(
      `【总览页演讲提示】\n` +
        plan.executiveSummary.map((s, i) => `${i + 1}. ${s}`).join('\n'),
    );
  });

  // =========================================================================
  // Slide 3..K: Per-Paper Deep-Dive Slides
  // =========================================================================
  for (const spec of paperSlideSpecs) {
    slideIdx += 1;
    const slide = pptx.addSlide();
    const { paper, bullets, partIdx, partTotal } = spec;
    const badge = `P${String(paper.paperIndex).padStart(2, '0')}`;
    const partSuffix = partTotal > 1 ? ` (${partIdx}/${partTotal})` : '';
    const slideTitle = `${paper.shortTitle}${partSuffix}`;

    addStandardChrome(
      slide,
      slideTitle,
      badge,
      paper.citationLine,
      paper.doi ? `DOI: ${paper.doi}` : paper.citationLine,
    );
    previews.push({
      index: slideIdx,
      title: slideTitle,
      kind: 'paper',
      meta: `${bullets.length} 条划重点 · ${paper.citationLine}`,
    });

    // Core Takeaway Banner + Metric Pills
    const bannerY = 1.02;
    const bannerH = 0.84;
    const hasMetrics = paper.keyMetrics.length > 0 && partIdx === 1;
    const takeawayW = hasMetrics ? 8.35 : CONTENT_W;

    slide.addShape(pptx.ShapeType.roundRect, {
      x: MARGIN_X,
      y: bannerY,
      w: takeawayW,
      h: bannerH,
      rectRadius: 0.08,
      fill: { color: palette.surface },
      line: { color: palette.border, width: 1 },
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: MARGIN_X,
      y: bannerY,
      w: 0.1,
      h: bannerH,
      fill: { color: palette.highlight },
      line: { type: 'none' },
    });
    const takeawayPrefix = plan.language === 'en' ? 'Core Takeaway: ' : '核心要点：';
    slide.addText(
      [
        { text: takeawayPrefix, options: { bold: true, color: palette.highlight } },
        { text: paper.coreTakeaway, options: { color: palette.text } },
      ],
      {
        x: MARGIN_X + 0.22,
        y: bannerY + 0.08,
        w: takeawayW - 0.34,
        h: bannerH - 0.16,
        fontFace: fontMain,
        fontSize: 12,
        valign: 'middle',
        margin: 0,
      },
    );

    if (hasMetrics) {
      const mStartX = MARGIN_X + takeawayW + 0.18;
      const mBoxW = CONTENT_W - takeawayW - 0.18;
      const metricsToShow = paper.keyMetrics.slice(0, 4);
      const cols = metricsToShow.length === 1 ? 1 : 2;
      const rows = Math.ceil(metricsToShow.length / cols);
      const pillGap = 0.08;
      const pillW = (mBoxW - pillGap * (cols - 1)) / cols;
      const pillH = (bannerH - pillGap * (rows - 1)) / rows;

      metricsToShow.forEach((mVal, mIdx) => {
        const col = mIdx % cols;
        const row = Math.floor(mIdx / cols);
        const px = mStartX + col * (pillW + pillGap);
        const py = bannerY + row * (pillH + pillGap);
        slide.addShape(pptx.ShapeType.roundRect, {
          x: px,
          y: py,
          w: pillW,
          h: pillH,
          rectRadius: 0.08,
          fill: { color: palette.cardBg },
          line: { color: palette.accent, width: 1 },
        });
        slide.addText(mVal, {
          x: px + 0.04,
          y: py,
          w: pillW - 0.08,
          h: pillH,
          fontFace: fontLatin,
          fontSize: rows === 1 ? 12.5 : 10.5,
          bold: true,
          color: palette.accent,
          align: 'center',
          valign: 'middle',
          margin: 0,
        });
      });
    }

    // Highlight Cards Grid (adaptive layout: 1, 2, or 2x2 grid)
    const gridY = 2.04;
    const gridH = 4.86;
    const gapX = 0.25;
    const gapY = 0.22;

    const count = bullets.length;
    const useTwoRows = count > 2;
    const cols = count === 1 ? 1 : 2;
    const cardW = (CONTENT_W - gapX * (cols - 1)) / cols;
    const cardH = useTwoRows ? (gridH - gapY) / 2 : gridH;

    bullets.forEach((b, bIdx) => {
      const col = bIdx % cols;
      const row = Math.floor(bIdx / cols);
      const isLastOddInGrid = count === 3 && bIdx === 2;
      const cx = MARGIN_X + col * (cardW + gapX);
      const cy = gridY + row * (cardH + gapY);
      const cw = isLastOddInGrid ? CONTENT_W : cardW;

      const sem = COLOR_SEMANTICS[b.color] || COLOR_SEMANTICS.yellow;

      // Elevated Card container
      slide.addShape(pptx.ShapeType.roundRect, {
        x: cx,
        y: cy,
        w: cw,
        h: cardH,
        rectRadius: 0.1,
        fill: { color: palette.cardBg },
        line: { color: palette.border, width: 1 },
      });
      // Left semantic color bar
      slide.addShape(pptx.ShapeType.rect, {
        x: cx,
        y: cy + 0.14,
        w: 0.08,
        h: cardH - 0.28,
        fill: { color: sem.hex },
        line: { type: 'none' },
      });

      // Category tag pill
      const tagPillW = Math.min(2.1, Math.max(1.15, b.tag.length * 0.16 + 0.4));
      slide.addShape(pptx.ShapeType.roundRect, {
        x: cx + 0.22,
        y: cy + 0.16,
        w: tagPillW,
        h: 0.3,
        rectRadius: 0.12,
        fill: { color: palette.isDark ? palette.surface : sem.softHex },
        line: { color: sem.hex, width: 0.5 },
      });
      slide.addText(b.tag, {
        x: cx + 0.22,
        y: cy + 0.16,
        w: tagPillW,
        h: 0.3,
        fontFace: fontMain,
        fontSize: 9.5,
        bold: true,
        color: sem.hex,
        align: 'center',
        valign: 'middle',
        margin: 0,
      });

      // Page number badge on top-right of card
      if (b.pageNum) {
        slide.addText(`P.${b.pageNum}`, {
          x: cx + cw - 0.85,
          y: cy + 0.16,
          w: 0.68,
          h: 0.3,
          fontFace: fontLatin,
          fontSize: 9.5,
          bold: true,
          color: palette.muted,
          align: 'right',
          valign: 'middle',
          margin: 0,
        });
      }

      // Main headline text
      const hasDetail = Boolean(b.detail);
      const hasComment = Boolean(b.comment);
      const bodyTop = cy + 0.56;
      const commentReserve = hasComment ? 0.52 : 0;
      const availBodyH = cardH - 0.68 - commentReserve;
      const headlineH = hasDetail ? availBodyH * 0.54 : availBodyH;

      slide.addText(b.headline, {
        x: cx + 0.22,
        y: bodyTop,
        w: cw - 0.38,
        h: Math.max(0.55, headlineH),
        fontFace: fontMain,
        fontSize: useTwoRows ? 12.5 : 14.5,
        bold: hasDetail,
        color: palette.text,
        valign: 'top',
        margin: 0,
      });

      // Secondary bilingual / English quote snippet
      if (hasDetail && b.detail) {
        slide.addText(`“${b.detail}”`, {
          x: cx + 0.22,
          y: bodyTop + headlineH + 0.04,
          w: cw - 0.38,
          h: Math.max(0.42, availBodyH - headlineH - 0.06),
          fontFace: fontLatin,
          fontSize: useTwoRows ? 10 : 11.5,
          italic: true,
          color: palette.muted,
          valign: 'top',
          margin: 0,
        });
      }

      // Optional personal annotation footer inside card
      if (hasComment && b.comment) {
        const commY = cy + cardH - 0.48;
        slide.addShape(pptx.ShapeType.roundRect, {
          x: cx + 0.22,
          y: commY,
          w: cw - 0.38,
          h: 0.36,
          rectRadius: 0.06,
          fill: { color: palette.surface },
          line: { type: 'none' },
        });
        slide.addText(`💡 ${b.comment}`, {
          x: cx + 0.3,
          y: commY,
          w: cw - 0.54,
          h: 0.36,
          fontFace: fontMain,
          fontSize: 9.5,
          color: palette.accent,
          valign: 'middle',
          margin: 0,
        });
      }
    });

    slide.addNotes(paper.speakerNotes);
  }

  // =========================================================================
  // Cross-Paper Comparison Matrix Slide(s)
  // =========================================================================
  comparisonChunks.forEach((rowsChunk, cIdx) => {
    slideIdx += 1;
    const slide = pptx.addSlide();
    const titleText =
      plan.language === 'en'
        ? `Cross-Paper Comparative Matrix${comparisonChunks.length > 1 ? ` (${cIdx + 1}/${comparisonChunks.length})` : ''}`
        : `多篇文献横向对比矩阵${comparisonChunks.length > 1 ? ` (${cIdx + 1}/${comparisonChunks.length})` : ''}`;
    addStandardChrome(
      slide,
      titleText,
      'COMPARE',
      `${plan.comparisonRows.length} ${plan.language === 'en' ? 'Studies Compared' : '篇文献横向对比'}`,
      '',
    );
    previews.push({
      index: slideIdx,
      title: titleText,
      kind: 'comparison',
      meta: `${rowsChunk.length} 篇对比`,
    });

    const headers =
      plan.language === 'en'
        ? ['Paper', 'Research Focus', 'Strategy / Method', 'Key Findings & Metrics', 'Limitations / Insights']
        : ['文献', '研究焦点', '核心策略 / 方法', '关键发现与指标', '局限 / 个人思考'];

    const tableRows: PptxGenJS.TableRow[] = [
      headers.map((text) => ({
        text,
        options: {
          bold: true,
          fontFace: fontMain,
          fontSize: 11.5,
          color: 'FFFFFF',
          fill: { color: palette.primary },
          align: 'left' as const,
          valign: 'middle' as const,
          margin: [6, 8, 6, 8] as [number, number, number, number],
        },
      })),
    ];

    rowsChunk.forEach((r, rIdx) => {
      const rowBg = rIdx % 2 === 1 ? palette.tableAltBg : palette.cardBg;
      const cells = [
        { text: r.paperLabel, bold: true, color: palette.isDark ? palette.accent : palette.primary },
        { text: r.focus, bold: false, color: palette.text },
        { text: r.methodOrStrategy, bold: false, color: palette.text },
        { text: r.keyResults, bold: true, color: palette.accent },
        { text: r.limitationsOrInsights, bold: false, color: palette.muted },
      ];
      tableRows.push(
        cells.map((c) => ({
          text: c.text,
          options: {
            bold: c.bold,
            fontFace: fontMain,
            fontSize: 10.5,
            color: c.color,
            fill: { color: rowBg },
            align: 'left' as const,
            valign: 'top' as const,
            margin: [6, 7, 6, 7] as [number, number, number, number],
          },
        })),
      );
    });

    slide.addTable(tableRows, {
      x: MARGIN_X,
      y: 1.12,
      w: CONTENT_W,
      colW: [2.1, 2.2, 2.7, 2.85, 2.383],
      rowH: [0.54, ...rowsChunk.map(() => Math.min(1.25, 5.1 / Math.max(1, rowsChunk.length)))],
      border: { type: 'solid', color: palette.border, pt: 0.75 },
      autoPage: false,
    });

    slide.addNotes(
      '【横向对比页演讲提示】\n可按行对比不同文献在研究策略、核心性能指标与实验局限性上的异同，引出课题组可借鉴的突破口。',
    );
  });

  // =========================================================================
  // Synthesis & Group Meeting Discussion Slide
  // =========================================================================
  {
    slideIdx += 1;
    const slide = pptx.addSlide();
    const titleText =
      plan.language === 'en' ? 'Key Synthesis & Group Discussion' : '综合总结、启发与组会讨论';
    addStandardChrome(
      slide,
      titleText,
      'Q & A',
      plan.language === 'en' ? 'Takeaways & Next Steps' : '总结启发 · 讨论互动',
      '',
    );
    previews.push({
      index: slideIdx,
      title: titleText,
      kind: 'synthesis',
      meta: `${plan.synthesisInsights.length} 条总结 · ${plan.discussionQuestions.length} 个讨论题`,
    });

    const colW = (CONTENT_W - 0.28) / 2;

    // Left Column: Key Synthesis Takeaways
    slide.addShape(pptx.ShapeType.roundRect, {
      x: MARGIN_X,
      y: 1.1,
      w: colW,
      h: 5.75,
      rectRadius: 0.12,
      fill: { color: palette.cardBg },
      line: { color: palette.border, width: 1 },
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: MARGIN_X,
      y: 1.1,
      w: colW,
      h: 0.08,
      fill: { color: palette.accent },
      line: { type: 'none' },
    });
    slide.addText(plan.language === 'en' ? 'Core Takeaways & Insights' : '核心总结与科研启发', {
      x: MARGIN_X + 0.26,
      y: 1.32,
      w: colW - 0.5,
      h: 0.42,
      fontFace: fontMain,
      fontSize: 16,
      bold: true,
      color: palette.isDark ? palette.accent : palette.primary,
      margin: 0,
    });

    const insights = plan.synthesisInsights.slice(0, 5);
    const insStep = Math.min(0.98, 4.85 / Math.max(1, insights.length));
    insights.forEach((txt, i) => {
      const y = 1.9 + i * insStep;
      slide.addShape(pptx.ShapeType.roundRect, {
        x: MARGIN_X + 0.26,
        y: y + 0.04,
        w: 0.36,
        h: 0.32,
        rectRadius: 0.08,
        fill: { color: palette.badgeBg },
        line: { type: 'none' },
      });
      slide.addText(`0${i + 1}`, {
        x: MARGIN_X + 0.26,
        y: y + 0.04,
        w: 0.36,
        h: 0.32,
        fontFace: fontLatin,
        fontSize: 10.5,
        bold: true,
        color: palette.badgeText,
        align: 'center',
        valign: 'middle',
        margin: 0,
      });
      slide.addText(txt, {
        x: MARGIN_X + 0.74,
        y,
        w: colW - 0.98,
        h: insStep - 0.08,
        fontFace: fontMain,
        fontSize: 12,
        color: palette.text,
        valign: 'top',
        margin: 0,
      });
    });

    // Right Column: Open Discussion Questions
    const rightX = MARGIN_X + colW + 0.28;
    slide.addShape(pptx.ShapeType.roundRect, {
      x: rightX,
      y: 1.1,
      w: colW,
      h: 5.75,
      rectRadius: 0.12,
      fill: { color: palette.cardBg },
      line: { color: palette.border, width: 1 },
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: rightX,
      y: 1.1,
      w: colW,
      h: 0.08,
      fill: { color: palette.highlight },
      line: { type: 'none' },
    });
    slide.addText(plan.language === 'en' ? 'Group Discussion & Next Steps' : '组会讨论问题与下一步计划', {
      x: rightX + 0.26,
      y: 1.32,
      w: colW - 0.5,
      h: 0.42,
      fontFace: fontMain,
      fontSize: 16,
      bold: true,
      color: palette.highlight,
      margin: 0,
    });

    const questions = plan.discussionQuestions.slice(0, 4);
    const qStep = Math.min(1.16, 4.85 / Math.max(1, questions.length));
    questions.forEach((q, i) => {
      const y = 1.9 + i * qStep;
      slide.addShape(pptx.ShapeType.roundRect, {
        x: rightX + 0.24,
        y,
        w: colW - 0.48,
        h: qStep - 0.14,
        rectRadius: 0.08,
        fill: { color: palette.surface },
        line: { color: palette.border, width: 0.75 },
      });
      slide.addText(`Q${i + 1}`, {
        x: rightX + 0.36,
        y: y + 0.12,
        w: 0.42,
        h: 0.3,
        fontFace: fontLatin,
        fontSize: 11.5,
        bold: true,
        color: palette.highlight,
        margin: 0,
      });
      slide.addText(q, {
        x: rightX + 0.82,
        y: y + 0.1,
        w: colW - 1.18,
        h: qStep - 0.3,
        fontFace: fontMain,
        fontSize: 11.5,
        color: palette.text,
        valign: 'top',
        margin: 0,
      });
    });

    slide.addNotes(
      '【讨论互动页】\n总结要点：\n' +
        insights.map((x, i) => `${i + 1}. ${x}`).join('\n') +
        '\n\n讨论问题：\n' +
        questions.map((x, i) => `Q${i + 1}: ${x}`).join('\n'),
    );
  }

  // =========================================================================
  // References Slide(s)
  // =========================================================================
  const finalRefChunks = refChunks.length > 0 ? refChunks : [[]];
  finalRefChunks.forEach((chunk, rIdx) => {
    slideIdx += 1;
    const slide = pptx.addSlide();
    const titleText =
      plan.language === 'en'
        ? `References${finalRefChunks.length > 1 ? ` (${rIdx + 1}/${finalRefChunks.length})` : ''}`
        : `参考文献 (References)${finalRefChunks.length > 1 ? ` (${rIdx + 1}/${finalRefChunks.length})` : ''}`;
    addStandardChrome(
      slide,
      titleText,
      'REFS',
      plan.language === 'en' ? 'Thank You · Q&A' : '感谢聆听 · 欢迎指正',
      '',
    );
    previews.push({
      index: slideIdx,
      title: titleText,
      kind: 'references',
      meta: `${chunk.length} 条引用`,
    });

    slide.addShape(pptx.ShapeType.roundRect, {
      x: MARGIN_X,
      y: 1.12,
      w: CONTENT_W,
      h: 5.7,
      rectRadius: 0.12,
      fill: { color: palette.cardBg },
      line: { color: palette.border, width: 1 },
    });

    const refBody =
      chunk.length > 0
        ? chunk.map((r) => ({
            text: `${r}\n`,
            options: {
              fontFace: fontMain,
              fontSize: 11,
              color: palette.text,
              paraSpaceAfter: 9,
            },
          }))
        : [
            {
              text: plan.language === 'en' ? 'No formal references recorded.' : '暂无参考文献条目。',
              options: { fontFace: fontMain, fontSize: 12, color: palette.muted },
            },
          ];

    slide.addText(refBody, {
      x: MARGIN_X + 0.3,
      y: 1.32,
      w: CONTENT_W - 0.6,
      h: 5.3,
      valign: 'top',
      margin: 0,
    });

    slide.addNotes('参考文献列表，源自本地 Zotero 元数据及已打开的 PDF 文件信息。');
  });

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  await pptx.writeFile({ fileName: outputPath, compression: true });

  return {
    savedPath: outputPath,
    slideCount: slideIdx,
    slides: previews,
  };
}
