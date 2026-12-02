#!/bin/bash
# One-time setup script for a fresh GCP e2-micro VM (Debian/Ubuntu image).
# Run this AFTER SSHing into the VM, BEFORE deploying the app.
set -e

echo "== 1. Swap file (critical on e2-micro's 1GB RAM) =="
if [ ! -f /swapfile ]; then
  sudo fallocate -l 4G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
  echo "4GB swap file created and enabled."
else
  echo "Swap file already exists, skipping."
fi

echo "== 2. System packages =="
sudo apt-get update
sudo apt-get install -y python3-venv python3-pip nginx git

echo "== 3. Node.js 20 (NodeSource) =="
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

echo "== 4. Dedicated non-root user for the app =="
if ! id -u alphatrade >/dev/null 2>&1; then
  sudo useradd -m -s /bin/bash alphatrade
fi

echo "Done. Next: clone the repo into /home/alphatrade/alphatrade, then run deploy_app.sh"
