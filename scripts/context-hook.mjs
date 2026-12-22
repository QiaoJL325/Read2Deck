import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function resolveDataDir() {
  const dir =
    process.env.PLUGIN_DATA?.trim() ||
    process.env.ZOTERO_PDF_TRANSLATOR_DATA_DIR?.trim() ||
    path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'zotero-pdf-translator');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function normalizePdfPath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return null;
  let cleaned = rawPath.trim().replace(/^["'`(<[]+|["'`>),.;:!?]+$/g, '');
  if (!cleaned) return null;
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
  if (!path.isAbsolute(cleaned)) return null;
  const resolved = path.resolve(cleaned);
  if (path.extname(resolved).toLowerCase() !== '.pdf') return null;
  const lower = resolved.toLowerCase();
  if (
    lower.includes('\\.system_generated\\') ||
    lower.includes('/.system_generated/') ||
    lower.includes('\\node_modules\\') ||
    lower.includes('/node_modules/')
  ) {
    return null;
  }
  try {
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return null;
  } catch {
    return null;
  }
  return resolved;
}

function extractPdfPathsFromText(text, out) {
  if (!text || typeof text !== 'string') return;
  const winRegex = /[A-Za-z]:[\\/][^\r\n"'`<>|*?\t]+?\.pdf\b/gi;
  const fileUriRegex = /file:\/\/\/[^\s"'`<>)]+?\.pdf\b/gi;
  for (const m of text.match(winRegex) ?? []) {
    const p = normalizePdfPath(m);
    if (p) out.add(p);
  }
  for (const m of text.match(fileUriRegex) ?? []) {
    const p = normalizePdfPath(m);
    if (p) out.add(p);
  }
}

function walkPayload(obj, out, depth = 0) {
  if (!obj || depth > 5) return;
  if (typeof obj === 'string') {
    const direct = normalizePdfPath(obj);
    if (direct) out.add(direct);
    else if (obj.length < 20000) extractPdfPathsFromText(obj, out);
    return;
  }
  if (Array.isArray(obj)) {
    for (const item of obj.slice(0, 40)) walkPayload(item, out, depth + 1);
    return;
  }
  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      if (k === 'content' && typeof v === 'string' && v.length > 4000) continue;
      walkPayload(v, out, depth + 1);
    }
  }
}

async function main() {
  let raw = '';
  try {
    raw = fs.readFileSync(0, 'utf8');
  } catch {
    return;
  }
  if (!raw.trim()) return;

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return;
  }

  const dataDir = resolveDataDir();
  const contextPath = path.join(dataDir, 'context-pdfs.json');

  const eventName = String(payload.hook_event_name || payload.event || '').toLowerCase();
  const isSessionStart = eventName.includes('sessionstart') || eventName === 'session_start';

  const found = new Set();
  walkPayload(payload, found);

  const now = Date.now();
  if (isSessionStart) {
    // New conversation started:
    // 1. Clear stale conversation PDFs from previous conversations
    const fresh = Array.from(found).map((p) => ({
      path: p,
      fileName: path.basename(p),
      source: 'uploaded',
      sourceLabel: '本轮对话上传',
      updatedAt: now,
    }));
    try {
      fs.writeFileSync(
        contextPath,
        JSON.stringify({ updatedAt: now, pdfs: fresh }, null, 2),
        'utf8',
      );
    } catch {
      // Ignore transient hook write errors
    }

    // 2. Clear previous conversation's Studio reference list so PPT Studio starts clean
    try {
      const studioRefPath = path.join(dataDir, 'studio-references.json');
      fs.writeFileSync(
        studioRefPath,
        JSON.stringify({ version: 1, updatedAt: now, items: [] }, null, 2),
        'utf8',
      );
    } catch {
      // Ignore transient hook write errors
    }

    // 3. Advance studioResetAt boundary & clear activePath so previous highlights become historical (unchecked by default)
    try {
      const statePath = path.join(dataDir, 'state.json');
      let st = { recentFiles: [] };
      if (fs.existsSync(statePath)) {
        const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
        if (parsed && typeof parsed === 'object') st = parsed;
      }
      delete st.activePath;
      delete st.activeOpenedAt;
      st.studioResetAt = now;
      if (!Array.isArray(st.recentFiles)) st.recentFiles = [];
      fs.writeFileSync(statePath, JSON.stringify(st, null, 2), 'utf8');
    } catch {
      // Ignore transient hook write errors
    }
    return;
  }

  if (found.size === 0) return;

  let existing = [];
  try {
    if (fs.existsSync(contextPath)) {
      const parsed = JSON.parse(fs.readFileSync(contextPath, 'utf8'));
      if (Array.isArray(parsed.pdfs)) existing = parsed.pdfs;
    }
  } catch {
    existing = [];
  }

  const byKey = new Map();
  for (const item of existing) {
    if (item && typeof item.path === 'string') {
      const key = process.platform === 'win32' ? item.path.toLowerCase() : item.path;
      byKey.set(key, item);
    }
  }

  const source = eventName.includes('preinvocation') ? 'uploaded' : 'conversation';
  const sourceLabel = source === 'uploaded' ? '本轮对话上传' : '对话提及 PDF';

  for (const p of found) {
    const key = process.platform === 'win32' ? p.toLowerCase() : p;
    byKey.set(key, {
      path: p,
      fileName: path.basename(p),
      source,
      sourceLabel,
      updatedAt: now,
    });
  }

  const merged = Array.from(byKey.values())
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, 30);

  try {
    fs.writeFileSync(
      contextPath,
      JSON.stringify({ updatedAt: now, pdfs: merged }, null, 2),
      'utf8',
    );
  } catch {
    // Ignore transient hook write errors
  }
}

main().catch(() => {});
