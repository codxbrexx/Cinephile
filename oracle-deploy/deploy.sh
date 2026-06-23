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

cd "$APP_DIR"

# ── 2. Start / Restart with PM2 ─────────────────────────────
echo "⚡ Starting server with PM2..."
pm2 describe cinephile-api > /dev/null 2>&1 && pm2 restart cinephile-api --update-env || \
  pm2 start dev-api-server.mjs \
    --name cinephile-api \
    --env production \
    --max-memory-restart 400M \
    --restart-delay 3000 \
    --max-restarts 10

# ── 3. Save PM2 config & enable on reboot ───────────────────
pm2 save
sudo env PATH=$PATH:/usr/bin pm2 startup systemd -u $USER --hp $HOME 2>/dev/null || true

echo ""
echo "✅ Backend deployed successfully!"
echo "📊 PM2 Status:"
pm2 status
