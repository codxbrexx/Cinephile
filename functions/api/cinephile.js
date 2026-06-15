export async function onRequest(context) {
  const { request, env } = context;

  // 1. Retrieve Hugging Face Space URL and Access Token from environment
  const targetBase = env.HF_SPACE_URL; 
  const token = env.HF_TOKEN;

  if (!targetBase || !token) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: "Cloudflare Pages Function configuration error. Please define HF_SPACE_URL and HF_TOKEN in environment variables."
      }),
      {
        status: 500,
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*"
        }
      }
    );
  }

  // 2. Build the destination URL by appending path and query parameters
  const url = new URL(request.url);
  // Reconstruct target URL, e.g. https://user-space.hf.space/api/cinephile?action=home
  const targetUrl = `${targetBase.replace(/\/$/, '')}${url.pathname}${url.search}`;

  // 3. Setup proxy request headers
  const headers = new Headers(request.headers);
  // Inject the Hugging Face Authorization header securely on the server side
  headers.set("Authorization", `Bearer ${token}`);
  // Set forwarded headers so the backend knows the public frontend URL
  headers.set("x-forwarded-host", url.host);
  headers.set("x-forwarded-proto", url.protocol.replace(':', ''));
  // Clear any existing host header so fetch sets the correct host for HF
  headers.delete("host");

  try {
    // 4. Fetch from the private Hugging Face Space
    // redirect: "manual" prevents Cloudflare from downloading video files during redirects
    const response = await fetch(targetUrl, {
      method: request.method,
      headers: headers,
      body: request.method !== "GET" && request.method !== "HEAD" ? request.body : undefined,
      redirect: "manual"
    });

    // 5. Handle redirects (302 Found) for video and segment streaming actions
    if (response.status === 302 || response.status === 301 || response.status === 307 || response.status === 308) {
      const location = response.headers.get("Location");
      return new Response(null, {
        status: response.status,
        headers: {
          "Location": location,
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-store"
        }
      });
    }

    // 6. Return response to client with CORS headers
    const newHeaders = new Headers(response.headers);
    newHeaders.set("Access-Control-Allow-Origin", "*");
    newHeaders.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    newHeaders.set("Access-Control-Allow-Headers", "Content-Type");

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: newHeaders
    });
  } catch (error) {
    console.error("[CF Edge Proxy Error]:", error);
    return new Response(
      JSON.stringify({ ok: false, error: `Proxy failed to connect to backend: ${error.message}` }),
      {
        status: 502,
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*"
        }
      }
    );
  }
}
