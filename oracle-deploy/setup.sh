#!/bin/bash
# ============================================================
# Cinephile Backend — Oracle Cloud Ubuntu VM Setup Script
# Run this ONCE on your fresh Oracle Cloud VM
# Usage: bash setup.sh
# ============================================================

set -e

echo "🎬 Cinephile Backend Setup Starting..."
echo "======================================"

# ── 1. Update System ─────────────────────────────────────────
echo "📦 Updating system packages..."
sudo apt-get update -y
sudo apt-get upgrade -y

# ── 2. Install Node.js 20 ────────────────────────────────────
echo "📦 Installing Node.js 20..."
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# ── 3. Install PM2 (Process Manager) ────────────────────────
echo "📦 Installing PM2..."
sudo npm install -g pm2

# ── 4. Install Nginx ─────────────────────────────────────────
echo "📦 Installing Nginx..."
sudo apt-get install -y nginx

# ── 5. Install Certbot for SSL (Let's Encrypt) ───────────────
echo "📦 Installing Certbot..."
sudo apt-get install -y certbot python3-certbot-nginx

# ── 6. Configure UFW Firewall ────────────────────────────────
echo "🔒 Configuring firewall..."
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw allow 3000/tcp
sudo ufw --force enable

# ── 7. Configure Oracle Cloud Firewall (iptables) ────────────
# Oracle Cloud uses iptables by default, need to open ports
echo "🔒 Opening Oracle Cloud iptables ports..."
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 3000 -j ACCEPT
sudo netfilter-persistent save 2>/dev/null || sudo iptables-save | sudo tee /etc/iptables/rules.v4

# ── 8. Create app directory ──────────────────────────────────
echo "📁 Creating app directory..."
sudo mkdir -p /opt/cinephile-api
sudo chown -R $USER:$USER /opt/cinephile-api

echo ""
echo "✅ System setup complete!"
echo "Now run: bash deploy.sh"
