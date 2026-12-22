import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { detectSystemProxy } from './translator.js';
import type {
  ContextPdfEntry,
  DocHighlightsFile,
  PdfHighlightNote,
  PublicTranslatorSettings,
  RecentPdfEntry,
  TranslatorSettings,
} from './types.js';

export const MAX_PDF_BYTES = 150 * 1024 * 1024; // 150 MiB

interface AppStateFile {
  activePath?: string;
  activeOpenedAt?: number;
  recentFiles: RecentPdfEntry[];
}

export const DEFAULT_SETTINGS: TranslatorSettings = {
  engine: 'google',
  targetLang: 'zh-CN',
  selectActionMode: 'menu',
  autoTranslateOnSelect: false,
  cleanPdfLineBreaks: true,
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
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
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

function maskSecret(secret: string): string {
  const s = secret.trim();
  if (!s) return '';
  if (s.length <= 8) return '••••••••';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

export function toPublicSettings(s: TranslatorSettings): PublicTranslatorSettings {
  const { llmApiKey, deeplApiKey, zoteroApiKey, ...rest } = s;
  return {
    ...rest,
    hasLlmApiKey: Boolean(llmApiKey.trim()),
    llmApiKeyMasked: maskSecret(llmApiKey),
    hasDeeplApiKey: Boolean(deeplApiKey.trim()),
    deeplApiKeyMasked: maskSecret(deeplApiKey),
    hasZoteroApiKey: Boolean(zoteroApiKey.trim()),
    zoteroApiKeyMasked: maskSecret(zoteroApiKey),
    detectedSystemProxy: detectSystemProxy(),
  };
}

export class ReaderStore {
  readonly dataDir: string;
  readonly highlightsDir: string;
  readonly uploadsDir: string;
  private readonly settingsPath: string;
  private readonly statePath: string;
  private readonly contextPdfsPath: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.highlightsDir = path.join(dataDir, 'highlights');
    this.uploadsDir = path.join(dataDir, 'uploads');
    this.settingsPath = path.join(dataDir, 'settings.json');
    this.statePath = path.join(dataDir, 'state.json');
    this.contextPdfsPath = path.join(dataDir, 'context-pdfs.json');

    fs.mkdirSync(this.highlightsDir, { recursive: true });
    fs.mkdirSync(this.uploadsDir, { recursive: true });
  }

  getSettings(): TranslatorSettings {
    try {
      if (fs.existsSync(this.settingsPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8')) as Partial<TranslatorSettings>;
        return { ...DEFAULT_SETTINGS, ...parsed };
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

  getActivePath(): string | undefined {
    const st = this.readState();
    if (st.activePath && fs.existsSync(st.activePath)) return st.activePath;
    return undefined;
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
}

export async function openNativePdfPicker(): Promise<string[]> {
  if (process.platform === 'win32') {
    const psScript = `
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = '选择要划词翻译阅读的 PDF 文献（支持按住 Ctrl/Shift 多选）'
$dlg.Filter = 'PDF 文献 (*.pdf)|*.pdf|所有文件 (*.*)|*.*'
$dlg.Multiselect = $true
$dlg.CheckFileExists = $true
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  $dlg.FileNames | ForEach-Object { [Console]::Out.WriteLine($_) }
}
`;
    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-STA', '-Command', psScript],
        { encoding: 'utf8', windowsHide: true, timeout: 120_000 },
        (err, stdout) => {
          if (err || !stdout) {
            resolve([]);
            return;
          }
          resolve(
            stdout
              .split(/\r?\n/)
              .map((s) => s.trim())
              .filter(Boolean),
          );
        },
      );
    });
  }

  if (process.platform === 'darwin') {
    const appleScript =
      'set chosen to choose file with prompt "选择要阅读的 PDF 文献" of type {"com.adobe.pdf"} with multiple selections allowed\n' +
      'set out to ""\n' +
      'repeat with f in chosen\n' +
      '  set out to out & POSIX path of f & linefeed\n' +
      'end repeat\n' +
      'return out';
    return new Promise((resolve) => {
      execFile('osascript', ['-e', appleScript], { encoding: 'utf8', timeout: 120_000 }, (err, stdout) => {
        if (err || !stdout) return resolve([]);
        resolve(stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean));
      });
    });
  }

  // Linux best-effort zenity fallback
  return new Promise((resolve) => {
    execFile(
      'zenity',
      ['--file-selection', '--multiple', '--separator=\n', '--file-filter=PDF (*.pdf) | *.pdf'],
      { encoding: 'utf8', timeout: 120_000 },
      (err, stdout) => {
        if (err || !stdout) return resolve([]);
        resolve(stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean));
      },
    );
  });
}

export async function saveNativeMarkdownDialog(
  defaultDir: string,
  defaultName: string,
): Promise<string | null> {
  if (process.platform === 'win32') {
    const safeDir = defaultDir.replace(/'/g, "''");
    const safeName = defaultName.replace(/'/g, "''");
    const psScript = `
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.SaveFileDialog
$dlg.Title = '导出双语文献翻译笔记 (Markdown)'
$dlg.Filter = 'Markdown 文件 (*.md)|*.md|所有文件 (*.*)|*.*'
$dlg.InitialDirectory = '${safeDir}'
$dlg.FileName = '${safeName}'
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::Out.WriteLine($dlg.FileName)
}
`;
    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-STA', '-Command', psScript],
        { encoding: 'utf8', windowsHide: true, timeout: 120_000 },
        (err, stdout) => {
          if (err || !stdout?.trim()) {
            resolve(null);
            return;
          }
          resolve(stdout.trim());
        },
      );
    });
  }

  if (process.platform === 'darwin') {
    const safeName = defaultName.replace(/"/g, '\\"');
    const appleScript = `POSIX path of (choose file name with prompt "导出双语文献翻译笔记" default name "${safeName}")`;
    return new Promise((resolve) => {
      execFile('osascript', ['-e', appleScript], { encoding: 'utf8', timeout: 120_000 }, (err, stdout) => {
        if (err || !stdout?.trim()) return resolve(null);
        resolve(stdout.trim());
      });
    });
  }

  return path.join(defaultDir, defaultName);
}
