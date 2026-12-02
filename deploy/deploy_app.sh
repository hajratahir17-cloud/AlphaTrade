#!/bin/bash
# Run as the `alphatrade` user, from /home/alphatrade, after setup_vm.sh
# and after the repo has been cloned/copied to /home/alphatrade/alphatrade.
set -e
cd /home/alphatrade/alphatrade

echo "== Backend: venv + deps =="
cd alphatrade_backend
python3 -m venv venv
./venv/bin/pip install --upgrade pip
./venv/bin/pip install -r requirements.txt
./venv/bin/pip install uvicorn[standard]
cd ..

echo "== Frontend: production build =="
cd alphatrade_frontend
# Same-origin relative API calls - nginx forwards /api/* to the backend,
# so the frontend never needs to know the backend's actual host/port.
echo "NEXT_PUBLIC_API_BASE=" > .env.production
npm install
npm run build
cd ..

echo "== systemd services =="
sudo cp deploy/alphatrade-backend.service /etc/systemd/system/
sudo cp deploy/alphatrade-frontend.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now alphatrade-backend
sudo systemctl enable --now alphatrade-frontend

echo "== nginx =="
sudo cp deploy/nginx-alphatrade.conf /etc/nginx/sites-available/alphatrade
sudo ln -sf /etc/nginx/sites-available/alphatrade /etc/nginx/sites-enabled/alphatrade
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl restart nginx

echo "Done. Check status with:"
echo "  sudo systemctl status alphatrade-backend alphatrade-frontend nginx"
