export type TranslationEngine = 'google' | 'llm' | 'deepl' | 'mymemory';

export type TargetLanguage = 'zh-CN' | 'en' | 'zh-TW' | 'ja';

export type HighlightColor = 'yellow' | 'blue' | 'green' | 'pink' | 'purple';

export type ReadingTheme = 'original' | 'sepia' | 'dark';

export interface NormalizedRect {
  /** Normalized [0..1] left coordinate relative to rendered page stage */
  x: number;
  /** Normalized [0..1] top coordinate relative to rendered page stage */
  y: number;
  /** Normalized [0..1] width relative to rendered page stage */
  w: number;
  /** Normalized [0..1] height relative to rendered page stage */
  h: number;
}

export interface PdfHighlightNote {
  id: string;
  pageNum: number;
  originalText: string;
  cleanedText: string;
  translatedText: string;
  engine: string;
  targetLang: TargetLanguage;
  color: HighlightColor;
  comment?: string;
  rects: NormalizedRect[];
  /** PDF user-space rects [x1, y1, x2, y2] with bottom-left origin for Zotero native PDF annotations */
  pdfRects?: Array<[number, number, number, number]>;
  createdAt: number;
  updatedAt: number;
  syncedToZotero?: boolean;
  zoteroNoteKey?: string;
  zoteroAnnotationKey?: string;
}

export interface DocHighlightsFile {
  version: 1;
  docId: string;
  sourcePath: string;
  fileName: string;
  zoteroItemKey?: string;
  zoteroAttachmentKey?: string;
  updatedAt: number;
  highlights: PdfHighlightNote[];
}

export interface TranslationHistoryItem {
  id: string;
  docId?: string;
  sourcePath?: string;
  fileName?: string;
  pageNum: number;
  originalText: string;
  cleanedText: string;
  translatedText: string;
  engine: string;
  targetLang: TargetLanguage;
  rects?: NormalizedRect[];
  pdfRects?: Array<[number, number, number, number]>;
  cached?: boolean;
  timestamp: number;
}

export interface RecentPdfEntry {
  path: string;
  fileName: string;
  openedAt: number;
  lastPage?: number;
  zoteroItemKey?: string;
  zoteroTitle?: string;
  highlightCount?: number;
}

export interface ContextPdfEntry {
  path: string;
  fileName: string;
  source: 'uploaded' | 'artifact' | 'conversation';
  sourceLabel: string;
  updatedAt: number;
  highlightCount: number;
}

export interface LocalQuickPdfEntry {
  path: string;
  fileName: string;
  folderKind?: 'desktop' | 'downloads';
  folderLabel: string;
  subFolder?: string;
  isShortcut?: boolean;
  oversized?: boolean;
  size: number;
  mtimeMs: number;
  modifiedMs?: number;
  addedMs?: number;
  highlightCount: number;
}

export interface TranslatorSettings {
  engine: TranslationEngine;
  targetLang: TargetLanguage;
  /** 'menu' shows [翻译 | 问AI | 引用] choice bar on select; 'auto_translate' pops translation immediately */
  selectActionMode: 'menu' | 'auto_translate';
  autoTranslateOnSelect: boolean;
  cleanPdfLineBreaks: boolean;
  readingTheme: ReadingTheme;
  proxyMode: 'auto' | 'direct' | 'custom';
  customProxyUrl: string;
  // Custom OpenAI-compatible LLM settings
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
  llmSystemPrompt: string;
  // DeepL settings
  deeplApiKey: string;
  // Zotero integration settings
  zoteroDataDir: string;
  zoteroUserId: string;
  zoteroApiKey: string;
  zoteroWriteMode: 'auto' | 'web_api' | 'local_sqlite';
  zoteroAlsoCreatePdfAnnotation: boolean;
  // First-run local connection authorization (stored strictly on user's local machine)
  onboardingCompleted: boolean;
  zoteroConnected: boolean;
  desktopScanEnabled: boolean;
  customLocalDir: string;
}

export interface ZoteroCollection {
  collectionID: number;
  key: string;
  name: string;
  parentCollectionID: number | null;
  parentKey: string | null;
  itemCount: number;
  pdfCount: number;
}

export interface ZoteroAttachmentInfo {
  itemID: number;
  key: string;
  parentItemID: number | null;
  parentKey: string | null;
  linkMode: number;
  contentType: string;
  rawPath: string;
  resolvedPath: string | null;
  fileName: string;
  exists: boolean;
}

export interface ZoteroNoteInfo {
  itemID: number;
  key: string;
  parentItemID: number | null;
  title: string;
  html: string;
  plainText: string;
  dateModified: string;
}

export interface ZoteroAnnotationInfo {
  itemID: number;
  key: string;
  parentAttachmentID: number;
  type: number;
  text: string;
  comment: string;
  color: string;
  pageLabel: string;
  pageIndex: number;
  rects: Array<[number, number, number, number]>;
  dateModified: string;
}

export interface ZoteroItemSummary {
  itemID: number;
  key: string;
  itemType: string;
  title: string;
  authors: string[];
  authorShort: string;
  year: string;
  date: string;
  publication: string;
  doi: string;
  url: string;
  abstract: string;
  tags: string[];
  collectionKeys: string[];
  collectionNames: string[];
  dateAdded: string;
  dateModified: string;
  hasPdf: boolean;
  pdfAttachment: ZoteroAttachmentInfo | null;
  allPdfAttachments: ZoteroAttachmentInfo[];
  noteCount: number;
  annotationCount: number;
}

export interface ZoteroItemDetail extends ZoteroItemSummary {
  notes: ZoteroNoteInfo[];
  annotations: ZoteroAnnotationInfo[];
  citations: {
    apa: string;
    gbt: string;
    bibtex: string;
  };
}

export interface ZoteroStatus {
  available: boolean;
  dataDir: string;
  sqlitePath: string;
  desktopRunning: boolean;
  localApiReachable: boolean;
  webApiConfigured: boolean;
  totalItems: number;
  totalPdfs: number;
  totalCollections: number;
  error?: string;
}

export interface OpenPdfPayload {
  docId: string;
  sourcePath: string;
  fileName: string;
  binaryToken: string;
  totalBytes: number;
  initialPage: number;
  highlights: PdfHighlightNote[];
  zoteroItem: ZoteroItemDetail | null;
  zoteroStatus: ZoteroStatus;
  recentFiles: RecentPdfEntry[];
  contextPdfs: ContextPdfEntry[];
  localPdfs?: LocalQuickPdfEntry[];
  history?: TranslationHistoryItem[];
  settings: PublicTranslatorSettings;
}

export interface PublicTranslatorSettings extends Omit<TranslatorSettings, 'llmApiKey' | 'deeplApiKey' | 'zoteroApiKey'> {
  hasLlmApiKey: boolean;
  llmApiKeyMasked: string;
  hasDeeplApiKey: boolean;
  deeplApiKeyMasked: string;
  hasZoteroApiKey: boolean;
  zoteroApiKeyMasked: string;
  detectedSystemProxy: string | null;
  detectedZoteroDir?: string;
  detectedZoteroExists?: boolean;
  detectedDesktopDirs?: string[];
}

export interface TranslateResult {
  originalText: string;
  cleanedText: string;
  translatedText: string;
  engineUsed: string;
  targetLang: TargetLanguage;
  detectedSourceLang?: string;
  cached: boolean;
  durationMs: number;
  fallbackNote?: string;
}

export type PptThemeId =
  | 'norman_editorial'
  | 'academic_navy'
  | 'nature_teal'
  | 'minimal_slate'
  | 'dark_tech';

export type ReportLanguage = 'zh' | 'bilingual' | 'en';

export type ReportOutputMode = 'both' | 'ppt' | 'notes';

export type HighlightSemanticCategory = 'finding' | 'method' | 'data' | 'question' | 'background';

export interface PaperVisualImage {
  path: string;
  width: number;
  height: number;
  pageNum: number;
  kind: 'cover' | 'figure' | 'page';
  caption?: string;
  label?: string;
}

export interface PaperVisualManifest {
  version: 1;
  docId: string;
  sourcePath: string;
  updatedAt: number;
  cover?: PaperVisualImage;
  figures: PaperVisualImage[];
}

export interface StudioHighlightItem {
  id: string;
  source: 'plugin' | 'zotero';
  pageNum: number;
  originalText: string;
  cleanedText: string;
  translatedText: string;
  color: HighlightColor;
  category: HighlightSemanticCategory;
  comment?: string;
  createdAt: number;
  isHistorical?: boolean;
}

export interface StudioReferenceEntry {
  id: string;
  docId: string;
  sourcePath: string;
  fileName: string;
  zoteroItemKey?: string;
  addedFrom: 'zotero' | 'local' | 'desktop';
  roleNote?: string;
  extractedTitle?: string;
  extractedAbstract?: string;
  extractedSnippet?: string;
  extractedDoi?: string;
  extractedYear?: string;
  addedAt: number;
  updatedAt: number;
}

export interface StudioPaperSummary {
  docId: string;
  sourcePath: string;
  fileName: string;
  title: string;
  authors: string[];
  authorShort: string;
  year: string;
  publication: string;
  doi: string;
  abstract: string;
  tags: string[];
  zoteroItemKey?: string;
  citations?: {
    apa: string;
    gbt: string;
    bibtex: string;
  };
  updatedAt: number;
  pluginHighlightCount: number;
  currentSessionHighlightCount?: number;
  historicalHighlightCount?: number;
  isHistoricalOnly?: boolean;
  zoteroAnnotationCount: number;
  hasCoverVisual?: boolean;
  figureCount?: number;
  visuals?: PaperVisualManifest;
  isReferenceAdded?: boolean;
  addedFrom?: 'zotero' | 'local' | 'desktop';
  referenceRoleNote?: string;
  referenceExcerpt?: string;
  zoteroNoteSnippet?: string;
  highlights: StudioHighlightItem[];
}

export interface MeetingSlideBullet {
  tag: string;
  color: HighlightColor;
  headline: string;
  detail?: string;
  pageNum?: number;
  comment?: string;
}

export interface MeetingSlidePaperSection {
  paperIndex: number;
  docId?: string;
  title: string;
  shortTitle: string;
  citationLine: string;
  doi?: string;
  abstractSnippet?: string;
  tags?: string[];
  isReferenceOnly?: boolean;
  referenceRoleNote?: string;
  keyMetrics: string[];
  coreTakeaway: string;
  coverImage?: PaperVisualImage;
  figures?: PaperVisualImage[];
  bullets: MeetingSlideBullet[];
  speakerNotes: string;
}

export interface ComparisonRow {
  paperLabel: string;
  focus: string;
  methodOrStrategy: string;
  keyResults: string;
  limitationsOrInsights: string;
}

export interface MeetingDeckPlan {
  reportTitle: string;
  subtitle: string;
  presenter: string;
  dateStr: string;
  theme: PptThemeId;
  language: ReportLanguage;
  executiveSummary: string[];
  papers: MeetingSlidePaperSection[];
  comparisonRows: ComparisonRow[];
  synthesisInsights: string[];
  discussionQuestions: string[];
  references: string[];
  usedLlmSynthesis?: boolean;
  llmModelUsed?: string;
}

export interface StudioSlidePreview {
  index: number;
  title: string;
  kind: 'cover' | 'overview' | 'paper' | 'comparison' | 'synthesis' | 'references';
  meta?: string;
}

export interface StudioGenerateResult {
  cancelled: boolean;
  pptPath?: string;
  notesPath?: string;
  slideCount?: number;
  paperCount: number;
  highlightCount: number;
  notesMarkdown: string;
  usedLlm: boolean;
  llmWarning?: string;
  slides?: StudioSlidePreview[];
}
