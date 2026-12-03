#!/usr/bin/env bash
# 하우스매니저 운영 서버 설치 (Ubuntu 24.04, 콘타보 VPS). root로 한 번 실행한다. 여러 번 실행해도 기존 비밀 값과 자료는 그대로 둔다.
#   sudo DOMAIN=houserent365.com REPO_URL=git@github.com:OWNER/REPO.git bash deploy/setup-ubuntu.sh
set -euo pipefail

DOMAIN="${DOMAIN:-houserent365.com}"
REPO_URL="${REPO_URL:-}"
BRANCH="${BRANCH:-main}"
BASE=/opt/housemanager
APP_DIR="$BASE/app"
RUNTIME="$BASE/runtime"
ETC=/etc/housemanager
ENV_FILE="$ETC/housemanager.env"
DATA=/var/lib/housemanager
SERVICE_USER=housemanager

AUTH_VERSION=v2.199.0
AUTH_SHA256=056ed85d91c2077746fbf639e19ffdd557460c561139dada217f9560606d6852
POSTGREST_VERSION=v16.6
POSTGREST_SHA256=335ea29f00145705fb569b1268b9c8e53d062f8f6f9188192e92ea3781d2dca1

say() { printf '\n== %s\n' "$*"; }
[ "$(id -u)" -eq 0 ] || { echo "root 권한으로 실행해 주세요 (sudo)."; exit 1; }
. /etc/os-release
[ "${ID:-}" = ubuntu ] || echo "주의: Ubuntu 24.04 기준으로 만든 스크립트입니다 (현재: ${PRETTY_NAME:-알 수 없음})."

say "기본 패키지"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl gnupg git xz-utils ufw openssl debian-keyring debian-archive-keyring apt-transport-https

say "PostgreSQL 18"
if ! command -v /usr/lib/postgresql/18/bin/postgres >/dev/null 2>&1; then
  apt-get install -y postgresql-common
  /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y
  apt-get install -y postgresql-18
fi
systemctl enable --now postgresql

say "한국 시간대 (청구일·미납·안내 날짜 계산 기준)"
timedatectl set-timezone Asia/Seoul
sudo -u postgres psql -qX -v ON_ERROR_STOP=1 -c "ALTER SYSTEM SET timezone = 'Asia/Seoul';" -c "ALTER SYSTEM SET log_timezone = 'Asia/Seoul';" -c "SELECT pg_reload_conf();" >/dev/null

say "Node.js 24"
if ! node --version 2>/dev/null | grep -q '^v24\.'; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi

say "Caddy (HTTPS 인증서 자동 발급)"
if ! command -v caddy >/dev/null 2>&1; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

say "서비스 계정과 폴더"
id "$SERVICE_USER" >/dev/null 2>&1 || useradd --system --home-dir "$BASE" --shell /usr/sbin/nologin "$SERVICE_USER"
install -d -m 755 -o "$SERVICE_USER" -g "$SERVICE_USER" "$BASE" "$RUNTIME"
install -d -m 700 -o "$SERVICE_USER" -g "$SERVICE_USER" "$DATA" "$DATA/backups"
install -d -m 750 -o root -g "$SERVICE_USER" "$ETC"

say "로그인(Supabase Auth $AUTH_VERSION)과 API(PostgREST $POSTGREST_VERSION) 실행 파일"
fetch() { # url sha256 target-dir
  local tmp; tmp="$(mktemp)"
  curl -fsSL -o "$tmp" "$1"
  echo "$2  $tmp" | sha256sum -c - >/dev/null || { echo "체크섬이 맞지 않습니다: $1"; rm -f "$tmp"; exit 1; }
  rm -rf "$3"; install -d "$3"; tar -xJf "$tmp" -C "$3"; rm -f "$tmp"
}
[ -x "$RUNTIME/auth-$AUTH_VERSION/auth" ] || fetch "https://github.com/supabase/auth/releases/download/$AUTH_VERSION/auth-$AUTH_VERSION-amd64.tar.xz" "$AUTH_SHA256" "$RUNTIME/auth-$AUTH_VERSION"
[ -x "$RUNTIME/postgrest-$POSTGREST_VERSION/postgrest" ] || fetch "https://github.com/PostgREST/postgrest/releases/download/$POSTGREST_VERSION/postgrest-$POSTGREST_VERSION-linux-static-x86-64.tar.xz" "$POSTGREST_SHA256" "$RUNTIME/postgrest-$POSTGREST_VERSION"
chown -R "$SERVICE_USER:$SERVICE_USER" "$RUNTIME"

say "비밀 값과 설정 파일"
if [ ! -f "$ENV_FILE" ]; then
  umask 077
  cat > "$ENV_FILE" <<EOF
# 하우스매니저 운영 설정. 이 파일은 외부에 공개하거나 저장소에 올리지 마세요.
HOUSEMANAGER_APP_URL=https://$DOMAIN
HOUSEMANAGER_HTTP_PORT=8080
HOUSEMANAGER_DB_HOST=127.0.0.1
HOUSEMANAGER_DB_PORT=5432
HOUSEMANAGER_DB_ADMIN_PASSWORD=$(openssl rand -hex 32)
HOUSEMANAGER_DB_REST_PASSWORD=$(openssl rand -hex 32)
HOUSEMANAGER_JWT_SECRET=$(openssl rand -hex 32)
HOUSEMANAGER_PG_BIN=/usr/lib/postgresql/18/bin
HOUSEMANAGER_AUTH_BIN=$RUNTIME/auth-$AUTH_VERSION/auth
HOUSEMANAGER_AUTH_MIGRATIONS=$RUNTIME/auth-$AUTH_VERSION/migrations
HOUSEMANAGER_POSTGREST_BIN=$RUNTIME/postgrest-$POSTGREST_VERSION/postgrest
HOUSEMANAGER_DIST=$APP_DIR/dist
HOUSEMANAGER_PUSH_KEYS=$DATA/push-vapid.json
HOUSEMANAGER_BACKUP_DIR=$DATA/backups
HOUSEMANAGER_BACKUP_KEEP_DAYS=14
# 메일(예: Gmail + 앱 비밀번호)을 채우면 가입 이메일 인증과 비밀번호 재설정 메일이 켜집니다.
HOUSEMANAGER_SMTP_HOST=
HOUSEMANAGER_SMTP_PORT=465
HOUSEMANAGER_SMTP_USER=
HOUSEMANAGER_SMTP_PASS=
HOUSEMANAGER_MAIL_FROM=
HOUSEMANAGER_MAIL_SENDER_NAME=하우스매니저
EOF
  chown root:"$SERVICE_USER" "$ENV_FILE"
  chmod 640 "$ENV_FILE"
fi
set -a; . "$ENV_FILE"; set +a

say "DB 관리자 비밀번호"
sudo -u postgres psql -qX -v ON_ERROR_STOP=1 -c "ALTER ROLE postgres PASSWORD '$HOUSEMANAGER_DB_ADMIN_PASSWORD';"

say "앱 코드"
if [ ! -d "$APP_DIR/.git" ]; then
  [ -n "$REPO_URL" ] || { echo "REPO_URL을 지정해 주세요 (예: REPO_URL=git@github.com:OWNER/REPO.git). deploy/README.md 참고"; exit 1; }
  git clone --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
fi
chown -R "$SERVICE_USER:$SERVICE_USER" "$APP_DIR"
git config --system --add safe.directory "$APP_DIR" || true

say "빌드"
cd "$APP_DIR"
sudo -u "$SERVICE_USER" npm ci --no-audit --no-fund
sudo -u "$SERVICE_USER" bash -c "set -a; . '$ENV_FILE'; set +a; node scripts/build-production.mjs"

say "systemd 서비스와 Caddy"
install -m 644 "$APP_DIR/deploy/housemanager.service" /etc/systemd/system/housemanager.service
sed "s/__DOMAIN__/$DOMAIN/g" "$APP_DIR/deploy/Caddyfile" > /etc/caddy/Caddyfile
systemctl daemon-reload
systemctl enable --now housemanager
systemctl restart housemanager
systemctl reload caddy || systemctl restart caddy

say "방화벽 (SSH, HTTP, HTTPS만 허용)"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null

say "완료"
echo "상태 확인: systemctl status housemanager   로그: journalctl -u housemanager -f"
echo "도메인 DNS(A 레코드)가 이 서버 IP를 가리키면 https://$DOMAIN 으로 접속할 수 있습니다."
echo "운영 관리자 지정(가입 후): cd $APP_DIR && sudo -u $SERVICE_USER bash -c \"set -a; . $ENV_FILE; set +a; npm run admin:access -- grant 이메일주소\""
