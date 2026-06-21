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
echo "📤 Transferring files to Oracle Cloud VM..."
scp -i "$SSH_KEY" -o StrictHostKeyChecking=no -r \
  dev-api-server.mjs \
  api \
  oracle-deploy \
  "$USER@$VM_IP:~/"

# ── 2. Run Setup on VM ───────────────────────────────────────
echo "⚙️ Running Setup script on VM (This may take a minute)..."
ssh -i "$SSH_KEY" -o StrictHostKeyChecking=no "$USER@$VM_IP" "bash ~/oracle-deploy/setup.sh"

# ── 3. Configure Production .env on VM ────────────────────────
echo "📝 Configuring production environment variables on VM..."
ssh -i "$SSH_KEY" -o StrictHostKeyChecking=no "$USER@$VM_IP" "
  sudo mkdir -p /opt/cinephile-api
  sudo cp ~/oracle-deploy/.env.production /opt/cinephile-api/.env
  sudo chown -R \$USER:\$USER /opt/cinephile-api
"

# ── 4. Deploy and start backend on VM ────────────────────────
echo "🚀 Starting backend server on VM..."
ssh -i "$SSH_KEY" -o StrictHostKeyChecking=no "$USER@$VM_IP" "bash ~/oracle-deploy/deploy.sh"

# ── 5. Configure Nginx on VM ────────────────────────────────
echo "🌐 Configuring Nginx reverse proxy on VM..."
ssh -i "$SSH_KEY" -o StrictHostKeyChecking=no "$USER@$VM_IP" "
  sudo cp ~/oracle-deploy/nginx.conf /etc/nginx/sites-available/cinephile-api
  sudo rm -f /etc/nginx/sites-enabled/default
  sudo ln -sf /etc/nginx/sites-available/cinephile-api /etc/nginx/sites-enabled/
  sudo nginx -t
  sudo systemctl restart nginx
"

echo "===================================================="
echo "🎉 DEPLOYMENT COMPLETE!"
echo "Your backend is now running and proxying through Nginx!"
echo "Test URL: http://$VM_IP/api/cinephile?action=home"
echo "===================================================="
