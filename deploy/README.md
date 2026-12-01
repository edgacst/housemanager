# 하우스매니저 운영 서버 배포 (콘타보 VPS · Ubuntu 24.04)

로컬 PC의 `npm run dev`는 개발용입니다. 실제 서비스(https://houserent365.com)는 이 안내대로 콘타보 서버에 설치합니다.

## 구성

| 구성 요소 | 하는 일 |
|---|---|
| Caddy | HTTPS 인증서 자동 발급·갱신, 443 포트로 받은 요청을 앱 서버로 전달 |
| 앱 서버 `scripts/start-server.mjs` (systemd `housemanager`) | 화면(dist) 제공, 로그인·API 요청 전달, 자동 청구·미납 안내·웹 푸시, 하루 한 번 DB 백업 |
| Supabase Auth v2.199.0 | 회원가입·로그인 (앱 서버가 실행) |
| PostgREST v16.6 | DB API (앱 서버가 실행) |
| PostgreSQL 18 | 데이터 저장 (서버 안에서만 접속 가능) |

외부에는 22(SSH)·80·443 포트만 열립니다. DB와 내부 서비스는 127.0.0.1에서만 듣습니다.

## 처음 설치

1. **도메인 연결**: 도메인 관리 화면에서 `houserent365.com`과 `www.houserent365.com`의 A 레코드를 콘타보 서버 IP로 지정합니다.
2. **저장소 접근**: 서버에서 GitHub 저장소를 받을 수 있게 합니다. 비공개 저장소라면 서버에서 `ssh-keygen -t ed25519`로 키를 만들고, 공개키(`~/.ssh/id_ed25519.pub`)를 GitHub 저장소의 Settings → Deploy keys에 **읽기 전용**으로 등록합니다.
3. **설치 스크립트 실행** (root):

   ```bash
   git clone git@github.com:OWNER/REPO.git /tmp/housemanager
   sudo DOMAIN=houserent365.com REPO_URL=git@github.com:OWNER/REPO.git bash /tmp/housemanager/deploy/setup-ubuntu.sh
   ```

   PostgreSQL 18, Node.js 24, Caddy를 설치하고, 비밀 값을 새로 만들어 `/etc/housemanager/housemanager.env`에 저장한 뒤 서비스를 시작합니다. 다시 실행해도 기존 비밀 값과 자료는 그대로 둡니다.
4. **접속 확인**: `https://houserent365.com` 에 접속합니다. 인증서 발급에 1~2분 걸릴 수 있습니다.
5. **운영 관리자 지정**: 사이트에서 가입한 뒤 서버에서 실행합니다.

   ```bash
   cd /opt/housemanager/app
   sudo -u housemanager bash -c "set -a; . /etc/housemanager/housemanager.env; set +a; npm run admin:access -- grant 가입한이메일"
   ```

## 새 버전 배포

GitHub에 푸시한 뒤 서버에서:

```bash
sudo bash /opt/housemanager/app/deploy/update.sh
```

코드를 받고 빌드한 뒤 서비스를 다시 시작합니다. 새 DB 마이그레이션은 시작할 때 자동으로 적용됩니다.

## 메일 설정 (가입 인증·미납 안내 메일)

메일 업체를 정하면 `/etc/housemanager/housemanager.env`에서 아래 값을 채우고 `sudo systemctl restart housemanager`로 다시 시작합니다.

```
HOUSEMANAGER_SMTP_HOST=smtp.업체.com
HOUSEMANAGER_SMTP_PORT=465          # 465(SSL) 또는 587(STARTTLS)
HOUSEMANAGER_SMTP_USER=...
HOUSEMANAGER_SMTP_PASS=...
HOUSEMANAGER_MAIL_FROM=no-reply@houserent365.com
```

- 유료 업체 없이 **Gmail + 앱 비밀번호**로도 시작할 수 있습니다: `HOUSEMANAGER_SMTP_HOST=smtp.gmail.com`, 포트 465, 사용자·보내는 주소는 Gmail 주소, 비밀번호는 Google 계정의 앱 비밀번호(16자리). 개인 Gmail은 하루 약 500통까지 보낼 수 있습니다.
- 메일을 설정하면 **가입 이메일 인증**과 **비밀번호 재설정 메일**이 자동으로 켜집니다.

- 메일 업체 화면의 안내대로 도메인 DNS에 **SPF, DKIM, DMARC** 레코드를 추가해야 스팸함으로 가지 않습니다.
- 메일을 설정하기 전에는 가입하면 바로 로그인되고(이메일 인증 없음), 비밀번호 재설정 메일을 보낼 수 없으며, 미납 안내는 웹 푸시로만 나갑니다. **실제 서비스를 공개하기 전에는 반드시 메일을 설정하세요.** 이메일 인증이 없으면 다른 사람이 직원 이메일로 먼저 가입해 팀원 자리를 가로챌 수 있습니다.
- 업체가 정해지면 `src/lib/siteOperator.ts`의 `mailSender`에 업체 정보를 넣어 개인정보처리방침에도 표시합니다.

## 백업

- 서버가 하루 한 번 `/var/lib/housemanager/backups`에 DB 전체를 백업하고 14일이 지난 파일은 지웁니다 (`HOUSEMANAGER_BACKUP_KEEP_DAYS`로 변경).
- 서버 장애에 대비해 이 폴더를 다른 곳(개인 PC, 다른 저장소)에 주기적으로 내려받아 두세요. 예: `scp root@서버IP:/var/lib/housemanager/backups/*.dump ./`
- `/etc/housemanager/housemanager.env`(비밀 값)도 안전한 곳에 따로 보관하세요. 이 파일이 없으면 백업을 복원해도 로그인 키가 달라집니다.
- 운영 서버에서는 화면에서 DB 전체를 되돌리는 복원을 열지 않았습니다. 전체 복원이 필요하면 `pg_restore`로 작업합니다.

## 점검 명령

```bash
systemctl status housemanager          # 상태
journalctl -u housemanager -f          # 실시간 로그
curl -s http://127.0.0.1:8080/healthz  # 앱 서버 응답 (ok)
```
