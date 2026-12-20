# LayerForm-Druckerbrücke

Meldet Status, Fortschritt, AMS-Fächer und Kamerabilder deiner Drucker an das CRM (layer-form.de/intern → Werkstatt → Drucker).
Liest den Bambu-Filamentmanager (dein Bambu-Konto) und zeigt ihn im CRM unter Werkstatt → Filament.
Erkennt Druckstart und Druckende und zieht das verbrauchte Filament im Bambu-Filamentmanager ab, wenn Bambu das nicht schon selbst getan hat.

## Aktualisieren / Bambu-Konto verbinden
```
curl -fsSL https://www.layer-form.de/werkstatt-bruecke/update.sh | sudo bash
```
Die Brücke prüft außerdem jede Stunde selbst, ob es eine neue Version gibt (mit Prüfsumme), und startet danach neu.
Abschalten mit `"autoUpdate": false` in der config.json.

## 1. config.json ausfüllen
Für jeden Bambu-Drucker (am Drucker unter Einstellungen → WLAN bzw. Netzwerk):
- **ip**: IP-Adresse des Druckers (am besten im Router fest vergeben)
- **seriennummer**: Seriennummer (Einstellungen → Gerät, oder in Bambu Studio unter Gerät)
- **zugangscode**: „Access Code“ / Zugangscode (Einstellungen → WLAN)
- **id**: genau so, wie der Drucker im CRM heißt (Drucker 1.0, Drucker 1.1, Drucker 1.2)

Für den Snapmaker U1: **url** = `http://<IP des U1>` (dieselbe Adresse, unter der Fluidd im Browser läuft).

Das Feld **geheimnis** ist schon eingetragen und passt zum CRM. Nicht weitergeben.

## 2. Auf den Ubuntu-Server kopieren und installieren
```
scp -r druckerbruecke benutzer@server:~/
ssh benutzer@server
cd ~/druckerbruecke
node bruecke.mjs --einmal        # Test: zeigt, was die Drucker melden (nach dem npm install unten)
sudo bash install.sh             # richtet den Dienst ein, startet automatisch nach Neustarts
```
Vor dem Test einmal `npm install` im Ordner ausführen.

## Nützlich
- Protokoll live: `journalctl -u layerform-bruecke -f`
- Nach Änderung der config: `sudo nano /opt/layerform-bruecke/config.json` und `sudo systemctl restart layerform-bruecke`
- Stoppen: `sudo systemctl stop layerform-bruecke`

## Hinweise
- Bambu-Drucker: Die Brücke liest nur (Status, AMS, Kamera). Drucken starten geht weiterhin über Bambu Studio / Handy.
  Falls ein Drucker keine Verbindung erlaubt (Fehler „Not authorized“ oder dauerhaft „offline“), am Drucker den LAN-Modus prüfen.
- Kamerabilder werden nur übertragen, solange die Druckerübersicht im CRM offen ist.
