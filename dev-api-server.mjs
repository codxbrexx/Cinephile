/**
 * dev-api-server.mjs  – Minimal local dev server that mimics the Vercel
 * /api/moviebox endpoint for local development.
 *
 * Usage: node dev-api-server.mjs
 * (Runs on port 3000; Vite proxies /api/* → http://localhost:3000)
 */

import { createServer } from 'http';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { join, dirname } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Dynamically import the api handler
async function loadHandler() {
  const { default: handler } = await import('./api/moviebox.js');
  return handler;
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:3000`);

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
    json(data) {
      this._body = JSON.stringify(data);
      res.writeHead(this._status, {
        'Content-Type': 'application/json',
        ...this._headers,
      });
      res.end(this._body);
    },
    end() {
      res.writeHead(this._status, this._headers);
      res.end();
    },
  };

  const mockReq = { method: req.method, query, headers: req.headers };

  try {
    const handler = await loadHandler();
    await handler(mockReq, mockRes);
  } catch (e) {
    console.error('Handler error:', e);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: e.message }));
  }
}).listen(3000, () => {
  console.log('🎬 MovieBox dev API server running at http://localhost:3000');
});
