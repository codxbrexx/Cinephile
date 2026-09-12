/**
 * functions/api/cinephile.js
 *
 * Cloudflare Pages Edge Function — Executes Cinephile backend API directly
 * on Cloudflare Edge network for 100% uptime, zero 502 gateway errors, and ultra-low latency.
 */

import handler from '../../api/cinephile.js';

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With",
};

export async function onRequest(context) {
  const { request } = context;

  // Handle CORS preflight
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const query = Object.fromEntries(url.searchParams.entries());

  let body = {};
  if (request.method === "POST" || request.method === "PUT") {
    try {
      body = await request.json();
    } catch (_) {}
  }

  const req = {
    method: request.method,
    headers: Object.fromEntries(request.headers.entries()),
    query,
    body,
    url: request.url,
  };

  let responseStatus = 200;
  let responseHeaders = new Headers(CORS_HEADERS);
  let responseBody = null;

  const res = {
    setHeader(key, value) {
      responseHeaders.set(key, value);
    },
    status(code) {
      responseStatus = code;
      return this;
    },
    json(data) {
      responseHeaders.set("Content-Type", "application/json");
      responseBody = JSON.stringify(data);
    },
    send(data) {
      responseBody = data;
    },
    end(data) {
      if (data) responseBody = data;
    },
  };

  try {
    await handler(req, res);
    return new Response(responseBody, {
      status: responseStatus,
      headers: responseHeaders,
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: `Cloudflare Edge Error: ${err.message}` }),
      { status: 500, headers: { "Content-Type": "application/json", ...CORS_HEADERS } }
    );
  }
}