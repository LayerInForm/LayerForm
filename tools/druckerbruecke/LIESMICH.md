# LayerForm-Druckerbrücke

Meldet Status, Fortschritt, AMS-Fächer und Kamerabilder deiner Drucker an das CRM (layer-form.de/intern → Werkstatt → Drucker).
Den Filamentbestand führt das CRM selbst: Werkstatt → Filament zeigt das Lager und erkennt, welche Spule in welchem AMS-Fach steckt.
Nach jedem Druck wird das Gewicht von der passenden Spule abgezogen. Ein Bambu-Konto oder die Bambu-Cloud braucht es dafür nicht.

Läuft auf jedem Rechner im selben Netz wie die Drucker: Linux-Server, Raspberry Pi, Windows-PC oder Mac.
Unterstützt Bambu Lab (P1S, P1P, A1, A1 mini, X1, H2D …, lokal über das Heimnetz) und Klipper/Moonraker (z. B. Snapmaker U1).

## Einrichten – ein Befehl

Du brauchst den **Brücken-Schlüssel** aus dem CRM: Werkstatt → Drucker → „Druckerbrücke einrichten“ → „Schlüssel anzeigen“.
Und für jeden Bambu-Drucker seinen **Zugangscode** (am Drucker: Einstellungen → WLAN bzw. Netzwerk, 8 Zeichen).

**Linux** (Ubuntu, Debian, Raspberry Pi OS …), im Terminal:
```
curl -fsSL https://www.layer-form.de/werkstatt-bruecke/einrichten.sh | sudo bash
```

**Windows 10/11**, in PowerShell **als Administrator** (Rechtsklick auf Start → Terminal (Administrator)):
```
irm https://www.layer-form.de/werkstatt-bruecke/einrichten.ps1 | iex
```

Das Skript installiert bei Bedarf Node.js, lädt die Brücke (mit Prüfsumme), **sucht die Drucker im Netz** und fragt pro Drucker nur
Name und Zugangscode ab – der Code wird sofort am Drucker geprüft. Danach läuft die Brücke im Hintergrund und startet mit dem Rechner.

Drucker ändern oder ergänzen: denselben Befehl einfach nochmal ausführen. Bisherige Angaben werden vorgeschlagen.

**Andere Systeme (z. B. macOS):** Node.js 18+ installieren, diesen Ordner kopieren, dann
`npm install`, `node bruecke.mjs --einrichten` und `node bruecke.mjs` dauerhaft laufen lassen.

## Nützlich
| | Linux | Windows |
|---|---|---|
| Protokoll | `journalctl -u layerform-bruecke -f` | `C:\ProgramData\LayerForm-Bruecke\bruecke.log` |
| Stoppen | `sudo systemctl stop layerform-bruecke` | Aufgabenplanung → „LayerForm-Druckerbruecke“ → Beenden |
| Sofort aktualisieren | `curl -fsSL https://www.layer-form.de/werkstatt-bruecke/update.sh \| sudo bash` | Einrichtung nochmal starten |

- Nur nachsehen, welche Drucker im Netz zu finden sind: `node bruecke.mjs --suchen`
- Einmal abfragen, ohne etwas zu senden: `node bruecke.mjs --einmal`
- Die Brücke aktualisiert sich stündlich selbst (mit Prüfsumme). Abschalten: `"autoUpdate": false` in `config.json`.

## Hinweise
- Rechner und Drucker müssen im **selben Netz** sein – nicht im Gast-WLAN. Den Druckern im Router am besten feste IP-Adressen geben.
- Bambu-Drucker: Die Brücke liest nur (Status, AMS, Kamera). Drucken starten geht weiterhin über Bambu Studio / Handy.
  Meldet ein Drucker „Zugangscode falsch“, obwohl er stimmt: am Drucker den LAN-Zugriff prüfen.
- Kamerabilder werden nur übertragen, solange die Druckerübersicht im CRM offen ist.
- `config.json` enthält den Brücken-Schlüssel und die Zugangscodes. Sie ist nur für den Dienst lesbar und wird nie veröffentlicht.

## Für Entwickler
Nach Änderungen an `bruecke.mjs` (Version hochzählen!) oder an den Skripten: `npm run bruecke:veroeffentlichen` im Projekt.
Das kopiert alles nach `public/werkstatt-bruecke/` und schreibt `version.json`. Nach dem Deploy holen sich alle Brücken die neue Version.
