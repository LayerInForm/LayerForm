# LayerForm-Druckerbrücke

Meldet Status, Fortschritt, AMS-Fächer und Kamerabilder deiner Drucker an das CRM (layer-form.de/intern → Werkstatt → Drucker).
Den Bambu-Filamentmanager liest das CRM selbst (Werkstatt → Filament → mit dem Bambu-Konto verbinden); die Brücke braucht dafür nichts.

## 1. config.json ausfüllen
Für jeden Bambu-Drucker (am Drucker unter Einstellungen → WLAN bzw. Netzwerk):
- **ip**: IP-Adresse des Druckers (am besten im Router fest vergeben)
- **seriennummer**: Seriennummer (Einstellungen → Gerät, oder in Bambu Studio unter Gerät)
- **zugangscode**: „Access Code“ / Zugangscode (Einstellungen → WLAN)
- **id**: genau so, wie der Drucker im CRM heißt (Drucker 1.0, Drucker 1.1, Drucker 1.2)

Für den Snapmaker U1 musst du nichts eintragen: Ab Version 2.2 sucht die Brücke ihn selbst im Netz und trägt ihn als „Snapmaker U1“ in die config.json ein. Ändert sich seine IP, findet sie ihn nach drei Minuten neu.
Wer die Adresse lieber festlegt: `{ "id": "Snapmaker U1", "typ": "moonraker", "url": "http://<IP des U1>", "kamera": true }`. Suche abschalten: `"snapmakerSuchen": false`.
Die Brücke meldet die vier Werkzeugköpfe T1–T4 mit Material und Farbe (aus dem RFID-Chip der Spule) und weckt die U1-Kamera, solange jemand zuschaut.
Spulen für den U1 im Bambu-Filamentmanager: als „nicht im Drucker“ führen; das CRM ordnet sie über Material und Farbe zu. Eine Notiz wie „U1 T2“ an der Spule macht die Zuordnung eindeutig.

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
