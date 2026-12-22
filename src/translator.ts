import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { TargetLanguage, TranslateResult, TranslationEngine, TranslatorSettings } from './types.js';

export interface HttpResponseData {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

interface ParsedProxy {
  host: string;
  port: number;
  raw: string;
}

const COMPOUND_HYPHEN_PREFIXES = new Set([
  'non', 'self', 'well', 'high', 'low', 'cross', 'mini', 'quasi', 'semi', 'anti',
  'multi', 'single', 'double', 'triple', 'one', 'two', 'three', 'four', 'open',
  'short', 'long', 'large', 'small', 'full', 'all', 'half', 'wide', 'zero',
  'solid', 'bulk', 'side', 'layer', 'solution', 'vapor', 'liquid', 'thin', 'thick',
  'charge', 'energy', 'state', 'time', 'space', 'phase', 'band', 'spin', 'near',
  'far', 'eco', 'bio', 'green', 'step', 'face', 'edge', 'end', 'top', 'bottom',
  'left', 'right', 'light', 'dark', 'soft', 'hard', 'fast', 'slow', 'free', 'dual',
  'by',
]);

const COMPOUND_HYPHEN_SUFFIXES = new Set([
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

let cachedSystemProxy: { value: string | null; checkedAt: number } | null = null;

export function detectSystemProxy(force = false): string | null {
  const now = Date.now();
  if (!force && cachedSystemProxy && now - cachedSystemProxy.checkedAt < 60_000) {
    return cachedSystemProxy.value;
  }

  let detected: string | null =
    process.env.HTTPS_PROXY?.trim() ||
    process.env.https_proxy?.trim() ||
    process.env.HTTP_PROXY?.trim() ||
    process.env.http_proxy?.trim() ||
    process.env.ALL_PROXY?.trim() ||
    null;

  if (!detected && process.platform === 'win32') {
    try {
      const out = execFileSync(
        'reg',
        [
          'query',
          'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
        ],
        { encoding: 'utf8', timeout: 2500, windowsHide: true },
      );
      const enableMatch = out.match(/ProxyEnable\s+REG_DWORD\s+0x([0-9a-fA-F]+)/i);
      const enabled = enableMatch ? parseInt(enableMatch[1], 16) === 1 : false;
      if (enabled) {
        const serverMatch = out.match(/ProxyServer\s+REG_SZ\s+(.+)/i);
        if (serverMatch?.[1]) {
          detected = serverMatch[1].trim();
        }
      }
    } catch {
      // Registry query failed or unavailable; ignore
    }
  }

  cachedSystemProxy = { value: detected, checkedAt: now };
  return detected;
}

export function parseProxyString(rawProxy: string | null | undefined): ParsedProxy | null {
  if (!rawProxy) return null;
  let candidate = rawProxy.trim();
  if (!candidate) return null;

  // Handle Windows multi-protocol ProxyServer like "http=127.0.0.1:7897;https=127.0.0.1:7897"
  if (candidate.includes('=')) {
    const parts = candidate.split(';').map((s) => s.trim());
    const httpsPart = parts.find((p) => p.toLowerCase().startsWith('https='));
    const httpPart = parts.find((p) => p.toLowerCase().startsWith('http='));
    const chosen = httpsPart || httpPart || parts[0];
    candidate = chosen.includes('=') ? chosen.slice(chosen.indexOf('=') + 1).trim() : chosen;
  }

  if (!/^[a-zA-Z]+:\/\//.test(candidate)) {
    candidate = `http://${candidate}`;
  }

  try {
    const u = new URL(candidate);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
    if (!u.hostname || !Number.isFinite(port) || port <= 0) return null;
    return { host: u.hostname, port, raw: `${u.hostname}:${port}` };
  } catch {
    return null;
  }
}

export function resolveActiveProxy(settings: Pick<TranslatorSettings, 'proxyMode' | 'customProxyUrl'>): ParsedProxy | null {
  if (settings.proxyMode === 'direct') return null;
  if (settings.proxyMode === 'custom') {
    return parseProxyString(settings.customProxyUrl);
  }
  return parseProxyString(detectSystemProxy());
}

function decodeBody(buf: Buffer, encodingHeader: string | string[] | undefined): string {
  const enc = (Array.isArray(encodingHeader) ? encodingHeader[0] : encodingHeader || '').toLowerCase().trim();
  try {
    if (enc === 'gzip') return zlib.gunzipSync(buf).toString('utf8');
    if (enc === 'deflate') return zlib.inflateSync(buf).toString('utf8');
    if (enc === 'br') return zlib.brotliDecompressSync(buf).toString('utf8');
  } catch {
    // Fall back to raw UTF-8 if server lied about compression
  }
  return buf.toString('utf8');
}

function directHttpRequest(
  urlStr: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  },
): Promise<HttpResponseData> {
  const u = new URL(urlStr);
  const isHttps = u.protocol === 'https:';
  const mod = isHttps ? https : http;
  const method = options.method || 'GET';
  const bodyBuf = options.body !== undefined ? Buffer.from(options.body, 'utf8') : null;
  const headers: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    'Accept-Encoding': 'gzip, deflate',
    ...(bodyBuf ? { 'Content-Length': String(bodyBuf.length) } : {}),
    ...(options.headers || {}),
  };

  return new Promise((resolve, reject) => {
    const req = mod.request(
      {
        hostname: u.hostname,
        port: u.port || (isHttps ? 443 : 80),
        path: `${u.pathname}${u.search}`,
        method,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: decodeBody(Buffer.concat(chunks), res.headers['content-encoding']),
          });
        });
        res.on('error', reject);
      },
    );
    req.setTimeout(options.timeoutMs ?? 15000, () => {
      req.destroy(new Error(`请求超时 (${options.timeoutMs ?? 15000}ms)`));
    });
    req.on('error', reject);
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

function proxiedHttpRequest(
  urlStr: string,
  proxy: ParsedProxy,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  },
): Promise<HttpResponseData> {
  const u = new URL(urlStr);
  const method = options.method || 'GET';
  const timeoutMs = options.timeoutMs ?? 15000;
  const bodyBuf = options.body !== undefined ? Buffer.from(options.body, 'utf8') : null;
  const headers: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    'Accept-Encoding': 'gzip, deflate',
    ...(bodyBuf ? { 'Content-Length': String(bodyBuf.length) } : {}),
    ...(options.headers || {}),
  };

  if (u.protocol === 'http:') {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: proxy.host,
          port: proxy.port,
          method,
          path: urlStr,
          headers: { ...headers, Host: u.host },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: decodeBody(Buffer.concat(chunks), res.headers['content-encoding']),
            });
          });
          res.on('error', reject);
        },
      );
      req.setTimeout(timeoutMs, () => req.destroy(new Error(`代理请求超时 (${timeoutMs}ms)`)));
      req.on('error', reject);
      if (bodyBuf) req.write(bodyBuf);
      req.end();
    });
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const connectReq = http.request({
      host: proxy.host,
      port: proxy.port,
      method: 'CONNECT',
      path: `${u.hostname}:${u.port || 443}`,
    });

    const timer = setTimeout(() => {
      connectReq.destroy(new Error(`代理隧道连接超时 (${timeoutMs}ms)`));
    }, timeoutMs);

    connectReq.on('connect', (connectRes, socket) => {
      if (connectRes.statusCode !== 200) {
        clearTimeout(timer);
        socket.destroy();
        finishErr(new Error(`代理 CONNECT 失败：HTTP ${connectRes.statusCode}`));
        return;
      }

      const tlsSocket = tls.connect({
        socket,
        servername: u.hostname,
      });

      const innerReq = https.request(
        {
          hostname: u.hostname,
          port: u.port || 443,
          path: `${u.pathname}${u.search}`,
          method,
          headers,
          createConnection: () => tlsSocket,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            clearTimeout(timer);
            if (settled) return;
            settled = true;
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: decodeBody(Buffer.concat(chunks), res.headers['content-encoding']),
            });
          });
          res.on('error', (err) => {
            clearTimeout(timer);
            finishErr(err);
          });
        },
      );

      innerReq.on('error', (err) => {
        clearTimeout(timer);
        finishErr(err);
      });
      tlsSocket.on('error', (err) => {
        clearTimeout(timer);
        finishErr(err);
      });

      if (bodyBuf) innerReq.write(bodyBuf);
      innerReq.end();
    });

    connectReq.on('error', (err) => {
      clearTimeout(timer);
      finishErr(err);
    });
    connectReq.end();
  });
}

export async function proxyAwareRequest(
  urlStr: string,
  settings: Pick<TranslatorSettings, 'proxyMode' | 'customProxyUrl'>,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  } = {},
): Promise<HttpResponseData> {
  const u = new URL(urlStr);
  const isLocal =
    u.hostname === 'localhost' ||
    u.hostname === '127.0.0.1' ||
    u.hostname === '::1';

  if (isLocal) {
    return directHttpRequest(urlStr, options);
  }

  const proxy = resolveActiveProxy(settings);
  if (proxy) {
    try {
      return await proxiedHttpRequest(urlStr, proxy, options);
    } catch (proxyErr) {
      if (settings.proxyMode === 'custom') throw proxyErr;
      // Auto mode: fall back to direct if proxy refused or died
      return directHttpRequest(urlStr, options);
    }
  }
  return directHttpRequest(urlStr, options);
}

/**
 * Clean common academic PDF text-extraction artifacts:
 * - soft hyphens & zero-width spaces
 * - hyphenated word splits across line breaks
 * - soft single line breaks within a paragraph (keeping blank-line paragraph breaks)
 */
export function cleanPdfSelectionText(raw: string): string {
  let text = raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\u00AD\u200B\u200C\u200D\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ');

  // Repair PDF ligatures that sometimes leak as single glyphs
  text = text
    .replace(/\uFB00/g, 'ff')
    .replace(/\uFB01/g, 'fi')
    .replace(/\uFB02/g, 'fl')
    .replace(/\uFB03/g, 'ffi')
    .replace(/\uFB04/g, 'ffl');

  // Rejoin hyphenated line breaks smartly (fix e.g. "de-\nvices" -> "devices", keep "non-\nhalogenated" / "p-\ntype")
  text = text.replace(/([A-Za-z]{1,20})-[ \t]*\n[ \t]*([a-z]{2,})/g, (_m, left: string, right: string) => {
    const l = left.toLowerCase();
    const r = right.toLowerCase();
    if (COMPOUND_HYPHEN_PREFIXES.has(l) || COMPOUND_HYPHEN_SUFFIXES.has(r)) {
      return `${left}-${right}`;
    }
    return `${left}${right}`;
  });

  // Preserve intentional paragraph breaks (blank line), join soft wraps inside paragraphs
  const paragraphs = text.split(/\n{2,}/);
  const cleanedParagraphs = paragraphs.map((p) => {
    const lines = p
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    let joined = '';
    for (const line of lines) {
      if (!joined) {
        joined = line;
        continue;
      }
      const prevChar = joined[joined.length - 1];
      const nextChar = line[0];
      const bothCjk =
        /[\u4e00-\u9fff\u3040-\u30ff]/.test(prevChar) &&
        /[\u4e00-\u9fff\u3040-\u30ff]/.test(nextChar);
      if (bothCjk) {
        joined += line;
      } else {
        joined += ' ' + line;
      }
    }
    return joined.replace(/[ \t]{2,}/g, ' ').trim();
  });

  return cleanedParagraphs.filter(Boolean).join('\n\n').trim();
}

function splitIntoChunks(text: string, maxLen: number): string[] {
  if (text.length <= maxLen) return [text];
  const chunks: string[] = [];
  const paragraphs = text.split('\n\n');
  let current = '';

  const flush = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };

  for (const para of paragraphs) {
    if (para.length > maxLen) {
      flush();
      // Split by sentences
      const sentences = para.match(/[^.!?。！？\n]+[.!?。！？\s]*/g) || [para];
      for (const s of sentences) {
        if ((current + s).length > maxLen) {
          flush();
          if (s.length > maxLen) {
            for (let i = 0; i < s.length; i += maxLen) {
              chunks.push(s.slice(i, i + maxLen));
            }
          } else {
            current = s;
          }
        } else {
          current += s;
        }
      }
      flush();
    } else if ((current ? current.length + 2 : 0) + para.length > maxLen) {
      flush();
      current = para;
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }
  flush();
  return chunks;
}

function mapLangForGoogle(lang: TargetLanguage): string {
  return lang;
}

function mapLangForDeepL(lang: TargetLanguage): string {
  switch (lang) {
    case 'zh-CN':
      return 'ZH-HANS';
    case 'zh-TW':
      return 'ZH-HANT';
    case 'en':
      return 'EN-US';
    case 'ja':
      return 'JA';
    default:
      return 'ZH-HANS';
  }
}

function mapLangLabel(lang: TargetLanguage): string {
  switch (lang) {
    case 'zh-CN':
      return '简体中文';
    case 'zh-TW':
      return '繁體中文';
    case 'en':
      return 'English';
    case 'ja':
      return '日本語';
  }
}

async function translateWithGoogle(
  text: string,
  targetLang: TargetLanguage,
  settings: TranslatorSettings,
): Promise<{ translatedText: string; detectedSourceLang?: string }> {
  const tl = mapLangForGoogle(targetLang);
  const chunks = splitIntoChunks(text, 4200);
  const outParts: string[] = [];
  let detectedSourceLang: string | undefined;

  for (const chunk of chunks) {
    const body = new URLSearchParams({ q: chunk }).toString();
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(tl)}&dt=t`;
    const res = await proxyAwareRequest(url, settings, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      },
      body,
      timeoutMs: 12000,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Google 翻译返回 HTTP ${res.status}`);
    }
    const parsed = JSON.parse(res.body) as unknown[];
    const segments = Array.isArray(parsed[0]) ? (parsed[0] as unknown[][]) : [];
    const translated = segments
      .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
      .join('');
    if (!translated.trim()) {
      throw new Error('Google 翻译返回为空');
    }
    if (!detectedSourceLang && typeof parsed[2] === 'string') {
      detectedSourceLang = parsed[2];
    }
    outParts.push(translated.trim());
  }

  return {
    translatedText: outParts.join('\n\n'),
    detectedSourceLang,
  };
}

async function translateWithMyMemory(
  text: string,
  targetLang: TargetLanguage,
  settings: TranslatorSettings,
): Promise<{ translatedText: string; detectedSourceLang?: string }> {
  // Detect rough source language to form valid MyMemory langpair
  const cjkRatio = (text.match(/[\u4e00-\u9fff]/g)?.length ?? 0) / Math.max(1, text.length);
  const srcLang = cjkRatio > 0.2 ? 'zh-CN' : 'en';
  const dstLang = targetLang === 'en' ? 'en' : targetLang;
  const effectiveSrc = srcLang === dstLang ? (dstLang === 'en' ? 'zh-CN' : 'en') : srcLang;

  const chunks = splitIntoChunks(text, 450);
  const outParts: string[] = [];

  for (const chunk of chunks) {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=${encodeURIComponent(`${effectiveSrc}|${dstLang}`)}`;
    const res = await proxyAwareRequest(url, settings, {
      method: 'GET',
      timeoutMs: 12000,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`MyMemory 翻译返回 HTTP ${res.status}`);
    }
    const parsed = JSON.parse(res.body) as {
      responseStatus?: number;
      responseDetails?: string;
      responseData?: { translatedText?: string };
    };
    const translated = parsed.responseData?.translatedText?.trim();
    if (!translated) {
      throw new Error(parsed.responseDetails || 'MyMemory 返回为空');
    }
    outParts.push(translated);
  }

  return {
    translatedText: outParts.join(' '),
    detectedSourceLang: effectiveSrc,
  };
}

async function translateWithDeepL(
  text: string,
  targetLang: TargetLanguage,
  settings: TranslatorSettings,
): Promise<{ translatedText: string; detectedSourceLang?: string }> {
  const apiKey = settings.deeplApiKey.trim();
  if (!apiKey) {
    throw new Error('未配置 DeepL API Key，请在「设置」中填入 DeepL Key。');
  }
  const host = apiKey.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
  const res = await proxyAwareRequest(`${host}/v2/translate`, settings, {
    method: 'POST',
    headers: {
      Authorization: `DeepL-Auth-Key ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      text: [text],
      target_lang: mapLangForDeepL(targetLang),
    }),
    timeoutMs: 20000,
  });

  if (res.status < 200 || res.status >= 300) {
    throw new Error(`DeepL API 错误 (HTTP ${res.status}): ${res.body.slice(0, 200)}`);
  }
  const parsed = JSON.parse(res.body) as {
    translations?: Array<{ text: string; detected_source_language?: string }>;
  };
  const first = parsed.translations?.[0];
  if (!first?.text) {
    throw new Error('DeepL 返回为空');
  }
  return {
    translatedText: first.text.trim(),
    detectedSourceLang: first.detected_source_language?.toLowerCase(),
  };
}

async function translateWithLlm(
  text: string,
  targetLang: TargetLanguage,
  settings: TranslatorSettings,
  paperTitle?: string,
): Promise<{ translatedText: string; detectedSourceLang?: string }> {
  const baseUrl = settings.llmBaseUrl.trim().replace(/\/+$/, '');
  const model = settings.llmModel.trim();
  const apiKey = settings.llmApiKey.trim();
  if (!baseUrl || !model) {
    throw new Error('自定义大模型翻译尚未配置 Base URL 或模型名称，请先在「设置」中配置。');
  }
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?/i.test(baseUrl);
  if (!apiKey && !isLocal) {
    throw new Error('自定义大模型 API Key 为空，请在「设置」中填写（本地 Ollama 除外）。');
  }

  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl}/chat/completions`;

  const targetName = mapLangLabel(targetLang);
  const defaultPrompt =
    `你是一位资深科研学术文献翻译专家。请将用户提供的学术论文片段准确、地道、流畅地翻译为${targetName}。` +
    `要求：1) 保留专业英文缩写、化学式、变量符号、公式与参考文献编号；2) 忠实于原文逻辑与学术语境，避免生硬直译；3) 只输出译文正文，不要添加开场白、解释或多余引号。`;
  const sysPrompt = (settings.llmSystemPrompt?.trim() || defaultPrompt).replace(
    /\{\{targetLang\}\}/g,
    targetName,
  );
  const userContent = paperTitle
    ? `[Paper Context: ${paperTitle}]\n\n请将以下文献片段翻译为${targetName}：\n${text}`
    : `请将以下文献片段翻译为${targetName}：\n${text}`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const res = await proxyAwareRequest(endpoint, settings, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: sysPrompt },
        { role: 'user', content: userContent },
      ],
    }),
    timeoutMs: 45000,
  });

  if (res.status < 200 || res.status >= 300) {
    throw new Error(`LLM API 错误 (HTTP ${res.status}): ${res.body.slice(0, 260)}`);
  }
  const parsed = JSON.parse(res.body) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = parsed.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw new Error('LLM API 返回内容为空');
  }
  return { translatedText: content };
}

interface CacheEntry {
  translatedText: string;
  engineUsed: string;
  detectedSourceLang?: string;
  updatedAt: number;
}

export class TranslationService {
  private readonly cachePath: string;
  private cache = new Map<string, CacheEntry>();
  private readonly maxEntries = 1500;

  constructor(dataDir: string) {
    this.cachePath = path.join(dataDir, 'translation-cache.json');
    this.loadCache();
  }

  private loadCache(): void {
    try {
      if (!fs.existsSync(this.cachePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.cachePath, 'utf8')) as Record<string, CacheEntry>;
      for (const [k, v] of Object.entries(raw)) {
        if (v && typeof v.translatedText === 'string') {
          this.cache.set(k, v);
        }
      }
    } catch {
      this.cache.clear();
    }
  }

  private saveCache(): void {
    try {
      if (this.cache.size > this.maxEntries) {
        const sorted = Array.from(this.cache.entries()).sort(
          (a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0),
        );
        this.cache = new Map(sorted.slice(0, this.maxEntries));
      }
      const obj = Object.fromEntries(this.cache.entries());
      fs.writeFileSync(this.cachePath, JSON.stringify(obj), 'utf8');
    } catch {
      // Ignore transient disk errors
    }
  }

  private buildCacheKey(engine: string, model: string, targetLang: TargetLanguage, text: string): string {
    return crypto
      .createHash('sha256')
      .update(`${engine}|${model}|${targetLang}|${text}`)
      .digest('hex')
      .slice(0, 24);
  }

  async translate(params: {
    text: string;
    settings: TranslatorSettings;
    engineOverride?: TranslationEngine;
    targetLangOverride?: TargetLanguage;
    cleanPdfOverride?: boolean;
    bypassCache?: boolean;
    paperTitle?: string;
  }): Promise<TranslateResult> {
    const started = Date.now();
    const originalText = params.text;
    const cleanPdf = params.cleanPdfOverride ?? params.settings.cleanPdfLineBreaks;
    const cleanedText = cleanPdf ? cleanPdfSelectionText(originalText) : originalText.trim();
    const targetLang = params.targetLangOverride ?? params.settings.targetLang;
    const requestedEngine = params.engineOverride ?? params.settings.engine;

    if (!cleanedText) {
      return {
        originalText,
        cleanedText: '',
        translatedText: '',
        engineUsed: requestedEngine,
        targetLang,
        cached: false,
        durationMs: 0,
      };
    }

    const modelKey = requestedEngine === 'llm' ? params.settings.llmModel : '';
    const cacheKey = this.buildCacheKey(requestedEngine, modelKey, targetLang, cleanedText);
    if (!params.bypassCache) {
      const hit = this.cache.get(cacheKey);
      if (hit) {
        hit.updatedAt = Date.now();
        return {
          originalText,
          cleanedText,
          translatedText: hit.translatedText,
          engineUsed: hit.engineUsed,
          targetLang,
          detectedSourceLang: hit.detectedSourceLang,
          cached: true,
          durationMs: Date.now() - started,
        };
      }
    }

    let translatedText = '';
    let detectedSourceLang: string | undefined;
    let engineUsed: string = requestedEngine;
    let fallbackNote: string | undefined;

    if (requestedEngine === 'google') {
      try {
        const res = await translateWithGoogle(cleanedText, targetLang, params.settings);
        translatedText = res.translatedText;
        detectedSourceLang = res.detectedSourceLang;
        engineUsed = 'google';
      } catch (googleErr) {
        // Automatic fallback to MyMemory if Google is unreachable
        try {
          const fb = await translateWithMyMemory(cleanedText, targetLang, params.settings);
          translatedText = fb.translatedText;
          detectedSourceLang = fb.detectedSourceLang;
          engineUsed = 'mymemory';
          fallbackNote = `Google 翻译暂不可达（${googleErr instanceof Error ? googleErr.message : String(googleErr)}），已自动回退到 MyMemory 引擎。`;
        } catch (mmErr) {
          throw new Error(
            `翻译失败：Google (${googleErr instanceof Error ? googleErr.message : String(googleErr)})；备用 MyMemory (${mmErr instanceof Error ? mmErr.message : String(mmErr)})。请在设置中检查代理或配置大模型 API。`,
          );
        }
      }
    } else if (requestedEngine === 'llm') {
      const res = await translateWithLlm(cleanedText, targetLang, params.settings, params.paperTitle);
      translatedText = res.translatedText;
      engineUsed = `llm:${params.settings.llmModel || 'custom'}`;
    } else if (requestedEngine === 'deepl') {
      const res = await translateWithDeepL(cleanedText, targetLang, params.settings);
      translatedText = res.translatedText;
      detectedSourceLang = res.detectedSourceLang;
      engineUsed = 'deepl';
    } else {
      const res = await translateWithMyMemory(cleanedText, targetLang, params.settings);
      translatedText = res.translatedText;
      detectedSourceLang = res.detectedSourceLang;
      engineUsed = 'mymemory';
    }

    this.cache.set(cacheKey, {
      translatedText,
      engineUsed,
      detectedSourceLang,
      updatedAt: Date.now(),
    });
    this.saveCache();

    return {
      originalText,
      cleanedText,
      translatedText,
      engineUsed,
      targetLang,
      detectedSourceLang,
      cached: false,
      durationMs: Date.now() - started,
      fallbackNote,
    };
  }
}
