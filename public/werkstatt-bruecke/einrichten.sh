#!/usr/bin/env bash
# LayerForm-Druckerbrücke einrichten – Linux mit systemd (Ubuntu, Debian, Raspberry Pi OS, Fedora …).
#   Direkt aus dem Netz:        curl -fsSL https://www.layer-form.de/werkstatt-bruecke/einrichten.sh | sudo bash
#   Oder im entpackten Ordner:  sudo bash einrichten.sh
# Nochmal starten = Drucker ändern oder ergänzen (bisherige Angaben bleiben als Vorschlag).
# Mit --ohne-fragen wird nur der Dienst (neu) eingerichtet, config.json muss dann schon da sein.
set -euo pipefail
QUELLE="${LF_QUELLE:-https://www.layer-form.de/werkstatt-bruecke}"
ZIEL=/opt/layerform-bruecke
FRAGEN=1; [ "${1:-}" = "--ohne-fragen" ] && FRAGEN=0

[ "$(id -u)" -eq 0 ] || { echo "Bitte mit sudo starten."; exit 1; }
command -v systemctl >/dev/null || { echo "Dieses Skript braucht Linux mit systemd. Sonst: node bruecke.mjs --einrichten, danach node bruecke.mjs dauerhaft laufen lassen."; exit 1; }
HIER=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then HIER="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; fi

echo "=============================================="
echo " LayerForm-Druckerbrücke einrichten"
echo "=============================================="

node_ok() { command -v node >/dev/null && node -e 'process.exit(+process.versions.node.split(".")[0] < 18 ? 1 : 0)'; }
if ! node_ok; then
  echo "Node.js 18 oder neuer fehlt – wird installiert …"
  if command -v apt-get >/dev/null; then apt-get update -qq && apt-get install -y -qq nodejs npm
  elif command -v dnf >/dev/null; then dnf install -y -q nodejs npm
  elif command -v pacman >/dev/null; then pacman -Sy --noconfirm nodejs npm
  fi
  node_ok || { echo "Node.js fehlt oder ist zu alt. Bitte Node 20 oder neuer installieren: https://nodejs.org"; exit 1; }
fi
command -v npm >/dev/null || { echo "npm fehlt. Bitte nachinstallieren (z. B. sudo apt install npm)."; exit 1; }

mkdir -p "$ZIEL"
if [ -n "$HIER" ] && [ -f "$HIER/bruecke.mjs" ] && [ "$HIER" != "$ZIEL" ]; then
  echo "Nehme die Dateien aus $HIER …"
  cp "$HIER/bruecke.mjs" "$HIER/package.json" "$ZIEL/"
  [ -f "$HIER/package-lock.json" ] && cp "$HIER/package-lock.json" "$ZIEL/"
  if [ -f "$HIER/config.json" ] && [ ! -f "$ZIEL/config.json" ]; then cp "$HIER/config.json" "$ZIEL/config.json"; fi
elif [ "$HIER" != "$ZIEL" ] || [ ! -f "$ZIEL/bruecke.mjs" ]; then
  echo "Lade die Brücke von $QUELLE …"
  TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
  for f in bruecke.mjs package.json package-lock.json version.json; do curl -fsSL "$QUELLE/$f" -o "$TMP/$f"; done
  SOLL=$(sed -n 's/.*"sha256": *"\([0-9a-f]*\)".*/\1/p' "$TMP/version.json")
  IST=$(sha256sum "$TMP/bruecke.mjs" | cut -d' ' -f1)
  [ -n "$SOLL" ] && [ "$SOLL" = "$IST" ] || { echo "Prüfsumme stimmt nicht – abgebrochen."; exit 1; }
  node --check "$TMP/bruecke.mjs"
  cp "$TMP/bruecke.mjs" "$TMP/package.json" "$TMP/package-lock.json" "$ZIEL/"
fi
# Eine liegengebliebene Update-Datei würde künftige Selbst-Updates blockieren
if [ -f "$ZIEL/bruecke.mjs.neu" ]; then mv "$ZIEL/bruecke.mjs.neu" "$ZIEL/bruecke.mjs.neu.alt-$(date +%Y%m%d%H%M)"; fi

echo "Installiere Abhängigkeiten …"
(cd "$ZIEL" && { npm ci --omit=dev --silent --no-audit --no-fund 2>/dev/null || npm install --omit=dev --silent --no-audit --no-fund; })
id lfbruecke >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin lfbruecke

if [ "$FRAGEN" = 1 ]; then
  (cd "$ZIEL" && node bruecke.mjs --einrichten </dev/tty)
fi
[ -f "$ZIEL/config.json" ] || { echo "Keine config.json – bitte ohne --ohne-fragen starten."; exit 1; }
chown -R lfbruecke:lfbruecke "$ZIEL"
chmod 600 "$ZIEL/config.json"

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
systemctl enable layerform-bruecke >/dev/null 2>&1
systemctl restart layerform-bruecke

echo
echo "Warte 20 Sekunden auf die ersten Meldungen …"
sleep 20
journalctl -u layerform-bruecke --since "-30s" --no-pager -o cat 2>/dev/null | tail -n 15 || true
echo
echo "Fertig. Die Brücke läuft als Dienst und startet nach jedem Neustart von selbst."
echo "  Im CRM prüfen:     layer-form.de/intern → Werkstatt → Drucker"
echo "  Protokoll live:    journalctl -u layerform-bruecke -f"
echo "  Drucker ändern:    curl -fsSL $QUELLE/einrichten.sh | sudo bash"
