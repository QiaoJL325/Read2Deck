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
  PaperVisualImage,
  PptThemeId,
  ReportLanguage,
  StudioHighlightItem,
  StudioPaperSummary,
  StudioReferenceEntry,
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
    hex: 'B45309',
    softHex: 'FEF3C7',
  },
  blue: {
    category: 'method',
    zhLabel: '方法机制',
    enLabel: 'Method / Mechanism',
    hex: '0E7490',
    softHex: 'E0F2FE',
  },
  green: {
    category: 'data',
    zhLabel: '关键数据',
    enLabel: 'Key Data',
    hex: '15803D',
    softHex: 'DCFCE7',
  },
  pink: {
    category: 'question',
    zhLabel: '局限思考',
    enLabel: 'Limitation / Q&A',
    hex: 'BE123C',
    softHex: 'FFE4E6',
  },
  purple: {
    category: 'background',
    zhLabel: '背景启发',
    enLabel: 'Context / Insight',
    hex: '6D28D9',
    softHex: 'EDE9FE',
  },
};

export interface ThemePalette {
  id: PptThemeId;
  name: string;
  isDark: boolean;
  coverIsLight: boolean;
  bg: string;
  coverBg: string;
  coverPanelBg: string;
  coverText: string;
  coverMuted: string;
  primary: string;
  accent: string;
  accentBright: string;
  highlight: string;
  surface: string;
  surfaceAlt: string;
  cardBg: string;
  border: string;
  text: string;
  muted: string;
  badgeBg: string;
  badgeText: string;
  tableAltBg: string;
}

export const PPT_THEMES: Record<PptThemeId, ThemePalette> = {
  norman_editorial: {
    id: 'norman_editorial',
    name: '学术青墨 (Norman 风)',
    isDark: false,
    coverIsLight: true,
    bg: 'F8FAFC',
    coverBg: 'F5F8FA',
    coverPanelBg: 'EBF2F5',
    coverText: '172B4D',
    coverMuted: '52657A',
    primary: '172B4D',
    accent: '087F8C',
    accentBright: '5EEAD4',
    highlight: 'C05621',
    surface: 'EEF5F7',
    surfaceAlt: 'E3EEF2',
    cardBg: 'FFFFFF',
    border: 'D5E0E8',
    text: '1E293B',
    muted: '5B6B7F',
    badgeBg: 'E1F1F3',
    badgeText: '065F69',
    tableAltBg: 'F2F7F9',
  },
  academic_navy: {
    id: 'academic_navy',
    name: '经典墨蓝',
    isDark: false,
    coverIsLight: false,
    bg: 'FAFBFD',
    coverBg: '13294B',
    coverPanelBg: '1A365F',
    coverText: 'FFFFFF',
    coverMuted: 'CBD5E1',
    primary: '13294B',
    accent: '1D4ED8',
    accentBright: '93C5FD',
    highlight: 'B45309',
    surface: 'EEF3FA',
    surfaceAlt: 'E2EBF6',
    cardBg: 'FFFFFF',
    border: 'D4DFEE',
    text: '0F172A',
    muted: '52637A',
    badgeBg: 'DBEAFE',
    badgeText: '1E3A8A',
    tableAltBg: 'F3F6FB',
  },
  nature_teal: {
    id: 'nature_teal',
    name: 'Nature 期刊青',
    isDark: false,
    coverIsLight: true,
    bg: 'F7FAF9',
    coverBg: 'F2F8F7',
    coverPanelBg: 'E4F1EF',
    coverText: '0B3C49',
    coverMuted: '4A6B72',
    primary: '0B3C49',
    accent: '0E7C7B',
    accentBright: '67E8F9',
    highlight: 'C85A32',
    surface: 'E8F3F2',
    surfaceAlt: 'DCECEB',
    cardBg: 'FFFFFF',
    border: 'CEE0DE',
    text: '102A30',
    muted: '4C6B73',
    badgeBg: 'D5EEEC',
    badgeText: '0B5351',
    tableAltBg: 'EFF7F6',
  },
  minimal_slate: {
    id: 'minimal_slate',
    name: '瑞士极简',
    isDark: false,
    coverIsLight: true,
    bg: 'FAF9F6',
    coverBg: 'F6F4EF',
    coverPanelBg: 'ECEAE2',
    coverText: '18181B',
    coverMuted: '57534E',
    primary: '18181B',
    accent: '3730A3',
    accentBright: 'A5B4FC',
    highlight: '0369A1',
    surface: 'F0EEE8',
    surfaceAlt: 'E6E3DA',
    cardBg: 'FFFFFF',
    border: 'DDDAD1',
    text: '18181B',
    muted: '57534E',
    badgeBg: 'E0E7FF',
    badgeText: '312E81',
    tableAltBg: 'F4F2EC',
  },
  dark_tech: {
    id: 'dark_tech',
    name: '暗场报告厅',
    isDark: true,
    coverIsLight: false,
    bg: '0D1526',
    coverBg: '080E1B',
    coverPanelBg: '101A2F',
    coverText: 'F8FAFC',
    coverMuted: '94A3B8',
    primary: '17253D',
    accent: '38BDF8',
    accentBright: '7DD3FC',
    highlight: 'F59E0B',
    surface: '142138',
    surfaceAlt: '1B2C4A',
    cardBg: '111C31',
    border: '273A58',
    text: 'F1F5F9',
    muted: '94A3B8',
    badgeBg: '132C4A',
    badgeText: '7DD3FC',
    tableAltBg: '111C30',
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

  const slice = normalized.slice(0, maxChars);
  const minPos = Math.floor(maxChars * 0.56);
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
 * Prevent orphaned Chinese/ASCII opening parentheses or single trailing digits on cover titles.
 */
function formatDisplayTitle(title: string): string {
  return title
    .replace(/\s+（/g, '（')
    .replace(/（\s+/g, '（')
    .replace(/\s+）/g, '）')
    .replace(/（([^（）]{1,10})）/g, (m) => m.replace(/\s+/g, '\u00A0'))
    .trim();
}

/**
 * Normalize text for semantic duplicate detection across plugin highlights & Zotero annotations.
 */
function normalizeForDedup(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .trim();
}

function isNearDuplicateText(a: string, b: string): boolean {
  const na = normalizeForDedup(a);
  const nb = normalizeForDedup(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  if (shorter.length >= 16 && longer.includes(shorter)) return true;

  // Set-vs-Set k-gram Sørensen-Dice similarity (k=2 for CJK, k=4 for Latin so common English bigrams never false-match!)
  const lenRatio = shorter.length / Math.max(1, longer.length);
  if (shorter.length >= 18 && lenRatio >= 0.45) {
    const isCjk = /[\u4e00-\u9fff]/.test(shorter);
    const k = isCjk ? 2 : 4;
    if (shorter.length >= k + 4) {
      const setA = new Set<string>();
      const setB = new Set<string>();
      for (let i = 0; i <= na.length - k; i++) setA.add(na.slice(i, i + k));
      for (let i = 0; i <= nb.length - k; i++) setB.add(nb.slice(i, i + k));
      let inter = 0;
      for (const g of setA) {
        if (setB.has(g)) inter++;
      }
      const dice = (2 * inter) / Math.max(1, setA.size + setB.size);
      if (dice >= 0.72) return true;
    }
  }
  return false;
}

/**
 * Clean partial-word PDF selection fragments cleanly (e.g., "alyptol (Eu)..." -> "…alyptol (Eu)...").
 */
function polishExcerptText(raw: string): string {
  const t = raw.replace(/\s+/g, ' ').trim();
  if (!t) return '';
  // Strip raw markdown bold/italic markers if present in Zotero comments
  const cleaned = t.replace(/\*\*(.+?)\*\*/g, '$1');
  // If an English excerpt starts with a lowercase mid-word fragment (excluding known chemical/scientific prefixes like d-, l-, p-, n-, α-, β-, in, of, to, etc.)
  if (/^[a-z]{3,}/.test(cleaned) && !/^(the|and|for|with|from|that|this|these|those|here|our|both|all|new|low|high|non|via|per|sub|bio|opt|eff|key)\b/i.test(cleaned)) {
    return `…${cleaned}`;
  }
  return cleaned;
}

/**
 * Extract salient quantitative performance/statistical metrics from highlighted passages.
 */
export function extractKeyMetrics(texts: string[], limit = 4): string[] {
  const combined = texts.join(' ; ');
  const patterns: RegExp[] = [
    /\b(?:PCE|EQE|IQE|FF|Voc|Jsc|IC50|EC50|AUC|F1|RMSE|MAE|R2|R²|T80|T90)\s*(?:of|=|:|≈|~|up to|reached|reaches)?\s*\d+(?:\.\d+)?\s*(?:%|eV|meV|V|mV|mA\s*cm[-−]?2|mA\/cm2|nM|µM|μM|mM|h|hrs|hours|K|°C)?/gi,
    /(?<!\w)\d+(?:\.\d+)?\s*(?:%|wt%|mol%|vol%|°C|cm2|cm²|mm2|mm²|nm|µm|μm|meV|eV|mV|mA\/cm2|mA\s*cm[-−]?2|kJ\/mol|kcal\/mol|MHz|GHz|nM|µM|μM|mg\/mL|hrs|hours|cycles|×|fold|h(?![a-z]))(?!\w)/gi,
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
  const authorPart =
    p.authors.length > 0
      ? p.authors.slice(0, 4).join(', ') + (p.authors.length > 4 ? ' et al.' : '')
      : p.authorShort || 'Unknown';
  const yearPart = p.year ? ` (${p.year})` : '';
  const pubPart = p.publication ? ` *${p.publication}*.` : '';
  const doiPart = p.doi ? ` https://doi.org/${p.doi}` : '';
  return `[${idx}] ${authorPart}${yearPart}. ${p.title}.${pubPart}${doiPart}`;
}

/**
 * Deduplicate highlights from plugin + Zotero annotations while preserving the richest version.
 */
function deduplicateHighlights(items: StudioHighlightItem[]): StudioHighlightItem[] {
  const result: StudioHighlightItem[] = [];
  for (const item of items) {
    // Strip comment if it duplicates translatedText or cleanedText (common in Zotero translation plugins)
    let cleanComment = item.comment?.trim() || undefined;
    if (
      cleanComment &&
      (isNearDuplicateText(cleanComment, item.translatedText) || isNearDuplicateText(cleanComment, item.cleanedText))
    ) {
      cleanComment = undefined;
    }

    const candidate: StudioHighlightItem = {
      ...item,
      comment: cleanComment,
    };

    const dupIdx = result.findIndex((existing) => {
      const sameOrig = isNearDuplicateText(existing.cleanedText, candidate.cleanedText);
      const sameTrans =
        Boolean(existing.translatedText && candidate.translatedText) &&
        isNearDuplicateText(existing.translatedText, candidate.translatedText);
      const crossMatch =
        (Boolean(existing.translatedText) && isNearDuplicateText(existing.translatedText, candidate.cleanedText)) ||
        (Boolean(candidate.translatedText) && isNearDuplicateText(candidate.translatedText, existing.cleanedText));
      return sameOrig || sameTrans || crossMatch;
    });

    if (dupIdx < 0) {
      result.push(candidate);
    } else {
      // Keep the richer highlight (prefer plugin highlight, translated text, longer text, or distinct comment)
      const prev = result[dupIdx];
      const score = (h: StudioHighlightItem) =>
        (h.source === 'plugin' ? 4 : 0) +
        (h.translatedText ? 3 : 0) +
        (h.comment ? 2 : 0) +
        Math.min(2, (h.cleanedText.length + h.translatedText.length) / 200);
      if (score(candidate) > score(prev)) {
        result[dupIdx] = {
          ...candidate,
          translatedText: candidate.translatedText || prev.translatedText,
          comment: candidate.comment || prev.comment,
        };
      } else {
        result[dupIdx] = {
          ...prev,
          translatedText: prev.translatedText || candidate.translatedText,
          comment: prev.comment || candidate.comment,
        };
      }
    }
  }
  return result;
}

/**
 * Gather all multi-paper highlight bundles from plugin storage + optional open tabs + Zotero annotations + added Studio references.
 */
export function collectStudioPapers(
  store: ReaderStore,
  zotero: ZoteroService,
  settings: TranslatorSettings,
  options: {
    extraPaths?: string[];
    extraReferencePaths?: string[];
    extraZoteroKeys?: string[];
    includeZoteroAnnotatedPapers?: boolean;
    includeStoredReferences?: boolean;
    studioResetAt?: number;
  } = {},
): StudioPaperSummary[] {
  const byDocId = new Map<string, StudioPaperSummary>();
  const studioResetAt = options.studioResetAt ?? store.getStudioResetAt();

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
      updatedAt?: number;
      zoteroAnnotationKey?: string;
    }>;
    zItemOverride?: ZoteroItemDetail | null;
    refMeta?: Partial<StudioReferenceEntry> | null;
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

    const items: StudioHighlightItem[] = params.pluginHighlights.map((h) => {
      const ts = h.updatedAt || h.createdAt || params.updatedAt;
      return {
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
        isHistorical: studioResetAt > 0 && ts < studioResetAt ? true : undefined,
      };
    });

    let zAnnCount = 0;
    if (zItem?.annotations?.length) {
      for (const ann of zItem.annotations) {
        if (syncedAnnKeys.has(ann.key)) continue;
        const orig = (ann.text || '').trim();
        const comm = (ann.comment || '').trim();
        if (!orig && !comm) continue;
        const color = mapHexToHighlightColor(ann.color);
        zAnnCount += 1;
        // If Zotero comment contains CJK while orig is English, treat comment as translation (not duplicate note!)
        const commIsTranslation = Boolean(orig && comm && /[\u4e00-\u9fff]/.test(comm) && !/[\u4e00-\u9fff]/.test(orig));
        items.push({
          id: `zann_${ann.key}`,
          source: 'zotero',
          pageNum: Math.max(1, (ann.pageIndex ?? 0) + 1),
          originalText: orig || comm,
          cleanedText: orig || comm,
          translatedText: commIsTranslation ? comm : '',
          color,
          category: COLOR_SEMANTICS[color].category,
          comment: comm && !commIsTranslation && orig ? comm : undefined,
          createdAt: Date.parse(ann.dateModified || '') || params.updatedAt,
        });
      }
    }

    items.sort((a, b) => a.pageNum - b.pageNum || a.createdAt - b.createdAt);
    const dedupedItems = deduplicateHighlights(items);
    const visuals = params.docId ? (store.loadPaperVisuals(params.docId) ?? undefined) : undefined;
    const refMeta = params.refMeta ?? null;

    const zNoteSnippet = zItem?.notes?.length
      ? condenseText(
          zItem.notes
            .filter((n) => !/^\[文献划词翻译笔记\]/.test((n.title || '').trim()) && !/^\[文献划词翻译笔记\]/.test((n.plainText || '').trim()))
            .map((n) => (n.plainText || '').replace(/\s+/g, ' ').trim())
            .filter(Boolean)
            .join(' | '),
          900,
        ) || undefined
      : undefined;

    const fallbackFileTitle = params.fileName ? params.fileName.replace(/\.pdf$/i, '') : 'Untitled Reference';

    const pluginItems = dedupedItems.filter((h) => h.source === 'plugin');
    const currentSessionHighlightCount = pluginItems.filter((h) => !h.isHistorical).length;
    const historicalHighlightCount = pluginItems.filter((h) => Boolean(h.isHistorical)).length;
    const isHistoricalOnly = !refMeta && pluginItems.length > 0 && currentSessionHighlightCount === 0;

    return {
      docId: params.docId,
      sourcePath: params.sourcePath,
      fileName: params.fileName,
      title: zItem?.title || refMeta?.extractedTitle || fallbackFileTitle,
      authors: zItem?.authors ?? [],
      authorShort: zItem?.authorShort || '',
      year: zItem?.year || refMeta?.extractedYear || '',
      publication: zItem?.publication || '',
      doi: zItem?.doi || refMeta?.extractedDoi || '',
      abstract: zItem?.abstract || refMeta?.extractedAbstract || '',
      tags: zItem?.tags ?? [],
      zoteroItemKey: zItem?.key || params.zoteroItemKey,
      citations: zItem?.citations,
      updatedAt: params.updatedAt,
      pluginHighlightCount: pluginItems.length,
      currentSessionHighlightCount,
      historicalHighlightCount,
      isHistoricalOnly: isHistoricalOnly || undefined,
      zoteroAnnotationCount: dedupedItems.filter((h) => h.source === 'zotero').length || (zAnnCount > 0 ? 0 : 0),
      hasCoverVisual: Boolean(visuals?.cover),
      figureCount: visuals?.figures?.length ?? 0,
      visuals,
      isReferenceAdded: refMeta ? true : undefined,
      addedFrom: refMeta?.addedFrom,
      referenceRoleNote: refMeta?.roleNote,
      referenceExcerpt: refMeta?.extractedSnippet,
      zoteroNoteSnippet: zNoteSnippet,
      highlights: dedupedItems,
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

  // Helper to insert or enrich an explicitly added reference paper (allowed even with 0 highlights!)
  const upsertReferenceSummary = (params: {
    docId: string;
    sourcePath: string;
    fileName: string;
    zoteroItemKey?: string;
    zItemOverride?: ZoteroItemDetail | null;
    refMeta: Partial<StudioReferenceEntry>;
    updatedAt: number;
  }) => {
    const existing = byDocId.get(params.docId);
    if (existing) {
      byDocId.set(params.docId, {
        ...existing,
        isReferenceAdded: true,
        isHistoricalOnly: undefined,
        addedFrom: params.refMeta.addedFrom ?? existing.addedFrom,
        referenceRoleNote: params.refMeta.roleNote ?? existing.referenceRoleNote,
        referenceExcerpt: params.refMeta.extractedSnippet ?? existing.referenceExcerpt,
        abstract: existing.abstract || params.refMeta.extractedAbstract || '',
        doi: existing.doi || params.refMeta.extractedDoi || '',
        year: existing.year || params.refMeta.extractedYear || '',
        title:
          existing.title && existing.title !== existing.fileName.replace(/\.pdf$/i, '')
            ? existing.title
            : params.refMeta.extractedTitle || existing.title,
      });
      return;
    }

    const hlFile = params.sourcePath ? store.loadHighlights(params.docId) : null;
    const summary = buildFromSource({
      docId: params.docId,
      sourcePath: params.sourcePath,
      fileName: params.fileName,
      zoteroItemKey: params.zoteroItemKey || hlFile?.zoteroItemKey,
      updatedAt: params.updatedAt,
      pluginHighlights: hlFile?.highlights ?? [],
      zItemOverride: params.zItemOverride,
      refMeta: params.refMeta,
    });
    byDocId.set(summary.docId, summary);
  };

  // 4. Persisted Studio reference papers added by the user from Zotero or Desktop/local files
  if (options.includeStoredReferences !== false) {
    for (const ref of store.listStudioReferences()) {
      let resolvedPath = ref.sourcePath && fs.existsSync(ref.sourcePath) ? path.resolve(ref.sourcePath) : '';
      let zDetail: ZoteroItemDetail | null = null;
      if (ref.zoteroItemKey) {
        try {
          zDetail = zotero.getItemDetail(settings, ref.zoteroItemKey);
          if (!resolvedPath && zDetail?.pdfAttachment?.resolvedPath && fs.existsSync(zDetail.pdfAttachment.resolvedPath)) {
            resolvedPath = path.resolve(zDetail.pdfAttachment.resolvedPath);
          }
        } catch {
          zDetail = null;
        }
      }
      if (!resolvedPath && !zDetail) continue;
      const docId = ref.docId || (resolvedPath ? computeDocId(resolvedPath) : `zref_${zDetail!.key.toUpperCase()}`);
      upsertReferenceSummary({
        docId,
        sourcePath: resolvedPath,
        fileName: ref.fileName || (resolvedPath ? path.basename(resolvedPath) : `${zDetail?.title || docId}.pdf`),
        zoteroItemKey: zDetail?.key || ref.zoteroItemKey,
        zItemOverride: zDetail,
        refMeta: ref,
        updatedAt: ref.updatedAt || ref.addedAt || Date.now(),
      });
    }
  }

  // 5. Explicit reference paths (e.g. from translator_generate_meeting_ppt paths[]) — allowed even with 0 highlights
  for (const rawPath of options.extraReferencePaths ?? []) {
    if (!rawPath) continue;
    const absPath = path.resolve(rawPath);
    if (!fs.existsSync(absPath)) continue;
    const docId = computeDocId(absPath);
    upsertReferenceSummary({
      docId,
      sourcePath: absPath,
      fileName: path.basename(absPath),
      refMeta: { addedFrom: 'local' },
      updatedAt: Date.now(),
    });
  }

  // 6. Explicit Zotero keys (e.g. from translator_generate_meeting_ppt zoteroKeys[]) — allowed even with 0 highlights / no PDF
  for (const rawKey of options.extraZoteroKeys ?? []) {
    const key = rawKey?.trim().toUpperCase();
    if (!key) continue;
    try {
      const detail = zotero.getItemDetail(settings, key);
      if (!detail) continue;
      const pdfPath =
        detail.pdfAttachment?.resolvedPath && fs.existsSync(detail.pdfAttachment.resolvedPath)
          ? path.resolve(detail.pdfAttachment.resolvedPath)
          : '';
      const docId = pdfPath ? computeDocId(pdfPath) : `zref_${detail.key.toUpperCase()}`;
      upsertReferenceSummary({
        docId,
        sourcePath: pdfPath,
        fileName: detail.pdfAttachment?.fileName || (pdfPath ? path.basename(pdfPath) : `${detail.title}.pdf`),
        zoteroItemKey: detail.key,
        zItemOverride: detail,
        refMeta: { addedFrom: 'zotero' },
        updatedAt: Date.parse(detail.dateModified || '') || Date.now(),
      });
    } catch {
      // skip invalid key
    }
  }

  // Merge duplicate paper entries that resolve to the same Zotero item (e.g., uploaded copy + Zotero storage copy)
  const mergedByIdentity = new Map<string, StudioPaperSummary>();
  for (const paper of byDocId.values()) {
    const idKey = paper.zoteroItemKey
      ? `z:${paper.zoteroItemKey.toUpperCase()}`
      : `d:${paper.docId}`;
    const existing = mergedByIdentity.get(idKey);
    if (!existing) {
      mergedByIdentity.set(idKey, paper);
    } else {
      const combined = deduplicateHighlights([...existing.highlights, ...paper.highlights]).sort(
        (a, b) => a.pageNum - b.pageNum || a.createdAt - b.createdAt,
      );
      const existingHasPdf = Boolean(existing.sourcePath && fs.existsSync(existing.sourcePath));
      const newHasPdf = Boolean(paper.sourcePath && fs.existsSync(paper.sourcePath));
      const preferNewSource = !existingHasPdf && newHasPdf;
      const bestVisuals = existing.visuals?.cover ? existing.visuals : paper.visuals || existing.visuals;
      const combinedPlugin = combined.filter((h) => h.source === 'plugin');
      const curCount = combinedPlugin.filter((h) => !h.isHistorical).length;
      const histCount = combinedPlugin.filter((h) => Boolean(h.isHistorical)).length;
      const mergedRefAdded = Boolean(existing.isReferenceAdded || paper.isReferenceAdded);
      const mergedHistoricalOnly = !mergedRefAdded && combinedPlugin.length > 0 && curCount === 0;
      mergedByIdentity.set(idKey, {
        ...existing,
        sourcePath: preferNewSource ? paper.sourcePath : existing.sourcePath,
        fileName: preferNewSource ? paper.fileName : existing.fileName,
        abstract: existing.abstract || paper.abstract,
        doi: existing.doi || paper.doi,
        year: existing.year || paper.year,
        updatedAt: Math.max(existing.updatedAt, paper.updatedAt),
        highlights: combined,
        pluginHighlightCount: combinedPlugin.length,
        currentSessionHighlightCount: curCount,
        historicalHighlightCount: histCount,
        isHistoricalOnly: mergedHistoricalOnly || undefined,
        zoteroAnnotationCount: combined.filter((h) => h.source === 'zotero').length,
        visuals: bestVisuals,
        hasCoverVisual: Boolean(bestVisuals?.cover),
        figureCount: bestVisuals?.figures?.length ?? 0,
        isReferenceAdded: mergedRefAdded || undefined,
        addedFrom: existing.addedFrom || paper.addedFrom,
        referenceRoleNote: existing.referenceRoleNote || paper.referenceRoleNote,
        referenceExcerpt: existing.referenceExcerpt || paper.referenceExcerpt,
        zoteroNoteSnippet: existing.zoteroNoteSnippet || paper.zoteroNoteSnippet,
      });
    }
  }

  return Array.from(mergedByIdentity.values()).sort((a, b) => {
    const aCurrent = (a.currentSessionHighlightCount ?? a.pluginHighlightCount) > 0 || Boolean(a.isReferenceAdded) ? 1 : 0;
    const bCurrent = (b.currentSessionHighlightCount ?? b.pluginHighlightCount) > 0 || Boolean(b.isReferenceAdded) ? 1 : 0;
    if (bCurrent !== aCurrent) return bCurrent - aCurrent;
    const aHistOnly = a.isHistoricalOnly ? 1 : 0;
    const bHistOnly = b.isHistoricalOnly ? 1 : 0;
    if (aHistOnly !== bHistOnly) return aHistOnly - bHistOnly;
    return (
      (b.currentSessionHighlightCount ?? b.pluginHighlightCount) -
        (a.currentSessionHighlightCount ?? a.pluginHighlightCount) ||
      b.pluginHighlightCount - a.pluginHighlightCount ||
      (b.highlights.length > 0 ? 1 : 0) - (a.highlights.length > 0 ? 1 : 0) ||
      b.updatedAt - a.updatedAt
    );
  });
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
    allowNoHighlights?: boolean;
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
    allowEmpty = false,
  ): StudioPaperSummary | null => {
    const idSet = allowedIds && allowedIds.length > 0 ? new Set(allowedIds) : null;
    const filtered = p.highlights.filter((h) => {
      if (!includeZ && h.source === 'zotero') return false;
      if (colorSet && !colorSet.has(h.color)) return false;
      if (idSet && !idSet.has(h.id)) return false;
      return true;
    });
    if (filtered.length === 0) {
      if (!allowEmpty) return null;
      return {
        ...p,
        highlights: [],
        pluginHighlightCount: 0,
        zoteroAnnotationCount: 0,
      };
    }
    return {
      ...p,
      highlights: filtered,
      pluginHighlightCount: filtered.filter((h) => h.source === 'plugin').length,
      zoteroAnnotationCount: filtered.filter((h) => h.source === 'zotero').length,
    };
  };

  if (!selection || selection.length === 0) {
    return allPapers
      .map((p) => filterHighlights(p, undefined, globalIncludeZ, Boolean(p.isReferenceAdded && p.highlights.length === 0)))
      .filter((p): p is StudioPaperSummary => p !== null);
  }

  const out: StudioPaperSummary[] = [];
  const used = new Set<string>();
  for (const sel of selection) {
    const match = allPapers.find((p) => {
      if (sel.docId && p.docId === sel.docId) return true;
      if (sel.zoteroItemKey && p.zoteroItemKey?.toUpperCase() === sel.zoteroItemKey.toUpperCase()) return true;
      if (sel.sourcePath && p.sourcePath) {
        const a = path.resolve(p.sourcePath).toLowerCase();
        const b = path.resolve(sel.sourcePath).toLowerCase();
        if (a === b) return true;
      }
      return false;
    });
    if (!match || used.has(match.docId)) continue;
    const allowEmpty = Boolean(sel.allowNoHighlights || (match.isReferenceAdded && match.highlights.length === 0) || match.highlights.length === 0);
    const narrowed = filterHighlights(
      match,
      sel.highlightIds,
      sel.includeZoteroAnnotations ?? globalIncludeZ,
      allowEmpty,
    );
    if (narrowed) {
      used.add(match.docId);
      out.push(narrowed);
    }
  }
  return out;
}

/**
 * Split an academic abstract or extracted PDF digest into 1-2 crisp, non-overlapping sentences/segments.
 */
function splitDigestIntoSegments(raw: string): string[] {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const sentences = clean
    .split(/(?<=[.!?。！？])\s+(?=[A-Z\u4e00-\u9fff0-9])|(?<=[。！？])(?=[\u4e00-\u9fffA-Za-z])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 16);
  if (sentences.length <= 1) return [clean];
  if (sentences.length === 2) return sentences;
  // Combine opening background/method + closing main findings/results into 2 high-signal halves
  const mid = Math.ceil(sentences.length / 2);
  const first = sentences.slice(0, mid).join(' ');
  const second = sentences.slice(mid).join(' ');
  return [first, second].filter((s) => s.length >= 18);
}

function buildReferenceFallbackBullets(
  p: StudioPaperSummary,
  isEn: boolean,
  keyMetrics: string[],
): MeetingSlideBullet[] {
  const bullets: MeetingSlideBullet[] = [];
  const pushUnique = (b: MeetingSlideBullet) => {
    const cleanHead = b.headline.trim();
    if (!cleanHead) return;
    if (bullets.some((x) => isNearDuplicateText(x.headline, cleanHead))) return;
    bullets.push({ ...b, headline: cleanHead });
  };

  if (p.referenceRoleNote?.trim()) {
    pushUnique({
      tag: isEn ? 'Reference Role' : '参考定位',
      color: 'purple',
      headline: condenseText(p.referenceRoleNote.trim(), isEn ? 190 : 120),
    });
  }

  const primaryText = (p.abstract || p.referenceExcerpt || '').trim();
  if (primaryText) {
    const segs = splitDigestIntoSegments(primaryText);
    if (segs[0]) {
      pushUnique({
        tag: isEn ? 'Paper Scope' : '文献摘要',
        color: 'blue',
        headline: condenseText(polishExcerptText(segs[0]), isEn ? 210 : 155),
        pageNum: p.sourcePath ? 1 : undefined,
      });
    }
    if (segs[1] && bullets.length < 3) {
      const hasMetrics = /\d+(?:\.\d+)?\s*(?:%|eV|mV|V|nm|h|°C|cm)/i.test(segs[1]);
      pushUnique({
        tag: hasMetrics ? (isEn ? 'Key Findings' : '关键发现') : isEn ? 'Core Findings' : '核心结论',
        color: hasMetrics ? 'green' : 'yellow',
        headline: condenseText(polishExcerptText(segs[1]), isEn ? 210 : 155),
        pageNum: p.sourcePath ? 1 : undefined,
      });
    }
  }

  if (p.zoteroNoteSnippet?.trim() && bullets.length < 3) {
    pushUnique({
      tag: isEn ? 'Zotero Note' : 'Zotero 笔记',
      color: 'yellow',
      headline: condenseText(polishExcerptText(p.zoteroNoteSnippet), isEn ? 195 : 145),
    });
  }

  if (
    p.abstract &&
    p.referenceExcerpt?.trim() &&
    bullets.length < 3 &&
    !isNearDuplicateText(p.abstract, p.referenceExcerpt)
  ) {
    pushUnique({
      tag: isEn ? 'PDF Key Excerpt' : '正文摘录',
      color: 'green',
      headline: condenseText(polishExcerptText(p.referenceExcerpt), isEn ? 200 : 150),
      pageNum: p.sourcePath ? 1 : undefined,
    });
  }

  if (bullets.length === 0) {
    const metaDesc = isEn
      ? `Reference literature: ${p.title}${p.publication ? ` (${p.publication}${p.year ? `, ${p.year}` : ''})` : ''}${keyMetrics.length ? ` · Metrics: ${keyMetrics.join(', ')}` : ''}.`
      : `补充参考文献：${p.title}${p.publication ? `（发表于 ${p.publication}${p.year ? `，${p.year}` : ''}）` : ''}${p.tags.length ? `；主题标签：${p.tags.slice(0, 4).join(' / ')}` : ''}。`;
    bullets.push({
      tag: isEn ? 'Reference Context' : '参考补充',
      color: 'purple',
      headline: condenseText(metaDesc, isEn ? 200 : 140),
    });
  }

  return bullets.slice(0, 3);
}

/**
 * Deterministic local synthesis engine (fast, zero-API, high academic structure, anti-duplication).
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
  const theme: PptThemeId = opts.theme && PPT_THEMES[opts.theme] ? opts.theme : 'norman_editorial';
  const dateStr = opts.dateStr?.trim() || formatTodayDate();
  const presenter = opts.presenter?.trim() || (language === 'en' ? 'Research Group Member' : '组会汇报人');
  const isEn = language === 'en';

  const totalHighlights = papers.reduce((acc, p) => acc + p.highlights.length, 0);
  const corePaperCount = papers.filter((p) => p.highlights.length > 0).length;
  const refOnlyPaperCount = papers.length - corePaperCount;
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
      ? condenseText(papers[0].title, 54)
      : isEn
        ? `Literature Group Meeting (${papers.length} Papers)`
        : `文献精读组会汇报（${papers.length} 篇专题）`;
  const reportTitle = formatDisplayTitle(opts.reportTitle?.trim() || defaultTitle);
  const autoSubtitle =
    refOnlyPaperCount > 0 && corePaperCount > 0
      ? isEn
        ? `Synthesized from ${corePaperCount} core + ${refOnlyPaperCount} reference papers · ${totalHighlights} key highlights${yearRange ? ` · ${yearRange}` : ''}`
        : `基于 ${corePaperCount} 篇精读文献 + ${refOnlyPaperCount} 篇参考对比文献 · ${totalHighlights} 条重点梳理${yearRange ? ` · ${yearRange}` : ''}`
      : refOnlyPaperCount === papers.length
        ? isEn
          ? `Comparative literature synthesis across ${papers.length} reference papers${yearRange ? ` · ${yearRange}` : ''}`
          : `基于 ${papers.length} 篇参考文献的专题综述与对比梳理${yearRange ? ` · ${yearRange}` : ''}`
        : isEn
          ? `Synthesized from ${papers.length} curated papers · ${totalHighlights} key highlights${yearRange ? ` · ${yearRange}` : ''}`
          : `基于 ${papers.length} 篇核心文献 · ${totalHighlights} 条精读重点梳理${yearRange ? ` · ${yearRange}` : ''}`;
  const subtitle = opts.subtitle?.trim() || autoSubtitle;

  const paperSections: MeetingSlidePaperSection[] = papers.map((p, idx) => {
    const paperIndex = idx + 1;
    const dedupedHls = deduplicateHighlights(p.highlights);
    const isReferenceOnly = dedupedHls.length === 0;
    const allTexts = [
      p.title,
      p.abstract,
      p.referenceRoleNote || '',
      p.referenceExcerpt || '',
      p.zoteroNoteSnippet || '',
      ...dedupedHls.flatMap((h) => [h.cleanedText, h.translatedText, h.comment || '']),
    ];
    const keyMetrics = extractKeyMetrics(allTexts, 4);

    // Choose core takeaway: prefer abstract/conclusion/yellow finding (for reference papers, prefer scientific abstract/findings so roleNote isn't repeated verbatim!)
    const leadHl =
      dedupedHls.find((h) => h.color === 'yellow') ||
      dedupedHls.find((h) => Boolean(h.comment)) ||
      dedupedHls[0];
    const leadRaw = isReferenceOnly
      ? (() => {
          const absSegs = splitDigestIntoSegments(p.abstract || p.referenceExcerpt || '');
          return (
            (absSegs.length > 1 ? absSegs[absSegs.length - 1] : absSegs[0]) ||
            p.zoteroNoteSnippet ||
            p.referenceRoleNote?.trim() ||
            p.title
          );
        })()
      : isEn
        ? leadHl?.cleanedText || p.abstract || p.title
        : leadHl?.comment || leadHl?.translatedText || leadHl?.cleanedText || p.abstract || p.title;
    const coreTakeaway = condenseText(polishExcerptText(leadRaw), isEn ? 175 : 98);

    const bullets: MeetingSlideBullet[] = isReferenceOnly
      ? buildReferenceFallbackBullets(p, isEn, keyMetrics)
      : dedupedHls.map((h) => {
      const sem = COLOR_SEMANTICS[h.color] || COLOR_SEMANTICS.yellow;
      const tag = isEn ? sem.enLabel : sem.zhLabel;
      const cleanOrig = polishExcerptText(h.cleanedText || h.originalText);
      const cleanTrans = polishExcerptText(h.translatedText || '');
      const distinctComment =
        h.comment &&
        !isNearDuplicateText(h.comment, cleanTrans) &&
        !isNearDuplicateText(h.comment, cleanOrig)
          ? condenseText(h.comment, 84)
          : undefined;

      let headline = '';
      let detail: string | undefined;

      if (language === 'en') {
        headline = condenseText(cleanOrig, 230);
        if (distinctComment) detail = distinctComment;
      } else if (language === 'bilingual') {
        headline = condenseText(cleanTrans || cleanOrig, 130);
        if (cleanTrans && cleanOrig && !isNearDuplicateText(cleanOrig, cleanTrans)) {
          detail = condenseText(cleanOrig, 155);
        }
      } else {
        headline = condenseText(cleanTrans || cleanOrig, 150);
        // If there is a concise English source phrase alongside Chinese translation & bullet count is low, keep a brief evidence quote
        if (
          cleanTrans &&
          cleanOrig &&
          dedupedHls.length <= 2 &&
          !isNearDuplicateText(cleanOrig, cleanTrans)
        ) {
          detail = condenseText(cleanOrig, 165);
        }
      }

      return {
        tag,
        color: h.color,
        headline,
        detail,
        pageNum: h.pageNum,
        comment: distinctComment,
      };
    });

    const speakerLines: string[] = [
      `【${isReferenceOnly ? '参考补充文献' : '文献'} [${paperIndex}] 演讲参考】${p.title}`,
      `来源：${buildPaperCitationLine(p)}${p.doi ? ` | DOI: ${p.doi}` : ''}`,
      p.referenceRoleNote ? `参考定位：${p.referenceRoleNote}` : '',
      '',
      `开场过渡：下面${isReferenceOnly ? '补充对比' : '汇报'}第 ${paperIndex} 篇文献（${p.authorShort || '本研究'}，${p.year || ''}），核心要点是：${coreTakeaway}`,
      '',
      isReferenceOnly ? '=== 参考文献摘要与正文摘录 ===' : '=== 精读重点与完整原文 ===',
    ].filter((l) => l !== '');
    if (isReferenceOnly) {
      if (p.abstract) speakerLines.push(`摘要：${p.abstract}`);
      if (p.zoteroNoteSnippet) speakerLines.push(`Zotero 笔记：${p.zoteroNoteSnippet}`);
      if (p.referenceExcerpt && !isNearDuplicateText(p.referenceExcerpt, p.abstract || '')) {
        speakerLines.push(`PDF 正文摘录：${p.referenceExcerpt}`);
      }
    } else {
      for (const [hIdx, h] of dedupedHls.entries()) {
        const sem = COLOR_SEMANTICS[h.color] || COLOR_SEMANTICS.yellow;
        speakerLines.push(`${hIdx + 1}. [P.${h.pageNum} · ${sem.zhLabel}]`);
        speakerLines.push(`原文：${h.cleanedText || h.originalText}`);
        if (h.translatedText) speakerLines.push(`译文：${h.translatedText}`);
        if (h.comment) speakerLines.push(`个人批注：${h.comment}`);
        speakerLines.push('');
      }
    }

    const bestContextSnippet = p.abstract || p.referenceExcerpt || p.zoteroNoteSnippet || '';

    return {
      paperIndex,
      docId: p.docId,
      title: p.title,
      shortTitle: condenseText(p.title, 58),
      citationLine: buildPaperCitationLine(p),
      doi: p.doi || undefined,
      abstractSnippet: bestContextSnippet ? condenseText(bestContextSnippet, isEn ? 220 : 165) : undefined,
      tags: p.tags.slice(0, 4),
      isReferenceOnly: isReferenceOnly || undefined,
      referenceRoleNote: p.referenceRoleNote,
      keyMetrics,
      coreTakeaway,
      coverImage: p.visuals?.cover,
      figures: p.visuals?.figures ?? [],
      bullets,
      speakerNotes: speakerLines.join('\n').trim(),
    };
  });

  // Cross-paper comparison matrix (strictly prevent duplicating the exact same text across columns!)
  const comparisonRows: ComparisonRow[] = papers.map((p, idx) => {
    const deduped = deduplicateHighlights(p.highlights);
    const section = paperSections[idx];
    const usedIds = new Set<string>();

    const pickText = (h?: StudioHighlightItem): string => {
      if (!h) return '';
      return polishExcerptText(isEn ? h.cleanedText : h.translatedText || h.cleanedText);
    };
    const claimFirst = (pred: (h: StudioHighlightItem) => boolean): StudioHighlightItem | undefined => {
      const hit = deduped.find((h) => !usedIds.has(h.id) && pred(h));
      if (hit) usedIds.add(hit.id);
      return hit;
    };

    const methodHl =
      claimFirst((h) => h.color === 'blue') ||
      claimFirst((h) => /method|process|fabricat|coat|synthes|solvent|deposit|strategy|方法|工艺|策略|沉积|溶剂/i.test(`${h.cleanedText} ${h.translatedText}`)) ||
      claimFirst(() => true);

    const dataHl =
      claimFirst((h) => h.color === 'green') ||
      claimFirst((h) => h.color === 'yellow') ||
      claimFirst((h) => /\d+(?:\.\d+)?\s*(?:%|cm|h|eV|mV|V|nm)/i.test(`${h.cleanedText} ${h.translatedText}`)) ||
      claimFirst(() => true);

    const limitHl =
      claimFirst((h) => h.color === 'pink') ||
      claimFirst((h) => Boolean(h.comment)) ||
      claimFirst((h) => /limit|challenge|remain|toxic|stability|issue|局限|瓶颈|挑战|稳定/i.test(`${h.cleanedText} ${h.translatedText}`));

    const labelBase =
      p.authorShort && p.year
        ? `[${idx + 1}] ${p.authorShort} (${p.year})`
        : `[${idx + 1}] ${condenseText(p.title, 26)}`;
    const metricsHint = section.keyMetrics.length > 0 ? section.keyMetrics.slice(0, 2).join(' · ') : '';

    const cleanTags = p.tags
      .map((t) => t.replace(/^[^/]+\//, '').trim())
      .filter(Boolean)
      .slice(0, 3);
    const focusVal =
      cleanTags.length > 0
        ? cleanTags.join(' / ')
        : condenseText(p.publication ? `${p.publication} · ${section.shortTitle}` : section.shortTitle, 44);

    const methodVal =
      condenseText(pickText(methodHl), 68) ||
      condenseText(section.bullets.find((b) => b.color === 'blue')?.headline || section.abstractSnippet || section.shortTitle, 64);

    const resultsRaw = dataHl
      ? metricsHint
        ? `${metricsHint} — ${pickText(dataHl)}`
        : pickText(dataHl)
      : metricsHint ||
        (section.bullets.find((b) => b.color === 'green' || b.color === 'yellow')?.headline &&
        !isNearDuplicateText(
          section.bullets.find((b) => b.color === 'green' || b.color === 'yellow')!.headline,
          methodVal,
        )
          ? section.bullets.find((b) => b.color === 'green' || b.color === 'yellow')!.headline
          : section.abstractSnippet && !isNearDuplicateText(section.abstractSnippet, methodVal)
            ? section.abstractSnippet
            : '');
    const keyResultsVal =
      condenseText(resultsRaw, 74) ||
      (isEn ? 'See detailed slide metrics & figures' : '详见文献精读页核心指标与实图');

    const limitRaw = limitHl
      ? limitHl.comment || pickText(limitHl)
      : p.referenceRoleNote?.trim()
        ? p.referenceRoleNote.trim()
        : isEn
          ? 'Transferability & scalability to verify in lab'
          : '适用边界与工艺可迁移性待结合课题组体系验证';
    const limitVal =
      isNearDuplicateText(limitRaw, methodVal) || isNearDuplicateText(limitRaw, keyResultsVal)
        ? isEn
          ? 'Open boundary conditions for group discussion'
          : '工艺窗口与长期稳定性边界待组会进一步探讨'
        : condenseText(limitRaw, 66);

    return {
      paperLabel: labelBase,
      focus: condenseText(focusVal, 44),
      methodOrStrategy: methodVal,
      keyResults: keyResultsVal,
      limitationsOrInsights: limitVal,
    };
  });

  // Executive summary
  const allMetrics = extractKeyMetrics(
    papers.flatMap((p) => [
      p.abstract,
      p.referenceExcerpt || '',
      p.zoteroNoteSnippet || '',
      ...p.highlights.map((h) => `${h.cleanedText} ${h.translatedText}`),
    ]),
    4,
  );
  const venues = Array.from(new Set(papers.map((p) => p.publication).filter(Boolean))).slice(0, 4);

  const executiveSummary: string[] = isEn
    ? [
        refOnlyPaperCount > 0 && corePaperCount > 0
          ? `Synthesized ${corePaperCount} core highlighted studies alongside ${refOnlyPaperCount} reference papers (${totalHighlights} highlights${yearRange ? `, ${yearRange}` : ''})${venues.length > 0 ? ` across ${venues.join(', ')}` : ''}.`
          : `Synthesized ${papers.length} studies (${totalHighlights > 0 ? `${totalHighlights} curated highlights` : 'reference overview'}${yearRange ? `, ${yearRange}` : ''})${venues.length > 0 ? ` published in ${venues.join(', ')}` : ''}.`,
        allMetrics.length > 0
          ? `Salient quantitative benchmarks captured: ${allMetrics.join(' · ')}.`
          : `Organized along scientific problem, methodology, key evidence, and open limitations.`,
        paperSections[0] ? `Lead direction: ${condenseText(paperSections[0].coreTakeaway, 120)}` : '',
      ].filter(Boolean)
    : [
        refOnlyPaperCount > 0 && corePaperCount > 0
          ? `本次组会围绕 ${corePaperCount} 篇精读核心文献与 ${refOnlyPaperCount} 篇参考对比文献展开（含 ${totalHighlights} 条精读重点${yearRange ? `，发表于 ${yearRange}` : ''}）${venues.length > 0 ? `，涵盖 ${venues.join('、')} 等期刊` : ''}。`
          : totalHighlights > 0
            ? `本次组会围绕 ${papers.length} 篇核心文献（共提炼 ${totalHighlights} 条精读重点${yearRange ? `，发表于 ${yearRange}` : ''}）展开${venues.length > 0 ? `，涵盖 ${venues.join('、')} 等期刊` : ''}。`
            : `本次组会围绕 ${papers.length} 篇专题参考文献展开梳理与对比${yearRange ? `（${yearRange}）` : ''}${venues.length > 0 ? `，涵盖 ${venues.join('、')} 等期刊` : ''}。`,
        allMetrics.length > 0
          ? `关键量化指标速览：${allMetrics.join(' · ')}；下文将逐篇解析技术路线与实证结果并作横向对比。`
          : `按「核心结论 · 方法机制 · 关键数据 · 局限思考」主线逐篇剖析，并形成跨文献横向对比与讨论议题。`,
        paperSections[0] ? `核心脉络：${condenseText(paperSections[0].coreTakeaway, 78)}` : '',
      ].filter(Boolean);

  // Synthesis insights (strictly deduplicated!)
  const synthesisInsights: string[] = [];
  const pushUniqueInsight = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    if (synthesisInsights.some((x) => isNearDuplicateText(x, clean))) return;
    synthesisInsights.push(clean);
  };

  for (const s of paperSections.slice(0, 4)) {
    const venueTag = s.citationLine ? `（${condenseText(s.citationLine, 24)}）` : '';
    pushUniqueInsight(`[${s.paperIndex}]${venueTag} ${condenseText(s.coreTakeaway, isEn ? 130 : 78)}`);
  }
  const commentsPool = papers
    .flatMap((p, idx) =>
      deduplicateHighlights(p.highlights)
        .filter((h) => h.comment)
        .map((h) => `[${idx + 1} P.${h.pageNum}] ${condenseText(h.comment!, isEn ? 115 : 68)}`),
    )
    .slice(0, 2);
  for (const c of commentsPool) {
    if (synthesisInsights.length < 4) pushUniqueInsight(c);
  }
  if (synthesisInsights.length < 3 && allMetrics.length > 0) {
    pushUniqueInsight(
      isEn
        ? `Benchmark targets across studies: ${allMetrics.join(' · ')} provide quantitative baselines for follow-up experiments.`
        : `量化基准参考：${allMetrics.join(' · ')} 可作为课题组后续器件优化与性能对照的关键基准。`,
    );
  }
  if (synthesisInsights.length < 3 && papers.length >= 2) {
    pushUniqueInsight(
      isEn
        ? `Cross-study complementarity: combining materials selection and process engineering provides actionable routes for our lab.`
        : `跨文献协同启示：将材料体系筛选与工艺/界面调控相结合，可为课题组提供直接可复现的优化思路。`,
    );
  }
  if (synthesisInsights.length === 0) {
    synthesisInsights.push(
      isEn
        ? 'All selected literature highlights have been structured with page-level traceability.'
        : '所有文献划重点已按主题结构化整理，完整原文与页码保存在演讲者备注栏。',
    );
  }

  // Discussion questions (derived from pink/purple highlights & distinct personal comments)
  const discussionQuestions: string[] = [];
  const pushUniqueQ = (q: string) => {
    const clean = q.trim();
    if (!clean) return;
    if (discussionQuestions.some((x) => isNearDuplicateText(x, clean))) return;
    discussionQuestions.push(clean);
  };

  for (const [idx, p] of papers.entries()) {
    for (const h of deduplicateHighlights(p.highlights)) {
      if (
        h.color === 'pink' ||
        h.color === 'purple' ||
        (h.comment && /[?？]|待|为什么|如何|能否|局限|不足|问题/.test(h.comment))
      ) {
        const text = h.comment || polishExcerptText(isEn ? h.cleanedText : h.translatedText || h.cleanedText);
        pushUniqueQ(`[${idx + 1} P.${h.pageNum}] ${condenseText(text, isEn ? 120 : 68)}`);
      }
      if (discussionQuestions.length >= 3) break;
    }
    if (discussionQuestions.length >= 3) break;
  }

  const defaultQuestions = isEn
    ? [
        'Which methodological innovations from these studies can be directly transferred to our current experimental workflow?',
        'How comparable are the reported metrics across different test protocols, substrates, and sample conditions?',
        'What key bottlenecks or boundary conditions remain unresolved, and what control experiment should we prioritize next?',
      ]
    : [
        '上述文献中的关键工艺策略或表征手段，哪些最适合优先迁移到我们课题组当前的实验体系？',
        '不同文献之间的测试条件、对照设置与基准指标是否具有直接可比性？存在哪些隐含适用边界？',
        '针对文献暴露出的瓶颈或局限，我们下一步最值得设计的对照验证实验是什么？',
      ];
  for (const dq of defaultQuestions) {
    if (discussionQuestions.length >= 3) break;
    pushUniqueQ(dq);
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
 * Distills Norman Paper2PPT academic editorial standards into the synthesis prompt.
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
      warning: '未配置大模型 API（可在「设置」中填入 DeepSeek/OpenAI/Gemini/Ollama），已使用本地学术排版引擎生成。',
    };
  }

  const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  const langInstruction =
    basePlan.language === 'en'
      ? 'Output crisp, idiomatic academic English for all slide texts.'
      : basePlan.language === 'bilingual'
        ? 'Output concise academic Chinese in headline fields and short key English evidence phrase in detail fields.'
        : 'Output concise, idiomatic academic Chinese (保留关键英文专业术语、化学式与缩写) for all slide texts.';

  const compactInput = papers.map((p, idx) => ({
    paperIndex: idx + 1,
    isReferenceOnly: p.highlights.length === 0,
    referenceRoleNote: p.referenceRoleNote || '',
    title: p.title,
    authorShort: p.authorShort,
    year: p.year,
    publication: p.publication,
    abstract: condenseText(p.abstract, 480),
    referenceExcerpt: p.referenceExcerpt ? condenseText(p.referenceExcerpt, 520) : '',
    zoteroNote: p.zoteroNoteSnippet ? condenseText(p.zoteroNoteSnippet, 360) : '',
    highlights: deduplicateHighlights(p.highlights)
      .slice(0, 12)
      .map((h) => ({
        pageNum: h.pageNum,
        color: h.color,
        category: COLOR_SEMANTICS[h.color].zhLabel,
        original: condenseText(h.cleanedText, 260),
        translation: condenseText(h.translatedText, 220),
        comment: h.comment || '',
      })),
  }));

  const systemPrompt =
    `你是一位顶尖科研课题组导师兼现代学术编辑排版专家（遵循“证据驱动、结论先行、克制凝练”的科研汇报设计原则）。\n` +
    `请根据用户从多篇文献 PDF 划出的重点与摘要，提炼一份高质量组会汇报 PPT 大纲 JSON。${langInstruction}\n` +
    `严格遵循以下学术与版面原则：\n` +
    `1) 每页围绕一个清晰中心观点：shortTitle 与 coreTakeaway 写成“有证据支撑的结论句”，避免空泛口号（如“首次突破”）；\n` +
    `2) 杜绝重复复述：coreTakeaway 与各条 bullet 必须互补而非逐字重复；横向对比矩阵中同一篇文献的不同列绝不能复制相同内容；\n` +
    `3) 保持恰当学术信息密度：每条 bullet 精炼可读（中文 35–85 字，英文 80–160 字符），保留精确数值、单位、对照与适用边界；\n` +
    `4) 绝对忠实于原文证据，绝不编造未提及的数据、统计显著性或因果推断；\n` +
    `5) 为每篇文献撰写自然流畅的口头演讲讲稿（speakerNotes），包含承上启下的过渡语与图表/证据解读；\n` +
    `6) 仅输出合法 JSON 对象，不要包含额外解释文本。`;

  const userPrompt = JSON.stringify(
    {
      reportTitle: basePlan.reportTitle,
      language: basePlan.language,
      papers: compactInput,
      requiredJsonSchema: {
        executiveSummary: ['2-3 cohesive executive framing sentences synthesizing the full report'],
        papers: [
          {
            paperIndex: 1,
            shortTitle: '<= 44 chars conclusion-oriented paper heading',
            coreTakeaway: '1 high-signal governing conclusion sentence (<= 85 chars, distinct from bullet 1)',
            keyMetrics: ['up to 4 short exact quantitative metrics from the text'],
            bullets: [
              {
                tag: '核心结论 | 方法机制 | 关键数据 | 局限思考 | 背景启发',
                color: 'yellow | blue | green | pink | purple',
                headline: 'crisp evidence-grounded point (35-85 zh chars)',
                detail: 'optional short English evidence phrase or quantitative sub-detail',
                pageNum: 1,
                comment: 'optional distinct critical note (do NOT repeat headline)',
              },
            ],
            speakerNotes: 'natural spoken narration for lab meeting presentation',
          },
        ],
        comparisonRows: [
          {
            paperLabel: '[1] Author (Year)',
            focus: '<= 36 chars distinct focus',
            methodOrStrategy: '<= 58 chars distinct method',
            keyResults: '<= 64 chars distinct quantitative findings',
            limitationsOrInsights: '<= 58 chars distinct boundary/limitation',
          },
        ],
        synthesisInsights: ['3-4 distinct cross-paper synthesis & innovation insights'],
        discussionQuestions: ['3 sharp, concrete group-meeting discussion questions'],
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
      timeoutMs: 65_000,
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
          ? ai.executiveSummary.map((s) => condenseText(String(s), 130)).slice(0, 3)
          : basePlan.executiveSummary,
      synthesisInsights:
        Array.isArray(ai.synthesisInsights) && ai.synthesisInsights.length > 0
          ? ai.synthesisInsights.map((s) => condenseText(String(s), 120)).slice(0, 4)
          : basePlan.synthesisInsights,
      discussionQuestions:
        Array.isArray(ai.discussionQuestions) && ai.discussionQuestions.length > 0
          ? ai.discussionQuestions.map((s) => condenseText(String(s), 120)).slice(0, 4)
          : basePlan.discussionQuestions,
      comparisonRows:
        Array.isArray(ai.comparisonRows) && ai.comparisonRows.length === basePlan.papers.length
          ? ai.comparisonRows.map((r, i) => ({
              paperLabel: String(r.paperLabel || basePlan.comparisonRows[i]?.paperLabel || `[${i + 1}]`),
              focus: condenseText(String(r.focus || basePlan.comparisonRows[i]?.focus || '—'), 44),
              methodOrStrategy: condenseText(
                String(r.methodOrStrategy || basePlan.comparisonRows[i]?.methodOrStrategy || '—'),
                68,
              ),
              keyResults: condenseText(
                String(r.keyResults || basePlan.comparisonRows[i]?.keyResults || '—'),
                74,
              ),
              limitationsOrInsights: condenseText(
                String(r.limitationsOrInsights || basePlan.comparisonRows[i]?.limitationsOrInsights || '—'),
                66,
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
                  const headline = condenseText(String(b.headline), 145);
                  const rawComment = b.comment ? condenseText(String(b.comment), 84) : undefined;
                  return {
                    tag: String(b.tag || COLOR_SEMANTICS[col].zhLabel).slice(0, 18),
                    color: col,
                    headline,
                    detail: b.detail ? condenseText(String(b.detail), 150) : undefined,
                    pageNum: typeof b.pageNum === 'number' && b.pageNum > 0 ? Math.floor(b.pageNum) : undefined,
                    comment: rawComment && !isNearDuplicateText(rawComment, headline) ? rawComment : undefined,
                  };
                })
            : bp.bullets;

        return {
          ...bp,
          shortTitle: aiPaper.shortTitle ? condenseText(String(aiPaper.shortTitle), 56) : bp.shortTitle,
          coreTakeaway: aiPaper.coreTakeaway ? condenseText(String(aiPaper.coreTakeaway), 108) : bp.coreTakeaway,
          keyMetrics:
            Array.isArray(aiPaper.keyMetrics) && aiPaper.keyMetrics.length > 0
              ? aiPaper.keyMetrics.map((m) => String(m).slice(0, 28)).slice(0, 4)
              : bp.keyMetrics,
          bullets: validBullets,
          speakerNotes:
            typeof aiPaper.speakerNotes === 'string' && aiPaper.speakerNotes.trim().length > 20
              ? aiPaper.speakerNotes.trim()
              : bp.speakerNotes,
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
      warning: `大模型提炼调用失败（${err instanceof Error ? err.message : String(err)}），已自动回退至本地学术引擎生成。`,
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
    const refCell =
      [p.doi ? `[DOI](https://doi.org/${p.doi})` : '', p.zoteroItemKey ? `\`${p.zoteroItemKey}\`` : '']
        .filter(Boolean)
        .join(' / ') || '—';
    const countCell = p.highlights.length > 0 ? String(p.highlights.length) : '参考';
    lines.push(`| [${idx + 1}] | ${safeTitle} | ${authYr} | ${pub} | ${countCell} | ${refCell} |`);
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
    if (p.referenceRoleNote) lines.push(`- **参考定位**：${p.referenceRoleNote}`);
    if (sec?.keyMetrics.length) {
      lines.push(`- **核心指标**：${sec.keyMetrics.map((m) => `\`${m}\``).join(' · ')}`);
    }
    if (sec?.coreTakeaway) {
      lines.push('', `> **核心一句话结论**：${sec.coreTakeaway}`);
    }

    if (p.highlights.length === 0) {
      lines.push('', '#### 参考文献核心摘要与要点', '');
      if (p.abstract) {
        lines.push(`- **摘要 (Abstract)**：${p.abstract}`);
      }
      if (p.zoteroNoteSnippet) {
        lines.push(`- **Zotero 笔记**：${p.zoteroNoteSnippet}`);
      }
      if (p.referenceExcerpt && !isNearDuplicateText(p.referenceExcerpt, p.abstract || '')) {
        lines.push(`- **PDF 正文摘录**：${p.referenceExcerpt}`);
      }
      if (!p.abstract && !p.zoteroNoteSnippet && !p.referenceExcerpt && sec?.bullets.length) {
        for (const b of sec.bullets) {
          lines.push(`- **[${b.tag}]** ${b.headline}`);
        }
      }
    } else {
      const categoryOrder: HighlightColor[] = ['yellow', 'blue', 'green', 'pink', 'purple'];
      for (const col of categoryOrder) {
        const group = p.highlights.filter((h) => h.color === col);
        if (group.length === 0) continue;
        const sem = COLOR_SEMANTICS[col];
        lines.push('', `#### ${sem.zhLabel} (${sem.enLabel} · ${group.length} 条)`, '');
        for (const h of group) {
          const srcBadge = h.source === 'zotero' ? 'Zotero 标注' : '划词高亮';
          lines.push(`- **[P.${h.pageNum} · ${srcBadge}]** ${h.translatedText || h.cleanedText}`);
          if (h.translatedText && h.cleanedText && !isNearDuplicateText(h.cleanedText, h.translatedText)) {
            lines.push(`  > ${h.cleanedText.replace(/\n/g, '\n  > ')}`);
          }
          if (h.comment) {
            lines.push(`  - 💡 **个人批注**：${h.comment}`);
          }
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
// 16:9 Academic Editorial PPTX Renderer (Distilled from Norman Paper2PPT)
// ---------------------------------------------------------------------------
const SLIDE_W = 13.333;
const SLIDE_H = 7.5;
const MARGIN_X = 0.56;
const CONTENT_W = SLIDE_W - MARGIN_X * 2; // 12.213" (~91.6% safe width)
const BODY_TOP = 1.22;
const BODY_BOTTOM = 6.88;
const BODY_H = BODY_BOTTOM - BODY_TOP; // 5.66"

function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

/**
 * Balanced chunking so 5 items split as [3, 2] and 6 items split as [3, 3] instead of [4, 1] / [4, 2].
 */
function splitBalanced<T>(arr: T[], maxPerChunk: number): T[][] {
  if (arr.length === 0) return [[]];
  if (arr.length <= maxPerChunk) return [arr];
  const numChunks = Math.ceil(arr.length / maxPerChunk);
  const baseSize = Math.floor(arr.length / numChunks);
  const remainder = arr.length % numChunks;
  const out: T[][] = [];
  let cursor = 0;
  for (let i = 0; i < numChunks; i++) {
    const sz = baseSize + (i < remainder ? 1 : 0);
    out.push(arr.slice(cursor, cursor + sz));
    cursor += sz;
  }
  return out;
}

/**
 * Fit an image strictly preserving aspect ratio inside a target rectangle (never stretches or crops).
 */
/**
 * Estimate visual line count and cap text strictly to fit a PowerPoint box with zero overflow.
 */
function measureCjkUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    units += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 1.0 : 0.54;
  }
  return units;
}

function fitTextToBox(
  raw: string,
  boxWidthIn: number,
  boxHeightIn: number,
  fontSizePt: number,
  lineSpacingMultiple = 1.3,
): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const unitsPerLine = Math.max(8, (boxWidthIn * 72) / (fontSizePt * 1.1));
  const lineHIn = (fontSizePt / 72) * lineSpacingMultiple * 1.12;
  const maxLines = Math.max(1, Math.floor(boxHeightIn / lineHIn));
  const maxUnits = maxLines * unitsPerLine * 0.92;
  if (measureCjkUnits(clean) <= maxUnits) return clean;

  // Walk character budget to find exact safe char limit, then cut on clean sentence/clause boundary
  let acc = 0;
  let safeChars = 0;
  for (let i = 0; i < clean.length; i++) {
    acc += /[\u3000-\u9fff\uff00-\uffef]/.test(clean[i]) ? 1.0 : 0.54;
    if (acc > maxUnits) break;
    safeChars = i + 1;
  }
  return condenseText(clean, Math.max(18, safeChars));
}

function fitImageBox(
  imgW: number,
  imgH: number,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  align: 'center' | 'top' = 'center',
): { x: number; y: number; w: number; h: number } {
  const safeW = Math.max(1, imgW);
  const safeH = Math.max(1, imgH);
  const scale = Math.min(boxW / safeW, boxH / safeH);
  const w = safeW * scale;
  const h = safeH * scale;
  const x = boxX + (boxW - w) / 2;
  const y = align === 'top' ? boxY : boxY + (boxH - h) / 2;
  return { x, y, w, h };
}

/**
 * Parse APA / Markdown reference strings into native PptxGenJS rich text runs
 * so *Journal Names* render as true italics (never raw asterisks) and [N] / DOI get clean hierarchy.
 */
function buildRichReferenceRuns(
  refText: string,
  palette: ThemePalette,
  fontMain: string,
  fontLatin: string,
  fontSize: number,
): PptxGenJS.TextProps[] {
  const runs: PptxGenJS.TextProps[] = [];
  let rest = refText.trim();

  // Leading [1] index in accent color
  const idxMatch = rest.match(/^(\[\d+\])\s*/);
  if (idxMatch) {
    runs.push({
      text: `${idxMatch[1]} `,
      options: {
        fontFace: fontLatin,
        fontSize,
        bold: true,
        color: palette.accent,
      },
    });
    rest = rest.slice(idxMatch[0].length);
  }

  // Trailing DOI URL styled subtly
  let doiTail = '';
  const doiMatch = rest.match(/\s+(https?:\/\/doi\.org\/\S+)$/i);
  if (doiMatch) {
    doiTail = doiMatch[1];
    rest = rest.slice(0, rest.length - doiMatch[0].length);
  }

  // Split *italic* segments
  const parts = rest.split(/(\*[^*]+\*)/g);
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      runs.push({
        text: part.slice(1, -1),
        options: {
          fontFace: fontMain,
          fontSize,
          italic: true,
          color: palette.isDark ? 'CBD5E1' : palette.primary,
        },
      });
    } else {
      runs.push({
        text: part,
        options: {
          fontFace: fontMain,
          fontSize,
          color: palette.text,
        },
      });
    }
  }

  if (doiTail) {
    runs.push({
      text: `  ${doiTail}`,
      options: {
        fontFace: fontLatin,
        fontSize: Math.max(9.5, fontSize - 1),
        color: palette.muted,
      },
    });
  }

  if (runs.length > 0) {
    const last = runs[runs.length - 1];
    last.options = {
      ...last.options,
      breakLine: true,
      paraSpaceAfter: 12,
    };
  }
  return runs;
}

function buildPaperSlideSpecs(papers: MeetingSlidePaperSection[]): Array<{
  paper: MeetingSlidePaperSection;
  bullets: MeetingSlideBullet[];
  figure?: PaperVisualImage;
  partIdx: number;
  partTotal: number;
  globalIdx: number;
}> {
  const specs: Array<{
    paper: MeetingSlidePaperSection;
    bullets: MeetingSlideBullet[];
    figure?: PaperVisualImage;
    partIdx: number;
    partTotal: number;
    globalIdx: number;
  }> = [];

  let globalIdx = 0;
  for (const paper of papers) {
    const validFigures = (paper.figures ?? []).filter((f) => f?.path && fs.existsSync(f.path));
    // If figures exist, keep slides crisp with at most 3 bullets per figure slide; otherwise balanced up to 3–4
    const maxPerSlide = validFigures.length > 0 ? 3 : paper.bullets.length === 4 ? 4 : 3;
    const bulletChunks = splitBalanced(paper.bullets, maxPerSlide);

    // Ensure if paper has 2 figures and 1 bullet chunk of 3-4 items, we still show best figure on slide 1
    bulletChunks.forEach((bChunk, pIdx) => {
      // Pick best matching unused figure for this chunk (preferring page match!)
      let chosenFig: PaperVisualImage | undefined;
      if (validFigures.length > 0 && pIdx < validFigures.length) {
        const chunkPages = new Set(bChunk.map((b) => b.pageNum).filter(Boolean));
        const pageHit = validFigures.find((f) => chunkPages.has(f.pageNum));
        chosenFig = pIdx === 0 && pageHit ? pageHit : validFigures[pIdx];
      }
      specs.push({
        paper,
        bullets: bChunk,
        figure: chosenFig,
        partIdx: pIdx + 1,
        partTotal: bulletChunks.length,
        globalIdx: globalIdx++,
      });
    });
  }
  return specs;
}

export async function renderDeckPlanToPptx(
  plan: MeetingDeckPlan,
  outputPath: string,
): Promise<{ savedPath: string; slideCount: number; slides: StudioSlidePreview[] }> {
  const palette = PPT_THEMES[plan.theme] || PPT_THEMES.norman_editorial;
  const fontMain = plan.language === 'en' ? 'Segoe UI' : 'Microsoft YaHei';
  const fontLatin = 'Segoe UI';

  const pptx = createPptxInstance();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = plan.presenter || 'Zotero PDF Translator';
  pptx.company = 'Literature Group Meeting';
  pptx.subject = plan.subtitle;
  pptx.title = plan.reportTitle;
  pptx.theme = { headFontFace: fontMain, bodyFontFace: fontMain };

  const overviewChunks = chunkArray(plan.papers, 6);
  const paperSlideSpecs = buildPaperSlideSpecs(plan.papers);
  const comparisonChunks = plan.comparisonRows.length >= 2 ? chunkArray(plan.comparisonRows, 4) : [];
  const refChunks = chunkArray(plan.references, 7);

  const totalSlides =
    1 + // Cover
    Math.max(1, overviewChunks.length) + // Overview
    paperSlideSpecs.length +
    comparisonChunks.length +
    1 + // Combined Synthesis & Discussion
    Math.max(1, refChunks.length); // References & Q&A

  const totalBullets = plan.papers.reduce((s, p) => s + p.bullets.length, 0);
  const previews: StudioSlidePreview[] = [];
  let slideIdx = 0;

  // Clean Editorial Header & Minimal Footer (Zero clunky capsules or heavy boxes!)
  const addEditorialChrome = (
    slide: PptxGenJS.Slide,
    headerTitle: string,
    kickerText: string,
    rightMeta: string,
    footerCenter: string,
  ) => {
    slide.background = { color: palette.bg };

    // Sleek full-bleed top hairline bar
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: 3.4,
      h: 0.055,
      fill: { color: palette.accent },
      line: { type: 'none' },
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: 3.4,
      y: 0,
      w: SLIDE_W - 3.4,
      h: 0.055,
      fill: { color: palette.border },
      line: { type: 'none' },
    });

    // Row 1: Small tracked accent kicker on left + subtle citation breadcrumb on right
    slide.addText(kickerText, {
      x: MARGIN_X,
      y: 0.18,
      w: rightMeta ? 7.2 : CONTENT_W,
      h: 0.24,
      fontFace: fontLatin,
      fontSize: 10,
      bold: true,
      color: palette.accent,
      valign: 'middle',
      margin: 0,
    });

    if (rightMeta) {
      slide.addText(condenseText(rightMeta, 52), {
        x: SLIDE_W - MARGIN_X - 4.8,
        y: 0.18,
        w: 4.8,
        h: 0.24,
        fontFace: fontMain,
        fontSize: 10,
        color: palette.muted,
        align: 'right',
        valign: 'middle',
        margin: 0,
      });
    }

    // Row 2: Strong high-contrast editorial title
    const titleFs = headerTitle.length > 46 ? 19 : headerTitle.length > 34 ? 21 : 24;
    slide.addText(headerTitle, {
      x: MARGIN_X,
      y: 0.44,
      w: CONTENT_W,
      h: 0.54,
      fontFace: fontMain,
      fontSize: titleFs,
      bold: true,
      color: palette.isDark ? 'F8FAFC' : palette.primary,
      valign: 'middle',
      margin: 0,
    });

    // Subtle crisp header rule
    slide.addShape(pptx.ShapeType.line, {
      x: MARGIN_X,
      y: 1.05,
      w: CONTENT_W,
      h: 0,
      line: { color: palette.border, width: 0.75 },
    });

    // Minimal Bottom Footer
    slide.addShape(pptx.ShapeType.line, {
      x: MARGIN_X,
      y: 7.04,
      w: CONTENT_W,
      h: 0,
      line: { color: palette.border, width: 0.6 },
    });
    slide.addText(condenseText(plan.reportTitle, 44), {
      x: MARGIN_X,
      y: 7.1,
      w: 4.6,
      h: 0.28,
      fontFace: fontMain,
      fontSize: 9.5,
      color: palette.muted,
      valign: 'middle',
      margin: 0,
    });
    if (footerCenter) {
      slide.addText(condenseText(footerCenter, 58), {
        x: 5.15,
        y: 7.1,
        w: 5.7,
        h: 0.28,
        fontFace: fontLatin,
        fontSize: 9,
        color: palette.muted,
        align: 'center',
        valign: 'middle',
        margin: 0,
      });
    }
    const pageStr = `${String(slideIdx).padStart(2, '0')} / ${String(totalSlides).padStart(2, '0')}`;
    slide.addText(pageStr, {
      x: SLIDE_W - MARGIN_X - 1.35,
      y: 7.1,
      w: 1.35,
      h: 0.28,
      fontFace: fontLatin,
      fontSize: 9.5,
      bold: true,
      color: palette.isDark ? 'CBD5E1' : palette.primary,
      align: 'right',
      valign: 'middle',
      margin: 0,
    });
  };

  // =========================================================================
  // Slide 1: Editorial Academic Cover (Left Typography + Right Real PDF Page 1)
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

    // Full-bleed top editorial accent stripe
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: 4.2,
      h: 0.08,
      fill: { color: palette.accent },
      line: { type: 'none' },
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: 4.2,
      y: 0,
      w: SLIDE_W - 4.2,
      h: 0.08,
      fill: { color: palette.coverIsLight ? palette.border : palette.primary },
      line: { type: 'none' },
    });

    // Unified right editorial visual field (harmonious tonal shift, zero harsh dividing stripe)
    slide.addShape(pptx.ShapeType.rect, {
      x: 7.65,
      y: 0.08,
      w: SLIDE_W - 7.65,
      h: SLIDE_H - 0.08,
      fill: { color: palette.coverPanelBg },
      line: { type: 'none' },
    });

    // Left Typography Zone (x: 0.68, w: 6.58)
    const leftX = 0.68;
    const leftW = 6.58;
    const kicker =
      plan.language === 'en' ? 'LITERATURE SEMINAR  ·  GROUP MEETING' : '学术组会文献汇报  ·  LITERATURE SEMINAR';
    slide.addText(kicker, {
      x: leftX,
      y: 0.78,
      w: leftW,
      h: 0.3,
      fontFace: fontMain,
      fontSize: 11,
      bold: true,
      color: palette.coverIsLight ? palette.accent : palette.accentBright,
      valign: 'middle',
      margin: 0,
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: leftX,
      y: 1.14,
      w: 0.62,
      h: 0.05,
      fill: { color: palette.coverIsLight ? palette.accent : palette.accentBright },
      line: { type: 'none' },
    });

    // Main Report Title (no awkward dangling punctuation!)
    const displayTitle = formatDisplayTitle(plan.reportTitle);
    const titleFontSize = displayTitle.length > 34 ? 26 : displayTitle.length > 22 ? 30 : 35;
    slide.addText(displayTitle, {
      x: leftX,
      y: 1.38,
      w: leftW,
      h: 1.78,
      fontFace: fontMain,
      fontSize: titleFontSize,
      bold: true,
      color: palette.coverText,
      valign: 'top',
      lineSpacingMultiple: 1.2,
      margin: 0,
    });

    // Positioning Subtitle
    slide.addText(plan.subtitle, {
      x: leftX,
      y: 3.24,
      w: leftW,
      h: 0.72,
      fontFace: fontMain,
      fontSize: 14,
      color: palette.coverMuted,
      valign: 'top',
      lineSpacingMultiple: 1.34,
      margin: 0,
    });

    // Curated Papers Roster directly grounded on cover (up to 3 papers)
    if (plan.papers.length > 0) {
      slide.addText(plan.language === 'en' ? 'SELECTED STUDIES' : '本期精读文献', {
        x: leftX,
        y: 4.12,
        w: leftW,
        h: 0.24,
        fontFace: fontMain,
        fontSize: 9.5,
        bold: true,
        color: palette.coverIsLight ? palette.accent : palette.accentBright,
        margin: 0,
      });
      const shownPapers = plan.papers.slice(0, 3);
      const rowStep = shownPapers.length === 1 ? 0.74 : shownPapers.length === 2 ? 0.68 : 0.56;
      shownPapers.forEach((p, idx) => {
        const ry = 4.42 + idx * rowStep;
        slide.addText(String(p.paperIndex).padStart(2, '0'), {
          x: leftX,
          y: ry,
          w: 0.42,
          h: 0.28,
          fontFace: fontLatin,
          fontSize: 11.5,
          bold: true,
          color: palette.coverIsLight ? palette.accent : palette.accentBright,
          margin: 0,
        });
        slide.addText(condenseText(p.title, 68), {
          x: leftX + 0.44,
          y: ry - 0.02,
          w: leftW - 0.44,
          h: 0.28,
          fontFace: fontMain,
          fontSize: 11.5,
          bold: true,
          color: palette.coverText,
          margin: 0,
        });
        slide.addText(condenseText(p.citationLine, 58), {
          x: leftX + 0.44,
          y: ry + 0.25,
          w: leftW - 0.44,
          h: 0.22,
          fontFace: fontMain,
          fontSize: 9.5,
          color: palette.coverMuted,
          margin: 0,
        });
      });
    }

    // Grounded bottom metadata bar
    slide.addShape(pptx.ShapeType.line, {
      x: leftX,
      y: 6.26,
      w: leftW,
      h: 0,
      line: { color: palette.coverIsLight ? palette.border : palette.coverMuted, width: 0.75, transparency: palette.coverIsLight ? 0 : 60 },
    });
    const presenterLine =
      plan.language === 'en'
        ? `${plan.presenter}   ·   ${plan.dateStr}`
        : `汇报人：${plan.presenter}   ·   ${plan.dateStr}`;
    slide.addText(presenterLine, {
      x: leftX,
      y: 6.42,
      w: 4.1,
      h: 0.34,
      fontFace: fontMain,
      fontSize: 12,
      bold: true,
      color: palette.coverText,
      valign: 'middle',
      margin: 0,
    });
    const refOnlyCount = plan.papers.filter((p) => p.isReferenceOnly).length;
    const coreCount = plan.papers.length - refOnlyCount;
    const coverCountStr =
      refOnlyCount > 0 && coreCount > 0
        ? plan.language === 'en'
          ? `${coreCount} Core + ${refOnlyCount} Ref Papers`
          : `${coreCount} 篇精读 + ${refOnlyCount} 篇参考`
        : plan.language === 'en'
          ? `${plan.papers.length} Papers · ${totalBullets} Key Points`
          : `${plan.papers.length} 篇文献 · ${totalBullets} 条要点`;
    slide.addText(coverCountStr, {
      x: leftX + 4.1,
      y: 6.42,
      w: leftW - 4.1,
      h: 0.34,
      fontFace: fontMain,
      fontSize: 11,
      color: palette.coverMuted,
      align: 'right',
      valign: 'middle',
      margin: 0,
    });

    // Right Visual Showcase: Real PDF Page 1 Sheet(s) (Norman Paper2PPT signature!)
    const validCovers = plan.papers
      .map((p) => ({ paper: p, img: p.coverImage }))
      .filter((x): x is { paper: MeetingSlidePaperSection; img: PaperVisualImage } =>
        Boolean(x.img?.path && fs.existsSync(x.img.path)),
      );

    const drawPaperSheet = (
      img: PaperVisualImage,
      boxX: number,
      boxY: number,
      boxW: number,
      boxH: number,
      badgeNum?: string,
      shadowOpacity = 0.16,
    ) => {
      const fit = fitImageBox(img.width, img.height, boxX, boxY, boxW, boxH);
      // Natural crisp paper border & soft elevation shadow (no skewed mockup!)
      slide.addShape(pptx.ShapeType.rect, {
        x: fit.x - 0.04,
        y: fit.y - 0.04,
        w: fit.w + 0.08,
        h: fit.h + 0.08,
        fill: { color: 'FFFFFF' },
        line: { color: palette.border, width: 0.75 },
        shadow: {
          type: 'outer',
          color: '0F172A',
          blur: 11,
          offset: 4,
          angle: 45,
          opacity: shadowOpacity,
        },
      });
      slide.addImage({
        path: img.path,
        x: fit.x,
        y: fit.y,
        w: fit.w,
        h: fit.h,
      });
      if (badgeNum) {
        // Place sleek index tab neatly OUTSIDE top-left edge so journal masthead logos (Nature/Joule) are NEVER covered!
        const tagY = Math.max(0.16, fit.y - 0.3);
        slide.addShape(pptx.ShapeType.rect, {
          x: fit.x - 0.04,
          y: tagY,
          w: 0.44,
          h: 0.24,
          fill: { color: palette.accent },
          line: { type: 'none' },
        });
        slide.addText(badgeNum, {
          x: fit.x - 0.04,
          y: tagY,
          w: 0.44,
          h: 0.24,
          fontFace: fontLatin,
          fontSize: 9,
          bold: true,
          color: 'FFFFFF',
          align: 'center',
          valign: 'middle',
          margin: 0,
        });
      }
      return fit;
    };

    if (validCovers.length === 1) {
      const { paper, img } = validCovers[0];
      const fit = drawPaperSheet(img, 8.05, 0.56, 4.75, 5.95, undefined, 0.17);
      slide.addText(
        `${plan.language === 'en' ? 'Original PDF Page 1' : '论文首页原貌'} · ${condenseText(paper.citationLine, 36)}`,
        {
          x: 7.95,
          y: Math.min(6.72, fit.y + fit.h + 0.16),
          w: 4.95,
          h: 0.28,
          fontFace: fontMain,
          fontSize: 9.5,
          color: palette.coverMuted,
          align: 'center',
          margin: 0,
        },
      );
    } else if (validCovers.length === 2) {
      // Staggered unskewed editorial pair — both paper mastheads cleanly readable
      drawPaperSheet(validCovers[1].img, 9.48, 0.56, 3.36, 4.46, '02', 0.14);
      drawPaperSheet(validCovers[0].img, 8.02, 1.88, 3.42, 4.62, '01', 0.2);
      slide.addText(
        plan.language === 'en' ? 'Original PDF First Pages · [01] / [02]' : '入选文献首页原貌 · [01] / [02]',
        {
          x: 7.9,
          y: 6.72,
          w: 5.05,
          h: 0.26,
          fontFace: fontMain,
          fontSize: 9.5,
          color: palette.coverMuted,
          align: 'center',
          margin: 0,
        },
      );
    } else if (validCovers.length >= 3) {
      // Clean 2×2 paper cover contact grid (up to 4)
      const shown = validCovers.slice(0, 4);
      const cellW = 2.28;
      const cellH = 2.86;
      const gap = 0.22;
      shown.forEach((item, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const bx = 8.08 + col * (cellW + gap);
        const by = 0.62 + row * (cellH + gap);
        drawPaperSheet(item.img, bx, by, cellW, cellH, String(item.paper.paperIndex).padStart(2, '0'), 0.14);
      });
      slide.addText(
        plan.language === 'en'
          ? `Original PDF First Pages (${validCovers.length} papers)`
          : `入选文献首页原貌（共 ${validCovers.length} 篇）`,
        {
          x: 7.9,
          y: 6.72,
          w: 5.05,
          h: 0.26,
          fontFace: fontMain,
          fontSize: 9.5,
          color: palette.coverMuted,
          align: 'center',
          margin: 0,
        },
      );
    } else {
      // Fallback when no PDF thumbnails cached (headless/synthetic test): Editorial Dossier Panel
      const panelX = 8.08;
      const panelW = 4.72;
      slide.addText(plan.language === 'en' ? 'HIGHLIGHT BENCHMARKS' : '文献核心亮点速览', {
        x: panelX,
        y: 0.78,
        w: panelW,
        h: 0.28,
        fontFace: fontMain,
        fontSize: 10.5,
        bold: true,
        color: palette.coverIsLight ? palette.accent : palette.accentBright,
        margin: 0,
      });

      const shown = plan.papers.slice(0, 3);
      const slotGap = 0.22;
      const slotH = Math.min(1.85, (5.55 - slotGap * Math.max(0, shown.length - 1)) / Math.max(1, shown.length));
      shown.forEach((p, idx) => {
        const sy = 1.2 + idx * (slotH + slotGap);
        slide.addShape(pptx.ShapeType.rect, {
          x: panelX,
          y: sy,
          w: panelW,
          h: slotH,
          fill: { color: palette.coverIsLight ? 'FFFFFF' : palette.primary },
          line: { color: palette.border, width: 0.75, transparency: palette.coverIsLight ? 0 : 40 },
        });
        slide.addShape(pptx.ShapeType.rect, {
          x: panelX,
          y: sy,
          w: 0.07,
          h: slotH,
          fill: { color: idx % 2 === 0 ? palette.accent : palette.highlight },
          line: { type: 'none' },
        });
        slide.addText(`[${p.paperIndex}] ${condenseText(p.citationLine, 34)}`, {
          x: panelX + 0.22,
          y: sy + 0.12,
          w: panelW - 0.36,
          h: 0.26,
          fontFace: fontMain,
          fontSize: 9.5,
          bold: true,
          color: palette.coverIsLight ? palette.accent : palette.accentBright,
          margin: 0,
        });
        slide.addText(condenseText(p.coreTakeaway, 78), {
          x: panelX + 0.22,
          y: sy + 0.42,
          w: panelW - 0.36,
          h: Math.max(0.55, slotH - 0.88),
          fontFace: fontMain,
          fontSize: 11.5,
          color: palette.coverText,
          valign: 'top',
          lineSpacingMultiple: 1.28,
          margin: 0,
        });
        if (p.keyMetrics.length > 0) {
          slide.addText(p.keyMetrics.slice(0, 3).join('  ·  '), {
            x: panelX + 0.22,
            y: sy + slotH - 0.38,
            w: panelW - 0.36,
            h: 0.28,
            fontFace: fontLatin,
            fontSize: 10.5,
            bold: true,
            color: palette.highlight,
            margin: 0,
          });
        }
      });
    }

    slide.addNotes(
      `【封面页演讲提示】\n汇报主题：${plan.reportTitle}\n${plan.subtitle}\n开场可先概述本次组会选取这 ${plan.papers.length} 篇文献的研究背景与核心问题。`,
    );
  }

  // =========================================================================
  // Slide 2+: Integrated Research Overview & Storyline (Zero Hollow Space!)
  // =========================================================================
  const allDeckMetrics: Array<{ metric: string; source: string }> = [];
  for (const p of plan.papers) {
    for (const m of p.keyMetrics) {
      if (allDeckMetrics.length >= 4) break;
      if (!allDeckMetrics.some((x) => x.metric.toLowerCase() === m.toLowerCase())) {
        allDeckMetrics.push({ metric: m, source: `[${p.paperIndex}] ${condenseText(p.citationLine, 22)}` });
      }
    }
  }

  const ovPages = overviewChunks.length > 0 ? overviewChunks : [[]];
  ovPages.forEach((chunk, ovIdx) => {
    slideIdx += 1;
    const slide = pptx.addSlide();
    const titleText =
      plan.language === 'en'
        ? `Research Overview & Literature Roadmap${ovPages.length > 1 ? ` (${ovIdx + 1}/${ovPages.length})` : ''}`
        : `研究背景主线与入选文献总览${ovPages.length > 1 ? ` (${ovIdx + 1}/${ovPages.length})` : ''}`;
    addEditorialChrome(
      slide,
      titleText,
      plan.language === 'en' ? '01 · RESEARCH OVERVIEW' : '01 · 研究概览与汇报主线',
      plan.language === 'en'
        ? `${plan.papers.length} Papers · ${totalBullets} Key Highlights`
        : `共入选 ${plan.papers.length} 篇核心文献 · ${totalBullets} 条重点`,
      '',
    );
    previews.push({
      index: slideIdx,
      title: titleText,
      kind: 'overview',
      meta: `${chunk.length} 篇文献脉络`,
    });

    // Top Full-Width Executive Framing Band (designed flat native text box with padding!)
    const frameH = 1.24;
    const framingText = plan.executiveSummary.slice(0, 2).join('\n');
    slide.addShape(pptx.ShapeType.rect, {
      x: MARGIN_X,
      y: BODY_TOP,
      w: CONTENT_W,
      h: frameH,
      fill: { color: palette.surface },
      line: { type: 'none' },
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: MARGIN_X,
      y: BODY_TOP,
      w: 0.08,
      h: frameH,
      fill: { color: palette.accent },
      line: { type: 'none' },
    });
    slide.addText(
      [
        {
          text: `${plan.language === 'en' ? 'REPORT STORYLINE' : '汇报核心主线'}\n`,
          options: { fontFace: fontMain, fontSize: 10, bold: true, color: palette.accent, paraSpaceAfter: 4 },
        },
        {
          text: framingText,
          options: { fontFace: fontMain, fontSize: 13.5, color: palette.text },
        },
      ],
      {
        x: MARGIN_X + 0.24,
        y: BODY_TOP + 0.1,
        w: CONTENT_W - 0.42,
        h: frameH - 0.18,
        valign: 'middle',
        lineSpacingMultiple: 1.32,
        margin: 0,
      },
    );

    // Bottom Quantitative Benchmarks Strip (only on page 1 if metrics exist)
    const showMetricsStrip = ovIdx === 0 && allDeckMetrics.length > 0;
    const stripH = showMetricsStrip ? 0.96 : 0;
    const middleY = BODY_TOP + frameH + 0.24;
    const middleH = BODY_BOTTOM - middleY - (showMetricsStrip ? stripH + 0.22 : 0);

    if (chunk.length <= 3) {
      // Spacious horizontal editorial columns filling 100% of middle zone!
      const cols = Math.max(1, chunk.length);
      const gapX = 0.28;
      const colW = (CONTENT_W - gapX * (cols - 1)) / cols;

      chunk.forEach((p, idx) => {
        const cx = MARGIN_X + idx * (colW + gapX);
        slide.addShape(pptx.ShapeType.rect, {
          x: cx,
          y: middleY,
          w: colW,
          h: middleH,
          fill: { color: palette.cardBg },
          line: { color: palette.border, width: 0.75 },
        });
        // Crisp top accent edge
        slide.addShape(pptx.ShapeType.rect, {
          x: cx,
          y: middleY,
          w: colW,
          h: 0.065,
          fill: { color: idx % 2 === 0 ? palette.accent : palette.primary },
          line: { type: 'none' },
        });

        // Number + Journal/Year header
        slide.addText(String(p.paperIndex).padStart(2, '0'), {
          x: cx + 0.24,
          y: middleY + 0.18,
          w: 0.65,
          h: 0.44,
          fontFace: fontLatin,
          fontSize: 22,
          bold: true,
          color: palette.accent,
          valign: 'middle',
          margin: 0,
        });
        slide.addText(condenseText(p.citationLine, cols === 3 ? 28 : 42), {
          x: cx + 0.92,
          y: middleY + 0.22,
          w: colW - 1.16,
          h: 0.36,
          fontFace: fontMain,
          fontSize: 10.5,
          bold: true,
          color: palette.muted,
          align: 'right',
          valign: 'middle',
          margin: 0,
        });

        // Full legible paper title
        const titleH = cols === 1 ? 0.68 : 0.88;
        slide.addText(condenseText(p.title, cols === 3 ? 78 : 110), {
          x: cx + 0.24,
          y: middleY + 0.68,
          w: colW - 0.48,
          h: titleH,
          fontFace: fontMain,
          fontSize: cols === 3 ? 13.5 : 15,
          bold: true,
          color: palette.isDark ? 'F8FAFC' : palette.primary,
          valign: 'top',
          lineSpacingMultiple: 1.24,
          margin: 0,
        });

        // Subtle inner hairline
        const divY = middleY + 0.68 + titleH + 0.08;
        slide.addShape(pptx.ShapeType.line, {
          x: cx + 0.24,
          y: divY,
          w: colW - 0.48,
          h: 0,
          line: { color: palette.border, width: 0.6 },
        });

        // Core takeaway summary filling the card gracefully (fitted strictly inside box height!)
        const bodyH = Math.max(0.85, middleY + middleH - 0.56 - (divY + 0.14));
        const cardBodyFs = cols === 3 ? 11.5 : 13;
        const prefixLabel = plan.language === 'en' ? 'Core Takeaway: ' : '核心要点：';
        const fittedCardTakeaway = fitTextToBox(
          `${prefixLabel}${p.coreTakeaway}`,
          colW - 0.48,
          Math.max(0.65, bodyH - 0.08),
          cardBodyFs,
          1.34,
        ).replace(new RegExp(`^${prefixLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), '');
        slide.addText(
          [
            {
              text: prefixLabel,
              options: { bold: true, color: palette.accent },
            },
            {
              text: fittedCardTakeaway,
              options: { color: palette.text },
            },
          ],
          {
            x: cx + 0.24,
            y: divY + 0.14,
            w: colW - 0.48,
            h: bodyH,
            fontFace: fontMain,
            fontSize: cardBodyFs,
            valign: 'top',
            lineSpacingMultiple: 1.34,
            margin: 0,
          },
        );

        // Grounded footer inside card: metrics + highlight count
        const metricLabel =
          p.keyMetrics.length > 0
            ? p.keyMetrics.slice(0, 2).join(' · ')
            : p.tags?.length
              ? p.tags.slice(0, 2).join(' / ')
              : '';
        if (metricLabel) {
          slide.addText(condenseText(metricLabel, 32), {
            x: cx + 0.24,
            y: middleY + middleH - 0.42,
            w: colW - 1.5,
            h: 0.28,
            fontFace: fontLatin,
            fontSize: 10.5,
            bold: true,
            color: palette.highlight,
            valign: 'middle',
            margin: 0,
          });
        }
        const cardCountLabel = p.isReferenceOnly
          ? plan.language === 'en'
            ? 'Reference'
            : '参考对比'
          : `${p.bullets.length} ${plan.language === 'en' ? 'highlights' : '条重点'}`;
        slide.addText(cardCountLabel, {
          x: cx + colW - 1.32,
          y: middleY + middleH - 0.42,
          w: 1.08,
          h: 0.28,
          fontFace: fontMain,
          fontSize: 10,
          bold: true,
          color: p.isReferenceOnly ? palette.accent : palette.muted,
          align: 'right',
          valign: 'middle',
          margin: 0,
        });
      });
    } else {
      // 4–6 papers: Clean 2-column × N-row balanced index grid
      const rows = Math.ceil(chunk.length / 2);
      const gapX = 0.26;
      const gapY = 0.18;
      const cardW = (CONTENT_W - gapX) / 2;
      const cardH = (middleH - gapY * Math.max(0, rows - 1)) / Math.max(1, rows);

      chunk.forEach((p, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const cx = MARGIN_X + col * (cardW + gapX);
        const cy = middleY + row * (cardH + gapY);

        slide.addShape(pptx.ShapeType.rect, {
          x: cx,
          y: cy,
          w: cardW,
          h: cardH,
          fill: { color: palette.cardBg },
          line: { color: palette.border, width: 0.75 },
        });
        slide.addShape(pptx.ShapeType.rect, {
          x: cx,
          y: cy,
          w: 0.06,
          h: cardH,
          fill: { color: palette.accent },
          line: { type: 'none' },
        });
        slide.addText(String(p.paperIndex).padStart(2, '0'), {
          x: cx + 0.18,
          y: cy + 0.1,
          w: 0.46,
          h: 0.34,
          fontFace: fontLatin,
          fontSize: 16,
          bold: true,
          color: palette.accent,
          margin: 0,
        });
        slide.addText(condenseText(p.title, 62), {
          x: cx + 0.68,
          y: cy + 0.1,
          w: cardW - 1.65,
          h: 0.44,
          fontFace: fontMain,
          fontSize: 12,
          bold: true,
          color: palette.isDark ? 'F8FAFC' : palette.primary,
          valign: 'top',
          margin: 0,
        });
        slide.addText(p.isReferenceOnly ? (plan.language === 'en' ? 'Ref' : '参考') : `${p.bullets.length} 条`, {
          x: cx + cardW - 0.92,
          y: cy + 0.12,
          w: 0.76,
          h: 0.28,
          fontFace: fontMain,
          fontSize: 10,
          bold: true,
          color: palette.accent,
          align: 'right',
          margin: 0,
        });
        slide.addText(condenseText(`${p.citationLine} — ${p.coreTakeaway}`, 86), {
          x: cx + 0.68,
          y: cy + 0.56,
          w: cardW - 0.86,
          h: Math.max(0.32, cardH - 0.66),
          fontFace: fontMain,
          fontSize: 10.5,
          color: palette.muted,
          valign: 'top',
          margin: 0,
        });
      });
    }

    // Bottom Quantitative Benchmarks Bar
    if (showMetricsStrip) {
      const sy = BODY_BOTTOM - stripH;
      slide.addShape(pptx.ShapeType.rect, {
        x: MARGIN_X,
        y: sy,
        w: CONTENT_W,
        h: stripH,
        fill: { color: palette.isDark ? palette.surfaceAlt : palette.primary },
        line: { type: 'none' },
      });
      const labelW = 2.05;
      slide.addText(
        plan.language === 'en' ? 'KEY METRICS\nAT A GLANCE' : '核心量化指标\n跨文献速览',
        {
          x: MARGIN_X + 0.22,
          y: sy + 0.12,
          w: labelW - 0.2,
          h: stripH - 0.24,
          fontFace: fontMain,
          fontSize: 11,
          bold: true,
          color: palette.accentBright,
          valign: 'middle',
          lineSpacingMultiple: 1.25,
          margin: 0,
        },
      );

      const mCount = allDeckMetrics.length;
      const areaW = CONTENT_W - labelW - 0.3;
      const cellW = areaW / Math.max(1, mCount);
      allDeckMetrics.forEach((item, idx) => {
        const mx = MARGIN_X + labelW + idx * cellW;
        if (idx > 0) {
          slide.addShape(pptx.ShapeType.line, {
            x: mx,
            y: sy + 0.18,
            w: 0,
            h: stripH - 0.36,
            line: { color: 'FFFFFF', width: 0.5, transparency: 72 },
          });
        }
        slide.addText(item.metric, {
          x: mx + 0.18,
          y: sy + 0.12,
          w: cellW - 0.28,
          h: 0.44,
          fontFace: fontLatin,
          fontSize: 18,
          bold: true,
          color: 'FFFFFF',
          valign: 'middle',
          margin: 0,
        });
        slide.addText(item.source, {
          x: mx + 0.18,
          y: sy + 0.56,
          w: cellW - 0.28,
          h: 0.28,
          fontFace: fontMain,
          fontSize: 9.5,
          color: 'CBD5E1',
          valign: 'middle',
          margin: 0,
        });
      });
    }

    slide.addNotes(
      `【研究概览页演讲提示】\n` + plan.executiveSummary.map((s, i) => `${i + 1}. ${s}`).join('\n'),
    );
  });

  // =========================================================================
  // Slides 3..K: Per-Paper Deep-Dive Slides (Original Figures + Asymmetric Layouts)
  // =========================================================================
  for (const spec of paperSlideSpecs) {
    slideIdx += 1;
    const slide = pptx.addSlide();
    const { paper, bullets, figure, partIdx, partTotal, globalIdx } = spec;
    const partSuffix = partTotal > 1 ? ` (${partIdx}/${partTotal})` : '';
    const slideTitle = `${paper.shortTitle}${partSuffix}`;
    const kicker = `${paper.isReferenceOnly ? 'REF' : 'PAPER'} ${String(paper.paperIndex).padStart(2, '0')} · ${paper.citationLine}`;

    addEditorialChrome(
      slide,
      slideTitle,
      kicker,
      figure
        ? `${figure.label || `P.${figure.pageNum} 原文实图`}`
        : paper.isReferenceOnly
          ? plan.language === 'en'
            ? 'Reference Study'
            : '参考对比文献'
          : `${bullets.length} 条核心证据`,
      paper.doi ? `DOI: ${paper.doi}` : paper.citationLine,
    );
    previews.push({
      index: slideIdx,
      title: slideTitle,
      kind: 'paper',
      meta: `${figure ? '含论文原图 · ' : ''}${paper.isReferenceOnly ? '参考对比 · ' : `${bullets.length} 条重点 · `}${paper.citationLine}`,
    });

    // Governing conclusion for this slide (avoid duplicating Part 1's takeaway verbatim on Part 2+, prefer clean translated bullet)
    const preferredPartBullet =
      (plan.language !== 'en'
        ? bullets.find((b) => /[\u4e00-\u9fff]/.test(b.headline) && !b.headline.startsWith('…'))
        : undefined) ||
      bullets.find((b) => !b.headline.startsWith('…')) ||
      bullets[0];
    const slideTakeaway =
      partIdx === 1
        ? paper.coreTakeaway
        : preferredPartBullet?.headline
          ? condenseText(preferredPartBullet.headline, 92)
          : paper.coreTakeaway;

    // -----------------------------------------------------------------------
    // MODE A: Figure-Led Split Layout (Norman Paper2PPT Gold Standard!)
    // -----------------------------------------------------------------------
    if (figure && fs.existsSync(figure.path)) {
      const figOnLeft = globalIdx % 2 === 0;
      const topZoneH = 4.54;
      const bandY = BODY_TOP + topZoneH + 0.2;
      const bandH = BODY_BOTTOM - bandY; // ~0.92"

      const figColW = 7.22;
      const textColW = CONTENT_W - figColW - 0.3; // 4.69"
      const figX = figOnLeft ? MARGIN_X : MARGIN_X + textColW + 0.3;
      const textX = figOnLeft ? MARGIN_X + figColW + 0.3 : MARGIN_X;

      // 1. Original Scientific Figure Frame (pure white specimen backing, exact aspect ratio!)
      slide.addShape(pptx.ShapeType.rect, {
        x: figX,
        y: BODY_TOP,
        w: figColW,
        h: topZoneH,
        fill: { color: 'FFFFFF' },
        line: { color: palette.border, width: 0.75 },
        shadow: { type: 'outer', color: '0F172A', blur: 6, offset: 2, angle: 45, opacity: 0.08 },
      });
      const fit = fitImageBox(figure.width, figure.height, figX + 0.14, BODY_TOP + 0.14, figColW - 0.28, topZoneH - 0.56);
      slide.addImage({
        path: figure.path,
        x: fit.x,
        y: fit.y,
        w: fit.w,
        h: fit.h,
      });
      const figCaption = figure.caption
        ? `${figure.label || `P.${figure.pageNum} 原文实图`}  —  ${condenseText(figure.caption, 62)}`
        : `${figure.label || `原文实图 · P.${figure.pageNum}`}  (${paper.citationLine})`;
      slide.addText(figCaption, {
        x: figX + 0.18,
        y: BODY_TOP + topZoneH - 0.38,
        w: figColW - 0.36,
        h: 0.3,
        fontFace: fontMain,
        fontSize: 9.5,
        italic: true,
        color: '475569',
        align: 'center',
        valign: 'middle',
        margin: 0,
      });

      // 2. Designed Soft-Tinted Side Interpretation Panel (No inner card clutter!)
      slide.addShape(pptx.ShapeType.rect, {
        x: textX,
        y: BODY_TOP,
        w: textColW,
        h: topZoneH,
        fill: { color: palette.surface },
        line: { type: 'none' },
      });
      slide.addShape(pptx.ShapeType.rect, {
        x: textX,
        y: BODY_TOP,
        w: textColW,
        h: 0.06,
        fill: { color: palette.accent },
        line: { type: 'none' },
      });

      const innerPadX = 0.24;
      const innerW = textColW - innerPadX * 2;
      const count = Math.max(1, bullets.length);
      const hasBottomContextBlock =
        count === 1 &&
        Boolean(paper.abstractSnippet) &&
        !isNearDuplicateText(paper.abstractSnippet || '', bullets[0]?.headline || '');
      const availPanelH = hasBottomContextBlock ? topZoneH - 1.92 : topZoneH - 0.32;

      // Allocate vertical height proportionally to each bullet's actual text weight (prevents overlap & empty voids!)
      const weights = bullets.map((b) =>
        Math.max(1.2, Math.min(4.2, measureCjkUnits(b.headline) / 28 + (b.detail && count <= 2 ? 1.1 : 0) + (b.comment ? 0.6 : 0))),
      );
      const totalWeight = weights.reduce((a, c) => a + c, 0) || 1;
      let cursorY = BODY_TOP + 0.18;

      bullets.forEach((b, bIdx) => {
        const slotH = Math.max(1.1, (availPanelH * weights[bIdx]) / totalWeight);
        const sy = cursorY;
        cursorY += slotH;
        const sem = COLOR_SEMANTICS[b.color] || COLOR_SEMANTICS.yellow;

        if (bIdx > 0) {
          slide.addShape(pptx.ShapeType.line, {
            x: textX + innerPadX,
            y: sy - 0.05,
            w: innerW,
            h: 0,
            line: { color: palette.border, width: 0.6 },
          });
        }

        // Sleek typographic tag + page locator
        slide.addText(b.tag, {
          x: textX + innerPadX,
          y: sy + 0.02,
          w: innerW - 0.72,
          h: 0.24,
          fontFace: fontMain,
          fontSize: 10.5,
          bold: true,
          color: sem.hex,
          margin: 0,
        });
        if (b.pageNum) {
          slide.addText(`P.${b.pageNum}`, {
            x: textX + textColW - innerPadX - 0.66,
            y: sy + 0.02,
            w: 0.66,
            h: 0.24,
            fontFace: fontLatin,
            fontSize: 10,
            bold: true,
            color: palette.muted,
            align: 'right',
            margin: 0,
          });
        }

        const textBoxH = Math.max(0.65, slotH - 0.36);
        const showDetail = Boolean(b.detail) && (count <= 2 || plan.language === 'bilingual') && textBoxH >= 1.25;
        const showComment = Boolean(b.comment) && textBoxH >= 1.1;
        const bodyFontSize = count === 1 ? 14 : count === 2 ? 12.5 : 11.5;

        const detailBudgetH = showDetail ? Math.min(textBoxH * 0.38, 1.05) : 0;
        const commentBudgetH = showComment ? 0.34 : 0;
        const mainBudgetH = Math.max(0.55, textBoxH - detailBudgetH - commentBudgetH - 0.06);

        const fittedHeadline = fitTextToBox(b.headline, innerW, mainBudgetH, bodyFontSize, 1.3);
        const runs: PptxGenJS.TextProps[] = [
          {
            text: fittedHeadline,
            options: {
              fontFace: fontMain,
              fontSize: bodyFontSize,
              bold: false,
              color: palette.text,
              breakLine: showDetail || showComment,
              paraSpaceAfter: showDetail || showComment ? 5 : 0,
            },
          },
        ];
        if (showDetail && b.detail) {
          const detailFs = Math.max(10, bodyFontSize - 2);
          const fittedDetail = fitTextToBox(b.detail, innerW, detailBudgetH, detailFs, 1.25);
          runs.push({
            text: `“${fittedDetail}”`,
            options: {
              fontFace: fontLatin,
              fontSize: detailFs,
              italic: true,
              color: palette.muted,
              breakLine: showComment,
              paraSpaceAfter: showComment ? 4 : 0,
            },
          });
        }
        if (showComment && b.comment) {
          runs.push({
            text: `注：${fitTextToBox(b.comment, innerW, commentBudgetH, 10.5, 1.2)}`,
            options: {
              fontFace: fontMain,
              fontSize: 10.5,
              bold: true,
              color: palette.accent,
            },
          });
        }

        slide.addText(runs, {
          x: textX + innerPadX,
          y: sy + 0.28,
          w: innerW,
          h: textBoxH,
          valign: 'top',
          lineSpacingMultiple: 1.3,
          margin: 0,
        });
      });

      // If single-bullet slide still has ample bottom room and paper has abstractSnippet, add Paper Context block cleanly
      if (hasBottomContextBlock && paper.abstractSnippet) {
        const ctxY = BODY_TOP + topZoneH - 1.55;
        slide.addShape(pptx.ShapeType.line, {
          x: textX + innerPadX,
          y: ctxY - 0.1,
          w: innerW,
          h: 0,
          line: { color: palette.border, width: 0.6 },
        });
        slide.addText(
          [
            {
              text: `${plan.language === 'en' ? 'CONTEXT & SCOPE' : '论文摘要背景'}\n`,
              options: { fontFace: fontMain, fontSize: 9.5, bold: true, color: palette.accent, paraSpaceAfter: 3 },
            },
            {
              text: fitTextToBox(paper.abstractSnippet, innerW, 1.15, 10.5, 1.28),
              options: { fontFace: fontMain, fontSize: 10.5, color: palette.muted },
            },
          ],
          {
            x: textX + innerPadX,
            y: ctxY,
            w: innerW,
            h: 1.45,
            valign: 'top',
            lineSpacingMultiple: 1.28,
            margin: 0,
          },
        );
      }

      // 3. Full-Width Bottom Governing Conclusion Band
      const hasMetrics = paper.keyMetrics.length > 0 && partIdx === 1;
      const bandCopy =
        count === 1 && isNearDuplicateText(slideTakeaway, bullets[0]?.headline || '') && paper.keyMetrics.length > 0
          ? `${condenseText(paper.title, 58)} — ${paper.keyMetrics.slice(0, 3).join(' · ')}`
          : fitTextToBox(slideTakeaway, hasMetrics ? 8.75 : CONTENT_W - 0.44, bandH - 0.34, 13.5, 1.24);
      slide.addShape(pptx.ShapeType.rect, {
        x: MARGIN_X,
        y: bandY,
        w: CONTENT_W,
        h: bandH,
        fill: { color: palette.isDark ? palette.surfaceAlt : palette.primary },
        line: { type: 'none' },
      });
      slide.addShape(pptx.ShapeType.rect, {
        x: MARGIN_X,
        y: bandY,
        w: 0.08,
        h: bandH,
        fill: { color: palette.accentBright },
        line: { type: 'none' },
      });
      slide.addText(
        [
          {
            text: `${partIdx === 1 ? (plan.language === 'en' ? 'CORE TAKEAWAY' : '核心结论') : plan.language === 'en' ? 'KEY FINDING' : '本页要点'}\n`,
            options: { fontFace: fontMain, fontSize: 9.5, bold: true, color: palette.accentBright, paraSpaceAfter: 2 },
          },
          {
            text: bandCopy,
            options: { fontFace: fontMain, fontSize: 13.5, bold: true, color: 'FFFFFF' },
          },
        ],
        {
          x: MARGIN_X + 0.24,
          y: bandY + 0.08,
          w: hasMetrics ? 8.75 : CONTENT_W - 0.44,
          h: bandH - 0.16,
          valign: 'middle',
          lineSpacingMultiple: 1.24,
          margin: 0,
        },
      );

      if (hasMetrics) {
        slide.addShape(pptx.ShapeType.line, {
          x: MARGIN_X + 9.15,
          y: bandY + 0.16,
          w: 0,
          h: bandH - 0.32,
          line: { color: 'FFFFFF', width: 0.6, transparency: 65 },
        });
        slide.addText(
          [
            {
              text: `${plan.language === 'en' ? 'BENCHMARK' : '关键指标'}\n`,
              options: { fontFace: fontMain, fontSize: 9, bold: true, color: 'CBD5E1', paraSpaceAfter: 2 },
            },
            {
              text: paper.keyMetrics.slice(0, 2).join('  ·  '),
              options: { fontFace: fontLatin, fontSize: 15, bold: true, color: palette.accentBright },
            },
          ],
          {
            x: MARGIN_X + 9.35,
            y: bandY + 0.08,
            w: CONTENT_W - 9.52,
            h: bandH - 0.16,
            valign: 'middle',
            margin: 0,
          },
        );
      }
    } else {
      // ---------------------------------------------------------------------
      // MODE B: Pure-Editorial Asymmetric Layouts (Zero Mechanical 2×2 Grids!)
      // ---------------------------------------------------------------------
      const useAnchorSplit = bullets.length <= 2 || (bullets.length === 3 && globalIdx % 2 === 0);

      if (useAnchorSplit) {
        // Layout B1: Left Editorial Anchor Column (35%) + Right Spacious Evidence Blocks (62%)
        const leftW = 4.22;
        const rightX = MARGIN_X + leftW + 0.3;
        const rightW = CONTENT_W - leftW - 0.3;

        // Left Anchor Panel (flat solid tint fill, crisp top accent rule)
        slide.addShape(pptx.ShapeType.rect, {
          x: MARGIN_X,
          y: BODY_TOP,
          w: leftW,
          h: BODY_H,
          fill: { color: palette.surface },
          line: { type: 'none' },
        });
        slide.addShape(pptx.ShapeType.rect, {
          x: MARGIN_X,
          y: BODY_TOP,
          w: leftW,
          h: 0.07,
          fill: { color: palette.accent },
          line: { type: 'none' },
        });

        slide.addText(
          partIdx === 1
            ? plan.language === 'en'
              ? 'CORE TAKEAWAY'
              : '核心结论提炼'
            : plan.language === 'en'
              ? 'EVIDENCE CONTINUATION'
              : '核心证据延续',
          {
            x: MARGIN_X + 0.26,
            y: BODY_TOP + 0.22,
            w: leftW - 0.52,
            h: 0.26,
            fontFace: fontMain,
            fontSize: 10.5,
            bold: true,
            color: palette.accent,
            margin: 0,
          },
        );

        // Editorial Pull-Quote Takeaway
        slide.addText(slideTakeaway, {
          x: MARGIN_X + 0.26,
          y: BODY_TOP + 0.56,
          w: leftW - 0.52,
          h: 1.95,
          fontFace: fontMain,
          fontSize: slideTakeaway.length > 72 ? 14.5 : 16,
          bold: true,
          color: palette.isDark ? 'F8FAFC' : palette.primary,
          valign: 'top',
          lineSpacingMultiple: 1.38,
          margin: 0,
        });

        // Subtle divider inside left anchor
        const midDivY = BODY_TOP + 2.66;
        slide.addShape(pptx.ShapeType.line, {
          x: MARGIN_X + 0.26,
          y: midDivY,
          w: leftW - 0.52,
          h: 0,
          line: { color: palette.border, width: 0.75 },
        });

        // Lower-left zone: Big Typographic Quantitative Metrics OR Abstract Context
        if (paper.keyMetrics.length > 0) {
          slide.addText(plan.language === 'en' ? 'KEY QUANTITATIVE METRICS' : '关键量化指标', {
            x: MARGIN_X + 0.26,
            y: midDivY + 0.16,
            w: leftW - 0.52,
            h: 0.24,
            fontFace: fontMain,
            fontSize: 10,
            bold: true,
            color: palette.muted,
            margin: 0,
          });
          const mList = paper.keyMetrics.slice(0, 4);
          const mCols = mList.length === 1 ? 1 : 2;
          const mCellW = (leftW - 0.52 - (mCols === 2 ? 0.16 : 0)) / mCols;
          mList.forEach((mVal, mIdx) => {
            const col = mIdx % mCols;
            const row = Math.floor(mIdx / mCols);
            const mx = MARGIN_X + 0.26 + col * (mCellW + 0.16);
            const my = midDivY + 0.5 + row * 0.84;
            slide.addShape(pptx.ShapeType.rect, {
              x: mx,
              y: my,
              w: mCellW,
              h: 0.7,
              fill: { color: palette.cardBg },
              line: { color: palette.border, width: 0.6 },
            });
            slide.addText(mVal, {
              x: mx + 0.1,
              y: my,
              w: mCellW - 0.2,
              h: 0.7,
              fontFace: fontLatin,
              fontSize: mVal.length > 13 ? 13 : 16,
              bold: true,
              color: palette.accent,
              align: 'center',
              valign: 'middle',
              margin: 0,
            });
          });
        } else if (paper.abstractSnippet) {
          slide.addText(
            [
              {
                text: `${plan.language === 'en' ? 'PAPER CONTEXT' : '研究背景与摘要'}\n`,
                options: { fontFace: fontMain, fontSize: 10, bold: true, color: palette.muted, paraSpaceAfter: 5 },
              },
              {
                text: paper.abstractSnippet,
                options: { fontFace: fontMain, fontSize: 11.5, color: palette.text },
              },
            ],
            {
              x: MARGIN_X + 0.26,
              y: midDivY + 0.18,
              w: leftW - 0.52,
              h: 2.0,
              valign: 'top',
              lineSpacingMultiple: 1.35,
              margin: 0,
            },
          );
        }

        // Grounded citation / tags at bottom of left panel
        const tagLine = paper.tags?.length ? paper.tags.slice(0, 3).map((t) => `#${t}`).join('  ') : paper.citationLine;
        slide.addText(condenseText(tagLine, 46), {
          x: MARGIN_X + 0.26,
          y: BODY_BOTTOM - 0.44,
          w: leftW - 0.52,
          h: 0.28,
          fontFace: fontMain,
          fontSize: 9.5,
          color: palette.muted,
          valign: 'middle',
          margin: 0,
        });

        // Right Spacious Evidence Stack (fills 100% of BODY_H cleanly!)
        const count = Math.max(1, bullets.length);
        const gapY = 0.22;
        const rowH = (BODY_H - gapY * (count - 1)) / count;

        bullets.forEach((b, bIdx) => {
          const cy = BODY_TOP + bIdx * (rowH + gapY);
          const sem = COLOR_SEMANTICS[b.color] || COLOR_SEMANTICS.yellow;

          slide.addShape(pptx.ShapeType.rect, {
            x: rightX,
            y: cy,
            w: rightW,
            h: rowH,
            fill: { color: palette.cardBg },
            line: { color: palette.border, width: 0.75 },
          });
          slide.addShape(pptx.ShapeType.rect, {
            x: rightX,
            y: cy,
            w: 0.07,
            h: rowH,
            fill: { color: sem.hex },
            line: { type: 'none' },
          });

          // Sleek typographic category kicker + page number
          slide.addText(`${String(bIdx + 1).padStart(2, '0')}  ·  ${b.tag}`, {
            x: rightX + 0.28,
            y: cy + 0.18,
            w: rightW - 1.25,
            h: 0.26,
            fontFace: fontMain,
            fontSize: 11,
            bold: true,
            color: sem.hex,
            margin: 0,
          });
          if (b.pageNum) {
            slide.addText(`P.${b.pageNum}`, {
              x: rightX + rightW - 0.96,
              y: cy + 0.18,
              w: 0.72,
              h: 0.26,
              fontFace: fontLatin,
              fontSize: 10.5,
              bold: true,
              color: palette.muted,
              align: 'right',
              margin: 0,
            });
          }

          const bodyFs = count === 1 ? 15.5 : count === 2 ? 14 : 13;
          const availH = Math.max(0.7, rowH - 0.68);
          const textW = rightW - 0.54;
          const showDet = Boolean(b.detail) && availH >= 1.35;
          const showCom = Boolean(b.comment) && availH >= 1.05;
          const detH = showDet ? Math.min(availH * 0.36, 1.0) : 0;
          const comH = showCom ? 0.36 : 0;
          const mainH = Math.max(0.55, availH - detH - comH - 0.08);
          const runs: PptxGenJS.TextProps[] = [
            {
              text: fitTextToBox(b.headline, textW, mainH, bodyFs, 1.36),
              options: {
                fontFace: fontMain,
                fontSize: bodyFs,
                bold: false,
                color: palette.text,
                breakLine: showDet || showCom,
                paraSpaceAfter: showDet ? 7 : showCom ? 5 : 0,
              },
            },
          ];
          if (showDet && b.detail) {
            const detFs = Math.max(10.5, bodyFs - 2.5);
            runs.push({
              text: `“${fitTextToBox(b.detail, textW, detH, detFs, 1.28)}”`,
              options: {
                fontFace: fontLatin,
                fontSize: detFs,
                italic: true,
                color: palette.muted,
                breakLine: showCom,
                paraSpaceAfter: showCom ? 5 : 0,
              },
            });
          }
          if (showCom && b.comment) {
            runs.push({
              text: `${plan.language === 'en' ? 'Note: ' : '个人批注：'}${fitTextToBox(b.comment, textW, comH, 11, 1.2)}`,
              options: {
                fontFace: fontMain,
                fontSize: 11,
                bold: true,
                color: palette.accent,
              },
            });
          }

          slide.addText(runs, {
            x: rightX + 0.28,
            y: cy + 0.52,
            w: textW,
            h: availH,
            valign: 'top',
            lineSpacingMultiple: 1.36,
            margin: 0,
          });
        });
      } else {
        // Layout B2: Top Deep-Ink Governing Band + Asymmetric / Clean 2-Column Evidence Grid
        const topBandH = 0.92;
        const hasMetrics = paper.keyMetrics.length > 0 && partIdx === 1;
        slide.addShape(pptx.ShapeType.rect, {
          x: MARGIN_X,
          y: BODY_TOP,
          w: CONTENT_W,
          h: topBandH,
          fill: { color: palette.isDark ? palette.surfaceAlt : palette.primary },
          line: { type: 'none' },
        });
        slide.addShape(pptx.ShapeType.rect, {
          x: MARGIN_X,
          y: BODY_TOP,
          w: 0.08,
          h: topBandH,
          fill: { color: palette.accentBright },
          line: { type: 'none' },
        });
        slide.addText(
          [
            {
              text: `${partIdx === 1 ? (plan.language === 'en' ? 'CORE TAKEAWAY' : '核心结论') : plan.language === 'en' ? 'KEY EVIDENCE' : '核心证据延续'}\n`,
              options: { fontFace: fontMain, fontSize: 9.5, bold: true, color: palette.accentBright, paraSpaceAfter: 2 },
            },
            {
              text: slideTakeaway,
              options: { fontFace: fontMain, fontSize: 13.5, bold: true, color: 'FFFFFF' },
            },
          ],
          {
            x: MARGIN_X + 0.24,
            y: BODY_TOP + 0.08,
            w: hasMetrics ? 8.7 : CONTENT_W - 0.44,
            h: topBandH - 0.16,
            valign: 'middle',
            lineSpacingMultiple: 1.24,
            margin: 0,
          },
        );
        if (hasMetrics) {
          slide.addText(paper.keyMetrics.slice(0, 3).join('  ·  '), {
            x: MARGIN_X + 9.1,
            y: BODY_TOP + 0.1,
            w: CONTENT_W - 9.32,
            h: topBandH - 0.2,
            fontFace: fontLatin,
            fontSize: 13.5,
            bold: true,
            color: palette.accentBright,
            align: 'right',
            valign: 'middle',
            margin: 0,
          });
        }

        const gridY = BODY_TOP + topBandH + 0.24;
        const gridH = BODY_BOTTOM - gridY; // 4.50"
        const gapX = 0.28;
        const gapY = 0.22;
        const colW = (CONTENT_W - gapX) / 2;

        const renderEvidenceBlock = (
          b: MeetingSlideBullet,
          bIdx: number,
          bx: number,
          by: number,
          bw: number,
          bh: number,
          tinted: boolean,
        ) => {
          const sem = COLOR_SEMANTICS[b.color] || COLOR_SEMANTICS.yellow;
          slide.addShape(pptx.ShapeType.rect, {
            x: bx,
            y: by,
            w: bw,
            h: bh,
            fill: { color: tinted ? palette.surface : palette.cardBg },
            line: tinted ? { type: 'none' } : { color: palette.border, width: 0.75 },
          });
          slide.addShape(pptx.ShapeType.rect, {
            x: bx,
            y: by,
            w: bw,
            h: 0.055,
            fill: { color: sem.hex },
            line: { type: 'none' },
          });

          slide.addText(`${String(bIdx + 1).padStart(2, '0')}  ·  ${b.tag}`, {
            x: bx + 0.24,
            y: by + 0.16,
            w: bw - 1.15,
            h: 0.26,
            fontFace: fontMain,
            fontSize: 11,
            bold: true,
            color: sem.hex,
            margin: 0,
          });
          if (b.pageNum) {
            slide.addText(`P.${b.pageNum}`, {
              x: bx + bw - 0.9,
              y: by + 0.16,
              w: 0.66,
              h: 0.26,
              fontFace: fontLatin,
              fontSize: 10,
              bold: true,
              color: palette.muted,
              align: 'right',
              margin: 0,
            });
          }

          const bodyFs = bh > 3.2 ? 14.5 : 13;
          const availH = Math.max(0.65, bh - 0.62);
          const textW = bw - 0.48;
          const showDet = Boolean(b.detail) && availH >= 1.35;
          const showCom = Boolean(b.comment) && availH >= 1.05;
          const detH = showDet ? Math.min(availH * 0.36, 0.95) : 0;
          const comH = showCom ? 0.34 : 0;
          const mainH = Math.max(0.55, availH - detH - comH - 0.08);
          const runs: PptxGenJS.TextProps[] = [
            {
              text: fitTextToBox(b.headline, textW, mainH, bodyFs, 1.34),
              options: {
                fontFace: fontMain,
                fontSize: bodyFs,
                bold: false,
                color: palette.text,
                breakLine: showDet || showCom,
                paraSpaceAfter: showDet || showCom ? 6 : 0,
              },
            },
          ];
          if (showDet && b.detail) {
            const detFs = Math.max(10.5, bodyFs - 2);
            runs.push({
              text: `“${fitTextToBox(b.detail, textW, detH, detFs, 1.25)}”`,
              options: {
                fontFace: fontLatin,
                fontSize: detFs,
                italic: true,
                color: palette.muted,
                breakLine: showCom,
                paraSpaceAfter: showCom ? 5 : 0,
              },
            });
          }
          if (showCom && b.comment) {
            runs.push({
              text: `${plan.language === 'en' ? 'Note: ' : '注：'}${fitTextToBox(b.comment, textW, comH, 10.5, 1.2)}`,
              options: {
                fontFace: fontMain,
                fontSize: 10.5,
                bold: true,
                color: palette.accent,
              },
            });
          }

          slide.addText(runs, {
            x: bx + 0.24,
            y: by + 0.48,
            w: textW,
            h: availH,
            valign: 'top',
            lineSpacingMultiple: 1.34,
            margin: 0,
          });
        };

        if (bullets.length === 3) {
          // Asymmetric 1 tall feature block on left + 2 stacked blocks on right!
          renderEvidenceBlock(bullets[0], 0, MARGIN_X, gridY, colW, gridH, true);
          const halfH = (gridH - gapY) / 2;
          renderEvidenceBlock(bullets[1], 1, MARGIN_X + colW + gapX, gridY, colW, halfH, false);
          renderEvidenceBlock(bullets[2], 2, MARGIN_X + colW + gapX, gridY + halfH + gapY, colW, halfH, false);
        } else {
          // 4 bullets: Clean editorial 2×2 with subtle alternating tint
          const halfH = (gridH - gapY) / 2;
          bullets.slice(0, 4).forEach((b, bIdx) => {
            const col = bIdx % 2;
            const row = Math.floor(bIdx / 2);
            const bx = MARGIN_X + col * (colW + gapX);
            const by = gridY + row * (halfH + gapY);
            renderEvidenceBlock(b, bIdx, bx, by, colW, halfH, (row + col) % 2 === 0);
          });
        }
      }
    }

    slide.addNotes(paper.speakerNotes);
  }

  // =========================================================================
  // Cross-Paper Comparative Matrix Slide(s) — Academic Three-Line Table (三线表)!
  // =========================================================================
  comparisonChunks.forEach((rowsChunk, cIdx) => {
    slideIdx += 1;
    const slide = pptx.addSlide();
    const titleText =
      plan.language === 'en'
        ? `Cross-Paper Comparative Matrix${comparisonChunks.length > 1 ? ` (${cIdx + 1}/${comparisonChunks.length})` : ''}`
        : `多篇文献横向对比矩阵${comparisonChunks.length > 1 ? ` (${cIdx + 1}/${comparisonChunks.length})` : ''}`;
    addEditorialChrome(
      slide,
      titleText,
      plan.language === 'en' ? 'COMPARATIVE MATRIX' : '横向对比 · COMPARATIVE MATRIX',
      `${plan.comparisonRows.length} ${plan.language === 'en' ? 'Studies Compared' : '篇文献多维对照'}`,
      '',
    );
    previews.push({
      index: slideIdx,
      title: titleText,
      kind: 'comparison',
      meta: `${rowsChunk.length} 篇三线表对比`,
    });

    const headers =
      plan.language === 'en'
        ? ['Paper', 'Research Focus', 'Strategy / Method', 'Key Findings & Metrics', 'Boundary / Insights']
        : ['文献', '研究焦点', '核心策略 / 方法', '关键发现与指标', '边界 / 个人思考'];

    const noBorder: PptxGenJS.BorderProps = { type: 'none' };
    const topHeavy: PptxGenJS.BorderProps = {
      type: 'solid',
      color: palette.isDark ? palette.accent : palette.primary,
      pt: 1.75,
    };
    const midHeavy: PptxGenJS.BorderProps = {
      type: 'solid',
      color: palette.isDark ? palette.accent : palette.primary,
      pt: 1.25,
    };
    const thinRow: PptxGenJS.BorderProps = { type: 'solid', color: palette.border, pt: 0.5 };

    const tableRows: PptxGenJS.TableRow[] = [
      headers.map((text) => ({
        text,
        options: {
          bold: true,
          fontFace: fontMain,
          fontSize: 12,
          color: palette.isDark ? 'F8FAFC' : palette.primary,
          fill: { color: palette.surfaceAlt },
          border: [topHeavy, noBorder, midHeavy, noBorder] as [
            PptxGenJS.BorderProps,
            PptxGenJS.BorderProps,
            PptxGenJS.BorderProps,
            PptxGenJS.BorderProps,
          ],
          align: 'left' as const,
          valign: 'middle' as const,
          margin: [8, 10, 8, 10] as [number, number, number, number],
        },
      })),
    ];

    rowsChunk.forEach((r, rIdx) => {
      const isLast = rIdx === rowsChunk.length - 1;
      const rowBg = rIdx % 2 === 1 ? palette.tableAltBg : palette.cardBg;
      const bottomRule = isLast ? topHeavy : thinRow;
      const cells = [
        { text: r.paperLabel, bold: true, color: palette.isDark ? palette.accentBright : palette.primary },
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
            fontSize: rowsChunk.length <= 3 ? 12 : 11,
            color: c.color,
            fill: { color: rowBg },
            border: [noBorder, noBorder, bottomRule, noBorder] as [
              PptxGenJS.BorderProps,
              PptxGenJS.BorderProps,
              PptxGenJS.BorderProps,
              PptxGenJS.BorderProps,
            ],
            align: 'left' as const,
            valign: 'middle' as const,
            margin: [8, 10, 8, 10] as [number, number, number, number],
          },
        })),
      );
    });

    const headerRowH = 0.56;
    const dataRowH = rowsChunk.length <= 2 ? 1.38 : rowsChunk.length === 3 ? 1.12 : 0.98;
    const tableTotalH = headerRowH + dataRowH * rowsChunk.length;

    slide.addTable(tableRows, {
      x: MARGIN_X,
      y: BODY_TOP,
      w: CONTENT_W,
      colW: [2.15, 2.05, 2.75, 2.86, 2.403],
      rowH: [headerRowH, ...rowsChunk.map(() => dataRowH)],
      autoPage: false,
    });

    // Bottom Comparative Pattern Synthesis Band (fills remaining canvas cleanly — zero hollow bottom!)
    const synthY = BODY_TOP + tableTotalH + 0.26;
    const synthH = BODY_BOTTOM - synthY;
    if (synthH >= 1.25) {
      const cols = [
        {
          kicker: plan.language === 'en' ? '01 · COMMON TREND' : '01 · 跨文献共性规律',
          accent: palette.accent,
          body:
            plan.synthesisInsights[0] ||
            (plan.language === 'en'
              ? 'Complementary pathways targeting performance and processability.'
              : '多篇研究围绕性能突破与绿色/稳定工艺展开协同优化。'),
        },
        {
          kicker: plan.language === 'en' ? '02 · KEY DIVERGENCE' : '02 · 技术路径差异',
          accent: palette.primary,
          body:
            plan.synthesisInsights[1] ||
            (rowsChunk.length >= 2
              ? `${rowsChunk[0].paperLabel} 侧重${condenseText(rowsChunk[0].focus, 18)}；${rowsChunk[1].paperLabel} 侧重${condenseText(rowsChunk[1].focus, 18)}。`
              : '不同文献在材料体系与表征重点上形成互补。'),
        },
        {
          kicker: plan.language === 'en' ? '03 · LAB TRANSFER' : '03 · 课题组可迁移启发',
          accent: palette.highlight,
          body:
            plan.discussionQuestions[0] ||
            (plan.language === 'en'
              ? 'Prioritize reproducible process controls in upcoming lab trials.'
              : '建议优先评估关键工艺窗口在我们现有实验平台上的可复现性。'),
        },
      ];

      const gap = 0.24;
      const boxW = (CONTENT_W - gap * 2) / 3;
      cols.forEach((col, i) => {
        const bx = MARGIN_X + i * (boxW + gap);
        slide.addShape(pptx.ShapeType.rect, {
          x: bx,
          y: synthY,
          w: boxW,
          h: synthH,
          fill: { color: palette.surface },
          line: { type: 'none' },
        });
        slide.addShape(pptx.ShapeType.rect, {
          x: bx,
          y: synthY,
          w: boxW,
          h: 0.055,
          fill: { color: col.accent },
          line: { type: 'none' },
        });
        slide.addText(col.kicker, {
          x: bx + 0.2,
          y: synthY + 0.14,
          w: boxW - 0.4,
          h: 0.26,
          fontFace: fontMain,
          fontSize: 10.5,
          bold: true,
          color: palette.isDark ? palette.accentBright : col.accent,
          margin: 0,
        });
        slide.addText(condenseText(col.body, 96), {
          x: bx + 0.2,
          y: synthY + 0.44,
          w: boxW - 0.4,
          h: Math.max(0.65, synthH - 0.56),
          fontFace: fontMain,
          fontSize: 12,
          color: palette.text,
          valign: 'top',
          lineSpacingMultiple: 1.32,
          margin: 0,
        });
      });
    } else if (synthH >= 0.65) {
      slide.addShape(pptx.ShapeType.rect, {
        x: MARGIN_X,
        y: synthY,
        w: CONTENT_W,
        h: synthH,
        fill: { color: palette.surface },
        line: { type: 'none' },
      });
      slide.addShape(pptx.ShapeType.rect, {
        x: MARGIN_X,
        y: synthY,
        w: 0.07,
        h: synthH,
        fill: { color: palette.accent },
        line: { type: 'none' },
      });
      slide.addText(
        `${plan.language === 'en' ? 'Cross-Paper Synthesis: ' : '横向规律提炼：'}${plan.synthesisInsights[0] || ''}`,
        {
          x: MARGIN_X + 0.24,
          y: synthY + 0.06,
          w: CONTENT_W - 0.4,
          h: synthH - 0.12,
          fontFace: fontMain,
          fontSize: 12,
          bold: true,
          color: palette.text,
          valign: 'middle',
          margin: 0,
        },
      );
    }

    slide.addNotes(
      '【横向对比页演讲提示】\n采用学术三线表逐行对比各文献的研究焦点、核心方法、关键量化结果与适用边界，最后收束到下方三点横向规律与迁移启发。',
    );
  });

  // =========================================================================
  // Final Combined Synthesis Slide (研究创新 · 核心结论 · 组会讨论)
  // =========================================================================
  {
    slideIdx += 1;
    const slide = pptx.addSlide();
    const titleText =
      plan.language === 'en' ? 'Key Synthesis, Implications & Group Discussion' : '综合结论、科研启发与组会讨论';
    addEditorialChrome(
      slide,
      titleText,
      plan.language === 'en' ? 'SYNTHESIS & DISCUSSION' : '综合总结 · 创新启示与讨论',
      plan.language === 'en' ? 'Conclusions · Transfer · Open Q&A' : '核心结论 · 创新启示 · 组会互动',
      '',
    );
    previews.push({
      index: slideIdx,
      title: titleText,
      kind: 'synthesis',
      meta: `${plan.synthesisInsights.length} 条洞察 · ${plan.discussionQuestions.length} 个讨论题`,
    });

    // Top Governing Conclusion Hero Band
    const heroH = 1.08;
    const governingLine =
      plan.executiveSummary[0] ||
      plan.synthesisInsights[0] ||
      (plan.language === 'en'
        ? 'Synthesizing core evidence and actionable directions for our research group.'
        : '立足多篇核心文献实证证据，提炼可迁移技术路线与下一步对照验证方向。');

    slide.addShape(pptx.ShapeType.rect, {
      x: MARGIN_X,
      y: BODY_TOP,
      w: CONTENT_W,
      h: heroH,
      fill: { color: palette.isDark ? palette.surfaceAlt : palette.primary },
      line: { type: 'none' },
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: MARGIN_X,
      y: BODY_TOP,
      w: 0.09,
      h: heroH,
      fill: { color: palette.accentBright },
      line: { type: 'none' },
    });
    slide.addText(
      [
        {
          text: `${plan.language === 'en' ? 'GOVERNING CONCLUSION' : '核心统领结论'}\n`,
          options: { fontFace: fontMain, fontSize: 9.5, bold: true, color: palette.accentBright, paraSpaceAfter: 3 },
        },
        {
          text: condenseText(governingLine, 130),
          options: { fontFace: fontMain, fontSize: 14.5, bold: true, color: 'FFFFFF' },
        },
      ],
      {
        x: MARGIN_X + 0.28,
        y: BODY_TOP + 0.1,
        w: CONTENT_W - 0.5,
        h: heroH - 0.2,
        valign: 'middle',
        lineSpacingMultiple: 1.28,
        margin: 0,
      },
    );

    // Bottom Asymmetric Two-Zone Composition
    const zoneY = BODY_TOP + heroH + 0.28;
    const zoneH = BODY_BOTTOM - zoneY; // 4.30"
    const leftW = 6.48;
    const rightX = MARGIN_X + leftW + 0.36;
    const rightW = CONTENT_W - leftW - 0.36; // 5.37"

    // Left Open-Canvas Editorial Column: Core Insights & Innovation Takeaways
    slide.addText(plan.language === 'en' ? 'Core Findings & Innovation Takeaways' : '核心总结与创新启示', {
      x: MARGIN_X,
      y: zoneY,
      w: leftW,
      h: 0.36,
      fontFace: fontMain,
      fontSize: 15.5,
      bold: true,
      color: palette.isDark ? 'F8FAFC' : palette.primary,
      margin: 0,
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: MARGIN_X,
      y: zoneY + 0.4,
      w: 1.4,
      h: 0.045,
      fill: { color: palette.accent },
      line: { type: 'none' },
    });

    const insights = plan.synthesisInsights.slice(0, 4);
    const insAvailH = zoneH - 0.58;
    const insStep = insAvailH / Math.max(1, insights.length);

    insights.forEach((txt, i) => {
      const y = zoneY + 0.56 + i * insStep;
      if (i > 0) {
        slide.addShape(pptx.ShapeType.line, {
          x: MARGIN_X,
          y: y - 0.08,
          w: leftW,
          h: 0,
          line: { color: palette.border, width: 0.6 },
        });
      }
      slide.addText(String(i + 1).padStart(2, '0'), {
        x: MARGIN_X,
        y: y + 0.02,
        w: 0.54,
        h: 0.38,
        fontFace: fontLatin,
        fontSize: 17,
        bold: true,
        color: palette.accent,
        margin: 0,
      });
      slide.addText(txt, {
        x: MARGIN_X + 0.62,
        y: y + 0.04,
        w: leftW - 0.68,
        h: Math.max(0.55, insStep - 0.16),
        fontFace: fontMain,
        fontSize: insights.length <= 3 ? 13.5 : 12.5,
        color: palette.text,
        valign: 'top',
        lineSpacingMultiple: 1.32,
        margin: 0,
      });
    });

    // Right Soft-Tinted Designed Panel: Open Discussion & Next Steps
    slide.addShape(pptx.ShapeType.rect, {
      x: rightX,
      y: zoneY,
      w: rightW,
      h: zoneH,
      fill: { color: palette.surface },
      line: { type: 'none' },
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: rightX,
      y: zoneY,
      w: rightW,
      h: 0.06,
      fill: { color: palette.highlight },
      line: { type: 'none' },
    });
    slide.addText(plan.language === 'en' ? 'Group Discussion & Next Steps' : '组会讨论与下一步验证', {
      x: rightX + 0.26,
      y: zoneY + 0.18,
      w: rightW - 0.52,
      h: 0.34,
      fontFace: fontMain,
      fontSize: 15,
      bold: true,
      color: palette.highlight,
      margin: 0,
    });

    const questions = plan.discussionQuestions.slice(0, 4);
    const qAvailH = zoneH - 0.7;
    const qStep = qAvailH / Math.max(1, questions.length);

    questions.forEach((q, i) => {
      const y = zoneY + 0.64 + i * qStep;
      if (i > 0) {
        slide.addShape(pptx.ShapeType.line, {
          x: rightX + 0.26,
          y: y - 0.08,
          w: rightW - 0.52,
          h: 0,
          line: { color: palette.border, width: 0.6 },
        });
      }
      slide.addText(`Q${i + 1}`, {
        x: rightX + 0.26,
        y: y + 0.04,
        w: 0.44,
        h: 0.3,
        fontFace: fontLatin,
        fontSize: 12.5,
        bold: true,
        color: palette.highlight,
        margin: 0,
      });
      slide.addText(q, {
        x: rightX + 0.74,
        y: y + 0.04,
        w: rightW - 1.0,
        h: Math.max(0.55, qStep - 0.18),
        fontFace: fontMain,
        fontSize: questions.length <= 3 ? 13 : 12,
        color: palette.text,
        valign: 'top',
        lineSpacingMultiple: 1.32,
        margin: 0,
      });
    });

    slide.addNotes(
      '【综合总结与讨论页演讲提示】\n先用顶部统领结论回扣本次汇报的核心问题，再依次展开左侧创新启发，最后抛出右侧讨论问题引导课题组交流。\n\n' +
        insights.map((x, i) => `${i + 1}. ${x}`).join('\n') +
        '\n\n讨论问题：\n' +
        questions.map((x, i) => `Q${i + 1}: ${x}`).join('\n'),
    );
  }

  // =========================================================================
  // Closing References & Q&A Slide (Balanced Editorial Layout — Zero Empty Box!)
  // =========================================================================
  const finalRefChunks = refChunks.length > 0 ? refChunks : [[]];
  finalRefChunks.forEach((chunk, rIdx) => {
    slideIdx += 1;
    const slide = pptx.addSlide();
    const isLastRefSlide = rIdx === finalRefChunks.length - 1;
    const titleText =
      plan.language === 'en'
        ? `References${isLastRefSlide ? ' & Q&A' : ` (${rIdx + 1}/${finalRefChunks.length})`}`
        : `参考文献${isLastRefSlide ? '与交流致谢' : ` (${rIdx + 1}/${finalRefChunks.length})`}`;
    addEditorialChrome(
      slide,
      titleText,
      plan.language === 'en' ? 'REFERENCES' : '参考文献 · REFERENCES',
      plan.language === 'en' ? 'Thank You · Q&A' : '感谢聆听 · 欢迎指正',
      '',
    );
    previews.push({
      index: slideIdx,
      title: titleText,
      kind: 'references',
      meta: `${chunk.length} 条引用`,
    });

    const refColW = isLastRefSlide ? 7.82 : CONTENT_W;
    slide.addText(
      plan.language === 'en'
        ? `SELECTED BIBLIOGRAPHY (${chunk.length})`
        : `本次汇报引用文献（共 ${chunk.length} 篇）`,
      {
        x: MARGIN_X,
        y: BODY_TOP,
        w: refColW,
        h: 0.28,
        fontFace: fontMain,
        fontSize: 10.5,
        bold: true,
        color: palette.accent,
        margin: 0,
      },
    );

    const refFontSize = chunk.length <= 4 ? 12.5 : 11;
    const refRuns: PptxGenJS.TextProps[] =
      chunk.length > 0
        ? chunk.flatMap((r) => buildRichReferenceRuns(r, palette, fontMain, fontLatin, refFontSize))
        : [
            {
              text: plan.language === 'en' ? 'No formal references recorded.' : '暂无参考文献条目。',
              options: { fontFace: fontMain, fontSize: 12.5, color: palette.muted },
            },
          ];

    slide.addText(refRuns, {
      x: MARGIN_X,
      y: BODY_TOP + 0.4,
      w: refColW,
      h: BODY_H - 0.44,
      valign: 'top',
      lineSpacingMultiple: 1.38,
      margin: 0,
    });

    // Right Editorial Q&A Closing Panel on final slide (eliminates the empty white void!)
    if (isLastRefSlide) {
      const qaX = MARGIN_X + refColW + 0.38;
      const qaW = CONTENT_W - refColW - 0.38; // 4.01"
      slide.addShape(pptx.ShapeType.rect, {
        x: qaX,
        y: BODY_TOP,
        w: qaW,
        h: BODY_H,
        fill: { color: palette.isDark ? palette.surfaceAlt : palette.primary },
        line: { type: 'none' },
      });
      slide.addShape(pptx.ShapeType.rect, {
        x: qaX,
        y: BODY_TOP,
        w: qaW,
        h: 0.08,
        fill: { color: palette.accentBright },
        line: { type: 'none' },
      });

      slide.addText('Q & A', {
        x: qaX + 0.34,
        y: BODY_TOP + 0.72,
        w: qaW - 0.68,
        h: 0.68,
        fontFace: fontLatin,
        fontSize: 34,
        bold: true,
        color: 'FFFFFF',
        margin: 0,
      });
      slide.addText(plan.language === 'en' ? 'Thank You for Listening' : '感谢各位老师同学聆听', {
        x: qaX + 0.34,
        y: BODY_TOP + 1.48,
        w: qaW - 0.68,
        h: 0.42,
        fontFace: fontMain,
        fontSize: 16.5,
        bold: true,
        color: palette.accentBright,
        margin: 0,
      });
      slide.addText(
        plan.language === 'en'
          ? 'Questions, feedback, and experimental suggestions are warmly welcome.'
          : '欢迎各位老师与同学批评指正，共同探讨下一步实验验证方案。',
        {
          x: qaX + 0.34,
          y: BODY_TOP + 1.98,
          w: qaW - 0.68,
          h: 0.9,
          fontFace: fontMain,
          fontSize: 12,
          color: 'CBD5E1',
          lineSpacingMultiple: 1.45,
          margin: 0,
        },
      );

      slide.addShape(pptx.ShapeType.line, {
        x: qaX + 0.34,
        y: BODY_TOP + 3.45,
        w: qaW - 0.68,
        h: 0,
        line: { color: 'FFFFFF', width: 0.6, transparency: 70 },
      });

      slide.addText(
        [
          {
            text: `${plan.language === 'en' ? 'Presenter: ' : '汇报人：'}${plan.presenter}\n`,
            options: { fontFace: fontMain, fontSize: 11.5, bold: true, color: 'FFFFFF', paraSpaceAfter: 6 },
          },
          {
            text: `${plan.language === 'en' ? 'Date: ' : '日期：'}${plan.dateStr}\n`,
            options: { fontFace: fontLatin, fontSize: 11, color: 'CBD5E1', paraSpaceAfter: 6 },
          },
          {
            text:
              plan.language === 'en'
                ? `${plan.papers.length} Papers · ${totalBullets} Highlights`
                : `共梳理 ${plan.papers.length} 篇核心文献 · ${totalBullets} 条精读重点`,
            options: { fontFace: fontMain, fontSize: 10.5, color: palette.accentBright },
          },
        ],
        {
          x: qaX + 0.34,
          y: BODY_TOP + 3.7,
          w: qaW - 0.68,
          h: 1.5,
          valign: 'top',
          margin: 0,
        },
      );
    }

    slide.addNotes('参考文献列表源自本地 Zotero 元数据与 PDF 文档信息，斜体期刊格式与 DOI 已自动规范化。');
  });

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  await pptx.writeFile({ fileName: outputPath, compression: true });

  return {
    savedPath: outputPath,
    slideCount: slideIdx,
    slides: previews,
  };
}
