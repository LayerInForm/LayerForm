#!/usr/bin/env node
/**
 * LayerForm-Druckerbrücke
 * Läuft auf einem Rechner im Werkstatt-Netz (Linux, Windows oder macOS), fragt die Drucker ab und meldet Status,
 * AMS-Fächer und Kamerabilder ans CRM. Den Filamentbestand führt das CRM selbst (Lager + AMS-Daten), ohne Bambu-Cloud.
 *
 *  Bambu Lab (P1S, P1P, A1, X1, H2D):  lokale Druckerverbindung (MQTT, Port 8883, nur lesend) + Kamera (Port 6000)
 *  Klipper/Moonraker (Snapmaker U1 u. a.):  HTTP-Schnittstelle von Moonraker + Webcam-Schnappschuss
 *
 *  node bruecke.mjs               dauerhaft (Dienst)
 *  node bruecke.mjs --einrichten  geführte Einrichtung: Drucker im Netz finden, Zugangscodes prüfen, config.json schreiben
 *  node bruecke.mjs --suchen      nur anzeigen, welche Drucker im Netz zu finden sind
 *  node bruecke.mjs --einmal      einmal abfragen und anzeigen, nichts senden
 *  Aktualisiert sich selbst von https://www.layer-form.de/werkstatt-bruecke/ (stündlich geprüft, mit Prüfsumme).
 */
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import tls from 'node:tls';
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import mqtt from 'mqtt';

export const VERSION = '2.2.0';
const DIR = new URL('./', import.meta.url);
const CONFIG = new URL('./config.json', DIR);
const STANDARD_CRM = 'https://www.layer-form.de';
const log = (...a) => console.log(new Date().toLocaleTimeString('de-DE'), ...a);
const mitTimeout = (p, ms, was) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${was}: keine Antwort nach ${ms / 1000} s`)), ms))]);
const istObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function verschmelzen(ziel, quelle) {
  for (const [k, v] of Object.entries(quelle)) ziel[k] = istObj(v) && istObj(ziel[k]) ? verschmelzen(ziel[k], v) : v;
  return ziel;
}
const hex6 = (v) => (/^[0-9a-f]{6}/i.test(String(v || '').replace('#', '')) ? '#' + String(v).replace('#', '').slice(0, 6).toUpperCase() : '');
const slotName = (ams, fach) => (Number(ams) >= 254 ? 'Ext' : `${String.fromCharCode(65 + Number(ams))}${Number(fach) + 1}`);
export const geheimnisOk = (g) => typeof g === 'string' && g.length >= 24 && !g.startsWith('HIER_');
const crmVon = (cfg) => String(cfg.crm || STANDARD_CRM).replace(/\/+$/, '');

/* ---------------- Bambu Lab (lokal) ---------------- */
/** Modellkennungen, wie die Drucker sie im Netz melden. */
export const BAMBU_MODELLE = {
  C11: 'Bambu Lab P1P', C12: 'Bambu Lab P1S', 'BL-P001': 'Bambu Lab X1 Carbon', 'BL-P002': 'Bambu Lab X1', C13: 'Bambu Lab X1E',
  N1: 'Bambu Lab A1 mini', N2S: 'Bambu Lab A1', O1D: 'Bambu Lab H2D', O1S: 'Bambu Lab H2S', N6: 'Bambu Lab P2S',
};
export const modellName = (code) => BAMBU_MODELLE[code] || (code ? `Bambu Lab (${code})` : 'Bambu Lab');
const BAMBU_ZUSTAND = { IDLE: 'frei', PREPARE: 'vorbereitung', SLICING: 'vorbereitung', INIT: 'vorbereitung', RUNNING: 'druckt', PAUSE: 'pause', FINISH: 'fertig', FAILED: 'fehler' };
class Bambu {
  constructor(d) { this.d = d; this.stand = {}; this.letzte = 0; this.verbunden = false; this.verbinden(); }
  verbinden() {
    const { ip, seriennummer, zugangscode } = this.d;
    this.client = mqtt.connect(`mqtts://${ip}:8883`, {
      username: 'bblp', password: String(zugangscode), rejectUnauthorized: false, reconnectPeriod: 10000, connectTimeout: 15000, keepalive: 30,
      clientId: 'lf-bruecke-' + Math.random().toString(16).slice(2, 10),
    });
    this.client.on('connect', () => { this.verbunden = true; log(`${this.d.id}: verbunden`); this.client.subscribe(`device/${seriennummer}/report`); this.allesAnfordern(); });
    this.client.on('message', (_t, buf) => { try { const j = JSON.parse(buf.toString()); if (j.print) { verschmelzen(this.stand, j.print); this.letzte = Date.now(); } } catch { /* ignorieren */ } });
    this.client.on('close', () => { if (this.verbunden) log(`${this.d.id}: Verbindung getrennt`); this.verbunden = false; });
    this.client.on('error', (e) => log(`${this.d.id}: ${/not authori[sz]ed/i.test(e.message) ? 'Zugangscode falsch oder LAN-Zugriff am Drucker gesperrt' : e.message}`));
    setInterval(() => this.allesAnfordern(), 5 * 60_000).unref();
  }
  allesAnfordern() {
    if (this.verbunden) this.client.publish(`device/${this.d.seriennummer}/request`, JSON.stringify({ pushing: { sequence_id: '0', command: 'pushall', version: 1, push_target: 1 } }));
  }
  status() {
    const p = this.stand; const online = this.verbunden && Date.now() - this.letzte < 120_000;
    const ams = []; const units = p.ams?.ams || []; const aktiv = p.ams?.tray_now != null ? String(p.ams.tray_now) : '';
    const fach = (t, slot, an) => ({
      slot, typ: t.tray_type || '', farbe: t.tray_color ? hex6(t.tray_color) : '', rest: Number(t.remain) >= 0 && t.tray_type ? Number(t.remain) : null, aktiv: an,
      name: t.tray_sub_brands || '', uuid: String(t.tray_uuid || '').replace(/^0+$/, ''), gewicht: Number(t.tray_weight) > 0 ? Number(t.tray_weight) : null,
    });
    for (const u of units) for (const t of u.tray || []) ams.push(fach(t, slotName(u.id, t.id), aktiv === String(Number(u.id) * 4 + Number(t.id))));
    if (p.vt_tray?.tray_type) ams.push({ ...fach(p.vt_tray, 'Ext', aktiv === '254'), rest: null });
    const fehlerCode = Number(p.print_error) || 0;
    return {
      id: this.d.id, name: this.d.id, modell: this.d.modell || 'Bambu Lab', online, seriennummer: this.d.seriennummer,
      zustand: online ? (BAMBU_ZUSTAND[p.gcode_state] || 'frei') : 'offline',
      fortschritt: p.mc_percent != null ? Number(p.mc_percent) : null, restMin: p.mc_remaining_time != null ? Number(p.mc_remaining_time) : null,
      datei: p.subtask_name || p.gcode_file || '', schicht: p.layer_num != null ? Number(p.layer_num) : null, schichten: p.total_layer_num != null ? Number(p.total_layer_num) : null,
      duese: p.nozzle_temper != null ? Number(p.nozzle_temper) : null, bett: p.bed_temper != null ? Number(p.bed_temper) : null,
      fehler: fehlerCode ? `Druckerfehler ${fehlerCode.toString(16).toUpperCase()}` : (Array.isArray(p.hms) && p.hms.length ? `${p.hms.length} Hinweis(e) am Drucker (HMS)` : ''),
      ams, kamera: this.d.kamera !== false,
    };
  }
  kamerabild() {
    return mitTimeout(new Promise((resolve, reject) => {
      const s = tls.connect({ host: this.d.ip, port: 6000, rejectUnauthorized: false }, () => {
        const auth = Buffer.alloc(80);
        auth.writeUInt32LE(0x40, 0); auth.writeUInt32LE(0x3000, 4);
        auth.write('bblp', 16, 'ascii'); auth.write(String(this.d.zugangscode), 48, 'ascii');
        s.write(auth);
      });
      let puffer = Buffer.alloc(0);
      s.on('data', (chunk) => {
        puffer = Buffer.concat([puffer, chunk]);
        if (puffer.length < 16) return;
        const laenge = puffer.readUInt32LE(0);
        if (laenge <= 0 || laenge > 5_000_000) { s.destroy(); return reject(new Error('Kamera: ungültige Daten')); }
        if (puffer.length >= 16 + laenge) {
          const bild = puffer.subarray(16, 16 + laenge); s.destroy();
          if (bild[0] === 0xff && bild[1] === 0xd8) resolve(bild); else reject(new Error('Kamera: kein JPEG'));
        }
      });
      s.on('error', reject);
    }), 10_000, `${this.d.id} Kamera`);
  }
}

/* ---------------- Klipper / Moonraker (Snapmaker U1 u. a.) ---------------- */
const MR_ZUSTAND = { standby: 'frei', printing: 'druckt', paused: 'pause', complete: 'fertig', error: 'fehler', cancelled: 'frei' };
class Moonraker {
  constructor(d) { this.d = d; this.basis = String(d.url).replace(/\/+$/, ''); this.letzterStatus = null; this.meta = {}; this.kameraUrl = null; }
  async holen(pfad, art = 'json') {
    const r = await fetch(this.basis + pfad, { headers: this.d.apiKey ? { 'X-Api-Key': this.d.apiKey } : {}, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return art === 'json' ? r.json() : Buffer.from(await r.arrayBuffer());
  }
  async aktualisieren() {
    try {
      const j = await this.holen('/printer/objects/query?print_stats&virtual_sdcard&display_status&extruder&heater_bed');
      const st = j.result?.status || {}; const ps = st.print_stats || {};
      let restMin = null;
      const prog = Number(st.virtual_sdcard?.progress ?? st.display_status?.progress ?? 0);
      if (ps.filename && ps.state === 'printing') {
        if (!(ps.filename in this.meta)) { try { this.meta[ps.filename] = (await this.holen('/server/files/metadata?filename=' + encodeURIComponent(ps.filename))).result || {}; } catch { this.meta[ps.filename] = {}; } }
        const est = Number(this.meta[ps.filename].estimated_time) || 0; const dauerBisher = Number(ps.print_duration) || 0;
        restMin = est ? Math.max(0, Math.round((est - dauerBisher) / 60)) : prog > 0.02 ? Math.round((dauerBisher / prog - dauerBisher) / 60) : null;
      }
      this.letzterStatus = {
        id: this.d.id, name: this.d.id, modell: this.d.modell || 'Klipper', online: true,
        zustand: MR_ZUSTAND[ps.state] || 'frei', fortschritt: Math.round(prog * 1000) / 10, restMin,
        datei: ps.filename || '', schicht: ps.info?.current_layer ?? null, schichten: ps.info?.total_layer ?? null,
        duese: st.extruder?.temperature ?? null, bett: st.heater_bed?.temperature ?? null,
        fehler: ps.state === 'error' ? String(ps.message || 'Fehler am Drucker').slice(0, 200) : '', ams: [], kamera: this.d.kamera !== false,
      };
    } catch (e) {
      this.letzterStatus = { id: this.d.id, name: this.d.id, modell: this.d.modell || 'Klipper', online: false, zustand: 'offline', fehler: '', ams: [], kamera: false };
      if (!this.fehlerGemeldet) { log(`${this.d.id}: ${e.message}`); this.fehlerGemeldet = true; }
      return;
    }
    this.fehlerGemeldet = false;
  }
  status() { return this.letzterStatus || { id: this.d.id, name: this.d.id, online: false, zustand: 'offline', ams: [] }; }
  async kamerabild() {
    if (!this.kameraUrl) {
      try { const w = (await this.holen('/server/webcams/list')).result?.webcams?.find((x) => x.enabled !== false); this.kameraUrl = w?.snapshot_url || '/webcam/?action=snapshot'; }
      catch { this.kameraUrl = '/webcam/?action=snapshot'; }
    }
    const url = /^https?:/i.test(this.kameraUrl) ? this.kameraUrl : this.basis + (this.kameraUrl.startsWith('/') ? '' : '/') + this.kameraUrl;
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`Kamera HTTP ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }
}

/* ---------------- Drucker im Netz finden ---------------- */
/** Eine SSDP-Meldung eines Bambu-Druckers (UDP 2021) lesen. null, wenn es keine ist. */
export function ssdpLesen(text, absender) {
  const kopf = {};
  for (const zeile of String(text).split(/\r?\n/)) { const i = zeile.indexOf(':'); if (i > 0) kopf[zeile.slice(0, i).trim().toLowerCase()] = zeile.slice(i + 1).trim(); }
  if (!kopf['devmodel.bambu.com'] && !/bambulab/i.test(`${kopf.nt || ''} ${kopf.st || ''}`)) return null;
  const seriennummer = String(kopf.usn || '').replace(/^uuid:/i, '').split('::')[0].trim().toUpperCase();
  const ip = /^\d{1,3}(\.\d{1,3}){3}$/.test(kopf.location || '') ? kopf.location : absender;
  if (!/^[0-9A-Z]{8,20}$/.test(seriennummer) || !ip) return null;
  const code = kopf['devmodel.bambu.com'] || '';
  return { ip, seriennummer, modellCode: code, modell: modellName(code), name: kopf['devname.bambu.com'] || '' };
}
/** Bambu-Drucker melden sich alle paar Sekunden per Broadcast; zusätzlich fragen wir aktiv nach. */
export function bambuSuchen(ms = 15000) {
  return new Promise((resolve) => {
    const gefunden = new Map();
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    s.on('message', (buf, info) => { const d = ssdpLesen(buf.toString('utf8'), info.address); if (d && !gefunden.has(d.seriennummer)) gefunden.set(d.seriennummer, d); });
    const fragen = () => {
      const m = Buffer.from('M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1990\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: urn:bambulab-com:device:3dprinter:1\r\n\r\n');
      try { s.setBroadcast(true); s.send(m, 2021, '255.255.255.255'); s.send(m, 1990, '239.255.255.250'); } catch { /* egal */ }
    };
    let gebunden = false;
    s.on('error', () => { if (!gebunden) { gebunden = true; try { s.bind(0, fragen); } catch { /* egal */ } } });
    s.bind(2021, () => { gebunden = true; fragen(); setTimeout(fragen, 3000); });
    setTimeout(() => { try { s.close(); } catch { /* schon zu */ } resolve([...gefunden.values()]); }, ms);
  });
}
/** Private IPv4-Netze dieses Rechners als „a.b.c“ (je ein /24 um die eigene Adresse). VPN-, Tailscale- und virtuelle Netze fallen raus. */
const VIRTUELL = /vpn|nord|wireguard|^wg|tun|tap|tailscale|zerotier|docker|^br-|veth|virbr|vethernet|vmware|virtualbox|vbox|hyper-v|loopback|utun/i;
export function lokaleNetze(schnittstellen = os.networkInterfaces()) {
  const netze = new Set();
  for (const [name, liste] of Object.entries(schnittstellen)) {
    if (VIRTUELL.test(name)) continue;
    for (const a of liste || []) {
      if ((a.family !== 'IPv4' && a.family !== 4) || a.internal) continue;
      const [x, y] = a.address.split('.').map(Number);
      if (x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168)) netze.add(a.address.split('.').slice(0, 3).join('.'));
    }
  }
  return [...netze];
}
export function portOffen(ip, port, ms = 700) {
  return new Promise((resolve) => {
    const s = net.connect({ host: ip, port }); const ende = (ok) => { s.destroy(); resolve(ok); };
    s.setTimeout(ms, () => ende(false)); s.once('connect', () => ende(true)); s.once('error', () => ende(false));
  });
}
async function parallel(liste, anzahl, arbeit) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(anzahl, liste.length) }, async () => { while (i < liste.length) { const x = liste[i++]; out.push(await arbeit(x)); } }));
  return out;
}
/** Ist unter dieser Adresse ein Moonraker? Liefert { url, name } oder null. */
async function moonrakerPruefen(basis) {
  try {
    const r = await fetch(basis + '/printer/info', { signal: AbortSignal.timeout(2500) }); if (!r.ok) return null;
    const j = await r.json(); return j?.result ? { url: basis, name: String(j.result.hostname || '').trim() } : null;
  } catch { return null; }
}
export async function moonrakerSuchen(netze = lokaleNetze()) {
  const ips = netze.flatMap((n) => Array.from({ length: 254 }, (_, i) => `${n}.${i + 1}`));
  const treffer = await parallel(ips, 128, async (ip) => (await portOffen(ip, 7125) ? moonrakerPruefen(`http://${ip}:7125`) : null));
  return treffer.filter(Boolean);
}
/** Seriennummer eines Bambu-Druckers aus seinem Zertifikat (Port 8883). */
export function seriennummerVon(ip) {
  return new Promise((resolve) => {
    const s = tls.connect({ host: ip, port: 8883, rejectUnauthorized: false, timeout: 5000 }, () => { const cn = s.getPeerCertificate()?.subject?.CN || ''; s.destroy(); resolve(/^[0-9A-Z]{8,20}$/.test(cn) ? cn : ''); });
    s.on('timeout', () => { s.destroy(); resolve(''); }); s.on('error', () => resolve(''));
  });
}
/** Zugangscode am Drucker prüfen: { ok } oder { ok:false, fehler } */
export function bambuTesten(ip, zugangscode) {
  return new Promise((resolve) => {
    const c = mqtt.connect(`mqtts://${ip}:8883`, { username: 'bblp', password: String(zugangscode), rejectUnauthorized: false, reconnectPeriod: 0, connectTimeout: 10000, clientId: 'lf-test-' + Math.random().toString(16).slice(2, 10) });
    let fertig = false; const ende = (e) => { if (fertig) return; fertig = true; c.end(true); resolve(e); };
    c.on('connect', () => ende({ ok: true }));
    c.on('error', (e) => ende({ ok: false, fehler: /not authori[sz]ed|bad user/i.test(e.message) ? 'Zugangscode falsch (oder LAN-Zugriff am Drucker gesperrt)' : /connack|timeout|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT/i.test(e.message) ? 'Drucker antwortet nicht (IP prüfen)' : e.message }));
    setTimeout(() => ende({ ok: false, fehler: 'Drucker antwortet nicht' }), 12000);
  });
}
async function suchenUndZeigen() {
  console.log('Suche Drucker im Netz (ca. 15 Sekunden) …');
  const [bambu, moon] = await Promise.all([bambuSuchen(), moonrakerSuchen()]);
  for (const b of bambu) console.log(`  Bambu     ${b.ip.padEnd(15)} ${b.modell} · ${b.name || '–'} · ${b.seriennummer}`);
  for (const m of moon) console.log(`  Klipper   ${m.url.replace(/^https?:\/\//, '').padEnd(15)} ${m.name || 'Moonraker'}`);
  if (!bambu.length && !moon.length) console.log('  Nichts gefunden. Sind Rechner und Drucker im selben Netz (nicht im Gast-WLAN)?');
}

/* ---------------- Geführte Einrichtung ---------------- */
export const namensVorschlag = (devName) => { const n = String(devName || '').trim(); return /^\d+(\.\d+)?$/.test(n) ? `Drucker ${n}` : n || 'Bambu-Drucker'; };
function dialog() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: Boolean(process.stdin.isTTY) });
  let stumm = false; const schreiben = rl._writeToOutput?.bind(rl);
  if (schreiben) rl._writeToOutput = (s) => { if (!stumm) schreiben(s); };
  const frage = (text, vorgabe = '') => new Promise((ok) => rl.question(vorgabe ? `${text} [${vorgabe}]: ` : `${text}: `, (a) => ok(a.trim() || vorgabe)));
  const geheim = (text) => new Promise((ok) => { process.stdout.write(text); stumm = true; rl.question('', (a) => { stumm = false; process.stdout.write('\n'); ok(a.trim()); }); });
  const jaNein = async (text, standard = true) => { const a = (await frage(`${text} (${standard ? 'J/n' : 'j/N'})`)).toLowerCase(); return a ? /^[jy]/.test(a) : standard; };
  return { frage, geheim, jaNein, schliessen: () => rl.close() };
}
async function crmTesten(crm, geheimnis) {
  try {
    const r = await fetch(crm + '/api/intern/werkstatt', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-LF-Bruecke': geheimnis }, body: JSON.stringify({ nurPing: true, version: VERSION }), signal: AbortSignal.timeout(15000) });
    return r.status === 401 ? 'falsch' : r.ok ? 'ok' : `CRM antwortet ${r.status}`;
  } catch (e) { return `CRM nicht erreichbar (${e.message})`; }
}
async function einrichten() {
  const cfg = fs.existsSync(CONFIG) ? JSON.parse(fs.readFileSync(CONFIG, 'utf8')) : {};
  cfg.crm = crmVon(cfg); const alt = Array.isArray(cfg.drucker) ? cfg.drucker : [];
  const { frage, geheim, jaNein, schliessen } = dialog();
  console.log(`\n=== LayerForm-Druckerbrücke ${VERSION} einrichten ===\n`);

  if (!geheimnisOk(cfg.geheimnis)) {
    console.log('Zuerst der Brücken-Schlüssel. Du findest ihn im CRM unter Werkstatt → Drucker → „Druckerbrücke einrichten“.');
    for (;;) {
      const g = await geheim('Brücken-Schlüssel (Eingabe unsichtbar): ');
      if (!geheimnisOk(g)) { console.log('  Der Schlüssel ist zu kurz. Bitte komplett einfügen.'); continue; }
      const t = await crmTesten(cfg.crm, g);
      if (t === 'falsch') { console.log('  Das CRM kennt diesen Schlüssel nicht. Bitte nochmal.'); continue; }
      console.log(t === 'ok' ? '  ✓ Schlüssel passt' : `  Hinweis: ${t}. Der Schlüssel wird trotzdem gespeichert.`);
      cfg.geheimnis = g; break;
    }
  } else console.log('Brücken-Schlüssel ist schon eingetragen.');

  console.log('\nSuche Drucker im Netz (ca. 15 Sekunden) …');
  const [bambu, moon] = await Promise.all([bambuSuchen(), moonrakerSuchen()]);
  console.log(bambu.length || moon.length ? `Gefunden: ${bambu.length} Bambu-Drucker, ${moon.length} Klipper-Drucker.` : 'Keine Drucker gefunden. Rechner und Drucker müssen im selben Netz sein (nicht im Gast-WLAN). Du kannst sie unten auch per IP eintragen.');
  const neu = [];
  const nameFrei = async (vorschlag) => { for (;;) { const n = (await frage('  Name im CRM', vorschlag)).slice(0, 60); if (n && !neu.some((d) => d.id === n)) return n; console.log('  Diesen Namen gibt es schon. Bitte einen anderen.'); } };
  const bambuAufnehmen = async (b) => {
    const vorher = alt.find((d) => d.seriennummer === b.seriennummer);
    const id = await nameFrei(vorher?.id || namensVorschlag(b.name));
    let code = '';
    for (let versuch = 1; ; versuch++) {
      const eingabe = await geheim(vorher?.zugangscode ? '  Zugangscode (Enter = bisherigen behalten): ' : '  Zugangscode (am Drucker: Einstellungen → WLAN/Netzwerk, Eingabe unsichtbar): ');
      code = eingabe || vorher?.zugangscode || '';
      if (!code) { console.log('  Ohne Zugangscode geht es nicht.'); continue; }
      process.stdout.write('  Prüfe am Drucker … ');
      const t = await bambuTesten(b.ip, code);
      if (t.ok) { console.log('✓ verbunden'); break; }
      console.log(`✗ ${t.fehler}`);
      if (versuch >= 3 && await jaNein('  Trotzdem so speichern?', false)) break;
    }
    neu.push({ id, typ: 'bambu', modell: b.modell, ip: b.ip, seriennummer: b.seriennummer, zugangscode: code, kamera: vorher?.kamera ?? true });
  };
  for (const b of bambu) {
    console.log(`\n• ${b.modell} „${b.name || '?'}“ · ${b.ip} · ${b.seriennummer}`);
    if (await jaNein('  Aufnehmen?')) await bambuAufnehmen(b);
  }
  const gleicheUrl = (a, b) => String(a || '').replace(/(:7125)?\/*$/, '') === String(b || '').replace(/(:7125)?\/*$/, '');
  for (const m of moon) {
    console.log(`\n• Klipper/Moonraker „${m.name || '?'}“ · ${m.url}`);
    if (!(await jaNein('  Aufnehmen?'))) continue;
    const vorher = alt.find((d) => d.typ === 'moonraker' && gleicheUrl(d.url, m.url));
    neu.push({ ...(vorher || {}), id: await nameFrei(vorher?.id || m.name || 'Klipper-Drucker'), typ: 'moonraker', url: m.url, kamera: vorher?.kamera ?? true });
  }
  for (const d of alt) {
    if (neu.some((n) => (d.seriennummer && n.seriennummer === d.seriennummer) || (d.url && gleicheUrl(n.url, d.url)) || n.id === d.id)) continue;
    console.log(`\n• ${d.id} (${d.ip || d.url}) wurde diesmal nicht gefunden.`);
    if (await jaNein('  Trotzdem behalten?')) neu.push(d);
  }
  while (await jaNein('\nWeiteren Drucker über seine IP-Adresse eintragen?', false)) {
    const ip = await frage('  IP-Adresse');
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) { console.log('  Bitte eine IP wie 192.168.178.50 eingeben.'); continue; }
    if (await portOffen(ip, 8883, 2000)) {
      const sn = (await seriennummerVon(ip)) || (await frage('  Seriennummer (am Drucker: Einstellungen → Gerät)')).toUpperCase();
      await bambuAufnehmen({ ip, seriennummer: sn, modell: await frage('  Modell', 'Bambu Lab'), name: '' });
      continue;
    }
    const m = (await moonrakerPruefen(`http://${ip}:7125`)) || (await moonrakerPruefen(`http://${ip}`));
    if (m) { neu.push({ id: await nameFrei(m.name || 'Klipper-Drucker'), typ: 'moonraker', url: m.url, kamera: true }); continue; }
    console.log('  Unter dieser Adresse antwortet weder ein Bambu- noch ein Klipper-Drucker.');
  }
  if (!neu.length && !(await jaNein('\nKein Drucker eingetragen. Trotzdem speichern?', false))) { schliessen(); process.exitCode = 1; return; }
  cfg.drucker = neu;
  fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
  try { fs.chmodSync(CONFIG, 0o600); } catch { /* Windows */ }
  schliessen();
  console.log(`\nGespeichert: ${neu.length} Drucker (${neu.map((d) => d.id).join(', ') || '–'}).`);
}

/* ---------------- Selbst aktualisieren ---------------- */
const neuer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function updatePruefen(cfg) {
  if (cfg.autoUpdate === false) return;
  try {
    const crm = crmVon(cfg);
    const v = await (await fetch(`${crm}/werkstatt-bruecke/version.json`, { cache: 'no-store', signal: AbortSignal.timeout(15000) })).json();
    if (!v?.version || !neuer(v.version, VERSION) || !/^[0-9a-f]{64}$/.test(v.sha256 || '')) return;
    const code = Buffer.from(await (await fetch(`${crm}/werkstatt-bruecke/bruecke.mjs`, { cache: 'no-store', signal: AbortSignal.timeout(30000) })).arrayBuffer());
    if (crypto.createHash('sha256').update(code).digest('hex') !== v.sha256) { log('Update: Prüfsumme stimmt nicht, übersprungen'); return; }
    const neu = new URL('./bruecke.mjs.neu', DIR);
    fs.writeFileSync(neu, code);
    const check = spawnSync(process.execPath, ['--check', fileURLToPath(neu)]);
    if (check.status !== 0) { fs.rmSync(neu, { force: true }); log('Update: neue Version fehlerhaft, übersprungen'); return; }
    fs.renameSync(neu, new URL('./bruecke.mjs', DIR));
    log(`Update auf Version ${v.version} installiert, starte neu …`);
    setTimeout(() => process.exit(0), 500); // der Dienst startet die Brücke neu
  } catch (e) { log('Update-Prüfung:', e.message); }
}

/* ---------------- Betrieb ---------------- */
function betrieb(einmal) {
  if (!fs.existsSync(CONFIG)) { console.error('config.json fehlt. Bitte zuerst einrichten:  node bruecke.mjs --einrichten'); process.exit(1); }
  const cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8')); const crm = crmVon(cfg);
  if (!einmal && !geheimnisOk(cfg.geheimnis)) { console.error('config.json: Brücken-Schlüssel fehlt. Bitte einrichten:  node bruecke.mjs --einrichten'); process.exit(1); }
  const drucker = (cfg.drucker || []).map((d) => (d.typ === 'moonraker' ? new Moonraker(d) : new Bambu(d)));
  let zuschauer = false, letzterText = '', letzteVoll = 0, letzterPing = 0, letzterFehler = '';

  async function senden(body) {
    const r = await fetch(crm + '/api/intern/werkstatt', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-LF-Bruecke': cfg.geheimnis }, body: JSON.stringify({ ...body, version: VERSION }), signal: AbortSignal.timeout(25000),
    });
    if (r.status === 401) throw new Error('CRM lehnt ab: Brücken-Schlüssel stimmt nicht (neu einrichten: node bruecke.mjs --einrichten)');
    if (!r.ok) throw new Error(`CRM antwortet ${r.status}`);
    const j = await r.json(); zuschauer = Boolean(j.kamera);
  }
  async function runde() {
    await Promise.all(drucker.filter((d) => d instanceof Moonraker).map((d) => d.aktualisieren()));
    const liste = drucker.map((d) => d.status());
    const text = JSON.stringify(liste.map(({ duese, bett, ...rest }) => rest));
    const jetzt = Date.now();
    if (einmal) { console.log(JSON.stringify(liste, null, 2)); return; }
    if (zuschauer || text !== letzterText || jetzt - letzteVoll > 60_000) {
      const kameras = {};
      if (zuschauer) {
        await Promise.all(drucker.map(async (d, i) => {
          if (!liste[i].kamera || !liste[i].online) return;
          try { kameras[d.d.id] = (await d.kamerabild()).toString('base64'); } catch (e) { liste[i].kamera = false; if (!d.kameraFehler) log(`${d.d.id}: ${e.message}`); d.kameraFehler = true; return; }
          d.kameraFehler = false;
        }));
      }
      await senden({ drucker: liste, ...(Object.keys(kameras).length ? { kameras } : {}) });
      letzterText = text; letzteVoll = jetzt; letzterPing = jetzt;
    } else if (jetzt - letzterPing > 20_000) {
      await senden({ nurPing: true }); letzterPing = jetzt;
    }
  }
  async function schleife() {
    try { await runde(); letzterFehler = ''; } catch (e) { if (e.message !== letzterFehler) log('Fehler:', e.message); letzterFehler = e.message; }
    if (einmal) { setTimeout(() => process.exit(0), 200); return; }
    setTimeout(schleife, zuschauer ? 4000 : 10_000);
  }
  log(`Druckerbrücke ${VERSION} startet mit ${drucker.length} Drucker(n): ${drucker.map((d) => d.d.id).join(', ') || '–'}`);
  if (!drucker.length) log('Keine Drucker in config.json. Einrichten:  node bruecke.mjs --einrichten');
  setTimeout(schleife, einmal ? 6000 : 3000);
  if (!einmal) { setTimeout(() => updatePruefen(cfg), 60_000); setInterval(() => updatePruefen(cfg), 60 * 60_000).unref?.(); }
}

// Startet immer – außer in den Tests, die nur die Funktionen importieren (LF_BRUECKE_TEST=1).
if (process.env.LF_BRUECKE_TEST !== '1') {
  const a = process.argv.slice(2);
  if (a.includes('--version')) console.log(VERSION);
  else if (a.includes('--einrichten')) einrichten().then(() => process.exit(process.exitCode || 0), (e) => { console.error('Einrichtung abgebrochen:', e.message); process.exit(1); });
  else if (a.includes('--suchen')) suchenUndZeigen().then(() => process.exit(0));
  else betrieb(a.includes('--einmal'));
}
