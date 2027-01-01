#!/usr/bin/env bash
# Verbindet Jarvis mit dem LayerForm-CRM: installiert das Werkzeug lf und die Anleitung für Claude.
# Aufruf (als ridel, ohne sudo):  curl -fsSL https://www.layer-form.de/jarvis/install-crm.sh | bash
set -euo pipefail
Q=https://www.layer-form.de/jarvis
mkdir -p ~/.jarvis ~/.local/bin
curl -fsSL "$Q/lf" -o ~/.jarvis/lf && chmod 755 ~/.jarvis/lf
curl -fsSL "$Q/CRM.md" -o ~/.jarvis/CRM.md
ln -sf ~/.jarvis/lf ~/.local/bin/lf
python3 -m py_compile ~/.jarvis/lf && rm -rf ~/.jarvis/__pycache__
echo "lf installiert: ~/.jarvis/lf (Anleitung für Claude: ~/.jarvis/CRM.md)"
if [ -f ~/.jarvis/crm.env ]; then
  chmod 600 ~/.jarvis/crm.env
  echo "Test:"; ~/.jarvis/lf drucker || true
else
  echo "Noch kein Schlüssel: im CRM unter Menü → Sprachassistent (Jarvis) einen erzeugen und den angezeigten Befehl hier ausführen."
fi
