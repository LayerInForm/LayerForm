#!/usr/bin/env bash
# Installiert die LayerForm-Druckerbrücke als Dienst (Ubuntu/Debian). Aufruf im entpackten Ordner: sudo bash install.sh
set -euo pipefail
ZIEL=/opt/layerform-bruecke
[ "$(id -u)" -eq 0 ] || { echo "Bitte mit sudo starten: sudo bash install.sh"; exit 1; }
if ! command -v node >/dev/null || ! node -e 'process.exit(+process.versions.node.split(".")[0] < 18 ? 1 : 0)'; then
  echo "Node.js 18 oder neuer fehlt – wird installiert …"
  apt-get update -qq && apt-get install -y -qq nodejs npm
  node -e 'process.exit(+process.versions.node.split(".")[0] < 18 ? 1 : 0)' || { echo "Node.js ist zu alt. Bitte Node 20 installieren: https://nodejs.org (oder: curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt-get install -y nodejs)"; exit 1; }
fi
id lfbruecke >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin lfbruecke
mkdir -p "$ZIEL"
cp bruecke.mjs package.json "$ZIEL"/
[ -f "$ZIEL/config.json" ] || cp config.json "$ZIEL/config.json"
cd "$ZIEL" && npm install --omit=dev --silent
chown -R lfbruecke:lfbruecke "$ZIEL" && chmod 600 "$ZIEL/config.json"
cat > /etc/systemd/system/layerform-bruecke.service <<UNIT
[Unit]
Description=LayerForm Druckerbrücke
After=network-online.target
Wants=network-online.target

[Service]
User=lfbruecke
WorkingDirectory=$ZIEL
ExecStart=$(command -v node) $ZIEL/bruecke.mjs
Restart=always
RestartSec=10
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$ZIEL

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now layerform-bruecke
sleep 3
systemctl --no-pager --lines=15 status layerform-bruecke || true
echo
echo "Fertig. Protokoll ansehen:  journalctl -u layerform-bruecke -f"
