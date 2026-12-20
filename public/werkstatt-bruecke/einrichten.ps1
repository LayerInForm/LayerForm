# LayerForm-Druckerbruecke einrichten - Windows 10/11.
#   Direkt aus dem Netz (PowerShell als Administrator):
#     irm https://www.layer-form.de/werkstatt-bruecke/einrichten.ps1 | iex
#   Oder im entpackten Ordner: Rechtsklick auf einrichten.ps1 -> "Mit PowerShell ausfuehren"
# Nochmal starten = Drucker aendern oder ergaenzen. Die Bruecke laeuft danach als geplante Aufgabe beim Windows-Start.
# (Diese Datei enthaelt absichtlich keine Umlaute, damit sie in jeder PowerShell-Version richtig gelesen wird.)
$ErrorActionPreference = 'Stop'
$Quelle = if ($env:LF_QUELLE) { $env:LF_QUELLE } else { 'https://www.layer-form.de/werkstatt-bruecke' }
$Ziel = Join-Path $env:ProgramData 'LayerForm-Bruecke'
$Aufgabe = 'LayerForm-Druckerbruecke'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$istAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $istAdmin) {
  if ($PSCommandPath) { Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`""; return }
  Write-Host 'Bitte PowerShell als Administrator oeffnen (Rechtsklick auf Start -> Terminal (Administrator)) und den Befehl erneut ausfuehren.' -ForegroundColor Yellow
  return
}
Write-Host '=============================================='
Write-Host ' LayerForm-Druckerbruecke einrichten'
Write-Host '=============================================='

function Test-Node { try { $v = (& node -v 2>$null) -replace '^v', ''; return ([int]($v.Split('.')[0]) -ge 18) } catch { return $false } }
if (-not (Test-Node)) {
  Write-Host 'Node.js fehlt - wird mit winget installiert ...'
  try { winget install --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements | Out-Null } catch { }
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
  if (-not (Test-Node)) { throw 'Node.js konnte nicht installiert werden. Bitte die LTS-Version von https://nodejs.org installieren und dieses Skript erneut starten.' }
}
$node = (Get-Command node).Source
$npm = Join-Path (Split-Path $node) 'npm.cmd'
if (-not (Test-Path $npm)) { $npm = (Get-Command npm.cmd).Source }

# Laufende Bruecke anhalten, damit Dateien ersetzt werden koennen
Stop-ScheduledTask -TaskName $Aufgabe -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*bruecke.mjs*' -and $_.CommandLine -notlike '*--einrichten*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

New-Item -ItemType Directory -Force $Ziel | Out-Null
$hier = if ($PSScriptRoot) { $PSScriptRoot } else { '' }
if ($hier -and (Test-Path (Join-Path $hier 'bruecke.mjs')) -and ($hier -ne $Ziel)) {
  Write-Host "Nehme die Dateien aus $hier ..."
  foreach ($f in 'bruecke.mjs', 'package.json', 'package-lock.json') { if (Test-Path (Join-Path $hier $f)) { Copy-Item (Join-Path $hier $f) $Ziel -Force } }
  if ((Test-Path (Join-Path $hier 'config.json')) -and -not (Test-Path (Join-Path $Ziel 'config.json'))) { Copy-Item (Join-Path $hier 'config.json') $Ziel }
} else {
  Write-Host "Lade die Bruecke von $Quelle ..."
  $tmp = Join-Path $env:TEMP ('lfb-' + [guid]::NewGuid())
  New-Item -ItemType Directory $tmp | Out-Null
  try {
    foreach ($f in 'bruecke.mjs', 'package.json', 'package-lock.json', 'version.json') { Invoke-WebRequest "$Quelle/$f" -OutFile (Join-Path $tmp $f) -UseBasicParsing }
    $soll = (Get-Content (Join-Path $tmp 'version.json') -Raw | ConvertFrom-Json).sha256
    $ist = (Get-FileHash (Join-Path $tmp 'bruecke.mjs') -Algorithm SHA256).Hash.ToLower()
    if (-not $soll -or $soll -ne $ist) { throw 'Pruefsumme stimmt nicht - abgebrochen.' }
    & $node --check (Join-Path $tmp 'bruecke.mjs'); if ($LASTEXITCODE) { throw 'Die heruntergeladene Bruecke ist fehlerhaft.' }
    foreach ($f in 'bruecke.mjs', 'package.json', 'package-lock.json') { Copy-Item (Join-Path $tmp $f) $Ziel -Force }
  } finally { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}
$neu = Join-Path $Ziel 'bruecke.mjs.neu'
if (Test-Path $neu) { Move-Item $neu "$neu.alt-$(Get-Date -Format yyyyMMddHHmm)" -Force }

Write-Host 'Installiere Abhaengigkeiten ...'
Push-Location $Ziel
try {
  & $npm ci --omit=dev --silent --no-audit --no-fund 2>$null
  if ($LASTEXITCODE) { & $npm install --omit=dev --silent --no-audit --no-fund; if ($LASTEXITCODE) { throw 'npm install ist fehlgeschlagen.' } }
  Write-Host ''
  Write-Host 'Falls Windows fragt, ob Node.js im Netzwerk kommunizieren darf: bitte "Zugriff zulassen" (fuer die Druckersuche).' -ForegroundColor Yellow
  & $node bruecke.mjs --einrichten
} finally { Pop-Location }
$cfg = Join-Path $Ziel 'config.json'
if (-not (Test-Path $cfg)) { throw 'Keine config.json - die Einrichtung wurde nicht abgeschlossen.' }
# Nur SYSTEM und Administratoren duerfen die Zugangsdaten lesen
& icacls $cfg /inheritance:r /grant:r '*S-1-5-18:F' '*S-1-5-32-544:F' | Out-Null

$start = Join-Path $Ziel 'start-bruecke.cmd'
@"
@echo off
cd /d "%~dp0"
:schleife
for %%A in (bruecke.log) do if %%~zA GTR 5000000 move /y bruecke.log bruecke.log.alt >nul
"$node" bruecke.mjs >> bruecke.log 2>&1
ping -n 11 127.0.0.1 >nul
goto schleife
"@ | Set-Content $start -Encoding ASCII

$aktion = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$start`"" -WorkingDirectory $Ziel
$ausloeser = New-ScheduledTaskTrigger -AtStartup
$einst = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
$wer = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName $Aufgabe -Action $aktion -Trigger $ausloeser -Settings $einst -Principal $wer -Force | Out-Null
Start-ScheduledTask -TaskName $Aufgabe

Write-Host ''
Write-Host 'Warte 20 Sekunden auf die ersten Meldungen ...'
Start-Sleep -Seconds 20
$log = Join-Path $Ziel 'bruecke.log'
if (Test-Path $log) { Get-Content $log -Tail 15 }
Write-Host ''
Write-Host 'Fertig. Die Bruecke laeuft im Hintergrund und startet mit Windows.' -ForegroundColor Green
Write-Host '  Im CRM pruefen:   layer-form.de/intern -> Werkstatt -> Drucker'
Write-Host "  Protokoll:        $log"
Write-Host "  Drucker aendern:  irm $Quelle/einrichten.ps1 | iex   (als Administrator)"
