#!/bin/bash
# ============================================================
# Cinephile Backend — Automated Oracle Cloud Deployment Script
# Run this locally to deploy to your VM.
# ============================================================

set -e

VM_IP="140.245.14.109"
SSH_KEY="/home/muntazir/Downloads/ssh-key-2026-06-21.key"
USER="ubuntu"

echo "🏁 Starting Local Deployment Script to Oracle Cloud..."
echo "IP: $VM_IP"
echo "Key: $SSH_KEY"
echo "===================================================="

# ── 1. Transfer files to VM ──────────────────────────────────
echo "📤 Transferring files & static frontend build to Oracle Cloud VM..."
scp -i "$SSH_KEY" -o StrictHostKeyChecking=no -r \
  dist \
  dev-api-server.mjs \
  package.json \
  api \
  oracle-deploy \
  "$USER@$VM_IP:~/"

# ── 2. Copy files to app directory on VM ─────────────────────
echo "📁 Setting up backend files on VM..."
ssh -i "$SSH_KEY" -o StrictHostKeyChecking=no "$USER@$VM_IP" "
  sudo mkdir -p /opt/cinephile-api
  sudo cp ~/dev-api-server.mjs /opt/cinephile-api/
  sudo cp ~/package.json /opt/cinephile-api/
  sudo cp -r ~/api /opt/cinephile-api/
  sudo cp ~/oracle-deploy/.env.production /opt/cinephile-api/.env
  sudo chown -R ubuntu:ubuntu /opt/cinephile-api

  # Setup static frontend directory for Nginx
  sudo mkdir -p /var/www/cinephile
  sudo cp -r ~/dist/* /var/www/cinephile/
  sudo chown -R www-data:www-data /var/www/cinephile 2>/dev/null || sudo chown -R nginx:nginx /var/www/cinephile 2>/dev/null || true
"

# ── 3. Setup Nginx cache directory ───────────────────────────
echo "🔧 Setting up Nginx cache directory..."
ssh -i "$SSH_KEY" -o StrictHostKeyChecking=no "$USER@$VM_IP" "
  sudo mkdir -p /var/cache/nginx/cinephile
  sudo chown -R www-data:www-data /var/cache/nginx/cinephile 2>/dev/null || sudo chown -R nginx:nginx /var/cache/nginx/cinephile 2>/dev/null || true
"

# ── 4. Update Nginx config with caching ──────────────────────
echo "🌐 Configuring Nginx with caching..."
ssh -i "$SSH_KEY" -o StrictHostKeyChecking=no "$USER@$VM_IP" "
  sudo cp ~/oracle-deploy/nginx.conf /etc/nginx/sites-available/cinephile-api
  sudo rm -f /etc/nginx/sites-enabled/default 2>/dev/null || true
  sudo ln -sf /etc/nginx/sites-available/cinephile-api /etc/nginx/sites-enabled/cinephile-api 2>/dev/null || true
  sudo rm -rf /var/cache/nginx/cinephile/* 2>/dev/null || true
  sudo nginx -t && sudo systemctl reload nginx && echo '✅ Nginx reloaded with caching' || echo '⚠️  Nginx config error!'
"

# ── 5. Restart PM2 in fork mode ──────────────────────────────
echo "⚡ Restarting backend with PM2 (fork mode)..."
ssh -i "$SSH_KEY" -o StrictHostKeyChecking=no "$USER@$VM_IP" "
  cd /opt/cinephile-api
  # Install deps if needed
  npm install --omit=dev 2>/dev/null || true
  # Restart PM2 in fork mode (--instances 1 = single process = shared cache)
  pm2 describe cinephile-api > /dev/null 2>&1 && pm2 restart cinephile-api --update-env || \
    pm2 start dev-api-server.mjs \
      --name cinephile-api \
      --instances 1 \
      --max-memory-restart 600M \
      --restart-delay 3000
  pm2 save
"

echo "===================================================="
echo "🎉 DEPLOYMENT COMPLETE!"
echo "Your backend is now running and proxying through Nginx!"
echo "Test URL: http://$VM_IP/api/cinephile?action=home"
echo "===================================================="
