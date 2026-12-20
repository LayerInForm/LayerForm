#!/usr/bin/env node
/**
 * LayerForm-Druckerbrücke
 * Läuft auf einem Rechner im Werkstatt-Netz, fragt die Drucker ab und meldet Status und Kamerabilder ans CRM.
 *
 *  Bambu Lab (P1S, P1P, A1, X1):  lokale Druckerverbindung (MQTT, Port 8883, nur lesend) + Kamera (Port 6000)
 *  Klipper/Moonraker (Snapmaker U1 u. a.):  HTTP-Schnittstelle von Moonraker + Webcam-Schnappschuss
 *
 *  Start:  node bruecke.mjs            (dauerhaft, z. B. als systemd-Dienst)
 *          node bruecke.mjs --einmal   (einmal abfragen, Ergebnis anzeigen, nichts senden)
 */
import fs from 'node:fs';
import tls from 'node:tls';
import mqtt from 'mqtt';

const EINMAL = process.argv.includes('--einmal');
const CONFIG = new URL('./config.json', import.meta.url);
const cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
const log = (...a) => console.log(new Date().toLocaleTimeString('de-DE'), ...a);
if (!EINMAL && (!cfg.geheimnis || cfg.geheimnis.length < 24 || cfg.geheimnis.startsWith('HIER_'))) { console.error('config.json: "geheimnis" fehlt.'); process.exit(1); }

const mitTimeout = (p, ms, was) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${was}: keine Antwort nach ${ms / 1000} s`)), ms))]);
const istObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function verschmelzen(ziel, quelle) {
  for (const [k, v] of Object.entries(quelle)) ziel[k] = istObj(v) && istObj(ziel[k]) ? verschmelzen(ziel[k], v) : v;
  return ziel;
}

/* ---------------- Bambu Lab ---------------- */
const BAMBU_ZUSTAND = { IDLE: 'frei', PREPARE: 'vorbereitung', SLICING: 'vorbereitung', INIT: 'vorbereitung', RUNNING: 'druckt', PAUSE: 'pause', FINISH: 'fertig', FAILED: 'fehler' };
class Bambu {
  constructor(d) { this.d = d; this.stand = {}; this.letzte = 0; this.verbunden = false; this.verbinden(); }
  verbinden() {
    const { ip, seriennummer, zugangscode } = this.d;
    this.client = mqtt.connect(`mqtts://${ip}:8883`, {
      username: 'bblp', password: String(zugangscode), rejectUnauthorized: false, reconnectPeriod: 10000, connectTimeout: 15000, keepalive: 30,
      clientId: 'lf-bruecke-' + Math.random().toString(16).slice(2, 10),
    });
    this.client.on('connect', () => {
      this.verbunden = true; log(`${this.d.id}: verbunden`);
      this.client.subscribe(`device/${seriennummer}/report`);
      this.allesAnfordern();
    });
    this.client.on('message', (_t, buf) => {
      try { const j = JSON.parse(buf.toString()); if (j.print) { verschmelzen(this.stand, j.print); this.letzte = Date.now(); } } catch { /* ignorieren */ }
    });
    this.client.on('close', () => { if (this.verbunden) log(`${this.d.id}: Verbindung getrennt`); this.verbunden = false; });
    this.client.on('error', (e) => log(`${this.d.id}: ${e.message}`));
    setInterval(() => this.allesAnfordern(), 5 * 60_000).unref();
  }
  allesAnfordern() {
    // P1-Drucker schicken sonst nur Änderungen. Ohne Entwicklermodus kann der Drucker das ablehnen; dann füllt sich der Stand nach und nach.
    if (this.verbunden) this.client.publish(`device/${this.d.seriennummer}/request`, JSON.stringify({ pushing: { sequence_id: '0', command: 'pushall', version: 1, push_target: 1 } }));
  }
  status() {
    const p = this.stand; const online = this.verbunden && Date.now() - this.letzte < 120_000;
    const ams = [];
    const units = p.ams?.ams || [];
    const aktiv = p.ams?.tray_now != null ? String(p.ams.tray_now) : '';
    for (const u of units) for (const t of u.tray || []) {
      const nr = Number(u.id) * 4 + Number(t.id);
      ams.push({ slot: `${String.fromCharCode(65 + Number(u.id))}${Number(t.id) + 1}`, typ: t.tray_type || '', farbe: t.tray_color ? '#' + String(t.tray_color).slice(0, 6) : '', rest: Number(t.remain) >= 0 && t.tray_type ? Number(t.remain) : null, aktiv: aktiv === String(nr) });
    }
    if (p.vt_tray?.tray_type) ams.push({ slot: 'Ext', typ: p.vt_tray.tray_type, farbe: p.vt_tray.tray_color ? '#' + String(p.vt_tray.tray_color).slice(0, 6) : '', rest: null, aktiv: aktiv === '254' });
    const fehlerCode = Number(p.print_error) || 0;
    return {
      id: this.d.id, name: this.d.id, modell: this.d.modell || 'Bambu Lab P1S', online,
      zustand: online ? (BAMBU_ZUSTAND[p.gcode_state] || 'frei') : 'offline',
      fortschritt: p.mc_percent != null ? Number(p.mc_percent) : null, restMin: p.mc_remaining_time != null ? Number(p.mc_remaining_time) : null,
      datei: p.subtask_name || p.gcode_file || '', schicht: p.layer_num != null ? Number(p.layer_num) : null, schichten: p.total_layer_num != null ? Number(p.total_layer_num) : null,
      duese: p.nozzle_temper != null ? Number(p.nozzle_temper) : null, bett: p.bed_temper != null ? Number(p.bed_temper) : null,
      fehler: fehlerCode ? `Druckerfehler ${fehlerCode.toString(16).toUpperCase()}` : (Array.isArray(p.hms) && p.hms.length ? `${p.hms.length} Hinweis(e) am Drucker (HMS)` : ''),
      ams, kamera: this.d.kamera !== false,
    };
  }
  /** Ein Kamerabild über Port 6000 (P1/A1-Serie): Anmeldepaket senden, erstes JPEG lesen, trennen. */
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
        if (!(ps.filename in this.meta)) {
          try { this.meta[ps.filename] = (await this.holen('/server/files/metadata?filename=' + encodeURIComponent(ps.filename))).result || {}; } catch { this.meta[ps.filename] = {}; }
        }
        const est = Number(this.meta[ps.filename].estimated_time) || 0;
        const dauerBisher = Number(ps.print_duration) || 0;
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
      try {
        const w = (await this.holen('/server/webcams/list')).result?.webcams?.find((x) => x.enabled !== false);
        this.kameraUrl = w?.snapshot_url || '/webcam/?action=snapshot';
      } catch { this.kameraUrl = '/webcam/?action=snapshot'; }
    }
    const url = /^https?:/i.test(this.kameraUrl) ? this.kameraUrl : this.basis + (this.kameraUrl.startsWith('/') ? '' : '/') + this.kameraUrl;
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`Kamera HTTP ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }
}

/* ---------------- Hauptschleife ---------------- */
const drucker = (cfg.drucker || []).map((d) => (d.typ === 'moonraker' ? new Moonraker(d) : new Bambu(d)));
let zuschauer = false, letzterText = '', letzteVoll = 0, letzterPing = 0;

async function senden(body) {
  const r = await fetch(String(cfg.crm).replace(/\/+$/, '') + '/api/intern/werkstatt', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-LF-Bruecke': cfg.geheimnis }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000),
  });
  if (r.status === 401) throw new Error('CRM lehnt ab: Geheimnis stimmt nicht mit WERKSTATT_SECRET in Vercel überein');
  if (!r.ok) throw new Error(`CRM antwortet ${r.status}`);
  const j = await r.json(); zuschauer = Boolean(j.kamera);
}

async function runde() {
  await Promise.all(drucker.filter((d) => d instanceof Moonraker).map((d) => d.aktualisieren()));
  const liste = drucker.map((d) => d.status());
  const text = JSON.stringify(liste.map(({ duese, bett, ...rest }) => rest));
  const jetzt = Date.now();
  if (EINMAL) { console.log(JSON.stringify(liste, null, 2)); return; }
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
  try { await runde(); } catch (e) { log('Fehler:', e.message); }
  if (EINMAL) { setTimeout(() => process.exit(0), 200); return; }
  setTimeout(schleife, zuschauer ? 4000 : 10_000);
}
log(`Druckerbrücke startet mit ${drucker.length} Drucker(n): ${drucker.map((d) => d.d.id).join(', ')}`);
setTimeout(schleife, EINMAL ? 6000 : 3000);
