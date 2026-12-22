import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { proxyAwareRequest } from './translator.js';
import type {
  HighlightColor,
  PdfHighlightNote,
  TranslatorSettings,
  ZoteroAnnotationInfo,
  ZoteroAttachmentInfo,
  ZoteroCollection,
  ZoteroItemDetail,
  ZoteroItemSummary,
  ZoteroNoteInfo,
  ZoteroStatus,
} from './types.js';

const ZOTERO_KEY_ALPHABET = '23456789ABCDEFGHIJKLMNPQRSTUVWXYZ';

const HIGHLIGHT_HEX: Record<HighlightColor, string> = {
  yellow: '#ffd400',
  blue: '#2ea8e5',
  green: '#5fb236',
  pink: '#ff6666',
  purple: '#a28ae5',
};

interface ZoteroProfilePrefs {
  dataDir: string;
  baseAttachmentPath: string | null;
}

interface SnapshotCache {
  dataDir: string;
  signature: string;
  collections: ZoteroCollection[];
  items: ZoteroItemSummary[];
  itemsByKey: Map<string, ZoteroItemSummary>;
  itemsById: Map<number, ZoteroItemSummary>;
  attachmentsByKey: Map<string, ZoteroAttachmentInfo>;
  attachmentsByPath: Map<string, ZoteroAttachmentInfo>;
  notesByParentId: Map<number, ZoteroNoteInfo[]>;
  annotationsByAttachmentId: Map<number, ZoteroAnnotationInfo[]>;
  allTags: Array<{ name: string; count: number }>;
}

function unescapeJsPrefString(raw: string): string {
  return raw.replace(/\\\\/g, '\\').replace(/\\"/g, '"');
}

export function detectZoteroProfilePrefs(): ZoteroProfilePrefs {
  const fallback: ZoteroProfilePrefs = {
    dataDir: path.join(os.homedir(), 'Zotero'),
    baseAttachmentPath: null,
  };

  const profileRoots: string[] = [];
  if (process.platform === 'win32' && process.env.APPDATA) {
    profileRoots.push(path.join(process.env.APPDATA, 'Zotero', 'Zotero', 'Profiles'));
  } else if (process.platform === 'darwin') {
    profileRoots.push(path.join(os.homedir(), 'Library', 'Application Support', 'Zotero', 'Profiles'));
  } else {
    profileRoots.push(path.join(os.homedir(), '.zotero', 'zotero'));
  }

  for (const root of profileRoots) {
    if (!fs.existsSync(root)) continue;
    try {
      const dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
      for (const dir of dirs) {
        const prefsPath = path.join(root, dir.name, 'prefs.js');
        if (!fs.existsSync(prefsPath)) continue;
        const content = fs.readFileSync(prefsPath, 'utf8');
        const useCustom = /user_pref\("extensions\.zotero\.useDataDir",\s*true\);/.test(content);
        const dataDirMatch = content.match(/user_pref\("extensions\.zotero\.dataDir",\s*"([^"]+)"\);/);
        const baseAttMatch = content.match(
          /user_pref\("extensions\.zotero\.baseAttachmentPath",\s*"([^"]+)"\);/,
        );

        let dataDir = fallback.dataDir;
        if (useCustom && dataDirMatch?.[1]) {
          const candidate = unescapeJsPrefString(dataDirMatch[1]);
          if (fs.existsSync(path.join(candidate, 'zotero.sqlite'))) {
            dataDir = candidate;
          }
        }
        const baseAttachmentPath = baseAttMatch?.[1]
          ? unescapeJsPrefString(baseAttMatch[1])
          : null;
        return { dataDir, baseAttachmentPath };
      }
    } catch {
      // Ignore profile read errors
    }
  }

  return fallback;
}

function stripHtmlToPlain(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function extractYear(dateStr: string): string {
  const m = dateStr.match(/\b(19|20)\d{2}\b/);
  return m ? m[0] : '';
}

function formatUtcTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

function generateZoteroKey(): string {
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += ZOTERO_KEY_ALPHABET[bytes[i] % ZOTERO_KEY_ALPHABET.length];
  }
  return out;
}

function formatAuthorShort(authors: string[]): string {
  if (authors.length === 0) return 'Unknown';
  if (authors.length === 1) return authors[0];
  if (authors.length === 2) return `${authors[0]} & ${authors[1]}`;
  return `${authors[0]} et al.`;
}

function buildCitations(item: ZoteroItemSummary): { apa: string; gbt: string; bibtex: string } {
  const year = item.year || 'n.d.';
  const authorsApa =
    item.authors.length === 0
      ? 'Unknown.'
      : item.authors.length <= 5
        ? item.authors.join(', ')
        : `${item.authors.slice(0, 3).join(', ')}, ... ${item.authors[item.authors.length - 1]}`;
  const doiSuffix = item.doi ? ` https://doi.org/${item.doi}` : '';
  const pubPart = item.publication ? ` *${item.publication}*.` : '';
  const apa = `${authorsApa} (${year}). ${item.title}.${pubPart}${doiSuffix}`.trim();

  const authorsGbt =
    item.authors.length === 0
      ? '佚名'
      : item.authors.length <= 3
        ? item.authors.join(', ')
        : `${item.authors.slice(0, 3).join(', ')}, 等`;
  const gbt = `${authorsGbt}. ${item.title}[J]. ${item.publication || 'Journal'}, ${year}.${item.doi ? ` DOI: ${item.doi}.` : ''}`;

  const firstLast = (item.authors[0] || 'paper')
    .split(/[,\s]+/)[0]
    .replace(/[^A-Za-z0-9]/g, '')
    .toLowerCase() || 'paper';
  const citeKey = `${firstLast}${year}_${item.key.slice(0, 4).toLowerCase()}`;
  const bibLines = [
    `@article{${citeKey},`,
    `  title = {${item.title}},`,
    item.authors.length > 0 ? `  author = {${item.authors.join(' and ')}},` : null,
    item.publication ? `  journal = {${item.publication}},` : null,
    item.year ? `  year = {${item.year}},` : null,
    item.doi ? `  doi = {${item.doi}},` : null,
    `}`,
  ].filter(Boolean);

  return { apa, gbt, bibtex: bibLines.join('\n') };
}

function buildNoteEntriesHtml(highlights: PdfHighlightNote[]): string {
  const blocks: string[] = [];
  for (const h of highlights) {
    const timeStr = new Date(h.updatedAt || h.createdAt).toLocaleString('zh-CN', {
      hour12: false,
    });
    const colorHex = HIGHLIGHT_HEX[h.color] || '#ffd400';
    const origHtml = escapeHtml(h.cleanedText || h.originalText).replace(/\n/g, '<br>');
    const transTrimmed = (h.translatedText || '').trim();
    const transHtml = transTrimmed
      ? `<p><strong>译文：</strong>${escapeHtml(transTrimmed).replace(/\n/g, '<br>')}</p>`
      : '';
    const commentHtml = h.comment?.trim()
      ? `<p><strong>批注：</strong>${escapeHtml(h.comment.trim()).replace(/\n/g, '<br>')}</p>`
      : '';

    blocks.push(
      `<div data-translator-highlight="${escapeHtml(h.id)}">` +
        `<p><span style="background-color:${colorHex};padding:1px 5px;border-radius:3px;"><strong>P.${h.pageNum}</strong></span> ` +
        `<span style="color:#666;font-size:0.88em;">[${escapeHtml(h.engine)} · ${escapeHtml(timeStr)}]</span></p>` +
        `<blockquote><p>${origHtml}</p></blockquote>` +
        transHtml +
        commentHtml +
        `<hr/></div>`,
    );
  }
  return blocks.join('\n');
}

function wrapZoteroNoteDocument(title: string, innerHtml: string): string {
  return `<div class="zotero-note znv1"><div data-schema-version="9"><h2>${escapeHtml(title)}</h2>\n${innerHtml}</div></div>`;
}

function appendToExistingZoteroNoteHtml(existingHtml: string, appendedHtml: string): string {
  const closeIdx = existingHtml.lastIndexOf('</div></div>');
  if (closeIdx >= 0) {
    return `${existingHtml.slice(0, closeIdx)}\n${appendedHtml}\n</div></div>`;
  }
  return `${existingHtml}\n${appendedHtml}`;
}

function formatZoteroSortIndex(pageNum: number, pdfRects?: Array<[number, number, number, number]>): string {
  const pageIdx = Math.max(0, pageNum - 1);
  const topY = pdfRects?.[0] ? Math.max(0, Math.round(1000 - pdfRects[0][3])) : 0;
  return `${String(pageIdx).padStart(5, '0')}|${String(topY).padStart(6, '0')}|00001`;
}

export class ZoteroService {
  private readonly profilePrefs: ZoteroProfilePrefs;
  private cache: SnapshotCache | null = null;

  constructor() {
    this.profilePrefs = detectZoteroProfilePrefs();
  }

  resolveDataDir(settings?: Pick<TranslatorSettings, 'zoteroDataDir'>): string {
    const custom = settings?.zoteroDataDir?.trim();
    if (custom) return path.resolve(custom);
    return this.profilePrefs.dataDir;
  }

  invalidateCache(): void {
    this.cache = null;
  }

  async pingLocalApi(): Promise<boolean> {
    return new Promise((resolve) => {
      const req = http.get(
        { host: '127.0.0.1', port: 23119, path: '/connector/ping', timeout: 600 },
        (res) => {
          res.resume();
          resolve((res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 400);
        },
      );
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
      req.on('error', () => resolve(false));
    });
  }

  isZoteroProcessRunning(): boolean {
    if (process.platform === 'win32') {
      try {
        const out = execFileSync(
          'tasklist',
          ['/FI', 'IMAGENAME eq zotero.exe', '/NH'],
          { encoding: 'utf8', timeout: 2500, windowsHide: true },
        );
        return /zotero\.exe/i.test(out);
      } catch {
        return false;
      }
    }
    try {
      const out = execFileSync('pgrep', ['-x', 'zotero'], { encoding: 'utf8', timeout: 2000 });
      return out.trim().length > 0;
    } catch {
      return false;
    }
  }

  private resolveAttachmentPath(
    dataDir: string,
    attKey: string,
    rawPath: string | null,
  ): { resolvedPath: string | null; fileName: string; exists: boolean } {
    if (!rawPath) {
      // Check storage/<attKey> for any PDF file
      const folder = path.join(dataDir, 'storage', attKey);
      if (fs.existsSync(folder)) {
        try {
          const pdf = fs
            .readdirSync(folder)
            .find((f) => f.toLowerCase().endsWith('.pdf'));
          if (pdf) {
            const p = path.join(folder, pdf);
            return { resolvedPath: p, fileName: pdf, exists: true };
          }
        } catch {
          // ignore
        }
      }
      return { resolvedPath: null, fileName: '', exists: false };
    }

    if (rawPath.startsWith('storage:')) {
      const rel = rawPath.slice('storage:'.length);
      const full = path.join(dataDir, 'storage', attKey, rel);
      const exists = fs.existsSync(full);
      return { resolvedPath: full, fileName: path.basename(rel), exists };
    }

    if (rawPath.startsWith('attachments:')) {
      const rel = rawPath.slice('attachments:'.length);
      const base = this.profilePrefs.baseAttachmentPath;
      if (base) {
        const full = path.resolve(base, rel);
        return { resolvedPath: full, fileName: path.basename(rel), exists: fs.existsSync(full) };
      }
      return { resolvedPath: null, fileName: path.basename(rel), exists: false };
    }

    // Linked absolute path
    const resolved = path.resolve(rawPath);
    return {
      resolvedPath: resolved,
      fileName: path.basename(resolved),
      exists: fs.existsSync(resolved),
    };
  }

  private loadSnapshot(
    settings?: Pick<TranslatorSettings, 'zoteroDataDir'> & { zoteroConnected?: boolean },
  ): SnapshotCache {
    if (settings?.zoteroConnected === false) {
      throw new Error('尚未连接 Zotero 文献库，请先在连接向导中授权并选择你的本地 Zotero 数据目录。');
    }
    const dataDir = this.resolveDataDir(settings);
    const sqlitePath = path.join(dataDir, 'zotero.sqlite');
    if (!fs.existsSync(sqlitePath)) {
      throw new Error(`未找到 Zotero 数据库：${sqlitePath}`);
    }

    const stMain = fs.statSync(sqlitePath);
    const walPath = `${sqlitePath}-wal`;
    const stWal = fs.existsSync(walPath) ? fs.statSync(walPath) : null;
    const signature = `${stMain.mtimeMs}:${stMain.size}:${stWal?.mtimeMs ?? 0}:${stWal?.size ?? 0}`;

    if (this.cache && this.cache.dataDir === dataDir && this.cache.signature === signature) {
      return this.cache;
    }

    // WAL-safe read-only snapshot copy so Zotero Desktop is NEVER locked
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zot-snap-'));
    let db: DatabaseSync | null = null;
    try {
      for (const name of ['zotero.sqlite', 'zotero.sqlite-wal', 'zotero.sqlite-shm']) {
        const src = path.join(dataDir, name);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, path.join(tmpDir, name));
        }
      }
      db = new DatabaseSync(path.join(tmpDir, 'zotero.sqlite'), { readOnly: true });

      // 1. Collections
      const rawCollections = db
        .prepare(
          `SELECT collectionID, collectionName, parentCollectionID, key
           FROM collections
           WHERE collectionID NOT IN (SELECT collectionID FROM deletedCollections)
           ORDER BY collectionName COLLATE NOCASE`,
        )
        .all() as Array<{
        collectionID: number;
        collectionName: string;
        parentCollectionID: number | null;
        key: string;
      }>;

      const colKeyById = new Map<number, string>();
      const colNameById = new Map<number, string>();
      for (const c of rawCollections) {
        colKeyById.set(c.collectionID, c.key);
        colNameById.set(c.collectionID, c.collectionName);
      }

      // 2. Collection memberships
      const colItemsRows = db
        .prepare('SELECT collectionID, itemID FROM collectionItems')
        .all() as Array<{ collectionID: number; itemID: number }>;
      const colsByItemId = new Map<number, number[]>();
      for (const r of colItemsRows) {
        let list = colsByItemId.get(r.itemID);
        if (!list) {
          list = [];
          colsByItemId.set(r.itemID, list);
        }
        list.push(r.collectionID);
      }

      // 3. Tags
      const tagRows = db
        .prepare(
          `SELECT it.itemID, t.name
           FROM itemTags it
           JOIN tags t ON t.tagID = it.tagID`,
        )
        .all() as Array<{ itemID: number; name: string }>;
      const tagsByItemId = new Map<number, string[]>();
      const tagCounts = new Map<string, number>();
      for (const r of tagRows) {
        let list = tagsByItemId.get(r.itemID);
        if (!list) {
          list = [];
          tagsByItemId.set(r.itemID, list);
        }
        list.push(r.name);
      }

      // 4. Creators
      const creatorRows = db
        .prepare(
          `SELECT ic.itemID, c.firstName, c.lastName, c.fieldMode
           FROM itemCreators ic
           JOIN creators c ON c.creatorID = ic.creatorID
           ORDER BY ic.itemID, ic.orderIndex`,
        )
        .all() as Array<{
        itemID: number;
        firstName: string | null;
        lastName: string | null;
        fieldMode: number | null;
      }>;
      const authorsByItemId = new Map<number, string[]>();
      for (const r of creatorRows) {
        const name =
          r.fieldMode === 1 || !r.firstName
            ? (r.lastName || '').trim()
            : `${r.firstName.trim()} ${(r.lastName || '').trim()}`.trim();
        if (!name) continue;
        let list = authorsByItemId.get(r.itemID);
        if (!list) {
          list = [];
          authorsByItemId.set(r.itemID, list);
        }
        list.push(name);
      }

      // 5. Key fields (title, date, publicationTitle, bookTitle, proceedingsTitle, DOI, url, abstractNote)
      const fieldRows = db
        .prepare(
          `SELECT d.itemID, f.fieldName, v.value
           FROM itemData d
           JOIN fields f ON d.fieldID = f.fieldID
           JOIN itemDataValues v ON d.valueID = v.valueID
           WHERE f.fieldName IN ('title', 'date', 'publicationTitle', 'bookTitle', 'proceedingsTitle', 'DOI', 'url', 'abstractNote')`,
        )
        .all() as Array<{ itemID: number; fieldName: string; value: string }>;
      const fieldsByItemId = new Map<number, Record<string, string>>();
      for (const r of fieldRows) {
        let obj = fieldsByItemId.get(r.itemID);
        if (!obj) {
          obj = {};
          fieldsByItemId.set(r.itemID, obj);
        }
        obj[r.fieldName] = r.value;
      }

      // 6. PDF Attachments
      const attRows = db
        .prepare(
          `SELECT a.itemID, i.key AS attKey, a.parentItemID, pi.key AS parentKey, a.linkMode, a.contentType, a.path
           FROM itemAttachments a
           JOIN items i ON i.itemID = a.itemID
           LEFT JOIN items pi ON pi.itemID = a.parentItemID
           WHERE a.itemID NOT IN (SELECT itemID FROM deletedItems)
             AND (a.contentType = 'application/pdf' OR lower(COALESCE(a.path, '')) LIKE '%.pdf')`,
        )
        .all() as Array<{
        itemID: number;
        attKey: string;
        parentItemID: number | null;
        parentKey: string | null;
        linkMode: number;
        contentType: string | null;
        path: string | null;
      }>;

      const attachmentsByParentId = new Map<number, ZoteroAttachmentInfo[]>();
      const attachmentsByKey = new Map<string, ZoteroAttachmentInfo>();
      const attachmentsByPath = new Map<string, ZoteroAttachmentInfo>();

      for (const r of attRows) {
        const { resolvedPath, fileName, exists } = this.resolveAttachmentPath(
          dataDir,
          r.attKey,
          r.path,
        );
        const att: ZoteroAttachmentInfo = {
          itemID: r.itemID,
          key: r.attKey,
          parentItemID: r.parentItemID,
          parentKey: r.parentKey,
          linkMode: r.linkMode,
          contentType: r.contentType || 'application/pdf',
          rawPath: r.path || '',
          resolvedPath,
          fileName: fileName || `${r.attKey}.pdf`,
          exists,
        };
        attachmentsByKey.set(att.key, att);
        if (resolvedPath) {
          const pathKey = process.platform === 'win32' ? resolvedPath.toLowerCase() : resolvedPath;
          attachmentsByPath.set(pathKey, att);
        }
        const ownerId = r.parentItemID ?? r.itemID;
        let list = attachmentsByParentId.get(ownerId);
        if (!list) {
          list = [];
          attachmentsByParentId.set(ownerId, list);
        }
        list.push(att);
      }

      // 7. Child Notes
      const noteRows = db
        .prepare(
          `SELECT n.itemID, i.key, n.parentItemID, n.title, n.note, i.dateModified
           FROM itemNotes n
           JOIN items i ON i.itemID = n.itemID
           WHERE n.itemID NOT IN (SELECT itemID FROM deletedItems)
           ORDER BY i.dateModified DESC`,
        )
        .all() as Array<{
        itemID: number;
        key: string;
        parentItemID: number | null;
        title: string | null;
        note: string | null;
        dateModified: string;
      }>;
      const notesByParentId = new Map<number, ZoteroNoteInfo[]>();
      for (const r of noteRows) {
        if (r.parentItemID === null) continue;
        const html = r.note || '';
        const plainText = stripHtmlToPlain(html);
        const title = r.title?.trim() || plainText.split('\n')[0]?.slice(0, 80) || '无标题笔记';
        const info: ZoteroNoteInfo = {
          itemID: r.itemID,
          key: r.key,
          parentItemID: r.parentItemID,
          title,
          html,
          plainText,
          dateModified: r.dateModified,
        };
        let list = notesByParentId.get(r.parentItemID);
        if (!list) {
          list = [];
          notesByParentId.set(r.parentItemID, list);
        }
        list.push(info);
      }

      // 8. PDF Annotations
      const annRows = db
        .prepare(
          `SELECT an.itemID, i.key, an.parentItemID, an.type, an.text, an.comment, an.color, an.pageLabel, an.position, i.dateModified
           FROM itemAnnotations an
           JOIN items i ON i.itemID = an.itemID
           WHERE an.itemID NOT IN (SELECT itemID FROM deletedItems)
           ORDER BY an.sortIndex ASC`,
        )
        .all() as Array<{
        itemID: number;
        key: string;
        parentItemID: number;
        type: number;
        text: string | null;
        comment: string | null;
        color: string | null;
        pageLabel: string | null;
        position: string | null;
        dateModified: string;
      }>;
      const annotationsByAttachmentId = new Map<number, ZoteroAnnotationInfo[]>();
      for (const r of annRows) {
        let pageIndex = 0;
        let rects: Array<[number, number, number, number]> = [];
        try {
          const pos = JSON.parse(r.position || '{}') as {
            pageIndex?: number;
            rects?: Array<[number, number, number, number]>;
          };
          if (typeof pos.pageIndex === 'number') pageIndex = pos.pageIndex;
          if (Array.isArray(pos.rects)) rects = pos.rects;
        } catch {
          // ignore malformed position
        }
        const info: ZoteroAnnotationInfo = {
          itemID: r.itemID,
          key: r.key,
          parentAttachmentID: r.parentItemID,
          type: r.type,
          text: r.text || '',
          comment: r.comment || '',
          color: r.color || '#ffd400',
          pageLabel: r.pageLabel || String(pageIndex + 1),
          pageIndex,
          rects,
          dateModified: r.dateModified,
        };
        let list = annotationsByAttachmentId.get(r.parentItemID);
        if (!list) {
          list = [];
          annotationsByAttachmentId.set(r.parentItemID, list);
        }
        list.push(info);
      }

      // 9. Regular top-level items (plus standalone PDF attachments without parent)
      const itemRows = db
        .prepare(
          `SELECT i.itemID, i.key, t.typeName, i.dateAdded, i.dateModified
           FROM items i
           JOIN itemTypes t ON t.itemTypeID = i.itemTypeID
           LEFT JOIN itemAttachments a ON a.itemID = i.itemID
           WHERE i.itemID NOT IN (SELECT itemID FROM deletedItems)
             AND (
               t.typeName NOT IN ('attachment', 'note', 'annotation')
               OR (t.typeName = 'attachment' AND a.parentItemID IS NULL AND (a.contentType = 'application/pdf' OR lower(COALESCE(a.path, '')) LIKE '%.pdf'))
             )
           ORDER BY i.dateModified DESC`,
        )
        .all() as Array<{
        itemID: number;
        key: string;
        typeName: string;
        dateAdded: string;
        dateModified: string;
      }>;

      const items: ZoteroItemSummary[] = [];
      const itemsByKey = new Map<string, ZoteroItemSummary>();
      const itemsById = new Map<number, ZoteroItemSummary>();

      for (const r of itemRows) {
        const fields = fieldsByItemId.get(r.itemID) || {};
        const pdfs = attachmentsByParentId.get(r.itemID) || [];
        const existingPdf = pdfs.find((p) => p.exists) || pdfs[0] || null;
        const authors = authorsByItemId.get(r.itemID) || [];
        const colIds = colsByItemId.get(r.itemID) || [];
        const tags = tagsByItemId.get(r.itemID) || [];
        for (const t of tags) {
          tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
        }
        const notes = notesByParentId.get(r.itemID) || [];
        let annotationCount = 0;
        for (const pdf of pdfs) {
          annotationCount += annotationsByAttachmentId.get(pdf.itemID)?.length ?? 0;
        }

        const date = fields.date || '';
        const title =
          fields.title?.trim() ||
          (existingPdf?.fileName ? existingPdf.fileName.replace(/\.pdf$/i, '') : `Item ${r.key}`);
        const summary: ZoteroItemSummary = {
          itemID: r.itemID,
          key: r.key,
          itemType: r.typeName,
          title,
          authors,
          authorShort: formatAuthorShort(authors),
          year: extractYear(date),
          date,
          publication:
            fields.publicationTitle || fields.bookTitle || fields.proceedingsTitle || '',
          doi: fields.DOI || '',
          url: fields.url || '',
          abstract: fields.abstractNote || '',
          tags,
          collectionKeys: colIds.map((id) => colKeyById.get(id)).filter((x): x is string => Boolean(x)),
          collectionNames: colIds.map((id) => colNameById.get(id)).filter((x): x is string => Boolean(x)),
          dateAdded: r.dateAdded,
          dateModified: r.dateModified,
          hasPdf: Boolean(existingPdf && existingPdf.exists),
          pdfAttachment: existingPdf,
          allPdfAttachments: pdfs,
          noteCount: notes.length,
          annotationCount,
        };
        items.push(summary);
        itemsByKey.set(summary.key, summary);
        itemsById.set(summary.itemID, summary);
      }

      // Compute collection counts (including descendants)
      const childrenOfCol = new Map<number, number[]>();
      for (const c of rawCollections) {
        if (c.parentCollectionID !== null) {
          let list = childrenOfCol.get(c.parentCollectionID);
          if (!list) {
            list = [];
            childrenOfCol.set(c.parentCollectionID, list);
          }
          list.push(c.collectionID);
        }
      }

      const getDescendantColKeys = (colId: number): Set<string> => {
        const res = new Set<string>();
        const stack = [colId];
        while (stack.length > 0) {
          const cur = stack.pop()!;
          const key = colKeyById.get(cur);
          if (key) res.add(key);
          for (const child of childrenOfCol.get(cur) || []) {
            stack.push(child);
          }
        }
        return res;
      };

      const collections: ZoteroCollection[] = rawCollections.map((c) => {
        const colKeys = getDescendantColKeys(c.collectionID);
        let itemCount = 0;
        let pdfCount = 0;
        for (const it of items) {
          if (it.collectionKeys.some((k) => colKeys.has(k))) {
            itemCount++;
            if (it.hasPdf) pdfCount++;
          }
        }
        return {
          collectionID: c.collectionID,
          key: c.key,
          name: c.collectionName,
          parentCollectionID: c.parentCollectionID,
          parentKey: c.parentCollectionID !== null ? colKeyById.get(c.parentCollectionID) ?? null : null,
          itemCount,
          pdfCount,
        };
      });

      const allTags = Array.from(tagCounts.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
        .slice(0, 60);

      const snapshot: SnapshotCache = {
        dataDir,
        signature,
        collections,
        items,
        itemsByKey,
        itemsById,
        attachmentsByKey,
        attachmentsByPath,
        notesByParentId,
        annotationsByAttachmentId,
        allTags,
      };
      this.cache = snapshot;
      return snapshot;
    } finally {
      try {
        db?.close();
      } catch {
        // ignore
      }
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  async getStatus(settings: TranslatorSettings): Promise<ZoteroStatus> {
    const dataDir = this.resolveDataDir(settings);
    const sqlitePath = path.join(dataDir, 'zotero.sqlite');
    const webApiConfigured = Boolean(
      settings.zoteroUserId.trim() && settings.zoteroApiKey.trim(),
    );
    if (settings.zoteroConnected === false) {
      return {
        available: false,
        dataDir,
        sqlitePath,
        desktopRunning: false,
        localApiReachable: false,
        webApiConfigured,
        totalItems: 0,
        totalPdfs: 0,
        totalCollections: 0,
        error: '尚未连接 Zotero 文献库，请先在连接向导中选择并授权你的本地 Zotero 目录。',
      };
    }
    const [localApiReachable, processRunning] = await Promise.all([
      this.pingLocalApi(),
      Promise.resolve(this.isZoteroProcessRunning()),
    ]);
    const desktopRunning = localApiReachable || processRunning;

    try {
      const snap = this.loadSnapshot(settings);
      return {
        available: true,
        dataDir,
        sqlitePath,
        desktopRunning,
        localApiReachable,
        webApiConfigured,
        totalItems: snap.items.length,
        totalPdfs: snap.items.filter((i) => i.hasPdf).length,
        totalCollections: snap.collections.length,
      };
    } catch (err) {
      return {
        available: false,
        dataDir,
        sqlitePath,
        desktopRunning,
        localApiReachable,
        webApiConfigured,
        totalItems: 0,
        totalPdfs: 0,
        totalCollections: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  browseLibrary(
    settings: TranslatorSettings,
    options: {
      query?: string;
      collectionKey?: string;
      tag?: string;
      onlyWithPdf?: boolean;
      limit?: number;
    } = {},
  ): {
    collections: ZoteroCollection[];
    tags: Array<{ name: string; count: number }>;
    items: ZoteroItemSummary[];
    totalMatched: number;
  } {
    const snap = this.loadSnapshot(settings);
    let filtered = snap.items;

    if (options.collectionKey) {
      const targetCol = snap.collections.find((c) => c.key === options.collectionKey);
      if (targetCol) {
        const included = new Set<string>([targetCol.key]);
        let added = true;
        while (added) {
          added = false;
          for (const c of snap.collections) {
            if (c.parentKey && included.has(c.parentKey) && !included.has(c.key)) {
              included.add(c.key);
              added = true;
            }
          }
        }
        filtered = filtered.filter((it) => it.collectionKeys.some((k) => included.has(k)));
      }
    }

    if (options.tag) {
      const targetTag = options.tag.toLowerCase();
      filtered = filtered.filter((it) => it.tags.some((t) => t.toLowerCase() === targetTag));
    }

    if (options.onlyWithPdf) {
      filtered = filtered.filter((it) => it.hasPdf);
    }

    if (options.query?.trim()) {
      const tokens = options.query
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
      filtered = filtered.filter((it) => {
        const hay = [
          it.title,
          it.authors.join(' '),
          it.publication,
          it.year,
          it.doi,
          it.tags.join(' '),
          it.collectionNames.join(' '),
          it.pdfAttachment?.fileName || '',
          it.abstract,
        ]
          .join(' ')
          .toLowerCase();
        return tokens.every((tk) => hay.includes(tk));
      });
    }

    const totalMatched = filtered.length;
    const limit = Math.max(1, Math.min(200, options.limit ?? 80));
    return {
      collections: snap.collections,
      tags: snap.allTags,
      items: filtered.slice(0, limit),
      totalMatched,
    };
  }

  getItemDetail(settings: TranslatorSettings, keyOrAttKey: string): ZoteroItemDetail | null {
    let snap: SnapshotCache;
    try {
      snap = this.loadSnapshot(settings);
    } catch {
      return null;
    }

    let item = snap.itemsByKey.get(keyOrAttKey);
    if (!item) {
      const att = snap.attachmentsByKey.get(keyOrAttKey);
      if (att) {
        item = (att.parentKey ? snap.itemsByKey.get(att.parentKey) : null) ?? snap.itemsById.get(att.itemID);
      }
    }
    if (!item) return null;

    const notes = snap.notesByParentId.get(item.itemID) || [];
    const annotations: ZoteroAnnotationInfo[] = [];
    for (const att of item.allPdfAttachments) {
      annotations.push(...(snap.annotationsByAttachmentId.get(att.itemID) || []));
    }

    return {
      ...item,
      notes,
      annotations,
      citations: buildCitations(item),
    };
  }

  resolvePdfByZoteroKey(
    settings: TranslatorSettings,
    keyOrAttKey: string,
  ): { pdfPath: string; item: ZoteroItemDetail } | null {
    const detail = this.getItemDetail(settings, keyOrAttKey);
    if (!detail) return null;

    const snap = this.loadSnapshot(settings);
    const exactAtt = snap.attachmentsByKey.get(keyOrAttKey);
    if (exactAtt?.resolvedPath && exactAtt.exists) {
      return { pdfPath: exactAtt.resolvedPath, item: detail };
    }
    if (detail.pdfAttachment?.resolvedPath && detail.pdfAttachment.exists) {
      return { pdfPath: detail.pdfAttachment.resolvedPath, item: detail };
    }
    return null;
  }

  matchPdfToZotero(settings: TranslatorSettings, absPath: string): ZoteroItemDetail | null {
    let snap: SnapshotCache;
    try {
      snap = this.loadSnapshot(settings);
    } catch {
      return null;
    }

    const norm = process.platform === 'win32' ? path.resolve(absPath).toLowerCase() : path.resolve(absPath);
    const directAtt = snap.attachmentsByPath.get(norm);
    if (directAtt) {
      return this.getItemDetail(settings, directAtt.parentKey || directAtt.key);
    }

    // Check Zotero storage/<KEY>/<file.pdf> pattern
    const storageMatch = absPath.match(/[/\\]storage[/\\]([23456789A-Z]{8})[/\\]/i);
    if (storageMatch?.[1]) {
      const found = this.getItemDetail(settings, storageMatch[1].toUpperCase());
      if (found) return found;
    }

    // Fallback 1: exact basename match
    const baseLower = path.basename(absPath).toLowerCase();
    for (const att of snap.attachmentsByKey.values()) {
      if (att.fileName.toLowerCase() === baseLower) {
        return this.getItemDetail(settings, att.parentKey || att.key);
      }
    }

    // Fallback 2: fuzzy normalized stem match (handles uploaded/sanitized PDF names like "Author_-_2025_-_Sample_Paper_Title...")
    const compact = (s: string) =>
      path
        .parse(s)
        .name.toLowerCase()
        .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');
    const targetCompact = compact(absPath);
    if (targetCompact.length >= 12) {
      for (const att of snap.attachmentsByKey.values()) {
        const attCompact = compact(att.fileName);
        if (
          attCompact.length >= 12 &&
          (attCompact.startsWith(targetCompact) ||
            targetCompact.startsWith(attCompact) ||
            attCompact.includes(targetCompact))
        ) {
          return this.getItemDetail(settings, att.parentKey || att.key);
        }
      }
    }
    return null;
  }

  async openInZoteroDesktop(params: {
    itemKey?: string;
    attachmentKey?: string;
    page?: number;
  }): Promise<{ uri: string }> {
    let uri = '';
    if (params.attachmentKey && /^[A-Z0-9]{8}$/i.test(params.attachmentKey)) {
      const pagePart = params.page && params.page > 0 ? `?page=${Math.floor(params.page)}` : '';
      uri = `zotero://open-pdf/library/items/${params.attachmentKey.toUpperCase()}${pagePart}`;
    } else if (params.itemKey && /^[A-Z0-9]{8}$/i.test(params.itemKey)) {
      uri = `zotero://select/library/items/${params.itemKey.toUpperCase()}`;
    } else {
      throw new Error('缺少有效的 Zotero 条目 Key');
    }

    return new Promise((resolve, reject) => {
      if (process.platform === 'win32') {
        execFile('cmd.exe', ['/c', 'start', '', uri], { windowsHide: true }, (err) => {
          if (err) reject(err);
          else resolve({ uri });
        });
      } else if (process.platform === 'darwin') {
        execFile('open', [uri], (err) => {
          if (err) reject(err);
          else resolve({ uri });
        });
      } else {
        execFile('xdg-open', [uri], (err) => {
          if (err) reject(err);
          else resolve({ uri });
        });
      }
    });
  }

  async syncHighlightsToZotero(params: {
    settings: TranslatorSettings;
    pluginDataDir: string;
    itemKey: string;
    attachmentKey?: string;
    highlights: PdfHighlightNote[];
    mode?: 'append' | 'new';
    alsoCreateAnnotation?: boolean;
  }): Promise<{
    ok: boolean;
    method?: 'web_api' | 'local_sqlite';
    noteKey?: string;
    annotationKeys?: Record<string, string>;
    desktopRunning?: boolean;
    needsCloseOrWebApi?: boolean;
    message: string;
  }> {
    const { settings, pluginDataDir, itemKey, attachmentKey, highlights } = params;
    const mode = params.mode ?? 'append';
    const alsoCreateAnnotation =
      params.alsoCreateAnnotation ?? settings.zoteroAlsoCreatePdfAnnotation;

    if (highlights.length === 0) {
      return { ok: false, message: '没有可同步的划词翻译记录。' };
    }

    const webApiReady = Boolean(settings.zoteroUserId.trim() && settings.zoteroApiKey.trim());
    const useWebApi =
      settings.zoteroWriteMode === 'web_api' ||
      (settings.zoteroWriteMode === 'auto' && webApiReady);

    if (useWebApi) {
      if (!webApiReady) {
        return {
          ok: false,
          message: '当前设置为 Web API 同步模式，但尚未填写 Zotero User ID 与 API Key。',
        };
      }
      return this.syncViaWebApi({
        settings,
        itemKey,
        attachmentKey,
        highlights,
        mode,
        alsoCreateAnnotation,
      });
    }

    return this.syncViaLocalSqlite({
      settings,
      pluginDataDir,
      itemKey,
      attachmentKey,
      highlights,
      mode,
      alsoCreateAnnotation,
    });
  }

  private async syncViaWebApi(params: {
    settings: TranslatorSettings;
    itemKey: string;
    attachmentKey?: string;
    highlights: PdfHighlightNote[];
    mode: 'append' | 'new';
    alsoCreateAnnotation: boolean;
  }): Promise<{
    ok: boolean;
    method: 'web_api';
    noteKey?: string;
    annotationKeys?: Record<string, string>;
    message: string;
  }> {
    const { settings, itemKey, attachmentKey, highlights, mode, alsoCreateAnnotation } = params;
    const userId = settings.zoteroUserId.trim();
    const apiKey = settings.zoteroApiKey.trim();
    const baseHeaders = {
      'Zotero-API-Version': '3',
      'Zotero-API-Key': apiKey,
      'Content-Type': 'application/json',
    };

    const noteTitle = '[文献划词翻译笔记]';
    const entriesHtml = buildNoteEntriesHtml(highlights);
    let noteKey: string | undefined;

    if (mode === 'append') {
      // Check existing child notes via Web API
      const listRes = await proxyAwareRequest(
        `https://api.zotero.org/users/${encodeURIComponent(userId)}/items/${encodeURIComponent(itemKey)}/children?itemType=note`,
        settings,
        { method: 'GET', headers: baseHeaders, timeoutMs: 15000 },
      );
      if (listRes.status >= 200 && listRes.status < 300) {
        const children = JSON.parse(listRes.body) as Array<{
          key: string;
          version: number;
          data?: { note?: string };
        }>;
        const existing = children.find((c) => c.data?.note?.includes(noteTitle));
        if (existing) {
          const updatedHtml = appendToExistingZoteroNoteHtml(
            existing.data?.note || '',
            entriesHtml,
          );
          const patchRes = await proxyAwareRequest(
            `https://api.zotero.org/users/${encodeURIComponent(userId)}/items/${encodeURIComponent(existing.key)}`,
            settings,
            {
              method: 'PATCH',
              headers: {
                ...baseHeaders,
                'If-Unmodified-Since-Version': String(existing.version),
              },
              body: JSON.stringify({ note: updatedHtml }),
              timeoutMs: 15000,
            },
          );
          if (patchRes.status < 200 || patchRes.status >= 300) {
            throw new Error(`Zotero Web API 更新笔记失败 (HTTP ${patchRes.status}): ${patchRes.body.slice(0, 200)}`);
          }
          noteKey = existing.key;
        }
      }
    }

    if (!noteKey) {
      const fullHtml = wrapZoteroNoteDocument(noteTitle, entriesHtml);
      const createRes = await proxyAwareRequest(
        `https://api.zotero.org/users/${encodeURIComponent(userId)}/items`,
        settings,
        {
          method: 'POST',
          headers: baseHeaders,
          body: JSON.stringify([
            {
              itemType: 'note',
              parentItem: itemKey,
              note: fullHtml,
              tags: [{ tag: '划词翻译' }],
            },
          ]),
          timeoutMs: 15000,
        },
      );
      if (createRes.status < 200 || createRes.status >= 300) {
        throw new Error(`Zotero Web API 创建笔记失败 (HTTP ${createRes.status}): ${createRes.body.slice(0, 200)}`);
      }
      const parsed = JSON.parse(createRes.body) as {
        successful?: Record<string, { key?: string }>;
        failed?: Record<string, { message?: string }>;
      };
      noteKey = parsed.successful?.['0']?.key;
      if (!noteKey) {
        throw new Error(parsed.failed?.['0']?.message || 'Zotero Web API 未返回笔记 Key');
      }
    }

    const annotationKeys: Record<string, string> = {};
    if (alsoCreateAnnotation && attachmentKey) {
      const annCandidates = highlights.filter(
        (h) => h.pdfRects && h.pdfRects.length > 0 && !h.zoteroAnnotationKey,
      );
      if (annCandidates.length > 0) {
        const payload = annCandidates.map((h) => ({
          itemType: 'annotation',
          parentItem: attachmentKey,
          annotationType: 'highlight',
          annotationText: h.cleanedText || h.originalText,
          annotationComment: [
            (h.translatedText || '').trim(),
            h.comment?.trim() ? `[批注] ${h.comment.trim()}` : '',
          ]
            .filter(Boolean)
            .join('\n\n'),
          annotationColor: HIGHLIGHT_HEX[h.color] || '#ffd400',
          annotationPageLabel: String(h.pageNum),
          annotationSortIndex: formatZoteroSortIndex(h.pageNum, h.pdfRects),
          annotationPosition: JSON.stringify({
            pageIndex: Math.max(0, h.pageNum - 1),
            rects: h.pdfRects,
          }),
        }));
        const annRes = await proxyAwareRequest(
          `https://api.zotero.org/users/${encodeURIComponent(userId)}/items`,
          settings,
          {
            method: 'POST',
            headers: baseHeaders,
            body: JSON.stringify(payload),
            timeoutMs: 20000,
          },
        );
        if (annRes.status >= 200 && annRes.status < 300) {
          const parsed = JSON.parse(annRes.body) as {
            successful?: Record<string, { key?: string }>;
          };
          annCandidates.forEach((h, idx) => {
            const k = parsed.successful?.[String(idx)]?.key;
            if (k) annotationKeys[h.id] = k;
          });
        }
      }
    }

    const annCount = Object.keys(annotationKeys).length;
    return {
      ok: true,
      method: 'web_api',
      noteKey,
      annotationKeys,
      message: `已通过 Zotero Web API 同步 ${highlights.length} 条翻译笔记${annCount > 0 ? `及 ${annCount} 条 PDF 高亮标注` : ''}（笔记 Key: ${noteKey}）。`,
    };
  }

  private async syncViaLocalSqlite(params: {
    settings: TranslatorSettings;
    pluginDataDir: string;
    itemKey: string;
    attachmentKey?: string;
    highlights: PdfHighlightNote[];
    mode: 'append' | 'new';
    alsoCreateAnnotation: boolean;
  }): Promise<{
    ok: boolean;
    method?: 'local_sqlite';
    noteKey?: string;
    annotationKeys?: Record<string, string>;
    desktopRunning?: boolean;
    needsCloseOrWebApi?: boolean;
    message: string;
  }> {
    const { settings, pluginDataDir, itemKey, attachmentKey, highlights, mode, alsoCreateAnnotation } = params;
    const [apiUp, procUp] = await Promise.all([
      this.pingLocalApi(),
      Promise.resolve(this.isZoteroProcessRunning()),
    ]);

    const dataDir = this.resolveDataDir(settings);
    const isLiveProfileDir =
      path.resolve(dataDir).toLowerCase() === path.resolve(this.profilePrefs.dataDir).toLowerCase();

    if (isLiveProfileDir && (apiUp || procUp)) {
      return {
        ok: false,
        desktopRunning: true,
        needsCloseOrWebApi: true,
        message:
          '检测到 Zotero 桌面端正在运行。为保护本地数据库免于锁冲突：你可以在「设置」中填入 Zotero Web API Key 实现实时同步，或先关闭 Zotero 桌面端再点击写入本地库，也可点击「复制富文本」直接粘贴进 Zotero 笔记。',
      };
    }

    const sqlitePath = path.join(dataDir, 'zotero.sqlite');
    if (!fs.existsSync(sqlitePath)) {
      return { ok: false, message: `未找到本地 Zotero 数据库：${sqlitePath}` };
    }

    // Create rolling safety backup inside pluginDataDir/zotero-backups (keep latest 3)
    const backupDir = path.join(pluginDataDir, 'zotero-backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.join(backupDir, `zotero-${stamp}.sqlite`);
    fs.copyFileSync(sqlitePath, backupPath);
    try {
      const backups = fs
        .readdirSync(backupDir)
        .filter((f) => f.endsWith('.sqlite'))
        .sort()
        .reverse();
      for (const old of backups.slice(3)) {
        fs.unlinkSync(path.join(backupDir, old));
      }
    } catch {
      // ignore backup rotation errors
    }

    const db = new DatabaseSync(sqlitePath);
    try {
      db.exec('PRAGMA busy_timeout = 4000;');
      db.exec('BEGIN IMMEDIATE;');

      const parentRow = db
        .prepare('SELECT itemID, libraryID FROM items WHERE key = ?')
        .get(itemKey) as { itemID: number; libraryID: number } | undefined;
      if (!parentRow) {
        db.exec('ROLLBACK;');
        return { ok: false, message: `在本地 Zotero 库中未找到条目 Key: ${itemKey}` };
      }

      const noteTypeRow = db
        .prepare("SELECT itemTypeID FROM itemTypes WHERE typeName = 'note'")
        .get() as { itemTypeID: number } | undefined;
      const annTypeRow = db
        .prepare("SELECT itemTypeID FROM itemTypes WHERE typeName = 'annotation'")
        .get() as { itemTypeID: number } | undefined;
      if (!noteTypeRow) {
        db.exec('ROLLBACK;');
        return { ok: false, message: '无法识别 Zotero itemTypes 中的 note 类型' };
      }

      const nowUtc = formatUtcTimestamp();
      const noteTitle = '[文献划词翻译笔记]';
      const entriesHtml = buildNoteEntriesHtml(highlights);
      let noteKey = '';

      const existingNote =
        mode === 'append'
          ? (db
              .prepare(
                `SELECT n.itemID, i.key, n.note
                 FROM itemNotes n
                 JOIN items i ON i.itemID = n.itemID
                 WHERE n.parentItemID = ?
                   AND n.itemID NOT IN (SELECT itemID FROM deletedItems)
                   AND (n.title LIKE ? OR n.note LIKE ?)
                 ORDER BY i.dateModified DESC
                 LIMIT 1`,
              )
              .get(parentRow.itemID, `${noteTitle}%`, `%${noteTitle}%`) as
              | { itemID: number; key: string; note: string }
              | undefined)
          : undefined;

      if (existingNote) {
        const mergedHtml = appendToExistingZoteroNoteHtml(existingNote.note || '', entriesHtml);
        db.prepare('UPDATE itemNotes SET note = ? WHERE itemID = ?').run(
          mergedHtml,
          existingNote.itemID,
        );
        db.prepare(
          'UPDATE items SET dateModified = ?, clientDateModified = ?, synced = 0 WHERE itemID = ?',
        ).run(nowUtc, nowUtc, existingNote.itemID);
        noteKey = existingNote.key;
      } else {
        const checkKeyStmt = db.prepare('SELECT 1 FROM items WHERE key = ? AND libraryID = ?');
        let candidateKey = generateZoteroKey();
        while (checkKeyStmt.get(candidateKey, parentRow.libraryID)) {
          candidateKey = generateZoteroKey();
        }
        const fullHtml = wrapZoteroNoteDocument(noteTitle, entriesHtml);
        const insItem = db
          .prepare(
            `INSERT INTO items (itemTypeID, dateAdded, dateModified, clientDateModified, libraryID, key, version, synced, clientVersion)
             VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0)`,
          )
          .run(noteTypeRow.itemTypeID, nowUtc, nowUtc, nowUtc, parentRow.libraryID, candidateKey);
        const newNoteId = Number(insItem.lastInsertRowid);
        db.prepare(
          'INSERT INTO itemNotes (itemID, parentItemID, note, title) VALUES (?, ?, ?, ?)',
        ).run(newNoteId, parentRow.itemID, fullHtml, noteTitle);

        // Attach tag "划词翻译"
        let tagRow = db
          .prepare('SELECT tagID FROM tags WHERE name = ?')
          .get('划词翻译') as { tagID: number } | undefined;
        if (!tagRow) {
          const insTag = db
            .prepare('INSERT INTO tags (name) VALUES (?)')
            .run('划词翻译');
          tagRow = { tagID: Number(insTag.lastInsertRowid) };
        }
        db.prepare(
          'INSERT OR IGNORE INTO itemTags (itemID, tagID, type) VALUES (?, ?, 0)',
        ).run(newNoteId, tagRow.tagID);

        noteKey = candidateKey;
      }

      // Optionally also write native Zotero PDF highlight annotations (itemAnnotations)
      const annotationKeys: Record<string, string> = {};
      const effectiveAttKey = attachmentKey || itemKey;
      if (alsoCreateAnnotation && annTypeRow && effectiveAttKey) {
        const attRow = db
          .prepare(
            `SELECT i.itemID, i.libraryID
             FROM items i
             JOIN itemAttachments a ON a.itemID = i.itemID
             WHERE i.key = ?`,
          )
          .get(effectiveAttKey) as { itemID: number; libraryID: number } | undefined;
        if (attRow) {
          const checkKeyStmt = db.prepare('SELECT 1 FROM items WHERE key = ? AND libraryID = ?');
          const insItemStmt = db.prepare(
            `INSERT INTO items (itemTypeID, dateAdded, dateModified, clientDateModified, libraryID, key, version, synced, clientVersion)
             VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0)`,
          );
          const insAnnStmt = db.prepare(
            `INSERT INTO itemAnnotations (itemID, parentItemID, type, authorName, text, comment, color, pageLabel, sortIndex, position, isExternal)
             VALUES (?, ?, 1, NULL, ?, ?, ?, ?, ?, ?, 0)`,
          );

          for (const h of highlights) {
            if (!h.pdfRects || h.pdfRects.length === 0 || h.zoteroAnnotationKey) continue;
            let annKey = generateZoteroKey();
            while (checkKeyStmt.get(annKey, attRow.libraryID)) {
              annKey = generateZoteroKey();
            }
            const rItem = insItemStmt.run(
              annTypeRow.itemTypeID,
              nowUtc,
              nowUtc,
              nowUtc,
              attRow.libraryID,
              annKey,
            );
            const newAnnId = Number(rItem.lastInsertRowid);
            const commentText = [
              (h.translatedText || '').trim(),
              h.comment?.trim() ? `[批注] ${h.comment.trim()}` : '',
            ]
              .filter(Boolean)
              .join('\n\n');
            const posJson = JSON.stringify({
              pageIndex: Math.max(0, h.pageNum - 1),
              rects: h.pdfRects,
            });
            insAnnStmt.run(
              newAnnId,
              attRow.itemID,
              h.cleanedText || h.originalText,
              commentText,
              HIGHLIGHT_HEX[h.color] || '#ffd400',
              String(h.pageNum),
              formatZoteroSortIndex(h.pageNum, h.pdfRects),
              posJson,
            );
            annotationKeys[h.id] = annKey;
          }
        }
      }

      db.exec('COMMIT;');
      this.invalidateCache();

      const annCount = Object.keys(annotationKeys).length;
      return {
        ok: true,
        method: 'local_sqlite',
        noteKey,
        annotationKeys,
        message: `已安全写入本地 Zotero 数据库：${highlights.length} 条译文笔记${annCount > 0 ? ` + ${annCount} 条 PDF 高亮标注` : ''}（已自动备份原库，下次打开 Zotero 即可查看并自动云同步）。`,
      };
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore rollback error
      }
      throw err;
    } finally {
      db.close();
    }
  }
}
