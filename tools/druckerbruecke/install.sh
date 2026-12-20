#!/usr/bin/env bash
# Nur den Dienst (neu) einrichten, ohne Fragen – config.json muss schon da sein. Sonst: sudo bash einrichten.sh
exec bash "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/einrichten.sh" --ohne-fragen
