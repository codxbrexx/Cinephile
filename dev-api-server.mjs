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

const __dirname = dirname(fileURLToPath(import.meta.url));

// Load environment variables from .env file
function loadEnv() {
  const envPath = join(__dirname, '.env');
  if (existsSync(envPath)) {
    // Clear previously parsed dynamic proxy variables to prevent stale values
    delete process.env.CF_PROXIES;
    delete process.env.CF_PROXY;
    delete process.env.VERCEL_SEARCH_PROXY;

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
}

// Initial load
loadEnv();

let cachedHandler = null;

// Dynamically import the api handler (bypassing cache in development for hot-reloading)
async function loadHandler() {
  const { default: handler } = await import(`./api/cinephile.js?t=${Date.now()}`);
  return handler;
}

const PORT = process.env.PORT || 3000;

createServer(async (req, res) => {
  loadEnv(); // Reload on every request
  const url = new URL(req.url, `http://localhost:${PORT}`);

  if (!url.pathname.startsWith('/api/')) {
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
}).listen(PORT, '127.0.0.1', () => {
  console.log(`🎬 Cinephile dev API server running on port ${PORT}`);
});
