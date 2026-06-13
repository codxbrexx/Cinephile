import handler from '../../api/moviebox.js';

export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);

  // Parse query parameters
  const query = Object.fromEntries(url.searchParams.entries());
  const action = query.action;

  // Cache configuration
  const cacheableActions = ['home', 'tabcontent', 'detail', 'suggest', 'search'];
  const isCacheable = request.method === 'GET' && cacheableActions.includes(action);
  const cache = caches.default;
  const cacheKey = new Request(request.url, request);

  if (isCacheable) {
    try {
      const cachedResponse = await cache.match(cacheKey);
      if (cachedResponse) {
        // Return cached response but ensure CORS headers are present
        const corsHeaders = new Headers(cachedResponse.headers);
        corsHeaders.set('Access-Control-Allow-Origin', '*');
        return new Response(cachedResponse.body, {
          status: cachedResponse.status,
          statusText: cachedResponse.statusText,
          headers: corsHeaders
        });
      }
    } catch (e) {
      console.error('[Cloudflare Edge Cache] Match error:', e);
    }
  }

  // Parse headers
  const headers = {};
  for (const [key, value] of request.headers.entries()) {
    headers[key] = value;
  }

  // Inject client IP into request headers for rate limiting and geoblocking check
  const clientIp = request.headers.get('CF-Connecting-IP') || request.headers.get('x-forwarded-for') || 'unknown';
  headers['x-forwarded-for'] = clientIp;

  // Create a mock Vercel request object
  const mockReq = {
    method: request.method,
    query,
    headers,
    url: request.url,
  };

  let responseStatus = 200;
  const responseHeaders = new Headers({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  let responseBody = null;

  // Create a mock Vercel response object
  const mockRes = {
    _headers: {},
    _status: 200,
    setHeader(key, value) {
      responseHeaders.set(key, value);
      return this;
    },
    status(code) {
      responseStatus = code;
      return this;
    },
    json(data) {
      responseBody = JSON.stringify(data);
      responseHeaders.set('Content-Type', 'application/json');
      return this;
    },
    send(data) {
      responseBody = data;
      return this;
    },
    end(data) {
      if (data) responseBody = data;
      return this;
    },
    writeHead(statusCode, statusMessage, headers) {
      responseStatus = statusCode;
      let actualHeaders = headers || statusMessage;
      if (actualHeaders && typeof actualHeaders === 'object') {
        Object.entries(actualHeaders).forEach(([k, v]) => {
          responseHeaders.set(k, v);
        });
      }
      return this;
    }
  };

  try {
    await handler(mockReq, mockRes);
  } catch (err) {
    console.error('[Cloudflare Adapter] Handler error:', err);
    return new Response(JSON.stringify({ ok: false, error: err.message }), {
      status: 500,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      },
    });
  }

  // Handle redirects
  if (responseStatus === 302 || responseStatus === 301) {
    const location = responseHeaders.get('Location');
    if (location) {
      return Response.redirect(location, responseStatus);
    }
  }

  // Construct response
  const finalResponse = new Response(responseBody, {
    status: responseStatus,
    headers: responseHeaders,
  });

  // Store in Cloudflare Edge Cache if valid
  if (isCacheable && responseStatus === 200 && responseBody) {
    let ttl = 300; // 5 minutes default (home, tabcontent)
    if (action === 'detail') {
      ttl = 1800; // 30 minutes for static movie/show detail views
    } else if (action === 'suggest' || action === 'search') {
      ttl = 600; // 10 minutes for autocomplete and search queries
    }

    // Set Edge-cache headers for Cloudflare Cache API
    responseHeaders.set('Cache-Control', `public, max-age=${ttl}`);
    
    const cacheResponse = new Response(responseBody, {
      status: responseStatus,
      headers: responseHeaders,
    });

    try {
      // Use waitUntil to run background cache put without delaying user response
      context.waitUntil(cache.put(cacheKey, cacheResponse.clone()));
    } catch (e) {
      console.error('[Cloudflare Edge Cache] Put error:', e);
    }

    return cacheResponse;
  }

  return finalResponse;
}
