#!/bin/bash
# ============================================================
# Cinephile Backend — Deploy / Update Script
# Run this every time you want to update the backend
# Usage: bash deploy.sh
# ============================================================

set -e

APP_DIR="/opt/cinephile-api"

echo "🚀 Deploying Cinephile Backend..."
echo "================================="

# ── 1. Copy backend files ────────────────────────────────────
echo "📁 Copying backend files..."
cp dev-api-server.mjs "$APP_DIR/"
cp -r api "$APP_DIR/"
cp README.md "$APP_DIR/" 2>/dev/null || true

# Copy .env if it exists
if [ -f ".env.production" ]; then
  cp .env.production "$APP_DIR/.env"
  echo "✅ Environment file copied"
fi

# ── 2. Update Nginx config with caching ─────────────────────
echo "🔧 Updating Nginx configuration..."

# Create Nginx cache directory if it doesn't exist
sudo mkdir -p /var/cache/nginx/cinephile
sudo chown -R www-data:www-data /var/cache/nginx/cinephile 2>/dev/null || \
  sudo chown -R nginx:nginx /var/cache/nginx/cinephile 2>/dev/null || true

# Copy nginx config
sudo cp nginx.conf /etc/nginx/sites-available/cinephile
sudo ln -sf /etc/nginx/sites-available/cinephile /etc/nginx/sites-enabled/cinephile 2>/dev/null || true

# Remove default nginx site if it conflicts
sudo rm -f /etc/nginx/sites-enabled/default 2>/dev/null || true

# Test & reload nginx
echo "🔍 Testing Nginx config..."
sudo nginx -t && sudo systemctl reload nginx && echo "✅ Nginx reloaded with caching enabled" || echo "⚠️  Nginx config test failed — check /etc/nginx/sites-available/cinephile"

cd "$APP_DIR"

# ── 3. Ensure PM2 runs in FORK mode (not cluster) ───────────
# Fork mode = single process = shared in-memory cache = 4x cache efficiency
echo "⚡ Starting server with PM2 (fork mode)..."
pm2 describe cinephile-api > /dev/null 2>&1 && pm2 restart cinephile-api --update-env || \
  pm2 start dev-api-server.mjs \
    --name cinephile-api \
    --env production \
    --instances 1 \
    --max-memory-restart 600M \
    --restart-delay 3000 \
    --max-restarts 10

# ── 4. Save PM2 config & enable on reboot ───────────────────
pm2 save
sudo env PATH=$PATH:/usr/bin pm2 startup systemd -u $USER --hp $HOME 2>/dev/null || true

echo ""
echo "✅ Backend deployed successfully!"
echo "📊 PM2 Status:"
pm2 status
echo ""
echo "📈 Nginx Cache Status:"
echo "   Cache dir: /var/cache/nginx/cinephile"
echo "   Check cache hits: curl -I 'https://api.cinephile.live/api/cinephile?action=home' | grep X-Cache-Status"
