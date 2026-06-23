/**
 * Cinephile Cloudflare Worker API CORS Proxy
 * 
 * Instructions:
 * 1. Log in to your Cloudflare Dashboard (https://dash.cloudflare.com)
 * 2. Go to "Workers & Pages" -> Click "Create application" -> "Create Worker".
 * 3. Name your worker (e.g. `cinephile-proxy`) and click "Deploy".
 * 4. Click "Edit code", paste the contents of this file, and click "Save and deploy".
 * 5. Copy the URL of your deployed Worker (e.g. `https://cinephile-proxy.<your-subdomain>.workers.dev`).
 * 6. Set this URL in your VM's `.env` as `CF_PROXY` (e.g. `CF_PROXY=https://cinephile-proxy.<your-subdomain>.workers.dev`).
 */

const HOST_POOL = [
  'https://api3.aoneroom.com',
  'https://api6.aoneroom.com',
  'https://api.inmoviebox.com',
  'https://api5.aoneroom.com',
  'https://api4.aoneroom.com',
  'https://api.aoneroom.com',
];

export default {
  async fetch(request, env, ctx) {
    // Handle CORS preflight requests
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': '*',
          'Access-Control-Max-Age': '86400',
        },
      });
    }

    const url = new URL(request.url);
    const targetHost = request.headers.get('X-Target-Host') || HOST_POOL[0];

    // Safety check to ensure we only proxy to allowed domains
    const isAllowedHost = HOST_POOL.some(host => targetHost.startsWith(host)) || 
                          targetHost.includes('aoneroom.com') || 
                          targetHost.includes('inmoviebox.com');

    if (!isAllowedHost) {
      return new Response(JSON.stringify({ code: -1, message: 'Forbidden target host' }), {
        status: 403,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }

    const targetUrl = `${targetHost}${url.pathname}${url.search}`;

    // Clone headers and remove ones that shouldn't be forwarded to the destination
    const newHeaders = new Headers();
    for (const [key, val] of request.headers.entries()) {
      const lowerKey = key.toLowerCase();
      if (
        lowerKey !== 'host' &&
        lowerKey !== 'cf-connecting-ip' &&
        lowerKey !== 'cf-ipcountry' &&
        lowerKey !== 'cf-visitor' &&
        lowerKey !== 'cf-ray' &&
        lowerKey !== 'x-target-host' &&
        lowerKey !== 'x-forwarded-for' &&
        lowerKey !== 'x-real-ip'
      ) {
        newHeaders.set(key, val);
      }
    }

    try {
      const fetchOptions = {
        method: request.method,
        headers: newHeaders,
        redirect: 'follow',
      };

      if (request.method !== 'GET' && request.method !== 'HEAD') {
        fetchOptions.body = await request.clone().arrayBuffer();
      }

      const response = await fetch(targetUrl, fetchOptions);

      // Create new headers to allow CORS
      const responseHeaders = new Headers(response.headers);
      responseHeaders.set('Access-Control-Allow-Origin', '*');
      responseHeaders.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      responseHeaders.set('Access-Control-Allow-Headers', '*');

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders,
      });
    } catch (err) {
      return new Response(JSON.stringify({ code: -1, message: `Worker Proxy Error: ${err.message}` }), {
        status: 500,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }
  },
};
