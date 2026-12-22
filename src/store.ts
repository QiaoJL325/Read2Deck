import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { detectSystemProxy } from './translator.js';
import { detectZoteroProfilePrefs } from './zotero.js';
import type {
  ContextPdfEntry,
  DocHighlightsFile,
  LocalQuickPdfEntry,
  PaperVisualImage,
  PaperVisualManifest,
  PdfHighlightNote,
  PublicTranslatorSettings,
  RecentPdfEntry,
  StudioReferenceEntry,
  TranslationHistoryItem,
  TranslatorSettings,
} from './types.js';

export const MAX_PDF_BYTES = 150 * 1024 * 1024; // 150 MiB

interface AppStateFile {
  activePath?: string;
  activeOpenedAt?: number;
  studioResetAt?: number;
  lastPickerDir?: string;
  lastExportDir?: string;
  lastPresenter?: string;
  recentFiles: RecentPdfEntry[];
}

export const DEFAULT_SETTINGS: TranslatorSettings = {
  engine: 'google',
  targetLang: 'zh-CN',
  selectActionMode: 'menu',
  autoTranslateOnSelect: false,
  cleanPdfLineBreaks: true,
  readingTheme: 'original',
  proxyMode: 'auto',
  customProxyUrl: '',
  llmBaseUrl: 'https://api.deepseek.com/v1',
  llmApiKey: '',
  llmModel: 'deepseek-chat',
  llmSystemPrompt: '',
  deeplApiKey: '',
  zoteroDataDir: '',
  zoteroUserId: '',
  zoteroApiKey: '',
  zoteroWriteMode: 'auto',
  zoteroAlsoCreatePdfAnnotation: true,
  onboardingCompleted: false,
  zoteroConnected: false,
  desktopScanEnabled: false,
  customLocalDir: '',
};

export function resolveDataDir(cliDataDir?: string): string {
  const dir =
    cliDataDir?.trim() ||
    process.env.ZOTERO_PDF_TRANSLATOR_DATA_DIR?.trim() ||
    path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'zotero-pdf-translator');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function normalizeLocalPath(inputPath: string): string {
  let cleaned = inputPath.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'")) ||
    (cleaned.startsWith('<') && cleaned.endsWith('>'))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (cleaned.startsWith('file:///')) {
    try {
      cleaned = decodeURIComponent(cleaned.slice('file:///'.length));
    } catch {
      cleaned = cleaned.slice('file:///'.length);
    }
    if (process.platform === 'win32' && /^[A-Za-z]:/.test(cleaned)) {
      cleaned = cleaned.replace(/\//g, '\\');
    } else if (process.platform !== 'win32' && !cleaned.startsWith('/')) {
      cleaned = '/' + cleaned;
    }
  } else if (cleaned.startsWith('~/') || cleaned.startsWith('~\\')) {
    cleaned = path.join(os.homedir(), cleaned.slice(2));
  }
  return path.resolve(cleaned);
}

export function computeDocId(absPath: string): string {
  const normalized = process.platform === 'win32' ? absPath.toLowerCase() : absPath;
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 20);
}

export function validateLocalPdf(rawPath: string): {
  absPath: string;
  fileName: string;
  size: number;
  mtimeMs: number;
  docId: string;
} {
  const absPath = normalizeLocalPath(rawPath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`PDF 文件不存在：${absPath}`);
  }
  const st = fs.statSync(absPath);
  if (!st.isFile()) {
    throw new Error(`路径不是有效文件：${absPath}`);
  }
  if (path.extname(absPath).toLowerCase() !== '.pdf') {
    throw new Error(`仅支持 PDF 文件（当前文件：${path.basename(absPath)}）`);
  }
  if (st.size > MAX_PDF_BYTES) {
    throw new Error(
      `PDF 文件过大（${(st.size / (1024 * 1024)).toFixed(1)} MB），上限为 ${MAX_PDF_BYTES / (1024 * 1024)} MB`,
    );
  }
  return {
    absPath,
    fileName: path.basename(absPath),
    size: st.size,
    mtimeMs: st.mtimeMs,
    docId: computeDocId(absPath),
  };
}

export function sanitizeSlug(name: string): string {
  const base = path.parse(name).name;
  const ascii = base.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '_').replace(/^_+|_+$/g, '');
  return (ascii || 'paper').slice(0, 48);
}

/**
 * Keep uploaded PDF filenames human-readable and Zotero-matchable while removing OS-illegal characters.
 */
export function sanitizeReadableFileName(name: string): string {
  const parsed = path.parse(path.basename(name));
  const cleanedBase = parsed.name
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  const base = (cleanedBase || 'paper').slice(0, 110).trim() || 'paper';
  return `${base}.pdf`;
}

function maskSecret(secret: string): string {
  const s = secret.trim();
  if (!s) return '';
  if (s.length <= 8) return '••••••••';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

export function toPublicSettings(s: TranslatorSettings): PublicTranslatorSettings {
  const { llmApiKey, deeplApiKey, zoteroApiKey, ...rest } = s;
  const detectedZ = detectZoteroProfilePrefs();
  const detectedZDir = s.zoteroDataDir.trim() || detectedZ.dataDir;
  const detectedZExists = Boolean(detectedZDir && fs.existsSync(path.join(detectedZDir, 'zotero.sqlite')));
  const detectedDesktopDirs = resolveQuickScanDirs().map((d) => d.dir);
  return {
    ...rest,
    hasLlmApiKey: Boolean(llmApiKey.trim()),
    llmApiKeyMasked: maskSecret(llmApiKey),
    hasDeeplApiKey: Boolean(deeplApiKey.trim()),
    deeplApiKeyMasked: maskSecret(deeplApiKey),
    hasZoteroApiKey: Boolean(zoteroApiKey.trim()),
    zoteroApiKeyMasked: maskSecret(zoteroApiKey),
    detectedSystemProxy: detectSystemProxy(),
    detectedZoteroDir: detectedZDir,
    detectedZoteroExists: detectedZExists,
    detectedDesktopDirs,
  };
}

export class ReaderStore {
  readonly dataDir: string;
  readonly highlightsDir: string;
  readonly uploadsDir: string;
  readonly visualsDir: string;
  private readonly settingsPath: string;
  private readonly statePath: string;
  private readonly contextPdfsPath: string;
  private readonly historyPath: string;
  private readonly studioReferencesPath: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.highlightsDir = path.join(dataDir, 'highlights');
    this.uploadsDir = path.join(dataDir, 'uploads');
    this.visualsDir = path.join(dataDir, 'visuals');
    this.settingsPath = path.join(dataDir, 'settings.json');
    this.statePath = path.join(dataDir, 'state.json');
    this.contextPdfsPath = path.join(dataDir, 'context-pdfs.json');
    this.historyPath = path.join(dataDir, 'history.json');
    this.studioReferencesPath = path.join(dataDir, 'studio-references.json');

    fs.mkdirSync(this.highlightsDir, { recursive: true });
    fs.mkdirSync(this.uploadsDir, { recursive: true });
    fs.mkdirSync(this.visualsDir, { recursive: true });
  }

  getSettings(): TranslatorSettings {
    try {
      if (fs.existsSync(this.settingsPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8')) as Partial<TranslatorSettings>;
        // Backward compatibility for existing installs created before onboarding flags existed:
        // if settings.json already exists on disk without explicit connection flags, preserve prior connected behavior.
        const legacyCompat: Partial<TranslatorSettings> = {
          onboardingCompleted: parsed.onboardingCompleted ?? true,
          zoteroConnected: parsed.zoteroConnected ?? true,
          desktopScanEnabled: parsed.desktopScanEnabled ?? true,
        };
        return { ...DEFAULT_SETTINGS, ...legacyCompat, ...parsed };
      }
    } catch {
      // fall back to default
    }
    return { ...DEFAULT_SETTINGS };
  }

  updateSettings(patch: Partial<TranslatorSettings>): TranslatorSettings {
    const current = this.getSettings();
    const next: TranslatorSettings = { ...current };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      // Preserve secrets if UI sends undefined; empty string explicitly clears only when requested
      (next as unknown as Record<string, unknown>)[k] = v;
    }
    fs.writeFileSync(this.settingsPath, JSON.stringify(next, null, 2), 'utf8');
    return next;
  }

  private readState(): AppStateFile {
    try {
      if (fs.existsSync(this.statePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf8')) as Partial<AppStateFile>;
        return {
          activePath: parsed.activePath,
          activeOpenedAt: parsed.activeOpenedAt,
          studioResetAt: typeof parsed.studioResetAt === 'number' ? parsed.studioResetAt : undefined,
          lastPickerDir: parsed.lastPickerDir,
          lastExportDir: parsed.lastExportDir,
          lastPresenter: parsed.lastPresenter,
          recentFiles: Array.isArray(parsed.recentFiles) ? parsed.recentFiles : [],
        };
      }
    } catch {
      // ignore
    }
    return { recentFiles: [] };
  }

  private writeState(state: AppStateFile): void {
    fs.writeFileSync(this.statePath, JSON.stringify(state, null, 2), 'utf8');
  }

  getLastPickerDir(): string | undefined {
    const st = this.readState();
    if (st.lastPickerDir && fs.existsSync(st.lastPickerDir)) return st.lastPickerDir;
    return undefined;
  }

  setLastPickerDir(dir: string): void {
    if (!dir || !fs.existsSync(dir)) return;
    const st = this.readState();
    st.lastPickerDir = path.resolve(dir);
    this.writeState(st);
  }

  getLastExportDir(): string | undefined {
    const st = this.readState();
    if (st.lastExportDir && fs.existsSync(st.lastExportDir)) return st.lastExportDir;
    return undefined;
  }

  setLastExportDir(dir: string): void {
    if (!dir) return;
    const resolved = path.resolve(dir);
    if (!fs.existsSync(resolved)) return;
    const st = this.readState();
    st.lastExportDir = resolved;
    this.writeState(st);
  }

  getLastPresenter(): string {
    return this.readState().lastPresenter?.trim() || '';
  }

  setLastPresenter(presenter: string): void {
    const st = this.readState();
    st.lastPresenter = presenter.trim();
    this.writeState(st);
  }

  removeRecentPdf(absPath: string): RecentPdfEntry[] {
    const st = this.readState();
    const key = process.platform === 'win32' ? path.resolve(absPath).toLowerCase() : path.resolve(absPath);
    st.recentFiles = st.recentFiles.filter(
      (r) => (process.platform === 'win32' ? r.path.toLowerCase() : r.path) !== key,
    );
    this.writeState(st);
    return this.listRecentPdfs();
  }

  getActivePath(): string | undefined {
    const st = this.readState();
    if (st.activePath && fs.existsSync(st.activePath)) return st.activePath;
    return undefined;
  }

  getStudioResetAt(): number {
    const val = this.readState().studioResetAt;
    return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : 0;
  }

  resetStudioSession(): { studioResetAt: number } {
    const now = Date.now();
    const st = this.readState();
    st.studioResetAt = now;
    this.writeState(st);
    this.clearStudioReferences();
    return { studioResetAt: now };
  }

  clearStudioReferences(): void {
    this.writeStudioReferences([]);
  }

  countActiveStudioPapers(): number {
    const resetAt = this.getStudioResetAt();
    const activeIds = new Set<string>();
    for (const file of this.listAllHighlightFiles()) {
      const hasCurrent = file.highlights.some((h) => {
        const ts = h.updatedAt || h.createdAt || file.updatedAt || 0;
        return resetAt <= 0 || ts >= resetAt;
      });
      if (hasCurrent) activeIds.add(file.docId);
    }
    for (const ref of this.listStudioReferences()) {
      if (ref.docId) activeIds.add(ref.docId);
    }
    return activeIds.size;
  }

  clearActivePdf(onlyIfPath?: string): void {
    const st = this.readState();
    if (onlyIfPath && st.activePath) {
      const a = process.platform === 'win32' ? st.activePath.toLowerCase() : st.activePath;
      const b = process.platform === 'win32' ? path.resolve(onlyIfPath).toLowerCase() : path.resolve(onlyIfPath);
      if (a !== b) return;
    }
    delete st.activePath;
    delete st.activeOpenedAt;
    this.writeState(st);
  }

  recordOpenedPdf(
    absPath: string,
    extra?: { lastPage?: number; zoteroItemKey?: string; zoteroTitle?: string },
  ): RecentPdfEntry[] {
    const st = this.readState();
    const key = process.platform === 'win32' ? absPath.toLowerCase() : absPath;
    const prev = st.recentFiles.find(
      (r) => (process.platform === 'win32' ? r.path.toLowerCase() : r.path) === key,
    );
    const filtered = st.recentFiles.filter(
      (r) => (process.platform === 'win32' ? r.path.toLowerCase() : r.path) !== key,
    );
    const hl = this.loadHighlights(computeDocId(absPath));
    const entry: RecentPdfEntry = {
      path: absPath,
      fileName: path.basename(absPath),
      openedAt: Date.now(),
      lastPage: extra?.lastPage ?? prev?.lastPage ?? 1,
      zoteroItemKey: extra?.zoteroItemKey ?? prev?.zoteroItemKey,
      zoteroTitle: extra?.zoteroTitle ?? prev?.zoteroTitle,
      highlightCount: hl?.highlights.length ?? 0,
    };
    const recentFiles = [entry, ...filtered].slice(0, 30);
    this.writeState({
      ...st,
      activePath: absPath,
      activeOpenedAt: entry.openedAt,
      recentFiles,
    });
    return this.listRecentPdfs();
  }

  updateLastPage(absPath: string, pageNum: number): void {
    const st = this.readState();
    const key = process.platform === 'win32' ? absPath.toLowerCase() : absPath;
    const target = st.recentFiles.find(
      (r) => (process.platform === 'win32' ? r.path.toLowerCase() : r.path) === key,
    );
    if (target) {
      target.lastPage = Math.max(1, Math.floor(pageNum));
      this.writeState(st);
    }
  }

  getLastPage(absPath: string): number {
    const st = this.readState();
    const key = process.platform === 'win32' ? absPath.toLowerCase() : absPath;
    const found = st.recentFiles.find(
      (r) => (process.platform === 'win32' ? r.path.toLowerCase() : r.path) === key,
    );
    return found?.lastPage && found.lastPage >= 1 ? found.lastPage : 1;
  }

  listRecentPdfs(): RecentPdfEntry[] {
    const st = this.readState();
    return st.recentFiles
      .filter((r) => fs.existsSync(r.path))
      .map((r) => ({
        ...r,
        highlightCount: this.loadHighlights(computeDocId(r.path))?.highlights.length ?? 0,
      }));
  }

  discoverContextPdfs(): ContextPdfEntry[] {
    const out: ContextPdfEntry[] = [];
    const seen = new Set<string>();
    const add = (entry: Omit<ContextPdfEntry, 'highlightCount'>) => {
      if (!fs.existsSync(entry.path)) return;
      const key = process.platform === 'win32' ? entry.path.toLowerCase() : entry.path;
      if (seen.has(key)) return;
      seen.add(key);
      const hl = this.loadHighlights(computeDocId(entry.path));
      out.push({
        ...entry,
        highlightCount: hl?.highlights.length ?? 0,
      });
    };

    try {
      if (fs.existsSync(this.contextPdfsPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.contextPdfsPath, 'utf8')) as {
          pdfs?: Array<{
            path: string;
            fileName?: string;
            source?: ContextPdfEntry['source'];
            sourceLabel?: string;
            updatedAt?: number;
          }>;
        };
        for (const p of parsed.pdfs ?? []) {
          if (p?.path && p.path.toLowerCase().endsWith('.pdf')) {
            add({
              path: p.path,
              fileName: p.fileName || path.basename(p.path),
              source: p.source || 'conversation',
              sourceLabel: p.sourceLabel || '本轮对话 PDF',
              updatedAt: p.updatedAt || Date.now(),
            });
          }
        }
      }
    } catch {
      // ignore
    }

    return out.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 20);
  }

  discoverQuickLocalPdfs(
    options: number | { limit?: number; includeSubfolders?: boolean; forceRefreshDirs?: boolean } = {},
  ): LocalQuickPdfEntry[] {
    if (process.env.ZOTERO_PDF_TRANSLATOR_DISABLE_DESKTOP_SCAN === '1') return [];
    const settings = this.getSettings();
    const customDir = settings.customLocalDir?.trim() ? path.resolve(settings.customLocalDir.trim()) : '';
    const hasCustomDir = Boolean(customDir && fs.existsSync(customDir));
    if (!settings.desktopScanEnabled && !hasCustomDir && !process.env.ZOTERO_PDF_TRANSLATOR_QUICK_SCAN_DIRS?.trim()) {
      return [];
    }
    const opts = typeof options === 'number' ? { limit: options } : options;
    const limit = opts.limit ?? 240;
    const includeSubfolders = opts.includeSubfolders ?? true;
    const dirs: QuickScanDir[] = settings.desktopScanEnabled || process.env.ZOTERO_PDF_TRANSLATOR_QUICK_SCAN_DIRS?.trim()
      ? [...resolveQuickScanDirs(Boolean(opts.forceRefreshDirs))]
      : [];
    if (hasCustomDir) {
      let canonicalCustom = customDir;
      try {
        canonicalCustom = fs.realpathSync.native(customDir);
      } catch {
        // keep resolved
      }
      const normCustom = process.platform === 'win32' ? canonicalCustom.toLowerCase() : canonicalCustom;
      if (!dirs.some((d) => (process.platform === 'win32' ? d.dir.toLowerCase() : d.dir) === normCustom)) {
        dirs.push({
          dir: canonicalCustom,
          kind: 'desktop',
          label: path.basename(canonicalCustom) || '本地文件夹',
        });
      }
    }
    const out: LocalQuickPdfEntry[] = [];
    const seen = new Set<string>();
    const now = Date.now();
    const SKIP_SUBDIRS = new Set([
      'node_modules',
      '.git',
      '.vscode',
      '.idea',
      '__pycache__',
      '$recycle.bin',
      'system volume information',
    ]);

    const recordPdfFile = (
      fullPath: string,
      displayFileName: string,
      kind: 'desktop' | 'downloads',
      baseLabel: string,
      subFolder?: string,
      isShortcut?: boolean,
    ) => {
      let canonical = fullPath;
      try {
        canonical = fs.realpathSync.native(fullPath);
      } catch {
        canonical = path.resolve(fullPath);
      }
      const key = process.platform === 'win32' ? canonical.toLowerCase() : canonical;
      if (seen.has(key)) return;
      try {
        const st = fs.statSync(canonical);
        if (!st.isFile() || st.size <= 0) return;
        seen.add(key);
        const modifiedMs = st.mtimeMs > 0 && st.mtimeMs <= now + 86_400_000 ? st.mtimeMs : 0;
        const addedMs = st.birthtimeMs > 0 && st.birthtimeMs <= now + 86_400_000 ? st.birthtimeMs : 0;
        const effectiveMs = Math.max(modifiedMs, addedMs) || st.mtimeMs || now;
        const hl = this.loadHighlights(computeDocId(canonical));
        out.push({
          path: canonical,
          fileName: displayFileName,
          folderKind: kind,
          folderLabel: subFolder ? `${baseLabel} / ${subFolder}` : baseLabel,
          subFolder,
          isShortcut: isShortcut || undefined,
          oversized: st.size > MAX_PDF_BYTES ? true : undefined,
          size: st.size,
          mtimeMs: effectiveMs,
          modifiedMs: modifiedMs || undefined,
          addedMs: addedMs || undefined,
          highlightCount: hl?.highlights.length ?? 0,
        });
      } catch {
        // ignore unreadable file or broken symlink
      }
    };

    const isIgnoredName = (name: string): boolean => {
      if (!name || name.startsWith('.') || name.startsWith('~$')) return true;
      const lower = name.toLowerCase();
      if (lower.endsWith('.crdownload') || lower.endsWith('.part') || lower.endsWith('.tmp')) return true;
      return false;
    };

    let scannedSubdirs = 0;
    const MAX_SUBDIRS_TOTAL = 80;
    const MAX_PER_SUBDIR = 60;

    for (const { dir, kind, label } of dirs) {
      try {
        if (!fs.existsSync(dir)) continue;
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          if (isIgnoredName(entry.name)) continue;
          const lower = entry.name.toLowerCase();
          const full = path.join(dir, entry.name);

          if ((entry.isFile() || entry.isSymbolicLink()) && lower.endsWith('.pdf')) {
            recordPdfFile(full, entry.name, kind, label);
          } else if (process.platform === 'win32' && entry.isFile() && lower.endsWith('.lnk')) {
            const targetPdf = tryExtractLnkPdfTarget(full);
            if (targetPdf) {
              recordPdfFile(targetPdf, path.basename(targetPdf), kind, label, undefined, true);
            }
          } else if (
            includeSubfolders &&
            entry.isDirectory() &&
            scannedSubdirs < MAX_SUBDIRS_TOTAL &&
            !SKIP_SUBDIRS.has(lower)
          ) {
            scannedSubdirs += 1;
            try {
              const subEntries = fs.readdirSync(full, { withFileTypes: true });
              let subCount = 0;
              for (const sub of subEntries) {
                if (subCount >= MAX_PER_SUBDIR) break;
                if (isIgnoredName(sub.name)) continue;
                if (!(sub.isFile() || sub.isSymbolicLink())) continue;
                if (!sub.name.toLowerCase().endsWith('.pdf')) continue;
                recordPdfFile(path.join(full, sub.name), sub.name, kind, label, entry.name);
                subCount += 1;
              }
            } catch {
              // ignore unreadable subdirectory
            }
          }
        }
      } catch {
        // ignore unreadable dir
      }
    }

    // Keep top-level Desktop & Downloads PDFs prioritized when capping total volume,
    // while sorting each tier accurately by effective recent timestamp (max of modified & added).
    const topLevel = out.filter((f) => !f.subFolder).sort((a, b) => b.mtimeMs - a.mtimeMs);
    const subLevel = out.filter((f) => Boolean(f.subFolder)).sort((a, b) => b.mtimeMs - a.mtimeMs);
    const topBudget = Math.min(topLevel.length, limit);
    const subBudget = Math.max(0, limit - topBudget);
    return [...topLevel.slice(0, topBudget), ...subLevel.slice(0, subBudget)].sort(
      (a, b) => b.mtimeMs - a.mtimeMs,
    );
  }

  private getHighlightsFilePath(docId: string): string {
    const safeId = docId.replace(/[^a-zA-Z0-9_-]/g, '');
    return path.join(this.highlightsDir, `${safeId}.json`);
  }

  loadHighlights(docId: string): DocHighlightsFile | null {
    const fp = this.getHighlightsFilePath(docId);
    try {
      if (!fs.existsSync(fp)) return null;
      return JSON.parse(fs.readFileSync(fp, 'utf8')) as DocHighlightsFile;
    } catch {
      return null;
    }
  }

  saveHighlightsFile(file: DocHighlightsFile): DocHighlightsFile {
    const fp = this.getHighlightsFilePath(file.docId);
    const updated: DocHighlightsFile = {
      ...file,
      version: 1,
      updatedAt: Date.now(),
    };
    fs.writeFileSync(fp, JSON.stringify(updated, null, 2), 'utf8');
    return updated;
  }

  upsertHighlight(params: {
    docId: string;
    sourcePath: string;
    zoteroItemKey?: string;
    zoteroAttachmentKey?: string;
    highlight: PdfHighlightNote;
  }): DocHighlightsFile {
    const existing = this.loadHighlights(params.docId) ?? {
      version: 1 as const,
      docId: params.docId,
      sourcePath: params.sourcePath,
      fileName: path.basename(params.sourcePath),
      zoteroItemKey: params.zoteroItemKey,
      zoteroAttachmentKey: params.zoteroAttachmentKey,
      updatedAt: Date.now(),
      highlights: [],
    };
    if (params.zoteroItemKey) existing.zoteroItemKey = params.zoteroItemKey;
    if (params.zoteroAttachmentKey) existing.zoteroAttachmentKey = params.zoteroAttachmentKey;

    const idx = existing.highlights.findIndex((h) => h.id === params.highlight.id);
    if (idx >= 0) {
      existing.highlights[idx] = { ...existing.highlights[idx], ...params.highlight, updatedAt: Date.now() };
    } else {
      existing.highlights.unshift({
        ...params.highlight,
        createdAt: params.highlight.createdAt || Date.now(),
        updatedAt: Date.now(),
      });
    }
    return this.saveHighlightsFile(existing);
  }

  deleteHighlight(docId: string, highlightId: string): DocHighlightsFile | null {
    const existing = this.loadHighlights(docId);
    if (!existing) return null;
    existing.highlights = existing.highlights.filter((h) => h.id !== highlightId);
    return this.saveHighlightsFile(existing);
  }

  clearDocHighlights(docId: string): boolean {
    const fp = this.getHighlightsFilePath(docId);
    try {
      if (fs.existsSync(fp)) {
        fs.unlinkSync(fp);
        return true;
      }
    } catch {
      // Fallback to overwriting with empty list
      const existing = this.loadHighlights(docId);
      if (existing) {
        existing.highlights = [];
        this.saveHighlightsFile(existing);
        return true;
      }
    }
    return false;
  }

  clearAllHighlights(): { clearedDocs: number } {
    let clearedDocs = 0;
    try {
      for (const name of fs.readdirSync(this.highlightsDir)) {
        if (!name.endsWith('.json')) continue;
        try {
          fs.unlinkSync(path.join(this.highlightsDir, name));
          clearedDocs += 1;
        } catch {
          // ignore individual unlink failure
        }
      }
    } catch {
      // ignore
    }
    return { clearedDocs };
  }

  markHighlightsSynced(
    docId: string,
    highlightIds: string[],
    noteKey?: string,
    annotationKeys?: Record<string, string>,
  ): DocHighlightsFile | null {
    const existing = this.loadHighlights(docId);
    if (!existing) return null;
    const idSet = new Set(highlightIds);
    for (const h of existing.highlights) {
      if (idSet.has(h.id)) {
        h.syncedToZotero = true;
        if (noteKey) h.zoteroNoteKey = noteKey;
        if (annotationKeys?.[h.id]) h.zoteroAnnotationKey = annotationKeys[h.id];
      }
    }
    return this.saveHighlightsFile(existing);
  }

  listAllHighlightFiles(): DocHighlightsFile[] {
    const files: DocHighlightsFile[] = [];
    try {
      for (const name of fs.readdirSync(this.highlightsDir)) {
        if (!name.endsWith('.json')) continue;
        try {
          const parsed = JSON.parse(
            fs.readFileSync(path.join(this.highlightsDir, name), 'utf8'),
          ) as DocHighlightsFile;
          if (parsed && Array.isArray(parsed.highlights) && parsed.highlights.length > 0) {
            files.push(parsed);
          }
        } catch {
          // skip corrupt file
        }
      }
    } catch {
      // ignore
    }
    return files.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  private readAllHistory(): TranslationHistoryItem[] {
    try {
      if (!fs.existsSync(this.historyPath)) return [];
      const parsed = JSON.parse(fs.readFileSync(this.historyPath, 'utf8')) as {
        items?: TranslationHistoryItem[];
      };
      return Array.isArray(parsed.items) ? parsed.items : [];
    } catch {
      return [];
    }
  }

  private writeAllHistory(items: TranslationHistoryItem[]): void {
    fs.writeFileSync(
      this.historyPath,
      JSON.stringify({ version: 1, updatedAt: Date.now(), items: items.slice(0, 80) }, null, 2),
      'utf8',
    );
  }

  listHistory(docId?: string): TranslationHistoryItem[] {
    const all = this.readAllHistory();
    if (!docId) return all;
    return all.filter((it) => !it.docId || it.docId === docId);
  }

  addHistoryItem(item: TranslationHistoryItem): TranslationHistoryItem[] {
    const all = this.readAllHistory();
    const normText = (item.cleanedText || item.originalText).trim();
    const filtered = all.filter(
      (existing) =>
        !(
          existing.docId === item.docId &&
          existing.pageNum === item.pageNum &&
          existing.targetLang === item.targetLang &&
          (existing.cleanedText || existing.originalText).trim() === normText
        ),
    );
    const next = [item, ...filtered].slice(0, 80);
    this.writeAllHistory(next);
    return next;
  }

  deleteHistoryItem(id: string): TranslationHistoryItem[] {
    const next = this.readAllHistory().filter((it) => it.id !== id);
    this.writeAllHistory(next);
    return next;
  }

  clearHistory(docId?: string): TranslationHistoryItem[] {
    if (!docId) {
      this.writeAllHistory([]);
      return [];
    }
    const next = this.readAllHistory().filter((it) => it.docId && it.docId !== docId);
    this.writeAllHistory(next);
    return next;
  }

  private resolveVisualDocDir(docId: string): string {
    const safeId = docId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeId || safeId.length < 4) {
      throw new Error(`无效的文档标识 docId: ${docId}`);
    }
    return path.join(this.visualsDir, safeId);
  }

  loadPaperVisuals(docId: string): PaperVisualManifest | null {
    try {
      const dir = this.resolveVisualDocDir(docId);
      const manifestPath = path.join(dir, 'manifest.json');
      if (!fs.existsSync(manifestPath)) return null;
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as PaperVisualManifest;
      if (!parsed || typeof parsed !== 'object') return null;

      const validImg = (img?: PaperVisualImage): PaperVisualImage | undefined => {
        if (!img?.path || !fs.existsSync(img.path)) return undefined;
        if (!Number.isFinite(img.width) || !Number.isFinite(img.height) || img.width <= 0 || img.height <= 0) {
          return undefined;
        }
        return img;
      };

      const cover = validImg(parsed.cover);
      const figures = Array.isArray(parsed.figures)
        ? parsed.figures.map((f) => validImg(f)).filter((f): f is PaperVisualImage => Boolean(f))
        : [];
      if (!cover && figures.length === 0) return null;

      return {
        version: 1,
        docId: parsed.docId || docId,
        sourcePath: parsed.sourcePath || '',
        updatedAt: parsed.updatedAt || Date.now(),
        cover,
        figures,
      };
    } catch {
      return null;
    }
  }

  savePaperVisual(params: {
    docId: string;
    sourcePath: string;
    kind: 'cover' | 'figure' | 'page';
    pageNum: number;
    width: number;
    height: number;
    base64: string;
    ext?: 'jpg' | 'png';
    caption?: string;
    label?: string;
    index?: number;
    replaceFigures?: boolean;
  }): PaperVisualManifest {
    const dir = this.resolveVisualDocDir(params.docId);
    fs.mkdirSync(dir, { recursive: true });

    const cleanB64 = params.base64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    const buf = Buffer.from(cleanB64, 'base64');
    if (buf.length === 0 || buf.length > 6 * 1024 * 1024) {
      throw new Error('视觉图像大小无效（需在 1 B 至 6 MB 之间）');
    }

    const ext = params.ext === 'png' ? 'png' : 'jpg';
    const existing = this.loadPaperVisuals(params.docId) ?? {
      version: 1 as const,
      docId: params.docId,
      sourcePath: params.sourcePath,
      updatedAt: Date.now(),
      figures: [],
    };
    existing.sourcePath = params.sourcePath || existing.sourcePath;
    existing.updatedAt = Date.now();

    if (params.kind === 'cover') {
      const filePath = path.join(dir, `cover.${ext}`);
      fs.writeFileSync(filePath, buf);
      existing.cover = {
        path: filePath,
        width: Math.max(1, Math.round(params.width)),
        height: Math.max(1, Math.round(params.height)),
        pageNum: Math.max(1, Math.floor(params.pageNum || 1)),
        kind: 'cover',
        label: params.label?.trim() || 'PDF P.1',
        caption: params.caption?.trim() || undefined,
      };
    } else {
      const idx = Math.max(0, Math.floor(params.index ?? 0));
      const pg = Math.max(1, Math.floor(params.pageNum || 1));
      const filePath = path.join(dir, `${params.kind}-p${pg}-${idx}.${ext}`);
      fs.writeFileSync(filePath, buf);
      const entry: PaperVisualImage = {
        path: filePath,
        width: Math.max(1, Math.round(params.width)),
        height: Math.max(1, Math.round(params.height)),
        pageNum: pg,
        kind: params.kind,
        label: params.label?.trim() || (params.kind === 'figure' ? `P.${pg} 原图` : `P.${pg}`),
        caption: params.caption?.trim() || undefined,
      };
      const baseFigs = params.replaceFigures ? [] : existing.figures.filter((f) => f.path !== filePath);
      baseFigs.push(entry);
      baseFigs.sort((a, b) => a.pageNum - b.pageNum || a.path.localeCompare(b.path));
      existing.figures = baseFigs.slice(0, 6);
    }

    const manifestPath = path.join(dir, 'manifest.json');
    fs.writeFileSync(manifestPath, JSON.stringify(existing, null, 2), 'utf8');
    return existing;
  }

  private writeStudioReferences(entries: StudioReferenceEntry[]): void {
    fs.writeFileSync(
      this.studioReferencesPath,
      JSON.stringify({ version: 1, updatedAt: Date.now(), items: entries.slice(0, 60) }, null, 2),
      'utf8',
    );
  }

  listStudioReferences(): StudioReferenceEntry[] {
    try {
      if (!fs.existsSync(this.studioReferencesPath)) return [];
      const parsed = JSON.parse(fs.readFileSync(this.studioReferencesPath, 'utf8')) as {
        items?: StudioReferenceEntry[];
      };
      if (!Array.isArray(parsed.items)) return [];
      return parsed.items.filter((it) => {
        if (!it || typeof it.docId !== 'string' || !it.docId) return false;
        // Keep metadata-only Zotero references even without local PDF; drop deleted local-only PDFs
        if (it.sourcePath && !fs.existsSync(it.sourcePath) && !it.zoteroItemKey) return false;
        return true;
      });
    } catch {
      return [];
    }
  }

  upsertStudioReference(params: {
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
  }): { entry: StudioReferenceEntry; existed: boolean; all: StudioReferenceEntry[] } {
    const all = this.listStudioReferences();
    const normZKey = params.zoteroItemKey?.trim().toUpperCase();
    const normPath = params.sourcePath
      ? process.platform === 'win32'
        ? path.resolve(params.sourcePath).toLowerCase()
        : path.resolve(params.sourcePath)
      : '';

    const idx = all.findIndex((it) => {
      if (it.docId === params.docId) return true;
      if (normZKey && it.zoteroItemKey?.toUpperCase() === normZKey) return true;
      if (normPath && it.sourcePath) {
        const p =
          process.platform === 'win32'
            ? path.resolve(it.sourcePath).toLowerCase()
            : path.resolve(it.sourcePath);
        if (p === normPath) return true;
      }
      return false;
    });

    const now = Date.now();
    if (idx >= 0) {
      const prev = all[idx];
      const merged: StudioReferenceEntry = {
        ...prev,
        docId: prev.docId || params.docId,
        sourcePath: params.sourcePath || prev.sourcePath,
        fileName: params.fileName || prev.fileName,
        zoteroItemKey: normZKey || prev.zoteroItemKey,
        roleNote: params.roleNote !== undefined ? params.roleNote.trim() || undefined : prev.roleNote,
        extractedTitle: params.extractedTitle?.trim() || prev.extractedTitle,
        extractedAbstract: params.extractedAbstract?.trim() || prev.extractedAbstract,
        extractedSnippet: params.extractedSnippet?.trim() || prev.extractedSnippet,
        extractedDoi: params.extractedDoi?.trim() || prev.extractedDoi,
        extractedYear: params.extractedYear?.trim() || prev.extractedYear,
        updatedAt: now,
      };
      all[idx] = merged;
      this.writeStudioReferences(all);
      return { entry: merged, existed: true, all };
    }

    const created: StudioReferenceEntry = {
      id: `sref_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      docId: params.docId,
      sourcePath: params.sourcePath,
      fileName: params.fileName,
      zoteroItemKey: normZKey,
      addedFrom: params.addedFrom,
      roleNote: params.roleNote?.trim() || undefined,
      extractedTitle: params.extractedTitle?.trim() || undefined,
      extractedAbstract: params.extractedAbstract?.trim() || undefined,
      extractedSnippet: params.extractedSnippet?.trim() || undefined,
      extractedDoi: params.extractedDoi?.trim() || undefined,
      extractedYear: params.extractedYear?.trim() || undefined,
      addedAt: now,
      updatedAt: now,
    };
    const next = [created, ...all];
    this.writeStudioReferences(next);
    return { entry: created, existed: false, all: next };
  }

  updateStudioReference(
    docId: string,
    patch: {
      roleNote?: string;
      extractedTitle?: string;
      extractedAbstract?: string;
      extractedSnippet?: string;
      extractedDoi?: string;
      extractedYear?: string;
    },
  ): StudioReferenceEntry | null {
    const all = this.listStudioReferences();
    const idx = all.findIndex((it) => it.docId === docId);
    if (idx < 0) return null;
    const prev = all[idx];
    const updated: StudioReferenceEntry = {
      ...prev,
      roleNote: patch.roleNote !== undefined ? patch.roleNote.trim() || undefined : prev.roleNote,
      extractedTitle: patch.extractedTitle !== undefined ? patch.extractedTitle.trim() || undefined : prev.extractedTitle,
      extractedAbstract:
        patch.extractedAbstract !== undefined ? patch.extractedAbstract.trim() || undefined : prev.extractedAbstract,
      extractedSnippet:
        patch.extractedSnippet !== undefined ? patch.extractedSnippet.trim() || undefined : prev.extractedSnippet,
      extractedDoi: patch.extractedDoi !== undefined ? patch.extractedDoi.trim() || undefined : prev.extractedDoi,
      extractedYear: patch.extractedYear !== undefined ? patch.extractedYear.trim() || undefined : prev.extractedYear,
      updatedAt: Date.now(),
    };
    all[idx] = updated;
    this.writeStudioReferences(all);
    return updated;
  }

  removeStudioReference(docId: string, zoteroItemKey?: string): StudioReferenceEntry[] {
    const normZ = zoteroItemKey?.trim().toUpperCase();
    const next = this.listStudioReferences().filter((it) => {
      if (it.docId === docId) return false;
      if (normZ && it.zoteroItemKey?.toUpperCase() === normZ) return false;
      return true;
    });
    this.writeStudioReferences(next);
    return next;
  }
}

interface QuickScanDir {
  dir: string;
  kind: 'desktop' | 'downloads';
  label: string;
}

let cachedQuickScanDirs: QuickScanDir[] | null = null;
let cachedQuickScanDirsAt = 0;
const QUICK_SCAN_DIRS_TTL_MS = 60_000;

function expandWindowsEnvVars(raw: string): string {
  const envMap = new Map<string, string>();
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string') envMap.set(k.toUpperCase(), v);
  }
  return raw.replace(/%([^%]+)%/g, (m, varName: string) => {
    const val = envMap.get(varName.toUpperCase());
    return val !== undefined ? val : m;
  });
}

function queryWindowsUserShellFolders(): { desktop?: string; downloads?: string; localDownloads?: string } {
  try {
    const out = execFileSync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders'],
      { encoding: 'utf8', windowsHide: true, timeout: 1500 },
    );
    const result: { desktop?: string; downloads?: string; localDownloads?: string } = {};
    for (const line of out.split(/\r?\n/)) {
      const m = line.match(/^\s*(\S+)\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/i);
      if (!m) continue;
      const name = m[1].toLowerCase();
      const val = expandWindowsEnvVars(m[2].trim());
      if (!val) continue;
      if (name === 'desktop') result.desktop = val;
      else if (name === '{374de290-123f-4565-9164-39c4925e467b}') result.downloads = val;
      else if (name === '{7d83ee9b-2244-4e70-b1f5-5393042af1e4}') result.localDownloads = val;
    }
    return result;
  } catch {
    return {};
  }
}

function tryExtractLnkPdfTarget(lnkPath: string): string | null {
  try {
    const st = fs.statSync(lnkPath);
    if (!st.isFile() || st.size < 76 || st.size > 65_536) return null;
    const buf = fs.readFileSync(lnkPath);
    // Windows ShellLink binary magic: 0x0000004C
    if (buf.readUInt32LE(0) !== 0x4c) return null;

    const candidates: string[] = [];
    const utf16 = buf.toString('utf16le');
    const latin = buf.toString('latin1');
    const re = /[A-Za-z]:\\[^\x00-\x1f"<>|*?\r\n]{1,260}\.pdf\b/gi;
    for (const text of [utf16, latin]) {
      for (const m of text.match(re) ?? []) {
        if (!candidates.includes(m)) candidates.push(m);
      }
    }
    for (const cand of candidates) {
      const resolved = path.resolve(cand);
      if (!resolved.toLowerCase().endsWith('.pdf')) continue;
      try {
        if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
          return resolved;
        }
      } catch {
        // ignore invalid candidate
      }
    }
  } catch {
    // ignore unreadable shortcut
  }
  return null;
}

function readLinuxXdgUserDirs(home: string): { desktop?: string; downloads?: string } {
  const cfgPath = path.join(home, '.config', 'user-dirs.dirs');
  try {
    if (!fs.existsSync(cfgPath)) return {};
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const out: { desktop?: string; downloads?: string } = {};
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const m = trimmed.match(/^(XDG_DESKTOP_DIR|XDG_DOWNLOAD_DIR)=["']?(.+?)["']?$/);
      if (!m) continue;
      const expanded = m[2].replace(/^\$HOME(?=\/|$)/, home);
      if (m[1] === 'XDG_DESKTOP_DIR') out.desktop = expanded;
      else if (m[1] === 'XDG_DOWNLOAD_DIR') out.downloads = expanded;
    }
    return out;
  } catch {
    return {};
  }
}

function runPowerShellEncoded(script: string, timeoutMs = 180_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encoded],
      { encoding: 'utf8', windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(stderr?.trim() || err.message));
          return;
        }
        resolve((stdout || '').replace(/^\uFEFF/, '').trim());
      },
    );
  });
}

function resolveQuickScanDirs(forceRefresh = false): QuickScanDir[] {
  const overrideRaw = process.env.ZOTERO_PDF_TRANSLATOR_QUICK_SCAN_DIRS?.trim();
  if (overrideRaw) {
    try {
      const parsed = JSON.parse(overrideRaw) as Array<{
        dir: string;
        kind?: 'desktop' | 'downloads';
        label?: string;
      }>;
      if (Array.isArray(parsed)) {
        return parsed
          .filter((x) => x && typeof x.dir === 'string' && fs.existsSync(x.dir))
          .map((x) => ({
            dir: path.resolve(x.dir),
            kind: x.kind === 'downloads' ? 'downloads' : 'desktop',
            label: x.label || (x.kind === 'downloads' ? '下载' : '桌面'),
          }));
      }
    } catch {
      // ignore invalid override JSON
    }
  }

  const now = Date.now();
  if (!forceRefresh && cachedQuickScanDirs && now - cachedQuickScanDirsAt < QUICK_SCAN_DIRS_TTL_MS) {
    return cachedQuickScanDirs;
  }

  const home = os.homedir();
  const candidates: QuickScanDir[] = [];
  const seen = new Set<string>();
  const addDir = (dir: string | undefined | null, kind: 'desktop' | 'downloads', label: string) => {
    if (!dir) return;
    let resolved = path.resolve(dir);
    if (!fs.existsSync(resolved)) return;
    try {
      resolved = fs.realpathSync.native(resolved);
    } catch {
      // keep resolved path
    }
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ dir: resolved, kind, label });
  };

  if (process.platform === 'win32') {
    const regDirs = queryWindowsUserShellFolders();
    addDir(regDirs.desktop, 'desktop', '桌面');
    addDir(regDirs.downloads, 'downloads', '下载');
    addDir(regDirs.localDownloads, 'downloads', '下载');

    addDir(path.join(home, 'Desktop'), 'desktop', '桌面');
    for (const odRoot of [
      process.env.OneDrive,
      process.env.OneDriveConsumer,
      process.env.OneDriveCommercial,
      path.join(home, 'OneDrive'),
    ]) {
      if (!odRoot) continue;
      addDir(path.join(odRoot, 'Desktop'), 'desktop', '桌面');
      addDir(path.join(odRoot, '桌面'), 'desktop', '桌面');
      addDir(path.join(odRoot, 'Downloads'), 'downloads', '下载');
    }
    if (process.env.PUBLIC) {
      addDir(path.join(process.env.PUBLIC, 'Desktop'), 'desktop', '桌面');
    }
    addDir(path.join(home, 'Downloads'), 'downloads', '下载');
  } else if (process.platform === 'linux') {
    const xdg = readLinuxXdgUserDirs(home);
    addDir(xdg.desktop, 'desktop', '桌面');
    addDir(xdg.downloads, 'downloads', '下载');
    addDir(path.join(home, 'Desktop'), 'desktop', '桌面');
    addDir(path.join(home, 'Downloads'), 'downloads', '下载');
  } else {
    addDir(path.join(home, 'Desktop'), 'desktop', '桌面');
    addDir(path.join(home, 'Downloads'), 'downloads', '下载');
  }

  cachedQuickScanDirs = candidates;
  cachedQuickScanDirsAt = now;
  return candidates;
}

export interface NativeFolderPickerResult {
  path: string | null;
  cancelled: boolean;
  error?: string;
}

export async function openNativeFolderPicker(
  title = '选择文件夹',
  initialDir?: string,
): Promise<NativeFolderPickerResult> {
  if (process.platform === 'win32') {
    const titleB64 = Buffer.from(title, 'utf8').toString('base64');
    const initDirB64 =
      initialDir && fs.existsSync(initialDir)
        ? Buffer.from(path.resolve(initialDir), 'utf8').toString('base64')
        : '';
    const psScript = `
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()

$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$owner.ShowInTaskbar = $false
$owner.Opacity = 0
$owner.Width = 1
$owner.Height = 1

$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${titleB64}'))
$dlg.ShowNewFolderButton = $false
if ('${initDirB64}'.Length -gt 0) {
  try {
    $init = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${initDirB64}'))
    if ($init -and (Test-Path -LiteralPath $init)) { $dlg.SelectedPath = $init }
  } catch {}
}

$owner.Show()
$owner.Activate()
$res = $dlg.ShowDialog($owner)
$owner.Close()
$owner.Dispose()

if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.SelectedPath) {
  [Console]::Out.Write($dlg.SelectedPath)
}
`;
    try {
      const selected = await runPowerShellEncoded(psScript, 180_000);
      return selected ? { path: path.resolve(selected), cancelled: false } : { path: null, cancelled: true };
    } catch (err) {
      return { path: null, cancelled: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  if (process.platform === 'darwin') {
    const safeTitle = title.replace(/"/g, '\\"');
    const defaultLoc =
      initialDir && fs.existsSync(initialDir)
        ? `default location POSIX file "${path.resolve(initialDir).replace(/"/g, '\\"')}"`
        : '';
    const appleScript = `POSIX path of (choose folder with prompt "${safeTitle}" ${defaultLoc})`;
    return new Promise((resolve) => {
      execFile('osascript', ['-e', appleScript], { encoding: 'utf8', timeout: 180_000 }, (err, stdout, stderr) => {
        if (err) {
          const msg = stderr?.trim() || err.message;
          if (msg.includes('-128') || msg.toLowerCase().includes('user canceled')) {
            return resolve({ path: null, cancelled: true });
          }
          return resolve({ path: null, cancelled: false, error: msg });
        }
        const p = (stdout || '').trim();
        resolve(p ? { path: p, cancelled: false } : { path: null, cancelled: true });
      });
    });
  }

  return new Promise((resolve) => {
    const args = ['--file-selection', '--directory', `--title=${title}`];
    if (initialDir && fs.existsSync(initialDir)) {
      args.push(`--filename=${path.resolve(initialDir)}/`);
    }
    execFile('zenity', args, { encoding: 'utf8', timeout: 180_000 }, (err, stdout) => {
      if (!err && stdout?.trim()) {
        return resolve({ path: path.resolve(stdout.trim()), cancelled: false });
      }
      if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') {
        return resolve({ path: null, cancelled: false, error: '未检测到系统目录选择器 (zenity)，请手动粘贴目录路径。' });
      }
      resolve({ path: null, cancelled: true });
    });
  });
}

export interface NativePickerResult {
  paths: string[];
  cancelled: boolean;
  error?: string;
}

export async function openNativePdfPicker(initialDir?: string): Promise<NativePickerResult> {
  if (process.platform === 'win32') {
    const initDirB64 =
      initialDir && fs.existsSync(initialDir)
        ? Buffer.from(path.resolve(initialDir), 'utf8').toString('base64')
        : '';
    const psScript = `
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()

$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$owner.ShowInTaskbar = $false
$owner.Opacity = 0
$owner.Width = 1
$owner.Height = 1

$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = '选择要划词翻译阅读的 PDF 文献（支持按住 Ctrl/Shift 多选）'
$dlg.Filter = 'PDF 文献 (*.pdf)|*.pdf|所有文件 (*.*)|*.*'
$dlg.Multiselect = $true
$dlg.CheckFileExists = $true
$dlg.DereferenceLinks = $true
$dlg.RestoreDirectory = $true

$initDir = ''
if ('${initDirB64}'.Length -gt 0) {
  try { $initDir = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${initDirB64}')) } catch {}
}
if (-not $initDir -or -not (Test-Path -LiteralPath $initDir)) {
  $initDir = [Environment]::GetFolderPath('Desktop')
}
if ($initDir -and (Test-Path -LiteralPath $initDir)) {
  $dlg.InitialDirectory = $initDir
}

$owner.Show()
$owner.Activate()
$res = $dlg.ShowDialog($owner)
$owner.Close()
$owner.Dispose()

if ($res -eq [System.Windows.Forms.DialogResult]::OK) {
  $arr = @($dlg.FileNames)
  [Console]::Out.Write((ConvertTo-Json -InputObject $arr -Compress))
}
`;
    try {
      const raw = await runPowerShellEncoded(psScript, 180_000);
      if (!raw) return { paths: [], cancelled: true };
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : typeof parsed === 'string' ? [parsed] : [];
      const paths = list
        .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
        .map((p) => path.resolve(p));
      return { paths, cancelled: paths.length === 0 };
    } catch (err) {
      return {
        paths: [],
        cancelled: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  if (process.platform === 'darwin') {
    const defaultLoc =
      initialDir && fs.existsSync(initialDir)
        ? `default location POSIX file "${path.resolve(initialDir).replace(/"/g, '\\"')}"`
        : 'default location (path to desktop folder)';
    const appleScript =
      `set chosen to choose file with prompt "选择要阅读的 PDF 文献" of type {"com.adobe.pdf"} ${defaultLoc} with multiple selections allowed\n` +
      'set out to ""\n' +
      'repeat with f in chosen\n' +
      '  set out to out & POSIX path of f & linefeed\n' +
      'end repeat\n' +
      'return out';
    return new Promise((resolve) => {
      execFile('osascript', ['-e', appleScript], { encoding: 'utf8', timeout: 180_000 }, (err, stdout, stderr) => {
        if (err) {
          const msg = stderr?.trim() || err.message;
          if (msg.includes('-128') || msg.toLowerCase().includes('user canceled')) {
            return resolve({ paths: [], cancelled: true });
          }
          return resolve({ paths: [], cancelled: false, error: msg });
        }
        const paths = (stdout || '')
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        resolve({ paths, cancelled: paths.length === 0 });
      });
    });
  }

  // Linux best-effort zenity -> kdialog fallback
  return new Promise((resolve) => {
    const startArg =
      initialDir && fs.existsSync(initialDir)
        ? `--filename=${path.resolve(initialDir)}/`
        : `--filename=${path.join(os.homedir(), 'Desktop')}/`;
    execFile(
      'zenity',
      ['--file-selection', '--multiple', '--separator=\n', startArg, '--file-filter=PDF (*.pdf) | *.pdf'],
      { encoding: 'utf8', timeout: 180_000 },
      (err, stdout) => {
        if (!err) {
          const paths = (stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
          return resolve({ paths, cancelled: paths.length === 0 });
        }
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          return resolve({
            paths: [],
            cancelled: false,
            error: '未找到系统文件选择器 (zenity)，请使用「网页选择器导入」或直接拖拽 PDF。',
          });
        }
        resolve({ paths: [], cancelled: true });
      },
    );
  });
}

export function resolveDefaultExportDir(): string {
  const dirs = resolveQuickScanDirs();
  const desktop = dirs.find((d) => d.label === '桌面')?.dir;
  const base = desktop || path.join(os.homedir(), 'Desktop');
  if (fs.existsSync(base)) {
    return path.join(base, '文献组会汇报');
  }
  return path.join(os.homedir(), '文献组会汇报');
}

export async function saveNativeFileDialog(options: {
  defaultDir: string;
  defaultName: string;
  title: string;
  filterLabel: string;
  ext: string;
}): Promise<string | null> {
  const { defaultDir, defaultName, title, filterLabel, ext } = options;
  const cleanExt = ext.replace(/^\./, '').toLowerCase();

  if (process.platform === 'win32') {
    const dirB64 = Buffer.from(defaultDir, 'utf8').toString('base64');
    const nameB64 = Buffer.from(defaultName, 'utf8').toString('base64');
    const titleB64 = Buffer.from(title, 'utf8').toString('base64');
    const filterStr = `${filterLabel} (*.${cleanExt})|*.${cleanExt}|所有文件 (*.*)|*.*`;
    const filterB64 = Buffer.from(filterStr, 'utf8').toString('base64');
    const psScript = `
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()

$initDir = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${dirB64}'))
$initName = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${nameB64}'))
$dlgTitle = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${titleB64}'))
$dlgFilter = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${filterB64}'))

$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$owner.ShowInTaskbar = $false
$owner.Opacity = 0
$owner.Width = 1
$owner.Height = 1

$dlg = New-Object System.Windows.Forms.SaveFileDialog
$dlg.Title = $dlgTitle
$dlg.Filter = $dlgFilter
$dlg.DefaultExt = '${cleanExt}'
$dlg.AddExtension = $true
$dlg.RestoreDirectory = $true
if ($initDir -and (Test-Path -LiteralPath $initDir)) {
  $dlg.InitialDirectory = $initDir
} else {
  $desk = [Environment]::GetFolderPath('Desktop')
  if ($desk -and (Test-Path -LiteralPath $desk)) { $dlg.InitialDirectory = $desk }
}
$dlg.FileName = $initName

$owner.Show()
$owner.Activate()
$res = $dlg.ShowDialog($owner)
$owner.Close()
$owner.Dispose()

if ($res -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::Out.Write($dlg.FileName)
}
`;
    try {
      const selected = await runPowerShellEncoded(psScript, 180_000);
      return selected ? path.resolve(selected) : null;
    } catch {
      return null;
    }
  }

  if (process.platform === 'darwin') {
    const safeTitle = title.replace(/"/g, '\\"');
    const safeName = defaultName.replace(/"/g, '\\"');
    const appleScript = `POSIX path of (choose file name with prompt "${safeTitle}" default name "${safeName}")`;
    return new Promise((resolve) => {
      execFile('osascript', ['-e', appleScript], { encoding: 'utf8', timeout: 120_000 }, (err, stdout) => {
        if (err || !stdout?.trim()) return resolve(null);
        resolve(stdout.trim());
      });
    });
  }

  return path.join(defaultDir, defaultName);
}

export async function saveNativeMarkdownDialog(
  defaultDir: string,
  defaultName: string,
): Promise<string | null> {
  return saveNativeFileDialog({
    defaultDir,
    defaultName,
    title: '导出双语文献翻译笔记 (Markdown)',
    filterLabel: 'Markdown 文件',
    ext: 'md',
  });
}

export async function openLocalPathInOs(targetPath: string, revealInFolder = false): Promise<void> {
  const absPath = path.resolve(targetPath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`目标文件或目录不存在：${absPath}`);
  }
  const st = fs.statSync(absPath);
  if (st.isFile()) {
    const ext = path.extname(absPath).toLowerCase();
    if (!['.pptx', '.md', '.pdf', '.txt'].includes(ext)) {
      throw new Error(`出于安全限制，仅允许打开 .pptx / .md / .pdf / .txt 文件（当前：${ext}）`);
    }
  }

  if (process.platform === 'win32') {
    if (revealInFolder && st.isFile()) {
      const pB64 = Buffer.from(absPath, 'utf8').toString('base64');
      const psScript = `
$ProgressPreference = 'SilentlyContinue'
$p = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${pB64}'))
Start-Process -FilePath 'explorer.exe' -ArgumentList @("/select,\`"$p\`"")
`;
      await runPowerShellEncoded(psScript, 15_000);
      return;
    }
    const pB64 = Buffer.from(absPath, 'utf8').toString('base64');
    const psScript = `
$ProgressPreference = 'SilentlyContinue'
$p = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${pB64}'))
Start-Process -FilePath $p
`;
    await runPowerShellEncoded(psScript, 15_000);
    return;
  }

  if (process.platform === 'darwin') {
    const args = revealInFolder && st.isFile() ? ['-R', absPath] : [absPath];
    await new Promise<void>((resolve, reject) => {
      execFile('open', args, (err) => (err ? reject(err) : resolve()));
    });
    return;
  }

  const target = revealInFolder && st.isFile() ? path.dirname(absPath) : absPath;
  await new Promise<void>((resolve, reject) => {
    execFile('xdg-open', [target], (err) => (err ? reject(err) : resolve()));
  });
}
