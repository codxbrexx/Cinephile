/**
 * dev-api-server.mjs  – Minimal local dev server that mimics the Vercel
 * /api/cinephile endpoint for local development.
 *
 * Usage: node dev-api-server.mjs
 * (Runs on port 3000; Vite proxies /api/* → http://localhost:3000)
 */

import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { join, dirname } from 'path';
import { spawn } from 'child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Disable strict TLS check globally for local dev proxying
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

// Load environment variables from .env file
const envPath = join(__dirname, '.env');
if (existsSync(envPath)) {
  const envContent = readFileSync(envPath, 'utf8');
  envContent.split(/\r?\n/).forEach(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const firstEquals = trimmed.indexOf('=');
    if (firstEquals === -1) return;
    const key = trimmed.slice(0, firstEquals).trim();
    let val = trimmed.slice(firstEquals + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    process.env[key] = val;
  });
}

// Dynamically import the api handler with query cache buster for instant dev updates
async function loadHandler() {
  const { default: handler } = await import(`./api/cinephile.js?update=${Date.now()}`);
  return handler;
}

const PORT = process.env.PORT || 3000;

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  if (!url.pathname.startsWith('/api/')) {
    const distPath = join(__dirname, 'dist');
    if (existsSync(distPath)) {
      const relPath = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const filePath = join(distPath, relPath);
      if (existsSync(filePath)) {
        try {
          const content = readFileSync(filePath);
          const ext = filePath.slice(filePath.lastIndexOf('.')).toLowerCase();
          const mimeTypes = {
            '.html': 'text/html; charset=utf-8',
            '.js': 'text/javascript; charset=utf-8',
            '.css': 'text/css; charset=utf-8',
            '.json': 'application/json',
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.svg': 'image/svg+xml',
            '.ico': 'image/x-icon',
            '.woff2': 'font/woff2',
          };
          res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
          res.end(content);
          return;
        } catch (_) {}
      }
      // SPA index.html fallback for client-side React routes
      const indexHtml = join(distPath, 'index.html');
      if (existsSync(indexHtml)) {
        try {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(readFileSync(indexHtml));
          return;
        } catch (_) {}
      }
    }
    res.writeHead(404);
    res.end('Not Found');
    return;
  }

  // Build a minimal req/res interface compatible with the Vercel handler
  const query = Object.fromEntries(url.searchParams.entries());

  const mockRes = {
    _headers: {},
    _status: 200,
    _body: null,
    setHeader(k, v) { this._headers[k] = v; },
    status(code) { this._status = code; return this; },
    writeHead(statusCode, statusMessage, headers) {
      let actualHeaders = headers;
      if (typeof statusMessage === 'object') {
        actualHeaders = statusMessage;
      }
      this._status = statusCode;
      if (actualHeaders) {
        Object.entries(actualHeaders).forEach(([k, v]) => this.setHeader(k, v));
      }
      if (!res.headersSent) {
        res.writeHead(this._status, this._headers);
      }
      return this;
    },
    json(data) {
      this._body = JSON.stringify(data);
      if (!res.headersSent) {
        res.writeHead(this._status, {
          'Content-Type': 'application/json',
          ...this._headers,
        });
      }
      res.end(this._body);
    },
    send(data) {
      this._body = data;
      if (!res.headersSent) {
        res.writeHead(this._status, this._headers);
      }
      res.end(this._body);
    },
    end(data) {
      if (!res.headersSent) {
        res.writeHead(this._status, this._headers);
      }
      res.end(data);
    },
    write(chunk) {
      if (!res.headersSent) {
        res.writeHead(this._status, this._headers);
      }
      return res.write(chunk);
    },
    on(event, handler) {
      return res.on(event, handler);
    },
    once(event, handler) {
      return res.once(event, handler);
    },
    emit(event, ...args) {
      return res.emit(event, ...args);
    },
    removeListener(event, handler) {
      return res.removeListener(event, handler);
    },
  };

  // Read request body for POST/PUT requests
  let body = '';
  if (req.method === 'POST' || req.method === 'PUT') {
    for await (const chunk of req) {
      body += chunk;
    }
  }

  let jsonBody = {};
  if (body) {
    try {
      jsonBody = JSON.parse(body);
    } catch {}
  }

  const mockReq = {
    method: req.method,
    query,
    headers: req.headers,
    body: jsonBody,
    on(event, handler) {
      return req.on(event, handler);
    },
    once(event, handler) {
      return req.once(event, handler);
    },
    emit(event, ...args) {
      return req.emit(event, ...args);
    },
    removeListener(event, handler) {
      return req.removeListener(event, handler);
    },
  };

  try {
    const handler = await loadHandler();
    await handler(mockReq, mockRes);
  } catch (e) {
    console.error('Handler error:', e);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: e.message }));
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.warn(`[dev-api-server] Port ${PORT} is already in use by another running process.`);
    console.warn(`[dev-api-server] Frontend/Vite can still connect to the existing API server.`);
    if (process.env.NODE_ENV !== 'production' && !process.argv.includes('--no-vite')) {
      const viteProcess = spawn('npx', ['vite'], { stdio: 'inherit', shell: true });
      const cleanExit = () => {
        try { viteProcess.kill(); } catch (_) {}
        process.exit(0);
      };
      process.on('SIGINT', cleanExit);
      process.on('SIGTERM', cleanExit);
    }
  } else {
    console.error('Server error:', err);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`🎬 Cinephile dev API server running on port ${PORT}`);
  if (process.env.NODE_ENV !== 'production' && !process.argv.includes('--no-vite')) {
    const viteProcess = spawn('npx', ['vite'], { stdio: 'inherit', shell: true });
    const cleanExit = () => {
      try { viteProcess.kill(); } catch (_) {}
      process.exit(0);
    };
    process.on('SIGINT', cleanExit);
    process.on('SIGTERM', cleanExit);
  }
});

// ─── Render.com Free Tier Keep-Alive (auto-ping every 14 min) ────────────────
// Render free services sleep after 15 min of inactivity. This self-ping prevents that.
if (process.env.RENDER_EXTERNAL_URL) {
  const PING_URL = `${process.env.RENDER_EXTERNAL_URL}/api/cinephile?action=ping`;
  const PING_INTERVAL = 14 * 60 * 1000; // 14 minutes

  setInterval(async () => {
    try {
      const { fetch } = await import('undici');
      await fetch(PING_URL, { signal: AbortSignal.timeout(10000) });
      console.log('[Keep-Alive] Pinged Render to prevent sleep ✓');
    } catch (err) {
      console.warn('[Keep-Alive] Ping failed (non-critical):', err.message);
    }
  }, PING_INTERVAL);

  console.log(`[Keep-Alive] Auto-ping enabled → ${PING_URL} every 14 min`);
}
