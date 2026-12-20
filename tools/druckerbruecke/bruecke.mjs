#!/usr/bin/env node
/**
 * LayerForm-Druckerbrücke
 * Läuft auf einem Rechner im Werkstatt-Netz, fragt die Drucker ab und meldet Status, Kamerabilder
 * und den Filamentbestand aus dem Bambu-Filamentmanager ans CRM. Nach einem Druck zieht sie dort das Gewicht ab.
 *
 *  Bambu Lab (P1S, P1P, A1, X1):  lokale Druckerverbindung (MQTT, Port 8883, nur lesend) + Kamera (Port 6000)
 *  Klipper/Moonraker (Snapmaker U1 u. a.):  HTTP-Schnittstelle von Moonraker + Webcam-Schnappschuss
 *  Bambu-Cloud (optional):  Filamentmanager lesen und Restgewicht anpassen (inoffizielle Schnittstelle)
 *
 *  Start:  node bruecke.mjs              dauerhaft (systemd-Dienst)
 *          node bruecke.mjs --einmal     einmal abfragen und anzeigen, nichts senden
 *          node bruecke.mjs --anmelden   mit dem Bambu-Konto anmelden (für den Filamentmanager)
 *  Aktualisiert sich selbst von https://www.layer-form.de/werkstatt-bruecke/ (stündlich geprüft, mit Prüfsumme).
 */
import fs from 'node:fs';
import tls from 'node:tls';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import mqtt from 'mqtt';

const VERSION = '2.0.0';
const EINMAL = process.argv.includes('--einmal');
const ANMELDEN = process.argv.includes('--anmelden');
const DIR = new URL('./', import.meta.url);
const CONFIG = new URL('./config.json', DIR);
const CLOUD = new URL('./cloud.json', DIR);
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

/* ---------------- Bambu-Cloud ---------------- */
const KOPF = { 'Content-Type': 'application/json', 'User-Agent': 'bambu_network_agent/01.09.05.01', 'X-BBL-Client-Name': 'OrcaSlicer', 'X-BBL-Client-Type': 'slicer', 'X-BBL-Client-Version': '01.09.05.51', 'X-BBL-Language': 'de-DE' };
const cloudLesen = () => { try { return JSON.parse(fs.readFileSync(CLOUD, 'utf8')); } catch { return null; } };
async function bambu(methode, pfad, body, token) {
  const r = await fetch(BAMBU_API + pfad, { method: methode, headers: { ...KOPF, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  const text = await r.text(); let j = {}; try { j = text ? JSON.parse(text) : {}; } catch { j = { roh: text.slice(0, 200) }; }
  if (!r.ok) { const e = new Error(r.status === 401 ? 'Bambu-Anmeldung abgelaufen. Bitte neu anmelden: node bruecke.mjs --anmelden' : r.status === 403 ? 'Bambu-Cloud blockt die Anfrage (403)' : `Bambu-Cloud antwortet ${r.status}: ${j.message || j.error || j.roh || ''}`); e.status = r.status; throw e; }
  return j;
}
async function frage(text, versteckt = false) {
  process.stdout.write(text);
  const ein = process.stdin;
  if (!versteckt || !ein.isTTY) {
    return new Promise((ok) => { let puffer = ''; const f = (d) => { puffer += d.toString(); if (puffer.includes('\n')) { ein.off('data', f); ein.pause(); ok(puffer.split('\n')[0].replace(/\r$/, '').trim()); } }; ein.resume(); ein.on('data', f); });
  }
  return new Promise((ok) => {
    let wert = ''; ein.setRawMode(true); ein.resume();
    const f = (d) => {
      for (const ch of d.toString('utf8')) {
        if (ch === '\r' || ch === '\n') { ein.setRawMode(false); ein.off('data', f); ein.pause(); process.stdout.write('\n'); ok(wert); return; }
        if (ch === '\u0003') { process.stdout.write('\n'); process.exit(1); }
        if (ch === '\u007f' || ch === '\b') wert = wert.slice(0, -1); else wert += ch;
      }
    };
    ein.on('data', f);
  });
}
async function anmelden() {
  console.log('Anmeldung beim Bambu-Konto (für den Filamentmanager im CRM).');
  console.log('Das Passwort wird nur an Bambu gesendet und nicht gespeichert. Gespeichert wird nur der Zugangsschlüssel (cloud.json).\n');
  const email = await frage('E-Mail des Bambu-Kontos: ');
  const passwort = await frage('Passwort (wird nicht angezeigt): ', true);
  let r = await bambu('POST', '/v1/user-service/user/login', { account: email, password: passwort });
  if (r.loginType === 'verifyCode' || (!r.accessToken && !r.loginType)) {
    await bambu('POST', '/v1/user-service/user/sendemail/code', { email, type: 'codeLogin' });
    const code = await frage(`Bambu hat einen Code an ${email} geschickt. Code: `);
    r = await bambu('POST', '/v1/user-service/user/login', { account: email, code });
  } else if (r.loginType === 'tfa') {
    const code = await frage('Code aus deiner Authenticator-App: ');
    r = await bambu('POST', '/api/sign-in/tfa', { tfaKey: r.tfaKey, tfaCode: code }).catch(() => ({}));
  }
  if (!r.accessToken) { console.error('Anmeldung fehlgeschlagen:', r.message || r.error || 'kein Zugangsschlüssel erhalten'); process.exit(1); }
  await bambu('GET', '/v1/iot-service/api/user/bind', null, r.accessToken);
  const tage = Math.round((Number(r.expiresIn) || 0) / 86400);
  fs.writeFileSync(CLOUD, JSON.stringify({ email, token: r.accessToken, angemeldet: new Date().toISOString(), gueltigTage: tage }, null, 2), { mode: 0o600 });
  const spulen = await filamentHolen().catch((e) => { console.error('Filament lesen:', e.message); return null; });
  console.log(`\nAngemeldet als ${email}${tage ? `, gültig etwa ${tage} Tage` : ''}.${spulen ? ` ${spulen.length} Spulen im Filamentmanager gefunden.` : ''}`);
  process.exit(0);
}
const FIL = '/v1/design-user-service/my/filament/v2';
let rohSpulen = []; // letzter Stand aus der Cloud (volle Datensätze, für das Zurückschreiben)
async function filamentHolen() {
  const c = cloudLesen(); if (!c?.token) return null;
  const j = await bambu('GET', FIL, null, c.token);
  rohSpulen = Array.isArray(j.hits) ? j.hits : Array.isArray(j.data) ? j.data : [];
  return rohSpulen.map(spuleFuerCrm);
}
const geraetVon = (s) => { for (const [k, v] of Object.entries(s)) if (/^dev(ice)?_?id$/i.test(k) || /^devId$|^deviceId$|^dev_id$/.test(k)) return String(v || ''); return ''; };
const druckerZuSerie = (serie) => (cfg.drucker || []).find((d) => d.seriennummer && serie && String(d.seriennummer).toUpperCase() === String(serie).toUpperCase())?.id || '';
function spuleFuerCrm(s) {
  const im = s.inPrinter === true || s.inPrinter === 1;
  return {
    id: String(s.id), typ: s.filamentType || '', name: s.filamentName || '', hersteller: s.filamentVendor || '', farbe: hex6(s.color),
    farben: Array.isArray(s.colors) ? s.colors.map(hex6).filter(Boolean) : [], rest: s.netWeight != null ? Number(s.netWeight) : null,
    gesamt: s.totalNetWeight != null ? Number(s.totalNetWeight) : null, imDrucker: im, leer: s.depleted === true || s.depleted === 1,
    drucker: druckerZuSerie(geraetVon(s)), slot: im && s.amsId != null && s.slotId != null ? slotName(s.amsId, s.slotId) : '', rfid: Boolean(s.RFID || s.rfid), notiz: s.note || '',
  };
}
/** Spule in der Cloud zu einem Abzugsposten finden. */
function spuleFinden(p, druckerId) {
  if (p.spule) return rohSpulen.find((s) => String(s.id) === String(p.spule)) || null;
  const uuid = String(p.uuid || '').toUpperCase();
  if (uuid) { const t = rohSpulen.find((s) => [s.RFID, s.rfid, s.trayUuid, s.tray_uuid, s.tagUid].some((v) => v && String(v).toUpperCase() === uuid)); if (t) return t; }
  if (!p.slot || p.slot === 'Ext') return null;
  const serie = (cfg.drucker || []).find((d) => d.id === druckerId)?.seriennummer;
  const imFach = rohSpulen.filter((s) => (s.inPrinter === true || s.inPrinter === 1) && s.amsId != null && slotName(s.amsId, s.slotId) === p.slot);
  const mitGeraet = imFach.filter((s) => geraetVon(s) && serie && geraetVon(s).toUpperCase() === String(serie).toUpperCase());
  if (mitGeraet.length === 1) return mitGeraet[0];
  const ohneGeraet = imFach.filter((s) => !geraetVon(s));
  if (ohneGeraet.length === 1 && imFach.length === 1) return ohneGeraet[0];
  return null;
}
const schnappschuss = new Map(); // druckerId → { spulenId: netWeight } beim Druckstart
async function abzugAusfuehren(a) {
  const c = cloudLesen(); if (!c?.token) return null; // ohne Anmeldung bleibt der Auftrag liegen
  await filamentHolen();
  const vorher = schnappschuss.get(a.drucker) || {};
  const ergebnis = [];
  for (const p of a.posten || []) {
    const s = spuleFinden(p, a.drucker);
    if (!s) { ergebnis.push({ stand: 'fehler', text: `Keine passende Spule im Filamentmanager für ${p.slot || p.typ || 'Fach'} gefunden` }); continue; }
    const g = Number(p.gramm) || 0; const jetzt = Number(s.netWeight) || 0; const alt = vorher[String(s.id)];
    if (alt != null && jetzt <= alt - g * 0.5) { ergebnis.push({ stand: 'bambu', text: `Bambu hat bereits abgezogen (${Math.round(alt - jetzt)} g)` }); continue; }
    const neu = Math.max(0, Math.round((jetzt - g) * 10) / 10);
    try { await bambu('PUT', FIL, { ...s, netWeight: neu }, c.token); s.netWeight = neu; ergebnis.push({ stand: 'erledigt', text: `${s.filamentName || s.filamentType} ${jetzt} → ${neu} g` }); }
    catch (e) { ergebnis.push({ stand: 'fehler', text: e.message }); }
  }
  schnappschuss.delete(a.drucker);
  return { id: a.id, ok: ergebnis.every((e) => e.stand !== 'fehler'), posten: ergebnis };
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
if (ANMELDEN) { await anmelden().catch((e) => { console.error(e.message); process.exit(1); }); }
if (!EINMAL && (!cfg.geheimnis || cfg.geheimnis.length < 24 || cfg.geheimnis.startsWith('HIER_'))) { console.error('config.json: "geheimnis" fehlt.'); process.exit(1); }

const drucker = (cfg.drucker || []).map((d) => (d.typ === 'moonraker' ? new Moonraker(d) : new Bambu(d)));
let zuschauer = false, letzterText = '', letzteVoll = 0, letzterPing = 0;
let filamentFaellig = 0, filamentStand = null, filamentFehler = '', filamentNeu = false;
const erledigt = []; const inArbeit = new Set(); const versucht = new Map();
const letzterZustand = new Map();

async function senden(body) {
  const r = await fetch(CRM + '/api/intern/werkstatt', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-LF-Bruecke': cfg.geheimnis }, body: JSON.stringify({ ...body, version: VERSION }), signal: AbortSignal.timeout(25000),
  });
  if (r.status === 401) throw new Error('CRM lehnt ab: Geheimnis stimmt nicht mit WERKSTATT_SECRET in Vercel überein');
  if (!r.ok) throw new Error(`CRM antwortet ${r.status}`);
  const j = await r.json(); zuschauer = Boolean(j.kamera);
  if (j.filamentJetzt) filamentFaellig = 0;
  for (const a of j.auftraege || []) {
    if (inArbeit.has(a.id) || erledigt.some((e) => e.id === a.id) || Date.now() - (versucht.get(a.id) || 0) < 60_000) continue;
    inArbeit.add(a.id); versucht.set(a.id, Date.now());
    abzugAusfuehren(a).then((e) => { if (e) { erledigt.push(e); filamentFaellig = 0; log(`Abzug ${a.drucker}: ${e.posten.map((p) => p.text).join('; ')}`); } })
      .catch((e) => log('Abzug:', e.message)).finally(() => inArbeit.delete(a.id));
  }
}

async function filamentRunde() {
  if (!cloudLesen()?.token || Date.now() < filamentFaellig) return null;
  filamentFaellig = Date.now() + (zuschauer ? 2 : 10) * 60_000;
  try { const spulen = await filamentHolen(); filamentFehler = ''; const t = JSON.stringify(spulen); if (t !== filamentStand) { filamentStand = t; filamentNeu = true; } return { ok: true, spulen }; }
  catch (e) { const neu = e.message !== filamentFehler; filamentFehler = e.message; if (neu) log('Filament:', e.message); return { ok: false, fehler: e.message }; }
}

async function runde() {
  await Promise.all(drucker.filter((d) => d instanceof Moonraker).map((d) => d.aktualisieren()));
  const liste = drucker.map((d) => d.status());
  // Druckstart: Cloud-Gewichte merken, damit später kein doppelter Abzug passiert
  for (const s of liste) {
    const vorher = letzterZustand.get(s.id); letzterZustand.set(s.id, s.zustand);
    if (s.zustand === 'druckt' && vorher && vorher !== 'druckt' && vorher !== 'pause' && cloudLesen()?.token) {
      filamentHolen().then(() => schnappschuss.set(s.id, Object.fromEntries(rohSpulen.map((x) => [String(x.id), Number(x.netWeight) || 0])))).catch(() => {});
    }
  }
  const text = JSON.stringify(liste.map(({ duese, bett, ...rest }) => rest));
  const jetzt = Date.now();
  if (EINMAL) {
    console.log(JSON.stringify(liste, null, 2));
    const c = cloudLesen(); if (c?.token) { try { const f = await filamentHolen(); console.log(`\nBambu-Filamentmanager: ${f.length} Spulen`); } catch (e) { console.log('\nBambu-Filamentmanager:', e.message); } }
    else console.log('\nBambu-Filamentmanager: nicht angemeldet (node bruecke.mjs --anmelden)');
    return;
  }
  const fil = await filamentRunde();
  const gemeldet = erledigt.slice();
  const zusatz = { ...(fil ? { filament: filamentNeu || !fil.ok ? fil : { ok: true } } : {}), ...(gemeldet.length ? { erledigt: gemeldet } : {}) };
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
    erledigt.splice(0, gemeldet.length); if (fil && fil.ok) filamentNeu = false;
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
log(`Druckerbrücke ${VERSION} startet mit ${drucker.length} Drucker(n): ${drucker.map((d) => d.d.id).join(', ')}${cloudLesen()?.token ? ' · Bambu-Cloud angemeldet' : ''}`);
setTimeout(schleife, EINMAL ? 6000 : 3000);
if (!EINMAL) { setTimeout(updatePruefen, 60_000); setInterval(updatePruefen, 60 * 60_000).unref?.(); }
