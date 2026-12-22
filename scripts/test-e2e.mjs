import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const serverEntry = path.join(rootDir, 'dist', 'mcp-server.mjs');
const runLiveTranslate = process.argv.includes('--live-translate');

function createMinimalValidPdf(filePath) {
  const pdf = [
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    '4 0 obj << /Length 52 >> stream',
    'BT /F1 12 Tf 72 720 Td (Hello Organic Solar Cells) Tj ET',
    'endstream endobj',
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    'xref',
    '0 6',
    '0000000000 65535 f ',
    '0000000009 00000 n ',
    '0000000058 00000 n ',
    '0000000115 00000 n ',
    '0000000241 00000 n ',
    '0000000343 00000 n ',
    'trailer << /Size 6 /Root 1 0 R >>',
    'startxref',
    '413',
    '%%EOF\n',
  ].join('\n');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, pdf, 'ascii');
}

function createMockZoteroLibrary(zoteroDir) {
  fs.mkdirSync(zoteroDir, { recursive: true });
  const sqlitePath = path.join(zoteroDir, 'zotero.sqlite');
  const db = new DatabaseSync(sqlitePath);

  db.exec(`
    CREATE TABLE libraries (
      libraryID INTEGER PRIMARY KEY,
      type TEXT NOT NULL,
      editable INT NOT NULL DEFAULT 1,
      filesEditable INT NOT NULL DEFAULT 1,
      version INT NOT NULL DEFAULT 1,
      storageVersion INT NOT NULL DEFAULT 1,
      lastSync INT NOT NULL DEFAULT 0,
      archived INT NOT NULL DEFAULT 0,
      isAdmin INT NOT NULL DEFAULT 1,
      clientVersion INT NOT NULL DEFAULT 1
    );
    CREATE TABLE itemTypes (
      itemTypeID INTEGER PRIMARY KEY,
      typeName TEXT,
      templateItemTypeID INT,
      display INT
    );
    CREATE TABLE fields (
      fieldID INTEGER PRIMARY KEY,
      fieldName TEXT
    );
    CREATE TABLE items (
      itemID INTEGER PRIMARY KEY AUTOINCREMENT,
      itemTypeID INT NOT NULL,
      dateAdded TIMESTAMP NOT NULL,
      dateModified TIMESTAMP NOT NULL,
      clientDateModified TIMESTAMP NOT NULL,
      libraryID INT NOT NULL,
      key TEXT NOT NULL,
      version INT NOT NULL DEFAULT 0,
      synced INT NOT NULL DEFAULT 0,
      clientVersion INT NOT NULL DEFAULT 0
    );
    CREATE TABLE deletedItems (itemID INTEGER PRIMARY KEY);
    CREATE TABLE collections (
      collectionID INTEGER PRIMARY KEY AUTOINCREMENT,
      collectionName TEXT NOT NULL,
      parentCollectionID INT,
      key TEXT NOT NULL
    );
    CREATE TABLE deletedCollections (collectionID INTEGER PRIMARY KEY);
    CREATE TABLE collectionItems (
      collectionID INT NOT NULL,
      itemID INT NOT NULL,
      orderIndex INT NOT NULL DEFAULT 0
    );
    CREATE TABLE itemDataValues (
      valueID INTEGER PRIMARY KEY AUTOINCREMENT,
      value TEXT
    );
    CREATE TABLE itemData (
      itemID INT NOT NULL,
      fieldID INT NOT NULL,
      valueID INT NOT NULL
    );
    CREATE TABLE creators (
      creatorID INTEGER PRIMARY KEY AUTOINCREMENT,
      firstName TEXT,
      lastName TEXT,
      fieldMode INT DEFAULT 0
    );
    CREATE TABLE creatorTypes (
      creatorTypeID INTEGER PRIMARY KEY,
      creatorType TEXT
    );
    CREATE TABLE itemCreators (
      itemID INT NOT NULL,
      creatorID INT NOT NULL,
      creatorTypeID INT NOT NULL,
      orderIndex INT NOT NULL DEFAULT 0
    );
    CREATE TABLE tags (
      tagID INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE
    );
    CREATE TABLE itemTags (
      itemID INT NOT NULL,
      tagID INT NOT NULL,
      type INT NOT NULL DEFAULT 0,
      UNIQUE(itemID, tagID)
    );
    CREATE TABLE itemAttachments (
      itemID INTEGER PRIMARY KEY,
      parentItemID INT,
      linkMode INT,
      contentType TEXT,
      path TEXT
    );
    CREATE TABLE itemNotes (
      itemID INTEGER PRIMARY KEY,
      parentItemID INT,
      note TEXT,
      title TEXT
    );
    CREATE TABLE itemAnnotations (
      itemID INTEGER PRIMARY KEY,
      parentItemID INT NOT NULL,
      type INTEGER NOT NULL,
      authorName TEXT,
      text TEXT,
      comment TEXT,
      color TEXT,
      pageLabel TEXT,
      sortIndex TEXT NOT NULL,
      position TEXT NOT NULL,
      isExternal INT NOT NULL DEFAULT 0
    );
  `);

  db.exec(`
    INSERT INTO libraries (libraryID, type) VALUES (1, 'user');
    INSERT INTO itemTypes (itemTypeID, typeName) VALUES
      (1, 'annotation'), (3, 'attachment'), (22, 'journalArticle'), (28, 'note');
    INSERT INTO fields (fieldID, fieldName) VALUES
      (1, 'title'), (2, 'date'), (3, 'publicationTitle'), (4, 'DOI'), (5, 'abstractNote');
    INSERT INTO creatorTypes (creatorTypeID, creatorType) VALUES (1, 'author');
    INSERT INTO collections (collectionID, collectionName, parentCollectionID, key) VALUES
      (1, 'Photovoltaics', NULL, 'COLROOT1'),
      (2, 'Organic Solar Cells', 1, 'COLSUB01');

    INSERT INTO items (itemID, itemTypeID, dateAdded, dateModified, clientDateModified, libraryID, key, version, synced) VALUES
      (10, 22, '2026-01-10 10:00:00', '2026-01-12 10:00:00', '2026-01-12 10:00:00', 1, 'PAPER001', 1, 1),
      (11, 3,  '2026-01-10 10:00:00', '2026-01-12 10:00:00', '2026-01-12 10:00:00', 1, 'PDFATT01', 1, 1),
      (12, 28, '2026-01-11 10:00:00', '2026-01-11 10:00:00', '2026-01-11 10:00:00', 1, 'NOTE0001', 1, 1),
      (20, 22, '2026-01-15 10:00:00', '2026-01-16 10:00:00', '2026-01-16 10:00:00', 1, 'PAPER002', 1, 1);

    INSERT INTO collectionItems (collectionID, itemID, orderIndex) VALUES (2, 10, 0), (1, 20, 0);

    INSERT INTO itemDataValues (valueID, value) VALUES
      (1, 'High-Efficiency Organic Solar Cells Processed from Green Solvents'),
      (2, '2025-05-01'),
      (3, 'Nature Energy'),
      (4, '10.1038/s41560-025-00001-0'),
      (5, 'We demonstrate 20.8% power conversion efficiency using non-halogenated solvents.'),
      (6, 'Halogenated Solvent Benchmarks in Roll-to-Roll Organic Photovoltaics'),
      (7, '2023-08-12'),
      (8, 'Advanced Materials'),
      (9, '10.1002/adma.202300002'),
      (10, 'Chloroform and chlorobenzene remain standard lab benchmarks achieving 18.9% efficiency, yet toxicity limits industrial scaling.');

    INSERT INTO itemData (itemID, fieldID, valueID) VALUES
      (10, 1, 1), (10, 2, 2), (10, 3, 3), (10, 4, 4), (10, 5, 5),
      (20, 1, 6), (20, 2, 7), (20, 3, 8), (20, 4, 9), (20, 5, 10);

    INSERT INTO creators (creatorID, firstName, lastName, fieldMode) VALUES
      (1, 'Alex', 'Chen', 0),
      (2, 'Li', 'Wang', 0),
      (3, 'Maya', 'Lin', 0);
    INSERT INTO itemCreators (itemID, creatorID, creatorTypeID, orderIndex) VALUES
      (10, 1, 1, 0), (10, 2, 1, 1), (20, 3, 1, 0);

    INSERT INTO tags (tagID, name) VALUES (1, 'OSCs'), (2, 'Green Solvent'), (3, 'Baseline');
    INSERT INTO itemTags (itemID, tagID, type) VALUES (10, 1, 0), (10, 2, 0), (20, 3, 0);

    INSERT INTO itemAttachments (itemID, parentItemID, linkMode, contentType, path) VALUES
      (11, 10, 0, 'application/pdf', 'storage:Chen - 2025 - High-Efficiency Organic Solar Cells.pdf');

    INSERT INTO itemNotes (itemID, parentItemID, note, title) VALUES
      (12, 10, '<div class="zotero-note znv1"><div data-schema-version="9"><p>Existing reading note.</p></div></div>', 'Existing reading note');
  `);

  db.close();

  const pdfPath = path.join(
    zoteroDir,
    'storage',
    'PDFATT01',
    'Chen - 2025 - High-Efficiency Organic Solar Cells.pdf',
  );
  createMinimalValidPdf(pdfPath);
  return { pdfPath, itemKey: 'PAPER001', refItemKey: 'PAPER002', attachmentKey: 'PDFATT01' };
}

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zpt-e2e-data-'));
const tmpZoteroDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zpt-e2e-zotero-'));
const tmpUploadCopyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zpt-e2e-upload-'));
const tmpQuickDesktopDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zpt-e2e-desktop-'));
const tmpQuickDownloadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zpt-e2e-downloads-'));

// Populate isolated mock Desktop & Downloads directories (incl. subfolder & ignored temp files)
const desktopOldMtimeNewFile = path.join(tmpQuickDesktopDir, 'RecentCopy_OldMtime.pdf');
createMinimalValidPdf(desktopOldMtimeNewFile);
// Backdate mtime by 20 days while birthtime stays "now" — verifies max(mtime, birthtime) ordering
const twentyDaysAgo = new Date(Date.now() - 20 * 86_400_000);
fs.utimesSync(desktopOldMtimeNewFile, twentyDaysAgo, twentyDaysAgo);
fs.writeFileSync(path.join(tmpQuickDesktopDir, '~$temp_lock.pdf'), '%PDF-1.4\n', 'utf8');
fs.writeFileSync(path.join(tmpQuickDesktopDir, '.hidden.pdf'), '%PDF-1.4\n', 'utf8');
const desktopSubDir = path.join(tmpQuickDesktopDir, 'ChemCourse');
fs.mkdirSync(desktopSubDir, { recursive: true });
createMinimalValidPdf(path.join(desktopSubDir, 'Lecture_01.pdf'));
const downloadsPdf = path.join(tmpQuickDownloadsDir, 'Paper_Downloaded.pdf');
createMinimalValidPdf(downloadsPdf);
const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000);
fs.utimesSync(downloadsPdf, tenDaysAgo, tenDaysAgo);
fs.writeFileSync(path.join(tmpQuickDownloadsDir, 'partial.pdf.crdownload'), '%PDF-1.4\n', 'utf8');

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverEntry, `--data-dir=${tmpDataDir}`],
  env: {
    ...process.env,
    ZPT_NO_AUTO_BROWSER: '1',
    ZOTERO_PDF_TRANSLATOR_QUICK_SCAN_DIRS: JSON.stringify([
      { dir: tmpQuickDesktopDir, kind: 'desktop', label: '桌面' },
      { dir: tmpQuickDownloadsDir, kind: 'downloads', label: '下载' },
    ]),
  },
  stderr: 'pipe',
});
const client = new Client({ name: 'zpt-e2e-test', version: '1.3.0' });

try {
  const mock = createMockZoteroLibrary(tmpZoteroDir);

  console.log('1. Connecting to MCP server...');
  await client.connect(transport);

  console.log('2. Checking MCP App UI resource...');
  const resources = await client.listResources();
  const appRes = resources.resources.find((r) => r.uri === 'ui://zotero-pdf-translator/app-v1.8.0.html');
  assert.ok(appRes, 'Versioned UI resource must be registered');
  assert.equal(appRes.mimeType, 'text/html;profile=mcp-app');
  assert.ok(
    resources.resources.some((r) => r.uri === 'ui://zotero-pdf-translator/app.html'),
    'Legacy unversioned UI alias must also remain registered',
  );

  const readRes = await client.readResource({ uri: appRes.uri });
  const html = readRes.contents[0]?.text ?? '';
  assert.ok(html.length > 50_000, 'Bundled single-file HTML must be populated');
  assert.ok(Buffer.byteLength(html, 'utf8') < 10 * 1024 * 1024, 'HTML must stay under 10 MiB');
  assert.ok(!html.includes('/*__INLINE_JS__*/'), 'JS placeholder must be replaced');
  assert.ok(!html.includes('/*__INLINE_CSS__*/'), 'CSS placeholder must be replaced');
  assert.ok(html.includes('id="selection-bar"'), 'Selection choice bar must be present');
  assert.ok(html.includes('id="ask-ai-popover"'), 'Ask-AI custom question popover must be present');
  assert.ok(html.includes('id="btn-tabs-close-all"'), 'Close all tabs button must be present');
  assert.ok(html.includes('id="hidden-file-input"'), 'Browser file input fallback must be present');
  assert.ok(html.includes('id="open-menu"'), 'Unified open & recent dropdown menu must be present');
  assert.ok(html.includes('id="open-menu-tabs"'), 'Unified open menu tabs (local/recent) must be present');
  assert.ok(html.includes('id="prefs-menu"'), 'Consolidated reading preferences menu must be present');
  assert.ok(html.includes('id="prefs-reading-theme"'), 'Reading paper theme segmented control must be present');
  assert.ok(html.includes('id="prefs-select-mode"'), 'Selection behavior segmented control must be present');
  assert.ok(html.includes('id="prefs-act-expand"'), 'Codex inline-to-fullscreen expand menu item must be present');
  assert.ok(html.includes('id="prefs-act-web-popout"'), 'Browser companion popout menu item must be present');
  assert.ok(html.includes('id="welcome-hub-panel"'), 'Unified tabbed welcome hub must be present');
  assert.ok(html.includes('id="welcome-local-bar"'), 'Desktop/Downloads filter & search bar must be present');
  assert.ok(html.includes('id="studio-local-scopes"'), 'Studio Desktop/Downloads scope bar must be present');
  assert.ok(html.includes('id="btn-insp-export-menu"'), 'Consolidated inspector export menu must be present');
  assert.ok(html.includes('id="find-bar"'), 'Floating quick find bar must be present');
  assert.ok(html.includes('id="hl-filter-input"'), 'Highlights filter input must be present');
  assert.ok(html.includes('id="sel-btn-copy"'), 'Selection clean-copy button must be present');
  assert.ok(html.includes('id="btn-studio"'), 'Meeting PPT Studio topbar button must be present');
  assert.ok(html.includes('studio-label-short'), 'Compact PPT label for narrow side pane must be present');
  assert.ok(html.includes('id="sel-btn-highlight"'), 'Direct selection-bar highlight button must be present');
  assert.ok(html.includes('id="pop-btn-del-hl"'), 'Popover highlight delete button must be present');
  assert.ok(html.includes('id="pop-btn-quick-trans"'), 'Popover quick translate button for pure highlights must be present');
  assert.ok(html.includes('id="zotero-guide-backdrop"'), 'Zotero sync actionable guidance modal must be present');
  assert.ok(html.includes('id="studio-backdrop"'), 'Meeting PPT Studio modal must be present');
  assert.ok(html.includes('id="studio-theme-grid"'), 'Meeting PPT theme selector must be present');
  assert.ok(html.includes('data-theme-id="norman_editorial"'), 'Norman editorial default PPT theme must be present');
  assert.ok(html.includes('id="studio-include-visuals"'), 'Original PDF cover & figure extraction toggle must be present');
  assert.ok(html.includes('id="studio-btn-add-ref"'), 'Consolidated Studio add-reference button must be present');
  assert.ok(html.includes('id="studio-ref-picker"'), 'Unified Studio reference picker panel must be present');
  assert.ok(html.includes('id="studio-filter-menu"'), 'Consolidated Studio filter popover must be present');
  assert.ok(html.includes('id="studio-btn-add-zotero"'), 'Studio Zotero source tab must be present');
  assert.ok(html.includes('id="studio-btn-add-local"'), 'Studio local/Desktop source tab must be present');
  assert.ok(html.includes('id="studio-zotero-picker"'), 'Inline Studio Zotero reference picker must be present');
  assert.ok(html.includes('id="studio-local-picker"'), 'Inline Studio local/Desktop reference picker must be present');
  assert.ok(html.includes('id="studio-file-input"'), 'Dedicated Studio file input must be present');
  assert.ok(html.includes('id="studio-btn-generate"'), 'Meeting PPT generate button must be present');
  assert.ok(html.includes('id="onboarding-backdrop"'), 'First-run local connection wizard modal must be present');
  console.log(`   OK: app.html is ${(Buffer.byteLength(html, 'utf8') / (1024 * 1024)).toFixed(2)} MiB`);

  console.log('3. Checking registered tools & entrypoints...');
  const tools = await client.listTools();
  const openTool = tools.tools.find((t) => t.name === 'open_pdf_translator');
  assert.ok(openTool, 'open_pdf_translator must be registered');
  assert.equal(openTool._meta?.ui?.resourceUri, 'ui://zotero-pdf-translator/app-v1.8.0.html');
  const entrypoints = openTool._meta?.['com.google.antigravity/ui']?.entrypoints;
  assert.ok(Array.isArray(entrypoints) && entrypoints.length === 2, 'aux_pane and global entrypoints required');
  assert.ok(tools.tools.some((t) => t.name === 'zotero_pdf_search'));
  assert.ok(tools.tools.some((t) => t.name === 'translator_get_notes'));
  assert.ok(tools.tools.some((t) => t.name === 'translator_generate_meeting_ppt'));
  assert.ok(tools.tools.some((t) => t.name === 'reader_prepare_pdf_stream'));
  assert.ok(tools.tools.some((t) => t.name === 'reader_save_paper_visuals'));
  assert.ok(tools.tools.some((t) => t.name === 'reader_studio_list_papers'));
  assert.ok(tools.tools.some((t) => t.name === 'reader_studio_add_references'));
  assert.ok(tools.tools.some((t) => t.name === 'reader_studio_remove_reference'));
  assert.ok(tools.tools.some((t) => t.name === 'reader_studio_update_reference'));
  assert.ok(tools.tools.some((t) => t.name === 'reader_studio_generate'));
  assert.ok(tools.tools.some((t) => t.name === 'reader_open_local_path'));
  assert.ok(tools.tools.some((t) => t.name === 'reader_open_web_companion'));
  assert.ok(tools.tools.some((t) => t.name === 'reader_delete_history'));
  assert.ok(tools.tools.some((t) => t.name === 'reader_close_pdf'));
  assert.ok(tools.tools.some((t) => t.name === 'reader_pick_folder'));
  assert.ok(tools.tools.some((t) => t.name === 'reader_validate_zotero_dir'));
  assert.ok(tools.tools.some((t) => t.name === 'reader_studio_reset'));
  assert.ok(tools.tools.some((t) => t.name === 'reader_clear_highlights'));
  const hlToolSchema = tools.tools.find((t) => t.name === 'reader_save_highlight')?.inputSchema;
  assert.ok(
    !Array.isArray(hlToolSchema?.properties?.highlight?.properties?.pdfRects?.items?.items),
    'pdfRects schema must not emit Draft-07 tuple array items',
  );
  console.log(`   OK: ${tools.tools.length} tools registered`);

  console.log('4. Testing fresh-install opt-in privacy guard, Zotero dir validation & mock Zotero 7 search...');
  const freshSettings = await client.callTool({ name: 'reader_get_settings', arguments: {} });
  assert.equal(freshSettings.structuredContent.settings.onboardingCompleted, false, 'Fresh install must require onboarding');
  assert.equal(freshSettings.structuredContent.settings.zoteroConnected, false, 'Fresh install must not silently connect Zotero');
  assert.equal(freshSettings.structuredContent.settings.desktopScanEnabled, false, 'Fresh install must not silently scan Desktop');
  assert.equal(freshSettings.structuredContent.zoteroStatus.available, false, 'Disconnected Zotero must report available=false');

  const valZ = await client.callTool({
    name: 'reader_validate_zotero_dir',
    arguments: { dir: tmpZoteroDir },
  });
  assert.equal(valZ.structuredContent.valid, true, 'Mock Zotero dir must validate as containing zotero.sqlite');

  await client.callTool({
    name: 'reader_save_settings',
    arguments: {
      onboardingCompleted: true,
      zoteroConnected: true,
      desktopScanEnabled: true,
      zoteroDataDir: tmpZoteroDir,
      zoteroWriteMode: 'local_sqlite',
      zoteroAlsoCreatePdfAnnotation: true,
    },
  });

  const zSearch = await client.callTool({
    name: 'zotero_pdf_search',
    arguments: { query: 'Organic Solar', onlyWithPdf: true, limit: 10 },
  });
  const zData = zSearch.structuredContent;
  assert.equal(zData.status.available, true);
  assert.equal(zData.items.length, 1);
  assert.equal(zData.items[0].key, mock.itemKey);
  assert.equal(zData.collections.length, 2);
  console.log(`   OK: Found "${zData.items[0].title}" [${mock.itemKey}] in 2 hierarchical collections`);

  console.log('5. Testing reader_open_pdf, chunk streaming, CMap asset & fuzzy uploaded filename match...');
  const opened = await client.callTool({
    name: 'reader_open_pdf',
    arguments: { zoteroKey: mock.itemKey },
  });
  const doc = opened.structuredContent;
  assert.ok(doc.binaryToken);
  assert.equal(doc.zoteroItem?.key, mock.itemKey);
  assert.ok(doc.zoteroItem?.citations?.bibtex?.includes('@article{'));

  // Test sanitized uploaded filename fuzzy-matching back to Zotero!
  const sanitizedCopy = path.join(tmpUploadCopyDir, 'Chen_-_2025_-_High_Efficiency_Organic_Solar_Cells.pdf');
  fs.copyFileSync(mock.pdfPath, sanitizedCopy);
  const fuzzyOpened = await client.callTool({
    name: 'reader_open_pdf',
    arguments: { path: sanitizedCopy },
  });
  assert.equal(fuzzyOpened.structuredContent.zoteroItem?.key, mock.itemKey, 'Uploaded filename should fuzzy-match Zotero item');

  const chunk0 = await client.callTool({
    name: 'reader_load_chunk',
    arguments: { binaryToken: doc.binaryToken, offset: 0, length: 4096 },
  });
  const headerBytes = Buffer.from(chunk0.structuredContent.base64, 'base64');
  assert.equal(headerBytes.subarray(0, 5).toString('ascii'), '%PDF-');

  const cmap = await client.callTool({
    name: 'reader_get_pdf_asset',
    arguments: { kind: 'cMapUrl', filename: 'Adobe-GB1-UCS2.bcmap' },
  });
  assert.ok(cmap.structuredContent.base64.length > 100);
  console.log('   OK: %PDF- chunk stream, Adobe-GB1 CMap, and Zotero fuzzy match verified');

  console.log('6. Testing highlight persistence (incl. null optional fields & pure highlights), translator_get_notes & Zotero SQLite write-back...');
  const hlId = 'hl_e2e_01';
  const hlSaveRes = await client.callTool({
    name: 'reader_save_highlight',
    arguments: {
      docId: doc.docId,
      sourcePath: doc.sourcePath,
      zoteroItemKey: mock.itemKey,
      zoteroAttachmentKey: mock.attachmentKey,
      highlight: {
        id: hlId,
        pageNum: 1,
        originalText: 'We demonstrate 20.8% power conversion efficiency.',
        cleanedText: 'We demonstrate 20.8% power conversion efficiency.',
        translatedText: '我们展示了 20.8% 的光电转换效率。',
        engine: 'google',
        targetLang: 'zh-CN',
        color: 'yellow',
        comment: '核心效率数据',
        rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.03 }],
        pdfRects: [[60, 600, 360, 624]],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        syncedToZotero: null,
        zoteroNoteKey: null,
        zoteroAnnotationKey: null,
      },
    },
  });
  assert.ok(!hlSaveRes.isError, `reader_save_highlight must tolerate null optional fields: ${JSON.stringify(hlSaveRes)}`);

  // Pure highlight (no translation text yet) + null comment must also save cleanly
  const pureHlId = 'hl_e2e_pure_02';
  const pureRes = await client.callTool({
    name: 'reader_save_highlight',
    arguments: {
      docId: doc.docId,
      sourcePath: doc.sourcePath,
      zoteroItemKey: mock.itemKey,
      zoteroAttachmentKey: mock.attachmentKey,
      highlight: {
        id: pureHlId,
        pageNum: 1,
        originalText: 'Direct highlight without translation.',
        cleanedText: 'Direct highlight without translation.',
        translatedText: '',
        engine: 'highlight',
        targetLang: 'zh-CN',
        color: 'green',
        comment: null,
        rects: [{ x: 0.1, y: 0.3, w: 0.4, h: 0.025 }],
        pdfRects: [[60, 520, 300, 540]],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    },
  });
  assert.ok(!pureRes.isError, 'Pure highlight without translation must succeed');
  assert.equal(pureRes.structuredContent.highlights.length, 2);

  const notesRes = await client.callTool({
    name: 'translator_get_notes',
    arguments: { zoteroKey: mock.itemKey },
  });
  assert.equal(notesRes.structuredContent.highlights.length, 2);
  assert.ok(notesRes.content[0].text.includes('核心效率数据'));

  const syncRes = await client.callTool({
    name: 'reader_zotero_sync_note',
    arguments: {
      docId: doc.docId,
      itemKey: mock.itemKey,
      attachmentKey: mock.attachmentKey,
      highlightIds: [hlId, pureHlId],
      mode: 'append',
    },
  });
  const sr = syncRes.structuredContent;
  assert.equal(sr.ok, true, `Expected sync ok, got: ${sr.message}`);
  assert.equal(sr.method, 'local_sqlite');
  assert.ok(sr.noteKey && sr.noteKey.length === 8);
  assert.ok(sr.zoteroItem.notes.some((n) => n.key === sr.noteKey));
  assert.ok(sr.zoteroItem.annotations.some((a) => a.text.includes('20.8%')));
  assert.ok(sr.zoteroItem.annotations.some((a) => a.text.includes('Direct highlight')));
  console.log(`   OK: Wrote Zotero child note (${sr.noteKey}) + 2 native PDF highlight annotations (translated + pure)`);

  console.log('7. Testing highlight delete, history delete & reader_close_pdf...');
  await client.callTool({
    name: 'reader_delete_highlight',
    arguments: { docId: doc.docId, highlightId: pureHlId },
  });
  const delRes = await client.callTool({
    name: 'reader_delete_highlight',
    arguments: { docId: doc.docId, highlightId: hlId },
  });
  assert.equal(delRes.structuredContent.highlights.length, 0);

  // Test persisted translation history delete & clear-all via reader_delete_history
  const histClearInit = await client.callTool({
    name: 'reader_delete_history',
    arguments: { clearAll: true },
  });
  assert.equal(histClearInit.structuredContent.history.length, 0);

  const closeRes = await client.callTool({ name: 'reader_close_pdf', arguments: {} });
  assert.equal(closeRes.structuredContent.ok, true);

  // Verify fresh empty open_pdf_translator({}) ALWAYS returns to original Welcome Hub
  // even after another PDF was left open and context-pdfs.json contains older PDFs
  await client.callTool({ name: 'reader_open_pdf', arguments: { zoteroKey: mock.itemKey } });
  fs.writeFileSync(
    path.join(tmpDataDir, 'context-pdfs.json'),
    JSON.stringify({ updatedAt: Date.now(), pdfs: [{ path: mock.pdfPath, fileName: path.basename(mock.pdfPath) }] }),
    'utf8',
  );
  const freshOpenRes = await client.callTool({ name: 'open_pdf_translator', arguments: {} });
  assert.equal(freshOpenRes.structuredContent.initialPath, null, 'Empty open_pdf_translator({}) must not auto-open previous PDF');
  assert.equal(freshOpenRes.structuredContent.initialPaths.length, 0, 'Empty open_pdf_translator({}) must have empty initialPaths');
  assert.equal(freshOpenRes.structuredContent.resetToWelcome, true, 'Empty open_pdf_translator({}) must signal resetToWelcome');

  // Verify SessionStart hook clears stale previous-conversation context-pdfs.json
  const hookRes = spawnSync(process.execPath, [path.join(rootDir, 'scripts', 'context-hook.mjs')], {
    input: JSON.stringify({ hook_event_name: 'SessionStart' }),
    env: { ...process.env, PLUGIN_DATA: tmpDataDir },
    encoding: 'utf8',
  });
  assert.equal(hookRes.status, 0, 'SessionStart hook must exit 0');
  const clearedCtx = JSON.parse(fs.readFileSync(path.join(tmpDataDir, 'context-pdfs.json'), 'utf8'));
  assert.equal(clearedCtx.pdfs.length, 0, 'SessionStart hook must clear stale context PDFs from previous conversations');
  console.log('   OK: Delete highlight, delete history, close PDF, fresh-launch welcome reset & SessionStart cleanup verified');

  console.log('8. Testing v1.2.0 desktop/local import improvements (content-hash dedup, Chinese name, quoted/file URI path, readingTheme, remove_recent)...');
  const rawPdfBytes = fs.readFileSync(mock.pdfPath);
  const b64 = rawPdfBytes.toString('base64');
  const up1 = await client.callTool({
    name: 'reader_upload_pdf',
    arguments: {
      fileName: '陈明 - 2025 - Organic Solar Cells (测试).pdf',
      chunkBase64: b64,
      chunkIndex: 0,
      totalChunks: 1,
    },
  });
  assert.equal(up1.structuredContent.done, true);
  assert.ok(up1.structuredContent.fileName.includes('陈明 - 2025 - Organic Solar Cells (测试).pdf'));

  // Re-uploading the exact same PDF content must resolve to the exact same path so highlights persist!
  const up2 = await client.callTool({
    name: 'reader_upload_pdf',
    arguments: {
      fileName: '陈明 - 2025 - Organic Solar Cells (测试).pdf',
      chunkBase64: b64,
      chunkIndex: 0,
      totalChunks: 1,
    },
  });
  assert.equal(up2.structuredContent.path, up1.structuredContent.path, 'Identical re-uploaded PDF must reuse path/docId');

  // Invalid non-PDF upload must fail cleanly
  const badUp = await client.callTool({
    name: 'reader_upload_pdf',
    arguments: {
      fileName: 'fake.pdf',
      chunkBase64: Buffer.from('not a pdf file at all').toString('base64'),
      chunkIndex: 0,
      totalChunks: 1,
    },
  });
  assert.equal(badUp.isError, true, 'Non-PDF bytes must be rejected');

  // Quoted path & file:/// URI open must work cleanly
  const quotedOpen = await client.callTool({
    name: 'reader_open_pdf',
    arguments: { path: `"${up1.structuredContent.path}"` },
  });
  assert.equal(quotedOpen.structuredContent.sourcePath, up1.structuredContent.path);

  const fileUri =
    process.platform === 'win32'
      ? `file:///${up1.structuredContent.path.replace(/\\/g, '/')}`
      : `file://${up1.structuredContent.path}`;
  const uriOpen = await client.callTool({
    name: 'reader_open_pdf',
    arguments: { path: encodeURI(fileUri) },
  });
  assert.equal(uriOpen.structuredContent.sourcePath, up1.structuredContent.path);

  // Reading theme persistence & remove recent
  const themeRes = await client.callTool({
    name: 'reader_save_settings',
    arguments: { readingTheme: 'dark' },
  });
  assert.equal(themeRes.structuredContent.settings.readingTheme, 'dark');

  const rmRecentRes = await client.callTool({
    name: 'reader_remove_recent',
    arguments: { path: up1.structuredContent.path },
  });
  assert.ok(!rmRecentRes.structuredContent.recentFiles.some((r) => r.path === up1.structuredContent.path));

  // Accurate Desktop & Downloads PDF scanner verification (folderKind, subfolder, temp ignore, forceRefresh)
  const ctxDocsRes = await client.callTool({
    name: 'reader_get_context_docs',
    arguments: { forceRefresh: true },
  });
  const scannedLocal = ctxDocsRes.structuredContent.localPdfs || [];
  assert.equal(scannedLocal.length, 3, `Expected exactly 3 valid PDFs (ignoring temp/hidden), got ${scannedLocal.length}`);
  const deskItem = scannedLocal.find((f) => f.fileName === 'RecentCopy_OldMtime.pdf');
  const dlItem = scannedLocal.find((f) => f.fileName === 'Paper_Downloaded.pdf');
  const subItem = scannedLocal.find((f) => f.fileName === 'Lecture_01.pdf');
  assert.equal(deskItem?.folderKind, 'desktop');
  assert.equal(deskItem?.subFolder, undefined);
  assert.equal(dlItem?.folderKind, 'downloads');
  assert.equal(subItem?.folderKind, 'desktop');
  assert.equal(subItem?.subFolder, 'ChemCourse');
  assert.equal(subItem?.folderLabel, '桌面 / ChemCourse');
  // On filesystems supporting birthtime (Windows/macOS/ext4), newly copied old-mtime file must use birthtimeMs > modifiedMs
  if (deskItem?.addedMs && deskItem.addedMs > tenDaysAgo.getTime()) {
    assert.ok(
      deskItem.mtimeMs >= deskItem.addedMs && deskItem.modifiedMs < tenDaysAgo.getTime(),
      `Effective timestamp must use max(mtimeMs, birthtimeMs): got mtimeMs=${deskItem.mtimeMs}, addedMs=${deskItem.addedMs}, modifiedMs=${deskItem.modifiedMs}`,
    );
  }
  console.log('   OK: Content-hashed upload dedup, Chinese filename, quoted/URI open, readingTheme, remove_recent & Desktop/Downloads scanner verified');

  console.log('9. Testing v1.3.0 Multi-Paper Group Meeting PPTX & Structured Notes Studio (both UI tool & AI customPlan tool)...');
  const tmpExportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zpt-e2e-export-'));
  const secondPdfPath = path.join(tmpUploadCopyDir, 'Li_2026_Perovskite_Tandem_Stability.pdf');
  createMinimalValidPdf(secondPdfPath);
  const secondOpened = await client.callTool({
    name: 'reader_open_pdf',
    arguments: { path: secondPdfPath },
  });
  const doc2 = secondOpened.structuredContent;

  // Save multi-color highlights across 2 distinct papers
  const nowTs = Date.now();
  await client.callTool({
    name: 'reader_save_highlight',
    arguments: {
      docId: doc.docId,
      sourcePath: doc.sourcePath,
      zoteroItemKey: mock.itemKey,
      zoteroAttachmentKey: mock.attachmentKey,
      highlight: {
        id: 'hl_studio_p1_1',
        pageNum: 1,
        originalText: 'Non-halogenated solvent processing enables a record PCE of 20.8% and 17.0% on 17.6 cm2 mini-modules.',
        cleanedText: 'Non-halogenated solvent processing enables a record PCE of 20.8% and 17.0% on 17.6 cm2 mini-modules.',
        translatedText: '非卤素溶剂加工实现了 20.8% 的创纪录光电转换效率，17.6 cm2 微型组件达到 17.0%。',
        engine: 'google',
        targetLang: 'zh-CN',
        color: 'yellow',
        comment: '核心效率突破，可作为组会对比基线',
        rects: [{ x: 0.1, y: 0.15, w: 0.6, h: 0.03 }],
        createdAt: nowTs,
        updatedAt: nowTs,
      },
    },
  });
  await client.callTool({
    name: 'reader_save_highlight',
    arguments: {
      docId: doc.docId,
      sourcePath: doc.sourcePath,
      zoteroItemKey: mock.itemKey,
      highlight: {
        id: 'hl_studio_p1_2',
        pageNum: 3,
        originalText: 'Sequential blade coating suppresses fibril over-aggregation and reduces non-radiative recombination loss.',
        cleanedText: 'Sequential blade coating suppresses fibril over-aggregation and reduces non-radiative recombination loss.',
        translatedText: '顺序刮涂工艺抑制了纤维过度聚集，并降低了非辐射复合损失。',
        engine: 'google',
        targetLang: 'zh-CN',
        color: 'blue',
        comment: '工艺细节值得借鉴',
        rects: [{ x: 0.1, y: 0.35, w: 0.6, h: 0.03 }],
        createdAt: nowTs + 10,
        updatedAt: nowTs + 10,
      },
    },
  });
  await client.callTool({
    name: 'reader_save_highlight',
    arguments: {
      docId: doc2.docId,
      sourcePath: doc2.sourcePath,
      highlight: {
        id: 'hl_studio_p2_1',
        pageNum: 2,
        originalText: 'Self-assembled monolayer passivation improves T80 operational stability beyond 1200 hours at 65 C.',
        cleanedText: 'Self-assembled monolayer passivation improves T80 operational stability beyond 1200 hours at 65 C.',
        translatedText: '自组装单分子层钝化将 65 °C 下的 T80 运行稳定性提升至 1200 小时以上。',
        engine: 'google',
        targetLang: 'zh-CN',
        color: 'green',
        comment: '稳定性测试条件严苛',
        rects: [{ x: 0.1, y: 0.2, w: 0.6, h: 0.03 }],
        createdAt: nowTs + 20,
        updatedAt: nowTs + 20,
      },
    },
  });
  await client.callTool({
    name: 'reader_save_highlight',
    arguments: {
      docId: doc2.docId,
      sourcePath: doc2.sourcePath,
      highlight: {
        id: 'hl_studio_p2_2',
        pageNum: 5,
        originalText: 'Moisture-induced halide segregation under reverse bias remains an open challenge for large-area scaling.',
        cleanedText: 'Moisture-induced halide segregation under reverse bias remains an open challenge for large-area scaling.',
        translatedText: '反向偏压下湿气诱导的卤素相分离仍是大面积放大的待解难题。',
        engine: 'google',
        targetLang: 'zh-CN',
        color: 'pink',
        comment: '组会重点讨论：如何在封装层阻隔湿气？',
        rects: [{ x: 0.1, y: 0.5, w: 0.6, h: 0.03 }],
        createdAt: nowTs + 30,
        updatedAt: nowTs + 30,
      },
    },
  });

  // 9a. Multi-paper translator_get_notes with includeHighlights
  const allNotes = await client.callTool({
    name: 'translator_get_notes',
    arguments: { includeHighlights: true, includeZoteroAnnotations: true },
  });
  assert.ok(allNotes.structuredContent.papers.length >= 2, 'Should discover >= 2 papers with highlights');
  assert.ok(allNotes.content[0].text.includes('核心效率突破'), 'Should include detailed highlight comments');

  // 9a-2. Cache a real tiny PNG cover + original figure for doc1 & verify reader_prepare_pdf_stream + media embedding!
  const tinyPngB64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
  const prepStream = await client.callTool({
    name: 'reader_prepare_pdf_stream',
    arguments: { path: doc.sourcePath },
  });
  assert.ok(prepStream.structuredContent.binaryToken, 'reader_prepare_pdf_stream must return a binaryToken');

  const saveCover = await client.callTool({
    name: 'reader_save_paper_visuals',
    arguments: {
      docId: doc.docId,
      sourcePath: doc.sourcePath,
      kind: 'cover',
      pageNum: 1,
      width: 800,
      height: 1040,
      base64: tinyPngB64,
      ext: 'png',
      label: 'PDF P.1',
    },
  });
  assert.equal(saveCover.structuredContent.hasCoverVisual, true);

  const saveFig = await client.callTool({
    name: 'reader_save_paper_visuals',
    arguments: {
      docId: doc.docId,
      sourcePath: doc.sourcePath,
      kind: 'figure',
      pageNum: 1,
      width: 960,
      height: 540,
      base64: tinyPngB64,
      ext: 'png',
      label: 'Fig. 1',
      caption: 'Device architecture and PCE benchmark.',
      index: 0,
      replaceFigures: true,
    },
  });
  assert.equal(saveFig.structuredContent.figureCount, 1);

  // 9b. Add extra reference papers directly inside Studio (1 Zotero metadata-only paper + 1 Desktop PDF with 0 highlights)
  const desktopRefPdfPath = path.join(tmpUploadCopyDir, 'Zhang_2025_Desktop_Reference_Baseline.pdf');
  createMinimalValidPdf(desktopRefPdfPath);

  const addZRef = await client.callTool({
    name: 'reader_studio_add_references',
    arguments: {
      zoteroKeys: [mock.refItemKey],
      addedFrom: 'zotero',
    },
  });
  assert.equal(addZRef.structuredContent.newlyAddedCount, 1, 'Should add Zotero reference paper');
  const zRefDocId = addZRef.structuredContent.addedDocIds[0];
  assert.ok(zRefDocId, 'Added Zotero reference must return canonical docId');

  const addDeskRef = await client.callTool({
    name: 'reader_studio_add_references',
    arguments: {
      paths: [desktopRefPdfPath],
      addedFrom: 'desktop',
    },
  });
  assert.equal(addDeskRef.structuredContent.newlyAddedCount, 1, 'Should add Desktop PDF reference paper');
  const deskRefDocId = addDeskRef.structuredContent.addedDocIds[0];
  assert.ok(deskRefDocId, 'Added Desktop reference must return canonical docId');

  // Persist role note + extracted PDF abstract/snippet on Desktop reference paper
  const updDeskRef = await client.callTool({
    name: 'reader_studio_update_reference',
    arguments: {
      docId: deskRefDocId,
      roleNote: '作为传统氯仿对照基线补充参考',
      extractedTitle: 'Blade-Coated Non-Fullerene Acceptors with Controlled Crystallization',
      extractedAbstract: 'Blade coating in ambient air yields 19.4% efficiency across 10 cm2 submodules with low morphological disorder.',
      extractedSnippet: 'Conclusion: Controlled drying kinetics bridge spin-coating and scalable slot-die manufacturing.',
      extractedDoi: '10.1002/aenm.202500123',
      extractedYear: '2025',
    },
  });
  assert.equal(updDeskRef.structuredContent.ok, true);

  // App Studio list & quick generate (2 highlighted + 2 reference-only = 4 papers!)
  const studioList = await client.callTool({
    name: 'reader_studio_list_papers',
    arguments: { includeZoteroAnnotatedPapers: true },
  });
  assert.ok(studioList.structuredContent.papers.length >= 4, `Studio must list all 4 papers (2 highlighted + 2 references), got ${studioList.structuredContent.papers.length}`);
  const listedDoc1 = studioList.structuredContent.papers.find((p) => p.docId === doc.docId);
  assert.equal(listedDoc1?.hasCoverVisual, true, 'Listed paper should report cached cover visual');
  assert.equal(listedDoc1?.figureCount, 1, 'Listed paper should report cached figure count');
  const listedDeskRef = studioList.structuredContent.papers.find((p) => p.docId === deskRefDocId);
  assert.equal(listedDeskRef?.isReferenceAdded, true, 'Desktop reference must be flagged as referenceAdded');
  assert.equal(listedDeskRef?.referenceRoleNote, '作为传统氯仿对照基线补充参考');

  const genRes = await client.callTool({
    name: 'reader_studio_generate',
    arguments: {
      papers: [
        { docId: doc.docId, sourcePath: doc.sourcePath, zoteroItemKey: mock.itemKey },
        { docId: doc2.docId, sourcePath: doc2.sourcePath },
        { docId: zRefDocId, zoteroItemKey: mock.refItemKey, allowNoHighlights: true },
        { docId: deskRefDocId, sourcePath: desktopRefPdfPath, allowNoHighlights: true },
      ],
      reportTitle: '光伏高效稳定器件前沿组会汇报',
      presenter: '测试课题组',
      theme: 'norman_editorial',
      language: 'bilingual',
      outputMode: 'both',
      includeOriginalVisuals: true,
      saveStrategy: 'quick',
      outputDir: tmpExportDir,
    },
  });
  const g = genRes.structuredContent;
  assert.equal(g.cancelled, false);
  assert.equal(g.paperCount, 4, `Expected 4 papers (2 highlighted + 2 references), got ${g.paperCount}`);
  assert.ok(g.highlightCount >= 4);
  assert.ok(g.pptPath && fs.existsSync(g.pptPath), 'PPTX file must be created');
  assert.ok(g.notesPath && fs.existsSync(g.notesPath), 'Structured notes MD must be created');
  assert.ok(g.slideCount >= 8, `Expected >= 8 slides (cover + overview + 4 papers + comparison + synthesis + refs), got ${g.slideCount}`);

  // Validate real OOXML PPTX ZIP structure & content
  const pptBuf = fs.readFileSync(g.pptPath);
  assert.equal(pptBuf[0], 0x50, 'PPTX must start with ZIP signature P');
  assert.equal(pptBuf[1], 0x4b, 'PPTX must start with ZIP signature K');
  assert.ok(pptBuf.length > 25_000, `PPTX file too small: ${pptBuf.length}`);
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(pptBuf);
  assert.ok(zip.file('[Content_Types].xml'), 'PPTX must contain [Content_Types].xml');
  assert.ok(zip.file('ppt/slides/slide1.xml'), 'PPTX must contain slide1.xml');
  assert.ok(zip.file('ppt/notesSlides/notesSlide1.xml'), 'PPTX must contain speaker notes XML');
  const slideFiles = Object.keys(zip.files).filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k));
  const mediaFiles = Object.keys(zip.files).filter((k) => /^ppt\/media\/image[\w-]+\.(png|jpe?g)$/i.test(k));
  assert.equal(slideFiles.length, g.slideCount, 'Actual slide XML count must match reported slideCount');
  assert.ok(mediaFiles.length >= 2, `Expected >= 2 embedded cover/figure media assets, got ${mediaFiles.length}`);
  let allSlideXml = '';
  for (const sf of slideFiles) {
    allSlideXml += await zip.file(sf).async('string');
  }
  assert.ok(allSlideXml.includes('光伏高效稳定器件前沿组会汇报'), 'Cover title must exist in slide XML');
  assert.ok(allSlideXml.includes('20.8%'), 'Extracted quantitative metric must appear on paper slide');
  assert.ok(allSlideXml.includes('18.9%'), 'Reference Zotero paper metric must appear in slide XML');
  assert.ok(allSlideXml.includes('作为传统氯仿对照基线补充参考'), 'Desktop reference role note must appear in slide XML');
  assert.ok(allSlideXml.includes('多篇文献横向对比矩阵'), 'Comparison matrix slide must be generated for >= 2 papers');
  assert.ok(!allSlideXml.includes('*Nature Energy*'), 'Markdown asterisks around journal names must be converted to real italic runs');

  // Validate structured Markdown notes content
  const mdText = fs.readFileSync(g.notesPath, 'utf8');
  assert.ok(mdText.startsWith('---'), 'Structured notes must include YAML frontmatter');
  assert.ok(mdText.includes('## 二、入选文献总览表'));
  assert.ok(mdText.includes('## 三、多篇文献横向对比矩阵'));
  assert.ok(mdText.includes('## 四、分篇精读结构化笔记'));
  assert.ok(mdText.includes('#### 参考文献核心摘要与要点'), 'Reference-only papers must render abstract/digest section in notes');
  assert.ok(mdText.includes('作为传统氯仿对照基线补充参考'), 'Reference role note must appear in Markdown notes');
  assert.ok(mdText.includes('组会重点讨论：如何在封装层阻隔湿气？'));
  assert.ok(mdText.includes('## 六、参考文献'));

  // 9b-2. Remove a manually added reference and verify highlighted papers stay intact
  const rmRefRes = await client.callTool({
    name: 'reader_studio_remove_reference',
    arguments: { docId: deskRefDocId },
  });
  assert.equal(rmRefRes.structuredContent.ok, true);
  assert.ok(!rmRefRes.structuredContent.papers.some((p) => p.docId === deskRefDocId), 'Removed Desktop reference must disappear from Studio list');
  assert.ok(rmRefRes.structuredContent.papers.some((p) => p.docId === doc.docId), 'Highlighted papers must stay intact after removing a reference');

  // 9c. Model-visible translator_generate_meeting_ppt with AI-curated customPlan
  const aiGen = await client.callTool({
    name: 'translator_generate_meeting_ppt',
    arguments: {
      docIds: [doc.docId, doc2.docId],
      reportTitle: 'AI 精炼组会文献综述',
      theme: 'dark_tech',
      language: 'zh',
      outputMode: 'both',
      outputDir: tmpExportDir,
      outputBaseName: 'ai_custom_deck',
      customPlan: {
        executiveSummary: ['AI 定制总结：非卤溶剂与界面钝化协同提升效率与寿命。'],
        synthesisInsights: ['效率与长期稳定性可同步优化。'],
        discussionQuestions: ['能否将 SAM 钝化迁移至非卤体系？'],
      },
    },
  });
  const ag = aiGen.structuredContent;
  assert.equal(ag.cancelled, false);
  assert.equal(ag.usedLlm, true);
  assert.ok(ag.pptPath && fs.existsSync(ag.pptPath));
  assert.ok(ag.notesPath && fs.existsSync(ag.notesPath));
  const aiZip = await JSZip.loadAsync(fs.readFileSync(ag.pptPath));
  const aiSlide2 = await aiZip.file('ppt/slides/slide2.xml').async('string');
  assert.ok(aiSlide2.includes('AI 定制总结'), 'AI customPlan executiveSummary must render into slide XML');

  fs.rmSync(tmpExportDir, { recursive: true, force: true });
  console.log(`   OK: Generated valid ${g.slideCount}-slide PPTX (${(pptBuf.length / 1024).toFixed(1)} KB), structured MD notes & AI customPlan PPTX`);

  // 9d. Studio session reset, historical highlight demotion, SessionStart hook reset, and clear-highlights APIs
  console.log('9d. Testing Studio reset, historical highlight demotion, SessionStart reset & highlight clear APIs...');
  const resetRes = await client.callTool({
    name: 'reader_studio_reset',
    arguments: { includeZoteroAnnotatedPapers: false },
  });
  assert.equal(resetRes.structuredContent.ok, true);
  assert.equal(resetRes.structuredContent.highlightedPaperCount, 0, 'Resetting Studio must reset active highlightedPaperCount to 0');
  const resetDoc1 = resetRes.structuredContent.papers.find((p) => p.docId === doc.docId);
  assert.ok(resetDoc1 && resetDoc1.pluginHighlightCount >= 2, 'Reset must preserve historical highlights on disk');
  assert.equal(resetDoc1.isHistoricalOnly, true, 'Old highlights must be demoted to isHistoricalOnly after Studio reset');
  assert.equal(resetDoc1.currentSessionHighlightCount, 0);
  assert.ok(
    !resetRes.structuredContent.papers.some((p) => p.docId === zRefDocId),
    'Reset must clear previously added Studio references',
  );

  // Save a brand-new highlight on doc1 after reset -> should become current-session immediately!
  await new Promise((r) => setTimeout(r, 15));
  const afterResetTs = Date.now();
  const postResetSave = await client.callTool({
    name: 'reader_save_highlight',
    arguments: {
      docId: doc.docId,
      sourcePath: doc.sourcePath,
      zoteroItemKey: mock.itemKey,
      highlight: {
        id: 'hl_after_reset_1',
        pageNum: 4,
        originalText: 'Post-reset fresh highlight for current session verification.',
        cleanedText: 'Post-reset fresh highlight for current session verification.',
        translatedText: '重置后的新会话划线验证。',
        engine: 'google',
        targetLang: 'zh-CN',
        color: 'yellow',
        rects: [{ x: 0.1, y: 0.4, w: 0.5, h: 0.03 }],
        createdAt: afterResetTs,
        updatedAt: afterResetTs,
      },
    },
  });
  assert.equal(postResetSave.structuredContent.highlightedPaperCount, 1, 'New highlight after reset must increment active highlightedPaperCount to 1');

  const postResetList = await client.callTool({
    name: 'reader_studio_list_papers',
    arguments: { includeZoteroAnnotatedPapers: false, forceRefresh: true },
  });
  const freshDoc1 = postResetList.structuredContent.papers.find((p) => p.docId === doc.docId);
  const oldDoc2 = postResetList.structuredContent.papers.find((p) => p.docId === doc2.docId);
  assert.equal(freshDoc1?.isHistoricalOnly, undefined, 'Paper with new highlight after reset must not be historical-only');
  assert.equal(freshDoc1?.currentSessionHighlightCount, 1);
  assert.equal(oldDoc2?.isHistoricalOnly, true, 'Untouched previous paper must remain historical-only');

  // Verify fresh empty open_pdf_translator({}) ALSO resets Studio session even without SessionStart hook
  await new Promise((r) => setTimeout(r, 15));
  const freshOpenReset = await client.callTool({
    name: 'open_pdf_translator',
    arguments: {},
  });
  assert.equal(freshOpenReset.structuredContent.resetToWelcome, true);
  assert.equal(
    freshOpenReset.structuredContent.highlightedPaperCount,
    0,
    'Fresh empty open_pdf_translator({}) must reset active highlightedPaperCount to 0',
  );
  const afterOpenList = await client.callTool({
    name: 'reader_studio_list_papers',
    arguments: { includeZoteroAnnotatedPapers: false },
  });
  const histDoc1AfterOpen = afterOpenList.structuredContent.papers.find((p) => p.docId === doc.docId);
  assert.equal(
    histDoc1AfterOpen?.isHistoricalOnly,
    true,
    'Fresh empty open_pdf_translator({}) must demote prior highlights to historical-only',
  );

  // Verify SessionStart hook also resets studio-references.json & studioResetAt
  await new Promise((r) => setTimeout(r, 15));
  const { execFileSync } = await import('node:child_process');
  execFileSync(process.execPath, [path.join(rootDir, 'scripts', 'context-hook.mjs')], {
    input: JSON.stringify({ hook_event_name: 'SessionStart' }),
    env: { ...process.env, PLUGIN_DATA: tmpDataDir },
    encoding: 'utf8',
  });
  const afterHookCtx = await client.callTool({
    name: 'reader_get_context_docs',
    arguments: {},
  });
  assert.equal(afterHookCtx.structuredContent.highlightedPaperCount, 0, 'SessionStart hook must reset active highlightedPaperCount to 0');

  // Clear single doc highlights vs clear all highlights
  const clearDoc1Res = await client.callTool({
    name: 'reader_clear_highlights',
    arguments: { docId: doc.docId },
  });
  assert.equal(clearDoc1Res.structuredContent.ok, true);
  assert.equal(clearDoc1Res.structuredContent.clearedDocs, 1);
  const listAfterClear1 = await client.callTool({
    name: 'reader_studio_list_papers',
    arguments: { includeZoteroAnnotatedPapers: false },
  });
  assert.ok(!listAfterClear1.structuredContent.papers.some((p) => p.docId === doc.docId), 'Cleared doc1 must no longer appear');
  assert.ok(listAfterClear1.structuredContent.papers.some((p) => p.docId === doc2.docId), 'Uncleared doc2 must still remain');

  const clearAllRes = await client.callTool({
    name: 'reader_clear_highlights',
    arguments: { clearAll: true },
  });
  assert.equal(clearAllRes.structuredContent.ok, true);
  assert.ok(clearAllRes.structuredContent.clearedDocs >= 1);
  const listAfterClearAll = await client.callTool({
    name: 'reader_studio_list_papers',
    arguments: { includeZoteroAnnotatedPapers: false },
  });
  assert.equal(listAfterClearAll.structuredContent.papers.length, 0, 'Clearing all highlights must remove all highlight files');
  console.log('   OK: Studio reset, historical demotion, SessionStart hook reset & single/all highlight clear verified');

  console.log('10. Testing v1.8.0 Codex Edition (localhost Web Companion bridge, token auth, .codex-plugin manifest & TOML upsert)...');
  const codexPluginManifest = JSON.parse(
    fs.readFileSync(path.join(rootDir, '.codex-plugin', 'plugin.json'), 'utf8'),
  );
  assert.equal(codexPluginManifest.name, 'zotero-pdf-translator');
  assert.equal(codexPluginManifest.version, '1.8.0');
  const codexMcpManifest = JSON.parse(fs.readFileSync(path.join(rootDir, '.mcp.json'), 'utf8'));
  assert.ok(codexMcpManifest.mcpServers?.zotero_pdf_translator, '.mcp.json must declare zotero_pdf_translator');

  const webOpenRes = await client.callTool({
    name: 'open_pdf_translator',
    arguments: { zoteroKey: mock.itemKey, openInBrowser: true },
  });
  const webUrl = webOpenRes.structuredContent?.webUrl;
  assert.ok(typeof webUrl === 'string' && webUrl.startsWith('http://127.0.0.1:'), `Expected loopback webUrl, got ${webUrl}`);
  const parsedWebUrl = new URL(webUrl);
  const webToken = parsedWebUrl.searchParams.get('token');
  assert.ok(webToken && webToken.length >= 24, 'Companion URL must include strong session token');

  // Unauthenticated access must be rejected with 403
  const unauthResp = await fetch(`${parsedWebUrl.origin}/healthz`);
  assert.equal(unauthResp.status, 403, 'Web Companion must reject requests missing session token');

  // Authenticated healthz + companion shell HTML + live /api/tool dispatch
  const healthResp = await fetch(`${parsedWebUrl.origin}/healthz?token=${encodeURIComponent(webToken)}`);
  assert.equal(healthResp.status, 200);
  const healthJson = await healthResp.json();
  assert.equal(healthJson.ok, true);
  assert.equal(healthJson.mode, 'web-bridge');

  const shellResp = await fetch(webUrl);
  assert.equal(shellResp.status, 200);
  const shellHtml = await shellResp.text();
  assert.ok(shellHtml.includes('codex-web-companion') && shellHtml.includes('/app.html'), 'Companion shell must host app iframe');

  const bridgeToolResp = await fetch(`${parsedWebUrl.origin}/api/tool`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ZPT-Token': webToken },
    body: JSON.stringify({ name: 'zotero_pdf_search', arguments: { query: 'Organic Solar', onlyWithPdf: true } }),
  });
  assert.equal(bridgeToolResp.status, 200);
  const bridgeToolData = await bridgeToolResp.json();
  assert.equal(bridgeToolData.structuredContent?.items?.[0]?.key, mock.itemKey, 'Web Companion /api/tool must share live MCP server state');

  // Verify surgical Codex config.toml upsert & removal preserves all unrelated user settings
  const { upsertCodexMcpServerToml } = await import('./install-codex.mjs');
  const { removeCodexMcpServerToml } = await import('./uninstall-codex.mjs');
  const sampleToml = [
    '[plugins."zotero@openai-api-curated"]',
    'enabled = true',
    '',
    '[mcp_servers.node_repl]',
    'command = "node_repl.exe"',
    '',
    '[model_providers.custom]',
    'name = "keep-me"',
    '',
  ].join('\n');
  const updatedToml1 = upsertCodexMcpServerToml(sampleToml, 'zotero_pdf_translator', {
    command: 'C:/Program Files/nodejs/node.exe',
    args: ['C:/codex/dist/mcp-server.mjs', '--data-dir=C:/codex/data'],
    envVars: ['HTTP_PROXY', 'HTTPS_PROXY'],
    startupTimeoutSec: 30,
    toolTimeoutSec: 180,
  });
  assert.ok(updatedToml1.includes('[mcp_servers.zotero_pdf_translator]'));
  assert.ok(updatedToml1.includes('[model_providers.custom]'));
  assert.ok(updatedToml1.includes('name = "keep-me"'));
  // Second upsert must be idempotent (no duplicate header!)
  const updatedToml2 = upsertCodexMcpServerToml(updatedToml1, 'zotero_pdf_translator', {
    command: 'C:/Program Files/nodejs/node.exe',
    args: ['C:/codex/dist/mcp-server.mjs', '--data-dir=C:/codex/data'],
    envVars: ['HTTP_PROXY', 'HTTPS_PROXY'],
    startupTimeoutSec: 30,
    toolTimeoutSec: 180,
  });
  assert.equal(
    (updatedToml2.match(/\[mcp_servers\.zotero_pdf_translator\]/g) || []).length,
    1,
    'Upsert must remain idempotent with exactly one server block',
  );
  const cleanedToml = removeCodexMcpServerToml(updatedToml2, 'zotero_pdf_translator');
  assert.equal(cleanedToml.removed, true);
  assert.ok(!cleanedToml.text.includes('zotero_pdf_translator'));
  assert.ok(cleanedToml.text.includes('[mcp_servers.node_repl]') && cleanedToml.text.includes('name = "keep-me"'));
  console.log('   OK: Web Companion loopback bridge (403 guard + live /api/tool) & Codex TOML upsert/remove verified');

  if (runLiveTranslate) {
    console.log('11. [Optional --live-translate] Testing improved PDF hyphenation cleaning + live translation + cache...');
    const samplePdfText =
      'Organic solar cell de-\nvices pro-\ncessed from non-\nhalogenated solvents with p-\ntype inter-\nface and mini-\nmodule design achieve 20.8%\npower conversion efficiency.';
    const tr1 = await client.callTool({
      name: 'reader_translate',
      arguments: {
        text: samplePdfText,
        cleanPdf: true,
        targetLang: 'zh-CN',
        docId: doc.docId,
        sourcePath: doc.sourcePath,
        fileName: 'Test Paper',
        pageNum: 1,
        rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.03 }],
        pdfRects: [[60, 600, 360, 624]],
        recordHistory: true,
      },
    });
    const t1 = tr1.structuredContent;
    assert.ok(t1.cleanedText.includes('devices processed from non-halogenated'), `Got: ${t1.cleanedText}`);
    assert.ok(t1.cleanedText.includes('p-type interface and mini-module'), `Got: ${t1.cleanedText}`);
    assert.ok(/[\u4e00-\u9fff]/.test(t1.translatedText));
    assert.ok(Array.isArray(t1.history) && t1.history.length >= 1, 'Translation history must be persisted');
    const histIdToDelete = t1.history[0].id;
    const delHist1 = await client.callTool({
      name: 'reader_delete_history',
      arguments: { id: histIdToDelete },
    });
    assert.ok(!delHist1.structuredContent.history.some((h) => h.id === histIdToDelete), 'Single history item must be deleted');
    const tr2 = await client.callTool({
      name: 'reader_translate',
      arguments: { text: samplePdfText, cleanPdf: true, targetLang: 'zh-CN' },
    });
    assert.equal(tr2.structuredContent.cached, true);
    console.log(`   OK: [${t1.engineUsed}, ${t1.durationMs}ms] "${t1.translatedText}" (cache hit + history delete OK)`);
  }

  console.log('\nALL PORTABLE E2E TESTS PASSED!');
} finally {
  await client.close().catch(() => {});
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
  fs.rmSync(tmpZoteroDir, { recursive: true, force: true });
  fs.rmSync(tmpUploadCopyDir, { recursive: true, force: true });
  fs.rmSync(tmpQuickDesktopDir, { recursive: true, force: true });
  fs.rmSync(tmpQuickDownloadsDir, { recursive: true, force: true });
}
