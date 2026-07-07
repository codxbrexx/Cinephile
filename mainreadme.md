# Cinephile: Lifetime Block-Proof Streaming Architecture

This document provides a comprehensive technical analysis of the **Cinephile** project structure, current request-handling mechanics, potential future breaking points, and a detailed blueprint for building a completely block-resistant, zero-maintenance streaming platform.

---

## 📂 Current Project Structure & Flow

Here is a breakdown of how the components in this project interact to fetch and stream content:

### 1. Backend Layer (Serverless API Proxy)
*   **[api/cinephile.js](file:///home/muntazir/Desktop/cinephile/api/cinephile.js)**: 
    *   This is the core serverless entry point (designed for Vercel/Cloudflare Workers). 
    *   It mimics the private **AOneRoom (Moviebox) BFF/H5 API** by building custom request headers with MD5 signatures (`x-tr-signature`) and device metrics.
    *   Acts as a reverse proxy for movie details (`detail`), category shelves (`tabcontent`), media locations (`resources`/`playinfo`), and subtitles (`captions`).
    *   Implements a custom video chunk forwarder (`handleVideoProxy`) to stream video parts and bypass CORS blockages.
*   **[dev-api-server.mjs](file:///home/muntazir/Desktop/cinephile/dev-api-server.mjs)**: 
    *   A local Node.js server wrapper running on port `3000` that loads the `api/cinephile.js` handler dynamically. Vite proxies local `/api/*` calls here.

### 2. Frontend Layer (React Web App)
*   **[src/hooks/useCinephileStream.js](file:///home/muntazir/Desktop/cinephile/src/hooks/useCinephileStream.js)**:
    *   Coordinates the client-side playback flow.
    *   It first runs a search using the media title and maps regional dub candidate languages (like Hindi or English).
    *   Queries `playinfo` and `resources` endpoints from the backend proxy in parallel.
    *   Cleans and orders HLS/DASH/MP4 formats depending on the client device (e.g., preferring HLS on mobile devices to prevent audio codec issues).
    *   Extracts external streams (e.g., KissKH) directly in the browser when available.
*   **[src/utils/cinephileCache.js](file:///home/muntazir/Desktop/cinephile/src/utils/cinephileCache.js)**:
    *   Manages short-term localStorage and sessionStorage client caches for search results and detail queries to reduce duplicate API handshakes.

### 3. Deploy Configuration
*   **[oracle-deploy/](file:///home/muntazir/Desktop/cinephile/oracle-deploy)**:
    *   Contains configuration and bash automation to transfer, compile, and run the backend server under **PM2** on an Oracle Cloud Ubuntu VM, exposed via **Nginx** with reverse-proxy caching.

---

## 🚫 Advanced Blocking Vectors: Why Upstreams Block Us

Automated security engines (like Cloudflare Enterprise WAF) protect movie databases using multiple inspection levels:

```mermaid
graph TD
    A[Scraper Request] --> B{Inspection Layer}
    B -->|IP Geolocation| C[Datacenter IP Blacklists]
    B -->|TLS Session| D[JA3/JA4 TLS Fingerprint Check]
    B -->|HTTP Settings| E[HTTP/2 Settings & Frame order]
    B -->|Client Tokens| F[Android Client/Device Spoof Mismatches]
    B -->|Header Integrity| G[Header Ordering & Case Validation]
    C & D & E & F & G --> H[HTTP 403 / 406 Challenge Block]
```

### 1. Datacenter IP Filtering
Commercial cloud IPs (from Oracle, AWS, Google Cloud, DigitalOcean, Vercel) are public knowledge. Security filters apply a blanket ban on incoming requests originating from these IP subnets.

### 2. TLS Fingerprinting (JA3/JA4/JA5 Signature)
During the TLS Handshake, clients exchange cryptographic parameters (cipher suites, extensions). 
*   Standard Node.js `fetch` or `axios` handshakes have a distinct, easily recognizable signature (JA3 signature). 
*   If your request headers claim to be a *"Xiaomi Android phone running Chrome"* but your TLS signature says *"Node.js runtime environment"*, Cloudflare blocks the request instantly.

### 3. HTTP/2 and Header Ordering
Modern firewalls inspect the order and case of HTTP headers:
*   Real browsers and mobile apps send headers in a fixed order (e.g., `Host` first, then `User-Agent`, `Accept`, etc.).
*   Standard JS HTTP request libraries often send headers in alphabetical or random order, raising immediate red flags.

### 4. CDN IP-Locking on Stream Playback
When you request a movie play link, AOneRoom returns a signed video URL (e.g. `.m3u8` or `.mp4` segment links). 
*   These signed URLs are often **IP-locked** by their CDN.
*   If your backend proxy fetches the play link using Proxy IP A, but the user's browser attempts to download/stream the video segments from their home IP B, the CDN returns a `403 Forbidden` error.

---

## 🛠️ The 4 Pillars of a Lifetime Block-Proof Setup

To build a zero-maintenance, lifetime-resilient system, you must implement the following architectural features:

### Pillar 1: Smart Residential Rotating Proxies @COMPLETED
*   **Backconnect Rotation**: Integrate with providers like **Smartproxy** or **Oxylabs** to use residential backconnect ports. Every connection dynamically uses a clean, residential home IP address. @COMPLETED - Rotates through validated SOCKS/HTTP residential proxy dispatchers
*   **Sticky Ports for Signatures**: Use sticky session ports (e.g. `session-12345` suffix in proxy credentials) so that both token generation and content retrieval requests use the *same* IP for at least 5 minutes before rotating. @COMPLETED - Implemented token-to-proxy sticky session mapping
*   **Webshare Auto-refresh API**: Write a Cron scheduler that queries the Webshare API to rotate/replace flagged IPs in your subscription pool whenever validation tests fail. @COMPLETED - Implemented active Webshare IP list refresh & rotate scheduler

### Pillar 2: High-Performance Cache (Redis) @COMPLETED
*   **Metadata Caching**: Cache all static items (category list, search queries, person/cast details) in **Redis** with a TTL of **7 to 30 days**. Since this data never changes, you save 90% of browse hits. @COMPLETED - Auto fallback to memory-cache if Redis disconnected
*   **Video URL Caching (2-Hour TTL)**: Cache parsed playinfo results for exactly 2 hours (or slightly below the token's expiration window). Duplicate video requests within this window will serve instantly without calling the upstream servers. @COMPLETED - 2-Hour playinfo TTL





### Pillar 4: Token Pool & Hardware Spoofing @COMPLETED
*   **Token Pool Manager**: Maintain an in-memory array of `10-20` active mobile tokens. Do not reuse a single token across multiple client sessions. @COMPLETED - Rotating token pool with auto cleanup
*   **Device Profiles**: Dynamically generate random device details: @COMPLETED - Dynamic hardware profile generation bound to tokens
    *   Rotate Android models (e.g., `Samsung SM-G998B`, `Google Pixel 7 Pro`, `OnePlus 11`). @COMPLETED
    *   Generate random Device IDs (32-character hex) and unique Google Advertising IDs (GAID). @COMPLETED
    *   Rotate client software versions. @COMPLETED

---

## 🔮 Future Risks & Maintenance Roadmap

1.  **App Signature Updates**: AOneRoom may change their MD5 signing algorithm or rotate `SECRET_KEY_DEFAULT` / `SECRET_KEY_ALT`. 
    *   *Mitigation*: Keep these keys inside environment variables on your Oracle Cloud VM. If they change, you can update them in `.env` without redeploying the code.
2.  **Google Play Integrity Shift**: Upstream APIs may force validation via Google SafetyNet / Play Integrity, which cannot be emulated on serverless functions.
    *   *Mitigation*: Maintain web-based fallback APIs (like H5 endpoints) which do not require hardware-backed integrity tokens.
3.  **TLS Fingerprint Block**: If Cloudflare turns on strict TLS validation.
    *   *Mitigation*: Swap standard Node `fetch` with `undici` configured to spoof browser TLS handshakes, or route requests through custom proxy servers that rewrite client hellos.
4.  **CORS Referrer Filters**: Upstream players blocking requests without matching referrers.
    *   *Mitigation*: Keep the `handleVideoProxy` module active to modify and attach the correct referrer header (`Referer: https://fzmovies.co/` or `Origin: https://h5.aoneroom.com/`) on every video chunk fetch.