#!/usr/bin/env bash
# Установка релея трансляции местоположения на чистую Ubuntu (Yandex Cloud).
# Запускать от root. Идемпотентно.
set -euo pipefail
exec > /var/log/location-relay-setup.log 2>&1

export DEBIAN_FRONTEND=noninteractive

echo "== apt update =="
apt-get update -y

echo "== установка пакетов =="
apt-get install -y nodejs nginx certbot python3-certbot-nginx curl

echo "== релей =="
mkdir -p /opt/location-relay
if [ -f /opt/location-relay/server.js ]; then
  echo "server.js уже есть — оставляю"
else
  curl -fsSL https://raw.githubusercontent.com/fanzenit078/live-location/main/relay/server.js -o /opt/location-relay/server.js
fi

cat > /etc/systemd/system/location-relay.service <<'UNIT'
[Unit]
Description=Location relay
After=network.target

[Service]
ExecStart=/usr/bin/node /opt/location-relay/server.js
Restart=always
User=root
Environment=PORT=8099

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable location-relay
systemctl restart location-relay

echo "== определяем публичный адрес =="
PUBIP="$(curl -s --max-time 10 https://ifconfig.me || curl -s --max-time 10 https://api.ipify.org || true)"
if [ -z "${PUBIP}" ]; then
  echo "Не удалось определить публичный IP"; exit 1
fi
HOST="${PUBIP}.sslip.io"
echo "Публичный адрес релея: https://${HOST}"

echo "== nginx =="
cat > /etc/nginx/sites-available/location-relay <<NGINX
server {
    listen 80;
    listen [::]:80;
    server_name ${HOST};

    location / {
        proxy_pass http://127.0.0.1:8099;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
NGINX

ln -sf /etc/nginx/sites-available/location-relay /etc/nginx/sites-enabled/location-relay
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl restart nginx

echo "== HTTPS (Let's Encrypt) =="
certbot --nginx -d "${HOST}" --non-interactive --agree-tos --register-unsafely-without-email --redirect || {
  echo "certbot не сработал — релей доступен по http://${HOST} (браузеру нужен https)";
}

echo "== проверка =="
curl -fsS "https://${HOST}/" && echo " — релей отвечает по https"
echo
echo "ГОТОВО. Адрес релея: https://${HOST}"
echo "Проверьте его в приложении: добавьте к ссылке &relay=https://${HOST}"
