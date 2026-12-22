import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
      (12, 28, '2026-01-11 10:00:00', '2026-01-11 10:00:00', '2026-01-11 10:00:00', 1, 'NOTE0001', 1, 1);

    INSERT INTO collectionItems (collectionID, itemID, orderIndex) VALUES (2, 10, 0);

    INSERT INTO itemDataValues (valueID, value) VALUES
      (1, 'High-Efficiency Organic Solar Cells Processed from Green Solvents'),
      (2, '2025-05-01'),
      (3, 'Nature Energy'),
      (4, '10.1038/s41560-025-00001-0'),
      (5, 'We demonstrate 20.8% power conversion efficiency using non-halogenated solvents.');

    INSERT INTO itemData (itemID, fieldID, valueID) VALUES
      (10, 1, 1), (10, 2, 2), (10, 3, 3), (10, 4, 4), (10, 5, 5);

    INSERT INTO creators (creatorID, firstName, lastName, fieldMode) VALUES
      (1, 'Alex', 'Chen', 0),
      (2, 'Li', 'Wang', 0);
    INSERT INTO itemCreators (itemID, creatorID, creatorTypeID, orderIndex) VALUES
      (10, 1, 1, 0), (10, 2, 1, 1);

    INSERT INTO tags (tagID, name) VALUES (1, 'OSCs'), (2, 'Green Solvent');
    INSERT INTO itemTags (itemID, tagID, type) VALUES (10, 1, 0), (10, 2, 0);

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
  return { pdfPath, itemKey: 'PAPER001', attachmentKey: 'PDFATT01' };
}

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zpt-e2e-data-'));
const tmpZoteroDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zpt-e2e-zotero-'));
const tmpUploadCopyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zpt-e2e-upload-'));

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverEntry, `--data-dir=${tmpDataDir}`],
  stderr: 'pipe',
});
const client = new Client({ name: 'zpt-e2e-test', version: '1.2.0' });

try {
  const mock = createMockZoteroLibrary(tmpZoteroDir);

  console.log('1. Connecting to MCP server...');
  await client.connect(transport);

  console.log('2. Checking MCP App UI resource...');
  const resources = await client.listResources();
  const appRes = resources.resources.find((r) => r.uri === 'ui://zotero-pdf-translator/app.html');
  assert.ok(appRes, 'UI resource must be registered');
  assert.equal(appRes.mimeType, 'text/html;profile=mcp-app');

  const readRes = await client.readResource({ uri: appRes.uri });
  const html = readRes.contents[0]?.text ?? '';
  assert.ok(html.length > 50_000, 'Bundled single-file HTML must be populated');
  assert.ok(Buffer.byteLength(html, 'utf8') < 10 * 1024 * 1024, 'HTML must stay under 10 MiB');
  assert.ok(!html.includes('/*__INLINE_JS__*/'), 'JS placeholder must be replaced');
  assert.ok(!html.includes('/*__INLINE_CSS__*/'), 'CSS placeholder must be replaced');
  assert.ok(html.includes('id="selection-bar"'), 'Selection choice bar must be present');
  assert.ok(html.includes('id="ask-ai-popover"'), 'Ask-AI custom question popover must be present');
  assert.ok(html.includes('id="btn-ribbon-close"'), 'Close current document button must be present');
  assert.ok(html.includes('id="btn-tabs-close-all"'), 'Close all tabs button must be present');
  assert.ok(html.includes('id="hidden-file-input"'), 'Browser file input fallback must be present');
  assert.ok(html.includes('id="open-menu"'), 'Quick open dropdown menu must be present');
  assert.ok(html.includes('id="btn-reading-theme"'), 'Reading paper theme toggle must be present');
  assert.ok(html.includes('id="find-bar"'), 'Floating quick find bar must be present');
  assert.ok(html.includes('id="hl-filter-input"'), 'Highlights filter input must be present');
  assert.ok(html.includes('id="sel-btn-copy"'), 'Selection clean-copy button must be present');
  console.log(`   OK: app.html is ${(Buffer.byteLength(html, 'utf8') / (1024 * 1024)).toFixed(2)} MiB`);

  console.log('3. Checking registered tools & entrypoints...');
  const tools = await client.listTools();
  const openTool = tools.tools.find((t) => t.name === 'open_pdf_translator');
  assert.ok(openTool, 'open_pdf_translator must be registered');
  assert.equal(openTool._meta?.ui?.resourceUri, 'ui://zotero-pdf-translator/app.html');
  const entrypoints = openTool._meta?.['com.google.antigravity/ui']?.entrypoints;
  assert.ok(Array.isArray(entrypoints) && entrypoints.length === 2, 'aux_pane and global entrypoints required');
  assert.ok(tools.tools.some((t) => t.name === 'zotero_pdf_search'));
  assert.ok(tools.tools.some((t) => t.name === 'translator_get_notes'));
  assert.ok(tools.tools.some((t) => t.name === 'reader_close_pdf'));
  console.log(`   OK: ${tools.tools.length} tools registered`);

  console.log('4. Pointing server to isolated mock Zotero 7 library & testing search...');
  await client.callTool({
    name: 'reader_save_settings',
    arguments: {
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

  console.log('6. Testing highlight persistence, translator_get_notes & Zotero SQLite write-back...');
  const hlId = 'hl_e2e_01';
  await client.callTool({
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
      },
    },
  });

  const notesRes = await client.callTool({
    name: 'translator_get_notes',
    arguments: { zoteroKey: mock.itemKey },
  });
  assert.equal(notesRes.structuredContent.highlights.length, 1);
  assert.ok(notesRes.content[0].text.includes('核心效率数据'));

  const syncRes = await client.callTool({
    name: 'reader_zotero_sync_note',
    arguments: {
      docId: doc.docId,
      itemKey: mock.itemKey,
      attachmentKey: mock.attachmentKey,
      highlightIds: [hlId],
      mode: 'append',
    },
  });
  const sr = syncRes.structuredContent;
  assert.equal(sr.ok, true, `Expected sync ok, got: ${sr.message}`);
  assert.equal(sr.method, 'local_sqlite');
  assert.ok(sr.noteKey && sr.noteKey.length === 8);
  assert.ok(sr.zoteroItem.notes.some((n) => n.key === sr.noteKey));
  assert.ok(sr.zoteroItem.annotations.some((a) => a.text.includes('20.8%')));
  console.log(`   OK: Wrote Zotero child note (${sr.noteKey}) + native PDF highlight annotation`);

  console.log('7. Testing highlight delete & reader_close_pdf...');
  const delRes = await client.callTool({
    name: 'reader_delete_highlight',
    arguments: { docId: doc.docId, highlightId: hlId },
  });
  assert.equal(delRes.structuredContent.highlights.length, 0);

  const closeRes = await client.callTool({ name: 'reader_close_pdf', arguments: {} });
  assert.equal(closeRes.structuredContent.ok, true);
  console.log('   OK: Delete highlight & close active PDF verified');

  console.log('8. Testing v1.2.0 desktop/local import improvements (content-hash dedup, Chinese name, quoted/file URI path, readingTheme, remove_recent)...');
  const rawPdfBytes = fs.readFileSync(mock.pdfPath);
  const b64 = rawPdfBytes.toString('base64');
  const up1 = await client.callTool({
    name: 'reader_upload_pdf',
    arguments: {
      fileName: '朱磊 - 2025 - Organic Solar Cells (测试).pdf',
      chunkBase64: b64,
      chunkIndex: 0,
      totalChunks: 1,
    },
  });
  assert.equal(up1.structuredContent.done, true);
  assert.ok(up1.structuredContent.fileName.includes('朱磊 - 2025 - Organic Solar Cells (测试).pdf'));

  // Re-uploading the exact same PDF content must resolve to the exact same path so highlights persist!
  const up2 = await client.callTool({
    name: 'reader_upload_pdf',
    arguments: {
      fileName: '朱磊 - 2025 - Organic Solar Cells (测试).pdf',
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
  console.log('   OK: Content-hashed upload dedup, Chinese filename preservation, quoted/URI open, readingTheme & remove_recent verified');

  if (runLiveTranslate) {
    console.log('9. [Optional --live-translate] Testing improved PDF hyphenation cleaning + live translation + cache...');
    const samplePdfText =
      'Organic solar cell de-\nvices pro-\ncessed from non-\nhalogenated solvents with p-\ntype inter-\nface and mini-\nmodule design achieve 20.8%\npower conversion efficiency.';
    const tr1 = await client.callTool({
      name: 'reader_translate',
      arguments: { text: samplePdfText, cleanPdf: true, targetLang: 'zh-CN' },
    });
    const t1 = tr1.structuredContent;
    assert.ok(t1.cleanedText.includes('devices processed from non-halogenated'), `Got: ${t1.cleanedText}`);
    assert.ok(t1.cleanedText.includes('p-type interface and mini-module'), `Got: ${t1.cleanedText}`);
    assert.ok(/[\u4e00-\u9fff]/.test(t1.translatedText));
    const tr2 = await client.callTool({
      name: 'reader_translate',
      arguments: { text: samplePdfText, cleanPdf: true, targetLang: 'zh-CN' },
    });
    assert.equal(tr2.structuredContent.cached, true);
    console.log(`   OK: [${t1.engineUsed}, ${t1.durationMs}ms] "${t1.translatedText}" (cache hit OK)`);
  }

  console.log('\nALL PORTABLE E2E TESTS PASSED!');
} finally {
  await client.close().catch(() => {});
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
  fs.rmSync(tmpZoteroDir, { recursive: true, force: true });
  fs.rmSync(tmpUploadCopyDir, { recursive: true, force: true });
}
