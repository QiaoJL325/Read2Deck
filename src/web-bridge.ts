import http from 'node:http';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';

export type BridgeToolInvoker = (
  name: string,
  args: Record<string, unknown>,
) => Promise<{
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}>;

export interface WebBridgeOptions {
  appVersion: string;
  readAppHtml: () => string;
  invokeTool: BridgeToolInvoker;
  port?: number;
}

export interface WebBridgeInstance {
  url: string;
  port: number;
  token: string;
  createLaunchUrl(initialPayload?: Record<string, unknown>): string;
  close(): Promise<void>;
}

const MAX_JSON_BODY_BYTES = 16 * 1024 * 1024; // 16 MiB (supports chunked PDF uploads & figure captures)

export function openUrlInOsBrowser(url: string): Promise<void> {
  if (!/^http:\/\/127\.0\.0\.1:\d+\//.test(url)) {
    return Promise.reject(new Error('Refusing to open non-loopback companion URL'));
  }
  return new Promise((resolve, reject) => {
    if (process.platform === 'win32') {
      execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    } else if (process.platform === 'darwin') {
      execFile('open', [url], (err) => {
        if (err) reject(err);
        else resolve();
      });
    } else {
      execFile('xdg-open', [url], (err) => {
        if (err) reject(err);
        else resolve();
      });
    }
  });
}

function buildCompanionShellHtml(opts: {
  token: string;
  appVersion: string;
  initialPayload?: Record<string, unknown>;
}): string {
  const safeToken = JSON.stringify(opts.token);
  const safeVersion = JSON.stringify(opts.appVersion);
  const safeInitial = JSON.stringify(opts.initialPayload ?? null).replace(/<\/script/gi, '<\\/script');

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Read2Deck · Codex Companion</title>
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0' stop-color='%235CE1E6'/%3E%3Cstop offset='1' stop-color='%231D4ED8'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect x='6' y='6' width='116' height='116' rx='28' fill='%23141923'/%3E%3Cg transform='rotate(-14 53 59)'%3E%3Crect x='29' y='25' width='48' height='68' rx='10' fill='%23fff' fill-opacity='.18'/%3E%3C/g%3E%3Cg transform='rotate(-5 64 68.5)'%3E%3Crect x='34' y='42.5' width='60' height='46' rx='10' fill='url(%23g)'/%3E%3C/g%3E%3Crect x='41' y='61' width='62' height='41' rx='10' fill='%23fff'/%3E%3Crect x='51' y='71' width='18' height='5' rx='2.5' fill='%230B57D0'/%3E%3Cpath d='M97.5 23.5C98.4 29.4 100.8 31.9 106.7 32.7 100.8 33.6 98.4 36 97.5 41.9 96.7 36 94.2 33.6 88.3 32.7 94.2 31.9 96.7 29.4 97.5 23.5Z' fill='%237DD3FC'/%3E%3C/svg%3E" />
  <style>
    html, body {
      margin: 0;
      padding: 0;
      width: 100vw;
      height: 100vh;
      overflow: hidden;
      background: #ffffff;
    }
    @media (prefers-color-scheme: dark) {
      html, body { background: #131314; }
    }
    #zpt-app-frame {
      display: block;
      width: 100%;
      height: 100%;
      border: none;
    }
  </style>
</head>
<body>
  <iframe id="zpt-app-frame" src="/app.html?token=${encodeURIComponent(opts.token)}" allow="clipboard-read; clipboard-write"></iframe>
  <script>
    (function () {
      const TOKEN = ${safeToken};
      const VERSION = ${safeVersion};
      const INITIAL_PAYLOAD = ${safeInitial};
      const frame = document.getElementById('zpt-app-frame');
      const mql = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
      let initializedSent = false;

      function currentTheme() {
        return mql && mql.matches ? 'dark' : 'light';
      }

      function postToApp(payload) {
        if (frame && frame.contentWindow) {
          frame.contentWindow.postMessage(payload, window.location.origin);
        }
      }

      if (mql && typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', () => {
          postToApp({
            jsonrpc: '2.0',
            method: 'ui/notifications/host-context-changed',
            params: { theme: currentTheme() },
          });
        });
      }

      window.addEventListener('message', async (ev) => {
        if (!frame || ev.source !== frame.contentWindow) return;
        const msg = ev.data;
        if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return;

        if (msg.method === 'ui/initialize') {
          postToApp({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              protocolVersion: msg.params?.protocolVersion || '2026-01-26',
              hostInfo: { name: 'codex-web-companion', version: VERSION },
              hostCapabilities: {
                serverTools: {},
                openLinks: {},
              },
              hostContext: {
                theme: currentTheme(),
                displayMode: 'fullscreen',
                availableDisplayModes: ['fullscreen'],
                platform: 'web',
              },
            },
          });
          return;
        }

        if (msg.method === 'ui/notifications/initialized') {
          if (INITIAL_PAYLOAD && !initializedSent) {
            initializedSent = true;
            setTimeout(() => {
              postToApp({
                jsonrpc: '2.0',
                method: 'ui/notifications/tool-result',
                params: {
                  content: [{ type: 'text', text: 'initialized' }],
                  structuredContent: INITIAL_PAYLOAD,
                },
              });
            }, 60);
          }
          return;
        }

        if (msg.method === 'ui/open-link' && msg.params?.url) {
          try {
            window.open(String(msg.params.url), '_blank', 'noopener,noreferrer');
            postToApp({ jsonrpc: '2.0', id: msg.id, result: {} });
          } catch {
            postToApp({ jsonrpc: '2.0', id: msg.id, result: { isError: true } });
          }
          return;
        }

        if (msg.method === 'tools/call') {
          try {
            const resp = await fetch('/api/tool', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-ZPT-Token': TOKEN,
              },
              body: JSON.stringify({
                name: msg.params?.name,
                arguments: msg.params?.arguments || {},
              }),
            });
            const data = await resp.json();
            if (!resp.ok) {
              postToApp({
                jsonrpc: '2.0',
                id: msg.id,
                result: {
                  isError: true,
                  content: [{ type: 'text', text: data?.error || ('HTTP ' + resp.status) }],
                },
              });
            } else {
              postToApp({ jsonrpc: '2.0', id: msg.id, result: data });
            }
          } catch (err) {
            postToApp({
              jsonrpc: '2.0',
              id: msg.id,
              result: {
                isError: true,
                content: [{ type: 'text', text: err && err.message ? err.message : String(err) }],
              },
            });
          }
        }
      });
    })();
  </script>
</body>
</html>`;
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_JSON_BODY_BYTES) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

export async function startWebBridge(options: WebBridgeOptions): Promise<WebBridgeInstance> {
  const token = crypto.randomBytes(16).toString('hex');
  const launchPayloads = new Map<string, Record<string, unknown>>();

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const headerToken = String(req.headers['x-zpt-token'] || '');
      const queryToken = url.searchParams.get('token') || '';
      const validToken = headerToken === token || queryToken === token;

      if (!validToken) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Forbidden: missing or invalid companion session token' }));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/healthz') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, mode: 'web-bridge', version: options.appVersion }));
        return;
      }

      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        const launchId = url.searchParams.get('launch') || '';
        const initialPayload = launchId ? launchPayloads.get(launchId) : undefined;
        const html = buildCompanionShellHtml({
          token,
          appVersion: options.appVersion,
          initialPayload,
        });
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(html);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/app.html') {
        const appHtml = options.readAppHtml();
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(appHtml);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/tool') {
        const body = await readJsonBody(req);
        const toolName = typeof body.name === 'string' ? body.name.trim() : '';
        const toolArgs =
          body.arguments && typeof body.arguments === 'object' && !Array.isArray(body.arguments)
            ? (body.arguments as Record<string, unknown>)
            : {};
        if (!toolName) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Missing tool name' }));
          return;
        }
        const result = await options.invokeTool(toolName, toolArgs);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Not found' }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: msg }));
    }
  });

  const listenPort = typeof options.port === 'number' && options.port >= 0 ? options.port : 0;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(listenPort, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : listenPort;
  const baseUrl = `http://127.0.0.1:${actualPort}/?token=${encodeURIComponent(token)}`;

  return {
    url: baseUrl,
    port: actualPort,
    token,
    createLaunchUrl(initialPayload?: Record<string, unknown>): string {
      if (!initialPayload) return baseUrl;
      const id = crypto.randomBytes(6).toString('hex');
      launchPayloads.set(id, initialPayload);
      if (launchPayloads.size > 20) {
        const oldest = launchPayloads.keys().next().value;
        if (oldest) launchPayloads.delete(oldest);
      }
      return `${baseUrl}&launch=${id}`;
    },
    close(): Promise<void> {
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
