#!/usr/bin/env bash
# LayerForm-Druckerbrücke auf den neuesten Stand bringen und mit dem Bambu-Konto verbinden.
# Aufruf auf dem Rechner mit der Brücke:  curl -fsSL https://www.layer-form.de/werkstatt-bruecke/update.sh | sudo bash
set -euo pipefail
ZIEL=/opt/layerform-bruecke
QUELLE=https://www.layer-form.de/werkstatt-bruecke
[ "$(id -u)" -eq 0 ] || { echo "Bitte mit sudo starten."; exit 1; }
[ -f "$ZIEL/config.json" ] || { echo "Keine installierte Brücke unter $ZIEL gefunden. Bitte zuerst mit einrichten.sh installieren."; exit 1; }
echo "Lade die neue Brücke …"
curl -fsSL "$QUELLE/bruecke.mjs" -o "$ZIEL/bruecke.mjs.neu"
SOLL=$(curl -fsSL "$QUELLE/version.json" | sed -n 's/.*"sha256": *"\([0-9a-f]*\)".*/\1/p')
IST=$(sha256sum "$ZIEL/bruecke.mjs.neu" | cut -d' ' -f1)
[ -n "$SOLL" ] && [ "$SOLL" = "$IST" ] || { rm -f "$ZIEL/bruecke.mjs.neu"; echo "Prüfsumme stimmt nicht, abgebrochen."; exit 1; }
node --check "$ZIEL/bruecke.mjs.neu"
mv "$ZIEL/bruecke.mjs.neu" "$ZIEL/bruecke.mjs"
chown -R lfbruecke:lfbruecke "$ZIEL"
systemctl restart layerform-bruecke
echo "Brücke aktualisiert: $(grep -o "VERSION = '[0-9.]*'" "$ZIEL/bruecke.mjs" | cut -d"'" -f2)"
echo
if [ -f "$ZIEL/cloud.json" ]; then
  read -rp "Bambu-Konto ist schon verbunden. Neu anmelden? (j/N) " A </dev/tty || A=n
  [[ "$A" =~ ^[jJyY] ]] || { echo "Fertig."; exit 0; }
fi
echo "Jetzt mit deinem Bambu-Konto anmelden (für den Filamentmanager im CRM):"
cd "$ZIEL" && sudo -u lfbruecke node bruecke.mjs --anmelden </dev/tty
chmod 600 "$ZIEL/cloud.json" 2>/dev/null || true
systemctl restart layerform-bruecke
echo
echo "Fertig. Das CRM zeigt dein Filament unter Werkstatt → Filament (dauert bis zu einer Minute)."
