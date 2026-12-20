#!/usr/bin/env bash
# LayerForm-Druckerbrücke: alles in einem Schritt einrichten.
# Aufruf im entpackten Ordner auf dem Ubuntu-Server:  sudo bash einrichten.sh
set -euo pipefail
cd "$(dirname "$0")"
[ "$(id -u)" -eq 0 ] || { echo "Bitte mit sudo starten: sudo bash einrichten.sh"; exit 1; }

GEHEIM=$(sed -n 's/.*"geheimnis": *"\([^"]*\)".*/\1/p' config.json | head -1)
[ "${#GEHEIM}" -ge 24 ] || { echo "In config.json fehlt das Geheimnis. Bitte das Original-Paket verwenden."; exit 1; }

echo "=============================================="
echo " LayerForm-Druckerbrücke einrichten"
echo "=============================================="
echo "Die Angaben stehen am Drucker unter Einstellungen (Netzwerk/WLAN bzw. Gerät)."
echo "Einen Drucker überspringen: bei der IP einfach Enter drücken."
echo

frage_ip() { # $1 = Text
  local v
  while true; do
    read -rp "$1: " v
    [ -z "$v" ] && { echo ""; return; }
    [[ "$v" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] && { echo "$v"; return; }
    echo "  Bitte eine IP wie 192.168.178.50 eingeben." >&2
  done
}
frage_text() { # $1 = Text, $2 = geheim (1/0)
  local v
  while true; do
    if [ "$2" = 1 ]; then read -rsp "$1: " v; echo >&2; else read -rp "$1: " v; fi
    v=$(echo "$v" | tr -d '[:space:]')
    [[ "$v" =~ ^[A-Za-z0-9]+$ ]] && { echo "$v"; return; }
    echo "  Nur Buchstaben und Ziffern, bitte nochmal." >&2
  done
}

EINTRAEGE=()
for NAME in "Drucker 1.0" "Drucker 1.1" "Drucker 1.2"; do
  echo "--- $NAME (Bambu Lab P1S) ---"
  IP=$(frage_ip "  IP-Adresse")
  if [ -z "$IP" ]; then echo "  übersprungen"; echo; continue; fi
  SN=$(frage_text "  Seriennummer" 0)
  CODE=$(frage_text "  Zugangscode (Access Code, wird nicht angezeigt)" 1)
  EINTRAEGE+=("    { \"id\": \"$NAME\", \"typ\": \"bambu\", \"ip\": \"$IP\", \"seriennummer\": \"$SN\", \"zugangscode\": \"$CODE\", \"kamera\": true }")
  echo
done
echo "--- Snapmaker U1 ---"
U1=$(frage_ip "  IP-Adresse (wie im Browser bei Fluidd)")
[ -n "$U1" ] && EINTRAEGE+=("    { \"id\": \"Snapmaker U1\", \"typ\": \"moonraker\", \"url\": \"http://$U1\", \"kamera\": true }")
echo

[ "${#EINTRAEGE[@]}" -gt 0 ] || { echo "Kein Drucker eingetragen, Abbruch."; exit 1; }

{
  echo "{"
  echo "  \"crm\": \"https://www.layer-form.de\","
  echo "  \"geheimnis\": \"$GEHEIM\","
  echo "  \"drucker\": ["
  for i in "${!EINTRAEGE[@]}"; do
    [ "$i" -lt $((${#EINTRAEGE[@]} - 1)) ] && echo "${EINTRAEGE[$i]}," || echo "${EINTRAEGE[$i]}"
  done
  echo "  ]"
  echo "}"
} > config.json
chmod 600 config.json

# Falls die Brücke schon installiert war: neue Angaben übernehmen
if [ -f /opt/layerform-bruecke/config.json ]; then
  cp config.json /opt/layerform-bruecke/config.json
fi

echo "Installiere den Dienst …"
bash install.sh >/tmp/lf-install.log 2>&1 || { cat /tmp/lf-install.log; echo; echo "Installation fehlgeschlagen (siehe oben)."; exit 1; }
systemctl restart layerform-bruecke

echo "Warte 25 Sekunden auf die ersten Druckerdaten …"
sleep 25
echo
echo "=============================================="
echo " Ergebnis"
echo "=============================================="
LOG=$(journalctl -u layerform-bruecke --since "-30s" --no-pager -o cat 2>/dev/null || true)
for E in "${EINTRAEGE[@]}"; do
  N=$(echo "$E" | sed -n 's/.*"id": "\([^"]*\)".*/\1/p')
  if echo "$LOG" | grep -q "$N: verbunden"; then echo "  OK      $N verbunden"
  elif echo "$LOG" | grep -q "$N:"; then echo "  FEHLER  $N: $(echo "$LOG" | grep "$N:" | tail -1 | sed "s/.*$N: //")"
  elif echo "$N" | grep -q "Snapmaker"; then echo "  OK      $N erreichbar"
  else echo "  ?       $N: noch keine Meldung (Seriennummer/Zugangscode prüfen)"
  fi
done
if echo "$LOG" | grep -q "CRM lehnt ab"; then
  echo "  FEHLER  CRM lehnt ab: Geheimnis passt nicht."
elif echo "$LOG" | grep -q "Fehler:"; then
  echo "  HINWEIS $(echo "$LOG" | grep "Fehler:" | tail -1)"
else
  echo "  OK      Meldungen ans CRM laufen"
fi
echo
echo
read -rp "Bambu-Konto für den Filamentmanager verbinden? (J/n) " A
if [[ ! "$A" =~ ^[nN] ]]; then
  (cd /opt/layerform-bruecke && sudo -u lfbruecke node bruecke.mjs --anmelden) && systemctl restart layerform-bruecke || echo "Anmeldung später nachholen: curl -fsSL https://www.layer-form.de/werkstatt-bruecke/update.sh | sudo bash"
fi
echo
echo "Jetzt im CRM prüfen: layer-form.de/intern → Werkstatt → Drucker"
echo "Protokoll live ansehen:  journalctl -u layerform-bruecke -f"
echo "Angaben ändern: einfach  sudo bash einrichten.sh  nochmal starten."
