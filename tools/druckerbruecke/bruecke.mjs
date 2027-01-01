#!/usr/bin/env node
/**
 * LayerForm-Druckerbrücke
 * Läuft auf einem Rechner im Werkstatt-Netz, fragt die Drucker ab und meldet Status, Kamerabilder
 * und den Filamentbestand aus dem Bambu-Filamentmanager ans CRM. Nach einem Druck zieht sie dort das Gewicht ab.
 *
 *  Bambu Lab (P1S, P1P, A1, X1):  lokale Druckerverbindung (MQTT, Port 8883, nur lesend) + Kamera (Port 6000)
 *  Klipper/Moonraker (Snapmaker U1 u. a.):  HTTP-Schnittstelle von Moonraker, vier Werkzeugköpfe mit RFID-Filament,
 *                                           Kamera (U1: camera.start_monitor + monitor.jpg). Ohne IP wird der U1 im Netz gesucht.
 *  Bambu-Filamentmanager:  Das CRM ist mit dem Bambu-Konto verbunden, Cloudflare sperrt aber Anfragen vom Webserver.
 *                          Die Brücke stellt diese Anfragen deshalb aus dem Heimnetz (Schlüssel und Aufträge kommen vom CRM).
 *
 *  Start:  node bruecke.mjs              dauerhaft (systemd-Dienst)
 *          node bruecke.mjs --einmal     einmal abfragen und anzeigen, nichts senden
 *  Aktualisiert sich selbst von https://www.layer-form.de/werkstatt-bruecke/ (stündlich geprüft, mit Prüfsumme).
 */
import fs from 'node:fs';
import tls from 'node:tls';
import net from 'node:net';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import mqtt from 'mqtt';

const VERSION = '2.4.4';
const EINMAL = process.argv.includes('--einmal');
const DIR = new URL('./', import.meta.url);
const CONFIG = new URL('./config.json', DIR);
const cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
const CRM = String(cfg.crm || 'https://www.layer-form.de').replace(/\/+$/, '');
const BAMBU_API = process.env.LF_BAMBU_API || 'https://api.bambulab.com';
const log = (...a) => console.log(new Date().toLocaleTimeString('de-DE'), ...a);
const mitTimeout = (p, ms, was) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${was}: keine Antwort nach ${ms / 1000} s`)), ms))]);
const istObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function verschmelzen(ziel, quelle) {
  for (const [k, v] of Object.entries(quelle)) ziel[k] = istObj(v) && istObj(ziel[k]) ? verschmelzen(ziel[k], v) : v;
  return ziel;
}
const hex6 = (v) => (/^[0-9a-f]{6}/i.test(String(v || '').replace('#', '')) ? '#' + String(v).replace('#', '').slice(0, 6).toUpperCase() : '');
const slotName = (ams, fach) => (Number(ams) >= 254 ? 'Ext' : `${String.fromCharCode(65 + Number(ams))}${Number(fach) + 1}`);

/* ---------------- Bambu-Cloud (für das CRM, aus dem Heimnetz) ---------------- */
const KOPF = { 'User-Agent': 'bambu_network_agent/01.09.05.01', 'X-BBL-Client-Name': 'OrcaSlicer', 'X-BBL-Client-Type': 'slicer', 'X-BBL-Client-Version': '01.09.05.51', 'X-BBL-Language': 'de-DE', Accept: 'application/json', 'Content-Type': 'application/json' };
const FIL = '/v1/design-user-service/my/filament/v2';
let bambuToken = null; // kommt mit jeder Antwort vom CRM, wird nicht gespeichert
async function bambu(methode, body) {
  const r = await fetch(BAMBU_API + FIL, { method: methode, headers: { ...KOPF, Authorization: `Bearer ${bambuToken}` }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  const text = await r.text(); let j = {}; try { j = text ? JSON.parse(text) : {}; } catch { j = {}; }
  if (!r.ok) { const e = new Error(r.status === 403 && /cloudflare/i.test(text) ? 'Bambu-Cloud sperrt auch das Heimnetz (403, Cloudflare)' : `Bambu-Cloud antwortet ${r.status}${j.message ? `: ${String(j.message).slice(0, 120)}` : ''}`); e.status = r.status; throw e; }
  return j;
}
async function filamentHolen() {
  const j = await bambu('GET');
  return Array.isArray(j.hits) ? j.hits : Array.isArray(j.data) ? j.data : [];
}
/** Auftrag vom CRM: eine Spule anlegen (POST) oder ändern (PUT). Nur diese eine Adresse ist erlaubt. */
async function auftragAusfuehren(a) {
  if (!['PUT', 'POST'].includes(a.methode) || !a.body || typeof a.body !== 'object') return { id: a.id, ok: false, status: 0, text: 'Ungültiger Auftrag' };
  try { await bambu(a.methode, a.body); return { id: a.id, ok: true, status: 200 }; }
  catch (e) { return { id: a.id, ok: false, status: e.status || 0, text: e.message }; }
}

/* ---------------- Bambu Lab (lokal) ---------------- */
const BAMBU_ZUSTAND = { IDLE: 'frei', PREPARE: 'vorbereitung', SLICING: 'vorbereitung', INIT: 'vorbereitung', RUNNING: 'druckt', PAUSE: 'pause', FINISH: 'fertig', FAILED: 'fehler' };
/* ---------- Druckdateien: laden, auf den Drucker bringen ---------- */
const MAX_DATEI = 300 * 1024 * 1024;
async function dateiLaden(url) {
  if (!/^https:\/\/[\w.-]+\.blob\.vercel-storage\.com\//.test(String(url)) && !(process.env.LF_TEST_DATEIEN && String(url).startsWith(process.env.LF_TEST_DATEIEN))) throw new Error('Unzulässige Dateiquelle');
  const r = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!r.ok) throw new Error(`Datei nicht abrufbar (HTTP ${r.status})`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (!buf.length || buf.length > MAX_DATEI) throw new Error('Datei leer oder zu groß');
  return buf;
}
const sicherName = (n, endung) => (String(n || 'druck').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').replace(/^[_.]+/, '').slice(0, 60) || 'druck') + endung;

/** Minimaler FTPS-Client (implizites TLS, Port 990) für die SD-Karte der Bambu-Drucker. Datenkanal mit TLS-Sitzungswiederverwendung. */
async function ftpsHochladen({ host, pass, name, buf, port = 990 }) {
  const ctrl = tls.connect({ host, port, rejectUnauthorized: false, timeout: 20000 });
  let puffer = ''; const wartend = [];
  const fertig = new Promise((ok, err) => { ctrl.once('secureConnect', ok); ctrl.once('error', err); ctrl.once('timeout', () => err(new Error('FTP-Zeitüberschreitung'))); });
  ctrl.on('data', (d) => {
    puffer += d.toString('latin1');
    let m;
    while ((m = /^(\d{3})([ -])(.*)\r?\n/m.exec(puffer))) {
      const zeile = m[0]; const idx = puffer.indexOf(zeile);
      if (m[2] === '-') { const ende = new RegExp(`^${m[1]} .*\\r?\\n`, 'm').exec(puffer.slice(idx + zeile.length)); if (!ende) break; const bis = idx + zeile.length + ende.index + ende[0].length; puffer = puffer.slice(bis); wartend.shift()?.({ code: Number(m[1]), text: ende[0].trim() }); continue; }
      puffer = puffer.slice(idx + zeile.length); wartend.shift()?.({ code: Number(m[1]), text: m[3].trim() });
    }
  });
  const antwort = () => new Promise((ok, err) => { wartend.push(ok); setTimeout(() => err(new Error('FTP antwortet nicht')), 30000); });
  const befehl = async (c, erwartet) => { const a = antwort(); ctrl.write(c + '\r\n'); const r = await a; if (erwartet && !erwartet.includes(Math.floor(r.code / 100))) throw new Error(`FTP ${c.split(' ')[0]}: ${r.code} ${r.text}`); return r; };
  try {
    const begruessung = antwort(); await fertig; await begruessung;
    await befehl('USER bblp', [2, 3]); await befehl(`PASS ${pass}`, [2]);
    await befehl('PBSZ 0', [2]); await befehl('PROT P', [2]); await befehl('TYPE I', [2]);
    const pasv = await befehl('PASV', [2]);
    const z = /(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/.exec(pasv.text); if (!z) throw new Error('FTP PASV unverständlich');
    const dport = Number(z[5]) * 256 + Number(z[6]);
    const daten = tls.connect({ host, port: dport, rejectUnauthorized: false, session: ctrl.getSession(), timeout: 60000 });
    await new Promise((ok, err) => { daten.once('secureConnect', ok); daten.once('error', err); daten.once('timeout', () => err(new Error('FTP-Datenkanal Zeitüberschreitung'))); });
    const start = antwort(); ctrl.write(`STOR ${name}\r\n`);
    const s = await start; if (![1, 2].includes(Math.floor(s.code / 100))) { daten.destroy(); throw new Error(`FTP STOR: ${s.code} ${s.text}`); }
    const ende = s.code >= 200 ? Promise.resolve(s) : antwort();
    await new Promise((ok, err) => { daten.once('error', err); daten.end(buf, ok); });
    await new Promise((ok) => { daten.once('close', ok); setTimeout(ok, 5000); });
    const e = await ende; if (Math.floor(e.code / 100) !== 2) throw new Error(`FTP Übertragung: ${e.code} ${e.text}`);
    try { await befehl('QUIT'); } catch { /* egal */ }
  } finally { ctrl.destroy(); }
}

class Bambu {
  constructor(d) { this.d = d; this.stand = {}; this.letzte = 0; this.verbunden = false; this.verbinden(); }
  verbinden() {
    const { ip, seriennummer, zugangscode } = this.d;
    this.client = mqtt.connect(`mqtts://${ip}:8883`, {
      username: 'bblp', password: String(zugangscode), rejectUnauthorized: false, reconnectPeriod: 10000, connectTimeout: 15000, keepalive: 30,
      clientId: 'lf-bruecke-' + Math.random().toString(16).slice(2, 10),
    });
    this.client.on('connect', () => { this.verbunden = true; log(`${this.d.id}: verbunden`); this.client.subscribe(`device/${seriennummer}/report`); this.allesAnfordern(); });
    this.client.on('message', (_t, buf) => { try {
      const j = JSON.parse(buf.toString());
      for (const teil of [j.print, j.system]) if (teil?.sequence_id && this.warten?.has(String(teil.sequence_id))) { this.warten.get(String(teil.sequence_id))(teil); this.warten.delete(String(teil.sequence_id)); }
      if (j.print) { verschmelzen(this.stand, j.print); this.letzte = Date.now(); }
    } catch { /* ignorieren */ } });
    this.client.on('close', () => { if (this.verbunden) log(`${this.d.id}: Verbindung getrennt`); this.verbunden = false; });
    this.client.on('error', (e) => log(`${this.d.id}: ${e.message}`));
    setInterval(() => this.allesAnfordern(), 5 * 60_000).unref();
  }
  allesAnfordern() {
    if (this.verbunden) this.client.publish(`device/${this.d.seriennummer}/request`, JSON.stringify({ pushing: { sequence_id: '0', command: 'pushall', version: 1, push_target: 1 } }));
  }
  status() {
    const p = this.stand; const online = this.verbunden && Date.now() - this.letzte < 120_000;
    const ams = []; const units = p.ams?.ams || []; const aktiv = p.ams?.tray_now != null ? String(p.ams.tray_now) : '';
    for (const u of units) for (const t of u.tray || []) {
      const nr = Number(u.id) * 4 + Number(t.id);
      const uuid = String(t.tray_uuid || '').replace(/^0+$/, '');
      ams.push({ slot: slotName(u.id, t.id), typ: t.tray_type || '', farbe: t.tray_color ? hex6(t.tray_color) : '', rest: Number(t.remain) >= 0 && t.tray_type ? Number(t.remain) : null, aktiv: aktiv === String(nr), name: t.tray_sub_brands || '', uuid });
    }
    if (p.vt_tray?.tray_type) ams.push({ slot: 'Ext', typ: p.vt_tray.tray_type, farbe: p.vt_tray.tray_color ? hex6(p.vt_tray.tray_color) : '', rest: null, aktiv: aktiv === '254', name: p.vt_tray.tray_sub_brands || '' });
    const fehlerCode = Number(p.print_error) || 0;
    return {
      id: this.d.id, name: this.d.id, modell: this.d.modell || 'Bambu Lab P1S', online, seriennummer: this.d.seriennummer,
      zustand: online ? (BAMBU_ZUSTAND[p.gcode_state] || 'frei') : 'offline',
      fortschritt: p.mc_percent != null ? Number(p.mc_percent) : null, restMin: p.mc_remaining_time != null ? Number(p.mc_remaining_time) : null,
      datei: p.subtask_name || p.gcode_file || '', schicht: p.layer_num != null ? Number(p.layer_num) : null, schichten: p.total_layer_num != null ? Number(p.total_layer_num) : null,
      duese: p.nozzle_temper != null ? Number(p.nozzle_temper) : null, bett: p.bed_temper != null ? Number(p.bed_temper) : null,
      fehler: fehlerCode ? `Druckerfehler ${fehlerCode.toString(16).toUpperCase()}` : (Array.isArray(p.hms) && p.hms.length ? `${p.hms.length} Hinweis(e) am Drucker (HMS)` : ''),
      ams, kamera: this.d.kamera !== false,
      licht: Array.isArray(p.lights_report) ? (p.lights_report.find((l) => l.node === 'chamber_light')?.mode === 'on') : null,
      tempo: p.spd_lvl != null ? Number(p.spd_lvl) : null, tempoProzent: p.spd_mag != null ? Number(p.spd_mag) : null,
      luefter: p.cooling_fan_speed != null ? Math.round(Number(p.cooling_fan_speed) / 15 * 100) : null,
      steuerung: ['pause', 'fortsetzen', 'abbrechen', 'licht', 'tempo', 'drucken'],
    };
  }
  /** Steuerbefehl über MQTT. Antwortet der Drucker nicht, wird am Zustand geprüft, ob es geklappt hat. */
  async befehl(b) {
    if (!this.verbunden) throw new Error('Drucker nicht verbunden');
    if (b.befehl === 'drucken') return this.drucken(b.wert || {});
    Bambu.seq = ((Bambu.seq || Date.now() % 1e8) + 1) % 1e9; const seq = String(Bambu.seq); let nachricht; let erwartet = null;
    if (b.befehl === 'pause') { nachricht = { print: { sequence_id: seq, command: 'pause', param: '' } }; erwartet = ['PAUSE']; }
    else if (b.befehl === 'fortsetzen') { nachricht = { print: { sequence_id: seq, command: 'resume', param: '' } }; erwartet = ['RUNNING', 'PREPARE']; }
    else if (b.befehl === 'abbrechen') { nachricht = { print: { sequence_id: seq, command: 'stop', param: '' } }; erwartet = ['IDLE', 'FAILED', 'FINISH']; }
    else if (b.befehl === 'licht') nachricht = { system: { sequence_id: seq, command: 'ledctrl', led_node: 'chamber_light', led_mode: b.wert ? 'on' : 'off', led_on_time: 500, led_off_time: 500, loop_times: 0, interval_time: 0 } };
    else if (b.befehl === 'tempo') { const st = Math.min(4, Math.max(1, Math.round(Number(b.wert) || 2))); nachricht = { print: { sequence_id: seq, command: 'print_speed', param: String(st) } }; }
    else throw new Error('Unbekannter Befehl');
    this.warten = this.warten || new Map();
    const antwort = new Promise((ok) => { this.warten.set(seq, ok); setTimeout(() => { this.warten.delete(seq); ok(null); }, 6000); });
    this.client.publish(`device/${this.d.seriennummer}/request`, JSON.stringify(nachricht));
    const a = await antwort;
    if (a && a.result && String(a.result).toLowerCase() !== 'success') throw new Error(`Drucker lehnt ab${a.reason ? `: ${a.reason}` : ''}`);
    // Ohne Antwort am Zustand prüfen, ob der Befehl angekommen ist
    const passt = () => (b.befehl === 'licht' ? (this.stand.lights_report || []).some((l) => l.node === 'chamber_light' && (l.mode === 'on') === Boolean(b.wert))
      : b.befehl === 'tempo' ? Number(this.stand.spd_lvl) === Math.min(4, Math.max(1, Math.round(Number(b.wert) || 2)))
      : erwartet.includes(this.stand.gcode_state));
    if (!a && !passt()) {
      this.allesAnfordern(); await new Promise((ok) => setTimeout(ok, 2500));
      if (!passt()) throw new Error('Der Drucker hat nicht reagiert. Bei neuerer Bambu-Firmware braucht die Steuerung im Heimnetz den LAN-Modus mit Entwicklermodus.');
    }
    if (b.befehl === 'licht' || b.befehl === 'tempo') this.allesAnfordern();
    return a ? 'bestätigt' : 'ausgeführt';
  }
  /** Datei aus dem CRM holen, per FTPS auf die SD-Karte legen und starten. Danach, falls gewünscht, Teile überspringen. */
  async drucken(w) {
    const z = this.stand.gcode_state;
    if (['RUNNING', 'PREPARE', 'PAUSE', 'SLICING'].includes(z)) throw new Error('Der Drucker druckt gerade');
    const name = sicherName(w.name, '.gcode.3mf');
    const buf = await dateiLaden(w.url);
    log(`${this.d.id}: lade ${name} hoch (${Math.round(buf.length / 1024)} KB)`);
    try { await ftpsHochladen({ host: this.d.ip, pass: String(this.d.zugangscode), name, buf }); }
    catch (e) { throw new Error(`Hochladen auf den Drucker fehlgeschlagen: ${e.message}`); }
    Bambu.seq = ((Bambu.seq || Date.now() % 1e8) + 1) % 1e9;
    const platte = Math.max(1, Math.round(Number(w.platte) || 1));
    const mapping = Array.isArray(w.amsMapping) && w.amsMapping.length ? w.amsMapping.map((n) => Math.round(Number(n))) : null;
    const nachricht = { print: {
      sequence_id: String(Bambu.seq), command: 'project_file', param: `Metadata/plate_${platte}.gcode`, url: `file:///sdcard/${name}`, md5: '',
      project_id: '0', profile_id: '0', task_id: '0', subtask_id: '0', subtask_name: String(w.titel || name.replace(/\.gcode\.3mf$/, '')).slice(0, 80),
      timelapse: false, bed_type: 'auto', bed_leveling: true, bed_levelling: true, flow_cali: false, vibration_cali: false, layer_inspect: false,
      use_ams: Boolean(mapping && mapping.some((n) => n >= 0 && n < 254)), ams_mapping: mapping || [0],
    } };
    this.client.publish(`device/${this.d.seriennummer}/request`, JSON.stringify(nachricht));
    // Start abwarten (Drucker meldet PREPARE/RUNNING)
    const bis = Date.now() + 45_000;
    while (Date.now() < bis) {
      await new Promise((ok) => setTimeout(ok, 2000)); this.allesAnfordern();
      if (['PREPARE', 'RUNNING', 'SLICING'].includes(this.stand.gcode_state)) break;
      if (this.stand.gcode_state === 'FAILED' && Number(this.stand.print_error)) throw new Error(`Drucker meldet Fehler ${Number(this.stand.print_error).toString(16).toUpperCase()}`);
    }
    if (!['PREPARE', 'RUNNING', 'SLICING'].includes(this.stand.gcode_state)) throw new Error('Der Drucker hat den Druck nicht gestartet. Bei neuerer Bambu-Firmware braucht das den LAN-Modus mit Entwicklermodus.');
    const skip = (Array.isArray(w.skip) ? w.skip : []).map(Number).filter((n) => Number.isFinite(n));
    if (skip.length) this.ueberspringen(skip).catch((e) => log(`${this.d.id}: Teile überspringen fehlgeschlagen: ${e.message}`));
    return skip.length ? `gestartet, ${skip.length} Teil(e) werden übersprungen` : 'gestartet';
  }
  /** Fertige Teile beim Nachdruck auslassen (Bambu „Objekte überspringen“). Wird gesendet, sobald der Druck läuft. */
  async ueberspringen(ids) {
    const bis = Date.now() + 20 * 60_000;
    while (Date.now() < bis && this.stand.gcode_state !== 'RUNNING') { await new Promise((ok) => setTimeout(ok, 3000)); if (Date.now() % 30000 < 3000) this.allesAnfordern(); if (['IDLE', 'FAILED', 'FINISH'].includes(this.stand.gcode_state)) return; }
    for (let versuch = 0; versuch < 3; versuch++) {
      Bambu.seq = ((Bambu.seq || Date.now() % 1e8) + 1) % 1e9;
      this.client.publish(`device/${this.d.seriennummer}/request`, JSON.stringify({ print: { sequence_id: String(Bambu.seq), command: 'skip_objects', obj_list: ids } }));
      await new Promise((ok) => setTimeout(ok, 4000)); this.allesAnfordern(); await new Promise((ok) => setTimeout(ok, 1500));
      const gesehen = (this.stand.s_obj || []).map(Number);
      if (!this.stand.s_obj || ids.every((i) => gesehen.includes(i))) { log(`${this.d.id}: ${ids.length} Teil(e) übersprungen`); return; }
    }
    log(`${this.d.id}: Überspringen nicht bestätigt`);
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

/* ---------------- Klipper / Moonraker (Snapmaker U1) ---------------- */
const MR_ZUSTAND = { standby: 'frei', printing: 'druckt', paused: 'pause', complete: 'fertig', error: 'fehler', cancelled: 'frei' };
const EXTRUDER = ['extruder', 'extruder1', 'extruder2', 'extruder3'];
/** Farbe aus den RFID-Daten des U1: Zahl (RGB) oder Text ("FF00AE42" mit Alpha, "00AE42", "#00AE42", "0x00AE42"). */
function farbeAus(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'number' && Number.isFinite(v)) return '#' + (v & 0xffffff).toString(16).padStart(6, '0').toUpperCase();
  let t = String(v).trim().replace(/^#|^0x/i, '');
  if (/^\d+$/.test(t) && t.length > 8) return farbeAus(Number(t));
  if (/^[0-9a-f]{8}$/i.test(t)) t = t.slice(2);
  return /^[0-9a-f]{6}$/i.test(t) ? '#' + t.toUpperCase() : '';
}
const leerTyp = (t) => !t || /^(none|null|unknown|-)$/i.test(String(t).trim());
/** Minimaler Websocket-Aufruf (JSON-RPC an Moonraker), ohne Zusatzpaket. */
function wsAufruf(basis, methode, params) {
  return new Promise((ok, fehl) => {
    const u = new URL(basis); const port = Number(u.port) || 80;
    const sock = net.createConnection({ host: u.hostname, port }); let puffer = Buffer.alloc(0); let offen = false;
    const ende = (e) => { clearTimeout(t); sock.destroy(); e ? fehl(e) : ok(); };
    const t = setTimeout(() => ende(new Error('Websocket: keine Antwort')), 5000);
    sock.on('error', (e) => ende(e));
    sock.on('connect', () => sock.write(`GET /websocket HTTP/1.1\r\nHost: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`));
    sock.on('data', (d) => {
      puffer = Buffer.concat([puffer, d]);
      if (!offen) {
        const i = puffer.indexOf('\r\n\r\n'); if (i < 0) return;
        if (!/^HTTP\/1\.1 101/.test(puffer.subarray(0, i).toString())) return ende(new Error('Websocket abgelehnt'));
        offen = true; puffer = puffer.subarray(i + 4);
        const msg = Buffer.from(JSON.stringify({ jsonrpc: '2.0', method: methode, params, id: 1 }));
        const maske = crypto.randomBytes(4);
        const kopf = msg.length < 126 ? Buffer.from([0x81, 0x80 | msg.length]) : Buffer.concat([Buffer.from([0x81, 0x80 | 126]), Buffer.from([msg.length >> 8, msg.length & 255])]);
        sock.write(Buffer.concat([kopf, maske, Buffer.from(msg.map((b, j) => b ^ maske[j % 4]))]));
      }
      // Antwort mit id 1 abwarten (Benachrichtigungen dazwischen ignorieren)
      if (/"id"\s*:\s*1[,}]/.test(puffer.toString('latin1'))) {
        const fehler = /"error"\s*:\s*\{[^}]*"message"\s*:\s*"([^"]*)"/.exec(puffer.toString('latin1'));
        ende(fehler ? new Error(`${methode}: ${fehler[1]}`) : null);
      }
    });
  });
}
const istJpeg = (b) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9;

/** Moonraker hört standardmäßig auf Port 7125. Ohne Portangabe wird zuerst 7125, dann Port 80 (Weboberfläche) probiert. */
function moonrakerKandidaten(url) {
  const u = String(url || '').trim().replace(/\/+$/, ''); if (!u) return [];
  const mitSchema = /^https?:\/\//i.test(u) ? u : 'http://' + u;
  return /^https?:\/\/[^/]+:\d+$/i.test(mitSchema) ? [mitSchema] : [mitSchema + ':7125', mitSchema];
}
/** Klipper: LED (color_data) oder Schaltausgang (value) an? */
function lichtAn(o) {
  if (!o) return null;
  if (Array.isArray(o.color_data)) return o.color_data.some((c) => Array.isArray(c) && c.some((x) => Number(x) > 0.01));
  if (o.value != null) return Number(o.value) > 0.01;
  return null;
}
class Moonraker {
  constructor(d) { this.d = d; this.letzterStatus = null; this.meta = {}; this.u1 = false; this.setzeUrl(d.url || ''); }
  setzeUrl(url) { this.kandidaten = moonrakerKandidaten(url); this.kIdx = 0; this.basis = this.kandidaten[0] || ''; this.objekte = null; this.kameraUrl = null; this.offlineSeit = 0; this.u1Kamera = null; this.geweckt = 0; this.fehlerGemeldet = false; }
  async holen(pfad, art = 'json') {
    const r = await fetch(this.basis + pfad, { headers: this.d.apiKey ? { 'X-Api-Key': this.d.apiKey } : {}, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return art === 'json' ? r.json() : Buffer.from(await r.arrayBuffer());
  }
  async objekteLaden() {
    const liste = (await this.holen('/printer/objects/list')).result?.objects || [];
    this.u1 = liste.includes('filament_detect');
    const gewuenscht = ['print_stats', 'virtual_sdcard', 'display_status', 'heater_bed', 'toolhead', 'gcode_move', ...EXTRUDER, 'filament_detect', ...[0, 1, 2, 3].map((i) => `filament_motion_sensor e${i}_filament`)];
    this.objekte = gewuenscht.filter((o) => liste.includes(o));
    if (!this.objekte.length) this.objekte = ['print_stats', 'virtual_sdcard', 'extruder', 'heater_bed'];
    // Bauteillüfter und Beleuchtung, soweit der Drucker sie hat
    if (liste.includes('fan')) this.objekte.push('fan');
    const lichtTest = /light|licht|lamp|cavity|chamber|beleucht|case|led/i;
    this.licht = liste.filter((o) => /^(led|neopixel|dotstar|pca9533|pca9632) /.test(o) && lichtTest.test(o)).concat(liste.filter((o) => /^output_pin /.test(o) && /light|licht|lamp|cavity|chamber|beleucht|case_led|led/i.test(o)))[0] || null;
    if (this.licht) this.objekte.push(this.licht);
  }
  faecher(st) {
    if (!this.u1 && !st.extruder1) return [];
    const info = Array.isArray(st.filament_detect?.info) ? st.filament_detect.info : [];
    const aktivName = st.toolhead?.extruder || 'extruder';
    return EXTRUDER.map((ex, i) => {
      if (!st[ex] && !info[i]) return null;
      const f = info[i] || {}; const sensor = st[`filament_motion_sensor e${i}_filament`];
      const vorhanden = !leerTyp(f.MAIN_TYPE) || sensor?.filament_detected === true;
      const typ = !leerTyp(f.MAIN_TYPE) ? String(f.MAIN_TYPE).trim() : vorhanden ? 'unbekannt' : '';
      const name = [f.VENDOR || f.MANUFACTURER, leerTyp(f.SUB_TYPE) ? '' : f.SUB_TYPE].filter((x) => x && !leerTyp(x)).join(' ');
      return { slot: `T${i + 1}`, typ, farbe: farbeAus(f.RGB_1 ?? f.ARGB_COLOR), rest: null, aktiv: aktivName === ex, name, uuid: f.CARD_UID || f.UID || undefined,
        duese: st[ex]?.temperature ?? null, rfid: !leerTyp(f.MAIN_TYPE) };
    }).filter(Boolean);
  }
  async aktualisieren() {
    if (!this.basis) { this.offline(new Error('keine Adresse')); return; }
    try {
      if (!this.objekte) await this.objekteLaden();
      const q = this.objekte.map((o) => encodeURIComponent(o)).join('&');
      const j = await this.holen('/printer/objects/query?' + q);
      const st = j.result?.status || {}; const ps = st.print_stats || {};
      let restMin = null;
      const prog = Number(st.virtual_sdcard?.progress ?? st.display_status?.progress ?? 0);
      if (ps.filename && ['printing', 'paused'].includes(ps.state)) {
        if (!(ps.filename in this.meta)) { try { this.meta[ps.filename] = (await this.holen('/server/files/metadata?filename=' + encodeURIComponent(ps.filename))).result || {}; } catch { this.meta[ps.filename] = {}; } }
        const est = Number(this.meta[ps.filename].estimated_time) || 0; const dauerBisher = Number(ps.print_duration) || 0;
        restMin = est ? Math.max(0, Math.round((est - dauerBisher) / 60)) : prog > 0.02 ? Math.round((dauerBisher / prog - dauerBisher) / 60) : null;
      }
      const ams = this.faecher(st);
      const aktiv = ams.find((a) => a.aktiv);
      this.letzterStatus = {
        id: this.d.id, name: this.d.id, modell: this.d.modell || (this.u1 ? 'Snapmaker U1' : 'Klipper'), online: true,
        zustand: MR_ZUSTAND[ps.state] || 'frei', fortschritt: Math.round(prog * 1000) / 10, restMin,
        datei: ps.filename || '', schicht: ps.info?.current_layer ?? null, schichten: ps.info?.total_layer ?? null,
        duese: aktiv?.duese ?? st.extruder?.temperature ?? null, bett: st.heater_bed?.temperature ?? null,
        fehler: ps.state === 'error' ? String(ps.message || 'Fehler am Drucker').slice(0, 200) : '',
        ams: ams.map(({ duese, rfid, ...a }) => a), kamera: this.d.kamera !== false,
        tempoProzent: st.gcode_move?.speed_factor != null ? Math.round(Number(st.gcode_move.speed_factor) * 100) : null,
        gewicht: ps.filename && this.meta[ps.filename] ? Number(this.meta[ps.filename].filament_weight_total) || null : null,
        gewichte: ps.filename && Array.isArray(this.meta[ps.filename]?.filament_weights) ? this.meta[ps.filename].filament_weights.map(Number) : null,
        luefter: st.fan?.speed != null ? Math.round(Number(st.fan.speed) * 100) : null,
        licht: this.licht ? lichtAn(st[this.licht]) : null,
        steuerung: ['pause', 'fortsetzen', 'abbrechen', 'tempo', 'drucken', ...(this.licht ? ['licht'] : [])],
      };
      this.offlineSeit = 0;
    } catch (e) { this.offline(e); return; }
    this.fehlerGemeldet = false;
  }
  offline(e) {
    this.objekte = null; if (!this.offlineSeit) this.offlineSeit = Date.now();
    const versucht = this.kandidaten?.length > 1 ? this.kandidaten.map((k) => k.replace(/^https?:\/\//, '')).join(' und ') : this.basis.replace(/^https?:\/\//, '');
    const grund = /401|403/.test(String(e.message)) ? 'der Drucker verlangt eine Anmeldung (API-Schlüssel)' : e.message;
    this.letzterStatus = { id: this.d.id, name: this.d.id, modell: this.d.modell || 'Snapmaker U1', online: false, zustand: 'offline', fehler: this.basis ? `Nicht erreichbar unter ${versucht} (${grund})` : 'Keine Adresse, wird im Netz gesucht', ams: [], kamera: false };
    // Nächsten Port probieren (7125 ↔ 80)
    if (this.kandidaten?.length > 1) { this.kIdx = (this.kIdx + 1) % this.kandidaten.length; this.basis = this.kandidaten[this.kIdx]; this.kameraUrl = null; this.u1Kamera = null; }
    if (!this.fehlerGemeldet) { log(`${this.d.id}: ${e.message}`); this.fehlerGemeldet = true; }
  }
  status() { return this.letzterStatus || { id: this.d.id, name: this.d.id, online: false, zustand: 'offline', ams: [] }; }
  async post(pfad) {
    const r = await fetch(this.basis + pfad, { method: 'POST', headers: this.d.apiKey ? { 'X-Api-Key': this.d.apiKey } : {}, signal: AbortSignal.timeout(15000) });
    if (!r.ok) { let t = ''; try { t = (await r.json())?.error?.message || ''; } catch { /* egal */ } throw new Error(`Drucker antwortet ${r.status}${t ? `: ${t}` : ''}`); }
  }
  async befehl(b) {
    if (!this.basis) throw new Error('Keine Adresse');
    if (b.befehl === 'drucken') return this.drucken(b.wert || {});
    if (b.befehl === 'licht') {
      if (!this.licht) throw new Error('Dieser Drucker hat keine steuerbare Beleuchtung');
      const [art, ...rest] = this.licht.split(' '); const name = rest.join(' ');
      const v = b.wert ? 1 : 0;
      const g = art === 'output_pin' ? `SET_PIN PIN=${name} VALUE=${v}` : /cavity/i.test(name) ? `SET_LED LED=${name} WHITE=${v}` : `SET_LED LED=${name} RED=${v} GREEN=${v} BLUE=${v} WHITE=${v}`;
      await this.post('/printer/gcode/script?script=' + encodeURIComponent(g)); return 'ausgeführt';
    }
    if (b.befehl === 'pause') await this.post('/printer/print/pause');
    else if (b.befehl === 'fortsetzen') await this.post('/printer/print/resume');
    else if (b.befehl === 'abbrechen') await this.post('/printer/print/cancel');
    else if (b.befehl === 'tempo') { const pct = { 1: 50, 2: 100, 3: 124, 4: 166 }[Math.min(4, Math.max(1, Math.round(Number(b.wert) || 2)))]; await this.post('/printer/gcode/script?script=' + encodeURIComponent(`M220 S${pct}`)); }
    else throw new Error('Wird von diesem Drucker nicht unterstützt');
    return 'ausgeführt';
  }
  /** G-Code hochladen und sofort starten; beim Nachdruck fertige Teile per EXCLUDE_OBJECT auslassen. */
  async drucken(w) {
    const z = this.letzterStatus?.zustand;
    if (['druckt', 'pause'].includes(z)) throw new Error('Der Drucker druckt gerade');
    const name = sicherName(w.name, '.gcode');
    const buf = await dateiLaden(w.url);
    log(`${this.d.id}: lade ${name} hoch (${Math.round(buf.length / 1024)} KB)`);
    const fd = new FormData(); fd.append('root', 'gcodes'); fd.append('print', 'true'); fd.append('file', new Blob([buf]), name);
    const r = await fetch(this.basis + '/server/files/upload', { method: 'POST', body: fd, headers: this.d.apiKey ? { 'X-Api-Key': this.d.apiKey } : {}, signal: AbortSignal.timeout(180_000) });
    if (!r.ok) { let t = ''; try { t = (await r.json())?.error?.message || ''; } catch { /* egal */ } throw new Error(`Hochladen fehlgeschlagen (${r.status}${t ? `: ${t}` : ''})`); }
    const skip = (Array.isArray(w.skip) ? w.skip : []).map(String).filter((n) => /^[\w.\-]{1,120}$/.test(n));
    if (skip.length) this.ueberspringen(skip).catch((e) => log(`${this.d.id}: Teile überspringen fehlgeschlagen: ${e.message}`));
    return skip.length ? `gestartet, ${skip.length} Teil(e) werden übersprungen` : 'gestartet';
  }
  async ueberspringen(namen) {
    const bis = Date.now() + 20 * 60_000;
    while (Date.now() < bis) {
      await new Promise((ok) => setTimeout(ok, 3000));
      let ex; try { ex = (await this.holen('/printer/objects/query?exclude_object&print_stats')).result?.status; } catch { continue; }
      if (['complete', 'cancelled', 'error', 'standby'].includes(ex?.print_stats?.state) && Date.now() > bis - 19 * 60_000) return;
      const bekannt = (ex?.exclude_object?.objects || []).map((o) => String(o.name));
      if (!bekannt.length) continue;
      for (const n of namen) { const echt = bekannt.find((b) => b.toLowerCase() === n.toLowerCase()); if (echt) await this.post('/printer/gcode/script?script=' + encodeURIComponent(`EXCLUDE_OBJECT NAME=${echt}`)); }
      log(`${this.d.id}: ${namen.length} Teil(e) übersprungen`); return;
    }
  }
  async u1Bild() {
    // Der U1 schreibt camera/monitor.jpg nur, solange jemand zuschaut: alle 20 s wecken
    const frisch = Date.now() - this.geweckt > 20_000;
    if (frisch) { try { await wsAufruf(this.basis, 'camera.start_monitor', { domain: 'lan', interval: 0 }); this.geweckt = Date.now(); } catch (e) { if (!this.weckFehler) log(`${this.d.id} Kamera wecken: ${e.message}`); this.weckFehler = true; } }
    if (this.geweckt === 0) throw new Error('Kamera lässt sich nicht wecken');
    if (frisch) await new Promise((ok) => setTimeout(ok, 1200));
    for (let i = 0; i < 4; i++) {
      const b = await this.holen(`/server/files/camera/monitor.jpg?t=${Date.now()}`, 'bin');
      if (istJpeg(b)) { this.weckFehler = false; return b; }
      await new Promise((ok) => setTimeout(ok, 300));
    }
    throw new Error('Kamerabild unvollständig');
  }
  async kamerabild() {
    // U1: eigene Kamera über monitor.jpg; andere Klipper-Drucker: Webcam aus Moonraker
    if (this.u1 && this.u1Kamera !== false) {
      try { const bild = await this.u1Bild(); this.u1Kamera = true; return bild; }
      catch (e) { if (this.u1Kamera === true) throw e; this.u1Kamera = false; log(`${this.d.id}: U1-Kamera nicht erreichbar (${e.message}), versuche Webcam`); }
    }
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

/* ---------------- Snapmaker im Netz finden (ohne IP in der config.json) ---------------- */
async function moonrakerPruefen(url) {
  try {
    const r = await fetch(url + '/server/info', { signal: AbortSignal.timeout(1500) });
    if (!r.ok) return null; const j = await r.json(); if (!j?.result?.klippy_state && !j?.result?.moonraker_version) return null;
    let u1 = false; try { const o = await (await fetch(url + '/printer/objects/list', { signal: AbortSignal.timeout(2000) })).json(); u1 = (o?.result?.objects || []).includes('filament_detect'); } catch { /* egal */ }
    return { url, u1 };
  } catch { return null; }
}
async function moonrakerSuchen() {
  const netze = new Set();
  for (const liste of Object.values(os.networkInterfaces())) for (const a of liste || []) {
    if (a.family !== 'IPv4' && a.family !== 4) continue; if (a.internal) continue;
    if (!/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) continue;
    netze.add(a.address.split('.').slice(0, 3).join('.'));
  }
  for (const n of String(process.env.LF_SUCHNETZE || '').split(',').filter(Boolean)) netze.add(n.trim()); // für Tests
  const ziele = []; for (const n of netze) for (let i = 1; i < 255; i++) for (const port of ['', ':7125']) ziele.push(`http://${n}.${i}${port}`);
  suche.netze = [...netze].map((n) => n + '.x');
  const funde = []; let pos = 0;
  await Promise.all(Array.from({ length: 48 }, async () => { while (pos < ziele.length) { const z = ziele[pos++]; const f = await moonrakerPruefen(z); if (f) funde.push(f); } }));
  return funde.sort((a, b) => Number(b.u1) - Number(a.u1));
}
function configSchreiben() {
  try {
    const tmp = new URL('./config.json.neu', DIR);
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, CONFIG);
  } catch (e) { log(`config.json konnte nicht gespeichert werden (${e.message}), gilt bis zum Neustart`); }
}
/** Im CRM eingetragene Adresse des U1 übernehmen (Werkstatt → Drucker → Snapmaker → Adresse). */
function snapmakerAdresse(url) {
  url = url.replace(/\/+$/, ''); if (!/^https?:\/\/[\d.]+(:\d+)?$/.test(url)) return;
  let d = drucker.find((x) => x instanceof Moonraker && /snapmaker|u1/i.test(x.d.id)) || drucker.find((x) => x instanceof Moonraker);
  if (d && d.basis === url) return;
  if (!d) { const eintrag = { id: 'Snapmaker U1', typ: 'moonraker', url, kamera: true }; cfg.drucker = [...(cfg.drucker || []), eintrag]; drucker.push(new Moonraker(eintrag)); }
  else { d.d.url = url; d.setzeUrl(url); const e = (cfg.drucker || []).find((x) => x.id === d.d.id); if (e) e.url = url; }
  configSchreiben(); log(`Snapmaker-Adresse aus dem CRM übernommen: ${url}`);
}
let letzteSuche = 0, letzteCrmAdresse = '';
const suche = { stand: '', zeit: '', netze: [], text: '' };
async function snapmakerAutomatisch() {
  const mr = drucker.filter((d) => d instanceof Moonraker);
  const fehlt = mr.length === 0 && cfg.snapmakerSuchen !== false;
  const verloren = mr.filter((d) => !d.basis || (d.offlineSeit && Date.now() - d.offlineSeit > 3 * 60_000));
  if (!fehlt && !verloren.length) return;
  if (Date.now() - letzteSuche < (fehlt ? 15 * 60_000 : 30 * 60_000)) return;
  letzteSuche = Date.now(); suche.stand = 'sucht'; suche.zeit = new Date().toISOString(); suche.text = '';
  const funde = await moonrakerSuchen();
  suche.zeit = new Date().toISOString();
  const vergeben = new Set(mr.filter((d) => !verloren.includes(d)).map((d) => d.basis));
  const frei = funde.filter((f) => !vergeben.has(f.url));
  if (!frei.length) { suche.stand = 'nicht_gefunden'; suche.text = `Kein Snapmaker in ${suche.netze.join(', ') || 'keinem Netz'} gefunden`; log(`Snapmaker-Suche: ${suche.text}`); return; }
  suche.stand = 'gefunden'; suche.text = frei.map((f) => f.url).join(', ');
  // Während der Suche kann die Adresse schon aus dem CRM gekommen sein: dann nichts doppelt anlegen
  if (fehlt && drucker.some((d) => d instanceof Moonraker)) { suche.stand = 'gefunden'; return; }
  if (fehlt) {
    const f = frei[0]; const eintrag = { id: 'Snapmaker U1', typ: 'moonraker', url: f.url, kamera: true };
    if (!f.u1) eintrag.id = 'Klipper-Drucker';
    cfg.drucker = [...(cfg.drucker || []), eintrag]; configSchreiben();
    drucker.push(new Moonraker(eintrag)); log(`${eintrag.id} automatisch gefunden: ${f.url} (in config.json eingetragen)`);
    return;
  }
  for (const d of verloren) {
    const f = frei.shift(); if (!f) break;
    log(`${d.d.id}: neue Adresse ${f.url} (vorher ${d.basis || 'keine'}), in config.json gespeichert`);
    d.d.url = f.url; d.setzeUrl(f.url);
    const e = (cfg.drucker || []).find((x) => x.id === d.d.id); if (e) e.url = f.url;
    configSchreiben();
  }
}

/* ---------------- Selbst aktualisieren ---------------- */
const neuer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function updatePruefen() {
  if (cfg.autoUpdate === false) return;
  try {
    const v = await (await fetch(`${CRM}/werkstatt-bruecke/version.json`, { cache: 'no-store', signal: AbortSignal.timeout(15000) })).json();
    if (!v?.version || !neuer(v.version, VERSION) || !/^[0-9a-f]{64}$/.test(v.sha256 || '')) return;
    const code = Buffer.from(await (await fetch(`${CRM}/werkstatt-bruecke/bruecke.mjs`, { cache: 'no-store', signal: AbortSignal.timeout(30000) })).arrayBuffer());
    if (crypto.createHash('sha256').update(code).digest('hex') !== v.sha256) { log('Update: Prüfsumme stimmt nicht, übersprungen'); return; }
    const neu = new URL('./bruecke.neu.mjs', DIR);
    fs.writeFileSync(neu, code);
    const check = spawnSync(process.execPath, ['--check', fileURLToPath(neu)]);
    if (check.status !== 0) { fs.rmSync(neu, { force: true }); log('Update: neue Version fehlerhaft, übersprungen'); return; }
    fs.renameSync(neu, new URL('./bruecke.mjs', DIR));
    log(`Update auf Version ${v.version} installiert, starte neu …`);
    setTimeout(() => process.exit(0), 500); // systemd startet die Brücke neu
  } catch (e) { log('Update-Prüfung:', e.message); }
}

/* ---------------- Hauptschleife ---------------- */
if (!EINMAL && (!cfg.geheimnis || cfg.geheimnis.length < 24 || cfg.geheimnis.startsWith('HIER_'))) { console.error('config.json: "geheimnis" fehlt.'); process.exit(1); }

// Doppelte Einträge (gleiche ID) aus älteren Versionen entfernen
{ const ids = new Set(); const vorher = (cfg.drucker || []).length; cfg.drucker = (cfg.drucker || []).filter((d) => { const k = String(d.id || '').toLowerCase(); if (ids.has(k)) return false; ids.add(k); return true; }); if (cfg.drucker.length !== vorher) { log(`${vorher - cfg.drucker.length} doppelte(r) Drucker-Eintrag entfernt`); configSchreiben(); } }
const drucker = (cfg.drucker || []).map((d) => (d.typ === 'moonraker' ? new Moonraker(d) : new Bambu(d)));
let zuschauer = false, letzterText = '', letzteVoll = 0, letzterPing = 0, eilig = false;
let filamentFaellig = 0, filamentFehler = '';
const erledigt = []; const erledigtIds = new Set(); let auftraegeLaufen = false;
const letzterZustand = new Map();

async function senden(body) {
  const r = await fetch(CRM + '/api/intern/werkstatt', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-LF-Bruecke': cfg.geheimnis }, body: JSON.stringify({ ...body, version: VERSION }), signal: AbortSignal.timeout(25000),
  });
  if (r.status === 401) throw new Error('CRM lehnt ab: Geheimnis stimmt nicht mit WERKSTATT_SECRET in Vercel überein');
  if (!r.ok) throw new Error(`CRM antwortet ${r.status}`);
  const j = await r.json(); zuschauer = Boolean(j.kamera);
  for (const b of Array.isArray(j.befehle) ? j.befehle : []) { eilig = true; befehlAusfuehren(b); }
  if (j.snapmaker?.url && j.snapmaker.zeit !== letzteCrmAdresse) { letzteCrmAdresse = j.snapmaker.zeit; snapmakerAdresse(String(j.snapmaker.url)); }
  bambuToken = j.bambu?.token || null;
  if (j.filamentJetzt) filamentFaellig = 0;
  const offen = (j.auftraege || []).filter((a) => !erledigtIds.has(a.id));
  if (bambuToken && offen.length && !auftraegeLaufen) {
    auftraegeLaufen = true;
    (async () => {
      for (const a of offen) { const e = await auftragAusfuehren(a); erledigt.push(e); erledigtIds.add(a.id); if (!e.ok) log(`Bambu-Auftrag: ${e.text}`); await new Promise((ok) => setTimeout(ok, 400)); }
      log(`${offen.length} Bambu-Auftrag/Aufträge erledigt`); filamentFaellig = 0;
    })().catch((e) => log('Bambu-Aufträge:', e.message)).finally(() => { auftraegeLaufen = false; });
  }
  if (erledigtIds.size > 500) erledigtIds.clear();
}

/** Steuerbefehl vom CRM (Pause, Fortsetzen, Abbrechen, Licht, Tempo). Jede id wird nur einmal ausgeführt. */
const befehlIds = new Set(); const befehlErgebnisse = [];
async function befehlAusfuehren(b) {
  if (!b?.id || befehlIds.has(b.id)) return; befehlIds.add(b.id); if (befehlIds.size > 300) befehlIds.clear();
  const ablauf = typeof b.ablauf === 'number' ? b.ablauf : Date.parse(b.ablauf || '');
  if (b.ablauf && !(ablauf > Date.now())) { befehlErgebnisse.push({ id: b.id, ok: false, text: 'Befehl war zu alt und wurde nicht ausgeführt' }); return; }
  const d = drucker.find((x) => x.d.id === b.drucker);
  try {
    if (!d) throw new Error('Drucker unbekannt');
    if (!['pause', 'fortsetzen', 'abbrechen', 'licht', 'tempo', 'drucken'].includes(b.befehl)) throw new Error('Unbekannter Befehl');
    const text = await d.befehl(b); log(`${b.drucker}: ${b.befehl}${b.wert != null && typeof b.wert !== 'object' ? ' ' + b.wert : ''} ${text}`);
    befehlErgebnisse.push({ id: b.id, ok: true, text });
  } catch (e) { log(`${b.drucker}: ${b.befehl} fehlgeschlagen: ${e.message}`); befehlErgebnisse.push({ id: b.id, ok: false, text: e.message }); }
  letzterText = ''; // gleich den neuen Stand melden
}

async function filamentRunde(erzwingen) {
  if (!bambuToken || (!erzwingen && Date.now() < filamentFaellig)) return null;
  filamentFaellig = Date.now() + (zuschauer ? 2 : 10) * 60_000;
  try { const roh = await filamentHolen(); filamentFehler = ''; return { ok: true, roh }; }
  catch (e) { if (e.message !== filamentFehler) log('Filament:', e.message); filamentFehler = e.message; return { ok: false, fehler: e.message }; }
}

async function runde() {
  if (!EINMAL) snapmakerAutomatisch().catch((e) => log('Snapmaker-Suche:', e.message));
  await Promise.all(drucker.filter((d) => d instanceof Moonraker).map((d) => d.aktualisieren()));
  const liste = drucker.map((d) => d.status());
  // Bei Druckstart und -ende den Bestand frisch mitschicken (das CRM erkennt daran, ob Bambu schon abgezogen hat)
  let wechsel = false;
  for (const s of liste) { const vorher = letzterZustand.get(s.id); letzterZustand.set(s.id, s.zustand); if (vorher && vorher !== s.zustand && (['druckt', 'pause'].includes(vorher) || s.zustand === 'druckt')) wechsel = true; }
  const text = JSON.stringify(liste.map(({ duese, bett, ...rest }) => rest));
  const jetzt = Date.now();
  if (EINMAL) {
    console.log(JSON.stringify(liste, null, 2));
    return;
  }
  const fil = await filamentRunde(wechsel);
  const gemeldet = erledigt.slice();
  const befehleFertig = befehlErgebnisse.splice(0);
  const zusatz = { ...(fil ? { filament: fil } : {}), ...(gemeldet.length ? { erledigt: gemeldet } : {}), ...(befehleFertig.length ? { befehle: befehleFertig } : {}) };
  if (zuschauer || text !== letzterText || jetzt - letzteVoll > 60_000 || Object.keys(zusatz).length) {
    const kameras = {};
    if (zuschauer) {
      await Promise.all(drucker.map(async (d, i) => {
        if (!liste[i].kamera || !liste[i].online) return;
        try { kameras[d.d.id] = (await d.kamerabild()).toString('base64'); } catch (e) { liste[i].kamera = false; if (!d.kameraFehler) log(`${d.d.id}: ${e.message}`); d.kameraFehler = true; return; }
        d.kameraFehler = false;
      }));
    }
    await senden({ drucker: liste, ...(Object.keys(kameras).length ? { kameras } : {}), ...(suche.stand ? { suche } : {}), ...zusatz });
    erledigt.splice(0, gemeldet.length);
    letzterText = text; letzteVoll = jetzt; letzterPing = jetzt;
  } else if (jetzt - letzterPing > 20_000) {
    await senden({ nurPing: true }); letzterPing = jetzt;
  }
}

async function schleife() {
  try { await runde(); } catch (e) { log('Fehler:', e.message); }
  if (EINMAL) { setTimeout(() => process.exit(0), 200); return; }
  const warte = eilig ? 2500 : zuschauer ? 4000 : 10_000; eilig = false;
  setTimeout(schleife, warte);
}
log(`Druckerbrücke ${VERSION} startet mit ${drucker.length} Drucker(n): ${drucker.map((d) => d.d.id).join(', ')}`);
setTimeout(schleife, EINMAL ? 6000 : 3000);
if (!EINMAL) { setTimeout(updatePruefen, 60_000); setInterval(updatePruefen, 60 * 60_000).unref?.(); }
