#!/usr/bin/env node
/**
 * LayerForm-Druckerbrücke
 * Läuft auf einem Rechner im Werkstatt-Netz, fragt die Drucker ab und meldet Status, Kamerabilder
 * und den Filamentbestand aus dem Bambu-Filamentmanager ans CRM. Nach einem Druck zieht sie dort das Gewicht ab.
 *
 *  Bambu Lab (P1S, P1P, A1, X1):  lokale Druckerverbindung (MQTT, Port 8883, nur lesend) + Kamera (Port 6000)
 *  Klipper/Moonraker (Snapmaker U1 u. a.):  HTTP-Schnittstelle von Moonraker + Webcam-Schnappschuss
 *  Bambu-Filamentmanager:  Das CRM ist mit dem Bambu-Konto verbunden, Cloudflare sperrt aber Anfragen vom Webserver.
 *                          Die Brücke stellt diese Anfragen deshalb aus dem Heimnetz (Schlüssel und Aufträge kommen vom CRM).
 *
 *  Start:  node bruecke.mjs              dauerhaft (systemd-Dienst)
 *          node bruecke.mjs --einmal     einmal abfragen und anzeigen, nichts senden
 *  Aktualisiert sich selbst von https://www.layer-form.de/werkstatt-bruecke/ (stündlich geprüft, mit Prüfsumme).
 */
import fs from 'node:fs';
import tls from 'node:tls';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import mqtt from 'mqtt';

const VERSION = '2.1.0';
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

/* ---------------- Klipper / Moonraker (Snapmaker U1) ---------------- */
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
        id: this.d.id, name: this.d.id, modell: this.d.modell || 'Snapmaker U1', online: true,
        zustand: MR_ZUSTAND[ps.state] || 'frei', fortschritt: Math.round(prog * 1000) / 10, restMin,
        datei: ps.filename || '', schicht: ps.info?.current_layer ?? null, schichten: ps.info?.total_layer ?? null,
        duese: st.extruder?.temperature ?? null, bett: st.heater_bed?.temperature ?? null,
        fehler: ps.state === 'error' ? String(ps.message || 'Fehler am Drucker').slice(0, 200) : '', ams: [], kamera: this.d.kamera !== false,
      };
    } catch (e) {
      this.letzterStatus = { id: this.d.id, name: this.d.id, modell: this.d.modell || 'Snapmaker U1', online: false, zustand: 'offline', fehler: '', ams: [], kamera: false };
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

/* ---------------- Selbst aktualisieren ---------------- */
const neuer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function updatePruefen() {
  if (cfg.autoUpdate === false) return;
  try {
    const v = await (await fetch(`${CRM}/werkstatt-bruecke/version.json`, { cache: 'no-store', signal: AbortSignal.timeout(15000) })).json();
    if (!v?.version || !neuer(v.version, VERSION) || !/^[0-9a-f]{64}$/.test(v.sha256 || '')) return;
    const code = Buffer.from(await (await fetch(`${CRM}/werkstatt-bruecke/bruecke.mjs`, { cache: 'no-store', signal: AbortSignal.timeout(30000) })).arrayBuffer());
    if (crypto.createHash('sha256').update(code).digest('hex') !== v.sha256) { log('Update: Prüfsumme stimmt nicht, übersprungen'); return; }
    const neu = new URL('./bruecke.mjs.neu', DIR);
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

const drucker = (cfg.drucker || []).map((d) => (d.typ === 'moonraker' ? new Moonraker(d) : new Bambu(d)));
let zuschauer = false, letzterText = '', letzteVoll = 0, letzterPing = 0;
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

async function filamentRunde(erzwingen) {
  if (!bambuToken || (!erzwingen && Date.now() < filamentFaellig)) return null;
  filamentFaellig = Date.now() + (zuschauer ? 2 : 10) * 60_000;
  try { const roh = await filamentHolen(); filamentFehler = ''; return { ok: true, roh }; }
  catch (e) { if (e.message !== filamentFehler) log('Filament:', e.message); filamentFehler = e.message; return { ok: false, fehler: e.message }; }
}

async function runde() {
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
  const zusatz = { ...(fil ? { filament: fil } : {}), ...(gemeldet.length ? { erledigt: gemeldet } : {}) };
  if (zuschauer || text !== letzterText || jetzt - letzteVoll > 60_000 || Object.keys(zusatz).length) {
    const kameras = {};
    if (zuschauer) {
      await Promise.all(drucker.map(async (d, i) => {
        if (!liste[i].kamera || !liste[i].online) return;
        try { kameras[d.d.id] = (await d.kamerabild()).toString('base64'); } catch (e) { liste[i].kamera = false; if (!d.kameraFehler) log(`${d.d.id}: ${e.message}`); d.kameraFehler = true; return; }
        d.kameraFehler = false;
      }));
    }
    await senden({ drucker: liste, ...(Object.keys(kameras).length ? { kameras } : {}), ...zusatz });
    erledigt.splice(0, gemeldet.length);
    letzterText = text; letzteVoll = jetzt; letzterPing = jetzt;
  } else if (jetzt - letzterPing > 20_000) {
    await senden({ nurPing: true }); letzterPing = jetzt;
  }
}

async function schleife() {
  try { await runde(); } catch (e) { log('Fehler:', e.message); }
  if (EINMAL) { setTimeout(() => process.exit(0), 200); return; }
  setTimeout(schleife, zuschauer ? 4000 : 10_000);
}
log(`Druckerbrücke ${VERSION} startet mit ${drucker.length} Drucker(n): ${drucker.map((d) => d.d.id).join(', ')}`);
setTimeout(schleife, EINMAL ? 6000 : 3000);
if (!EINMAL) { setTimeout(updatePruefen, 60_000); setInterval(updatePruefen, 60 * 60_000).unref?.(); }
