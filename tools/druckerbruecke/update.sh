#!/usr/bin/env bash
# LayerForm-Druckerbrücke sofort auf den neuesten Stand bringen (sonst prüft sie das stündlich selbst).
#   curl -fsSL https://www.layer-form.de/werkstatt-bruecke/update.sh | sudo bash
set -euo pipefail
ZIEL=/opt/layerform-bruecke
QUELLE="${LF_QUELLE:-https://www.layer-form.de/werkstatt-bruecke}"
[ "$(id -u)" -eq 0 ] || { echo "Bitte mit sudo starten."; exit 1; }
[ -f "$ZIEL/config.json" ] || { echo "Keine installierte Brücke unter $ZIEL. Einrichten: curl -fsSL $QUELLE/einrichten.sh | sudo bash"; exit 1; }
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
echo "Lade die neue Brücke …"
curl -fsSL "$QUELLE/bruecke.mjs" -o "$TMP/bruecke.mjs"
SOLL=$(curl -fsSL "$QUELLE/version.json" | sed -n 's/.*"sha256": *"\([0-9a-f]*\)".*/\1/p')
IST=$(sha256sum "$TMP/bruecke.mjs" | cut -d' ' -f1)
[ -n "$SOLL" ] && [ "$SOLL" = "$IST" ] || { echo "Prüfsumme stimmt nicht, abgebrochen."; exit 1; }
node --check "$TMP/bruecke.mjs"
install -o lfbruecke -g lfbruecke -m 755 "$TMP/bruecke.mjs" "$ZIEL/bruecke.mjs"
if [ -f "$ZIEL/bruecke.mjs.neu" ]; then mv "$ZIEL/bruecke.mjs.neu" "$ZIEL/bruecke.mjs.neu.alt-$(date +%Y%m%d%H%M)"; fi
systemctl restart layerform-bruecke
echo "Brücke aktualisiert auf $(node "$ZIEL/bruecke.mjs" --version 2>/dev/null || echo '?')."
