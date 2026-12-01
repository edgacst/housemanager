#!/usr/bin/env bash
# 새 버전 배포: 최신 코드를 받고, 빌드한 뒤 서비스를 다시 시작한다. 새 DB 마이그레이션은 시작할 때 자동 적용된다.
#   sudo bash /opt/housemanager/app/deploy/update.sh
set -euo pipefail
APP_DIR=/opt/housemanager/app
ENV_FILE=/etc/housemanager/housemanager.env
SERVICE_USER=housemanager
[ "$(id -u)" -eq 0 ] || { echo "root 권한으로 실행해 주세요 (sudo)."; exit 1; }
cd "$APP_DIR"
before="$(git rev-parse --short HEAD)"
# 배포 키(SSH)는 root 계정에 있으므로 root로 받고, 파일 소유자는 서비스 계정으로 돌려놓는다.
git pull --ff-only
chown -R "$SERVICE_USER:$SERVICE_USER" "$APP_DIR"
after="$(git rev-parse --short HEAD)"
echo "코드: $before -> $after"
sudo -u "$SERVICE_USER" npm ci --no-audit --no-fund
sudo -u "$SERVICE_USER" bash -c "set -a; . '$ENV_FILE'; set +a; node scripts/build-production.mjs"
install -m 644 deploy/housemanager.service /etc/systemd/system/housemanager.service
systemctl daemon-reload
systemctl restart housemanager
sleep 3
systemctl --no-pager --lines=15 status housemanager
