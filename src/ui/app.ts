import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as pdfjsWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import type {
  ContextPdfEntry,
  HighlightColor,
  LocalQuickPdfEntry,
  NormalizedRect,
  OpenPdfPayload,
  PdfHighlightNote,
  PptThemeId,
  PublicTranslatorSettings,
  ReadingTheme,
  RecentPdfEntry,
  ReportLanguage,
  ReportOutputMode,
  StudioGenerateResult,
  StudioPaperSummary,
  TargetLanguage,
  TranslateResult,
  TranslationEngine,
  TranslationHistoryItem,
  ZoteroCollection,
  ZoteroItemDetail,
  ZoteroItemSummary,
  ZoteroStatus,
} from '../types.js';

// Embed PDF.js worker in-process so strict MCP App CSP never blocks Worker creation
(globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = pdfjsWorker;

interface PageMeta {
  pageNum: number;
  pdfWidth: number;
  pdfHeight: number;
  cardEl: HTMLDivElement;
  stageEl: HTMLDivElement;
  canvas: HTMLCanvasElement;
  highlightLayerEl: HTMLDivElement;
  textLayerEl: HTMLDivElement;
  renderedScale: number;
  rendering: boolean;
  textLayerInstance: { cancel(): void } | null;
}

interface OpenTab {
  path: string;
  title: string;
  isZotero: boolean;
  highlightCount: number;
}

interface ActiveSelectionState {
  pageNum: number;
  originalText: string;
  cleanedText: string;
  translatedText: string;
  engine: string;
  targetLang: TargetLanguage;
  rects: NormalizedRect[];
  pdfRects: Array<[number, number, number, number]>;
  anchorX: number;
  anchorY: number;
  editingHighlightId?: string;
}

interface OutlineEntry {
  title: string;
  pageNum: number | null;
  level: number;
}

// ---------------------------------------------------------------------------
// MCP App SDK setup (handlers registered BEFORE connect!)
// ---------------------------------------------------------------------------
const app = new App(
  { name: '文献划词翻译', version: '1.8.0' },
  { availableDisplayModes: ['inline', 'fullscreen'] },
  { autoResize: false },
);
const pdfAssetCache = new Map<string, Uint8Array>();

const HIGHLIGHT_SWATCH_HEX: Record<HighlightColor, string> = {
  yellow: '#facc15',
  blue: '#38bdf8',
  green: '#4ade80',
  pink: '#fb7185',
  purple: '#a78bfa',
};

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

async function callToolJson<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const cleanArgs = stripUndefinedDeep(args);
  const res = await app.callServerTool({ name, arguments: cleanArgs });
  if (res.isError) {
    const errText =
      res.content
        ?.map((c) => ('text' in c && typeof c.text === 'string' ? c.text : ''))
        .join('\n')
        .trim() || `调用 ${name} 失败`;
    throw new Error(errText);
  }
  if (res.structuredContent !== undefined) {
    return res.structuredContent as T;
  }
  const text = res.content?.find((c) => c.type === 'text');
  if (text && 'text' in text) {
    return JSON.parse(text.text) as T;
  }
  return {} as T;
}

class McpBinaryDataFactory {
  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const key = `${kind}:${filename}`;
    const cached = pdfAssetCache.get(key);
    if (cached) return cached.slice();
    if (kind !== 'cMapUrl' && kind !== 'standardFontDataUrl') {
      throw new Error(`Unsupported PDF asset kind: ${kind}`);
    }
    const res = await callToolJson<{ base64: string }>('reader_get_pdf_asset', {
      kind,
      filename,
    });
    const bytes = base64ToUint8Array(res.base64);
    pdfAssetCache.set(key, bytes);
    return bytes.slice();
  }
}

// ---------------------------------------------------------------------------
// DOM References
// ---------------------------------------------------------------------------
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const hiddenFileInput = $<HTMLInputElement>('hidden-file-input');
const studioFileInput = $<HTMLInputElement>('studio-file-input');

const btnZoteroDrawer = $<HTMLButtonElement>('btn-zotero-drawer');
const zoteroCountPill = $<HTMLSpanElement>('zotero-count-pill');
const btnOpenPdf = $<HTMLButtonElement>('btn-open-pdf');
const btnOpenMenu = $<HTMLButtonElement>('btn-open-menu');
const openMenu = $<HTMLDivElement>('open-menu');
const menuActNativePick = $<HTMLButtonElement>('menu-act-native-pick');
const menuActWebPick = $<HTMLButtonElement>('menu-act-web-pick');
const menuPathInput = $<HTMLInputElement>('menu-path-input');
const menuPathGo = $<HTMLButtonElement>('menu-path-go');
const menuRefreshLocal = $<HTMLButtonElement>('menu-refresh-local');
const openMenuTabs = $<HTMLDivElement>('open-menu-tabs');
const openMenuLocalList = $<HTMLDivElement>('open-menu-local-list');
const openMenuRecentList = $<HTMLDivElement>('open-menu-recent-list');

const docControls = $<HTMLDivElement>('doc-controls');
const btnPrevPage = $<HTMLButtonElement>('btn-prev-page');
const btnNextPage = $<HTMLButtonElement>('btn-next-page');
const pageInput = $<HTMLInputElement>('page-input');
const pageTotal = $<HTMLSpanElement>('page-total');
const btnZoomOut = $<HTMLButtonElement>('btn-zoom-out');
const btnZoomFit = $<HTMLButtonElement>('btn-zoom-fit');
const btnZoomIn = $<HTMLButtonElement>('btn-zoom-in');

const btnStudio = $<HTMLButtonElement>('btn-studio');
const studioCountPill = $<HTMLSpanElement>('studio-count-pill');
const btnInspector = $<HTMLButtonElement>('btn-inspector');
const hlCountPill = $<HTMLSpanElement>('hl-count-pill');
const btnPrefsMenu = $<HTMLButtonElement>('btn-prefs-menu');
const prefsMenu = $<HTMLDivElement>('prefs-menu');
const prefsSelectMode = $<HTMLDivElement>('prefs-select-mode');
const prefsReadingTheme = $<HTMLDivElement>('prefs-reading-theme');
const prefsActFind = $<HTMLButtonElement>('prefs-act-find');
const prefsActExpand = $<HTMLButtonElement>('prefs-act-expand');
const prefsActWebPopout = $<HTMLButtonElement>('prefs-act-web-popout');
const btnSettings = $<HTMLButtonElement>('btn-settings');

const tabsBar = $<HTMLDivElement>('tabs-bar');
const tabsList = $<HTMLDivElement>('tabs-list');
const btnTabAdd = $<HTMLButtonElement>('btn-tab-add');
const btnTabsCloseAll = $<HTMLButtonElement>('btn-tabs-close-all');

const paperRibbon = $<HTMLDivElement>('paper-ribbon');
const ribbonTitle = $<HTMLSpanElement>('ribbon-title');
const ribbonMeta = $<HTMLSpanElement>('ribbon-meta');
const btnRibbonStaged = $<HTMLButtonElement>('btn-ribbon-staged');
const btnRibbonZoteroOpen = $<HTMLButtonElement>('btn-ribbon-zotero-open');
const btnRibbonSync = $<HTMLButtonElement>('btn-ribbon-sync');
const btnRibbonSearch = $<HTMLButtonElement>('btn-ribbon-search');
const readingProgressFill = $<HTMLDivElement>('reading-progress-fill');

const drawerBackdrop = $<HTMLDivElement>('drawer-backdrop');
const zoteroDrawer = $<HTMLElement>('zotero-drawer');
const zoteroStatusDot = $<HTMLSpanElement>('zotero-status-dot');
const zoteroStatusBar = $<HTMLDivElement>('zotero-status-bar');
const btnZoteroRefresh = $<HTMLButtonElement>('btn-zotero-refresh');
const btnZoteroClose = $<HTMLButtonElement>('btn-zotero-close');
const zoteroSearchInput = $<HTMLInputElement>('zotero-search-input');
const zoteroPdfOnly = $<HTMLInputElement>('zotero-pdf-only');
const zoteroSortSelect = $<HTMLSelectElement>('zotero-sort-select');
const btnToggleCols = $<HTMLButtonElement>('btn-toggle-cols');
const zoteroCollectionsList = $<HTMLDivElement>('zotero-collections-list');
const zoteroTagsBar = $<HTMLDivElement>('zotero-tags-bar');
const zoteroItemsList = $<HTMLDivElement>('zotero-items-list');

const viewport = $<HTMLElement>('viewport');
const findBar = $<HTMLDivElement>('find-bar');
const findBarInput = $<HTMLInputElement>('find-bar-input');
const findBarCount = $<HTMLSpanElement>('find-bar-count');
const findBarPrev = $<HTMLButtonElement>('find-bar-prev');
const findBarNext = $<HTMLButtonElement>('find-bar-next');
const findBarAll = $<HTMLButtonElement>('find-bar-all');
const findBarClose = $<HTMLButtonElement>('find-bar-close');

const welcomeView = $<HTMLElement>('welcome-view');
const btnWelcomeZotero = $<HTMLButtonElement>('btn-welcome-zotero');
const btnWelcomeOpen = $<HTMLButtonElement>('btn-welcome-open');
const btnWelcomeWebOpen = $<HTMLButtonElement>('btn-welcome-web-open');
const btnWelcomeStudio = $<HTMLButtonElement>('btn-welcome-studio');
const welcomePathInput = $<HTMLInputElement>('welcome-path-input');
const btnWelcomePathOpen = $<HTMLButtonElement>('btn-welcome-path-open');
const welcomeTabContext = $<HTMLButtonElement>('welcome-tab-context');
const welcomeLocalBar = $<HTMLDivElement>('welcome-local-bar');
const welcomeLocalScopes = $<HTMLDivElement>('welcome-local-scopes');
const welcomeScopeSubfolders = $<HTMLButtonElement>('welcome-scope-subfolders');
const welcomeLocalFilter = $<HTMLInputElement>('welcome-local-filter');
const welcomeTabList = $<HTMLDivElement>('welcome-tab-list');
const btnWelcomeRefreshLocal = $<HTMLButtonElement>('btn-welcome-refresh-local');
const btnWelcomeSeeAll = $<HTMLButtonElement>('btn-welcome-see-all');
const loadingView = $<HTMLDivElement>('loading-view');
const loadingText = $<HTMLDivElement>('loading-text');
const loadingProgressWrap = $<HTMLDivElement>('loading-progress-wrap');
const loadingProgressBar = $<HTMLDivElement>('loading-progress-bar');
const pagesContainer = $<HTMLDivElement>('pages-container');
const dropOverlay = $<HTMLDivElement>('drop-overlay');

const inspectorDrawer = $<HTMLElement>('inspector-drawer');
const btnInspectorClose = $<HTMLButtonElement>('btn-inspector-close');
const inspHlBadge = $<HTMLSpanElement>('insp-hl-badge');
const btnSyncAllZotero = $<HTMLButtonElement>('btn-sync-all-zotero');
const btnInspExportMenu = $<HTMLButtonElement>('btn-insp-export-menu');
const inspExportMenu = $<HTMLDivElement>('insp-export-menu');
const btnCopyRichNotes = $<HTMLButtonElement>('btn-copy-rich-notes');
const btnExportMd = $<HTMLButtonElement>('btn-export-md');
const btnHlRefresh = $<HTMLButtonElement>('btn-hl-refresh');
const btnHlClearDoc = $<HTMLButtonElement>('btn-hl-clear-doc');
const btnHlClearAll = $<HTMLButtonElement>('btn-hl-clear-all');
const btnAiSummarizeNotes = $<HTMLButtonElement>('btn-ai-summarize-notes');
const hlFilterInput = $<HTMLInputElement>('hl-filter-input');
const hlFilterColors = $<HTMLDivElement>('hl-filter-colors');
const highlightsList = $<HTMLDivElement>('highlights-list');
const zoteroDetailBody = $<HTMLDivElement>('zotero-detail-body');
const pdfSearchInput = $<HTMLInputElement>('pdf-search-input');
const btnPdfSearchGo = $<HTMLButtonElement>('btn-pdf-search-go');
const pdfSearchResults = $<HTMLDivElement>('pdf-search-results');
const pdfOutlineList = $<HTMLDivElement>('pdf-outline-list');

const selectionBar = $<HTMLDivElement>('selection-bar');
const selBtnTranslate = $<HTMLButtonElement>('sel-btn-translate');
const selBtnHighlight = $<HTMLButtonElement>('sel-btn-highlight');
const selHlSwatch = $<HTMLSpanElement>('sel-hl-swatch');
const selBtnAskAi = $<HTMLButtonElement>('sel-btn-ask-ai');
const selBtnQuote = $<HTMLButtonElement>('sel-btn-quote');
const selBtnCopy = $<HTMLButtonElement>('sel-btn-copy');

const askAiPopover = $<HTMLDivElement>('ask-ai-popover');
const askAiDragHandle = $<HTMLDivElement>('ask-ai-drag-handle');
const askAiPageBadge = $<HTMLSpanElement>('ask-ai-page-badge');
const askAiClose = $<HTMLButtonElement>('ask-ai-close');
const askAiQuoteDetails = $<HTMLDetailsElement>('ask-ai-quote-details');
const askAiQuotePreview = $<HTMLSpanElement>('ask-ai-quote-preview');
const askAiZoteroPill = $<HTMLSpanElement>('ask-ai-zotero-pill');
const askAiQuoteFull = $<HTMLDivElement>('ask-ai-quote-full');
const askAiInput = $<HTMLTextAreaElement>('ask-ai-input');
const askAiIncludeTransRow = $<HTMLLabelElement>('ask-ai-include-trans-row');
const askAiIncludeTrans = $<HTMLInputElement>('ask-ai-include-trans');
const askAiStagedRow = $<HTMLDivElement>('ask-ai-staged-row');
const askAiStagedText = $<HTMLSpanElement>('ask-ai-staged-text');
const askAiStagedChips = $<HTMLDivElement>('ask-ai-staged-chips');
const askAiClearStaged = $<HTMLButtonElement>('ask-ai-clear-staged');
const askAiBtnSwitchTrans = $<HTMLButtonElement>('ask-ai-btn-switch-trans');
const askAiBtnContext = $<HTMLButtonElement>('ask-ai-btn-context');
const askAiBtnSend = $<HTMLButtonElement>('ask-ai-btn-send');

const translatePopover = $<HTMLDivElement>('translate-popover');
const popDragHandle = $<HTMLDivElement>('pop-drag-handle');
const popLangSelect = $<HTMLSelectElement>('pop-lang-select');
const popEngineSelect = $<HTMLSelectElement>('pop-engine-select');
const popCleanToggle = $<HTMLButtonElement>('pop-clean-toggle');
const popRetranslate = $<HTMLButtonElement>('pop-retranslate');
const popPin = $<HTMLButtonElement>('pop-pin');
const popClose = $<HTMLButtonElement>('pop-close');
const popSourceDetails = $<HTMLDetailsElement>('pop-source-details');
const popSourcePreview = $<HTMLSpanElement>('pop-source-preview');
const popSourceLen = $<HTMLSpanElement>('pop-source-len');
const popPageBadge = $<HTMLSpanElement>('pop-page-badge');
const popSourceFull = $<HTMLDivElement>('pop-source-full');
const popBtnCopyOrig = $<HTMLButtonElement>('pop-btn-copy-orig');
const popLoading = $<HTMLDivElement>('pop-loading');
const popError = $<HTMLDivElement>('pop-error');
const popResultWrap = $<HTMLDivElement>('pop-result-wrap');
const popTranslation = $<HTMLDivElement>('pop-translation');
const popBtnQuickTrans = $<HTMLButtonElement>('pop-btn-quick-trans');
const popMetaLine = $<HTMLDivElement>('pop-meta-line');
const popNoteRow = $<HTMLDivElement>('pop-note-row');
const popNoteInput = $<HTMLInputElement>('pop-note-input');
const popBtnNote = $<HTMLButtonElement>('pop-btn-note');
const popBtnCopy = $<HTMLButtonElement>('pop-btn-copy');
const popBtnHighlight = $<HTMLButtonElement>('pop-btn-highlight');
const popBtnDelHl = $<HTMLButtonElement>('pop-btn-del-hl');
const popBtnZotero = $<HTMLButtonElement>('pop-btn-zotero');
const popBtnAi = $<HTMLButtonElement>('pop-btn-ai');
const popBtnContext = $<HTMLButtonElement>('pop-btn-context');

const settingsBackdrop = $<HTMLDivElement>('settings-backdrop');
const btnSettingsClose = $<HTMLButtonElement>('btn-settings-close');
const btnSettingsCancel = $<HTMLButtonElement>('btn-settings-cancel');
const btnSettingsSave = $<HTMLButtonElement>('btn-settings-save');
const btnTestEngine = $<HTMLButtonElement>('btn-test-engine');
const setEngine = $<HTMLSelectElement>('set-engine');
const setTargetLang = $<HTMLSelectElement>('set-target-lang');
const setAutoTranslate = $<HTMLInputElement>('set-auto-translate');
const setCleanPdf = $<HTMLInputElement>('set-clean-pdf');
const setProxyMode = $<HTMLSelectElement>('set-proxy-mode');
const setDetectedProxy = $<HTMLElement>('set-detected-proxy');
const setCustomProxy = $<HTMLInputElement>('set-custom-proxy');
const setLlmBase = $<HTMLInputElement>('set-llm-base');
const setLlmModel = $<HTMLInputElement>('set-llm-model');
const setLlmKey = $<HTMLInputElement>('set-llm-key');
const setLlmKeyStatus = $<HTMLElement>('set-llm-key-status');
const btnClearLlmKey = $<HTMLButtonElement>('btn-clear-llm-key');
const setLlmPrompt = $<HTMLTextAreaElement>('set-llm-prompt');
const setDeeplKey = $<HTMLInputElement>('set-deepl-key');
const setDeeplKeyStatus = $<HTMLElement>('set-deepl-key-status');
const btnClearDeeplKey = $<HTMLButtonElement>('btn-clear-deepl-key');
const setZoteroSection = $<HTMLDivElement>('set-zotero-section');
const setZoteroInfo = $<HTMLDivElement>('set-zotero-info');
const setZoteroDir = $<HTMLInputElement>('set-zotero-dir');
const setZoteroWriteMode = $<HTMLSelectElement>('set-zotero-write-mode');
const setZoteroUid = $<HTMLInputElement>('set-zotero-uid');
const setZoteroKey = $<HTMLInputElement>('set-zotero-key');
const setZoteroKeyStatus = $<HTMLElement>('set-zotero-key-status');
const btnClearZoteroKey = $<HTMLButtonElement>('btn-clear-zotero-key');
const btnOpenOnboarding = $<HTMLButtonElement>('btn-open-onboarding');
const setZoteroAnn = $<HTMLInputElement>('set-zotero-ann');
const setTestOutput = $<HTMLDivElement>('set-test-output');

const studioBackdrop = $<HTMLDivElement>('studio-backdrop');
const studioSelectionPill = $<HTMLSpanElement>('studio-selection-pill');
const btnStudioRefresh = $<HTMLButtonElement>('btn-studio-refresh');
const btnStudioClose = $<HTMLButtonElement>('btn-studio-close');
const btnStudioCancel = $<HTMLButtonElement>('btn-studio-cancel');
const studioSelAll = $<HTMLButtonElement>('studio-sel-all');
const studioSelOpen = $<HTMLButtonElement>('studio-sel-open');
const studioSelNone = $<HTMLButtonElement>('studio-sel-none');
const studioBtnReset = $<HTMLButtonElement>('studio-btn-reset');
const studioBtnClearAllHl = $<HTMLButtonElement>('studio-btn-clear-all-hl');
const studioBtnAddRef = $<HTMLButtonElement>('studio-btn-add-ref');
const studioBtnFilter = $<HTMLButtonElement>('studio-btn-filter');
const studioFilterDot = $<HTMLSpanElement>('studio-filter-dot');
const studioFilterMenu = $<HTMLDivElement>('studio-filter-menu');
const studioIncludeZotero = $<HTMLInputElement>('studio-include-zotero');
const studioColorFilters = $<HTMLDivElement>('studio-color-filters');
const studioRefPicker = $<HTMLDivElement>('studio-ref-picker');
const studioRefSourceTabs = $<HTMLDivElement>('studio-ref-source-tabs');
const studioRefPickerClose = $<HTMLButtonElement>('studio-ref-picker-close');
const studioBtnAddZotero = $<HTMLButtonElement>('studio-btn-add-zotero');
const studioBtnAddLocal = $<HTMLButtonElement>('studio-btn-add-local');
const studioZoteroPicker = $<HTMLDivElement>('studio-zotero-picker');
const studioZConfirm = $<HTMLButtonElement>('studio-z-confirm');
const studioZSearch = $<HTMLInputElement>('studio-z-search');
const studioZCollection = $<HTMLSelectElement>('studio-z-collection');
const studioZPdfOnly = $<HTMLInputElement>('studio-z-pdf-only');
const studioZStatus = $<HTMLDivElement>('studio-z-status');
const studioZList = $<HTMLDivElement>('studio-z-list');
const studioLocalPicker = $<HTMLDivElement>('studio-local-picker');
const studioLocalRefresh = $<HTMLButtonElement>('studio-local-refresh');
const studioLocalNativePick = $<HTMLButtonElement>('studio-local-native-pick');
const studioLocalWebPick = $<HTMLButtonElement>('studio-local-web-pick');
const studioLocalUploadStatus = $<HTMLSpanElement>('studio-local-upload-status');
const studioLocalPathInput = $<HTMLInputElement>('studio-local-path-input');
const studioLocalPathAdd = $<HTMLButtonElement>('studio-local-path-add');
const studioLocalScopes = $<HTMLDivElement>('studio-local-scopes');
const studioScopeSubfolders = $<HTMLButtonElement>('studio-scope-subfolders');
const studioLocalFilter = $<HTMLInputElement>('studio-local-filter');
const studioLocalList = $<HTMLDivElement>('studio-local-list');
const studioPapersList = $<HTMLDivElement>('studio-papers-list');
const studioTitleInput = $<HTMLInputElement>('studio-title');
const studioSubtitleInput = $<HTMLInputElement>('studio-subtitle');
const studioPresenterInput = $<HTMLInputElement>('studio-presenter');
const studioDateInput = $<HTMLInputElement>('studio-date');
const studioOutputMode = $<HTMLSelectElement>('studio-output-mode');
const studioLanguage = $<HTMLSelectElement>('studio-language');
const studioThemeGrid = $<HTMLDivElement>('studio-theme-grid');
const studioIncludeVisuals = $<HTMLInputElement>('studio-include-visuals');
const studioUseLlm = $<HTMLInputElement>('studio-use-llm');
const studioLlmStatus = $<HTMLSpanElement>('studio-llm-status');
const studioOpenSettingsLink = $<HTMLButtonElement>('studio-open-settings-link');
const studioSaveStrategy = $<HTMLSelectElement>('studio-save-strategy');
const studioExportDirHint = $<HTMLDivElement>('studio-export-dir-hint');
const studioResultEmpty = $<HTMLDivElement>('studio-result-empty');
const studioResultContent = $<HTMLDivElement>('studio-result-content');
const studioResultBanner = $<HTMLDivElement>('studio-result-banner');
const studioBtnOpenPpt = $<HTMLButtonElement>('studio-btn-open-ppt');
const studioBtnRevealDir = $<HTMLButtonElement>('studio-btn-reveal-dir');
const studioBtnCopyMd = $<HTMLButtonElement>('studio-btn-copy-md');
const studioBtnSendResultAi = $<HTMLButtonElement>('studio-btn-send-result-ai');
const studioSlidesSection = $<HTMLDivElement>('studio-slides-section');
const studioSlidesGrid = $<HTMLDivElement>('studio-slides-grid');
const studioNotesPreview = $<HTMLPreElement>('studio-notes-preview');
const studioBtnAskChatAi = $<HTMLButtonElement>('studio-btn-ask-chat-ai');
const studioBtnGenerate = $<HTMLButtonElement>('studio-btn-generate');

const zoteroGuideBackdrop = $<HTMLDivElement>('zotero-guide-backdrop');
const zoteroGuideDesc = $<HTMLDivElement>('zotero-guide-desc');
const zoteroGuideClose = $<HTMLButtonElement>('zotero-guide-close');
const zoteroGuideCopyRich = $<HTMLButtonElement>('zotero-guide-copy-rich');
const zoteroGuideOpenSettings = $<HTMLButtonElement>('zotero-guide-open-settings');
const zoteroGuideRetry = $<HTMLButtonElement>('zotero-guide-retry');

const onboardingBackdrop = $<HTMLDivElement>('onboarding-backdrop');
const onbBtnClose = $<HTMLButtonElement>('onb-btn-close');
const onbZoteroEnable = $<HTMLInputElement>('onb-zotero-enable');
const onbZoteroDir = $<HTMLInputElement>('onb-zotero-dir');
const onbBtnPickZotero = $<HTMLButtonElement>('onb-btn-pick-zotero');
const onbZoteroStatus = $<HTMLDivElement>('onb-zotero-status');
const onbDesktopEnable = $<HTMLInputElement>('onb-desktop-enable');
const onbDesktopHint = $<HTMLParagraphElement>('onb-desktop-hint');
const onbCustomDir = $<HTMLInputElement>('onb-custom-dir');
const onbBtnPickCustom = $<HTMLButtonElement>('onb-btn-pick-custom');
const onbBtnSkip = $<HTMLButtonElement>('onb-btn-skip');
const onbBtnSave = $<HTMLButtonElement>('onb-btn-save');

const toastEl = $<HTMLDivElement>('toast');

// ---------------------------------------------------------------------------
// Application State
// ---------------------------------------------------------------------------
let connected = false;
let canSendMessage = false;
let canUpdateContext = false;

let settings: PublicTranslatorSettings = {
  engine: 'google',
  targetLang: 'zh-CN',
  selectActionMode: 'menu',
  autoTranslateOnSelect: false,
  cleanPdfLineBreaks: true,
  readingTheme: 'original',
  proxyMode: 'auto',
  customProxyUrl: '',
  llmBaseUrl: 'https://api.deepseek.com/v1',
  llmModel: 'deepseek-chat',
  llmSystemPrompt: '',
  zoteroDataDir: '',
  zoteroUserId: '',
  zoteroWriteMode: 'auto',
  zoteroAlsoCreatePdfAnnotation: true,
  onboardingCompleted: true,
  zoteroConnected: false,
  desktopScanEnabled: false,
  customLocalDir: '',
  hasLlmApiKey: false,
  llmApiKeyMasked: '',
  hasDeeplApiKey: false,
  deeplApiKeyMasked: '',
  hasZoteroApiKey: false,
  zoteroApiKeyMasked: '',
  detectedSystemProxy: null,
};

let zoteroStatus: ZoteroStatus | null = null;
let zoteroCollections: ZoteroCollection[] = [];
let zoteroTags: Array<{ name: string; count: number }> = [];
let zoteroItems: ZoteroItemSummary[] = [];
let selectedCollectionKey: string | null = null;
let selectedTag: string | null = null;
let zoteroSortMode: 'recent' | 'year' | 'title' = 'recent';
let colsCollapsed = false;

let recentFiles: RecentPdfEntry[] = [];
let contextPdfs: ContextPdfEntry[] = [];
let localPdfs: LocalQuickPdfEntry[] = [];
let openTabs: OpenTab[] = [];
let pickingInFlight = false;
let highlightedPaperCount = 0;
let activeOpenMenuTab: 'local' | 'recent' = 'local';
type LocalFolderScope = 'all' | 'desktop' | 'downloads' | 'subfolders';
let activeWelcomeTab: 'local' | 'zotero' | 'recent' | 'context' = 'local';
let welcomeTabUserChosen = false;
let welcomeLocalScope: LocalFolderScope = 'all';
let welcomeLocalQuery = '';
let studioLocalScope: LocalFolderScope = 'all';
let studioLocalQuery = '';
let lastLocalAutoRefreshAt = 0;

// Multi-Paper Group Meeting PPT & Structured Notes Studio State
let studioPapers: StudioPaperSummary[] = [];
let studioSelectedDocIds = new Set<string>();
let studioExcludedHlIds = new Set<string>();
let studioExpandedDocIds = new Set<string>();
let studioShowHistorical = false;
let studioActiveColors = new Set<HighlightColor>(['yellow', 'blue', 'green', 'pink', 'purple']);
let studioTheme: PptThemeId = 'norman_editorial';
const capturedCoverDocIds = new Set<string>();
let studioDefaultExportDir = '';
let studioHasLlm = false;
let studioLlmModel = '';
let studioTitleTouched = false;
let studioGenerating = false;
let studioLastResult: StudioGenerateResult | null = null;
let studioRefPickerOpen = false;
let studioRefSource: 'zotero' | 'local' = 'zotero';
let studioZoteroPendingKeys = new Set<string>();
let studioZoteroPickerItems: ZoteroItemSummary[] = [];
let studioZoteroPickerCollections: ZoteroCollection[] = [];
let studioZoteroSearchTimer: number | null = null;
let studioLocalBusy = false;

let hlFilterText = '';
let hlFilterColor: 'all' | HighlightColor = 'all';

let quickFindHits: Array<{ pageNum: number; snippet: string }> = [];
let quickFindIndex = -1;
let quickFindQuery = '';

let currentDoc: OpenPdfPayload | null = null;
let currentZoteroItem: ZoteroItemDetail | null = null;
let highlights: PdfHighlightNote[] = [];
let sessionHistory: TranslationHistoryItem[] = [];

let pdfLoadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
let pdfDoc: pdfjsLib.PDFDocumentProxy | null = null;
let pages: PageMeta[] = [];
let pageTextCache = new Map<number, string>();
let pageObserver: IntersectionObserver | null = null;

let zoomFactor = 1.0;
let currentPageNum = 1;
let openSequenceId = 0;
let translateSeq = 0;

let activeSelection: ActiveSelectionState | null = null;
let activeHighlightColor: HighlightColor = 'yellow';
let popoverPinned = false;
let popCleanEnabled = true;
let highlightSaveInFlight = false;
let zoteroSyncInFlight = false;
let pendingZoteroSyncIds: string[] | undefined = undefined;

interface StagedContextBlock {
  id: string;
  label: string;
  text: string;
}
let stagedContextBlocks: StagedContextBlock[] = [];

let clearLlmKeyFlag = false;
let clearDeeplKeyFlag = false;
let clearZoteroKeyFlag = false;

let pendingOpenRequest: { paths?: string[]; path?: string; page?: number } | null = null;
let toastTimer: number | null = null;
let pagePersistTimer: number | null = null;
let zoteroSearchTimer: number | null = null;
let resizeTimer: number | null = null;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function showToast(msg: string, ms = 2600): void {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.add('hidden');
  }, ms);
}

function genId(): string {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function copyText(text: string, label = '已复制到剪贴板'): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    showToast(label);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(label);
  }
}

function normalizePathKey(p: string): string {
  return p.replace(/\//g, '\\').toLowerCase();
}

function engineDisplayName(eng: string): string {
  if (eng === 'google') return 'Google 翻译';
  if (eng === 'deepl') return 'DeepL';
  if (eng === 'mymemory') return 'MyMemory';
  if (eng === 'highlight') return '高亮标记';
  if (eng === 'zotero') return 'Zotero 原生标注';
  if (eng.startsWith('llm')) return `大模型 (${eng.split(':')[1] || settings.llmModel || 'LLM'})`;
  return eng;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatRelativeTime(ms: number): string {
  const now = new Date();
  const diff = Math.max(0, now.getTime() - ms);
  const mins = Math.floor(diff / 60_000);
  if (mins < 2) return '刚刚';
  if (mins < 60) return `${mins} 分钟前`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} 小时前`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days} 天前`;
  const d = new Date(ms);
  if (d.getFullYear() !== now.getFullYear()) {
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  }
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function resolveLocalKind(f: LocalQuickPdfEntry): 'desktop' | 'downloads' {
  if (f.folderKind === 'desktop' || f.folderKind === 'downloads') return f.folderKind;
  return f.folderLabel.startsWith('下载') ? 'downloads' : 'desktop';
}

function getLocalPdfStats(items: LocalQuickPdfEntry[]): {
  desktopTop: number;
  downloadsTop: number;
  allTop: number;
  subfolders: number;
} {
  let desktopTop = 0;
  let downloadsTop = 0;
  let subfolders = 0;
  for (const f of items) {
    if (f.subFolder) {
      subfolders += 1;
    } else if (resolveLocalKind(f) === 'downloads') {
      downloadsTop += 1;
    } else {
      desktopTop += 1;
    }
  }
  return { desktopTop, downloadsTop, allTop: desktopTop + downloadsTop, subfolders };
}

function filterLocalPdfEntries(
  items: LocalQuickPdfEntry[],
  scope: LocalFolderScope,
  rawQuery: string,
): LocalQuickPdfEntry[] {
  const q = rawQuery.trim().toLowerCase();
  return items.filter((f) => {
    const kind = resolveLocalKind(f);
    const isSub = Boolean(f.subFolder);
    if (q) {
      const hit =
        f.fileName.toLowerCase().includes(q) ||
        f.folderLabel.toLowerCase().includes(q) ||
        (f.subFolder?.toLowerCase().includes(q) ?? false);
      if (!hit) return false;
      if (scope === 'desktop') return kind === 'desktop';
      if (scope === 'downloads') return kind === 'downloads';
      if (scope === 'subfolders') return isSub;
      return true;
    }
    if (scope === 'all') return !isSub;
    if (scope === 'desktop') return !isSub && kind === 'desktop';
    if (scope === 'downloads') return !isSub && kind === 'downloads';
    return isSub;
  });
}

function updateLocalScopeBar(
  container: HTMLElement,
  subBtn: HTMLButtonElement,
  attrName: 'localScope' | 'studioLocalScope',
  activeScope: LocalFolderScope,
  items: LocalQuickPdfEntry[],
): LocalFolderScope {
  const stats = getLocalPdfStats(items);
  const effectiveScope: LocalFolderScope =
    activeScope === 'subfolders' && stats.subfolders === 0 ? 'all' : activeScope;
  subBtn.classList.toggle('hidden', stats.subfolders === 0);

  container.querySelectorAll<HTMLButtonElement>('.scope-pill').forEach((btn) => {
    const s = btn.dataset[attrName] as LocalFolderScope | undefined;
    if (!s) return;
    btn.classList.toggle('active', s === effectiveScope);
    if (s === 'all') btn.textContent = stats.allTop > 0 ? `全部 ${stats.allTop}` : '全部';
    else if (s === 'desktop') btn.textContent = stats.desktopTop > 0 ? `桌面 ${stats.desktopTop}` : '桌面';
    else if (s === 'downloads') btn.textContent = stats.downloadsTop > 0 ? `下载 ${stats.downloadsTop}` : '下载';
    else if (s === 'subfolders') btn.textContent = `子文件夹 ${stats.subfolders}`;
  });
  return effectiveScope;
}

function formatLocalPdfMeta(f: LocalQuickPdfEntry): string {
  return [
    f.folderLabel,
    formatFileSize(f.size),
    formatRelativeTime(f.mtimeMs),
    f.isShortcut ? '快捷方式' : null,
    f.oversized ? '超出 150 MB 上限' : null,
    f.highlightCount ? `${f.highlightCount} 条高亮` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

function formatLocalPdfTooltip(f: LocalQuickPdfEntry): string {
  const ts = new Date(f.mtimeMs).toLocaleString();
  return `${f.path}\n更新/添加时间：${ts}`;
}

function setLoadingProgress(text: string, percent?: number): void {
  loadingText.textContent = text;
  if (percent === undefined) {
    loadingProgressWrap.classList.add('hidden');
  } else {
    loadingProgressWrap.classList.remove('hidden');
    loadingProgressBar.style.width = `${Math.max(0, Math.min(100, Math.round(percent)))}%`;
  }
}

function applyReadingTheme(theme: ReadingTheme): void {
  const valid: ReadingTheme = theme === 'sepia' || theme === 'dark' ? theme : 'original';
  pagesContainer.dataset.readingTheme = valid;
  prefsReadingTheme.querySelectorAll<HTMLButtonElement>('.seg-pill').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.rtheme === valid);
  });
}

function updateReadingProgress(): void {
  const total = Math.max(1, pages.length);
  const pct = currentDoc ? Math.min(100, Math.max(0, (currentPageNum / total) * 100)) : 0;
  readingProgressFill.style.width = `${pct.toFixed(1)}%`;
}

function closeAllDropdowns(): void {
  openMenu.classList.add('hidden');
  prefsMenu.classList.add('hidden');
  inspExportMenu.classList.add('hidden');
  studioFilterMenu.classList.add('hidden');
}

// ---------------------------------------------------------------------------
// Tabs, Ribbon & Topbar Sync
// ---------------------------------------------------------------------------
function updateTopbarAndRibbon(): void {
  const hasDoc = Boolean(currentDoc);
  docControls.classList.toggle('hidden', !hasDoc);
  paperRibbon.classList.toggle('hidden', !hasDoc);
  prefsActFind.classList.toggle('hidden', !hasDoc);

  const curSelectMode = settings.selectActionMode === 'auto_translate' ? 'auto_translate' : 'menu';
  prefsSelectMode.querySelectorAll<HTMLButtonElement>('.seg-pill').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.selectMode === curSelectMode);
  });

  applyReadingTheme(settings.readingTheme || 'original');
  updateReadingProgress();
  updateStagedContextIndicators();

  if (zoteroStatus?.available) {
    zoteroCountPill.textContent = String(zoteroStatus.totalPdfs);
    zoteroCountPill.classList.remove('hidden');
  } else {
    zoteroCountPill.classList.add('hidden');
  }

  const hlCount = highlights.length;
  hlCountPill.textContent = String(hlCount);
  hlCountPill.classList.toggle('hidden', hlCount === 0);
  inspHlBadge.textContent = String(hlCount);

  const effectiveStudioCount = Math.max(highlightedPaperCount, hlCount > 0 ? 1 : 0);
  studioCountPill.textContent = String(effectiveStudioCount);
  studioCountPill.classList.toggle('hidden', effectiveStudioCount === 0);

  if (currentDoc) {
    const title = currentZoteroItem?.title || currentDoc.fileName;
    ribbonTitle.textContent = title;
    ribbonTitle.title = title;
    ribbonTitle.classList.toggle('clickable', Boolean(currentZoteroItem));
    if (currentZoteroItem) {
      const parts = [currentZoteroItem.authorShort, currentZoteroItem.year, currentZoteroItem.publication].filter(Boolean);
      ribbonMeta.textContent = parts.join(' · ');
      btnRibbonZoteroOpen.classList.remove('hidden');
      btnRibbonSync.classList.remove('hidden');
      const unsynced = highlights.filter((h) => !h.syncedToZotero).length;
      btnRibbonSync.textContent = unsynced > 0 ? `同步 Zotero (${unsynced})` : '同步 Zotero';
    } else {
      ribbonMeta.textContent = formatFileSize(currentDoc.totalBytes);
      btnRibbonZoteroOpen.classList.add('hidden');
      btnRibbonSync.classList.add('hidden');
    }

    // Update active tab highlight count
    const activeKey = normalizePathKey(currentDoc.sourcePath);
    const tab = openTabs.find((t) => normalizePathKey(t.path) === activeKey);
    if (tab) tab.highlightCount = hlCount;
  }

  renderTabs();
  const unsyncedCount = highlights.filter((h) => !h.syncedToZotero).length;
  btnSyncAllZotero.classList.toggle('mini-btn-muted', !currentZoteroItem || highlights.length === 0);
  btnSyncAllZotero.textContent =
    currentZoteroItem && unsyncedCount > 0 ? `同步 Zotero (${unsyncedCount})` : '同步 Zotero';
  btnSyncAllZotero.title = !currentZoteroItem
    ? '当前 PDF 未关联到本地 Zotero 条目（点击查看说明）'
    : highlights.length === 0
      ? '请先划词高亮保存至少 1 条内容，再同步到 Zotero'
      : '将当前文献的高亮与译文同步写入 Zotero 笔记';
}

function renderTabs(): void {
  if (openTabs.length === 0) {
    tabsBar.classList.add('hidden');
    btnTabsCloseAll.classList.add('hidden');
    return;
  }
  tabsBar.classList.remove('hidden');
  btnTabsCloseAll.classList.toggle('hidden', openTabs.length < 2);
  tabsList.innerHTML = '';
  const activeKey = currentDoc ? normalizePathKey(currentDoc.sourcePath) : '';

  for (const tab of openTabs) {
    const isActive = normalizePathKey(tab.path) === activeKey;
    const btn = document.createElement('div');
    btn.className = `doc-tab${isActive ? ' active' : ''}`;
    btn.title = tab.title;

    const name = document.createElement('span');
    name.className = 'doc-tab-name';
    name.textContent = tab.title;
    btn.appendChild(name);

    if (tab.highlightCount > 0) {
      const cnt = document.createElement('span');
      cnt.className = 'doc-tab-count';
      cnt.textContent = String(tab.highlightCount);
      btn.appendChild(cnt);
    }

    const closeBtn = document.createElement('button');
    closeBtn.className = 'doc-tab-close';
    closeBtn.textContent = '×';
    closeBtn.title = '关闭标签页';
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeTab(tab.path);
    });
    btn.appendChild(closeBtn);

    btn.addEventListener('click', () => {
      if (!isActive) void openPdf({ path: tab.path });
    });
    btn.addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        void closeTab(tab.path);
      }
    });
    tabsList.appendChild(btn);
  }
}

function upsertTab(pathStr: string, title: string, isZotero: boolean, highlightCount: number): void {
  const key = normalizePathKey(pathStr);
  const existing = openTabs.find((t) => normalizePathKey(t.path) === key);
  if (existing) {
    existing.title = title;
    existing.isZotero = isZotero;
    existing.highlightCount = highlightCount;
  } else {
    openTabs.push({ path: pathStr, title, isZotero, highlightCount });
  }
}

async function closeTab(pathStr: string): Promise<void> {
  const key = normalizePathKey(pathStr);
  const idx = openTabs.findIndex((t) => normalizePathKey(t.path) === key);
  const wasActive = Boolean(currentDoc && normalizePathKey(currentDoc.sourcePath) === key);
  if (idx >= 0) {
    openTabs.splice(idx, 1);
  }
  if (wasActive) {
    const nextTab = openTabs[Math.max(0, (idx >= 0 ? idx : 0) - 1)];
    if (nextTab) {
      await openPdf({ path: nextTab.path });
    } else {
      openSequenceId += 1;
      await cleanupCurrentPdf();
      void callToolJson('reader_close_pdf', {}).catch(() => {});
      renderHighlightsTab();
      renderZoteroDetailTab();
      showWelcomeView();
      showToast('已关闭当前文献');
    }
  } else {
    renderTabs();
  }
}

async function closeAllTabs(): Promise<void> {
  if (openTabs.length === 0 && !currentDoc) return;
  openTabs = [];
  openSequenceId += 1;
  await cleanupCurrentPdf();
  void callToolJson('reader_close_pdf', {}).catch(() => {});
  renderHighlightsTab();
  renderZoteroDetailTab();
  updateTopbarAndRibbon();
  showWelcomeView();
  showToast('已关闭全部打开的文献');
}

function updatePageIndicator(): void {
  pageInput.value = String(currentPageNum);
  pageTotal.textContent = `/ ${Math.max(1, pages.length)}`;
  updateReadingProgress();
  if (currentDoc) {
    if (pagePersistTimer !== null) window.clearTimeout(pagePersistTimer);
    const pPath = currentDoc.sourcePath;
    const pNum = currentPageNum;
    pagePersistTimer = window.setTimeout(() => {
      void callToolJson('reader_update_last_page', { sourcePath: pPath, pageNum: pNum }).catch(() => {});
    }, 900);
  }
}

// ---------------------------------------------------------------------------
// Welcome Screen, Open Quick Menu & Recent Menu
// ---------------------------------------------------------------------------
function showWelcomeView(): void {
  closeQuickFindBar();
  welcomeView.classList.remove('hidden');
  loadingView.classList.add('hidden');
  pagesContainer.classList.add('hidden');
  updateTopbarAndRibbon();
  renderWelcomeLists();
}

async function refreshContextAndLocalDocs(quiet = true, forceRefresh = false): Promise<void> {
  try {
    lastLocalAutoRefreshAt = Date.now();
    const ctxData = await callToolJson<{
      recentFiles: RecentPdfEntry[];
      contextPdfs: ContextPdfEntry[];
      localPdfs?: LocalQuickPdfEntry[];
      highlightedPaperCount?: number;
      zoteroStatus: ZoteroStatus;
    }>('reader_get_context_docs', forceRefresh ? { forceRefresh: true } : {});
    recentFiles = ctxData.recentFiles || [];
    contextPdfs = ctxData.contextPdfs || [];
    if (Array.isArray(ctxData.localPdfs)) localPdfs = ctxData.localPdfs;
    if (typeof ctxData.highlightedPaperCount === 'number') {
      highlightedPaperCount = ctxData.highlightedPaperCount;
    }
    zoteroStatus = ctxData.zoteroStatus || zoteroStatus;
    updateTopbarAndRibbon();
    renderOpenMenuLocalList();
    renderOpenMenuRecentList();
    if (!currentDoc) renderWelcomeLists();
    if (!studioBackdrop.classList.contains('hidden')) renderStudioLocalPickerList();
    if (!quiet) {
      const st = getLocalPdfStats(localPdfs);
      const subText = st.subfolders > 0 ? ` · 子文件夹 ${st.subfolders} 篇` : '';
      showToast(`已刷新：桌面 ${st.desktopTop} 篇 · 下载 ${st.downloadsTop} 篇${subText}`);
    }
  } catch (err) {
    if (!quiet) showToast(`刷新本地列表失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

function switchOpenMenuTab(tab: 'local' | 'recent'): void {
  activeOpenMenuTab = tab;
  openMenuTabs.querySelectorAll<HTMLButtonElement>('.menu-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.openTab === tab);
  });
  openMenuLocalList.classList.toggle('hidden', tab !== 'local');
  openMenuRecentList.classList.toggle('hidden', tab !== 'recent');
  menuRefreshLocal.classList.toggle('hidden', tab !== 'local');
  if (tab === 'local') renderOpenMenuLocalList();
  else renderOpenMenuRecentList();
}

function renderOpenMenuLocalList(): void {
  openMenuLocalList.innerHTML = '';
  const topItems = localPdfs.filter((f) => !f.subFolder);
  if (topItems.length === 0) {
    openMenuLocalList.innerHTML = '<div class="empty-state" style="padding:14px 8px">桌面或下载文件夹中暂无 PDF 文件</div>';
    return;
  }
  for (const item of topItems) {
    const btn = document.createElement('button');
    btn.className = `dropdown-item${item.oversized ? ' is-oversized' : ''}`;
    btn.type = 'button';
    btn.title = formatLocalPdfTooltip(item);
    btn.innerHTML = `
      <span class="dropdown-item-title">${escapeHtml(item.fileName)}</span>
      <span class="dropdown-item-sub">${escapeHtml(formatLocalPdfMeta(item))}</span>
    `;
    btn.addEventListener('click', () => {
      if (item.oversized) {
        showToast(`文件过大（${formatFileSize(item.size)}），超过侧栏预览上限 150 MB`, 4000);
        return;
      }
      openMenu.classList.add('hidden');
      void openPdf({ path: item.path });
    });
    openMenuLocalList.appendChild(btn);
  }
}

function renderOpenMenuRecentList(): void {
  openMenuRecentList.innerHTML = '';
  let any = false;

  if (contextPdfs.length > 0) {
    any = true;
    const h = document.createElement('div');
    h.className = 'dropdown-section-title';
    h.textContent = '本轮对话';
    openMenuRecentList.appendChild(h);
    for (const c of contextPdfs.slice(0, 6)) {
      const btn = document.createElement('button');
      btn.className = 'dropdown-item';
      btn.type = 'button';
      btn.innerHTML = `<span class="dropdown-item-title">${escapeHtml(c.fileName)}</span><span class="dropdown-item-sub">${escapeHtml(c.sourceLabel)}</span>`;
      btn.addEventListener('click', () => {
        openMenu.classList.add('hidden');
        void openPdf({ path: c.path });
      });
      openMenuRecentList.appendChild(btn);
    }
  }

  if (recentFiles.length > 0) {
    any = true;
    if (contextPdfs.length > 0) {
      const h = document.createElement('div');
      h.className = 'dropdown-section-title';
      h.textContent = '最近阅读';
      openMenuRecentList.appendChild(h);
    }
    for (const r of recentFiles.slice(0, 10)) {
      const row = document.createElement('div');
      row.className = 'dropdown-item-with-del';
      const btn = document.createElement('button');
      btn.className = 'dropdown-item';
      btn.type = 'button';
      const meta = [
        `第 ${r.lastPage || 1} 页`,
        r.highlightCount ? `${r.highlightCount} 条高亮` : null,
        r.zoteroItemKey ? 'Zotero' : null,
      ]
        .filter(Boolean)
        .join(' · ');
      btn.innerHTML = `<span class="dropdown-item-title">${escapeHtml(r.zoteroTitle || r.fileName)}</span><span class="dropdown-item-sub">${escapeHtml(meta)}</span>`;
      btn.addEventListener('click', () => {
        openMenu.classList.add('hidden');
        void openPdf({ path: r.path });
      });
      const del = document.createElement('button');
      del.className = 'icon-btn dropdown-del-btn';
      del.type = 'button';
      del.title = '移除记录';
      del.textContent = '✕';
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        void removeRecentEntry(r.path);
      });
      row.append(btn, del);
      openMenuRecentList.appendChild(row);
    }
  }

  if (!any) {
    openMenuRecentList.innerHTML = '<div class="empty-state" style="padding:14px 8px">暂无最近打开的 PDF</div>';
  }
}

async function removeRecentEntry(targetPath: string): Promise<void> {
  try {
    const res = await callToolJson<{ recentFiles: RecentPdfEntry[] }>('reader_remove_recent', {
      path: targetPath,
    });
    recentFiles = res.recentFiles || [];
    renderOpenMenuRecentList();
    if (!currentDoc) renderWelcomeLists();
  } catch {
    // ignore
  }
}

function switchWelcomeTab(tab: 'local' | 'zotero' | 'recent' | 'context', userInitiated = false): void {
  if (userInitiated) welcomeTabUserChosen = true;
  activeWelcomeTab = tab;
  renderWelcomeLists();
}

function renderWelcomeLists(): void {
  const zoteroPdfItems = zoteroItems.filter((i) => i.hasPdf).slice(0, 8);
  welcomeTabContext.classList.toggle('hidden', contextPdfs.length === 0);

  if (!welcomeTabUserChosen) {
    if (localPdfs.length > 0) activeWelcomeTab = 'local';
    else if (zoteroPdfItems.length > 0) activeWelcomeTab = 'zotero';
    else if (recentFiles.length > 0) activeWelcomeTab = 'recent';
    else if (contextPdfs.length > 0) activeWelcomeTab = 'context';
  } else if (activeWelcomeTab === 'context' && contextPdfs.length === 0) {
    activeWelcomeTab = 'local';
  }

  document.querySelectorAll<HTMLButtonElement>('#welcome-hub-panel [data-welcome-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.welcomeTab === activeWelcomeTab);
  });
  btnWelcomeRefreshLocal.classList.toggle('hidden', activeWelcomeTab !== 'local');
  btnWelcomeSeeAll.classList.toggle('hidden', activeWelcomeTab !== 'zotero');
  welcomeLocalBar.classList.toggle('hidden', activeWelcomeTab !== 'local' || localPdfs.length === 0);

  welcomeTabList.innerHTML = '';

  if (activeWelcomeTab === 'local') {
    if (!settings.desktopScanEnabled && !settings.customLocalDir?.trim() && localPdfs.length === 0) {
      const box = document.createElement('div');
      box.className = 'welcome-connect-card';
      box.innerHTML = `
        <div>尚未授权读取本机桌面与下载目录。所有文件仅在你本机读取，绝不上传。</div>
        <button type="button" class="btn btn-tonal btn-sm act-connect-local">连接本机桌面 / 文献目录</button>
      `;
      box.querySelector('.act-connect-local')?.addEventListener('click', () => openOnboardingModal());
      welcomeTabList.appendChild(box);
      return;
    }
    if (localPdfs.length === 0) {
      welcomeTabList.innerHTML = '<div class="empty-state">桌面与下载文件夹暂无 PDF，可点击上方输入框左侧「+」导入或直接拖入。</div>';
      return;
    }
    welcomeLocalScope = updateLocalScopeBar(
      welcomeLocalScopes,
      welcomeScopeSubfolders,
      'localScope',
      welcomeLocalScope,
      localPdfs,
    );
    const visible = filterLocalPdfEntries(localPdfs, welcomeLocalScope, welcomeLocalQuery);
    if (visible.length === 0) {
      welcomeTabList.innerHTML = welcomeLocalQuery.trim()
        ? '<div class="empty-state">未找到匹配该关键词的本地 PDF。</div>'
        : '<div class="empty-state">该分类下暂无 PDF 文件。</div>';
      return;
    }
    for (const f of visible) {
      const row = document.createElement('div');
      row.className = `welcome-row${f.oversized ? ' is-oversized' : ''}`;
      row.role = 'button';
      row.tabIndex = 0;
      row.title = formatLocalPdfTooltip(f);
      row.innerHTML = `
        <div class="welcome-row-main">
          <div class="welcome-row-title">${escapeHtml(f.fileName)}</div>
          <div class="welcome-row-meta">${escapeHtml(formatLocalPdfMeta(f))}</div>
        </div>
      `;
      const openThis = () => {
        if (f.oversized) {
          showToast(`文件过大（${formatFileSize(f.size)}），超过侧栏预览上限 150 MB`, 4000);
          return;
        }
        void openPdf({ path: f.path });
      };
      row.addEventListener('click', openThis);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openThis();
        }
      });
      welcomeTabList.appendChild(row);
    }
    return;
  }

  if (activeWelcomeTab === 'zotero') {
    if (settings.zoteroConnected === false) {
      const box = document.createElement('div');
      box.className = 'welcome-connect-card';
      box.innerHTML = `
        <div>尚未连接你的本地 Zotero 文献库。授权后可在本机无锁浏览文集、搜索 PDF 并同步笔记。</div>
        <button type="button" class="btn btn-tonal btn-sm act-connect-zotero">连接我的 Zotero 文献库</button>
      `;
      box.querySelector('.act-connect-zotero')?.addEventListener('click', () => openOnboardingModal());
      welcomeTabList.appendChild(box);
      return;
    }
    if (zoteroPdfItems.length === 0) {
      welcomeTabList.innerHTML = '<div class="empty-state">暂无带本地 PDF 的 Zotero 文献，点击「查看全部 →」浏览完整文献库。</div>';
      return;
    }
    for (const it of zoteroPdfItems) {
      const row = document.createElement('div');
      row.className = 'welcome-row';
      row.role = 'button';
      row.tabIndex = 0;
      const meta = [it.authorShort, it.year, it.publication].filter(Boolean).join(' · ') || it.pdfAttachment?.fileName || '';
      row.innerHTML = `
        <div class="welcome-row-main">
          <div class="welcome-row-title">${escapeHtml(it.title)}</div>
          <div class="welcome-row-meta">${escapeHtml(meta)}</div>
        </div>
      `;
      row.addEventListener('click', () => void openPdf({ zoteroKey: it.key }));
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          void openPdf({ zoteroKey: it.key });
        }
      });
      welcomeTabList.appendChild(row);
    }
    return;
  }

  if (activeWelcomeTab === 'context') {
    for (const c of contextPdfs.slice(0, 8)) {
      const row = document.createElement('div');
      row.className = 'welcome-row';
      row.role = 'button';
      row.tabIndex = 0;
      const meta = [c.sourceLabel, c.highlightCount ? `${c.highlightCount} 条译文` : null].filter(Boolean).join(' · ');
      row.innerHTML = `
        <div class="welcome-row-main">
          <div class="welcome-row-title">${escapeHtml(c.fileName)}</div>
          <div class="welcome-row-meta">${escapeHtml(meta)}</div>
        </div>
      `;
      row.addEventListener('click', () => void openPdf({ path: c.path }));
      welcomeTabList.appendChild(row);
    }
    return;
  }

  // Recent tab
  if (recentFiles.length === 0) {
    welcomeTabList.innerHTML = '<div class="empty-state">暂无最近阅读记录。</div>';
    return;
  }
  for (const r of recentFiles.slice(0, 8)) {
    const row = document.createElement('div');
    row.className = 'welcome-row';
    row.role = 'button';
    row.tabIndex = 0;
    const meta = [
      `第 ${r.lastPage || 1} 页`,
      r.highlightCount ? `${r.highlightCount} 条高亮` : null,
      r.zoteroItemKey ? 'Zotero' : null,
    ]
      .filter(Boolean)
      .join(' · ');
    row.innerHTML = `
      <div class="welcome-row-main">
        <div class="welcome-row-title">${escapeHtml(r.zoteroTitle || r.fileName)}</div>
        <div class="welcome-row-meta">${escapeHtml(meta)}</div>
      </div>
      <button class="welcome-row-del" type="button" title="从最近阅读移除">✕</button>
    `;
    row.querySelector('.welcome-row-del')?.addEventListener('click', (e) => {
      e.stopPropagation();
      void removeRecentEntry(r.path);
    });
    row.addEventListener('click', () => void openPdf({ path: r.path }));
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        void openPdf({ path: r.path });
      }
    });
    welcomeTabList.appendChild(row);
  }
}

// ---------------------------------------------------------------------------
// Zotero Library Drawer
// ---------------------------------------------------------------------------
async function refreshZoteroLibrary(forceRefresh = false): Promise<void> {
  try {
    const res = await callToolJson<{
      status: ZoteroStatus;
      collections: ZoteroCollection[];
      tags: Array<{ name: string; count: number }>;
      items: ZoteroItemSummary[];
      totalMatched: number;
    }>('reader_zotero_browse', {
      query: zoteroSearchInput.value.trim() || undefined,
      collectionKey: selectedCollectionKey || undefined,
      tag: selectedTag || undefined,
      onlyWithPdf: zoteroPdfOnly.checked,
      limit: 120,
      forceRefresh,
    });
    zoteroStatus = res.status;
    zoteroCollections = res.collections;
    zoteroTags = res.tags;
    zoteroItems = res.items;

    renderZoteroDrawer();
    updateTopbarAndRibbon();
    if (!currentDoc) renderWelcomeLists();
  } catch (err) {
    zoteroStatusDot.className = 'status-dot err';
    zoteroStatusBar.textContent = `读取 Zotero 失败：${err instanceof Error ? err.message : String(err)}`;
  }
}

function renderZoteroDrawer(): void {
  if (!zoteroStatus) return;

  if (zoteroStatus.available) {
    zoteroStatusDot.className = 'status-dot ok';
    const modeLabel = zoteroStatus.desktopRunning
      ? 'Zotero 运行中（无锁快照读取）'
      : '离线直读（支持安全回写本地库）';
    zoteroStatusBar.textContent = `${zoteroStatus.totalItems} 篇文献 · ${zoteroStatus.totalPdfs} 篇含 PDF · ${modeLabel}`;
  } else {
    zoteroStatusDot.className = 'status-dot err';
    zoteroStatusBar.textContent = zoteroStatus.error || '未找到本地 Zotero 数据库，可在设置中指定目录';
  }

  // Collections hierarchy
  zoteroCollectionsList.classList.toggle('hidden', colsCollapsed);
  btnToggleCols.textContent = colsCollapsed ? '展开' : '折叠';
  zoteroCollectionsList.innerHTML = '';

  const allBtn = document.createElement('button');
  allBtn.className = `col-item${selectedCollectionKey === null ? ' active' : ''}`;
  allBtn.innerHTML = `<span class="col-item-name">全部文献</span><span class="col-item-count">${zoteroStatus.totalItems} (${zoteroStatus.totalPdfs} PDF)</span>`;
  allBtn.addEventListener('click', () => {
    selectedCollectionKey = null;
    void refreshZoteroLibrary();
  });
  zoteroCollectionsList.appendChild(allBtn);

  const byParent = new Map<string | null, ZoteroCollection[]>();
  for (const c of zoteroCollections) {
    const pk = c.parentKey ?? null;
    const arr = byParent.get(pk) || [];
    arr.push(c);
    byParent.set(pk, arr);
  }

  const appendColNodes = (parentKey: string | null, depth: number) => {
    const children = byParent.get(parentKey) || [];
    for (const c of children) {
      const btn = document.createElement('button');
      btn.className = `col-item${selectedCollectionKey === c.key ? ' active' : ''}`;
      btn.style.paddingLeft = `${10 + depth * 14}px`;
      btn.innerHTML = `<span class="col-item-name">${depth > 0 ? '└ ' : ''}${escapeHtml(c.name)}</span><span class="col-item-count">${c.itemCount}/${c.pdfCount}</span>`;
      btn.addEventListener('click', () => {
        selectedCollectionKey = selectedCollectionKey === c.key ? null : c.key;
        void refreshZoteroLibrary();
      });
      zoteroCollectionsList.appendChild(btn);
      appendColNodes(c.key, depth + 1);
    }
  };
  appendColNodes(null, 0);

  // Top Tags
  if (zoteroTags.length > 0) {
    zoteroTagsBar.classList.remove('hidden');
    zoteroTagsBar.innerHTML = '';
    for (const t of zoteroTags.slice(0, 16)) {
      const pill = document.createElement('button');
      pill.className = `tag-pill${selectedTag === t.name ? ' active' : ''}`;
      pill.textContent = `#${t.name} (${t.count})`;
      pill.addEventListener('click', () => {
        selectedTag = selectedTag === t.name ? null : t.name;
        void refreshZoteroLibrary();
      });
      zoteroTagsBar.appendChild(pill);
    }
  } else {
    zoteroTagsBar.classList.add('hidden');
  }

  // Items (sorted according to user selection)
  zoteroItemsList.innerHTML = '';
  if (zoteroItems.length === 0) {
    zoteroItemsList.innerHTML =
      '<div class="empty-state">当前筛选下没有匹配的文献。<br/>尝试取消勾选「仅含 PDF」或切换文集。</div>';
    return;
  }

  const sortedItems = [...zoteroItems];
  if (zoteroSortMode === 'year') {
    sortedItems.sort((a, b) => (parseInt(b.year || '0', 10) || 0) - (parseInt(a.year || '0', 10) || 0));
  } else if (zoteroSortMode === 'title') {
    sortedItems.sort((a, b) => a.title.localeCompare(b.title));
  }

  for (const item of sortedItems) {
    const isCurrent = currentZoteroItem?.key === item.key;
    const card = document.createElement('div');
    card.className = `z-item-card${isCurrent ? ' active' : ''}`;
    const metaLine = [
      item.authorShort,
      item.year,
      item.publication,
      item.hasPdf ? 'PDF' : '仅元数据',
      item.noteCount > 0 ? `${item.noteCount} 笔记` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    card.innerHTML = `
      <div class="z-item-title">${escapeHtml(item.title)}</div>
      <div class="z-item-meta">${escapeHtml(metaLine || item.key)}</div>
    `;
    card.addEventListener('click', async () => {
      if (item.hasPdf) {
        toggleZoteroDrawer(false);
        await openPdf({ zoteroKey: item.key });
      } else {
        // Still allow inspecting Zotero metadata & notes!
        try {
          const detail = await callToolJson<{ item: ZoteroItemDetail | null }>(
            'reader_zotero_item_detail',
            { itemKey: item.key },
          );
          if (detail.item) {
            currentZoteroItem = detail.item;
            renderZoteroDetailTab();
            openInspectorTab('zotero');
            showToast('该条目暂无本地 PDF，已在详情栏展示元数据与笔记');
          }
        } catch (err) {
          showToast(err instanceof Error ? err.message : String(err));
        }
      }
    });
    zoteroItemsList.appendChild(card);
  }
}

function toggleZoteroDrawer(force?: boolean): void {
  const show = force !== undefined ? force : zoteroDrawer.classList.contains('hidden');
  zoteroDrawer.classList.toggle('hidden', !show);
  drawerBackdrop.classList.toggle('hidden', !show);
  btnZoteroDrawer.classList.toggle('active', show);
  if (show) {
    void refreshZoteroLibrary();
  }
}

// ---------------------------------------------------------------------------
// PDF Loading, Rendering & Pixel-Accurate PDF.js v6 TextLayer
// ---------------------------------------------------------------------------
async function streamPdfBytes(binaryToken: string, totalBytes: number): Promise<Uint8Array> {
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  const CHUNK = 512 * 1024;
  while (offset < totalBytes) {
    const pct = totalBytes > 0 ? Math.min(99, Math.round((offset / totalBytes) * 100)) : 0;
    setLoadingProgress(`正在加载 PDF 文献… ${pct}%`, pct);
    const chunk = await callToolJson<{
      base64: string;
      bytesRead: number;
      eof: boolean;
    }>('reader_load_chunk', { binaryToken, offset, length: CHUNK });
    if (chunk.bytesRead <= 0) break;
    const bytes = base64ToUint8Array(chunk.base64);
    out.set(bytes, offset);
    offset += bytes.length;
    if (chunk.eof) break;
  }
  return offset === totalBytes ? out : out.subarray(0, offset);
}

async function cleanupCurrentPdf(): Promise<void> {
  closeTranslatePopover(true);
  closeAskAiPopover();
  hideSelectionBar();
  closeQuickFindBar();
  if (pageObserver) {
    pageObserver.disconnect();
    pageObserver = null;
  }
  for (const p of pages) {
    try {
      p.textLayerInstance?.cancel();
    } catch {
      // ignore
    }
  }
  if (pdfLoadingTask) {
    try {
      await pdfLoadingTask.destroy();
    } catch {
      // ignore
    }
    pdfLoadingTask = null;
  }
  pdfDoc = null;
  pages = [];
  pageTextCache.clear();
  pagesContainer.innerHTML = '';
  pdfOutlineList.innerHTML = '';
  pdfSearchResults.innerHTML = '';
  pdfSearchResults.classList.add('hidden');
  currentDoc = null;
  currentZoteroItem = null;
  highlights = [];
}

function getTargetPageWidth(pdfWidth: number): number {
  const avail = Math.max(280, viewport.clientWidth - 28);
  const base = Math.min(avail, Math.max(pdfWidth * 1.35, 760));
  return Math.round(Math.max(240, base * zoomFactor));
}

function applyPageDimensions(): void {
  btnZoomFit.textContent = `${Math.round(zoomFactor * 100)}%`;
  for (const p of pages) {
    const cssW = getTargetPageWidth(p.pdfWidth);
    const scale = cssW / Math.max(1, p.pdfWidth);
    const cssH = Math.max(100, Math.round(p.pdfHeight * scale));
    p.cardEl.style.width = `${cssW}px`;
    p.stageEl.style.width = `${cssW}px`;
    p.stageEl.style.height = `${cssH}px`;
    p.stageEl.style.setProperty('--total-scale-factor', String(scale));
    p.renderedScale = 0; // trigger re-render for visible pages
  }
}

function createPageCard(pageNum: number, pdfWidth: number, pdfHeight: number): PageMeta {
  const cardEl = document.createElement('div');
  cardEl.className = 'pdf-page-card';
  cardEl.dataset.pageNum = String(pageNum);

  const stageEl = document.createElement('div');
  stageEl.className = 'page-stage';
  stageEl.dataset.pageNum = String(pageNum);

  const canvas = document.createElement('canvas');
  canvas.className = 'pdf-canvas';

  const highlightLayerEl = document.createElement('div');
  highlightLayerEl.className = 'highlight-layer';

  const textLayerEl = document.createElement('div');
  textLayerEl.className = 'textLayer';
  textLayerEl.dataset.pageNum = String(pageNum);

  const badge = document.createElement('span');
  badge.className = 'page-num-badge';
  badge.textContent = `P.${pageNum}`;

  stageEl.append(canvas, highlightLayerEl, textLayerEl, badge);
  cardEl.appendChild(stageEl);
  pagesContainer.appendChild(cardEl);

  const meta: PageMeta = {
    pageNum,
    pdfWidth,
    pdfHeight,
    cardEl,
    stageEl,
    canvas,
    highlightLayerEl,
    textLayerEl,
    renderedScale: 0,
    rendering: false,
    textLayerInstance: null,
  };

  // Prevent browser text selection jump outside page bounds
  textLayerEl.addEventListener('mousedown', () => {
    textLayerEl.classList.add('selecting');
  });

  // Hit-test highlights underneath .textLayer so users can BOTH select text AND hover/click highlights!
  const findHitHighlightEl = (clientX: number, clientY: number): HTMLElement | null => {
    const rects = highlightLayerEl.querySelectorAll<HTMLElement>('.hl-rect');
    for (let i = rects.length - 1; i >= 0; i--) {
      const r = rects[i].getBoundingClientRect();
      if (clientX >= r.left - 2 && clientX <= r.right + 2 && clientY >= r.top - 2 && clientY <= r.bottom + 2) {
        return rects[i];
      }
    }
    return null;
  };

  let lastHoveredKey = '';
  stageEl.addEventListener('mousemove', (e) => {
    if (e.buttons !== 0) {
      if (lastHoveredKey) {
        highlightLayerEl.querySelectorAll('.hl-rect.hovered').forEach((el) => el.classList.remove('hovered'));
        stageEl.classList.remove('hl-hovering');
        lastHoveredKey = '';
      }
      return;
    }
    const hit = findHitHighlightEl(e.clientX, e.clientY);
    const hitKey = hit ? (hit.dataset.hlId ? `hl:${hit.dataset.hlId}` : hit.dataset.zoteroAnnKey ? `za:${hit.dataset.zoteroAnnKey}` : '') : '';
    if (hitKey === lastHoveredKey) return;
    highlightLayerEl.querySelectorAll('.hl-rect.hovered').forEach((el) => el.classList.remove('hovered'));
    lastHoveredKey = hitKey;
    if (hit && hitKey) {
      stageEl.classList.add('hl-hovering');
      const attr = hit.dataset.hlId ? `[data-hl-id="${hit.dataset.hlId}"]` : `[data-zotero-ann-key="${hit.dataset.zoteroAnnKey}"]`;
      highlightLayerEl.querySelectorAll(attr).forEach((el) => el.classList.add('hovered'));
    } else {
      stageEl.classList.remove('hl-hovering');
    }
  });

  stageEl.addEventListener('mouseleave', () => {
    if (lastHoveredKey) {
      highlightLayerEl.querySelectorAll('.hl-rect.hovered').forEach((el) => el.classList.remove('hovered'));
      stageEl.classList.remove('hl-hovering');
      lastHoveredKey = '';
    }
  });

  stageEl.addEventListener('click', (e) => {
    const selText = window.getSelection()?.toString().trim() || '';
    if (selText.length > 0) return;
    const hit = findHitHighlightEl(e.clientX, e.clientY);
    if (!hit) return;
    e.stopPropagation();
    if (hit.dataset.hlId) {
      const found = highlights.find((h) => h.id === hit.dataset.hlId);
      if (found) openHighlightInPopover(found, e.clientX, e.clientY);
    } else if (hit.dataset.zoteroAnnKey && currentZoteroItem?.annotations?.length) {
      const ann = currentZoteroItem.annotations.find((a) => a.key === hit.dataset.zoteroAnnKey);
      if (ann) {
        const normRects: NormalizedRect[] = ann.rects
          .filter((rect) => Array.isArray(rect) && rect.length >= 4)
          .map(([x1, y1, x2, y2]) => {
            const nx = Math.max(0, Math.min(1, x1 / meta.pdfWidth));
            const ny = Math.max(0, Math.min(1, (meta.pdfHeight - y2) / meta.pdfHeight));
            const nw = Math.max(0.005, Math.min(1 - nx, (x2 - x1) / meta.pdfWidth));
            const nh = Math.max(0.005, Math.min(1 - ny, (y2 - y1) / meta.pdfHeight));
            return { x: nx, y: ny, w: nw, h: nh };
          });
        showSelectionPopover(
          {
            pageNum: meta.pageNum,
            originalText: ann.text || ann.comment,
            cleanedText: ann.text || ann.comment,
            translatedText: ann.comment || '',
            engine: 'zotero',
            targetLang: settings.targetLang,
            rects: normRects,
            pdfRects: ann.rects,
            anchorX: e.clientX,
            anchorY: e.clientY + 10,
          },
          !ann.comment,
        );
      }
    }
  });

  return meta;
}

async function renderPage(meta: PageMeta): Promise<void> {
  if (!pdfDoc || meta.rendering) return;
  const cssW = meta.stageEl.clientWidth || getTargetPageWidth(meta.pdfWidth);
  const scale = cssW / Math.max(1, meta.pdfWidth);
  if (Math.abs(meta.renderedScale - scale) < 0.01) return;

  meta.rendering = true;
  try {
    const pdfPage = await pdfDoc.getPage(meta.pageNum);
    const dpr = Math.min(window.devicePixelRatio || 1, 2.25);
    const renderViewport = pdfPage.getViewport({ scale: scale * dpr });
    const cssViewport = pdfPage.getViewport({ scale });

    meta.canvas.width = Math.max(1, Math.floor(renderViewport.width));
    meta.canvas.height = Math.max(1, Math.floor(renderViewport.height));
    const ctx = meta.canvas.getContext('2d');
    if (ctx) {
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, meta.canvas.width, meta.canvas.height);
      ctx.restore();
      await pdfPage.render({
        canvas: meta.canvas,
        canvasContext: ctx,
        viewport: renderViewport,
      }).promise;
    }

    // Render pixel-accurate PDF.js v6 TextLayer
    try {
      meta.textLayerInstance?.cancel();
    } catch {
      // ignore
    }
    meta.textLayerEl.innerHTML = '';
    meta.stageEl.style.setProperty('--total-scale-factor', String(cssViewport.scale));
    pdfjsLib.setLayerDimensions(meta.textLayerEl, cssViewport);

    const textContent = await pdfPage.getTextContent();
    // Cache plain text for fast Ctrl+F search
    if (!pageTextCache.has(meta.pageNum)) {
      const joined = (textContent.items as Array<{ str?: string }>)
        .map((it) => it.str || '')
        .join(' ')
        .replace(/\s+/g, ' ');
      pageTextCache.set(meta.pageNum, joined);
    }

    const tl = new pdfjsLib.TextLayer({
      textContentSource: textContent,
      container: meta.textLayerEl,
      viewport: cssViewport,
    });
    meta.textLayerInstance = tl;
    await tl.render();

    const endDiv = document.createElement('div');
    endDiv.className = 'endOfContent';
    meta.textLayerEl.appendChild(endDiv);

    meta.renderedScale = scale;
    renderPageHighlights(meta);
    if (meta.pageNum === 1 && currentDoc && !capturedCoverDocIds.has(currentDoc.docId)) {
      const snapDocId = currentDoc.docId;
      const snapSourcePath = currentDoc.sourcePath;
      const snapCanvas = meta.canvas;
      capturedCoverDocIds.add(snapDocId);
      window.setTimeout(() => {
        void captureAndUploadPageCover(snapDocId, snapSourcePath, snapCanvas);
      }, 280);
    }
  } catch (err) {
    console.warn(`[pdf-translator] render page ${meta.pageNum} error:`, err);
  } finally {
    meta.rendering = false;
  }
}

function renderPageHighlights(meta: PageMeta): void {
  meta.highlightLayerEl.innerHTML = '';

  // 1. Saved translation highlights from this plugin
  const pageHls = highlights.filter((h) => h.pageNum === meta.pageNum);
  for (const h of pageHls) {
    for (const r of h.rects) {
      const el = document.createElement('div');
      el.className = `hl-rect hl-${h.color}`;
      el.dataset.hlId = h.id;
      el.style.left = `${(r.x * 100).toFixed(3)}%`;
      el.style.top = `${(r.y * 100).toFixed(3)}%`;
      el.style.width = `${(r.w * 100).toFixed(3)}%`;
      el.style.height = `${(r.h * 100).toFixed(3)}%`;
      el.title = `${(h.translatedText || h.cleanedText).slice(0, 120)}${h.comment ? `\n批注：${h.comment}` : ''}`;
      meta.highlightLayerEl.appendChild(el);
    }
  }

  // 2. Existing native Zotero PDF annotations (if matched & not already duplicated)
  if (currentZoteroItem?.annotations?.length) {
    const syncedAnnKeys = new Set(highlights.map((h) => h.zoteroAnnotationKey).filter(Boolean));
    for (const ann of currentZoteroItem.annotations) {
      if (ann.pageIndex !== meta.pageNum - 1) continue;
      if (syncedAnnKeys.has(ann.key)) continue;
      for (const rect of ann.rects) {
        if (!Array.isArray(rect) || rect.length < 4) continue;
        const [x1, y1, x2, y2] = rect;
        const nx = Math.max(0, Math.min(1, x1 / meta.pdfWidth));
        const ny = Math.max(0, Math.min(1, (meta.pdfHeight - y2) / meta.pdfHeight));
        const nw = Math.max(0.005, Math.min(1 - nx, (x2 - x1) / meta.pdfWidth));
        const nh = Math.max(0.005, Math.min(1 - ny, (y2 - y1) / meta.pdfHeight));

        const el = document.createElement('div');
        el.className = 'hl-rect hl-zotero';
        el.dataset.zoteroAnnKey = ann.key;
        el.style.background = `${ann.color || '#ffd400'}55`;
        el.style.left = `${(nx * 100).toFixed(3)}%`;
        el.style.top = `${(ny * 100).toFixed(3)}%`;
        el.style.width = `${(nw * 100).toFixed(3)}%`;
        el.style.height = `${(nh * 100).toFixed(3)}%`;
        el.title = `[Zotero 标注] ${ann.comment || ann.text}`;
        meta.highlightLayerEl.appendChild(el);
      }
    }
  }
}

function renderAllPageHighlights(): void {
  for (const p of pages) {
    renderPageHighlights(p);
  }
}

function setupPageObserver(): void {
  if (pageObserver) pageObserver.disconnect();
  pageObserver = new IntersectionObserver(
    (entries) => {
      let best: { num: number; ratio: number } | null = null;
      for (const entry of entries) {
        const num = Number((entry.target as HTMLElement).dataset.pageNum || '0');
        const meta = pages[num - 1];
        if (!meta) continue;
        if (entry.isIntersecting) {
          void renderPage(meta);
          if (pages[num - 2]) void renderPage(pages[num - 2]);
          if (pages[num]) void renderPage(pages[num]);
          if (!best || entry.intersectionRatio > best.ratio) {
            best = { num, ratio: entry.intersectionRatio };
          }
        }
      }
      if (best && best.num !== currentPageNum) {
        currentPageNum = best.num;
        updatePageIndicator();
      }
    },
    { root: viewport, rootMargin: '420px 0px', threshold: [0.05, 0.3, 0.6] },
  );
  for (const p of pages) pageObserver.observe(p.cardEl);
}

function scrollToPage(pageNum: number, flashHighlightId?: string): void {
  const clamped = Math.max(1, Math.min(pages.length, pageNum));
  const meta = pages[clamped - 1];
  if (!meta) return;
  currentPageNum = clamped;
  updatePageIndicator();
  meta.cardEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  void renderPage(meta).then(() => {
    if (flashHighlightId) {
      const els = meta.highlightLayerEl.querySelectorAll(`[data-hl-id="${flashHighlightId}"]`);
      els.forEach((el) => {
        el.classList.remove('flash');
        void (el as HTMLElement).offsetWidth;
        el.classList.add('flash');
      });
    }
  });
}

async function loadPdfOutline(): Promise<void> {
  pdfOutlineList.innerHTML = '';
  if (!pdfDoc) return;
  try {
    const rawOutline = await pdfDoc.getOutline();
    if (!rawOutline || rawOutline.length === 0) {
      pdfOutlineList.innerHTML = '<div class="empty-state">该 PDF 未内置书签目录，可使用上方全文搜索快速定位。</div>';
      return;
    }
    const entries: OutlineEntry[] = [];
    const walk = async (nodes: typeof rawOutline, level: number) => {
      for (const node of nodes) {
        let pNum: number | null = null;
        try {
          let dest = node.dest;
          if (typeof dest === 'string') dest = await pdfDoc!.getDestination(dest);
          if (Array.isArray(dest) && dest[0]) {
            const idx = await pdfDoc!.getPageIndex(dest[0]);
            pNum = idx + 1;
          }
        } catch {
          pNum = null;
        }
        entries.push({ title: node.title || '未命名章节', pageNum: pNum, level });
        if (node.items?.length) await walk(node.items, Math.min(level + 1, 3));
      }
    };
    await walk(rawOutline, 0);

    for (const e of entries) {
      const btn = document.createElement('button');
      btn.className = 'outline-item';
      btn.style.paddingLeft = `${8 + e.level * 14}px`;
      btn.textContent = e.pageNum ? `${e.title}  (P.${e.pageNum})` : e.title;
      if (e.pageNum) {
        btn.addEventListener('click', () => scrollToPage(e.pageNum!));
      }
      pdfOutlineList.appendChild(btn);
    }
  } catch {
    pdfOutlineList.innerHTML = '<div class="empty-state">无法解析该 PDF 目录。</div>';
  }
}

async function searchPdfPages(q: string): Promise<Array<{ pageNum: number; snippet: string }>> {
  if (!q || !pdfDoc) return [];
  const qLower = q.toLowerCase();
  const hits: Array<{ pageNum: number; snippet: string }> = [];

  for (let i = 1; i <= pdfDoc.numPages; i++) {
    let text = pageTextCache.get(i);
    if (text === undefined) {
      const pg = await pdfDoc.getPage(i);
      const tc = await pg.getTextContent();
      text = (tc.items as Array<{ str?: string }>)
        .map((it) => it.str || '')
        .join(' ')
        .replace(/\s+/g, ' ');
      pageTextCache.set(i, text);
    }
    const lower = text.toLowerCase();
    let idx = lower.indexOf(qLower);
    let countOnPage = 0;
    while (idx >= 0 && countOnPage < 4 && hits.length < 60) {
      const start = Math.max(0, idx - 32);
      const end = Math.min(text.length, idx + q.length + 48);
      hits.push({ pageNum: i, snippet: text.slice(start, end) });
      idx = lower.indexOf(qLower, idx + q.length);
      countOnPage++;
    }
  }
  return hits;
}

function openQuickFindBar(): void {
  if (!currentDoc) return;
  findBar.classList.remove('hidden');
  findBarInput.focus();
  findBarInput.select();
}

function closeQuickFindBar(): void {
  findBar.classList.add('hidden');
  quickFindHits = [];
  quickFindIndex = -1;
  quickFindQuery = '';
  findBarCount.textContent = '';
}

async function runQuickFind(direction: 1 | -1 = 1): Promise<void> {
  const q = findBarInput.value.trim();
  if (!q || !pdfDoc) {
    quickFindHits = [];
    quickFindIndex = -1;
    quickFindQuery = '';
    findBarCount.textContent = '';
    return;
  }
  if (q !== quickFindQuery) {
    findBarCount.textContent = '…';
    quickFindQuery = q;
    quickFindHits = await searchPdfPages(q);
    quickFindIndex = quickFindHits.length > 0 ? 0 : -1;
  } else if (quickFindHits.length > 0) {
    quickFindIndex = (quickFindIndex + direction + quickFindHits.length) % quickFindHits.length;
  }

  if (quickFindHits.length === 0) {
    findBarCount.textContent = '0/0';
    return;
  }
  const hit = quickFindHits[quickFindIndex];
  findBarCount.textContent = `${quickFindIndex + 1}/${quickFindHits.length} (P.${hit.pageNum})`;
  scrollToPage(hit.pageNum);
}

async function runPdfFullTextSearch(): Promise<void> {
  const q = pdfSearchInput.value.trim();
  if (!q || !pdfDoc) {
    pdfSearchResults.classList.add('hidden');
    return;
  }
  pdfSearchResults.classList.remove('hidden');
  pdfSearchResults.innerHTML = '<div class="empty-state">正在检索全文…</div>';
  const hits = await searchPdfPages(q);

  pdfSearchResults.innerHTML = '';
  if (hits.length === 0) {
    pdfSearchResults.innerHTML = `<div class="empty-state">未找到「${escapeHtml(q)}」</div>`;
    return;
  }
  const safeRe = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  for (const hit of hits) {
    const btn = document.createElement('button');
    btn.className = 'search-hit';
    const highlighted = escapeHtml(hit.snippet).replace(safeRe, (m) => `<mark>${m}</mark>`);
    btn.innerHTML = `<strong>P.${hit.pageNum}</strong> · …${highlighted}…`;
    btn.addEventListener('click', () => scrollToPage(hit.pageNum));
    pdfSearchResults.appendChild(btn);
  }
}

async function openPdf(req: { path?: string; zoteroKey?: string; page?: number }): Promise<void> {
  const seq = ++openSequenceId;
  const hadDocBefore = Boolean(currentDoc);

  try {
    // Validate & resolve PDF on backend FIRST so an invalid path never wipes the currently open paper
    if (!hadDocBefore) {
      welcomeView.classList.add('hidden');
      loadingView.classList.remove('hidden');
      setLoadingProgress('正在准备文献…');
    }

    const payload = await callToolJson<OpenPdfPayload>('reader_open_pdf', {
      path: req.path,
      zoteroKey: req.zoteroKey,
      page: req.page,
    });
    if (seq !== openSequenceId) return;

    welcomeView.classList.add('hidden');
    pagesContainer.classList.add('hidden');
    loadingView.classList.remove('hidden');
    setLoadingProgress('正在切换文献…', 5);

    await cleanupCurrentPdf();
    if (seq !== openSequenceId) return;

    currentDoc = payload;
    currentZoteroItem = payload.zoteroItem;
    zoteroStatus = payload.zoteroStatus;
    highlights = payload.highlights || [];
    recentFiles = payload.recentFiles || recentFiles;
    contextPdfs = payload.contextPdfs || contextPdfs;
    if (Array.isArray(payload.localPdfs)) localPdfs = payload.localPdfs;
    if (Array.isArray(payload.history)) sessionHistory = payload.history;
    settings = payload.settings || settings;

    upsertTab(
      payload.sourcePath,
      payload.zoteroItem?.title || payload.fileName,
      Boolean(payload.zoteroItem),
      highlights.length,
    );

    const bytes = await streamPdfBytes(payload.binaryToken, payload.totalBytes);
    if (seq !== openSequenceId) return;

    setLoadingProgress('正在解析 PDF 页面与文本层…', 100);
    const task = pdfjsLib.getDocument({
      data: bytes,
      cMapUrl: 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: 'standard_fonts/',
      useWorkerFetch: false,
      useWasm: false,
      BinaryDataFactory: McpBinaryDataFactory as unknown as undefined,
    });
    pdfLoadingTask = task;
    pdfDoc = await task.promise;
    if (seq !== openSequenceId) return;

    for (let i = 1; i <= pdfDoc.numPages; i++) {
      const pg = await pdfDoc.getPage(i);
      const vp = pg.getViewport({ scale: 1 });
      pages.push(createPageCard(i, vp.width, vp.height));
    }

    loadingView.classList.add('hidden');
    pagesContainer.classList.remove('hidden');

    applyPageDimensions();
    setupPageObserver();

    const startPage = Math.max(1, Math.min(pages.length, payload.initialPage || 1));
    currentPageNum = startPage;
    updatePageIndicator();
    updateTopbarAndRibbon();
    renderHighlightsTab();
    renderZoteroDetailTab();
    void loadPdfOutline();

    if (startPage > 1) {
      pages[startPage - 1]?.cardEl.scrollIntoView({ behavior: 'instant' as ScrollBehavior, block: 'start' });
    }
    if (pages[startPage - 1]) {
      void renderPage(pages[startPage - 1]);
    }
  } catch (err) {
    loadingView.classList.add('hidden');
    showToast(`打开 PDF 失败：${err instanceof Error ? err.message : String(err)}`, 4200);
    if (currentDoc) {
      pagesContainer.classList.remove('hidden');
    } else {
      showWelcomeView();
    }
  }
}

// ---------------------------------------------------------------------------
// Mouse Text Selection -> Instant Translation Popover
// ---------------------------------------------------------------------------
function mergeLineRects(rects: NormalizedRect[]): NormalizedRect[] {
  if (rects.length <= 1) return rects;
  const sorted = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const merged: NormalizedRect[] = [];
  for (const r of sorted) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.y - r.y) < Math.max(prev.h, r.h) * 0.55 &&
      r.x <= prev.x + prev.w + 0.025
    ) {
      const right = Math.max(prev.x + prev.w, r.x + r.w);
      const top = Math.min(prev.y, r.y);
      const bottom = Math.max(prev.y + prev.h, r.y + r.h);
      prev.x = Math.min(prev.x, r.x);
      prev.y = top;
      prev.w = right - prev.x;
      prev.h = bottom - top;
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

function quickCleanPdfText(raw: string): string {
  if (!settings.cleanPdfLineBreaks) return raw.trim();
  let text = raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\u00AD\u200B\u200C\u200D\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/\uFB00/g, 'ff')
    .replace(/\uFB01/g, 'fi')
    .replace(/\uFB02/g, 'fl')
    .replace(/\uFB03/g, 'ffi')
    .replace(/\uFB04/g, 'ffl');
  const keepHyphenPrefixes = new Set([
    'non', 'self', 'well', 'high', 'low', 'cross', 'mini', 'quasi', 'semi', 'anti',
    'multi', 'single', 'double', 'triple', 'one', 'two', 'three', 'four', 'open',
    'short', 'long', 'large', 'small', 'full', 'all', 'half', 'wide', 'zero',
    'solid', 'bulk', 'side', 'layer', 'solution', 'vapor', 'liquid', 'thin', 'thick',
    'charge', 'energy', 'state', 'time', 'space', 'phase', 'band', 'spin', 'near',
    'far', 'eco', 'bio', 'green', 'step', 'face', 'edge', 'end', 'top', 'bottom',
    'left', 'right', 'light', 'dark', 'soft', 'hard', 'fast', 'slow', 'free', 'dual',
    'by',
  ]);
  const keepHyphenSuffixes = new Set([
    'type', 'doped', 'based', 'rich', 'poor', 'free', 'like', 'assisted', 'induced',
    'driven', 'mediated', 'dependent', 'independent', 'sensitive', 'responsive',
    'active', 'aligned', 'oriented', 'ordered', 'layered', 'bonded', 'linked',
    'bridged', 'coupled', 'substituted', 'terminated', 'functionalized', 'modified',
    'treated', 'coated', 'cast', 'processed', 'annealed', 'deposited', 'grown',
    'etched', 'conjugated', 'stacking', 'shaped', 'sized', 'scale', 'scaled',
    'level', 'order', 'mode', 'wave', 'gap', 'cell', 'film', 'phase', 'state',
    'step', 'fold', 'way', 'side', 'end', 'line', 'term', 'range', 'field', 'rate',
    'yield', 'plane', 'circuit', 'module', 'assembled', 'defined', 'halogenated',
    'band', 'channel', 'junction', 'hybridized', 'layer',
  ]);
  text = text.replace(/([A-Za-z]{1,20})-[ \t]*\n[ \t]*([a-z]{2,})/g, (_m, l: string, r: string) =>
    keepHyphenPrefixes.has(l.toLowerCase()) || keepHyphenSuffixes.has(r.toLowerCase())
      ? `${l}-${r}`
      : `${l}${r}`,
  );
  return text
    .split(/\n{2,}/)
    .map((p) =>
      p
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .join(' ')
        .replace(/[ \t]{2,}/g, ' ')
        .trim(),
    )
    .filter(Boolean)
    .join('\n\n')
    .trim();
}

function captureCurrentPdfSelection(): ActiveSelectionState | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const rawText = sel.toString();
  if (!rawText || !rawText.trim()) return null;

  const range = sel.getRangeAt(0);
  const toEl = (node: Node | null): HTMLElement | null =>
    !node ? null : node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;

  const candidateEls = [
    toEl(range.commonAncestorContainer),
    toEl(range.startContainer),
    toEl(range.endContainer),
  ].filter((x): x is HTMLElement => Boolean(x));

  let textLayer: HTMLElement | null = null;
  let stageEl: HTMLElement | null = null;
  for (const el of candidateEls) {
    const tl = el.closest('.textLayer') as HTMLElement | null;
    const st = el.closest('.page-stage') as HTMLElement | null;
    if (tl && st) {
      textLayer = tl;
      stageEl = st;
      break;
    }
  }
  if (!textLayer || !stageEl) return null;

  const pageNum = Number(stageEl.dataset.pageNum || '1');
  const pageMeta = pages[pageNum - 1];
  if (!pageMeta) return null;

  const stageRect = stageEl.getBoundingClientRect();
  if (stageRect.width < 10 || stageRect.height < 10) return null;

  const rawClientRects = Array.from(range.getClientRects()).filter(
    (r) =>
      r.width > 1.5 &&
      r.height > 2 &&
      r.right > stageRect.left &&
      r.left < stageRect.right &&
      r.bottom > stageRect.top &&
      r.top < stageRect.bottom,
  );
  // Skip giant container bounding boxes when line-level rects exist
  const lineRects = rawClientRects.filter((r) => r.height <= stageRect.height * 0.25);
  const effectiveRects = lineRects.length > 0 ? lineRects : rawClientRects;

  const normRects: NormalizedRect[] = [];
  for (const r of effectiveRects) {
    const left = Math.max(stageRect.left, r.left);
    const right = Math.min(stageRect.right, r.right);
    const top = Math.max(stageRect.top, r.top);
    const bottom = Math.min(stageRect.bottom, r.bottom);
    const x = Math.max(0, Math.min(1, (left - stageRect.left) / stageRect.width));
    const y = Math.max(0, Math.min(1, (top - stageRect.top) / stageRect.height));
    const w = Math.max(0.002, Math.min(1 - x, (right - left) / stageRect.width));
    const h = Math.max(0.004, Math.min(1 - y, (bottom - top) / stageRect.height));
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(w) && Number.isFinite(h)) {
      normRects.push({ x, y, w, h });
    }
  }

  const bbox = range.getBoundingClientRect();
  if (normRects.length === 0 && bbox.width > 1 && bbox.height > 1) {
    const x = Math.max(0, Math.min(0.98, (bbox.left - stageRect.left) / stageRect.width));
    const y = Math.max(0, Math.min(0.98, (bbox.top - stageRect.top) / stageRect.height));
    const w = Math.max(0.01, Math.min(1 - x, bbox.width / stageRect.width));
    const h = Math.max(0.01, Math.min(1 - y, bbox.height / stageRect.height));
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(w) && Number.isFinite(h)) {
      normRects.push({ x, y, w, h });
    }
  }

  const mergedRects = mergeLineRects(normRects);

  // Convert normalized top-left rects to PDF user-space bottom-left [x1, y1, x2, y2] for Zotero annotations
  const pdfRects: Array<[number, number, number, number]> = mergedRects
    .map((r): [number, number, number, number] => {
      const x1 = Number((r.x * pageMeta.pdfWidth).toFixed(2));
      const x2 = Number(((r.x + r.w) * pageMeta.pdfWidth).toFixed(2));
      const y2 = Number(((1 - r.y) * pageMeta.pdfHeight).toFixed(2));
      const y1 = Number(((1 - (r.y + r.h)) * pageMeta.pdfHeight).toFixed(2));
      return [x1, y1, x2, y2];
    })
    .filter((quad) => quad.every((n) => Number.isFinite(n)));

  return {
    pageNum,
    originalText: rawText,
    cleanedText: quickCleanPdfText(rawText),
    translatedText: '',
    engine: settings.engine,
    targetLang: settings.targetLang,
    rects: mergedRects,
    pdfRects,
    anchorX: bbox.left + bbox.width / 2,
    anchorY: bbox.bottom + 8,
  };
}

function hideSelectionBar(): void {
  selectionBar.classList.add('hidden');
}

function showSelectionBar(sel: ActiveSelectionState): void {
  closeAskAiPopover();
  selBtnQuote.classList.toggle('hidden', !canUpdateContext);
  selHlSwatch.style.background = HIGHLIGHT_SWATCH_HEX[activeHighlightColor] || '#facc15';
  selectionBar.classList.remove('hidden');
  const barW = selectionBar.offsetWidth || 320;
  const left = Math.max(8, Math.min(window.innerWidth - barW - 8, sel.anchorX - barW / 2));
  let top = sel.anchorY + 2;
  if (top + 42 > window.innerHeight - 10) {
    top = Math.max(46, sel.anchorY - 58);
  }
  selectionBar.style.left = `${Math.round(left)}px`;
  selectionBar.style.top = `${Math.round(top)}px`;
}

function positionFloatingBox(el: HTMLElement, anchorX: number, anchorY: number, maxW: number, approxH: number): void {
  const popW = Math.min(maxW, window.innerWidth - 16);
  let left = anchorX - popW / 2;
  left = Math.max(8, Math.min(window.innerWidth - popW - 8, left));
  let top = anchorY + 4;
  if (top + approxH > window.innerHeight - 10) {
    top = Math.max(46, anchorY - approxH - 28);
  }
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
}

function reclampFloatingBox(el: HTMLElement): void {
  if (el.classList.contains('hidden')) return;
  const rect = el.getBoundingClientRect();
  let left = rect.left;
  let top = rect.top;
  if (rect.bottom > window.innerHeight - 8) {
    top = Math.max(42, window.innerHeight - rect.height - 8);
  }
  if (rect.right > window.innerWidth - 8) {
    left = Math.max(8, window.innerWidth - rect.width - 8);
  }
  if (left < 8) left = 8;
  if (top < 42) top = 42;
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
}

function positionTranslatePopover(anchorX: number, anchorY: number): void {
  positionFloatingBox(translatePopover, anchorX, anchorY, 420, 280);
}

function closeTranslatePopover(force = false): void {
  if (!force && popoverPinned) return;
  translatePopover.classList.add('hidden');
  popNoteRow.classList.add('hidden');
  if (force) {
    popoverPinned = false;
    popPin.classList.remove('pinned');
  }
}

function closeAskAiPopover(): void {
  askAiPopover.classList.add('hidden');
}

async function syncStagedContextsToHost(): Promise<void> {
  if (!canUpdateContext) return;
  try {
    await app.updateModelContext({
      content: stagedContextBlocks.map(
        (b) =>
          ({
            type: 'text',
            text: b.text,
            _meta: { 'com.google.antigravity/ui': { label: b.label } },
          }) as unknown as { type: 'text'; text: string },
      ),
    });
  } catch {
    // ignore
  }
}

async function removeStagedContextById(id: string): Promise<void> {
  stagedContextBlocks = stagedContextBlocks.filter((b) => b.id !== id);
  updateStagedContextIndicators();
  await syncStagedContextsToHost();
}

function updateStagedContextIndicators(): void {
  const count = stagedContextBlocks.length;
  btnRibbonStaged.classList.toggle('hidden', count === 0 || !canUpdateContext);
  if (count > 0) {
    btnRibbonStaged.textContent = `已引用 ${count} 段 ×`;
  }
  askAiStagedRow.classList.toggle('hidden', count === 0 || !canUpdateContext);
  askAiStagedChips.innerHTML = '';
  if (count > 0) {
    askAiStagedText.textContent = `聊天输入框已挂载 ${count} 段文献摘录`;
    for (const block of stagedContextBlocks) {
      const chip = document.createElement('span');
      chip.className = 'staged-chip';
      chip.innerHTML = `<span title="${escapeHtml(block.label)}">${escapeHtml(block.label)}</span><button type="button" title="移除这段引用">✕</button>`;
      chip.querySelector('button')?.addEventListener('click', () => void removeStagedContextById(block.id));
      askAiStagedChips.appendChild(chip);
    }
  }
}

async function clearStagedContexts(): Promise<void> {
  stagedContextBlocks = [];
  updateStagedContextIndicators();
  if (canUpdateContext) {
    await syncStagedContextsToHost();
    showToast('已清空聊天输入框中挂载的文献引用');
  }
}

async function stageSelectionIntoChatContext(userQuestion?: string, includeTranslation = false): Promise<void> {
  const payload = buildAiQuestionPayload(userQuestion, includeTranslation);
  if (!payload.text) return;

  if (!canUpdateContext) {
    await copyText(payload.text, '当前为独立视图无聊天框，已复制带文献引用的内容');
    return;
  }

  const dedupKey = `${payload.label}:${payload.snippetKey}`;
  const idx = stagedContextBlocks.findIndex((b) => b.id === dedupKey);
  const block: StagedContextBlock = {
    id: dedupKey,
    label: payload.label,
    text: payload.text,
  };
  if (idx >= 0) stagedContextBlocks[idx] = block;
  else stagedContextBlocks.push(block);

  await app.updateModelContext({
    content: stagedContextBlocks.map(
      (b) =>
        ({
          type: 'text',
          text: b.text,
          _meta: { 'com.google.antigravity/ui': { label: b.label } },
        }) as unknown as { type: 'text'; text: string },
    ),
  });
  updateStagedContextIndicators();
  showToast(
    stagedContextBlocks.length > 1
      ? `已累计引用 ${stagedContextBlocks.length} 段文献到对话输入框！`
      : '已挂载到对话输入框，可继续划选其他段落或直接提问！',
    3200,
  );
}

function openAskAiPopover(state?: ActiveSelectionState): void {
  const target = state || activeSelection;
  if (!target) return;
  activeSelection = target;
  hideSelectionBar();
  closeTranslatePopover(true);

  const cleanText = target.cleanedText || quickCleanPdfText(target.originalText);
  const preview = cleanText.replace(/\s+/g, ' ');
  askAiQuotePreview.textContent = preview.length > 58 ? `${preview.slice(0, 58)}…` : preview;
  askAiQuoteFull.textContent = cleanText;
  askAiQuoteDetails.open = false;
  askAiPageBadge.textContent = `P.${target.pageNum}`;
  askAiZoteroPill.classList.toggle('hidden', !currentZoteroItem);

  const hasTrans = Boolean(target.translatedText?.trim());
  askAiIncludeTransRow.classList.toggle('hidden', !hasTrans);
  askAiIncludeTrans.checked = hasTrans;

  const caps = app.getHostCapabilities();
  canSendMessage = Boolean(caps?.message);
  canUpdateContext = Boolean(caps?.updateModelContext);

  askAiBtnContext.classList.toggle('hidden', !canUpdateContext);
  askAiBtnSend.textContent = canSendMessage ? '发送给 AI ↵' : '复制提问内容';
  askAiInput.value = '';
  updateStagedContextIndicators();

  askAiPopover.classList.remove('hidden');
  positionFloatingBox(askAiPopover, target.anchorX, target.anchorY, 445, 340);
  window.requestAnimationFrame(() => reclampFloatingBox(askAiPopover));
  askAiInput.focus();
}

function showSelectionPopover(state: ActiveSelectionState, runTranslate: boolean): void {
  hideSelectionBar();
  closeAskAiPopover();
  activeSelection = state;
  popCleanEnabled = settings.cleanPdfLineBreaks;

  popLangSelect.value = state.targetLang || settings.targetLang;
  popEngineSelect.value =
    (['google', 'llm', 'deepl', 'mymemory'].includes(state.engine)
      ? state.engine
      : settings.engine) as TranslationEngine;
  popCleanToggle.classList.toggle('active', popCleanEnabled);

  const previewText = state.cleanedText.replace(/\s+/g, ' ');
  popSourcePreview.textContent =
    previewText.length > 52 ? `${previewText.slice(0, 52)}…` : previewText;
  popSourceLen.textContent = `${state.cleanedText.length}字`;
  popSourceFull.textContent = state.cleanedText;
  popSourceDetails.open = false;
  popPageBadge.textContent = `P.${state.pageNum}`;
  popNoteInput.value = '';
  popNoteRow.classList.add('hidden');

  const existingHl = state.editingHighlightId
    ? highlights.find((h) => h.id === state.editingHighlightId)
    : undefined;

  popBtnZotero.classList.toggle('hidden', !currentZoteroItem);
  popBtnZotero.disabled = false;
  popBtnZotero.classList.toggle('synced', Boolean(existingHl?.syncedToZotero));
  popBtnZotero.textContent = existingHl?.syncedToZotero ? '✓ 重存 Zotero' : '存 Zotero';

  popBtnAi.classList.remove('hidden');
  popBtnContext.classList.toggle('hidden', !canUpdateContext);
  popBtnHighlight.disabled = false;
  popBtnHighlight.textContent = state.editingHighlightId ? '更新高亮' : '高亮保存';
  popBtnDelHl.classList.toggle('hidden', !state.editingHighlightId);

  translatePopover.classList.remove('hidden');
  positionTranslatePopover(state.anchorX, state.anchorY);

  if (runTranslate) {
    popBtnQuickTrans.classList.add('hidden');
    void executePopoverTranslate(false);
  } else {
    popLoading.classList.add('hidden');
    popError.classList.add('hidden');
    popResultWrap.classList.remove('hidden');
    const hasTrans = Boolean(state.translatedText?.trim());
    popTranslation.textContent = hasTrans ? state.translatedText : '';
    popBtnQuickTrans.classList.toggle('hidden', hasTrans);
    popMetaLine.textContent = state.editingHighlightId
      ? hasTrans
        ? '已保存的划词高亮译文（可直接修改文字或点击左下色点换色）'
        : '纯高亮标记（点击上方「立即翻译」可补充译文，或点击左下色点换色）'
      : engineDisplayName(state.engine);
    window.requestAnimationFrame(() => reclampFloatingBox(translatePopover));
  }
}

function openHighlightInPopover(h: PdfHighlightNote, clientX: number, clientY: number): void {
  activeHighlightColor = h.color;
  syncColorDots();
  showSelectionPopover(
    {
      pageNum: h.pageNum,
      originalText: h.originalText,
      cleanedText: h.cleanedText,
      translatedText: h.translatedText,
      engine: h.engine,
      targetLang: h.targetLang,
      rects: h.rects,
      pdfRects: h.pdfRects || [],
      anchorX: clientX,
      anchorY: clientY + 10,
      editingHighlightId: h.id,
    },
    false,
  );
  if (h.comment) {
    popNoteInput.value = h.comment;
    popNoteRow.classList.remove('hidden');
  }
}

async function executePopoverTranslate(bypassCache: boolean): Promise<void> {
  if (!activeSelection) return;
  const seq = ++translateSeq;
  const engine = popEngineSelect.value as TranslationEngine;
  const targetLang = popLangSelect.value as TargetLanguage;

  popLoading.classList.remove('hidden');
  popError.classList.add('hidden');
  popResultWrap.classList.add('hidden');

  try {
    const res = await callToolJson<TranslateResult & { history?: TranslationHistoryItem[] }>('reader_translate', {
      text: activeSelection.originalText,
      engine,
      targetLang,
      cleanPdf: popCleanEnabled,
      bypassCache,
      paperTitle: currentZoteroItem?.title || currentDoc?.fileName,
      docId: currentDoc?.docId,
      sourcePath: currentDoc?.sourcePath,
      fileName: currentZoteroItem?.title || currentDoc?.fileName,
      pageNum: activeSelection.pageNum,
      rects: activeSelection.rects,
      pdfRects: activeSelection.pdfRects,
      recordHistory: true,
    });
    if (seq !== translateSeq || !activeSelection) return;

    activeSelection.cleanedText = res.cleanedText;
    activeSelection.translatedText = res.translatedText;
    activeSelection.engine = res.engineUsed;
    activeSelection.targetLang = res.targetLang;

    const preview = res.cleanedText.replace(/\s+/g, ' ');
    popSourcePreview.textContent = preview.length > 52 ? `${preview.slice(0, 52)}…` : preview;
    popSourceLen.textContent = `${res.cleanedText.length}字`;
    popSourceFull.textContent = res.cleanedText;

    popLoading.classList.add('hidden');
    popResultWrap.classList.remove('hidden');
    popBtnQuickTrans.classList.add('hidden');
    popTranslation.textContent = res.translatedText;

    const speedPart = res.cached ? '缓存秒出' : `${res.durationMs}ms`;
    const fbPart = res.fallbackNote ? ` · ${res.fallbackNote}` : '';
    popMetaLine.textContent = `${engineDisplayName(res.engineUsed)} · ${speedPart}${fbPart}`;
    window.requestAnimationFrame(() => reclampFloatingBox(translatePopover));

    if (Array.isArray(res.history)) {
      sessionHistory = res.history;
    } else {
      sessionHistory.unshift({
        id: genId(),
        docId: currentDoc?.docId,
        sourcePath: currentDoc?.sourcePath,
        fileName: currentZoteroItem?.title || currentDoc?.fileName,
        pageNum: activeSelection.pageNum,
        originalText: res.originalText,
        cleanedText: res.cleanedText,
        translatedText: res.translatedText,
        engine: res.engineUsed,
        targetLang: res.targetLang,
        rects: activeSelection.rects,
        pdfRects: activeSelection.pdfRects,
        cached: res.cached,
        timestamp: Date.now(),
      });
      if (sessionHistory.length > 80) sessionHistory.length = 80;
    }
    renderHighlightsTab();
  } catch (err) {
    if (seq !== translateSeq) return;
    popLoading.classList.add('hidden');
    popError.classList.remove('hidden');
    popError.textContent = err instanceof Error ? err.message : String(err);
  }
}

function syncColorDots(): void {
  translatePopover.querySelectorAll<HTMLButtonElement>('.color-dot').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.color === activeHighlightColor);
  });
  selHlSwatch.style.background = HIGHLIGHT_SWATCH_HEX[activeHighlightColor] || '#facc15';
}

function buildNoteFromSelection(
  sel: ActiveSelectionState,
  overrides?: { translatedText?: string; comment?: string; color?: HighlightColor },
): PdfHighlightNote {
  const existing = sel.editingHighlightId
    ? highlights.find((h) => h.id === sel.editingHighlightId)
    : undefined;
  const translatedText = (overrides?.translatedText ?? sel.translatedText ?? '').trim();
  const commentStr = (overrides?.comment ?? '').trim();

  const note: PdfHighlightNote = {
    id: existing?.id || genId(),
    pageNum: sel.pageNum,
    originalText: sel.originalText,
    cleanedText: sel.cleanedText || quickCleanPdfText(sel.originalText),
    translatedText,
    engine: translatedText ? sel.engine || settings.engine : 'highlight',
    targetLang: sel.targetLang || settings.targetLang,
    color: overrides?.color || activeHighlightColor,
    rects: sel.rects || [],
    createdAt: existing?.createdAt || Date.now(),
    updatedAt: Date.now(),
  };
  if (commentStr) note.comment = commentStr;
  if (sel.pdfRects && sel.pdfRects.length > 0) note.pdfRects = sel.pdfRects;
  if (existing?.syncedToZotero) note.syncedToZotero = existing.syncedToZotero;
  if (existing?.zoteroNoteKey) note.zoteroNoteKey = existing.zoteroNoteKey;
  if (existing?.zoteroAnnotationKey) note.zoteroAnnotationKey = existing.zoteroAnnotationKey;
  return note;
}

async function persistHighlightNote(note: PdfHighlightNote): Promise<PdfHighlightNote> {
  if (!currentDoc) {
    throw new Error('请先打开一篇 PDF 文献');
  }
  const payload: Record<string, unknown> = {
    docId: currentDoc.docId,
    sourcePath: currentDoc.sourcePath,
    highlight: note,
  };
  if (currentZoteroItem?.key) payload.zoteroItemKey = currentZoteroItem.key;
  if (currentZoteroItem?.pdfAttachment?.key) {
    payload.zoteroAttachmentKey = currentZoteroItem.pdfAttachment.key;
  }

  const res = await callToolJson<{ highlights: PdfHighlightNote[]; highlightedPaperCount?: number }>(
    'reader_save_highlight',
    payload,
  );
  highlights = res.highlights || [];
  highlightedPaperCount =
    typeof res.highlightedPaperCount === 'number' ? res.highlightedPaperCount : Math.max(highlightedPaperCount, 1);
  renderAllPageHighlights();
  renderHighlightsTab();
  updateTopbarAndRibbon();
  return note;
}

async function saveCurrentPopoverAsHighlight(): Promise<PdfHighlightNote | null> {
  if (!activeSelection || !currentDoc) {
    showToast('当前没有选中的文献段落');
    return null;
  }
  if (highlightSaveInFlight) return null;

  const translatedText = (popTranslation.textContent?.trim() || activeSelection.translatedText || '').trim();
  const note = buildNoteFromSelection(activeSelection, {
    translatedText,
    comment: popNoteInput.value.trim(),
    color: activeHighlightColor,
  });

  highlightSaveInFlight = true;
  const prevLabel = popBtnHighlight.textContent;
  popBtnHighlight.disabled = true;
  popBtnHighlight.textContent = '保存中…';
  popError.classList.add('hidden');

  try {
    await persistHighlightNote(note);
    activeSelection.editingHighlightId = note.id;
    activeSelection.translatedText = note.translatedText;
    activeSelection.engine = note.engine;
    popBtnHighlight.textContent = '已高亮 ✓';
    popBtnDelHl.classList.remove('hidden');
    // Clear browser blue text selection so the freshly painted PDF highlight is immediately visible!
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // ignore
    }
    return note;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    popBtnHighlight.textContent = prevLabel || '高亮保存';
    popError.textContent = `高亮保存失败：${msg}`;
    popError.classList.remove('hidden');
    showToast(`高亮保存失败：${msg}`, 4500);
    return null;
  } finally {
    highlightSaveInFlight = false;
    popBtnHighlight.disabled = false;
  }
}

async function quickHighlightSelection(sel?: ActiveSelectionState): Promise<void> {
  const target = sel || activeSelection;
  if (!target || !currentDoc) {
    showToast('请先在 PDF 页面上拖选需要高亮的文字');
    return;
  }
  hideSelectionBar();
  const note = buildNoteFromSelection(target, {
    translatedText: target.translatedText || '',
    color: activeHighlightColor,
  });
  try {
    await persistHighlightNote(note);
    target.editingHighlightId = note.id;
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // ignore
    }
    showToast('已高亮标记（点击高亮处可随时翻译、换色或批注）');
  } catch (err) {
    showToast(`高亮标记失败：${err instanceof Error ? err.message : String(err)}`, 4500);
  }
}

async function deleteHighlightById(highlightId: string): Promise<void> {
  if (!currentDoc) return;
  try {
    const res = await callToolJson<{ highlights: PdfHighlightNote[]; highlightedPaperCount?: number }>(
      'reader_delete_highlight',
      {
        docId: currentDoc.docId,
        highlightId,
      },
    );
    highlights = res.highlights || [];
    if (typeof res.highlightedPaperCount === 'number') {
      highlightedPaperCount = res.highlightedPaperCount;
    }
    if (activeSelection?.editingHighlightId === highlightId) {
      closeTranslatePopover(true);
    }
    renderAllPageHighlights();
    renderHighlightsTab();
    updateTopbarAndRibbon();
    showToast('已删除该条高亮');
  } catch (err) {
    showToast(`删除高亮失败：${err instanceof Error ? err.message : String(err)}`, 4200);
  }
}

const armedConfirmTimers = new WeakMap<HTMLElement, number>();
function handleTwoStepConfirm(
  btn: HTMLButtonElement,
  armedLabel: string,
  onConfirm: () => Promise<void> | void,
): void {
  if (btn.dataset.armed === '1') {
    const t = armedConfirmTimers.get(btn);
    if (t) window.clearTimeout(t);
    armedConfirmTimers.delete(btn);
    btn.dataset.armed = '';
    btn.classList.remove('armed');
    if (btn.dataset.origHtml) btn.innerHTML = btn.dataset.origHtml;
    void onConfirm();
    return;
  }
  btn.dataset.origHtml = btn.innerHTML;
  btn.dataset.armed = '1';
  btn.classList.add('armed');
  const titleEl = btn.querySelector<HTMLElement>('.dropdown-item-title');
  if (titleEl) {
    titleEl.textContent = armedLabel;
  } else {
    btn.textContent = armedLabel;
  }
  const timer = window.setTimeout(() => {
    btn.dataset.armed = '';
    btn.classList.remove('armed');
    if (btn.dataset.origHtml) btn.innerHTML = btn.dataset.origHtml;
    armedConfirmTimers.delete(btn);
  }, 4000);
  armedConfirmTimers.set(btn, timer);
}

async function refreshHighlightsAndContext(): Promise<void> {
  try {
    const ctxData = await callToolJson<{
      recentFiles: RecentPdfEntry[];
      contextPdfs: ContextPdfEntry[];
      localPdfs?: LocalQuickPdfEntry[];
      highlightedPaperCount?: number;
      history?: TranslationHistoryItem[];
      zoteroStatus: ZoteroStatus;
    }>('reader_get_context_docs', { forceRefresh: true });
    recentFiles = ctxData.recentFiles;
    contextPdfs = ctxData.contextPdfs;
    if (Array.isArray(ctxData.localPdfs)) localPdfs = ctxData.localPdfs;
    if (typeof ctxData.highlightedPaperCount === 'number') {
      highlightedPaperCount = ctxData.highlightedPaperCount;
    }
    if (Array.isArray(ctxData.history)) sessionHistory = ctxData.history;
    zoteroStatus = ctxData.zoteroStatus;
    renderAllPageHighlights();
    renderHighlightsTab();
    updateTopbarAndRibbon();
    showToast('已刷新划线、历史与文献列表');
  } catch (err) {
    showToast(`刷新失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

async function clearCurrentDocHighlights(): Promise<void> {
  if (!currentDoc) {
    showToast('当前未打开 PDF 文献');
    return;
  }
  if (highlights.length === 0) {
    showToast('当前文献暂无已保存的划线');
    return;
  }
  try {
    const res = await callToolJson<{
      ok: boolean;
      clearedDocs: number;
      highlights: PdfHighlightNote[];
      highlightedPaperCount?: number;
    }>('reader_clear_highlights', { docId: currentDoc.docId });
    highlights = [];
    if (typeof res.highlightedPaperCount === 'number') {
      highlightedPaperCount = res.highlightedPaperCount;
    }
    closeTranslatePopover(true);
    renderAllPageHighlights();
    renderHighlightsTab();
    updateTopbarAndRibbon();
    if (!studioBackdrop.classList.contains('hidden')) {
      await refreshStudioData(false, false);
    }
    showToast('已清空本篇全部划线');
  } catch (err) {
    showToast(`清空失败：${err instanceof Error ? err.message : String(err)}`, 4200);
  }
}

async function clearAllDocHighlights(): Promise<void> {
  try {
    const res = await callToolJson<{
      ok: boolean;
      clearedDocs: number;
      highlights: PdfHighlightNote[];
      highlightedPaperCount?: number;
    }>('reader_clear_highlights', { clearAll: true });
    highlights = [];
    if (typeof res.highlightedPaperCount === 'number') {
      highlightedPaperCount = res.highlightedPaperCount;
    } else {
      highlightedPaperCount = 0;
    }
    closeTranslatePopover(true);
    renderAllPageHighlights();
    renderHighlightsTab();
    updateTopbarAndRibbon();
    if (!studioBackdrop.classList.contains('hidden')) {
      await refreshStudioData(true, false);
    }
    showToast(res.clearedDocs > 0 ? `已清空全部 ${res.clearedDocs} 篇文献的本地划线` : '当前没有可清空的本地划线');
  } catch (err) {
    showToast(`清空全部划线失败：${err instanceof Error ? err.message : String(err)}`, 4200);
  }
}

async function deleteHistoryEntry(id: string): Promise<void> {
  try {
    const res = await callToolJson<{ history: TranslationHistoryItem[] }>('reader_delete_history', { id });
    sessionHistory = res.history || sessionHistory.filter((it) => it.id !== id);
    renderHighlightsTab();
    showToast('已删除该条划词历史');
  } catch (err) {
    sessionHistory = sessionHistory.filter((it) => it.id !== id);
    renderHighlightsTab();
    showToast(`删除历史提示：${err instanceof Error ? err.message : String(err)}`);
  }
}

async function clearAllHistory(): Promise<void> {
  if (sessionHistory.length === 0) return;
  try {
    const res = await callToolJson<{ history: TranslationHistoryItem[] }>('reader_delete_history', {
      clearAll: true,
    });
    sessionHistory = res.history || [];
    renderHighlightsTab();
    showToast('已清空全部划词历史');
  } catch (err) {
    sessionHistory = [];
    renderHighlightsTab();
    showToast(`清空历史提示：${err instanceof Error ? err.message : String(err)}`);
  }
}

async function promoteHistoryToHighlight(item: TranslationHistoryItem): Promise<void> {
  if (!currentDoc) {
    showToast('请先打开对应 PDF 文献再转为高亮');
    return;
  }
  if (item.docId && item.docId !== currentDoc.docId) {
    showToast('该条历史属于另一篇文献，请先切换回对应文献');
    return;
  }
  const note: PdfHighlightNote = {
    id: genId(),
    pageNum: item.pageNum,
    originalText: item.originalText,
    cleanedText: item.cleanedText,
    translatedText: item.translatedText,
    engine: item.engine,
    targetLang: item.targetLang,
    color: activeHighlightColor,
    rects: item.rects || [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  if (item.pdfRects && item.pdfRects.length > 0) note.pdfRects = item.pdfRects;
  try {
    await persistHighlightNote(note);
    scrollToPage(item.pageNum, note.id);
    showToast('已将该条历史保存为高亮笔记');
  } catch (err) {
    showToast(`保存高亮失败：${err instanceof Error ? err.message : String(err)}`, 4200);
  }
}

async function copyHighlightsRichForZotero(targetIds?: string[]): Promise<void> {
  const pool =
    targetIds && targetIds.length > 0
      ? highlights.filter((h) => targetIds.includes(h.id))
      : highlights;
  if (pool.length === 0) {
    showToast('当前没有可复制的高亮笔记');
    return;
  }
  const title = currentZoteroItem?.title || currentDoc?.fileName || '文献翻译笔记';
  const sorted = [...pool].sort((a, b) => a.pageNum - b.pageNum || a.createdAt - b.createdAt);

  const md = [
    `## [文献划词翻译笔记] ${title}`,
    '',
    ...sorted.map(
      (h) =>
        `### P.${h.pageNum}\n> ${h.cleanedText}${h.translatedText ? `\n\n**译文：** ${h.translatedText}` : ''}${h.comment ? `\n\n**批注：** ${h.comment}` : ''}\n`,
    ),
  ].join('\n');

  const htmlBlocks = sorted.map((h) => {
    const colorHex = HIGHLIGHT_SWATCH_HEX[h.color] || '#facc15';
    const orig = escapeHtml(h.cleanedText || h.originalText).replace(/\n/g, '<br>');
    const trans = h.translatedText?.trim()
      ? `<p><strong>译文：</strong>${escapeHtml(h.translatedText).replace(/\n/g, '<br>')}</p>`
      : '';
    const comment = h.comment?.trim()
      ? `<p><strong>批注：</strong>${escapeHtml(h.comment).replace(/\n/g, '<br>')}</p>`
      : '';
    return (
      `<p><span style="background-color:${colorHex};padding:1px 5px;border-radius:3px;"><strong>P.${h.pageNum}</strong></span></p>` +
      `<blockquote><p>${orig}</p></blockquote>${trans}${comment}<hr/>`
    );
  });
  const html = `<div><h2>[文献划词翻译笔记] ${escapeHtml(title)}</h2>${htmlBlocks.join('')}</div>`;

  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      const item = new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([md], { type: 'text/plain' }),
      });
      await navigator.clipboard.write([item]);
      showToast('已复制 Zotero 富文本笔记，直接 Ctrl+V 粘贴到 Zotero 笔记即可！', 3400);
      return;
    }
  } catch {
    // Fallback to plain Markdown copy
  }
  await copyText(md, '已复制双语笔记（可直接粘贴至 Zotero 或 Markdown）');
}

function openZoteroSyncGuide(message: string): void {
  zoteroGuideDesc.textContent = message;
  zoteroGuideBackdrop.classList.remove('hidden');
}

async function syncHighlightsToZotero(highlightIds?: string[]): Promise<boolean> {
  if (!currentDoc || !currentZoteroItem) {
    showToast('当前 PDF 尚未关联本地 Zotero 条目：请从 Zotero 文献库打开，或点击「复制笔记」手动粘贴到 Zotero', 4500);
    return false;
  }
  if (highlights.length === 0) {
    showToast('当前文献还没有保存的高亮笔记，请先划词点击「高亮保存」', 3600);
    return false;
  }
  if (zoteroSyncInFlight) return false;

  pendingZoteroSyncIds = highlightIds;
  zoteroSyncInFlight = true;
  const prevPopZText = popBtnZotero.textContent;
  popBtnZotero.disabled = true;
  popBtnZotero.textContent = '同步中…';
  btnRibbonSync.disabled = true;
  showToast('正在同步笔记到 Zotero…', 3000);

  try {
    const reqArgs: Record<string, unknown> = {
      docId: currentDoc.docId,
      itemKey: currentZoteroItem.key,
      mode: 'append',
    };
    if (currentZoteroItem.pdfAttachment?.key) {
      reqArgs.attachmentKey = currentZoteroItem.pdfAttachment.key;
    }
    if (highlightIds && highlightIds.length > 0) {
      reqArgs.highlightIds = highlightIds;
    }

    const res = await callToolJson<{
      ok: boolean;
      message: string;
      highlights: PdfHighlightNote[];
      zoteroItem: ZoteroItemDetail | null;
      zoteroStatus: ZoteroStatus;
      needsCloseOrWebApi?: boolean;
    }>('reader_zotero_sync_note', reqArgs);

    highlights = res.highlights || highlights;
    if (res.zoteroItem) currentZoteroItem = res.zoteroItem;
    if (res.zoteroStatus) zoteroStatus = res.zoteroStatus;

    renderAllPageHighlights();
    renderHighlightsTab();
    renderZoteroDetailTab();
    updateTopbarAndRibbon();

    if (res.ok) {
      zoteroGuideBackdrop.classList.add('hidden');
      popBtnZotero.classList.add('synced');
      popBtnZotero.textContent = '✓ 已存 Zotero';
      showToast(res.message, 4200);
      return true;
    }

    popBtnZotero.textContent = prevPopZText || '存 Zotero';
    if (res.needsCloseOrWebApi) {
      openZoteroSyncGuide(res.message);
    } else {
      popError.textContent = res.message;
      popError.classList.remove('hidden');
      showToast(res.message, 5500);
    }
    return false;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    popBtnZotero.textContent = prevPopZText || '存 Zotero';
    popError.textContent = `同步 Zotero 失败：${msg}`;
    popError.classList.remove('hidden');
    showToast(`同步 Zotero 失败：${msg}`, 5000);
    return false;
  } finally {
    zoteroSyncInFlight = false;
    popBtnZotero.disabled = false;
    btnRibbonSync.disabled = false;
  }
}

function buildAiQuestionPayload(
  userQuestion?: string,
  includeTranslation = true,
): { label: string; text: string; snippetKey: string } {
  if (!activeSelection || !currentDoc) return { label: '文献摘录', text: '', snippetKey: '' };
  const excerpt = activeSelection.cleanedText || quickCleanPdfText(activeSelection.originalText);
  const translated = includeTranslation
    ? (popTranslation.textContent?.trim() || activeSelection.translatedText || '').trim()
    : '';
  const note = popNoteInput.value.trim();
  const title = currentZoteroItem?.title || currentDoc.fileName;
  const q = userQuestion?.trim();

  const metaLines = [
    q ? `[文献划词提问]` : `[文献划词引用]`,
    `文献标题：${title}`,
    currentZoteroItem
      ? `作者/年份/期刊：${currentZoteroItem.authorShort} (${currentZoteroItem.year || 'n.d.'}), ${currentZoteroItem.publication || '—'}`
      : null,
    currentZoteroItem?.doi ? `DOI：${currentZoteroItem.doi}` : null,
    currentZoteroItem ? `Zotero Key：${currentZoteroItem.key}` : null,
    `页码：第 ${activeSelection.pageNum} 页`,
    `本地路径：${currentDoc.sourcePath}`,
    '',
    `【我划选的文献段落】`,
    excerpt,
    translated ? `\n【参考译文 (${engineDisplayName(activeSelection.engine)})】\n${translated}` : null,
    note ? `\n【我的批注】\n${note}` : null,
    q ? `\n【我的问题】\n${q}` : null,
  ].filter((x) => x !== null);

  return {
    label: `文献摘录 P.${activeSelection.pageNum} · ${title.slice(0, 24)}`,
    text: metaLines.join('\n'),
    snippetKey: excerpt.slice(0, 40),
  };
}

async function sendAskAiQuestion(): Promise<void> {
  if (!activeSelection || !currentDoc) return;
  const typed = askAiInput.value.trim();
  const question = typed || '请帮我深入解读这段文献内容，解释其中的关键术语、机理或核心结论。';
  const includeTrans = !askAiIncludeTransRow.classList.contains('hidden') && askAiIncludeTrans.checked;
  const { text } = buildAiQuestionPayload(question, includeTrans);
  if (!text) return;

  const caps = app.getHostCapabilities();
  canSendMessage = Boolean(caps?.message);

  if (!canSendMessage) {
    await copyText(text, '已复制提问内容，直接粘贴到当前 AI 对话框即可');
    closeAskAiPopover();
    return;
  }

  askAiBtnSend.disabled = true;
  try {
    const res = await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text }],
    });
    if (res?.isError) {
      showToast('发送未成功，请尝试「加入输入框上下文」', 3600);
      return;
    }
    closeAskAiPopover();
    showToast('已把划选内容和你的问题发送给对话 AI！');
  } catch (err) {
    showToast(`发送失败：${err instanceof Error ? err.message : String(err)}`, 4000);
  } finally {
    askAiBtnSend.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Inspector Drawer (Highlights / Zotero Detail / Outline & Search)
// ---------------------------------------------------------------------------
function openInspectorTab(tab: 'highlights' | 'zotero' | 'outline'): void {
  inspectorDrawer.classList.remove('hidden');
  btnInspector.classList.add('active');
  document.querySelectorAll<HTMLButtonElement>('.insp-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  $('insp-pane-highlights').classList.toggle('hidden', tab !== 'highlights');
  $('insp-pane-zotero').classList.toggle('hidden', tab !== 'zotero');
  $('insp-pane-outline').classList.toggle('hidden', tab !== 'outline');
}

function renderHighlightsTab(): void {
  highlightsList.innerHTML = '';

  if (highlights.length === 0 && sessionHistory.length === 0) {
    highlightsList.innerHTML =
      '<div class="empty-state">用鼠标在 PDF 上拖选任意英文段落即可即时翻译或提问。<br/>点击浮窗中的「高亮保存」或「存 Zotero」后，双语笔记会固定显示在这里。</div>';
    return;
  }

  const filterQ = hlFilterText.trim().toLowerCase();
  const filteredHighlights = highlights.filter((h) => {
    if (hlFilterColor !== 'all' && h.color !== hlFilterColor) return false;
    if (!filterQ) return true;
    const hay = `${h.cleanedText || h.originalText}\n${h.translatedText}\n${h.comment || ''}`.toLowerCase();
    return hay.includes(filterQ);
  });

  if (highlights.length > 0 && filteredHighlights.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '当前筛选条件下暂无匹配的高亮译文。';
    highlightsList.appendChild(empty);
  }

  if (filteredHighlights.length > 0) {
    const hlHeadRow = document.createElement('div');
    hlHeadRow.className = 'hist-head-row';
    hlHeadRow.innerHTML = `
      <span class="section-mini-head" style="margin:0">本篇划线 (${filteredHighlights.length})</span>
      <button type="button" class="hist-clear-btn act-clear-doc-hl" title="清空当前文献的全部划线">清空本篇</button>
    `;
    const clearDocBtn = hlHeadRow.querySelector<HTMLButtonElement>('.act-clear-doc-hl')!;
    clearDocBtn.addEventListener('click', () => {
      handleTwoStepConfirm(clearDocBtn, '确认清空？', () => clearCurrentDocHighlights());
    });
    highlightsList.appendChild(hlHeadRow);

    const sorted = [...filteredHighlights].sort((a, b) => a.pageNum - b.pageNum || b.updatedAt - a.updatedAt);
    for (const h of sorted) {
      const card = document.createElement('div');
      card.className = 'hl-card';
      const dotHex = HIGHLIGHT_SWATCH_HEX[h.color] || '#eab308';

      card.innerHTML = `
        <div class="hl-card-head">
          <span class="hl-card-head-left">
            <span class="hl-dot" style="background:${dotHex}"></span>
            <span class="hl-card-page" title="点击跳转到 PDF 第 ${h.pageNum} 页">P.${h.pageNum}</span>
          </span>
          <span class="hl-card-meta">${escapeHtml(engineDisplayName(h.engine))}${h.syncedToZotero ? ' · <span class="synced-tag">已同步</span>' : ''}</span>
        </div>
        <div class="hl-card-orig">${escapeHtml(h.cleanedText || h.originalText)}</div>
        ${h.translatedText ? `<div class="hl-card-trans">${escapeHtml(h.translatedText)}</div>` : '<div class="hl-card-trans" style="color:var(--text-tertiary);font-size:12px">纯高亮标记 · 点击「编辑」可补充译文或批注</div>'}
        ${h.comment ? `<div class="hl-card-comment">批注：${escapeHtml(h.comment)}</div>` : ''}
        <div class="hl-card-actions">
          <button class="mini-btn act-jump">定位</button>
          <button class="mini-btn act-edit">编辑</button>
          <button class="mini-btn act-copy">复制</button>
          ${currentZoteroItem ? `<button class="mini-btn act-zotero">${h.syncedToZotero ? '重同步' : '存 Zotero'}</button>` : ''}
          <button class="mini-btn mini-btn-accent act-ai">✦ 问 AI</button>
          <button class="mini-btn mini-btn-danger act-del" style="margin-left:auto">删除</button>
        </div>
      `;

      const jumpFn = () => scrollToPage(h.pageNum, h.id);
      card.querySelector('.hl-card-page')?.addEventListener('click', jumpFn);
      card.querySelector('.act-jump')?.addEventListener('click', jumpFn);
      card.querySelector('.act-edit')?.addEventListener('click', (ev) => {
        const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
        openHighlightInPopover(h, Math.min(rect.left, window.innerWidth - 240), Math.max(80, rect.top));
      });
      card.querySelector('.act-copy')?.addEventListener('click', () => {
        const copyOut = [
          `> ${h.cleanedText}`,
          h.translatedText || '',
          h.comment ? `批注：${h.comment}` : '',
        ]
          .filter(Boolean)
          .join('\n\n');
        void copyText(copyOut, '已复制高亮笔记');
      });
      card.querySelector('.act-zotero')?.addEventListener('click', () => {
        void syncHighlightsToZotero([h.id]);
      });
      card.querySelector('.act-ai')?.addEventListener('click', (ev) => {
        const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
        openAskAiPopover({
          pageNum: h.pageNum,
          originalText: h.originalText,
          cleanedText: h.cleanedText,
          translatedText: h.translatedText,
          engine: h.engine,
          targetLang: h.targetLang,
          rects: h.rects,
          pdfRects: h.pdfRects || [],
          anchorX: rect.left,
          anchorY: rect.top - 12,
          editingHighlightId: h.id,
        });
      });
      card.querySelector('.act-del')?.addEventListener('click', () => {
        void deleteHighlightById(h.id);
      });

      highlightsList.appendChild(card);
    }
  }

  if (sessionHistory.length > 0 && hlFilterColor === 'all') {
    const filteredHist = filterQ
      ? sessionHistory.filter((it) =>
          `${it.cleanedText}\n${it.translatedText}\n${it.fileName || ''}`.toLowerCase().includes(filterQ),
        )
      : sessionHistory;
    if (filteredHist.length > 0) {
      const headRow = document.createElement('div');
      headRow.className = 'hist-head-row';
      headRow.innerHTML = `
        <span class="section-mini-head" style="margin:0">划词翻译历史 (${filteredHist.length})</span>
        <button type="button" class="hist-clear-btn" title="清空全部划词历史">清空历史</button>
      `;
      headRow.querySelector('.hist-clear-btn')?.addEventListener('click', () => {
        void clearAllHistory();
      });
      highlightsList.appendChild(headRow);

      for (const item of filteredHist.slice(0, 30)) {
        const isCurrentDocItem = !item.docId || !currentDoc || item.docId === currentDoc.docId;
        const card = document.createElement('div');
        card.className = 'hl-card';
        card.innerHTML = `
          <div class="hl-card-head">
            <span class="hl-card-head-left">
              <span class="hl-dot" style="background:var(--border-secondary)"></span>
              <span class="hl-card-page" title="${isCurrentDocItem ? `跳转到第 ${item.pageNum} 页` : '打开对应文献并跳转'}">P.${item.pageNum}</span>
              ${!isCurrentDocItem && item.fileName ? `<span class="hist-doc-tag" title="${escapeHtml(item.fileName)}">${escapeHtml(item.fileName)}</span>` : ''}
            </span>
            <span class="hl-card-meta">${escapeHtml(engineDisplayName(item.engine))} · ${formatRelativeTime(item.timestamp)}</span>
          </div>
          <div class="hl-card-orig">${escapeHtml(item.cleanedText)}</div>
          <div class="hl-card-trans">${escapeHtml(item.translatedText)}</div>
          <div class="hl-card-actions">
            <button class="mini-btn act-hist-jump">定位</button>
            ${isCurrentDocItem && currentDoc ? '<button class="mini-btn act-hist-hl" title="保存为 PDF 高亮笔记">高亮保存</button>' : ''}
            <button class="mini-btn act-hist-copy">复制</button>
            <button class="mini-btn mini-btn-accent act-hist-ai">✦ 问 AI</button>
            <button class="mini-btn mini-btn-danger act-hist-del" style="margin-left:auto" title="删除此条划词历史">删除</button>
          </div>
        `;
        const jumpHistFn = () => {
          if (isCurrentDocItem && currentDoc) {
            scrollToPage(item.pageNum);
          } else if (item.sourcePath) {
            void openPdf({ path: item.sourcePath, page: item.pageNum });
          }
        };
        card.querySelector('.hl-card-page')?.addEventListener('click', jumpHistFn);
        card.querySelector('.act-hist-jump')?.addEventListener('click', jumpHistFn);
        card.querySelector('.act-hist-hl')?.addEventListener('click', () => {
          void promoteHistoryToHighlight(item);
        });
        card.querySelector('.act-hist-copy')?.addEventListener('click', () => {
          void copyText(item.translatedText, '已复制译文');
        });
        card.querySelector('.act-hist-ai')?.addEventListener('click', (ev) => {
          const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
          openAskAiPopover({
            pageNum: item.pageNum,
            originalText: item.originalText,
            cleanedText: item.cleanedText,
            translatedText: item.translatedText,
            engine: item.engine,
            targetLang: item.targetLang,
            rects: item.rects || [],
            pdfRects: item.pdfRects || [],
            anchorX: rect.left,
            anchorY: rect.top - 12,
          });
        });
        card.querySelector('.act-hist-del')?.addEventListener('click', () => {
          void deleteHistoryEntry(item.id);
        });
        highlightsList.appendChild(card);
      }
    }
  }
}

function renderZoteroDetailTab(): void {
  zoteroDetailBody.innerHTML = '';

  if (!currentZoteroItem) {
    zoteroDetailBody.innerHTML = `
      <div class="empty-state">
        当前打开的 PDF 未匹配到本地 Zotero 文献条目。<br/><br/>
        <button id="btn-detail-open-zotero" class="btn btn-tonal">从 Zotero 文献库挑选论文</button>
      </div>
    `;
    $('btn-detail-open-zotero')?.addEventListener('click', () => toggleZoteroDrawer(true));
    return;
  }

  const it = currentZoteroItem;
  const metaBox = document.createElement('div');
  metaBox.className = 'z-meta-box';
  metaBox.innerHTML = `
    <div class="z-meta-title">${escapeHtml(it.title)}</div>
    <div class="z-meta-row"><strong>作者：</strong>${escapeHtml(it.authors.join(', ') || '—')}</div>
    <div class="z-meta-row"><strong>期刊/年份：</strong>${escapeHtml([it.publication || '—', it.year || 'n.d.'].join(' · '))}</div>
    ${it.doi ? `<div class="z-meta-row"><strong>DOI：</strong><code class="doi-copy-chip" title="点击复制 DOI">${escapeHtml(it.doi)}</code></div>` : ''}
    <div class="z-meta-row"><strong>Zotero Key：</strong><code>${escapeHtml(it.key)}</code>${it.collectionNames.length ? ` · 文集：${escapeHtml(it.collectionNames.join(' / '))}` : ''}</div>
    ${it.tags.length ? `<div class="z-meta-row"><strong>标签：</strong>${it.tags.map((t) => `#${escapeHtml(t)}`).join(' ')}</div>` : ''}
    <div class="z-meta-actions">
      <button class="mini-btn mini-btn-accent act-open-desk">↗ 在 Zotero 打开当前页</button>
      <button class="mini-btn act-select-desk">定位 Zotero 条目</button>
      <button class="mini-btn act-copy-apa">复制 APA</button>
      <button class="mini-btn act-copy-gbt">复制 GB/T</button>
      <button class="mini-btn act-copy-bib">复制 BibTeX</button>
      <button class="mini-btn act-refresh-z">↻ 刷新</button>
    </div>
  `;

  metaBox.querySelector('.doi-copy-chip')?.addEventListener('click', () => void copyText(it.doi, '已复制 DOI'));
  metaBox.querySelector('.act-open-desk')?.addEventListener('click', () => {
    void callToolJson('reader_zotero_open_desktop', {
      itemKey: it.key,
      attachmentKey: it.pdfAttachment?.key,
      page: currentPageNum,
    })
      .then(() => showToast('已唤起 Zotero 桌面端定位到当前页'))
      .catch((e) => showToast(`无法唤起 Zotero：${e instanceof Error ? e.message : String(e)}`));
  });
  metaBox.querySelector('.act-select-desk')?.addEventListener('click', () => {
    void callToolJson('reader_zotero_open_desktop', { itemKey: it.key })
      .then(() => showToast('已在 Zotero 桌面端选中该文献'))
      .catch((e) => showToast(`无法唤起 Zotero：${e instanceof Error ? e.message : String(e)}`));
  });
  metaBox.querySelector('.act-copy-apa')?.addEventListener('click', () => void copyText(it.citations.apa, '已复制 APA 引用'));
  metaBox.querySelector('.act-copy-gbt')?.addEventListener('click', () => void copyText(it.citations.gbt, '已复制 GB/T 7714 引用'));
  metaBox.querySelector('.act-copy-bib')?.addEventListener('click', () => void copyText(it.citations.bibtex, '已复制 BibTeX'));
  metaBox.querySelector('.act-refresh-z')?.addEventListener('click', async () => {
    const r = await callToolJson<{ item: ZoteroItemDetail | null; status: ZoteroStatus }>(
      'reader_zotero_item_detail',
      { itemKey: it.key, forceRefresh: true },
    );
    if (r.item) currentZoteroItem = r.item;
    zoteroStatus = r.status;
    renderZoteroDetailTab();
    renderAllPageHighlights();
    showToast('已从本地 Zotero 刷新最新元数据与笔记');
  });
  zoteroDetailBody.appendChild(metaBox);

  // Abstract with one-click translation
  if (it.abstract) {
    const absHead = document.createElement('div');
    absHead.className = 'section-mini-head';
    absHead.innerHTML = '<span>摘要 (Abstract)</span><button class="link-btn act-trans-abs">一键翻译摘要</button>';
    const absBox = document.createElement('div');
    absBox.className = 'z-abstract-box';
    absBox.textContent = it.abstract;
    const absTransBox = document.createElement('div');
    absTransBox.className = 'z-abstract-box hidden';
    absTransBox.style.color = 'var(--text-primary)';

    absHead.querySelector('.act-trans-abs')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget as HTMLButtonElement;
      btn.textContent = '翻译中…';
      btn.disabled = true;
      try {
        const res = await callToolJson<TranslateResult>('reader_translate', {
          text: it.abstract,
          paperTitle: it.title,
        });
        absTransBox.textContent = res.translatedText;
        absTransBox.classList.remove('hidden');
        btn.textContent = '重新翻译摘要';
      } catch (e) {
        showToast(e instanceof Error ? e.message : String(e));
        btn.textContent = '一键翻译摘要';
      } finally {
        btn.disabled = false;
      }
    });

    zoteroDetailBody.append(absHead, absBox, absTransBox);
  }

  // Existing Zotero Notes
  const notesHead = document.createElement('div');
  notesHead.className = 'section-mini-head';
  notesHead.innerHTML = `<span>Zotero 已有子笔记 (${it.notes.length})</span>`;
  zoteroDetailBody.appendChild(notesHead);

  if (it.notes.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.style.padding = '10px';
    empty.textContent = '暂无 Zotero 笔记，划词后点击「存 Zotero」即可自动创建双语精读笔记。';
    zoteroDetailBody.appendChild(empty);
  } else {
    for (const n of it.notes) {
      const card = document.createElement('div');
      card.className = 'z-note-card';
      card.innerHTML = `
        <div class="z-note-title">${escapeHtml(n.title)}</div>
        <div class="z-note-body">${escapeHtml(n.plainText)}</div>
      `;
      zoteroDetailBody.appendChild(card);
    }
  }

  // Existing Zotero PDF Annotations
  if (it.annotations.length > 0) {
    const annHead = document.createElement('div');
    annHead.className = 'section-mini-head';
    annHead.innerHTML = `<span>Zotero PDF 原生标注 (${it.annotations.length})</span>`;
    zoteroDetailBody.appendChild(annHead);
    for (const ann of it.annotations) {
      const card = document.createElement('div');
      card.className = 'z-note-card';
      card.innerHTML = `
        <div class="hl-card-head">
          <span class="hl-card-head-left">
            <span class="hl-dot" style="background:${ann.color || '#eab308'}"></span>
            <span class="hl-card-page">P.${ann.pageIndex + 1}</span>
          </span>
          <span>Zotero 原生标注</span>
        </div>
        ${ann.text ? `<div class="hl-card-orig">${escapeHtml(ann.text)}</div>` : ''}
        ${ann.comment ? `<div class="hl-card-trans">${escapeHtml(ann.comment)}</div>` : ''}
      `;
      card.querySelector('.hl-card-page')?.addEventListener('click', () => scrollToPage(ann.pageIndex + 1));
      zoteroDetailBody.appendChild(card);
    }
  }
}

// ---------------------------------------------------------------------------
// Multi-Paper Group Meeting PPT & Structured Notes Studio
// ---------------------------------------------------------------------------
const STUDIO_COLOR_LABEL: Record<HighlightColor, string> = {
  yellow: '核心结论',
  blue: '方法机制',
  green: '关键数据',
  pink: '局限思考',
  purple: '背景启发',
};

function switchStudioTab(tab: 'papers' | 'config' | 'result'): void {
  studioBackdrop.querySelectorAll<HTMLButtonElement>('.studio-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.studioTab === tab);
  });
  $('studio-pane-papers').classList.toggle('hidden', tab !== 'papers');
  $('studio-pane-config').classList.toggle('hidden', tab !== 'config');
  $('studio-pane-result').classList.toggle('hidden', tab !== 'result');
}

function isStudioPaperReferenceOnly(p: StudioPaperSummary): boolean {
  return p.highlights.length === 0 && Boolean(p.isReferenceAdded);
}

function getFilteredHighlightsForPaper(p: StudioPaperSummary) {
  const includeZ = studioIncludeZotero.checked;
  return p.highlights.filter((h) => {
    if (!includeZ && h.source === 'zotero') return false;
    return studioActiveColors.has(h.color);
  });
}

function isStudioPaperVisible(p: StudioPaperSummary): boolean {
  return getFilteredHighlightsForPaper(p).length > 0 || isStudioPaperReferenceOnly(p);
}

function getSelectedHighlightsForPaper(p: StudioPaperSummary) {
  if (!studioSelectedDocIds.has(p.docId)) return [];
  return getFilteredHighlightsForPaper(p).filter((h) => !studioExcludedHlIds.has(`${p.docId}:${h.id}`));
}

function isStudioPaperIncludedInRun(p: StudioPaperSummary): boolean {
  if (!studioSelectedDocIds.has(p.docId)) return false;
  if (isStudioPaperReferenceOnly(p)) return true;
  return getSelectedHighlightsForPaper(p).length > 0;
}

function isAlreadyInStudio(opts: { zoteroKey?: string; path?: string }): boolean {
  const normKey = opts.zoteroKey?.trim().toUpperCase();
  const normP = opts.path ? normalizePathKey(opts.path) : '';
  return studioPapers.some((p) => {
    if (normKey && p.zoteroItemKey?.toUpperCase() === normKey) return true;
    if (normP && p.sourcePath && normalizePathKey(p.sourcePath) === normP) return true;
    return false;
  });
}

function updateStudioZConfirmBtn(): void {
  const n = studioZoteroPendingKeys.size;
  studioZConfirm.textContent = `添加已选 (${n})`;
  studioZConfirm.disabled = n === 0;
}

function updateStudioFilterDot(): void {
  const hasCustomFilter = studioActiveColors.size < 5 || !studioIncludeZotero.checked;
  studioFilterDot.classList.toggle('hidden', !hasCustomFilter);
}

function setStudioRefPickerOpen(open: boolean): void {
  studioRefPickerOpen = open;
  studioRefPicker.classList.toggle('hidden', !open);
  studioBtnAddRef.classList.toggle('active', open);
  if (open) {
    setStudioRefSource(studioRefSource);
  }
}

function setStudioRefSource(source: 'zotero' | 'local'): void {
  studioRefSource = source;
  studioRefSourceTabs.querySelectorAll<HTMLButtonElement>('.seg-pill').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.refSource === source);
  });
  studioZoteroPicker.classList.toggle('hidden', source !== 'zotero');
  studioLocalPicker.classList.toggle('hidden', source !== 'local');
  studioZConfirm.classList.toggle('hidden', source !== 'zotero');
  studioLocalRefresh.classList.toggle('hidden', source !== 'local');

  if (!studioRefPickerOpen) return;
  if (source === 'zotero') {
    studioZoteroPendingKeys.clear();
    updateStudioZConfirmBtn();
    void refreshStudioZoteroPicker();
    window.requestAnimationFrame(() => studioZSearch.focus());
  } else {
    renderStudioLocalPickerList();
    void refreshStudioLocalQuickList(true);
  }
}

async function refreshStudioZoteroPicker(): Promise<void> {
  studioZStatus.textContent = '正在搜索本地 Zotero 文献库…';
  try {
    const res = await callToolJson<{
      status: ZoteroStatus;
      collections: ZoteroCollection[];
      items: ZoteroItemSummary[];
      totalMatched: number;
    }>('reader_zotero_browse', {
      query: studioZSearch.value.trim() || undefined,
      collectionKey: studioZCollection.value || undefined,
      onlyWithPdf: studioZPdfOnly.checked,
      limit: 100,
    });

    if (!res.status.available) {
      studioZStatus.textContent = `⚠️ 未检测到本地 Zotero 库：${res.status.error || '请在设置中配置 Zotero 数据目录'}`;
      studioZList.innerHTML = '<div class="empty-state" style="padding:12px">无法连接本地 Zotero，请先在右上角「设置」检查 Zotero 数据目录。</div>';
      return;
    }

    studioZoteroPickerCollections = res.collections || [];
    studioZoteroPickerItems = res.items || [];

    // Populate collections dropdown while preserving active selection
    const prevCol = studioZCollection.value;
    studioZCollection.innerHTML = '<option value="">全部文集</option>';
    for (const c of studioZoteroPickerCollections) {
      const opt = document.createElement('option');
      opt.value = c.key;
      opt.textContent = `${c.name} (${c.itemCount})`;
      studioZCollection.appendChild(opt);
    }
    if (prevCol && studioZoteroPickerCollections.some((c) => c.key === prevCol)) {
      studioZCollection.value = prevCol;
    }

    studioZStatus.textContent = `共 ${res.totalMatched} 篇文献 · 勾选批量加入或点击「+ 添加」`;
    renderStudioZoteroPickerList();
  } catch (err) {
    studioZStatus.textContent = `读取失败：${err instanceof Error ? err.message : String(err)}`;
  }
}

function renderStudioZoteroPickerList(): void {
  studioZList.innerHTML = '';
  if (studioZoteroPickerItems.length === 0) {
    studioZList.innerHTML = '<div class="empty-state" style="padding:12px">未找到匹配的 Zotero 文献，请尝试更换搜索词或取消勾选「仅含 PDF」。</div>';
    return;
  }

  for (const item of studioZoteroPickerItems) {
    const already = isAlreadyInStudio({
      zoteroKey: item.key,
      path: item.pdfAttachment?.resolvedPath || undefined,
    });
    const isChecked = studioZoteroPendingKeys.has(item.key);
    const row = document.createElement('div');
    row.className = `studio-ref-row${already ? ' is-added' : ''}`;
    const meta = [
      item.authorShort || '未知作者',
      item.year || 'n.d.',
      item.publication,
      item.hasPdf ? 'PDF' : '仅元数据',
      item.annotationCount > 0 ? `${item.annotationCount} 条标注` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    row.innerHTML = `
      <input type="checkbox" class="studio-z-cb" ${already ? 'disabled checked' : isChecked ? 'checked' : ''} />
      <div class="studio-ref-row-info" title="${escapeHtml(item.title)}">
        <div class="studio-ref-row-title">${escapeHtml(item.title)}</div>
        <div class="studio-ref-row-meta">${escapeHtml(meta)}</div>
      </div>
      ${
        already
          ? '<span class="studio-ref-added-text">已在列表</span>'
          : '<button type="button" class="mini-btn mini-btn-accent act-quick-add">+ 添加</button>'
      }
    `;

    const cb = row.querySelector<HTMLInputElement>('.studio-z-cb');
    const toggleKey = (checked: boolean) => {
      if (already) return;
      if (checked) studioZoteroPendingKeys.add(item.key);
      else studioZoteroPendingKeys.delete(item.key);
      if (cb) cb.checked = checked;
      updateStudioZConfirmBtn();
    };
    cb?.addEventListener('change', () => toggleKey(cb.checked));
    row.querySelector('.studio-ref-row-info')?.addEventListener('click', () => {
      if (!already) toggleKey(!studioZoteroPendingKeys.has(item.key));
    });
    row.querySelector('.act-quick-add')?.addEventListener('click', (e) => {
      e.stopPropagation();
      studioZoteroPendingKeys.delete(item.key);
      updateStudioZConfirmBtn();
      void addReferencesToStudio({ zoteroKeys: [item.key], addedFrom: 'zotero' });
    });

    studioZList.appendChild(row);
  }
}

async function refreshStudioLocalQuickList(silent = false): Promise<void> {
  try {
    lastLocalAutoRefreshAt = Date.now();
    const res = await callToolJson<{ localPdfs?: LocalQuickPdfEntry[] }>(
      'reader_get_context_docs',
      silent ? {} : { forceRefresh: true },
    );
    if (Array.isArray(res.localPdfs)) {
      localPdfs = res.localPdfs;
    }
    renderStudioLocalPickerList();
    if (!currentDoc) renderWelcomeLists();
    if (!silent) {
      const st = getLocalPdfStats(localPdfs);
      const subText = st.subfolders > 0 ? ` · 子文件夹 ${st.subfolders} 篇` : '';
      showToast(`已刷新：桌面 ${st.desktopTop} 篇 · 下载 ${st.downloadsTop} 篇${subText}`);
    }
  } catch (err) {
    if (!silent) showToast(`刷新失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

function renderStudioLocalPickerList(): void {
  studioLocalScope = updateLocalScopeBar(
    studioLocalScopes,
    studioScopeSubfolders,
    'studioLocalScope',
    studioLocalScope,
    localPdfs,
  );
  studioLocalList.innerHTML = '';
  if (localPdfs.length === 0) {
    studioLocalList.innerHTML =
      '<div class="empty-state" style="padding:12px">桌面与下载文件夹暂未扫描到 PDF，可使用上方「选择本地文件」或直接把 PDF 拖进窗口。</div>';
    return;
  }

  const visible = filterLocalPdfEntries(localPdfs, studioLocalScope, studioLocalQuery);
  if (visible.length === 0) {
    studioLocalList.innerHTML = studioLocalQuery.trim()
      ? '<div class="empty-state" style="padding:12px">未找到匹配该关键词的本地 PDF。</div>'
      : '<div class="empty-state" style="padding:12px">该分类下暂无 PDF 文件。</div>';
    return;
  }

  for (const item of visible) {
    const already = isAlreadyInStudio({ path: item.path });
    const row = document.createElement('div');
    row.className = `studio-ref-row${already ? ' is-added' : ''}${item.oversized ? ' is-oversized' : ''}`;
    row.innerHTML = `
      <div class="studio-ref-row-info" title="${escapeHtml(formatLocalPdfTooltip(item))}">
        <div class="studio-ref-row-title">${escapeHtml(item.fileName)}</div>
        <div class="studio-ref-row-meta">${escapeHtml(formatLocalPdfMeta(item))}</div>
      </div>
      ${
        already
          ? '<span class="studio-ref-added-text">已在列表</span>'
          : item.oversized
            ? '<span class="studio-ref-added-text">超 150MB</span>'
            : '<button type="button" class="mini-btn mini-btn-accent act-add-local-one">+ 添加</button>'
      }
    `;

    row.querySelector('.act-add-local-one')?.addEventListener('click', () => {
      void addReferencesToStudio({ paths: [item.path], addedFrom: 'desktop' });
    });

    studioLocalList.appendChild(row);
  }
}

async function addReferencesToStudio(params: {
  zoteroKeys?: string[];
  paths?: string[];
  addedFrom: 'zotero' | 'local' | 'desktop';
}): Promise<void> {
  if ((!params.zoteroKeys || params.zoteroKeys.length === 0) && (!params.paths || params.paths.length === 0)) {
    return;
  }
  try {
    const res = await callToolJson<{
      addedDocIds: string[];
      newlyAddedCount: number;
      alreadyExistedCount: number;
      skipped: string[];
      papers: StudioPaperSummary[];
      highlightedPaperCount?: number;
      localPdfs?: LocalQuickPdfEntry[];
    }>('reader_studio_add_references', {
      zoteroKeys: params.zoteroKeys,
      paths: params.paths,
      addedFrom: params.addedFrom,
      extraPaths: openTabs.map((t) => t.path),
      includeZoteroAnnotatedPapers: false,
    });

    studioPapers = res.papers || studioPapers;
    if (Array.isArray(res.localPdfs)) localPdfs = res.localPdfs;
    if (typeof res.highlightedPaperCount === 'number') {
      highlightedPaperCount = res.highlightedPaperCount;
    }
    for (const id of res.addedDocIds || []) {
      studioSelectedDocIds.add(id);
    }

    updateTopbarAndRibbon();
    renderStudioPapersList();
    if (studioRefPickerOpen && studioRefSource === 'zotero') renderStudioZoteroPickerList();
    if (studioRefPickerOpen && studioRefSource === 'local') renderStudioLocalPickerList();

    if (res.newlyAddedCount > 0) {
      showToast(`已添加 ${res.newlyAddedCount} 篇参考文献到组会 PPT 工坊！`, 3000);
    } else if (res.alreadyExistedCount > 0) {
      showToast('该文献已在列表中，已为你自动勾选');
    }
    if (res.skipped && res.skipped.length > 0) {
      showToast(`部分文献跳过：${res.skipped[0]}`, 4200);
    }

    // Background-extract PDF abstract/excerpt + Page 1 cover for newly added local PDFs lacking Zotero abstract
    const needHydrate = studioPapers.filter(
      (p) =>
        (res.addedDocIds || []).includes(p.docId) &&
        Boolean(p.sourcePath) &&
        (!p.abstract && !p.referenceExcerpt || !p.hasCoverVisual),
    );
    if (needHydrate.length > 0) {
      void extractVisualsForStudioPapers(needHydrate, () => {}, { extractDigestOnlyIfMissing: true }).then(() => {
        renderStudioPapersList();
      });
    }
  } catch (err) {
    showToast(`添加参考文献失败：${err instanceof Error ? err.message : String(err)}`, 4200);
  }
}

async function removeStudioReferencePaper(paper: StudioPaperSummary): Promise<void> {
  try {
    const res = await callToolJson<{
      ok: boolean;
      papers: StudioPaperSummary[];
      highlightedPaperCount?: number;
    }>('reader_studio_remove_reference', {
      docId: paper.docId,
      zoteroItemKey: paper.zoteroItemKey || null,
      extraPaths: openTabs.map((t) => t.path),
      includeZoteroAnnotatedPapers: false,
    });
    studioPapers = res.papers || [];
    if (typeof res.highlightedPaperCount === 'number') {
      highlightedPaperCount = res.highlightedPaperCount;
    }
    if (!studioPapers.some((p) => p.docId === paper.docId)) {
      studioSelectedDocIds.delete(paper.docId);
      studioExpandedDocIds.delete(paper.docId);
    }
    updateTopbarAndRibbon();
    renderStudioPapersList();
    if (studioRefPickerOpen && studioRefSource === 'zotero') renderStudioZoteroPickerList();
    if (studioRefPickerOpen && studioRefSource === 'local') renderStudioLocalPickerList();
    showToast('已从参考列表移除');
  } catch (err) {
    showToast(`移除失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

async function saveStudioReferenceRoleNote(paper: StudioPaperSummary, roleNote: string): Promise<void> {
  const cleaned = roleNote.trim();
  if ((paper.referenceRoleNote || '') === cleaned) return;
  try {
    await callToolJson('reader_studio_update_reference', {
      docId: paper.docId,
      sourcePath: paper.sourcePath || null,
      fileName: paper.fileName,
      zoteroItemKey: paper.zoteroItemKey || null,
      roleNote: cleaned,
    });
    paper.referenceRoleNote = cleaned || undefined;
    showToast(cleaned ? '已保存参考用途备注' : '已清除参考用途备注', 1800);
  } catch (err) {
    showToast(`保存备注失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

async function pickLocalPdfsForStudio(): Promise<void> {
  if (pickingInFlight || studioLocalBusy) {
    showToast('文件选择窗口正在打开中，请稍候或在任务栏查看');
    return;
  }
  pickingInFlight = true;
  studioLocalNativePick.disabled = true;
  try {
    const res = await callToolJson<{
      paths: string[];
      skipped?: string[];
      cancelled?: boolean;
      error?: string | null;
    }>('reader_pick_pdf');

    if (res.error) {
      showToast(`系统选择器不可用（${res.error}），已切换为网页文件选择器`, 3800);
      studioFileInput.value = '';
      studioFileInput.click();
      return;
    }
    if (res.skipped && res.skipped.length > 0) {
      showToast(`部分文件跳过：${res.skipped[0]}`, 4000);
    }
    if (res.paths && res.paths.length > 0) {
      await addReferencesToStudio({ paths: res.paths, addedFrom: 'desktop' });
    }
  } catch (err) {
    showToast(`调用系统选择器失败，已切换网页选择器：${err instanceof Error ? err.message : String(err)}`, 4000);
    studioFileInput.value = '';
    studioFileInput.click();
  } finally {
    pickingInFlight = false;
    studioLocalNativePick.disabled = false;
  }
}

async function addLocalFilesToStudio(files: FileList | File[]): Promise<void> {
  if (studioLocalBusy) return;
  studioLocalBusy = true;
  studioLocalUploadStatus.classList.remove('hidden');
  studioLocalUploadStatus.textContent = '正在准备导入 PDF…';
  try {
    const resolvedPaths = await uploadPdfFilesToPaths(files, (label) => {
      studioLocalUploadStatus.textContent = label;
    });
    if (resolvedPaths.length > 0) {
      studioLocalUploadStatus.textContent = `正在加入 ${resolvedPaths.length} 篇参考…`;
      await addReferencesToStudio({ paths: resolvedPaths, addedFrom: 'local' });
    }
  } catch (err) {
    showToast(`导入参考 PDF 失败：${err instanceof Error ? err.message : String(err)}`, 4200);
  } finally {
    studioLocalBusy = false;
    studioLocalUploadStatus.classList.add('hidden');
    studioLocalUploadStatus.textContent = '';
  }
}

function updateStudioCountersAndTitle(): void {
  let paperCount = 0;
  let refOnlyCount = 0;
  let hlCount = 0;
  const chosenPapers: StudioPaperSummary[] = [];

  for (const p of studioPapers) {
    if (!isStudioPaperIncludedInRun(p)) continue;
    const hls = getSelectedHighlightsForPaper(p);
    paperCount += 1;
    hlCount += hls.length;
    if (hls.length === 0) refOnlyCount += 1;
    chosenPapers.push(p);
  }

  studioSelectionPill.textContent =
    refOnlyCount > 0
      ? `已选 ${paperCount} 篇（含 ${refOnlyCount} 篇参考）· ${hlCount} 条重点`
      : `已选 ${paperCount} 篇 · ${hlCount} 条重点`;

  if (!studioTitleTouched) {
    if (chosenPapers.length === 1) {
      const t = chosenPapers[0].title;
      studioTitleInput.value = t.length > 36 ? `${t.slice(0, 36)}…` : t;
    } else if (chosenPapers.length > 1) {
      const commonTag = chosenPapers.flatMap((p) => p.tags)[0];
      studioTitleInput.value = commonTag
        ? `${commonTag} 专题文献组会汇报（${chosenPapers.length} 篇）`
        : `多篇文献精读组会汇报（${chosenPapers.length} 篇专题）`;
    } else {
      studioTitleInput.value = '文献精读组会汇报';
    }
  }

  const mode = studioOutputMode.value as ReportOutputMode;
  if (!studioGenerating) {
    studioBtnGenerate.textContent =
      mode === 'ppt'
        ? '生成组会 PPT'
        : mode === 'notes'
          ? '生成结构化笔记'
          : '生成 PPT 与笔记';
  }
  studioBtnGenerate.disabled = studioGenerating || paperCount === 0;
  studioBtnAskChatAi.disabled = studioGenerating || paperCount === 0;
}

function renderStudioPapersList(): void {
  studioPapersList.innerHTML = '';

  const visiblePapers = studioPapers.filter((p) => isStudioPaperVisible(p));
  if (visiblePapers.length === 0) {
    studioPapersList.innerHTML = `
      <div class="empty-state">
        暂无已划重点或已添加的文献。<br/>
        点击上方「<strong>添加参考文献</strong>」从 Zotero 或桌面导入，或在阅读器中划词「高亮保存」。
      </div>
    `;
    updateStudioCountersAndTitle();
    return;
  }

  const currentPapers = visiblePapers.filter((p) => !p.isHistoricalOnly);
  const historicalPapers = visiblePapers.filter((p) => Boolean(p.isHistoricalOnly));

  if (currentPapers.length === 0) {
    const emptyEl = document.createElement('div');
    emptyEl.className = 'empty-state';
    emptyEl.innerHTML =
      '当前对话暂无已划重点或已添加的文献。<br/>点击上方「<strong>添加参考文献</strong>」从 Zotero 或桌面导入，或在阅读器中划词「高亮保存」。';
    studioPapersList.appendChild(emptyEl);
  }

  const renderPaperCard = (p: StudioPaperSummary) => {
    const filteredHls = getFilteredHighlightsForPaper(p);
    const isRefOnly = isStudioPaperReferenceOnly(p);
    const isPaperChecked = studioSelectedDocIds.has(p.docId);
    const selectedCount = isPaperChecked
      ? filteredHls.filter((h) => !studioExcludedHlIds.has(`${p.docId}:${h.id}`)).length
      : 0;
    const isEffectivelySelected = isPaperChecked && (isRefOnly || selectedCount > 0);
    const isExpanded = studioExpandedDocIds.has(p.docId);

    const card = document.createElement('div');
    card.className = `studio-paper-card${isEffectivelySelected ? ' selected' : ''}${p.isHistoricalOnly ? ' is-historical' : ''}`;

    const srcOriginLabel =
      p.addedFrom === 'zotero' ? 'Zotero' : p.addedFrom === 'desktop' ? '桌面 PDF' : '本地 PDF';
    const digestReady = Boolean(p.abstract || p.referenceExcerpt || p.zoteroNoteSnippet);
    const metaSegments = [
      p.authorShort,
      p.year,
      p.publication,
      !p.authorShort && !p.publication ? p.fileName : null,
      p.zoteroItemKey && !isRefOnly ? 'Zotero' : null,
      p.isHistoricalOnly ? '历史划线' : null,
      isRefOnly
        ? `参考对比 (${srcOriginLabel})`
        : `${selectedCount}/${filteredHls.length} 条重点`,
      isRefOnly
        ? digestReady
          ? '含摘要'
          : p.sourcePath
            ? '生成时自动提取摘要'
            : '仅元数据'
        : p.isReferenceAdded
          ? '参考补充'
          : null,
      p.zoteroAnnotationCount > 0 && studioIncludeZotero.checked
        ? `Zotero 标注 ${p.zoteroAnnotationCount}`
        : null,
    ].filter(Boolean);

    const head = document.createElement('div');
    head.className = 'studio-paper-head';
    head.innerHTML = `
      <input type="checkbox" class="studio-paper-cb" ${isPaperChecked ? 'checked' : ''} />
      <div class="studio-paper-info">
        <div class="studio-paper-title">${escapeHtml(p.title)}</div>
        <div class="studio-paper-meta">${escapeHtml(metaSegments.join(' · '))}</div>
      </div>
      <div class="studio-paper-head-actions">
        <button type="button" class="text-action-btn act-expand">${
          isExpanded ? '收起 ▴' : isRefOnly ? '摘要 ▾' : '明细 ▾'
        }</button>
        ${
          p.isReferenceAdded
            ? '<button type="button" class="studio-remove-ref-btn act-remove-ref" title="从参考列表移除">✕</button>'
            : ''
        }
      </div>
    `;

    const cb = head.querySelector<HTMLInputElement>('.studio-paper-cb')!;
    const togglePaper = (checked: boolean) => {
      if (checked) {
        studioSelectedDocIds.add(p.docId);
        // Re-enable all highlights of this paper if all were previously excluded
        if (filteredHls.length > 0) {
          const allExcluded = filteredHls.every((h) => studioExcludedHlIds.has(`${p.docId}:${h.id}`));
          if (allExcluded) {
            for (const h of filteredHls) studioExcludedHlIds.delete(`${p.docId}:${h.id}`);
          }
        }
      } else {
        studioSelectedDocIds.delete(p.docId);
      }
      renderStudioPapersList();
    };
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', () => togglePaper(cb.checked));

    head.querySelector('.act-expand')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (studioExpandedDocIds.has(p.docId)) studioExpandedDocIds.delete(p.docId);
      else studioExpandedDocIds.add(p.docId);
      renderStudioPapersList();
    });

    head.querySelector('.act-remove-ref')?.addEventListener('click', (e) => {
      e.stopPropagation();
      void removeStudioReferencePaper(p);
    });

    head.addEventListener('click', () => {
      togglePaper(!isPaperChecked);
    });

    card.appendChild(head);

    if (isExpanded) {
      if (isRefOnly) {
        const refBox = document.createElement('div');
        refBox.className = 'studio-ref-detail-box';
        const previewDigest = p.abstract || p.zoteroNoteSnippet || p.referenceExcerpt || '';
        refBox.innerHTML = `
          <div class="studio-ref-note-row">
            <input type="text" class="studio-ref-note-input" value="${escapeHtml(p.referenceRoleNote || '')}" placeholder="备注这篇参考文献的用途（可选，如：作为传统溶剂基线对照 / 机理背景参考）" />
            <button type="button" class="mini-btn act-save-role">保存备注</button>
            ${
              p.sourcePath && !previewDigest
                ? '<button type="button" class="mini-btn mini-btn-accent act-parse-ref">解析摘要</button>'
                : ''
            }
          </div>
          <div class="studio-ref-digest-text">${
            previewDigest
              ? escapeHtml(previewDigest.slice(0, 560) + (previewDigest.length > 560 ? '…' : ''))
              : p.sourcePath
                ? '尚未提取 PDF 正文摘要。点击「解析摘要」或在生成 PPT 时将自动提取论文摘要、封面与正文原图。'
                : '该 Zotero 条目无本地 PDF 且未填写摘要，PPT 将基于文献标题、作者、期刊及标签纳入对比与参考文献页。'
          }</div>
        `;
        const noteInput = refBox.querySelector<HTMLInputElement>('.studio-ref-note-input')!;
        refBox.querySelector('.act-save-role')?.addEventListener('click', () => {
          void saveStudioReferenceRoleNote(p, noteInput.value);
        });
        noteInput.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            void saveStudioReferenceRoleNote(p, noteInput.value);
          }
        });
        noteInput.addEventListener('blur', () => {
          void saveStudioReferenceRoleNote(p, noteInput.value);
        });
        refBox.querySelector('.act-parse-ref')?.addEventListener('click', async (ev) => {
          const btn = ev.currentTarget as HTMLButtonElement;
          btn.disabled = true;
          btn.textContent = '解析中…';
          try {
            await extractVisualsForStudioPapers([p], () => {}, { extractDigestOnlyIfMissing: true });
            renderStudioPapersList();
            showToast('已完成 PDF 摘要与首页解析');
          } finally {
            btn.disabled = false;
          }
        });
        card.appendChild(refBox);
      } else {
        const hlListEl = document.createElement('div');
        hlListEl.className = 'studio-paper-hl-list';
        for (const h of filteredHls) {
          const key = `${p.docId}:${h.id}`;
          const hChecked = isPaperChecked && !studioExcludedHlIds.has(key);
          const row = document.createElement('label');
          row.className = 'studio-hl-item';
          const primaryText = (h.translatedText || h.cleanedText || '').trim();
          const snippet = primaryText.length > 110 ? `${primaryText.slice(0, 110)}…` : primaryText;
          const dotHex = HIGHLIGHT_SWATCH_HEX[h.color] || '#eab308';
          row.innerHTML = `
            <input type="checkbox" ${hChecked ? 'checked' : ''} />
            <div class="studio-hl-text">
              <div><span class="studio-hl-meta"><span class="hl-dot" style="background:${dotHex}"></span>P.${h.pageNum} · ${STUDIO_COLOR_LABEL[h.color]}</span>${escapeHtml(snippet)}</div>
              ${h.comment ? `<div class="studio-hl-sub">批注：${escapeHtml(h.comment)}</div>` : ''}
            </div>
          `;
          row.querySelector<HTMLInputElement>('input')?.addEventListener('change', (ev) => {
            const checked = (ev.currentTarget as HTMLInputElement).checked;
            if (checked) {
              studioSelectedDocIds.add(p.docId);
              studioExcludedHlIds.delete(key);
            } else {
              studioExcludedHlIds.add(key);
            }
            renderStudioPapersList();
          });
          hlListEl.appendChild(row);
        }
        card.appendChild(hlListEl);
      }
    }

    studioPapersList.appendChild(card);
  };

  for (const p of currentPapers) {
    renderPaperCard(p);
  }

  if (historicalPapers.length > 0) {
    const toggleRow = document.createElement('div');
    toggleRow.className = 'studio-hist-toggle-row';
    toggleRow.innerHTML = `
      <button type="button" class="text-action-btn act-toggle-hist">
        ${studioShowHistorical ? '▾' : '▸'} 历史划线（${historicalPapers.length} 篇${studioShowHistorical ? '' : ' · 已折叠'}）
      </button>
      <button type="button" class="hist-clear-btn act-clear-hist" title="彻底删除所有历史划线记录">清空历史</button>
    `;
    toggleRow.querySelector('.act-toggle-hist')?.addEventListener('click', () => {
      studioShowHistorical = !studioShowHistorical;
      renderStudioPapersList();
    });
    const clearHistBtn = toggleRow.querySelector<HTMLButtonElement>('.act-clear-hist')!;
    clearHistBtn.addEventListener('click', () => {
      handleTwoStepConfirm(clearHistBtn, '确认清空？', async () => {
        for (const hp of historicalPapers) {
          await callToolJson('reader_clear_highlights', { docId: hp.docId });
          if (currentDoc && currentDoc.docId === hp.docId) {
            highlights = [];
            renderAllPageHighlights();
            renderHighlightsTab();
          }
        }
        studioShowHistorical = false;
        await refreshStudioData(false, false);
        showToast(`已清空 ${historicalPapers.length} 篇历史划线`);
      });
    });
    studioPapersList.appendChild(toggleRow);

    if (studioShowHistorical) {
      for (const p of historicalPapers) {
        renderPaperCard(p);
      }
    }
  }

  updateStudioCountersAndTitle();
}

function clearStudioTransientUi(): void {
  studioLastResult = null;
  studioPapers = [];
  studioResultEmpty.classList.remove('hidden');
  studioResultContent.classList.add('hidden');
  studioResultBanner.textContent = '';
  studioSlidesGrid.innerHTML = '';
  studioNotesPreview.textContent = '';
  studioTitleInput.value = '';
  studioSubtitleInput.value = '';
  studioTitleTouched = false;
  studioSelectedDocIds.clear();
  studioExcludedHlIds.clear();
  studioExpandedDocIds.clear();
  studioShowHistorical = false;
  studioActiveColors = new Set<HighlightColor>(['yellow', 'blue', 'green', 'pink', 'purple']);
  studioColorFilters.querySelectorAll<HTMLButtonElement>('.studio-color-chip').forEach((chip) => {
    chip.classList.add('active');
  });
  updateStudioFilterDot();
}

async function resetStudioSessionAction(): Promise<void> {
  try {
    const res = await callToolJson<{
      ok: boolean;
      studioResetAt: number;
      papers: StudioPaperSummary[];
      highlightedPaperCount?: number;
    }>('reader_studio_reset', {
      extraPaths: openTabs.map((t) => t.path),
      includeZoteroAnnotatedPapers: false,
    });
    clearStudioTransientUi();
    studioPapers = res.papers || [];
    highlightedPaperCount = typeof res.highlightedPaperCount === 'number' ? res.highlightedPaperCount : 0;
    setStudioRefPickerOpen(false);
    switchStudioTab('papers');
    updateTopbarAndRibbon();
    renderStudioPapersList();
    showToast('已重置工坊，旧划线已归入「历史划线」');
  } catch (err) {
    showToast(`重置工坊失败：${err instanceof Error ? err.message : String(err)}`, 4200);
  }
}

async function refreshStudioData(resetSelection = false, forceRefresh = false): Promise<void> {
  studioPapersList.innerHTML = '<div class="empty-state">正在扫描多篇文献划重点、Zotero 标注与参考补充文献…</div>';
  try {
    const res = await callToolJson<{
      papers: StudioPaperSummary[];
      localPdfs?: LocalQuickPdfEntry[];
      highlightedPaperCount?: number;
      defaultExportDir: string;
      lastPresenter: string;
      hasLlmConfigured: boolean;
      llmModel: string;
    }>('reader_studio_list_papers', {
      extraPaths: openTabs.map((t) => t.path),
      includeZoteroAnnotatedPapers: false,
      forceRefresh,
    });

    studioPapers = res.papers || [];
    if (Array.isArray(res.localPdfs)) localPdfs = res.localPdfs;
    highlightedPaperCount =
      typeof res.highlightedPaperCount === 'number'
        ? res.highlightedPaperCount
        : studioPapers.filter(
            (p) => (p.currentSessionHighlightCount ?? p.pluginHighlightCount) > 0 || Boolean(p.isReferenceAdded),
          ).length;
    studioDefaultExportDir = res.defaultExportDir || '';
    studioHasLlm = Boolean(res.hasLlmConfigured);
    studioLlmModel = res.llmModel || '';

    if (res.lastPresenter && !studioPresenterInput.value.trim()) {
      studioPresenterInput.value = res.lastPresenter;
    }
    if (!studioDateInput.value) {
      const now = new Date();
      studioDateInput.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    }

    studioExportDirHint.textContent = `默认快捷输出目录：${studioDefaultExportDir}`;
    studioLlmStatus.textContent = studioHasLlm
      ? `✅ 已检测到可用大模型：${studioLlmModel}（开启后将深度提炼要点与跨文献对比）`
      : '未配置大模型 API（未开启时将使用内置本地智能引擎秒出 PPT，也可点击左下角「交给对话 AI 深度制作」）';
    studioUseLlm.disabled = !studioHasLlm;
    if (!studioHasLlm) studioUseLlm.checked = false;

    if (resetSelection || studioSelectedDocIds.size === 0) {
      studioSelectedDocIds.clear();
      studioExcludedHlIds.clear();
      // Only auto-select current-session highlighted papers and current-session added references;
      // historical-only papers remain visible below as unchecked by default.
      const currentSessionPapers = studioPapers.filter(
        (p) => !p.isHistoricalOnly && ((p.currentSessionHighlightCount ?? p.pluginHighlightCount) > 0 || p.isReferenceAdded),
      );
      for (const p of currentSessionPapers) {
        studioSelectedDocIds.add(p.docId);
      }
      if (currentDoc) {
        const cur = studioPapers.find((p) => p.docId === currentDoc!.docId && !p.isHistoricalOnly);
        if (cur) studioSelectedDocIds.add(cur.docId);
      }
    }

    updateTopbarAndRibbon();
    renderStudioPapersList();
    if (studioRefPickerOpen && studioRefSource === 'zotero') renderStudioZoteroPickerList();
    if (studioRefPickerOpen && studioRefSource === 'local') renderStudioLocalPickerList();
    if (forceRefresh) showToast('已刷新文献与划线列表');
  } catch (err) {
    studioPapersList.innerHTML = `<div class="empty-state">加载文献列表失败：${escapeHtml(err instanceof Error ? err.message : String(err))}</div>`;
  }
}

function openStudioModal(): void {
  studioTitleTouched = false;
  studioShowHistorical = false;
  studioSelectedDocIds.clear();
  studioExcludedHlIds.clear();
  setStudioRefPickerOpen(false);
  studioFilterMenu.classList.add('hidden');
  updateStudioFilterDot();
  switchStudioTab('papers');
  studioBackdrop.classList.remove('hidden');
  void refreshStudioData(true);
}

function renderStudioResult(res: StudioGenerateResult): void {
  studioLastResult = res;
  studioResultEmpty.classList.add('hidden');
  studioResultContent.classList.remove('hidden');

  const lines = [
    `✅ 已成功生成组会文献汇报产物（覆盖 ${res.paperCount} 篇文献 · ${res.highlightCount} 条划重点${res.usedLlm ? ' · 大模型深度提炼' : ''}）`,
    res.pptPath ? `📊 组会 PPT (${res.slideCount || 0} 页，含演讲者备注)：${res.pptPath}` : null,
    res.notesPath ? `📝 结构化笔记 (.md)：${res.notesPath}` : null,
    res.llmWarning ? `⚠️ ${res.llmWarning}` : null,
  ].filter(Boolean);
  studioResultBanner.textContent = lines.join('\n');

  studioBtnOpenPpt.classList.toggle('hidden', !res.pptPath);
  studioBtnRevealDir.classList.toggle('hidden', !res.pptPath && !res.notesPath);
  studioBtnSendResultAi.classList.toggle('hidden', !canSendMessage);

  if (res.slides && res.slides.length > 0) {
    studioSlidesSection.classList.remove('hidden');
    studioSlidesGrid.innerHTML = '';
    const kindLabel: Record<string, string> = {
      cover: '封面',
      overview: '总览',
      paper: '文献精读',
      comparison: '横向对比',
      synthesis: '总结讨论',
      references: '参考文献',
    };
    for (const s of res.slides) {
      const el = document.createElement('div');
      el.className = 'studio-slide-mini';
      el.innerHTML = `
        <div class="studio-slide-mini-top">
          <span>Slide ${s.index}</span>
          <span>${escapeHtml(kindLabel[s.kind] || s.kind)}</span>
        </div>
        <div class="studio-slide-mini-title">${escapeHtml(s.title)}</div>
        ${s.meta ? `<div class="studio-slide-mini-meta">${escapeHtml(s.meta)}</div>` : ''}
      `;
      studioSlidesGrid.appendChild(el);
    }
  } else {
    studioSlidesSection.classList.add('hidden');
  }

  studioNotesPreview.textContent = res.notesMarkdown || '';
  switchStudioTab('result');
}

function collectStudioSelectionPayload() {
  const papersPayload: Array<{
    docId: string;
    sourcePath: string;
    zoteroItemKey?: string;
    highlightIds: string[];
    includeZoteroAnnotations: boolean;
    allowNoHighlights?: boolean;
  }> = [];

  for (const p of studioPapers) {
    if (!isStudioPaperIncludedInRun(p)) continue;
    const hls = getSelectedHighlightsForPaper(p);
    const isRefOnly = isStudioPaperReferenceOnly(p);
    if (hls.length === 0 && !isRefOnly) continue;
    papersPayload.push({
      docId: p.docId,
      sourcePath: p.sourcePath,
      zoteroItemKey: p.zoteroItemKey,
      highlightIds: hls.map((h) => h.id),
      includeZoteroAnnotations: studioIncludeZotero.checked,
      allowNoHighlights: isRefOnly ? true : undefined,
    });
  }
  return papersPayload;
}

// ---------------------------------------------------------------------------
// Real PDF Page-1 Cover & Original Figure Extraction (Zero Native Deps)
// ---------------------------------------------------------------------------
interface NormBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label?: string;
  caption?: string;
}

function mulAffine(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyAffine(m: number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function encodeCanvasJpeg(
  srcCanvas: HTMLCanvasElement,
  maxDim: number,
  quality = 0.9,
): { base64: string; width: number; height: number } | null {
  const sw = srcCanvas.width;
  const sh = srcCanvas.height;
  if (sw < 16 || sh < 16) return null;
  const ratio = Math.min(1, maxDim / Math.max(sw, sh));
  const dw = Math.max(1, Math.round(sw * ratio));
  const dh = Math.max(1, Math.round(sh * ratio));
  const out = document.createElement('canvas');
  out.width = dw;
  out.height = dh;
  const ctx = out.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, dw, dh);
  ctx.drawImage(srcCanvas, 0, 0, dw, dh);
  const dataUrl = out.toDataURL('image/jpeg', quality);
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return null;
  return { base64: dataUrl.slice(comma + 1), width: dw, height: dh };
}

function cropAndTrimCanvas(
  pageCanvas: HTMLCanvasElement,
  box: NormBox,
  padPx = 12,
): HTMLCanvasElement | null {
  const pw = pageCanvas.width;
  const ph = pageCanvas.height;
  const sx = Math.max(0, Math.floor(box.x1 * pw));
  const sy = Math.max(0, Math.floor(box.y1 * ph));
  const sw = Math.min(pw - sx, Math.ceil((box.x2 - box.x1) * pw));
  const sh = Math.min(ph - sy, Math.ceil((box.y2 - box.y1) * ph));
  if (sw < 80 || sh < 60) return null;

  const raw = document.createElement('canvas');
  raw.width = sw;
  raw.height = sh;
  const rctx = raw.getContext('2d');
  if (!rctx) return null;
  rctx.fillStyle = '#ffffff';
  rctx.fillRect(0, 0, sw, sh);
  rctx.drawImage(pageCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

  // Trim excess pure-white outer margin cleanly while preserving axes & tick labels
  try {
    const imgData = rctx.getImageData(0, 0, sw, sh).data;
    let minX = sw;
    let minY = sh;
    let maxX = 0;
    let maxY = 0;
    const step = sw * sh > 600_000 ? 2 : 1;
    let nonWhite = 0;
    let sampled = 0;
    for (let y = 0; y < sh; y += step) {
      for (let x = 0; x < sw; x += step) {
        sampled++;
        const i = (y * sw + x) * 4;
        if (imgData[i] < 244 || imgData[i + 1] < 244 || imgData[i + 2] < 244) {
          nonWhite++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    // Reject nearly blank crops (< 1.5% ink)
    if (sampled === 0 || nonWhite / sampled < 0.015 || maxX <= minX + 40 || maxY <= minY + 35) {
      return null;
    }
    const cw = Math.min(sw, maxX - minX + 1);
    const ch = Math.min(sh, maxY - minY + 1);
    const trimmed = document.createElement('canvas');
    trimmed.width = cw + padPx * 2;
    trimmed.height = ch + padPx * 2;
    const tctx = trimmed.getContext('2d');
    if (!tctx) return raw;
    tctx.fillStyle = '#ffffff';
    tctx.fillRect(0, 0, trimmed.width, trimmed.height);
    tctx.drawImage(raw, minX, minY, cw, ch, padPx, padPx, cw, ch);
    return trimmed;
  } catch {
    return raw;
  }
}

async function captureAndUploadPageCover(
  docId: string,
  sourcePath: string,
  canvas: HTMLCanvasElement,
): Promise<void> {
  try {
    const encoded = encodeCanvasJpeg(canvas, 1180, 0.9);
    if (!encoded) return;
    await callToolJson('reader_save_paper_visuals', {
      docId,
      sourcePath,
      kind: 'cover',
      pageNum: 1,
      width: encoded.width,
      height: encoded.height,
      base64: encoded.base64,
      ext: 'jpg',
      label: 'PDF P.1',
    });
  } catch {
    // Non-blocking background cover caching
  }
}

async function detectFiguresOnPage(pdfPage: pdfjsLib.PDFPageProxy): Promise<NormBox[]> {
  const vp = pdfPage.getViewport({ scale: 1 });
  const pw = Math.max(1, vp.width);
  const ph = Math.max(1, vp.height);
  const vpMat = Array.from(vp.transform);

  // Strategy 1: Raster Image XObject CTM tracking & multi-panel clustering
  const rawImgBoxes: NormBox[] = [];
  try {
    const opList = await pdfPage.getOperatorList();
    const OPS = pdfjsLib.OPS;
    const stack: number[][] = [];
    let ctm = [1, 0, 0, 1, 0, 0];

    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];
      if (fn === OPS.save) {
        stack.push([...ctm]);
      } else if (fn === OPS.restore) {
        ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        ctm = mulAffine(ctm, args as number[]);
      } else if (fn === OPS.paintFormXObjectBegin) {
        stack.push([...ctm]);
        if (Array.isArray(args) && Array.isArray(args[0]) && args[0].length >= 6) {
          ctm = mulAffine(ctm, args[0] as number[]);
        }
      } else if (fn === OPS.paintFormXObjectEnd) {
        ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
      } else if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintInlineImageXObject ||
        fn === OPS.paintImageMaskXObject ||
        fn === OPS.paintImageXObjectRepeat
      ) {
        const full = mulAffine(vpMat, ctm);
        const pts = [
          applyAffine(full, 0, 0),
          applyAffine(full, 1, 0),
          applyAffine(full, 0, 1),
          applyAffine(full, 1, 1),
        ];
        const x1 = Math.max(0, Math.min(1, Math.min(...pts.map((p) => p[0])) / pw));
        const x2 = Math.max(0, Math.min(1, Math.max(...pts.map((p) => p[0])) / pw));
        const y1 = Math.max(0, Math.min(1, Math.min(...pts.map((p) => p[1])) / ph));
        const y2 = Math.max(0, Math.min(1, Math.max(...pts.map((p) => p[1])) / ph));
        const bw = x2 - x1;
        const bh = y2 - y1;
        // Filter tiny icons, publisher header badges, extreme rules, or full-page scan wrappers
        if (bw < 0.1 || bh < 0.06) continue;
        if (bw > 0.96 && bh > 0.94) continue;
        if (y2 < 0.085 && bh < 0.09) continue;
        if (bw / Math.max(0.001, bh) > 9.5 || bh / Math.max(0.001, bw) > 8.5) continue;
        rawImgBoxes.push({ x1, y1, x2, y2 });
      }
    }
  } catch {
    // Ignore operator-list errors on malformed PDFs
  }

  // Merge adjacent/overlapping raster panels into unified multi-panel figures
  const clusters: NormBox[] = rawImgBoxes.map((b) => ({ ...b }));
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        const a = clusters[i];
        const b = clusters[j];
        const gapX = Math.max(0, Math.max(a.x1 - b.x2, b.x1 - a.x2));
        const gapY = Math.max(0, Math.max(a.y1 - b.y2, b.y1 - a.y2));
        if (gapX <= 0.055 && gapY <= 0.06) {
          clusters[i] = {
            x1: Math.min(a.x1, b.x1),
            y1: Math.min(a.y1, b.y1),
            x2: Math.max(a.x2, b.x2),
            y2: Math.max(a.y2, b.y2),
          };
          clusters.splice(j, 1);
          merged = true;
          break;
        }
      }
      if (merged) break;
    }
  }

  // Keep only substantial scientific figure clusters
  const validClusters: NormBox[] = clusters
    .filter((c) => c.x2 - c.x1 >= 0.25 && c.y2 - c.y1 >= 0.14 && (c.x2 - c.x1) * (c.y2 - c.y1) >= 0.055)
    .map((c) => ({
      x1: Math.max(0.02, c.x1 - 0.028),
      y1: Math.max(0.02, c.y1 - 0.022),
      x2: Math.min(0.98, c.x2 + 0.028),
      y2: Math.min(0.98, c.y2 + 0.022),
    }));

  // Strategy 2: Caption-anchored label matching & pure-vector figure detection
  try {
    const tc = await pdfPage.getTextContent();
    interface TextLine {
      y: number;
      yBottom: number;
      x1: number;
      x2: number;
      text: string;
    }
    const lineBuckets: TextLine[] = [];
    for (const rawItem of tc.items as Array<{ str?: string; transform?: number[]; width?: number; height?: number }>) {
      const str = (rawItem.str || '').trim();
      if (!str || !Array.isArray(rawItem.transform) || rawItem.transform.length < 6) continue;
      const [vx, vy] = applyAffine(vpMat, rawItem.transform[4], rawItem.transform[5]);
      const hPx = Math.abs(rawItem.height || rawItem.transform[3] || 9);
      const wPx = Math.abs(rawItem.width || str.length * 4.5);
      const ny = Math.max(0, Math.min(1, (vy - hPx) / ph));
      const nyBot = Math.max(0, Math.min(1, vy / ph));
      const nx1 = Math.max(0, Math.min(1, vx / pw));
      const nx2 = Math.max(0, Math.min(1, (vx + wPx) / pw));

      const bucket = lineBuckets.find((l) => Math.abs(l.y - ny) < 0.0085 && Math.abs(l.x1 - nx1) < 0.45);
      if (bucket) {
        bucket.x1 = Math.min(bucket.x1, nx1);
        bucket.x2 = Math.max(bucket.x2, nx2);
        bucket.yBottom = Math.max(bucket.yBottom, nyBot);
        bucket.text = `${bucket.text} ${str}`.trim();
      } else {
        lineBuckets.push({ y: ny, yBottom: nyBot, x1: nx1, x2: nx2, text: str });
      }
    }
    lineBuckets.sort((a, b) => a.y - b.y || a.x1 - b.x1);

    const captionRegex = /^(Fig\.?|Figure|Scheme|Chart)\s*(\d+[a-z]?)\s*[|.:—–-]/i;
    for (let li = 0; li < lineBuckets.length; li++) {
      const ln = lineBuckets[li];
      const m = ln.text.match(captionRegex);
      if (!m) continue;
      const figLabel = `${m[1].replace(/\.?$/, '.')} ${m[2]}`.replace(/^Figure\./i, 'Figure');
      const nextLn = lineBuckets[li + 1];
      const captionRaw =
        nextLn && nextLn.y - ln.yBottom < 0.022 && Math.abs(nextLn.x1 - ln.x1) < 0.08
          ? `${ln.text} ${nextLn.text}`
          : ln.text;
      const cleanCap = captionRaw.replace(captionRegex, '').trim().slice(0, 110);

      // Caption-first full multi-panel figure region (unioned with any overlapping raster panels above it!)
      const capFullWidth = ln.x2 - ln.x1 > 0.42 || (ln.x1 < 0.16 && ln.x2 > 0.55);
      let figX1 = capFullWidth ? 0.045 : Math.max(0.03, ln.x1 - 0.02);
      let figX2 = capFullWidth ? 0.955 : Math.min(0.97, Math.max(ln.x2 + 0.04, ln.x1 + 0.44));
      let figY1 = 0.075;
      for (let prev = li - 1; prev >= 0; prev--) {
        const pl = lineBuckets[prev];
        if (pl.yBottom >= ln.y - 0.02) continue;
        // Stop at regular body-text prose line above the graphic region
        const overlapsX = pl.x2 > figX1 + 0.05 && pl.x1 < figX2 - 0.05;
        const looksLikeProse =
          pl.text.length >= 48 &&
          pl.x2 - pl.x1 >= 0.34 &&
          /[a-z]{4,}\s+[a-z]{3,}\s+[a-z]{3,}/i.test(pl.text);
        if (overlapsX && looksLikeProse) {
          figY1 = Math.min(ln.y - 0.04, pl.yBottom + 0.01);
          break;
        }
      }
      const figY2 = Math.max(figY1 + 0.05, ln.y - 0.008);

      // Union with any raster sub-panels lying inside/above this caption so mixed vector+raster Nature/Joule figures stay 100% intact!
      const matchedRasters = validClusters.filter(
        (c) => c.y2 <= ln.y + 0.05 && c.y1 >= figY1 - 0.06 && c.x2 >= figX1 && c.x1 <= figX2,
      );
      if (matchedRasters.length > 0) {
        for (const r of matchedRasters) {
          figX1 = Math.min(figX1, r.x1);
          figY1 = Math.min(figY1, r.y1);
          figX2 = Math.max(figX2, r.x2);
        }
        // Remove partial sub-panel clusters now subsumed by the complete caption-anchored figure
        for (const r of matchedRasters) {
          const rIdx = validClusters.indexOf(r);
          if (rIdx >= 0) validClusters.splice(rIdx, 1);
        }
      }

      if (figY2 - figY1 >= 0.17 && figX2 - figX1 >= 0.3) {
        validClusters.push({
          x1: figX1,
          y1: figY1,
          x2: figX2,
          y2: figY2,
          label: figLabel,
          caption: cleanCap,
        });
      }
    }
  } catch {
    // Ignore caption parsing errors
  }

  // Sort: captioned real figures first, then largest visual area; de-overlap
  validClusters.sort((a, b) => {
    const capDiff = (b.label ? 1 : 0) - (a.label ? 1 : 0);
    if (capDiff !== 0) return capDiff;
    return (b.x2 - b.x1) * (b.y2 - b.y1) - (a.x2 - a.x1) * (a.y2 - a.y1);
  });

  const picked: NormBox[] = [];
  for (const cand of validClusters) {
    const overlapsPicked = picked.some((p) => {
      const ix = Math.max(0, Math.min(p.x2, cand.x2) - Math.max(p.x1, cand.x1));
      const iy = Math.max(0, Math.min(p.y2, cand.y2) - Math.max(p.y1, cand.y1));
      const inter = ix * iy;
      const area = Math.max(0.001, (cand.x2 - cand.x1) * (cand.y2 - cand.y1));
      return inter / area > 0.35;
    });
    if (!overlapsPicked) picked.push(cand);
    if (picked.length >= 2) break;
  }
  return picked;
}

async function streamPdfBytesSilent(binaryToken: string, totalBytes: number): Promise<Uint8Array> {
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  const CHUNK = 512 * 1024;
  while (offset < totalBytes) {
    const chunk = await callToolJson<{ base64: string; bytesRead: number; eof: boolean }>('reader_load_chunk', {
      binaryToken,
      offset,
      length: CHUNK,
    });
    if (chunk.bytesRead <= 0) break;
    const bytes = base64ToUint8Array(chunk.base64);
    out.set(bytes, offset);
    offset += bytes.length;
    if (chunk.eof) break;
  }
  return offset === totalBytes ? out : out.subarray(0, offset);
}

async function extractPdfPageTextClean(targetDoc: pdfjsLib.PDFDocumentProxy, pageNum: number): Promise<string> {
  try {
    const page = await targetDoc.getPage(pageNum);
    const tc = await page.getTextContent();
    const raw = (tc.items as Array<{ str?: string; hasEOL?: boolean }>)
      .map((it) => (it.str || '') + (it.hasEOL ? '\n' : ' '))
      .join('');
    return quickCleanPdfText(raw);
  } catch {
    return '';
  }
}

async function extractPdfDigest(targetDoc: pdfjsLib.PDFDocumentProxy): Promise<{
  title?: string;
  abstract?: string;
  snippet?: string;
  doi?: string;
  year?: string;
}> {
  let metaTitle = '';
  try {
    const meta = await targetDoc.getMetadata();
    const info = (meta?.info || {}) as Record<string, unknown>;
    const rawT = typeof info.Title === 'string' ? info.Title.replace(/\s+/g, ' ').trim() : '';
    if (
      rawT.length >= 12 &&
      rawT.length <= 240 &&
      !/^(untitled|microsoft word|powerpoint|document|slide|page|arxiv|doi|http)/i.test(rawT) &&
      !/\.pdf$/i.test(rawT)
    ) {
      metaTitle = rawT;
    }
  } catch {
    // ignore metadata errors
  }

  const p1Text = await extractPdfPageTextClean(targetDoc, 1);
  const p2Text = targetDoc.numPages >= 2 ? await extractPdfPageTextClean(targetDoc, 2) : '';
  const leadText = `${p1Text}\n${p2Text}`.trim();

  // Extract DOI
  const doiMatch = leadText.match(/\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)\b/);
  const doi = doiMatch ? doiMatch[1].replace(/[.,;)\]]+$/, '') : undefined;

  // Extract publication year from P.1 header/footer/copyright
  const yearMatch = p1Text.match(/\b(20(?:0[0-9]|1[0-9]|2[0-9]))\b/);
  const year = yearMatch ? yearMatch[1] : undefined;

  // Extract Abstract / Summary paragraph cleanly
  let abstract = '';
  const absMatch = leadText.match(
    /(?:^|\n|\s)(?:ABSTRACT|Abstract|SUMMARY|Summary|摘\s*要)\s*[:：.\-—]?\s*([\s\S]{90,1400}?)(?=\n?\s*(?:Keywords?|KEYWORDS?|Index Terms|Introduction|INTRODUCTION|1\.\s+Introduction|1\s+Introduction|Main|MAIN|关键词|引\s*言)\b|$)/,
  );
  if (absMatch && absMatch[1]) {
    abstract = absMatch[1].replace(/\s+/g, ' ').trim().slice(0, 1100);
  } else {
    // Nature / Science / Joule papers often place an unlabelled bold abstract right on Page 1
    const cleanP1 = p1Text.replace(/\s+/g, ' ').trim();
    const sentences = cleanP1
      .split(/(?<=[.!?。！？])\s+/)
      .map((s) => s.trim())
      .filter(
        (s) =>
          s.length >= 45 &&
          !/^(received|accepted|published|correspondence|©|copyright|check for updates|nature |joule |science |vol\.|article|open access|http|doi:)/i.test(
            s,
          ),
      );
    if (sentences.length > 0) {
      abstract = sentences.slice(0, 4).join(' ').slice(0, 1000);
    }
  }

  // Extract Conclusion / Discussion / Key Results excerpt
  let snippet = '';
  const tailPages: number[] = [];
  if (targetDoc.numPages >= 3) {
    const startTail = Math.max(2, targetDoc.numPages - 3);
    for (let pg = targetDoc.numPages; pg >= startTail; pg--) tailPages.push(pg);
  }
  for (const pg of tailPages) {
    const t = await extractPdfPageTextClean(targetDoc, pg);
    const concMatch = t.match(
      /(?:^|\n|\s)(?:\d+\.?\s*)?(?:Conclusions?|CONCLUSIONS?|Discussion|DISCUSSION|Summary|SUMMARY|结\s*论|总\s*结)\s*[:：.\-—]?\s*([\s\S]{80,1200}?)(?=\n?\s*(?:Acknowledgements?|ACKNOWLEDGMENTS?|References|REFERENCES|Methods|METHODS|Author Contributions|Data Availability|Competing Interests|致\s*谢|参考文献)\b|$)/,
    );
    if (concMatch && concMatch[1]) {
      snippet = concMatch[1].replace(/\s+/g, ' ').trim().slice(0, 1200);
      break;
    }
  }
  if (!snippet && p2Text) {
    const cleanP2 = p2Text.replace(/\s+/g, ' ').trim();
    if (cleanP2.length >= 80) {
      snippet = cleanP2.slice(0, 950);
    }
  }

  return {
    title: metaTitle || undefined,
    abstract: abstract || undefined,
    snippet: snippet || undefined,
    doi,
    year,
  };
}

async function extractVisualsForStudioPapers(
  selectedPapers: StudioPaperSummary[],
  onStatus: (msg: string) => void,
  opts: { extractDigestOnlyIfMissing?: boolean } = {},
): Promise<void> {
  for (const [idx, paper] of selectedPapers.entries()) {
    const needCover = !paper.hasCoverVisual;
    const needFigures = !opts.extractDigestOnlyIfMissing && (paper.figureCount ?? 0) === 0;
    const needDigest = Boolean(paper.sourcePath && !paper.abstract && !paper.referenceExcerpt);
    if (!needCover && !needFigures && !needDigest) continue;
    if (!paper.sourcePath) continue;

    onStatus(`正在提取文献 [${idx + 1}/${selectedPapers.length}] 真实首页、摘要与原文图表…`);

    let tempTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    let targetDoc: pdfjsLib.PDFDocumentProxy | null = null;

    try {
      if (currentDoc?.docId === paper.docId && pdfDoc) {
        targetDoc = pdfDoc;
      } else {
        const prep = await callToolJson<{ docId: string; binaryToken: string; totalBytes: number }>(
          'reader_prepare_pdf_stream',
          { path: paper.sourcePath },
        );
        const bytes = await streamPdfBytesSilent(prep.binaryToken, prep.totalBytes);
        tempTask = pdfjsLib.getDocument({
          data: bytes,
          cMapUrl: 'cMapUrl/',
          cMapPacked: true,
          standardFontDataUrl: 'standardFontDataUrl/',
          // @ts-expect-error PDF.js v6 custom binary data factory
          CMapReaderFactory: McpBinaryDataFactory,
          StandardFontDataFactory: McpBinaryDataFactory,
        });
        targetDoc = await tempTask.promise;
      }

      if (!targetDoc) continue;

      // 0. Auto-extract PDF Title / Abstract / Conclusion / DOI / Year for reference PDFs lacking Zotero abstract
      if (needDigest) {
        try {
          const digest = await extractPdfDigest(targetDoc);
          if (digest.abstract || digest.snippet || digest.title || digest.doi || digest.year) {
            await callToolJson('reader_studio_update_reference', {
              docId: paper.docId,
              sourcePath: paper.sourcePath,
              fileName: paper.fileName,
              zoteroItemKey: paper.zoteroItemKey || null,
              extractedTitle: digest.title || null,
              extractedAbstract: digest.abstract || null,
              extractedSnippet: digest.snippet || null,
              extractedDoi: digest.doi || null,
              extractedYear: digest.year || null,
            });
            if (digest.abstract && !paper.abstract) paper.abstract = digest.abstract;
            if (digest.snippet && !paper.referenceExcerpt) paper.referenceExcerpt = digest.snippet;
            if (digest.doi && !paper.doi) paper.doi = digest.doi;
            if (digest.year && !paper.year) paper.year = digest.year;
            if (digest.title && paper.title === paper.fileName.replace(/\.pdf$/i, '')) {
              paper.title = digest.title;
            }
          }
        } catch {
          // non-fatal digest fallback
        }
      }

      // 1. Real PDF Page 1 Cover
      if (needCover) {
        const p1 = await targetDoc.getPage(1);
        const baseVp = p1.getViewport({ scale: 1 });
        const coverScale = Math.min(2.0, 1180 / Math.max(1, Math.max(baseVp.width, baseVp.height)));
        const vp1 = p1.getViewport({ scale: coverScale });
        const c1 = document.createElement('canvas');
        c1.width = Math.max(1, Math.floor(vp1.width));
        c1.height = Math.max(1, Math.floor(vp1.height));
        const ctx1 = c1.getContext('2d');
        if (ctx1) {
          ctx1.fillStyle = '#ffffff';
          ctx1.fillRect(0, 0, c1.width, c1.height);
          await p1.render({ canvas: c1, canvasContext: ctx1, viewport: vp1 }).promise;
          const enc = encodeCanvasJpeg(c1, 1180, 0.9);
          if (enc) {
            await callToolJson('reader_save_paper_visuals', {
              docId: paper.docId,
              sourcePath: paper.sourcePath,
              kind: 'cover',
              pageNum: 1,
              width: enc.width,
              height: enc.height,
              base64: enc.base64,
              ext: 'jpg',
              label: 'PDF P.1',
            });
            paper.hasCoverVisual = true;
            capturedCoverDocIds.add(paper.docId);
          }
        }
      }

      // 2. Real Original Scientific Figures (scan main-text pages 2..7 + highlighted pages so Fig. 1 / Fig. 2 are always found!)
      if (needFigures) {
        const hlPages = Array.from(new Set(paper.highlights.map((h) => h.pageNum).filter((n) => n >= 2)));
        const candidatePages = Array.from(
          new Set([...hlPages, 3, 4, 2, 5, 6, 7].filter((n) => n >= 1 && n <= targetDoc!.numPages)),
        ).slice(0, 7);

        let savedFigs = 0;
        for (const pgNum of candidatePages) {
          if (savedFigs >= 3) break;
          const pdfPage = await targetDoc.getPage(pgNum);
          const figBoxes = await detectFiguresOnPage(pdfPage);
          if (figBoxes.length === 0) continue;

          // Render this page at crisp 2.0× resolution for vector-sharp axes & labels
          const baseVp = pdfPage.getViewport({ scale: 1 });
          const hiScale = Math.min(2.2, 1680 / Math.max(1, Math.max(baseVp.width, baseVp.height)));
          const hiVp = pdfPage.getViewport({ scale: hiScale });
          const pgCanvas = document.createElement('canvas');
          pgCanvas.width = Math.max(1, Math.floor(hiVp.width));
          pgCanvas.height = Math.max(1, Math.floor(hiVp.height));
          const pctx = pgCanvas.getContext('2d');
          if (!pctx) continue;
          pctx.fillStyle = '#ffffff';
          pctx.fillRect(0, 0, pgCanvas.width, pgCanvas.height);
          await pdfPage.render({ canvas: pgCanvas, canvasContext: pctx, viewport: hiVp }).promise;

          for (const [fIdx, box] of figBoxes.entries()) {
            if (savedFigs >= 3) break;
            const cropped = cropAndTrimCanvas(pgCanvas, box, 12);
            if (!cropped) continue;
            const enc = encodeCanvasJpeg(cropped, 1400, 0.92);
            if (!enc) continue;
            await callToolJson('reader_save_paper_visuals', {
              docId: paper.docId,
              sourcePath: paper.sourcePath,
              kind: 'figure',
              pageNum: pgNum,
              width: enc.width,
              height: enc.height,
              base64: enc.base64,
              ext: 'jpg',
              label: box.label || `P.${pgNum} 原文实图`,
              caption: box.caption || undefined,
              index: fIdx,
              replaceFigures: savedFigs === 0,
            });
            savedFigs += 1;
          }
        }
        paper.figureCount = savedFigs;
      }
    } catch (err) {
      console.warn('[pdf-translator] extractVisuals skipped for paper:', paper.fileName, err);
    } finally {
      if (tempTask) {
        try {
          await tempTask.destroy();
        } catch {
          // ignore
        }
      }
    }
  }
}

async function runStudioGenerate(): Promise<void> {
  if (studioGenerating) return;
  const papersPayload = collectStudioSelectionPayload();
  if (papersPayload.length === 0) {
    showToast('请至少勾选 1 篇文献（或点击上方从 Zotero / 桌面添加参考文献）');
    switchStudioTab('papers');
    return;
  }

  studioGenerating = true;
  studioBtnGenerate.disabled = true;
  studioBtnAskChatAi.disabled = true;

  try {
    const mode = studioOutputMode.value as ReportOutputMode;
    const selectedSummaries = studioPapers.filter((p) =>
      papersPayload.some((sel) => sel.docId === p.docId),
    );
    const needAnyDigest = selectedSummaries.some((p) => p.sourcePath && !p.abstract && !p.referenceExcerpt);
    if ((studioIncludeVisuals.checked && (mode === 'both' || mode === 'ppt')) || needAnyDigest) {
      await extractVisualsForStudioPapers(
        selectedSummaries,
        (msg) => {
          studioBtnGenerate.textContent = msg;
        },
        { extractDigestOnlyIfMissing: !(studioIncludeVisuals.checked && (mode === 'both' || mode === 'ppt')) },
      );
    }

    studioBtnGenerate.textContent = studioUseLlm.checked ? '正在大模型提炼并排版…' : '正在生成 PPT 与笔记…';

    const res = await callToolJson<StudioGenerateResult>('reader_studio_generate', {
      papers: papersPayload,
      extraPaths: openTabs.map((t) => t.path),
      reportTitle: studioTitleInput.value.trim() || undefined,
      subtitle: studioSubtitleInput.value.trim() || undefined,
      presenter: studioPresenterInput.value.trim() || undefined,
      dateStr: studioDateInput.value.trim() || undefined,
      theme: studioTheme,
      language: studioLanguage.value as ReportLanguage,
      outputMode: mode,
      includeZoteroAnnotations: studioIncludeZotero.checked,
      includeOriginalVisuals: studioIncludeVisuals.checked,
      colors: Array.from(studioActiveColors),
      useLlmSynthesis: studioUseLlm.checked && studioHasLlm,
      saveStrategy: studioSaveStrategy.value as 'quick' | 'dialog',
    });

    if (res.cancelled) {
      showToast('已取消保存');
      return;
    }

    renderStudioResult(res);
    showToast(res.pptPath ? `已生成 ${res.slideCount || ''} 页组会 PPT 与结构化笔记！` : '已生成多文献结构化笔记！', 3800);
  } catch (err) {
    showToast(`生成失败：${err instanceof Error ? err.message : String(err)}`, 4800);
  } finally {
    studioGenerating = false;
    updateStudioCountersAndTitle();
  }
}

async function sendStudioToChatAi(): Promise<void> {
  const chosenPapers = studioPapers
    .filter((p) => isStudioPaperIncludedInRun(p))
    .map((p) => ({
      paper: p,
      hls: getSelectedHighlightsForPaper(p),
      isRefOnly: isStudioPaperReferenceOnly(p),
    }))
    .filter((x) => x.hls.length > 0 || x.isRefOnly);
  if (chosenPapers.length === 0) {
    showToast('请先勾选至少 1 篇文献（或点击上方从 Zotero / 桌面添加参考文献）');
    return;
  }

  // Pre-extract real PDF Page 1 + original figures + reference PDF digest so AI-generated PPT is rich & visual!
  const needAnyDigest = chosenPapers.some((x) => x.paper.sourcePath && !x.paper.abstract && !x.paper.referenceExcerpt);
  if ((studioIncludeVisuals.checked && studioOutputMode.value !== 'notes') || needAnyDigest) {
    studioBtnAskChatAi.disabled = true;
    const origText = studioBtnAskChatAi.textContent;
    try {
      await extractVisualsForStudioPapers(
        chosenPapers.map((x) => x.paper),
        (msg) => {
          studioBtnAskChatAi.textContent = msg;
        },
        { extractDigestOnlyIfMissing: !(studioIncludeVisuals.checked && studioOutputMode.value !== 'notes') },
      );
    } finally {
      studioBtnAskChatAi.textContent = origText;
      studioBtnAskChatAi.disabled = false;
    }
  }

  const themeLabels: Record<PptThemeId, string> = {
    norman_editorial: '学术青墨 · Norman 风 (norman_editorial)',
    academic_navy: '经典墨蓝 (academic_navy)',
    nature_teal: 'Nature 期刊青 (nature_teal)',
    minimal_slate: '瑞士极简 (minimal_slate)',
    dark_tech: '暗场报告厅 (dark_tech)',
  };
  const langLabel =
    studioLanguage.value === 'en'
      ? 'en (全英文)'
      : studioLanguage.value === 'bilingual'
        ? 'bilingual (中英双语对照)'
        : 'zh (中文精炼)';
  const modeLabel = studioOutputMode.value;

  const paperBlocks = chosenPapers.map(({ paper: p, hls, isRefOnly }, idx) => {
    const headerTag = isRefOnly ? '[参考补充文献] ' : '';
    const baseLines = [
      `### 文献 [${idx + 1}] ${headerTag}${p.title}`,
      `- docId: ${p.docId}${p.zoteroItemKey ? ` | Zotero Key: ${p.zoteroItemKey}` : ''}${p.sourcePath ? ` | path: ${p.sourcePath}` : ''}`,
      `- 作者/年份/期刊：${[p.authorShort, p.year, p.publication].filter(Boolean).join(' · ') || '—'}${p.doi ? ` | DOI: ${p.doi}` : ''}`,
      p.referenceRoleNote ? `- 参考定位说明：${p.referenceRoleNote}` : null,
    ].filter((x): x is string => Boolean(x));

    if (isRefOnly) {
      if (p.abstract) baseLines.push(`- 文献摘要：${p.abstract.slice(0, 850)}`);
      if (p.zoteroNoteSnippet) baseLines.push(`- Zotero 笔记：${p.zoteroNoteSnippet.slice(0, 500)}`);
      if (p.referenceExcerpt) baseLines.push(`- PDF 正文要点摘录：${p.referenceExcerpt.slice(0, 850)}`);
      return baseLines.join('\n');
    }

    const hlText = hls
      .map(
        (h, hi) =>
          `  ${hi + 1}. [P.${h.pageNum} · ${STUDIO_COLOR_LABEL[h.color]}]\n     原文：${h.cleanedText}\n     译文：${h.translatedText || '—'}${h.comment ? `\n     个人批注：${h.comment}` : ''}`,
      )
      .join('\n');
    baseLines.push(`- 选中重点（${hls.length} 条）：`, hlText);
    return baseLines.join('\n');
  });

  const prompt = [
    '[多文献组会PPT与笔记]',
    `请根据以下我选择的 ${chosenPapers.length} 篇文献（包含精读划重点与补充参考文献），深度提炼核心创新点、跨文献横向对比矩阵与组会讨论问题，然后调用 translator_generate_meeting_ppt（传入 docIds 与你提炼好的 customPlan 和结构化笔记）直接为我生成可编辑组会汇报 PPT (.pptx) 与结构化精读笔记 (.md)：`,
    '',
    `- 汇报标题：${studioTitleInput.value.trim() || '多篇文献精读组会汇报'}`,
    studioSubtitleInput.value.trim() ? `- 副标题：${studioSubtitleInput.value.trim()}` : null,
    studioPresenterInput.value.trim() ? `- 汇报人：${studioPresenterInput.value.trim()}` : null,
    `- 配色主题：${themeLabels[studioTheme]}`,
    `- 语言风格：${langLabel}`,
    `- 导出模式：${modeLabel}`,
    '',
    ...paperBlocks,
  ]
    .filter((x) => x !== null)
    .join('\n');

  const caps = app.getHostCapabilities();
  canSendMessage = Boolean(caps?.message);
  if (!canSendMessage) {
    await copyText(prompt, '已复制多文献汇总提示词，直接粘贴到当前 AI 对话框即可深度制作 PPT');
    return;
  }

  await app.sendMessage({ role: 'user', content: [{ type: 'text', text: prompt }] });
  studioBackdrop.classList.add('hidden');
  showToast('已将多篇文献与参考资料发给对话 AI，正在为你深度策划并制作组会 PPT！', 4000);
}

// ---------------------------------------------------------------------------
// Settings Modal
// ---------------------------------------------------------------------------
function openSettingsModal(): void {
  clearLlmKeyFlag = false;
  clearDeeplKeyFlag = false;
  clearZoteroKeyFlag = false;

  setEngine.value = settings.engine;
  setTargetLang.value = settings.targetLang;
  setAutoTranslate.checked = settings.selectActionMode === 'auto_translate';
  setCleanPdf.checked = settings.cleanPdfLineBreaks;
  setProxyMode.value = settings.proxyMode;
  setCustomProxy.value = settings.customProxyUrl;
  setDetectedProxy.textContent = settings.detectedSystemProxy
    ? `(已检测系统代理：${settings.detectedSystemProxy})`
    : '(未检测到系统代理)';

  setLlmBase.value = settings.llmBaseUrl;
  setLlmModel.value = settings.llmModel;
  setLlmKey.value = '';
  setLlmKeyStatus.textContent = settings.hasLlmApiKey ? `(已配置：${settings.llmApiKeyMasked})` : '(未配置)';
  setLlmPrompt.value = settings.llmSystemPrompt;

  setDeeplKey.value = '';
  setDeeplKeyStatus.textContent = settings.hasDeeplApiKey ? `(已配置：${settings.deeplApiKeyMasked})` : '(未配置)';

  setZoteroDir.value = settings.zoteroDataDir;
  setZoteroWriteMode.value = settings.zoteroWriteMode;
  setZoteroUid.value = settings.zoteroUserId;
  setZoteroKey.value = '';
  setZoteroKeyStatus.textContent = settings.hasZoteroApiKey ? `(已配置：${settings.zoteroApiKeyMasked})` : '(未配置)';
  setZoteroAnn.checked = settings.zoteroAlsoCreatePdfAnnotation;

  if (zoteroStatus) {
    setZoteroInfo.textContent = zoteroStatus.available
      ? `✅ 本地库：${zoteroStatus.dataDir}（${zoteroStatus.totalItems} 篇文献 / ${zoteroStatus.totalPdfs} 篇含 PDF · Zotero 桌面端${zoteroStatus.desktopRunning ? '正在运行' : '未运行'} · Web API ${zoteroStatus.webApiConfigured ? '已配置' : '未配置'}）`
      : `⚠️ 未检测到本地库：${zoteroStatus.error || zoteroStatus.sqlitePath}`;
  }

  setTestOutput.classList.add('hidden');
  settingsBackdrop.classList.remove('hidden');
}

async function saveSettingsFromModal(closeAfter = true): Promise<void> {
  const payload: Record<string, unknown> = {
    engine: setEngine.value,
    targetLang: setTargetLang.value,
    selectActionMode: setAutoTranslate.checked ? 'auto_translate' : 'menu',
    autoTranslateOnSelect: setAutoTranslate.checked,
    cleanPdfLineBreaks: setCleanPdf.checked,
    proxyMode: setProxyMode.value,
    customProxyUrl: setCustomProxy.value.trim(),
    llmBaseUrl: setLlmBase.value.trim(),
    llmModel: setLlmModel.value.trim(),
    llmSystemPrompt: setLlmPrompt.value.trim(),
    zoteroDataDir: setZoteroDir.value.trim(),
    zoteroWriteMode: setZoteroWriteMode.value,
    zoteroUserId: setZoteroUid.value.trim(),
    zoteroAlsoCreatePdfAnnotation: setZoteroAnn.checked,
  };
  if (clearLlmKeyFlag) payload.clearLlmApiKey = true;
  else if (setLlmKey.value.trim()) payload.llmApiKey = setLlmKey.value.trim();

  if (clearDeeplKeyFlag) payload.clearDeeplApiKey = true;
  else if (setDeeplKey.value.trim()) payload.deeplApiKey = setDeeplKey.value.trim();

  if (clearZoteroKeyFlag) payload.clearZoteroApiKey = true;
  else if (setZoteroKey.value.trim()) payload.zoteroApiKey = setZoteroKey.value.trim();

  const res = await callToolJson<{
    settings: PublicTranslatorSettings;
    zoteroStatus: ZoteroStatus;
    localPdfs?: LocalQuickPdfEntry[];
  }>('reader_save_settings', payload);
  settings = res.settings;
  zoteroStatus = res.zoteroStatus;
  if (Array.isArray(res.localPdfs)) localPdfs = res.localPdfs;
  updateTopbarAndRibbon();
  if (closeAfter) {
    settingsBackdrop.classList.add('hidden');
    showToast('设置已保存');
  }
}

// ---------------------------------------------------------------------------
// First-Run & Re-Link Local Connection Wizard (Zotero + Desktop/Local Folders)
// ---------------------------------------------------------------------------
let onbValidateTimer: number | null = null;

async function validateOnboardingZoteroDir(): Promise<void> {
  if (!onbZoteroEnable.checked) {
    onbZoteroStatus.className = 'onb-status-line';
    onbZoteroStatus.textContent = '已取消勾选：暂不读取本地 Zotero 文献库（之后可随时在设置中开启）。';
    return;
  }
  const dir = onbZoteroDir.value.trim();
  if (!dir) {
    onbZoteroStatus.className = 'onb-status-line warn';
    onbZoteroStatus.textContent = '请选择或粘贴包含 zotero.sqlite 的 Zotero 数据目录。';
    return;
  }
  try {
    const res = await callToolJson<{ valid: boolean; dir: string; sqlitePath: string }>(
      'reader_validate_zotero_dir',
      { dir },
    );
    if (res.valid) {
      onbZoteroStatus.className = 'onb-status-line ok';
      onbZoteroStatus.textContent = `✓ 已在本机检测到 zotero.sqlite（${res.dir}）`;
    } else {
      onbZoteroStatus.className = 'onb-status-line warn';
      onbZoteroStatus.textContent = `未在该目录找到 zotero.sqlite，请点击「选择目录」指向你的 Zotero 数据目录。`;
    }
  } catch {
    onbZoteroStatus.className = 'onb-status-line';
    onbZoteroStatus.textContent = '请确认该目录包含 zotero.sqlite 文件。';
  }
}

function openOnboardingModal(): void {
  const defaultZDir = settings.zoteroDataDir?.trim() || settings.detectedZoteroDir || '';
  onbZoteroDir.value = defaultZDir;
  onbZoteroEnable.checked = settings.onboardingCompleted
    ? Boolean(settings.zoteroConnected)
    : Boolean(settings.detectedZoteroExists);
  onbDesktopEnable.checked = settings.onboardingCompleted ? Boolean(settings.desktopScanEnabled) : true;
  onbCustomDir.value = settings.customLocalDir || '';

  if (settings.detectedDesktopDirs && settings.detectedDesktopDirs.length > 0) {
    onbDesktopHint.textContent = `快速列出本机桌面与下载中的 PDF（检测到：${settings.detectedDesktopDirs.slice(0, 2).join('、')}）。`;
  } else {
    onbDesktopHint.textContent = '快速列出你本机桌面与下载目录中的 PDF 文献，方便一键打开或导入 PPT 工坊。';
  }

  onboardingBackdrop.classList.remove('hidden');
  void validateOnboardingZoteroDir();
}

async function saveOnboardingChoice(skipAll = false): Promise<void> {
  onbBtnSave.disabled = true;
  onbBtnSkip.disabled = true;
  try {
    const zoteroConnected = skipAll ? false : onbZoteroEnable.checked;
    const desktopScanEnabled = skipAll ? false : onbDesktopEnable.checked;
    const zoteroDataDir = skipAll ? settings.zoteroDataDir || '' : onbZoteroDir.value.trim();
    const customLocalDir = skipAll ? '' : onbCustomDir.value.trim();

    const res = await callToolJson<{
      settings: PublicTranslatorSettings;
      zoteroStatus: ZoteroStatus;
      localPdfs?: LocalQuickPdfEntry[];
    }>('reader_save_settings', {
      onboardingCompleted: true,
      zoteroConnected,
      desktopScanEnabled,
      zoteroDataDir,
      customLocalDir,
    });

    settings = res.settings;
    zoteroStatus = res.zoteroStatus;
    if (Array.isArray(res.localPdfs)) localPdfs = res.localPdfs;
    onboardingBackdrop.classList.add('hidden');
    updateTopbarAndRibbon();
    await refreshZoteroLibrary();
    if (!currentDoc) renderWelcomeLists();

    if (skipAll) {
      showToast('已跳过自动连接，你随时可通过拖拽打开 PDF 或在设置中连接 Zotero');
    } else {
      const linked: string[] = [];
      if (zoteroConnected && zoteroStatus.available) linked.push(`Zotero (${zoteroStatus.totalItems} 篇)`);
      if (desktopScanEnabled || customLocalDir) linked.push(`本地目录 (${localPdfs.length} 篇 PDF)`);
      showToast(linked.length > 0 ? `已连接：${linked.join(' · ')}` : '本地连接设置已保存', 3600);
    }
  } catch (err) {
    showToast(`保存连接设置失败：${err instanceof Error ? err.message : String(err)}`, 4200);
  } finally {
    onbBtnSave.disabled = false;
    onbBtnSkip.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// File Picker, Web File Input, Path Paste & Global Drag-and-Drop PDF Import
// ---------------------------------------------------------------------------
async function pickLocalPdfs(): Promise<void> {
  if (pickingInFlight) {
    showToast('系统文件选择窗口已打开，请在桌面任务栏查看，或点击「打开 ▾ → 网页文件选择器」', 3500);
    return;
  }
  pickingInFlight = true;
  openMenu.classList.add('hidden');
  btnOpenPdf.classList.add('active');
  try {
    const res = await callToolJson<{
      paths: string[];
      skipped?: string[];
      cancelled?: boolean;
      error?: string | null;
    }>('reader_pick_pdf');

    if (res.error) {
      showToast(`系统选择器不可用（${res.error}），已切换为网页文件选择器`, 4000);
      triggerWebFileInput();
      return;
    }

    if (res.skipped && res.skipped.length > 0) {
      showToast(`部分文件已跳过：${res.skipped[0]}`, 4200);
    }

    if (res.paths && res.paths.length > 0) {
      for (const p of res.paths.slice(1)) {
        upsertTab(p, p.split(/[\\/]/).pop() || 'PDF', false, 0);
      }
      await openPdf({ path: res.paths[0] });
    }
  } catch (err) {
    showToast(`打开系统文件选择器失败，已切换网页导入：${err instanceof Error ? err.message : String(err)}`, 4200);
    triggerWebFileInput();
  } finally {
    pickingInFlight = false;
    btnOpenPdf.classList.remove('active');
  }
}

function triggerWebFileInput(): void {
  openMenu.classList.add('hidden');
  hiddenFileInput.value = '';
  hiddenFileInput.click();
}

function extractPathsFromText(raw: string): string[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  const results: string[] = [];
  for (let line of lines) {
    if (
      (line.startsWith('"') && line.endsWith('"')) ||
      (line.startsWith("'") && line.endsWith("'"))
    ) {
      line = line.slice(1, -1).trim();
    }
    if (line.toLowerCase().endsWith('.pdf')) {
      results.push(line);
    }
  }
  return results;
}

async function openPastedPaths(raw: string): Promise<boolean> {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const candidates = extractPathsFromText(trimmed);
  const pathsToOpen = candidates.length > 0 ? candidates : [trimmed];
  openMenu.classList.add('hidden');
  for (const p of pathsToOpen.slice(1)) {
    upsertTab(p, p.split(/[\\/]/).pop() || 'PDF', false, 0);
  }
  await openPdf({ path: pathsToOpen[0] });
  return true;
}

async function uploadPdfFilesToPaths(
  files: FileList | File[],
  onProgress?: (label: string, pct: number) => void,
): Promise<string[]> {
  const pdfs = Array.from(files).filter(
    (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf',
  );
  if (pdfs.length === 0) {
    showToast('请选择或拖入 .pdf 格式的文献文件');
    return [];
  }

  // Fast-path: if Electron webview exposes real local file.path, use directly with zero upload!
  const directPaths: string[] = [];
  const uploadQueue: File[] = [];
  for (const file of pdfs) {
    const nativePath = (file as File & { path?: string }).path;
    if (typeof nativePath === 'string' && nativePath.trim().toLowerCase().endsWith('.pdf')) {
      directPaths.push(nativePath.trim());
    } else {
      uploadQueue.push(file);
    }
  }

  const resolvedPaths: string[] = [...directPaths];
  if (uploadQueue.length > 0) {
    const CHUNK_SIZE = 420 * 1024;
    for (const [fileIdx, file] of uploadQueue.entries()) {
      const labelPrefix = uploadQueue.length > 1 ? `[${fileIdx + 1}/${uploadQueue.length}] ` : '';
      onProgress?.(`${labelPrefix}正在读取 ${file.name}…`, 5);
      const buf = new Uint8Array(await file.arrayBuffer());
      if (buf.length === 0) {
        throw new Error(`文件为空：${file.name}`);
      }
      const totalChunks = Math.max(1, Math.ceil(buf.length / CHUNK_SIZE));
      let uploadId: string | undefined;
      for (let i = 0; i < totalChunks; i++) {
        const pct = Math.min(99, Math.round(((i + 0.5) / totalChunks) * 100));
        onProgress?.(`${labelPrefix}正在导入 ${file.name}… ${pct}%`, pct);
        const slice = buf.subarray(i * CHUNK_SIZE, Math.min(buf.length, (i + 1) * CHUNK_SIZE));
        const res = await callToolJson<{ done: boolean; uploadId: string; path?: string }>(
          'reader_upload_pdf',
          {
            uploadId,
            fileName: file.name,
            chunkBase64: uint8ArrayToBase64(slice),
            chunkIndex: i,
            totalChunks,
          },
        );
        uploadId = res.uploadId;
        if (res.done && res.path) resolvedPaths.push(res.path);
      }
    }
  }
  return resolvedPaths;
}

async function importLocalFiles(files: FileList | File[]): Promise<void> {
  const pdfs = Array.from(files).filter(
    (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf',
  );
  if (pdfs.length === 0) {
    showToast('请选择或拖入 .pdf 格式的文献文件');
    return;
  }

  const hasUpload = pdfs.some((file) => {
    const nativePath = (file as File & { path?: string }).path;
    return !(typeof nativePath === 'string' && nativePath.trim().toLowerCase().endsWith('.pdf'));
  });
  const hadDocBefore = Boolean(currentDoc);

  if (hasUpload) {
    welcomeView.classList.add('hidden');
    pagesContainer.classList.add('hidden');
    loadingView.classList.remove('hidden');
  }

  let resolvedPaths: string[] = [];
  try {
    resolvedPaths = await uploadPdfFilesToPaths(pdfs, (label, pct) => setLoadingProgress(label, pct));
  } catch (err) {
    loadingView.classList.add('hidden');
    if (hadDocBefore) {
      pagesContainer.classList.remove('hidden');
    } else {
      showWelcomeView();
    }
    showToast(`导入 PDF 失败：${err instanceof Error ? err.message : String(err)}`, 4500);
    return;
  }

  if (resolvedPaths.length > 0) {
    for (const p of resolvedPaths.slice(1)) {
      upsertTab(p, p.split(/[\\/]/).pop() || 'PDF', false, 0);
    }
    await openPdf({ path: resolvedPaths[0] });
  } else {
    loadingView.classList.add('hidden');
    if (hadDocBefore) pagesContainer.classList.remove('hidden');
    else showWelcomeView();
  }
}

function hasExternalDragFiles(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  const types = Array.from(dt.types || []);
  return types.includes('Files') || types.includes('text/uri-list');
}

// ---------------------------------------------------------------------------
// Event Listeners
// ---------------------------------------------------------------------------
function bindEvents(): void {
  btnZoteroDrawer.addEventListener('click', () => toggleZoteroDrawer());
  btnZoteroClose.addEventListener('click', () => toggleZoteroDrawer(false));
  drawerBackdrop.addEventListener('click', () => toggleZoteroDrawer(false));
  btnZoteroRefresh.addEventListener('click', () => void refreshZoteroLibrary(true));
  btnWelcomeZotero.addEventListener('click', () => toggleZoteroDrawer(true));
  btnWelcomeSeeAll.addEventListener('click', () => toggleZoteroDrawer(true));

  // Local / Desktop PDF Import bindings
  btnOpenPdf.addEventListener('click', () => void pickLocalPdfs());
  btnWelcomeOpen.addEventListener('click', () => void pickLocalPdfs());
  btnWelcomeWebOpen.addEventListener('click', () => triggerWebFileInput());
  btnTabAdd.addEventListener('click', () => void pickLocalPdfs());
  btnTabsCloseAll.addEventListener('click', () => void closeAllTabs());

  btnOpenMenu.addEventListener('click', (e) => {
    e.stopPropagation();
    prefsMenu.classList.add('hidden');
    const opening = openMenu.classList.contains('hidden');
    if (opening) {
      if (activeOpenMenuTab === 'local') renderOpenMenuLocalList();
      else renderOpenMenuRecentList();
      void refreshContextAndLocalDocs(true);
    }
    openMenu.classList.toggle('hidden', !opening);
  });
  openMenuTabs.querySelectorAll<HTMLButtonElement>('.menu-tab').forEach((tabBtn) => {
    tabBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      switchOpenMenuTab(tabBtn.dataset.openTab === 'recent' ? 'recent' : 'local');
    });
  });
  menuActNativePick.addEventListener('click', () => void pickLocalPdfs());
  menuActWebPick.addEventListener('click', () => triggerWebFileInput());
  menuRefreshLocal.addEventListener('click', () => void refreshContextAndLocalDocs(false, true));
  btnWelcomeRefreshLocal.addEventListener('click', () => void refreshContextAndLocalDocs(false, true));

  welcomeLocalScopes.querySelectorAll<HTMLButtonElement>('.scope-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      const next = (pill.dataset.localScope || 'all') as LocalFolderScope;
      welcomeLocalScope = next;
      renderWelcomeLists();
    });
  });
  welcomeLocalFilter.addEventListener('input', () => {
    welcomeLocalQuery = welcomeLocalFilter.value;
    renderWelcomeLists();
  });

  studioLocalScopes.querySelectorAll<HTMLButtonElement>('.scope-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      const next = (pill.dataset.studioLocalScope || 'all') as LocalFolderScope;
      studioLocalScope = next;
      renderStudioLocalPickerList();
    });
  });
  studioLocalFilter.addEventListener('input', () => {
    studioLocalQuery = studioLocalFilter.value;
    renderStudioLocalPickerList();
  });

  const maybeSilentRefreshLocal = () => {
    if (!connected) return;
    if (Date.now() - lastLocalAutoRefreshAt < 3000) return;
    const onWelcomeLocal = !currentDoc && activeWelcomeTab === 'local';
    const studioLocalOpen = !studioBackdrop.classList.contains('hidden') && studioRefPickerOpen && studioRefSource === 'local';
    if (onWelcomeLocal || studioLocalOpen || !openMenu.classList.contains('hidden')) {
      void refreshContextAndLocalDocs(true, false);
    }
  };
  window.addEventListener('focus', maybeSilentRefreshLocal);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') maybeSilentRefreshLocal();
  });

  document.querySelectorAll<HTMLButtonElement>('#welcome-hub-panel [data-welcome-tab]').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      const tab = tabBtn.dataset.welcomeTab as 'local' | 'zotero' | 'recent' | 'context';
      switchWelcomeTab(tab, true);
      if (tab === 'local') void refreshContextAndLocalDocs(true, false);
    });
  });

  menuPathGo.addEventListener('click', async () => {
    if (await openPastedPaths(menuPathInput.value)) menuPathInput.value = '';
  });
  menuPathInput.addEventListener('keydown', async (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (await openPastedPaths(menuPathInput.value)) menuPathInput.value = '';
    }
  });
  btnWelcomePathOpen.addEventListener('click', async () => {
    if (await openPastedPaths(welcomePathInput.value)) welcomePathInput.value = '';
  });
  welcomePathInput.addEventListener('keydown', async (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (await openPastedPaths(welcomePathInput.value)) welcomePathInput.value = '';
    }
  });

  hiddenFileInput.addEventListener('change', () => {
    if (hiddenFileInput.files?.length) {
      void importLocalFiles(hiddenFileInput.files);
    }
  });

  // Consolidated Reading Preferences & Settings Popover
  btnPrefsMenu.addEventListener('click', (e) => {
    e.stopPropagation();
    openMenu.classList.add('hidden');
    prefsMenu.classList.toggle('hidden');
  });
  prefsSelectMode.querySelectorAll<HTMLButtonElement>('.seg-pill').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const nextMode = btn.dataset.selectMode === 'auto_translate' ? 'auto_translate' : 'menu';
      if (settings.selectActionMode === nextMode) return;
      const res = await callToolJson<{ settings: PublicTranslatorSettings }>('reader_save_settings', {
        selectActionMode: nextMode,
        autoTranslateOnSelect: nextMode === 'auto_translate',
      });
      settings = res.settings;
      updateTopbarAndRibbon();
      showToast(
        nextMode === 'auto_translate'
          ? '已切换为「划词即译」：松开鼠标直接翻译'
          : '已切换为「划词选单」：弹出翻译 / 高亮 / 问 AI 选单',
      );
    });
  });
  prefsReadingTheme.querySelectorAll<HTMLButtonElement>('.seg-pill').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const next = (btn.dataset.rtheme || 'original') as ReadingTheme;
      settings.readingTheme = next;
      applyReadingTheme(next);
      try {
        const res = await callToolJson<{ settings: PublicTranslatorSettings }>('reader_save_settings', {
          readingTheme: next,
        });
        settings = res.settings;
      } catch {
        // ignore persistence hiccup
      }
    });
  });
  prefsActFind.addEventListener('click', () => {
    prefsMenu.classList.add('hidden');
    openQuickFindBar();
  });
  prefsActExpand.addEventListener('click', async () => {
    prefsMenu.classList.add('hidden');
    try {
      await app.requestDisplayMode({ mode: 'fullscreen' });
    } catch {
      showToast('请在宿主面板右上角点击展开按钮切换到侧栏/全屏视图');
    }
  });
  prefsActWebPopout.addEventListener('click', async () => {
    prefsMenu.classList.add('hidden');
    try {
      const res = await callToolJson<{ ok: boolean; url: string }>('reader_open_web_companion', {
        path: currentDoc?.sourcePath || null,
        page: currentPageNum || 1,
      });
      if (res.url) showToast('已在默认浏览器打开独立阅读窗口');
    } catch (err) {
      showToast(`打开浏览器窗口失败：${err instanceof Error ? err.message : String(err)}`);
    }
  });

  btnPrevPage.addEventListener('click', () => scrollToPage(currentPageNum - 1));
  btnNextPage.addEventListener('click', () => scrollToPage(currentPageNum + 1));
  pageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const num = parseInt(pageInput.value, 10);
      if (Number.isFinite(num)) scrollToPage(num);
      pageInput.blur();
    }
  });

  const applyZoom = (next: number) => {
    const prevScrollRange = Math.max(1, viewport.scrollHeight - viewport.clientHeight);
    const ratio = viewport.scrollTop / prevScrollRange;
    zoomFactor = Math.max(0.5, Math.min(2.6, Number(next.toFixed(2))));
    applyPageDimensions();
    const nextScrollRange = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
    viewport.scrollTop = Math.round(ratio * nextScrollRange);
    if (pages[currentPageNum - 1]) void renderPage(pages[currentPageNum - 1]);
    if (pages[currentPageNum]) void renderPage(pages[currentPageNum]);
    if (pages[currentPageNum - 2]) void renderPage(pages[currentPageNum - 2]);
  };
  btnZoomOut.addEventListener('click', () => applyZoom(zoomFactor - 0.15));
  btnZoomIn.addEventListener('click', () => applyZoom(zoomFactor + 0.15));
  btnZoomFit.addEventListener('click', () => applyZoom(1.0));

  // Smooth Ctrl+Wheel zoom inside PDF viewport
  viewport.addEventListener(
    'wheel',
    (e) => {
      if (!currentDoc || (!e.ctrlKey && !e.metaKey)) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.1 : -0.1;
      applyZoom(zoomFactor + delta);
    },
    { passive: false },
  );

  btnRibbonStaged.addEventListener('click', () => void clearStagedContexts());

  btnInspector.addEventListener('click', () => {
    const opening = inspectorDrawer.classList.contains('hidden');
    if (opening) openInspectorTab('highlights');
    else {
      inspectorDrawer.classList.add('hidden');
      btnInspector.classList.remove('active');
    }
  });
  btnInspectorClose.addEventListener('click', () => {
    inspectorDrawer.classList.add('hidden');
    btnInspector.classList.remove('active');
  });

  document.querySelectorAll<HTMLButtonElement>('.insp-tab').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      openInspectorTab(tabBtn.dataset.tab as 'highlights' | 'zotero' | 'outline');
    });
  });

  // Ribbon quick actions
  ribbonTitle.addEventListener('click', () => {
    if (currentZoteroItem) openInspectorTab('zotero');
  });
  btnRibbonZoteroOpen.addEventListener('click', () => {
    if (!currentZoteroItem) return;
    void callToolJson('reader_zotero_open_desktop', {
      itemKey: currentZoteroItem.key,
      attachmentKey: currentZoteroItem.pdfAttachment?.key,
      page: currentPageNum,
    })
      .then(() => showToast('已在 Zotero 桌面端打开当前页'))
      .catch((e) => showToast(e instanceof Error ? e.message : String(e)));
  });
  btnRibbonSync.addEventListener('click', () => void syncHighlightsToZotero());
  btnRibbonSearch.addEventListener('click', () => openQuickFindBar());

  // Floating Quick Find Bar events
  findBarInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void runQuickFind(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      closeQuickFindBar();
    }
  });
  findBarPrev.addEventListener('click', () => void runQuickFind(-1));
  findBarNext.addEventListener('click', () => void runQuickFind(1));
  findBarAll.addEventListener('click', () => {
    const q = findBarInput.value.trim();
    openInspectorTab('outline');
    pdfSearchInput.value = q;
    if (q) void runPdfFullTextSearch();
    else pdfSearchInput.focus();
  });
  findBarClose.addEventListener('click', closeQuickFindBar);

  // Zotero drawer search, sort & filters
  zoteroSearchInput.addEventListener('input', () => {
    if (zoteroSearchTimer !== null) window.clearTimeout(zoteroSearchTimer);
    zoteroSearchTimer = window.setTimeout(() => void refreshZoteroLibrary(), 180);
  });
  zoteroPdfOnly.addEventListener('change', () => void refreshZoteroLibrary());
  zoteroSortSelect.addEventListener('change', () => {
    zoteroSortMode = zoteroSortSelect.value as 'recent' | 'year' | 'title';
    renderZoteroDrawer();
  });
  btnToggleCols.addEventListener('click', () => {
    colsCollapsed = !colsCollapsed;
    renderZoteroDrawer();
  });

  // Highlights filter bar
  hlFilterInput.addEventListener('input', () => {
    hlFilterText = hlFilterInput.value;
    renderHighlightsTab();
  });
  hlFilterColors.querySelectorAll<HTMLButtonElement>('.filter-dot').forEach((dot) => {
    dot.addEventListener('click', () => {
      hlFilterColor = (dot.dataset.filterColor || 'all') as 'all' | HighlightColor;
      hlFilterColors.querySelectorAll('.filter-dot').forEach((d) => d.classList.toggle('active', d === dot));
      renderHighlightsTab();
    });
  });

  // PDF text search
  btnPdfSearchGo.addEventListener('click', () => void runPdfFullTextSearch());
  pdfSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void runPdfFullTextSearch();
  });

  // Inspector batch actions
  btnSyncAllZotero.addEventListener('click', () => void syncHighlightsToZotero());
  btnInspExportMenu.addEventListener('click', (e) => {
    e.stopPropagation();
    inspExportMenu.classList.toggle('hidden');
  });
  btnStudio.addEventListener('click', () => openStudioModal());
  btnWelcomeStudio.addEventListener('click', () => openStudioModal());

  // Multi-Paper Group Meeting PPT & Structured Notes Studio Modal Events
  btnStudioClose.addEventListener('click', () => studioBackdrop.classList.add('hidden'));
  btnStudioCancel.addEventListener('click', () => studioBackdrop.classList.add('hidden'));
  btnStudioRefresh.addEventListener('click', () => void refreshStudioData(false, true));
  studioBtnReset.addEventListener('click', () => void resetStudioSessionAction());
  studioBtnClearAllHl.addEventListener('click', (e) => {
    e.stopPropagation();
    handleTwoStepConfirm(studioBtnClearAllHl, '再次点击确认清空全部划线', async () => {
      studioFilterMenu.classList.add('hidden');
      await clearAllDocHighlights();
    });
  });
  studioBackdrop.addEventListener('click', (e) => {
    if (e.target === studioBackdrop) studioBackdrop.classList.add('hidden');
  });
  studioBackdrop.querySelectorAll<HTMLButtonElement>('.studio-tab').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      switchStudioTab(tabBtn.dataset.studioTab as 'papers' | 'config' | 'result');
    });
  });
  studioSelAll.addEventListener('click', () => {
    studioExcludedHlIds.clear();
    for (const p of studioPapers) {
      if (p.isHistoricalOnly && !studioShowHistorical) continue;
      studioSelectedDocIds.add(p.docId);
    }
    renderStudioPapersList();
  });
  studioSelOpen.addEventListener('click', () => {
    studioFilterMenu.classList.add('hidden');
    const openKeys = new Set(openTabs.map((t) => normalizePathKey(t.path)));
    studioSelectedDocIds.clear();
    studioExcludedHlIds.clear();
    for (const p of studioPapers) {
      if (openKeys.has(normalizePathKey(p.sourcePath))) {
        studioSelectedDocIds.add(p.docId);
      }
    }
    renderStudioPapersList();
    if (studioSelectedDocIds.size === 0) {
      showToast('当前打开的标签页中尚无已保存的高亮重点');
    }
  });
  studioSelNone.addEventListener('click', () => {
    studioSelectedDocIds.clear();
    renderStudioPapersList();
  });
  studioBtnFilter.addEventListener('click', (e) => {
    e.stopPropagation();
    studioFilterMenu.classList.toggle('hidden');
  });
  studioIncludeZotero.addEventListener('change', () => {
    updateStudioFilterDot();
    void refreshStudioData(false);
  });

  // Unified Add Reference Papers Picker (Segmented: Zotero | Desktop & Local)
  studioBtnAddRef.addEventListener('click', () => setStudioRefPickerOpen(!studioRefPickerOpen));
  studioRefPickerClose.addEventListener('click', () => setStudioRefPickerOpen(false));
  studioBtnAddZotero.addEventListener('click', () => setStudioRefSource('zotero'));
  studioBtnAddLocal.addEventListener('click', () => setStudioRefSource('local'));

  studioZSearch.addEventListener('input', () => {
    if (studioZoteroSearchTimer !== null) window.clearTimeout(studioZoteroSearchTimer);
    studioZoteroSearchTimer = window.setTimeout(() => void refreshStudioZoteroPicker(), 180);
  });
  studioZCollection.addEventListener('change', () => void refreshStudioZoteroPicker());
  studioZPdfOnly.addEventListener('change', () => void refreshStudioZoteroPicker());
  studioZConfirm.addEventListener('click', async () => {
    const keys = Array.from(studioZoteroPendingKeys);
    if (keys.length === 0) return;
    studioZoteroPendingKeys.clear();
    updateStudioZConfirmBtn();
    await addReferencesToStudio({ zoteroKeys: keys, addedFrom: 'zotero' });
  });

  studioLocalRefresh.addEventListener('click', () => void refreshStudioLocalQuickList(false));
  studioLocalNativePick.addEventListener('click', () => void pickLocalPdfsForStudio());
  studioLocalWebPick.addEventListener('click', () => {
    studioFileInput.value = '';
    studioFileInput.click();
  });
  studioFileInput.addEventListener('change', () => {
    if (studioFileInput.files?.length) {
      void addLocalFilesToStudio(studioFileInput.files);
    }
  });
  const submitStudioLocalPath = async () => {
    const raw = studioLocalPathInput.value.trim();
    if (!raw) return;
    const candidates = extractPathsFromText(raw);
    const list = candidates.length > 0 ? candidates : [raw];
    studioLocalPathInput.value = '';
    await addReferencesToStudio({ paths: list, addedFrom: 'local' });
  };
  studioLocalPathAdd.addEventListener('click', () => void submitStudioLocalPath());
  studioLocalPathInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void submitStudioLocalPath();
    }
  });
  studioColorFilters.querySelectorAll<HTMLButtonElement>('.studio-color-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const col = chip.dataset.studioColor as HighlightColor;
      if (studioActiveColors.has(col)) {
        if (studioActiveColors.size === 1) {
          showToast('请至少保留 1 种高亮颜色');
          return;
        }
        studioActiveColors.delete(col);
        chip.classList.remove('active');
      } else {
        studioActiveColors.add(col);
        chip.classList.add('active');
      }
      updateStudioFilterDot();
      renderStudioPapersList();
    });
  });
  studioTitleInput.addEventListener('input', () => {
    studioTitleTouched = true;
  });
  studioOutputMode.addEventListener('change', () => updateStudioCountersAndTitle());
  studioThemeGrid.querySelectorAll<HTMLButtonElement>('.studio-theme-card').forEach((card) => {
    card.addEventListener('click', () => {
      studioTheme = (card.dataset.themeId || 'norman_editorial') as PptThemeId;
      studioThemeGrid.querySelectorAll('.studio-theme-card').forEach((c) => c.classList.toggle('active', c === card));
    });
  });
  studioOpenSettingsLink.addEventListener('click', () => {
    studioBackdrop.classList.add('hidden');
    openSettingsModal();
  });
  studioBtnGenerate.addEventListener('click', () => void runStudioGenerate());
  studioBtnAskChatAi.addEventListener('click', () => void sendStudioToChatAi());

  studioBtnOpenPpt.addEventListener('click', async () => {
    if (!studioLastResult?.pptPath) return;
    try {
      await callToolJson('reader_open_local_path', { path: studioLastResult.pptPath, revealInFolder: false });
      showToast('已调用系统默认演示软件打开 PPT');
    } catch (err) {
      showToast(`打开失败：${err instanceof Error ? err.message : String(err)}`);
    }
  });
  studioBtnRevealDir.addEventListener('click', async () => {
    const p = studioLastResult?.pptPath || studioLastResult?.notesPath;
    if (!p) return;
    try {
      await callToolJson('reader_open_local_path', { path: p, revealInFolder: true });
    } catch (err) {
      showToast(`打开文件夹失败：${err instanceof Error ? err.message : String(err)}`);
    }
  });
  studioBtnCopyMd.addEventListener('click', () => {
    if (studioLastResult?.notesMarkdown) {
      void copyText(studioLastResult.notesMarkdown, '已复制完整多文献结构化笔记 (Markdown)');
    }
  });
  studioBtnSendResultAi.addEventListener('click', async () => {
    if (!studioLastResult || !canSendMessage) return;
    const msg = [
      '我刚通过文献划词翻译工坊生成了以下组会文献汇报产物，请帮我审阅内容质量、提出组会汇报演讲建议，或预览/精修这份 PPT：',
      studioLastResult.pptPath ? `- PPTX 路径：${studioLastResult.pptPath}` : null,
      studioLastResult.notesPath ? `- 结构化笔记路径：${studioLastResult.notesPath}` : null,
    ]
      .filter(Boolean)
      .join('\n');
    await app.sendMessage({ role: 'user', content: [{ type: 'text', text: msg }] });
    studioBackdrop.classList.add('hidden');
    showToast('已发送到对话 AI 审阅');
  });
  btnCopyRichNotes.addEventListener('click', () => {
    inspExportMenu.classList.add('hidden');
    void copyHighlightsRichForZotero();
  });
  btnHlRefresh.addEventListener('click', () => {
    inspExportMenu.classList.add('hidden');
    void refreshHighlightsAndContext();
  });
  btnHlClearDoc.addEventListener('click', (e) => {
    e.stopPropagation();
    handleTwoStepConfirm(btnHlClearDoc, '再次点击确认清空本篇划线', async () => {
      inspExportMenu.classList.add('hidden');
      await clearCurrentDocHighlights();
    });
  });
  btnHlClearAll.addEventListener('click', (e) => {
    e.stopPropagation();
    handleTwoStepConfirm(btnHlClearAll, '再次点击确认清空全部划线', async () => {
      inspExportMenu.classList.add('hidden');
      await clearAllDocHighlights();
    });
  });

  // Zotero Sync Guidance Modal events
  zoteroGuideClose.addEventListener('click', () => zoteroGuideBackdrop.classList.add('hidden'));
  zoteroGuideBackdrop.addEventListener('click', (e) => {
    if (e.target === zoteroGuideBackdrop) zoteroGuideBackdrop.classList.add('hidden');
  });
  zoteroGuideCopyRich.addEventListener('click', async () => {
    await copyHighlightsRichForZotero(pendingZoteroSyncIds);
    zoteroGuideBackdrop.classList.add('hidden');
  });
  zoteroGuideOpenSettings.addEventListener('click', () => {
    zoteroGuideBackdrop.classList.add('hidden');
    openSettingsModal();
    window.requestAnimationFrame(() => {
      setZoteroSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setZoteroUid.focus();
    });
  });
  zoteroGuideRetry.addEventListener('click', async () => {
    zoteroGuideBackdrop.classList.add('hidden');
    await syncHighlightsToZotero(pendingZoteroSyncIds);
  });
  btnExportMd.addEventListener('click', async () => {
    inspExportMenu.classList.add('hidden');
    if (!currentDoc) return;
    if (highlights.length === 0) {
      showToast('当前没有保存的高亮译文可导出');
      return;
    }
    try {
      const res = await callToolJson<{ cancelled: boolean; savedPath?: string }>(
        'reader_export_markdown',
        {
          docId: currentDoc.docId,
          sourcePath: currentDoc.sourcePath,
          zoteroItemKey: currentZoteroItem?.key,
        },
      );
      if (!res.cancelled && res.savedPath) {
        showToast(`已导出 Markdown：${res.savedPath}`);
      }
    } catch (err) {
      showToast(`导出失败：${err instanceof Error ? err.message : String(err)}`);
    }
  });
  btnAiSummarizeNotes.addEventListener('click', async () => {
    if (!canSendMessage) {
      showToast('当前独立视图无对话窗口，请在聊天侧边栏中使用 AI 联动');
      return;
    }
    if (!currentDoc || highlights.length === 0) {
      showToast('请先划词高亮保存至少 1 条译文笔记');
      return;
    }
    const title = currentZoteroItem?.title || currentDoc.fileName;
    const sorted = [...highlights].sort((a, b) => a.pageNum - b.pageNum);
    const body = sorted
      .map(
        (h, i) =>
          `${i + 1}. [P.${h.pageNum}]\n原文：${h.cleanedText}\n译文：${h.translatedText}${h.comment ? `\n批注：${h.comment}` : ''}`,
      )
      .join('\n\n');
    const prompt = `[文献划词翻译汇总]\n文献：${title}${currentZoteroItem ? ` (Zotero Key: ${currentZoteroItem.key}, DOI: ${currentZoteroItem.doi || '—'})` : ''}\n\n以下是我精读这篇论文时保存的 ${sorted.length} 条划词摘录与译文，请帮我提炼核心创新点、关键机制/实验数据，并整理成结构化精读笔记：\n\n${body}`;
    await app.sendMessage({ role: 'user', content: [{ type: 'text', text: prompt }] });
    showToast('已发送全部划词笔记给对话 AI 整理');
  });

  // Mouse-up text selection listener across PDF viewport!
  document.addEventListener('mouseup', (e) => {
    document.querySelectorAll('.textLayer.selecting').forEach((el) => el.classList.remove('selecting'));
    const target = e.target as HTMLElement | null;
    if (
      target?.closest('#translate-popover') ||
      target?.closest('#ask-ai-popover') ||
      target?.closest('#selection-bar') ||
      target?.closest('#settings-backdrop') ||
      target?.closest('#studio-backdrop') ||
      target?.closest('#zotero-guide-backdrop') ||
      target?.closest('#zotero-drawer') ||
      target?.closest('#inspector-drawer') ||
      target?.closest('#topbar')
    ) {
      return;
    }

    window.setTimeout(() => {
      const captured = captureCurrentPdfSelection();
      if (!captured) {
        hideSelectionBar();
        return;
      }
      if (settings.selectActionMode === 'auto_translate') {
        showSelectionPopover(captured, true);
      } else {
        activeSelection = captured;
        showSelectionBar(captured);
      }
    }, 30);
  });

  // Floating Selection Choice Bar buttons (prevent mousedown from clearing PDF blue selection)
  selectionBar.addEventListener('mousedown', (e) => e.preventDefault());
  selBtnTranslate.addEventListener('click', (e) => {
    e.stopPropagation();
    if (activeSelection) {
      showSelectionPopover(activeSelection, true);
    }
  });
  selBtnHighlight.addEventListener('click', (e) => {
    e.stopPropagation();
    if (activeSelection) {
      void quickHighlightSelection(activeSelection);
    }
  });
  selBtnAskAi.addEventListener('click', (e) => {
    e.stopPropagation();
    if (activeSelection) {
      openAskAiPopover(activeSelection);
    }
  });
  selBtnQuote.addEventListener('click', (e) => {
    e.stopPropagation();
    hideSelectionBar();
    void stageSelectionIntoChatContext(undefined, false);
  });
  selBtnCopy.addEventListener('click', (e) => {
    e.stopPropagation();
    hideSelectionBar();
    if (activeSelection) {
      const cleaned = activeSelection.cleanedText || quickCleanPdfText(activeSelection.originalText);
      void copyText(cleaned, '已复制修复断行后的原文');
    }
  });

  // Ask-AI Popover events (single click fills, double click sends immediately!)
  askAiClose.addEventListener('click', closeAskAiPopover);
  askAiClearStaged.addEventListener('click', () => void clearStagedContexts());
  askAiPopover.querySelectorAll<HTMLButtonElement>('.ask-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      askAiInput.value = chip.dataset.q || '';
      askAiInput.focus();
    });
    chip.addEventListener('dblclick', () => {
      askAiInput.value = chip.dataset.q || '';
      void sendAskAiQuestion();
    });
  });
  askAiInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void sendAskAiQuestion();
    }
  });
  askAiBtnSend.addEventListener('click', () => void sendAskAiQuestion());
  askAiBtnContext.addEventListener('click', async () => {
    const includeTrans = !askAiIncludeTransRow.classList.contains('hidden') && askAiIncludeTrans.checked;
    await stageSelectionIntoChatContext(askAiInput.value.trim() || undefined, includeTrans);
    closeAskAiPopover();
  });
  askAiBtnSwitchTrans.addEventListener('click', () => {
    if (activeSelection) {
      const hasTrans = Boolean(activeSelection.translatedText?.trim());
      showSelectionPopover(activeSelection, !hasTrans);
    }
  });

  // Close popover & dropdowns on outside mousedown
  document.addEventListener('mousedown', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target?.closest('.dropdown-wrap')) {
      closeAllDropdowns();
    }
    if (!target?.closest('#selection-bar')) {
      hideSelectionBar();
    }
    if (
      !askAiPopover.classList.contains('hidden') &&
      !target?.closest('#ask-ai-popover') &&
      !target?.closest('#selection-bar')
    ) {
      closeAskAiPopover();
    }
    if (
      !translatePopover.classList.contains('hidden') &&
      !popoverPinned &&
      !target?.closest('#translate-popover') &&
      !target?.closest('#zotero-guide-backdrop') &&
      !target?.closest('.hl-rect')
    ) {
      closeTranslatePopover(false);
    }
  });

  // Popover controls
  popLangSelect.addEventListener('change', () => void executePopoverTranslate(false));
  popEngineSelect.addEventListener('change', () => void executePopoverTranslate(false));
  popCleanToggle.addEventListener('click', () => {
    popCleanEnabled = !popCleanEnabled;
    popCleanToggle.classList.toggle('active', popCleanEnabled);
    void executePopoverTranslate(false);
  });
  popRetranslate.addEventListener('click', () => void executePopoverTranslate(true));
  popPin.addEventListener('click', () => {
    popoverPinned = !popoverPinned;
    popPin.classList.toggle('pinned', popoverPinned);
  });
  popClose.addEventListener('click', () => closeTranslatePopover(true));
  popBtnCopyOrig.addEventListener('click', () => {
    const orig = activeSelection?.cleanedText || popSourceFull.textContent?.trim() || '';
    if (orig) void copyText(orig, '已复制清洗后的原文');
  });

  popBtnQuickTrans.addEventListener('click', () => {
    void executePopoverTranslate(false);
  });

  translatePopover.querySelectorAll<HTMLButtonElement>('.color-dot').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeHighlightColor = btn.dataset.color as HighlightColor;
      syncColorDots();
      if (activeSelection?.editingHighlightId) {
        void saveCurrentPopoverAsHighlight().then((saved) => {
          if (saved) showToast('已更新高亮颜色');
        });
      }
    });
  });

  popBtnNote.addEventListener('click', () => {
    popNoteRow.classList.toggle('hidden');
    if (!popNoteRow.classList.contains('hidden')) popNoteInput.focus();
  });

  popBtnCopy.addEventListener('click', () => {
    const t = popTranslation.textContent?.trim() || activeSelection?.translatedText || activeSelection?.cleanedText || '';
    if (t) void copyText(t, activeSelection?.translatedText ? '已复制译文' : '已复制原文');
  });

  popBtnHighlight.addEventListener('click', async () => {
    const saved = await saveCurrentPopoverAsHighlight();
    if (saved) {
      showToast(saved.translatedText ? '已高亮并保存译文' : '已高亮标记');
    }
  });

  popBtnDelHl.addEventListener('click', () => {
    if (activeSelection?.editingHighlightId) {
      void deleteHighlightById(activeSelection.editingHighlightId);
    }
  });

  popBtnZotero.addEventListener('click', async () => {
    const saved = await saveCurrentPopoverAsHighlight();
    if (saved) {
      await syncHighlightsToZotero([saved.id]);
    }
  });

  popBtnAi.addEventListener('click', () => {
    if (!activeSelection) return;
    // Preserve edited translation text before opening Ask-AI composer
    const edited = popTranslation.textContent?.trim();
    if (edited) activeSelection.translatedText = edited;
    openAskAiPopover(activeSelection);
  });

  popBtnContext.addEventListener('click', async () => {
    if (!activeSelection) return;
    const edited = popTranslation.textContent?.trim();
    if (edited) activeSelection.translatedText = edited;
    await stageSelectionIntoChatContext(undefined, true);
  });

  // Draggable popover headers (Translate & Ask-AI)
  let dragTarget: HTMLElement | null = null;
  let dragOffset: { dx: number; dy: number } | null = null;
  const startDrag = (el: HTMLElement, e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('select, button')) return;
    const rect = el.getBoundingClientRect();
    dragTarget = el;
    dragOffset = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
    e.preventDefault();
  };
  popDragHandle.addEventListener('mousedown', (e) => startDrag(translatePopover, e));
  askAiDragHandle.addEventListener('mousedown', (e) => startDrag(askAiPopover, e));
  window.addEventListener('mousemove', (e) => {
    if (!dragOffset || !dragTarget) return;
    const left = Math.max(4, Math.min(window.innerWidth - 120, e.clientX - dragOffset.dx));
    const top = Math.max(4, Math.min(window.innerHeight - 60, e.clientY - dragOffset.dy));
    dragTarget.style.left = `${left}px`;
    dragTarget.style.top = `${top}px`;
  });
  window.addEventListener('mouseup', () => {
    dragOffset = null;
    dragTarget = null;
  });

  // Settings Modal events
  btnSettings.addEventListener('click', () => {
    prefsMenu.classList.add('hidden');
    openSettingsModal();
  });
  btnSettingsClose.addEventListener('click', () => settingsBackdrop.classList.add('hidden'));
  btnSettingsCancel.addEventListener('click', () => settingsBackdrop.classList.add('hidden'));
  settingsBackdrop.addEventListener('click', (e) => {
    if (e.target === settingsBackdrop) settingsBackdrop.classList.add('hidden');
  });
  btnSettingsSave.addEventListener('click', () => void saveSettingsFromModal(true));

  btnClearLlmKey.addEventListener('click', () => {
    clearLlmKeyFlag = true;
    setLlmKey.value = '';
    setLlmKeyStatus.textContent = '(保存后将清除)';
  });
  btnClearDeeplKey.addEventListener('click', () => {
    clearDeeplKeyFlag = true;
    setDeeplKey.value = '';
    setDeeplKeyStatus.textContent = '(保存后将清除)';
  });
  btnClearZoteroKey.addEventListener('click', () => {
    clearZoteroKeyFlag = true;
    setZoteroKey.value = '';
    setZoteroKeyStatus.textContent = '(保存后将清除)';
  });
  btnOpenOnboarding.addEventListener('click', () => {
    settingsBackdrop.classList.add('hidden');
    openOnboardingModal();
  });

  // First-Run & Re-Link Local Connection Wizard events
  onbBtnClose.addEventListener('click', () => onboardingBackdrop.classList.add('hidden'));
  onboardingBackdrop.addEventListener('click', (e) => {
    if (e.target === onboardingBackdrop) onboardingBackdrop.classList.add('hidden');
  });
  onbZoteroEnable.addEventListener('change', () => void validateOnboardingZoteroDir());
  onbZoteroDir.addEventListener('input', () => {
    if (onbValidateTimer !== null) window.clearTimeout(onbValidateTimer);
    onbValidateTimer = window.setTimeout(() => void validateOnboardingZoteroDir(), 260);
  });
  onbBtnPickZotero.addEventListener('click', async () => {
    onbBtnPickZotero.disabled = true;
    try {
      const res = await callToolJson<{ path: string | null; cancelled: boolean; error?: string | null }>(
        'reader_pick_folder',
        { kind: 'zotero', initialDir: onbZoteroDir.value.trim() || undefined },
      );
      if (res.error) showToast(res.error, 4000);
      else if (res.path) {
        onbZoteroDir.value = res.path;
        onbZoteroEnable.checked = true;
        await validateOnboardingZoteroDir();
      }
    } catch (err) {
      showToast(`打开目录选择器失败：${err instanceof Error ? err.message : String(err)}`, 3800);
    } finally {
      onbBtnPickZotero.disabled = false;
    }
  });
  onbBtnPickCustom.addEventListener('click', async () => {
    onbBtnPickCustom.disabled = true;
    try {
      const res = await callToolJson<{ path: string | null; cancelled: boolean; error?: string | null }>(
        'reader_pick_folder',
        { kind: 'local', initialDir: onbCustomDir.value.trim() || undefined },
      );
      if (res.error) showToast(res.error, 4000);
      else if (res.path) {
        onbCustomDir.value = res.path;
      }
    } catch (err) {
      showToast(`打开目录选择器失败：${err instanceof Error ? err.message : String(err)}`, 3800);
    } finally {
      onbBtnPickCustom.disabled = false;
    }
  });
  onbBtnSkip.addEventListener('click', () => void saveOnboardingChoice(true));
  onbBtnSave.addEventListener('click', () => void saveOnboardingChoice(false));

  // LLM quick presets
  const presets: Record<string, { base: string; model: string }> = {
    deepseek: { base: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    openai: { base: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    siliconflow: { base: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-72B-Instruct' },
    gemini: { base: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash' },
    ollama: { base: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:14b' },
  };
  settingsBackdrop.querySelectorAll<HTMLButtonElement>('.preset-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const p = presets[chip.dataset.preset || ''];
      if (!p) return;
      setEngine.value = 'llm';
      setLlmBase.value = p.base;
      setLlmModel.value = p.model;
      showToast(`已填入 ${chip.textContent} 预设，请补充 API Key 后测试`);
    });
  });

  btnTestEngine.addEventListener('click', async () => {
    setTestOutput.className = 'test-output';
    setTestOutput.textContent = '正在保存配置并测试翻译引擎…';
    setTestOutput.classList.remove('hidden');
    try {
      await saveSettingsFromModal(false);
      const res = await callToolJson<TranslateResult>('reader_test_engine', {
        engine: setEngine.value,
        targetLang: setTargetLang.value,
      });
      setTestOutput.className = 'test-output ok';
      setTestOutput.textContent =
        `✅ 连接成功（引擎：${engineDisplayName(res.engineUsed)} · 耗时 ${res.durationMs}ms）\n` +
        `示例译文：${res.translatedText}${res.fallbackNote ? `\n注：${res.fallbackNote}` : ''}`;
    } catch (err) {
      setTestOutput.className = 'test-output err';
      setTestOutput.textContent = `❌ 测试失败：${err instanceof Error ? err.message : String(err)}`;
    }
  });

  // Global Full-App Drag & Drop PDF (supports Files, Electron file.path, text/uri-list & local path text)
  let dragDepth = 0;
  const dropTitleEl = dropOverlay.querySelector<HTMLElement>('.drop-title');
  const dropSubEl = dropOverlay.querySelector<HTMLElement>('.drop-sub');
  window.addEventListener('dragenter', (e) => {
    if (!hasExternalDragFiles(e.dataTransfer)) return;
    e.preventDefault();
    dragDepth++;
    const inStudio = !studioBackdrop.classList.contains('hidden');
    if (dropTitleEl && dropSubEl) {
      if (inStudio) {
        dropTitleEl.textContent = '松开鼠标添加为组会 PPT 参考文献';
        dropSubEl.textContent = '支持一次拖入多篇桌面 PDF · 自动提取摘要、封面与原图并纳入 PPT 对比';
      } else {
        dropTitleEl.textContent = '松开鼠标导入 PDF 文献';
        dropSubEl.textContent = '支持一次拖入多篇 · 自动匹配本地 Zotero 元数据并开启划词翻译';
      }
    }
    dropOverlay.classList.remove('hidden');
  });
  window.addEventListener('dragover', (e) => {
    if (!hasExternalDragFiles(e.dataTransfer)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', (e) => {
    if (dragDepth === 0) return;
    // Reset if leaving the browser window
    if (e.relatedTarget === null) {
      dragDepth = 0;
      dropOverlay.classList.add('hidden');
      return;
    }
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlay.classList.add('hidden');
  });
  window.addEventListener('drop', (e) => {
    const dt = e.dataTransfer;
    if (!dt) return;
    const hasFiles = dt.files && dt.files.length > 0;
    const uriText = dt.getData('text/uri-list') || '';
    const plainText = dt.getData('text/plain') || '';
    const extractedPaths = extractPathsFromText(uriText || plainText);

    if (hasFiles || extractedPaths.length > 0 || dragDepth > 0) {
      e.preventDefault();
    }
    dragDepth = 0;
    dropOverlay.classList.add('hidden');

    const inStudio = !studioBackdrop.classList.contains('hidden');
    if (inStudio) {
      if (hasFiles) {
        void addLocalFilesToStudio(dt.files);
      } else if (extractedPaths.length > 0) {
        void addReferencesToStudio({ paths: extractedPaths, addedFrom: 'desktop' });
      }
      return;
    }

    if (hasFiles) {
      void importLocalFiles(dt.files);
    } else if (extractedPaths.length > 0) {
      void openPastedPaths(extractedPaths.join('\n'));
    }
  });

  // Paste local PDF path directly on Welcome screen (Ctrl+V)
  window.addEventListener('paste', (e) => {
    if (currentDoc) return;
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || (active as HTMLElement).isContentEditable)) {
      return;
    }
    const text = e.clipboardData?.getData('text/plain')?.trim();
    if (text && extractPathsFromText(text).length > 0) {
      e.preventDefault();
      void openPastedPaths(text);
    }
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement | null;
    const isTyping = Boolean(
      target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable),
    );

    if (e.key === 'Escape') {
      if (!onboardingBackdrop.classList.contains('hidden')) {
        onboardingBackdrop.classList.add('hidden');
        return;
      }
      if (!zoteroGuideBackdrop.classList.contains('hidden')) {
        zoteroGuideBackdrop.classList.add('hidden');
        return;
      }
      if (!studioBackdrop.classList.contains('hidden')) {
        studioBackdrop.classList.add('hidden');
        return;
      }
      if (!settingsBackdrop.classList.contains('hidden')) {
        settingsBackdrop.classList.add('hidden');
        return;
      }
      if (!findBar.classList.contains('hidden')) {
        closeQuickFindBar();
        return;
      }
      if (!zoteroDrawer.classList.contains('hidden')) {
        toggleZoteroDrawer(false);
        return;
      }
      closeTranslatePopover(true);
      closeAskAiPopover();
      hideSelectionBar();
      closeAllDropdowns();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      if (currentDoc) {
        e.preventDefault();
        openQuickFindBar();
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      void pickLocalPdfs();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'w') {
      if (currentDoc) {
        e.preventDefault();
        void closeTab(currentDoc.sourcePath);
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) {
      if (currentDoc) {
        e.preventDefault();
        applyZoom(zoomFactor + 0.15);
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === '-') {
      if (currentDoc) {
        e.preventDefault();
        applyZoom(zoomFactor - 0.15);
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === '0') {
      if (currentDoc) {
        e.preventDefault();
        applyZoom(1.0);
      }
      return;
    }

    if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;

    // Quick single-key shortcuts when floating Selection Choice Bar is open
    if (!selectionBar.classList.contains('hidden') && activeSelection) {
      const k = e.key.toLowerCase();
      if (k === 't') {
        e.preventDefault();
        showSelectionPopover(activeSelection, true);
        return;
      }
      if (k === 'h') {
        e.preventDefault();
        void quickHighlightSelection(activeSelection);
        return;
      }
      if (k === 'a') {
        e.preventDefault();
        openAskAiPopover(activeSelection);
        return;
      }
      if (k === 'q' && canUpdateContext) {
        e.preventDefault();
        hideSelectionBar();
        void stageSelectionIntoChatContext(undefined, false);
        return;
      }
      if (k === 'c') {
        e.preventDefault();
        hideSelectionBar();
        const cleaned = activeSelection.cleanedText || quickCleanPdfText(activeSelection.originalText);
        void copyText(cleaned, '已复制修复断行后的原文');
        return;
      }
    }

    // Global reader navigation shortcuts
    if (e.key.toLowerCase() === 'z' && settingsBackdrop.classList.contains('hidden') && studioBackdrop.classList.contains('hidden')) {
      toggleZoteroDrawer();
    } else if (e.key.toLowerCase() === 'p' && settingsBackdrop.classList.contains('hidden') && studioBackdrop.classList.contains('hidden')) {
      openStudioModal();
    } else if (e.key === '[' && currentDoc) {
      scrollToPage(currentPageNum - 1);
    } else if (e.key === ']' && currentDoc) {
      scrollToPage(currentPageNum + 1);
    }
  });

  // Responsive resize re-fit with scroll ratio preservation
  window.addEventListener('resize', () => {
    if (!currentDoc || pages.length === 0) return;
    if (resizeTimer !== null) window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      const prevRange = Math.max(1, viewport.scrollHeight - viewport.clientHeight);
      const ratio = viewport.scrollTop / prevRange;
      applyPageDimensions();
      viewport.scrollTop = Math.round(ratio * Math.max(0, viewport.scrollHeight - viewport.clientHeight));
      if (pages[currentPageNum - 1]) void renderPage(pages[currentPageNum - 1]);
    }, 180);
  });
}

// ---------------------------------------------------------------------------
// Bootstrap & MCP App Lifecycle
// ---------------------------------------------------------------------------
async function resetToWelcomeHome(): Promise<void> {
  openSequenceId += 1;
  openTabs = [];
  await cleanupCurrentPdf();

  closeAllDropdowns();
  toggleZoteroDrawer(false);
  inspectorDrawer.classList.add('hidden');
  btnInspector.classList.remove('active');
  studioBackdrop.classList.add('hidden');
  settingsBackdrop.classList.add('hidden');
  zoteroGuideBackdrop.classList.add('hidden');
  clearStudioTransientUi();

  welcomeTabUserChosen = false;
  welcomeLocalScope = 'all';
  welcomeLocalQuery = '';
  welcomeLocalFilter.value = '';
  welcomePathInput.value = '';
  viewport.scrollTop = 0;

  if (stagedContextBlocks.length > 0) {
    stagedContextBlocks = [];
    updateStagedContextIndicators();
    if (canUpdateContext) {
      void syncStagedContextsToHost().catch(() => {});
    }
  }

  renderHighlightsTab();
  renderZoteroDetailTab();
  updateTopbarAndRibbon();
  showWelcomeView();
}

let lastToolInputWasEmpty = false;

function handleInitialPayload(data: {
  initialPath?: string | null;
  initialPaths?: string[];
  initialPage?: number;
  resetToWelcome?: boolean;
  error?: string | null;
  zoteroStatus?: ZoteroStatus;
  recentFiles?: RecentPdfEntry[];
  contextPdfs?: ContextPdfEntry[];
  localPdfs?: LocalQuickPdfEntry[];
  highlightedPaperCount?: number;
  settings?: PublicTranslatorSettings;
}): void {
  if (data.settings) settings = data.settings;
  if (data.zoteroStatus) zoteroStatus = data.zoteroStatus;
  if (data.recentFiles) recentFiles = data.recentFiles;
  if (data.contextPdfs) contextPdfs = data.contextPdfs;
  if (Array.isArray(data.localPdfs)) localPdfs = data.localPdfs;
  if (typeof data.highlightedPaperCount === 'number') highlightedPaperCount = data.highlightedPaperCount;
  if (data.error) showToast(data.error, 4500);

  const forceWelcome = Boolean(data.resetToWelcome) || lastToolInputWasEmpty;
  lastToolInputWasEmpty = false;

  const list = forceWelcome
    ? []
    : data.initialPaths?.length
      ? data.initialPaths
      : data.initialPath
        ? [data.initialPath]
        : [];

  if (list.length > 0) {
    for (const p of list.slice(1)) {
      upsertTab(p, p.split(/[\\/]/).pop() || 'PDF', false, 0);
    }
    void openPdf({ path: list[0], page: data.initialPage });
  } else {
    void resetToWelcomeHome().then(() => {
      void refreshZoteroLibrary();
    });
  }
}

app.ontoolinput = ({ arguments: args }) => {
  const a = args as {
    path?: string;
    paths?: string[];
    zoteroKey?: string;
    query?: string;
    page?: number;
  } | undefined;
  const hasExplicitTarget = Boolean(
    a?.path?.trim() ||
      (Array.isArray(a?.paths) && a.paths.some((p) => typeof p === 'string' && p.trim())) ||
      a?.zoteroKey?.trim() ||
      a?.query?.trim(),
  );
  lastToolInputWasEmpty = !hasExplicitTarget;
  if (a?.path || a?.paths?.length) {
    pendingOpenRequest = { path: a.path, paths: a.paths, page: a.page };
  } else if (!hasExplicitTarget) {
    pendingOpenRequest = null;
  }
};

app.ontoolresult = (result) => {
  const sc = result.structuredContent as Parameters<typeof handleInitialPayload>[0] | undefined;
  if (sc) {
    pendingOpenRequest = null;
    handleInitialPayload(sc);
  }
};

function applyHostDisplayContext(ctx?: ReturnType<typeof app.getHostContext>): void {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.dataset.theme = ctx.theme;
  }
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

  const isInline = ctx.displayMode === 'inline';
  const canFullscreen = Array.isArray(ctx.availableDisplayModes) && ctx.availableDisplayModes.includes('fullscreen');
  prefsActExpand.classList.toggle('hidden', !(isInline && canFullscreen));

  // Ensure inline embeds (e.g. Codex Desktop chat card before expanding to side-panel) get a comfortable reading height
  if (isInline && window.innerHeight < 520) {
    void app.sendSizeChanged({ height: 680 }).catch(() => {});
  }
}

app.onhostcontextchanged = (ctx) => {
  applyHostDisplayContext(ctx);
};

async function init(): Promise<void> {
  bindEvents();
  try {
    await app.connect();
    connected = true;
    const hostInfo = app.getHostVersion();
    const isWebCompanion = hostInfo?.name === 'codex-web-companion';
    prefsActWebPopout.classList.toggle('hidden', isWebCompanion);

    applyHostDisplayContext(app.getHostContext());

    const caps = app.getHostCapabilities();
    canSendMessage = Boolean(caps?.message);
    canUpdateContext = Boolean(caps?.updateModelContext);

    // Preload settings & Zotero library immediately
    const initData = await callToolJson<{
      settings: PublicTranslatorSettings;
      zoteroStatus: ZoteroStatus;
    }>('reader_get_settings');
    settings = initData.settings;
    zoteroStatus = initData.zoteroStatus;

    const ctxData = await callToolJson<{
      recentFiles: RecentPdfEntry[];
      contextPdfs: ContextPdfEntry[];
      localPdfs?: LocalQuickPdfEntry[];
      highlightedPaperCount?: number;
      history?: TranslationHistoryItem[];
      zoteroStatus: ZoteroStatus;
    }>('reader_get_context_docs');
    recentFiles = ctxData.recentFiles;
    contextPdfs = ctxData.contextPdfs;
    if (Array.isArray(ctxData.localPdfs)) localPdfs = ctxData.localPdfs;
    if (typeof ctxData.highlightedPaperCount === 'number') {
      highlightedPaperCount = ctxData.highlightedPaperCount;
    }
    if (Array.isArray(ctxData.history)) {
      sessionHistory = ctxData.history;
    }
    zoteroStatus = ctxData.zoteroStatus;

    updateTopbarAndRibbon();
    renderHighlightsTab();
    await refreshZoteroLibrary();

    if (pendingOpenRequest?.path && !currentDoc) {
      const req = pendingOpenRequest;
      pendingOpenRequest = null;
      await openPdf({ path: req.path, page: req.page });
    } else if (!currentDoc) {
      showWelcomeView();
    }

    if (!settings.onboardingCompleted) {
      openOnboardingModal();
    }
  } catch (err) {
    console.error('[zotero-pdf-translator] connect error:', err);
    showToast(`初始化失败：${err instanceof Error ? err.message : String(err)}`, 5000);
  }
}

void init();
