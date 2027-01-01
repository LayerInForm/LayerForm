import { createHash, timingSafeEqual } from 'node:crypto';
import { LIVE, ZUSCHAUER, camKey } from '../_lib/live.js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { db, fail, requireAuth, sameOrigin } from '../_lib/intern.js';
import { alle, holen, speichern } from '../_lib/crm.js';
import { BambuFehler, ROH, anmelden, kontoHolen, lagerZuBambu, mitCode, neuerCode, spuleSetzen, spulenHolen, type LagerSpule, type RohSpule } from '../_lib/bambu.js';

/**
 * Live-Werkstatt.
 *  Druckerbrücke (Heimnetz) → POST mit Kopf X-LF-Bruecke: Druckerstatus, AMS, Kamerabilder. Erkennt Druckstart und -ende.
 *  Bambu-Filamentmanager: Das CRM selbst ist mit dem Bambu-Konto verbunden (Anmeldung einmal im CRM, Passwort wird nicht
 *  gespeichert). Es liest den Bestand und zieht nach einem Druck das Gewicht dort ab – nur, wenn Bambu es nicht schon tat.
 *
 *  POST (CRM) { aktion:'bambuLogin', email, passwort } → { code:true } oder { ok }
 *             { aktion:'bambuCode', email, code } | { aktion:'bambuTrennen' } | { aktion:'filament' } (sofort neu laden)
 *             { aktion:'abzug', jobId?, drucker, posten:[{spule|slot, gramm}] }
 *  GET  (CRM) → { zeit, drucker, filament }   ?kamera=<id> → { bild, zeit }
 */
const U1URL = 'lf:werkstatt:u1url';
const FILAMENT = 'lf:live:filament', AUFTRAEGE = 'lf:live:auftraege', JETZT = 'lf:live:filamentJetzt', ANGELEGT = 'lf:bambu:lagerAngelegt';
const BEFEHLE = 'lf:werkstatt:befehle', BEFEHL_ERG = 'lf:werkstatt:befehlErg';
const BEFEHLE_OK = new Set(['pause', 'fortsetzen', 'abbrechen', 'licht', 'tempo', 'drucken']);
const befehlJobKey = (id: string) => `lf:werkstatt:befehlJob:${id}`;
const BLOB_URL = /^https:\/\/[\w.-]+\.blob\.vercel-storage\.com\/drucke\//;
const U1_STANDARD = { url: 'http://192.168.178.164:7125', zeit: 'standard-2026-12-30' }; // IP des Snapmaker U1 im Heimnetz
type Befehl = { id: string; drucker: string; befehl: string; wert?: unknown; angelegt: string; ablauf: string };
const ZUSTAENDE = new Set(['frei', 'druckt', 'pause', 'fertig', 'fehler', 'offline', 'vorbereitung']);

type Posten = { slot?: string; uuid?: string; spule?: string; typ?: string; farbe?: string; gramm: number };
/** Auftrag an die Brücke: eine Anfrage an den Bambu-Filamentmanager, die sie aus dem Heimnetz stellt (der Webserver wird von Cloudflare gesperrt). */
type Auftrag = { id: string; art: 'cloud'; methode: 'PUT' | 'POST'; body: Record<string, unknown>; zweck: 'abzug' | 'anlegen'; jobId?: string; index?: number; text?: string; angelegt: string };
type Fil = { typ?: string; farbe?: string; gramm?: number };
type Slot = { slot: string; typ?: string; farbe?: string; uuid?: string; aktiv?: boolean; rest?: number | null };
type Job = { id: string; status?: string; drucker?: string; datei?: { name?: string }; name?: string; filamente?: Fil[]; gramm?: number; anzahl?: number; slots?: Slot[]; abzug?: unknown[]; [k: string]: unknown };
type Live = { id: string; zustand: string; datei?: string; ams?: Slot[]; [k: string]: unknown };

function geheimOk(req: VercelRequest) {
  const soll = process.env.WERKSTATT_SECRET || '';
  const ist = String(req.headers['x-lf-bruecke'] || '');
  if (soll.length < 24 || !ist) return false;
  const a = createHash('sha256').update(ist).digest(), b = createHash('sha256').update(soll).digest();
  return timingSafeEqual(a, b);
}
const clip = (s: unknown, n = 120) => String(s ?? '').slice(0, n);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const hex = (v: unknown) => (/^#[0-9a-f]{6}$/i.test(String(v)) ? String(v).toUpperCase() : '');

function bereinigen(d: Record<string, unknown>): Live | null {
  const id = clip(d.id, 60).trim(); if (!id) return null;
  const zustand = ZUSTAENDE.has(String(d.zustand)) ? String(d.zustand) : 'offline';
  const ams = Array.isArray(d.ams) ? d.ams.slice(0, 20).map((s: Record<string, unknown>) => ({
    slot: clip(s.slot, 8), typ: clip(s.typ, 20), farbe: hex(s.farbe), rest: num(s.rest), aktiv: s.aktiv === true,
    name: clip(s.name, 60), uuid: /^[0-9A-F]{8,40}$/i.test(String(s.uuid || '')) ? String(s.uuid).toUpperCase() : '',
  })) : [];
  return {
    id, name: clip(d.name || id, 60), modell: clip(d.modell, 40), zustand, online: d.online !== false, seriennummer: clip(d.seriennummer, 40),
    fortschritt: num(d.fortschritt), restMin: num(d.restMin), datei: clip(d.datei, 160), schicht: num(d.schicht), schichten: num(d.schichten),
    duese: num(d.duese), bett: num(d.bett), fehler: clip(d.fehler, 200), ams, kamera: d.kamera === true, zeit: new Date().toISOString(),
    licht: typeof d.licht === 'boolean' ? d.licht : null, tempo: num(d.tempo), tempoProzent: num(d.tempoProzent), luefter: num(d.luefter),
    gewicht: num(d.gewicht), gewichte: Array.isArray(d.gewichte) ? d.gewichte.slice(0, 8).map(num) : null,
    steuerung: Array.isArray(d.steuerung) ? d.steuerung.filter((x) => BEFEHLE_OK.has(String(x))).map(String) : [],
  };
}
function spuleBereinigen(s: Record<string, unknown>) {
  return {
    id: clip(s.id, 40), typ: clip(s.typ, 24), name: clip(s.name, 80), hersteller: clip(s.hersteller, 60), farbe: hex(s.farbe),
    farben: Array.isArray(s.farben) ? s.farben.slice(0, 6).map(hex).filter(Boolean) : [],
    rest: num(s.rest), gesamt: num(s.gesamt), imDrucker: s.imDrucker === true, leer: s.leer === true,
    drucker: clip(s.drucker, 60), slot: clip(s.slot, 8), rfid: s.rfid === true, notiz: clip(s.notiz, 200),
  };
}

const rgb = (h: string | undefined) => { const m = /^#?([0-9a-f]{6})/i.exec(h || ''); if (!m) return null; const v = parseInt(m[1], 16); return [v >> 16 & 255, v >> 8 & 255, v & 255]; };
const abstand = (a?: string, b?: string) => { const x = rgb(a), y = rgb(b); return x && y ? Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) : 999; };
const matTyp = (m: unknown) => { const u = String(m || '').toUpperCase(); return u.includes('TPU') ? 'TPU' : u.includes('PETG') ? 'PETG' : u.includes('ABS') ? 'ABS' : u.includes('ASA') ? 'ASA' : u.includes('PLA') ? 'PLA' : 'Sonstige'; };
const stamm = (s: unknown) => String(s || '').toLowerCase().replace(/\.(gcode\.)?3mf$|\.gcode$/i, '').replace(/^.*[\\/]/, '').replace(/^lf[\s_-]+/, '').replace(/[_\s-]*plate[_\s-]*\d+$/, '').replace(/[^a-z0-9äöüß]+/g, '');

/** Wie viel Gramm von welchem AMS-Fach? */
function postenFuer(job: Job, letzteAms: Slot[]): Posten[] {
  const menge = Number(job.anzahl) || 1;
  const benutzt = (job.slots && job.slots.length ? job.slots : letzteAms.filter((s) => s.aktiv)).filter((s) => s.typ);
  const fil = (job.filamente || []).filter((f) => Number(f.gramm) > 0);
  const gesamt = (fil.length ? fil.reduce((n, f) => n + Number(f.gramm), 0) : Number(job.gramm) || 0) * menge;
  if (!gesamt) return [];
  const p = (s: Slot | undefined, g: number, f?: Fil): Posten => ({ slot: s?.slot, uuid: s?.uuid || undefined, typ: s?.typ || f?.typ, farbe: s?.farbe || f?.farbe, gramm: Math.round(g * 10) / 10 });
  if (benutzt.length <= 1) return [p(benutzt[0], gesamt, fil[0])];
  if (fil.length) { // jedem Filament aus der 3MF das ähnlichste benutzte Fach zuordnen
    return fil.map((f) => p([...benutzt].sort((a, b) => (matTyp(a.typ) === matTyp(f.typ) ? 0 : 500) + abstand(a.farbe, f.farbe) - (matTyp(b.typ) === matTyp(f.typ) ? 0 : 500) - abstand(b.farbe, f.farbe))[0], Number(f.gramm) * menge, f));
  }
  return benutzt.map((s) => p(s, gesamt / benutzt.length));
}

/* ---------- Filamentmanager ---------- */
const slotName = (ams: unknown, fach: unknown) => (Number(ams) >= 254 ? 'Ext' : `${String.fromCharCode(65 + Number(ams))}${Number(fach) + 1}`);
const imDrucker = (s: RohSpule) => s.inPrinter === true || s.inPrinter === 1;
/** Spule → Drucker: über das AMS-Fach mit gleichem Material und ähnlichster Farbe (der Filamentmanager nennt den Drucker nicht verlässlich). */
function zuordnen(roh: RohSpule[], live: Live[]) {
  const belegt = new Set<string>(); const out = new Map<string, { drucker: string; slot: string }>();
  const kand = roh.filter((s) => imDrucker(s) && s.amsId != null && s.slotId != null).map((s) => {
    const slot = slotName(s.amsId, s.slotId); const farbe = hex('#' + String(s.color || '').replace('#', '').slice(0, 6));
    const treffer = live.map((d) => { const a = (d.ams || []).find((x) => x.slot === slot); return a && a.typ ? { d: d.id, dist: (matTyp(a.typ) === matTyp(s.filamentType) ? 0 : 400) + abstand(a.farbe, farbe) } : null; })
      .filter(Boolean).sort((x, y) => x!.dist - y!.dist) as { d: string; dist: number }[];
    return { s, slot, treffer };
  }).sort((a, b) => (a.treffer[0]?.dist ?? 999) - (b.treffer[0]?.dist ?? 999));
  for (const k of kand) { const t = k.treffer.find((x) => x.dist < 120 && !belegt.has(`${x.d}|${k.slot}`)); if (t) { belegt.add(`${t.d}|${k.slot}`); out.set(String(k.s.id), { drucker: t.d, slot: k.slot }); } }
  // Snapmaker U1 & Co. (Fächer T1–T4): Spulen stehen im Filamentmanager nicht „im Drucker“.
  // Passende Spule über Material und Farbe; eine Notiz mit dem Druckernamen, „U1“ oder „Snapmaker“ hat Vorrang.
  for (const d of live) for (const a of (d.ams || []).filter((x) => /^T\d$/.test(x.slot) && x.typ && x.typ !== 'unbekannt')) {
    if (belegt.has(`${d.id}|${a.slot}`)) continue;
    const notizPasst = (sp: RohSpule) => { const n = String(sp.note || '').toLowerCase(); return n.includes(d.id.toLowerCase()) || /\bu1\b|snapmaker/.test(n) ? (n.includes(a.slot.toLowerCase()) ? -120 : -60) : 0; };
    const best = roh.filter((sp) => !imDrucker(sp) && !(sp.depleted === true || sp.depleted === 1) && !out.has(String(sp.id)) && matTyp(sp.filamentType) === matTyp(a.typ))
      .map((sp) => ({ sp, dist: abstand(a.farbe, hex('#' + String(sp.color || '').replace('#', '').slice(0, 6))) + notizPasst(sp) }))
      .sort((x, y) => x.dist - y.dist)[0];
    if (best && best.dist < 90) { belegt.add(`${d.id}|${a.slot}`); out.set(String(best.sp.id), { drucker: d.id, slot: a.slot }); }
  }
  return out;
}
function fuerCrm(roh: RohSpule[], live: Live[]) {
  const z = zuordnen(roh, live);
  return roh.map((s) => spuleBereinigen({
    id: String(s.id), typ: s.filamentType, name: s.filamentName, hersteller: s.filamentVendor, farbe: '#' + String(s.color || '').replace('#', '').slice(0, 6),
    farben: Array.isArray(s.colors) ? s.colors.map((c) => '#' + String(c).replace('#', '').slice(0, 6)) : [], rest: s.netWeight != null ? Number(s.netWeight) : null, gesamt: s.totalNetWeight != null ? Number(s.totalNetWeight) : null,
    imDrucker: imDrucker(s), leer: s.depleted === true || s.depleted === 1, drucker: z.get(String(s.id))?.drucker || '', slot: imDrucker(s) && s.amsId != null ? slotName(s.amsId, s.slotId) : (z.get(String(s.id))?.slot || ''), rfid: Boolean(s.RFID), notiz: s.note,
  }));
}
const neuerAls = (a: string, b: string) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
/** Läuft eine Brücke ab Version 2.1, die Bambu-Anfragen aus dem Heimnetz stellt? */
async function brueckeCloud(r: NonNullable<ReturnType<typeof db>>) {
  const l = await r.get<{ zeit?: string; version?: string }>(LIVE);
  return Boolean(l?.version && /^\d+\.\d+\.\d+$/.test(l.version) && neuerAls(l.version, '2.0.99') && l.zeit && Date.now() - new Date(l.zeit).getTime() < 10 * 60_000);
}
async function rohAktuell(r: NonNullable<ReturnType<typeof db>>) {
  if (await brueckeCloud(r)) return (await r.get<RohSpule[]>(ROH)) || [];
  const konto = await kontoHolen(r); if (!konto) throw new BambuFehler('Bambu-Konto nicht verbunden', 400);
  return spulenHolen(r, konto);
}
async function auftraegeAnhaengen(r: NonNullable<ReturnType<typeof db>>, neu: Omit<Auftrag, 'id' | 'angelegt' | 'art'>[]) {
  const liste = (await r.get<Auftrag[]>(AUFTRAEGE)) || []; const jetzt = new Date().toISOString();
  const mitId = neu.map((a) => ({ ...a, art: 'cloud' as const, id: 'ab' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), angelegt: jetzt }));
  await r.set(AUFTRAEGE, [...liste, ...mitId].slice(-200));
  return mitId;
}
type Bestand = { ok: boolean; verbunden: boolean; email?: string; ablauf?: string; spulen?: ReturnType<typeof spuleBereinigen>[]; stand?: string; fehler?: string; versucht?: string };
async function bestandLaden(r: NonNullable<ReturnType<typeof db>>, sofort = false): Promise<Bestand> {
  const konto = await kontoHolen(r); const alt = (await r.get<Bestand>(FILAMENT)) || { ok: false, verbunden: false };
  if (konto && await brueckeCloud(r)) { // Die Brücke liefert den Bestand aus dem Heimnetz
    if (sofort) await r.set(JETZT, 1, { ex: 300 });
    return { ...alt, verbunden: true, email: konto.email, ablauf: konto.ablauf, ...(alt.stand ? {} : { ok: false, fehler: 'Die Druckerbrücke holt den Bestand gleich ab …' }) };
  }
  if (!konto) return { ok: false, verbunden: false, fehler: alt.verbunden ? 'Bambu-Anmeldung abgelaufen. Bitte neu verbinden.' : '' };
  if (!sofort && alt.verbunden && alt.stand && Date.now() - new Date(alt.stand).getTime() < 60_000) return alt;
  if (!sofort && alt.versucht && !alt.ok && Date.now() - new Date(alt.versucht).getTime() < 15 * 60_000) return alt; // nach einer Sperre nicht dauernd nachfragen
  try {
    const roh = await spulenHolen(r, konto);
    const live = ((await r.get<{ drucker?: Live[] }>(LIVE))?.drucker) || [];
    const neu: Bestand = { ok: true, verbunden: true, email: konto.email, ablauf: konto.ablauf, spulen: fuerCrm(roh, live), stand: new Date().toISOString() };
    await r.set(FILAMENT, neu); return neu;
  } catch (e) {
    const neu: Bestand = { ...alt, ok: false, verbunden: Boolean(await kontoHolen(r)), email: konto.email, fehler: e instanceof Error ? e.message : 'Fehler', stand: alt.stand, versucht: new Date().toISOString() };
    await r.set(FILAMENT, neu); return neu;
  }
}
/** Gewicht im Filamentmanager abziehen. schnappschuss = Gewichte beim Druckstart (erkennt, ob Bambu schon abgezogen hat). */
async function abziehen(r: NonNullable<ReturnType<typeof db>>, druckerId: string, posten: Posten[], schnappschuss?: Record<string, number>, jobId?: string) {
  const konto = await kontoHolen(r);
  if (!konto) return posten.map((p) => ({ ...p, stand: 'fehler', text: 'Bambu-Konto nicht verbunden' }));
  const ueberBruecke = await brueckeCloud(r);
  let roh: RohSpule[];
  try { roh = await rohAktuell(r); } catch (e) { return posten.map((p) => ({ ...p, stand: 'fehler', text: e instanceof Error ? e.message : 'Fehler' })); }
  const warteschlange: Omit<Auftrag, 'id' | 'angelegt' | 'art'>[] = [];
  const live = ((await r.get<{ drucker?: Live[] }>(LIVE))?.drucker) || [];
  const z = zuordnen(roh, live); const out: Record<string, unknown>[] = [];
  for (const p of posten) {
    const uuid = String(p.uuid || '').toUpperCase();
    const s = (p.spule && roh.find((x) => String(x.id) === String(p.spule)))
      || (uuid && roh.find((x) => [x.RFID, x.rfid, x.trayUuid, x.tray_uuid].some((v) => v && String(v).toUpperCase() === uuid)))
      || (p.slot && roh.find((x) => z.get(String(x.id))?.drucker === druckerId && z.get(String(x.id))?.slot === p.slot)) || null;
    if (!s) { out.push({ ...p, stand: 'fehler', text: `Keine Spule für ${p.slot || p.typ || 'das Fach'} im Filamentmanager gefunden` }); continue; }
    const jetzt = Number(s.netWeight) || 0; const vorher = schnappschuss?.[String(s.id)];
    if (vorher != null && jetzt <= vorher - p.gramm * 0.5) { out.push({ ...p, spule: String(s.id), stand: 'bambu', text: `Bambu hat schon abgezogen (${Math.round(vorher - jetzt)} g)` }); continue; }
    const neu = Math.max(0, Math.round((jetzt - p.gramm) * 10) / 10);
    const text = `${s.filamentName || s.filamentType}: ${jetzt} → ${neu} g`;
    if (ueberBruecke) { warteschlange.push({ methode: 'PUT', body: { ...s, netWeight: neu }, zweck: 'abzug', jobId, index: out.length, text }); out.push({ ...p, spule: String(s.id), stand: 'offen', text }); continue; }
    try { await spuleSetzen(konto, s, neu); s.netWeight = neu; out.push({ ...p, spule: String(s.id), stand: 'erledigt', text: `${s.filamentName || s.filamentType}: ${jetzt} → ${neu} g` }); }
    catch (e) { out.push({ ...p, spule: String(s.id), stand: 'fehler', text: e instanceof Error ? e.message : 'Fehler' }); }
  }
  if (warteschlange.length) { const ids = await auftraegeAnhaengen(r, warteschlange); ids.forEach((a) => { const o = out[a.index!]; if (o) o.auftrag = a.id; }); }
  else if (!ueberBruecke) await r.del(FILAMENT); // beim nächsten Abruf frisch laden
  return out;
}

/** Offene Steuerbefehle an die Brücke geben (jeder genau einmal). */
async function befehleAbholen(r: NonNullable<ReturnType<typeof db>>) {
  const liste = (await r.getdel<Befehl[]>(BEFEHLE)) || [];
  return liste.filter((b) => Date.parse(b.ablauf) > Date.now());
}

async function uebergaenge(r: NonNullable<ReturnType<typeof db>>, alt: Live[], neu: Live[]) {
  const vorher = (id: string) => alt.find((a) => a.id === id);
  const gestartet = neu.filter((d) => d.zustand === 'druckt' && !['druckt', 'pause'].includes(vorher(d.id)?.zustand || ''));
  const beendet = neu.filter((d) => ['fertig', 'fehler', 'frei'].includes(d.zustand) && ['druckt', 'pause'].includes(vorher(d.id)?.zustand || ''));
  const laufend = neu.filter((d) => ['druckt', 'pause'].includes(d.zustand) && d.ams?.some((s) => s.aktiv));
  if (!gestartet.length && !beendet.length && !laufend.length) return;
  const jobs = await alle<Job>(r, 'drucke');
  const jetzt = new Date().toISOString();
  for (const d of gestartet) {
    if (jobs.some((j) => j.status === 'druckt' && j.drucker === d.id)) continue;
    const st = stamm(d.datei);
    const wartend = jobs.filter((j) => j.status === 'wartend' || j.status === 'geplant' || j.status === 'gesendet');
    const treffer = wartend.find((j) => j.status === 'gesendet' && j.drucker === d.id) || wartend.find((j) => st && (stamm(j.datei?.name) === st || stamm(j.name) === st || stamm(j.dateiname) === st))
      || (wartend.filter((j) => j.drucker === d.id && j.status === 'wartend').length === 1 ? wartend.find((j) => j.drucker === d.id && j.status === 'wartend') : undefined);
    if (treffer) {
      let schnappschuss: Record<string, number> | undefined;
      if (await kontoHolen(r)) { try { schnappschuss = Object.fromEntries((await rohAktuell(r)).map((x) => [String(x.id), Number(x.netWeight) || 0])); } catch { /* ohne Schnappschuss */ } }
      const { id, ...rest } = treffer; const neuJob = { ...rest, status: 'druckt', drucker: d.id, gestartet: jetzt, automatisch: true, slots: [], ...(schnappschuss ? { schnappschuss } : {}) };
      Object.assign(treffer, neuJob); await speichern(r, 'drucke', id, neuJob);
    } else {
      // Ohne geplante Platte: Druck automatisch im Verlauf festhalten (Gewicht kommt beim U1 aus der G-Code-Datei)
      const gw = Array.isArray(d.gewichte) ? (d.gewichte as (number | null)[]) : null;
      const filamente = gw && gw.some((g) => Number(g) > 0) ? gw.map((g, i) => ({ gramm: Number(g) || 0, typ: d.ams?.[i]?.typ, farbe: d.ams?.[i]?.farbe })).filter((f) => f.gramm > 0) : [];
      const neuJob = { quelle: 'auto', name: String(d.datei || 'Druck').replace(/\.(gcode\.)?3mf$|\.gcode$/i, ''), dateiname: d.datei || '', drucker: d.id, status: 'druckt', gestartet: jetzt, automatisch: true, slots: [],
        gramm: Number(d.gewicht) || 0, filamente, angelegt: jetzt };
      const id = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      await speichern(r, 'drucke', id, neuJob); jobs.push({ id, ...neuJob } as Job);
    }
  }
  // Benutzte AMS-Fächer während des Drucks mitschreiben (nur bei Änderung)
  for (const d of laufend) {
    const job = jobs.find((j) => j.status === 'druckt' && j.drucker === d.id); if (!job) continue;
    const slots = job.slots || []; let neuGesehen = false;
    for (const s of d.ams || []) if (s.aktiv && !slots.some((x) => x.slot === s.slot)) { slots.push({ slot: s.slot, typ: s.typ, farbe: s.farbe, uuid: s.uuid }); neuGesehen = true; }
    if (neuGesehen) { const { id, ...rest } = job; await speichern(r, 'drucke', id, { ...rest, slots }); job.slots = slots; }
  }
  for (const d of beendet) {
    const job = jobs.find((j) => j.status === 'druckt' && j.drucker === d.id);
    if (!job) continue;
    const { id, ...rest } = job;
    if (d.zustand !== 'fertig') { await speichern(r, 'drucke', id, { ...rest, status: 'abgebrochen', beendet: jetzt, automatisch: true }); continue; }
    const posten = postenFuer(job, vorher(d.id)?.ams || []);
    const abzug = posten.length ? await abziehen(r, d.id, posten, rest.schnappschuss as Record<string, number> | undefined, id) : [];
    // Geplante Drucke mit Teileliste: erst nach der Prüfung („Hat alles geklappt?“) erledigt
    const pruefen = rest.quelle === 'plan' && Array.isArray(rest.objekte) && rest.objekte.length > 0;
    await speichern(r, 'drucke', id, { ...rest, status: pruefen ? 'pruefen' : 'fertig', fertig: jetzt, automatisch: true, abzug });
  }
}

async function erledigtMelden(r: NonNullable<ReturnType<typeof db>>, erledigt: unknown) {
  if (!Array.isArray(erledigt) || !erledigt.length) return;
  const liste = (await r.get<Auftrag[]>(AUFTRAEGE)) || [];
  const ids = new Set<string>(); let angelegt = 0, fehler = 0;
  for (const e of erledigt.slice(0, 100) as { id?: string; ok?: boolean; status?: number; text?: string }[]) {
    const a = liste.find((x) => x.id === e.id); if (!a) continue;
    ids.add(a.id);
    if (a.zweck === 'anlegen') { if (e.ok) angelegt++; else fehler++; }
    if (a.jobId) {
      const job = await holen<Job>(r, 'drucke', a.jobId);
      if (job) {
        const abzug = (job.abzug as Record<string, unknown>[] || []).map((p) => (p.auftrag === a.id ? { ...p, stand: e.ok ? 'erledigt' : 'fehler', text: e.ok ? a.text : clip(e.text || `Bambu antwortet ${e.status}`, 200) } : p));
        await speichern(r, 'drucke', a.jobId, { ...job, abzug });
      }
    }
  }
  if (angelegt || fehler) { const st = (await r.get<{ ok?: number; fehler?: number }>(ANGELEGT)) || {}; await r.set(ANGELEGT, { ...st, ok: (st.ok || 0) + angelegt, fehler: (st.fehler || 0) + fehler }); }
  if (ids.size) { await r.set(AUFTRAEGE, liste.filter((a) => !ids.has(a.id))); await r.set(JETZT, 1, { ex: 300 }); }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  const r = db(); if (!r) return fail(res, 503, 'db', 'Datenbank nicht eingerichtet');

  if (req.method === 'POST' && req.headers['x-lf-bruecke']) {
    if (!geheimOk(req)) return fail(res, 401, 'unauthorized', 'Brücke nicht berechtigt');
    const b = (req.body || {}) as { drucker?: unknown; kameras?: unknown; nurPing?: unknown; filament?: { ok?: unknown; fehler?: unknown; roh?: unknown }; erledigt?: unknown; version?: unknown; suche?: unknown; befehle?: unknown[] };
    const [zuschauer, konto] = await Promise.all([r.get(ZUSCHAUER), kontoHolen(r)]);
    const version = clip(b.version, 20);
    const antworten = async () => ({
      ok: true, kamera: Boolean(zuschauer), filamentJetzt: Boolean(await r.get(JETZT)), auftraege: [] as Auftrag[],
      snapmaker: (await r.get<{ url: string; zeit: string }>(U1URL)) || U1_STANDARD, // im CRM eingetragene Adresse des U1
      befehle: /^\d+\.\d+\.\d+$/.test(version) && neuerAls(version, '2.2.99') ? await befehleAbholen(r) : [],
      // Ab Brücke 2.1: Bambu-Anfragen laufen über das Heimnetz. Dafür bekommt die Brücke den Zugangsschlüssel und die offenen Aufträge.
      ...(konto && /^\d+\.\d+\.\d+$/.test(version) && neuerAls(version, '2.0.99') ? { bambu: { token: konto.token }, auftraege: ((await r.get<Auftrag[]>(AUFTRAEGE)) || []).slice(0, 25) } : {}),
    });
    if (b.nurPing === true) { await r.set(LIVE, { ...((await r.get<Record<string, unknown>>(LIVE)) || {}), version }, { keepTtl: true }); return res.json(await antworten()); }
    const neu = (Array.isArray(b.drucker) ? b.drucker.slice(0, 12) : []).map((d) => bereinigen(d as Record<string, unknown>)).filter(Boolean).filter((d, i, l) => l.findIndex((x) => x!.id === d!.id) === i) as Live[];
    const alt = ((await r.get<{ drucker?: Live[] }>(LIVE))?.drucker) || [];
    if (Array.isArray(b.befehle) && b.befehle.length) {
      const alt = (await r.get<Record<string, unknown>[]>(BEFEHL_ERG)) || [];
      const neuErg = (b.befehle as Record<string, unknown>[]).slice(0, 20).map((x) => ({ id: clip(x.id, 40), ok: x.ok === true, text: clip(x.text, 240), zeit: new Date().toISOString() }));
      await r.set(BEFEHL_ERG, [...alt, ...neuErg].slice(-30), { ex: 3600 });
      // Druckstart fehlgeschlagen: Auftrag zurück in die Planung
      for (const e of neuErg) {
        const jobId = await r.get<string>(befehlJobKey(e.id)); if (!jobId) continue;
        await r.del(befehlJobKey(e.id));
        const job = await holen<Job>(r, 'drucke', jobId);
        if (job && job.status === 'gesendet') await speichern(r, 'drucke', jobId, e.ok ? { ...job, startText: e.text } : { ...job, status: 'geplant', fehler: e.text || 'Start fehlgeschlagen', gesendet: undefined });
      }
    }
    const sb = b.suche as Record<string, unknown> | undefined;
    const suche = sb && typeof sb === 'object' ? { stand: clip(sb.stand, 20), zeit: clip(sb.zeit, 30), netze: Array.isArray(sb.netze) ? sb.netze.slice(0, 6).map((n) => clip(n, 20)) : [], text: clip(sb.text, 200) } : undefined;
    await r.set(LIVE, { zeit: new Date().toISOString(), drucker: neu, version, ...(suche ? { suche } : {}) }, { ex: 600 });
    if (b.kameras && typeof b.kameras === 'object') {
      for (const [id, bild] of Object.entries(b.kameras as Record<string, unknown>).slice(0, 12)) {
        if (typeof bild === 'string' && bild.length < 600_000 && /^[A-Za-z0-9+/=]+$/.test(bild.slice(0, 200))) await r.set(camKey(id), { bild, zeit: new Date().toISOString() }, { ex: 90 });
      }
    }
    if (b.filament && typeof b.filament === 'object' && konto) { // Bestand aus dem Heimnetz
      const altB = (await r.get<Bestand>(FILAMENT)) || { ok: false, verbunden: true };
      if (Array.isArray(b.filament.roh)) {
        const roh = (b.filament.roh as RohSpule[]).slice(0, 500).filter((x) => x && typeof x === 'object' && x.id != null);
        await r.set(ROH, roh);
        await r.set(FILAMENT, { ok: true, verbunden: true, email: konto.email, ablauf: konto.ablauf, spulen: fuerCrm(roh, neu), stand: new Date().toISOString(), quelle: 'bruecke' });
      } else await r.set(FILAMENT, { ...altB, ok: false, verbunden: true, fehler: clip(b.filament.fehler, 200) });
      await r.del(JETZT);
    }
    try { await erledigtMelden(r, b.erledigt); } catch (e) { console.error('Werkstatt-Abzug', e instanceof Error ? e.message : e); }
    try { await uebergaenge(r, alt, neu); } catch (e) { console.error('Werkstatt-Übergang', e instanceof Error ? e.message : e); }
    return res.json(await antworten());
  }

  if (req.method === 'POST') {
    if (!sameOrigin(req)) return fail(res, 403, 'origin', 'Nicht erlaubt');
    if (!(await requireAuth(req, res))) return;
    const b = (req.body || {}) as { aktion?: string; jobId?: string; drucker?: string; posten?: unknown; email?: unknown; passwort?: unknown; code?: unknown; url?: unknown; befehl?: unknown; wert?: unknown };
    try {
      if (b.aktion === 'bambuLogin' || b.aktion === 'bambuCode') {
        const k = 'lf:bambu:versuche'; const n = await r.incr(k); if (n === 1) await r.expire(k, 900);
        if (n > 12) return fail(res, 429, 'limit', 'Zu viele Versuche. Bitte in 15 Minuten erneut.');
        const email = clip(b.email, 120).trim();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(res, 400, 'email', 'Bitte die E-Mail deines Bambu-Kontos eingeben.');
        const erg = b.aktion === 'bambuLogin' ? await anmelden(r, email, String(b.passwort || '')) : await mitCode(r, email, clip(b.code, 12).replace(/\s/g, ''));
        if ('konto' in erg) { await r.del(k); const best = await bestandLaden(r, true); return res.json({ ok: true, filament: best }); }
        return res.json({ ok: true, code: true });
      }
      if (b.aktion === 'befehl') {
        const drucker = clip(b.drucker, 60); const befehl = clip((b as { befehl?: unknown }).befehl, 20);
        if (!BEFEHLE_OK.has(befehl)) return res.status(400).json({ error: 'Unbekannter Befehl' });
        const live = (await r.get<{ drucker?: Live[]; version?: string; zeit?: string }>(LIVE)) || {};
        const d = (live.drucker || []).find((x) => x.id === drucker);
        if (!d) return res.status(404).json({ error: 'Drucker nicht gefunden' });
        if (!live.version || !neuerAls(live.version, '2.2.99')) return res.status(409).json({ error: 'Die Druckerbrücke braucht dafür Version 2.3. Sie aktualisiert sich stündlich selbst.' });
        if (!live.zeit || Date.now() - Date.parse(live.zeit) > 120_000) return res.status(409).json({ error: 'Die Druckerbrücke meldet sich gerade nicht.' });
        const wert = (b as { wert?: unknown }).wert;
        if (befehl === 'drucken') {
          if (!neuerAls(live.version, '2.3.99')) return res.status(409).json({ error: 'Zum Starten braucht die Druckerbrücke Version 2.4. Sie aktualisiert sich stündlich selbst.' });
          if (!(d.steuerung as string[] | undefined)?.includes('drucken')) return res.status(409).json({ error: 'Dieser Drucker kann noch keine Dateien vom CRM annehmen.' });
          if (!['frei', 'fertig'].includes(d.zustand)) return res.status(409).json({ error: d.zustand === 'offline' ? 'Der Drucker ist offline.' : 'Der Drucker ist gerade beschäftigt.' });
          const jobId = clip((wert as { job?: unknown } | undefined)?.job, 60);
          const job = jobId ? await holen<Job>(r, 'drucke', jobId) : null;
          if (!job) return res.status(404).json({ error: 'Druckauftrag nicht gefunden' });
          if (!['geplant', 'abgebrochen'].includes(String(job.status))) return res.status(409).json({ error: 'Dieser Druck läuft schon oder ist erledigt.' });
          const datei = job.datei as { url?: string; name?: string; typ?: string } | undefined;
          if (!datei?.url || !BLOB_URL.test(datei.url)) return res.status(400).json({ error: 'Zu diesem Druck gibt es keine Datei.' });
          const bambu = typeof d.seriennummer === 'string' || /^A\d|^[B-D]\d/.test(String(d.ams?.[0]?.slot || '')) || String(d.modell || '').toLowerCase().includes('bambu');
          if (bambu && datei.typ !== '3mf') return res.status(400).json({ error: 'Bambu-Drucker brauchen die gesliced 3MF (in Bambu Studio „Druckplatte exportieren“).' });
          if (!bambu && datei.typ !== 'gcode') return res.status(400).json({ error: 'Der Snapmaker braucht eine G-Code-Datei.' });
          // AMS-Fächer nach Material und Farbe zuordnen (Bambu)
          let amsMapping: number[] = []; const zuordnung: string[] = [];
          if (bambu) {
            const faecher = (d.ams || []).filter((s) => s.typ && /^[A-D][1-4]$|^Ext$/.test(String(s.slot)));
            const fil = (Array.isArray(job.filamente) ? job.filamente : []) as { idx?: number; typ?: string; farbe?: string; gramm?: number }[];
            if (faecher.length && fil.length) {
              amsMapping = Array.from({ length: Math.max(...fil.map((f) => Number(f.idx) || 1)) }, () => -1);
              for (const f of fil) {
                const passend = faecher.filter((s) => matTyp(s.typ) === matTyp(f.typ)).sort((a, c) => abstand(a.farbe, f.farbe) - abstand(c.farbe, f.farbe));
                const s = passend[0];
                if (!s) return res.status(409).json({ error: `In ${drucker} ist kein ${matTyp(f.typ)} eingelegt (gebraucht: ${f.typ || 'Filament'}${f.farbe ? ` ${f.farbe}` : ''}).` });
                const slot = String(s.slot);
                amsMapping[(Number(f.idx) || 1) - 1] = slot === 'Ext' ? 254 : (slot.charCodeAt(0) - 65) * 4 + Number(slot[1]) - 1;
                zuordnung.push(`${f.typ || 'Filament'} → ${slot}${abstand(s.farbe, f.farbe) > 120 ? ' (Farbe weicht ab)' : ''}`);
              }
            }
          }
          const eintrag: Befehl = { id: 'bf' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), drucker, befehl, angelegt: new Date().toISOString(), ablauf: new Date(Date.now() + 120_000).toISOString(),
            wert: { url: datei.url, name: String(job.name || datei.name || 'druck'), titel: String(job.name || ''), platte: Number(job.platte) || 1, amsMapping, skip: Array.isArray(job.skip) ? job.skip : [] } };
          const liste = ((await r.get<Befehl[]>(BEFEHLE)) || []).filter((x) => Date.parse(x.ablauf) > Date.now());
          await r.set(BEFEHLE, [...liste, eintrag].slice(-20), { ex: 300 });
          await r.set(befehlJobKey(eintrag.id), jobId, { ex: 3600 });
          const { id: _i, ...rest } = job;
          await speichern(r, 'drucke', jobId, { ...rest, status: 'gesendet', drucker, gesendet: new Date().toISOString(), fehler: '', zuordnung });
          await r.set(ZUSCHAUER, 1, { ex: 120 });
          return res.json({ ok: true, id: eintrag.id, zuordnung });
        }
        const eintrag: Befehl = { id: 'bf' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), drucker, befehl, wert: befehl === 'licht' ? wert === true : befehl === 'tempo' ? Math.min(4, Math.max(1, Math.round(Number(wert) || 2))) : undefined, angelegt: new Date().toISOString(), ablauf: new Date(Date.now() + 90_000).toISOString() };
        const liste = ((await r.get<Befehl[]>(BEFEHLE)) || []).filter((x) => Date.parse(x.ablauf) > Date.now());
        await r.set(BEFEHLE, [...liste, eintrag].slice(-20), { ex: 300 });
        return res.json({ ok: true, id: eintrag.id });
      }
      if (b.aktion === 'dateiLoeschen') {
        const url = clip(b.url, 400);
        if (!BLOB_URL.test(url)) return res.status(400).json({ error: 'Ungültige Datei' });
        const benutzt = (await alle<Job>(r, 'drucke')).some((j) => (j.datei as { url?: string } | undefined)?.url === url);
        if (!benutzt && process.env.BLOB_READ_WRITE_TOKEN) { try { const { del } = await import('@vercel/blob'); await del(url); } catch (e) { console.error('Blob löschen', e instanceof Error ? e.message : e); } }
        return res.json({ ok: true, geloescht: !benutzt });
      }
      if (b.aktion === 'snapmakerAdresse') {
        let url = clip(b.url, 80).trim(); if (url && !/^https?:\/\//i.test(url)) url = 'http://' + url;
        if (url && !/^https?:\/\/(10|192\.168|172\.(1[6-9]|2\d|3[01]))\.[\d.]+(:\d{2,5})?\/?$/.test(url)) return res.status(400).json({ error: 'Bitte die IP-Adresse aus deinem Heimnetz eintragen, z. B. 192.168.178.60' });
        if (url) await r.set(U1URL, { url: url.replace(/\/$/, ''), zeit: new Date().toISOString() }); else await r.del(U1URL);
        return res.json({ ok: true });
      }
      if (b.aktion === 'bambuNeuerCode') { await neuerCode(clip(b.email, 120).trim()); return res.json({ ok: true }); }
      if (b.aktion === 'bambuTrennen') { await r.del('lf:bambu:konto'); await r.del(ROH); await r.set(FILAMENT, { ok: false, verbunden: false }); return res.json({ ok: true }); }
      if (b.aktion === 'filament') return res.json({ ok: true, filament: await bestandLaden(r, true) });
      if (b.aktion === 'lagerAnlegen') {
        if (!(await kontoHolen(r))) return fail(res, 400, 'bambu', 'Erst mit dem Bambu-Konto verbinden.');
        if (!(await brueckeCloud(r))) return fail(res, 400, 'bruecke', 'Dafür braucht es die neue Druckerbrücke (Version 2.1).');
        const st = await r.get<{ am?: string; anzahl?: number }>(ANGELEGT);
        if (st?.am && b.drucker !== 'nochmal') return fail(res, 409, 'schon', `Das Lager wurde am ${new Date(st.am).toLocaleDateString('de-DE')} schon übertragen (${st.anzahl} Spulen).`);
        const lager = (await alle<LagerSpule>(r, 'lager')).filter((x) => x.material);
        const neu = lager.map((x) => ({ methode: 'POST' as const, body: lagerZuBambu(x), zweck: 'anlegen' as const, text: [x.material, x.farbe].filter(Boolean).join(' ') }));
        await auftraegeAnhaengen(r, neu);
        await r.set(ANGELEGT, { am: new Date().toISOString(), anzahl: neu.length, ok: 0, fehler: 0 });
        return res.json({ ok: true, anzahl: neu.length });
      }
      if (b.aktion === 'abzug') {
        const posten = (Array.isArray(b.posten) ? b.posten.slice(0, 16) : []).map((p: Record<string, unknown>) => ({
          spule: clip(p.spule, 40) || undefined, slot: clip(p.slot, 8) || undefined, typ: clip(p.typ, 24), farbe: hex(p.farbe), gramm: Math.max(0, Math.min(5000, Number(p.gramm) || 0)),
        })).filter((p) => p.gramm > 0 && (p.spule || p.slot));
        const abzug = posten.length ? await abziehen(r, clip(b.drucker, 60), posten) : [];
        return res.json({ ok: true, abzug });
      }
    } catch (e) {
      if (e instanceof BambuFehler) return fail(res, e.status === 409 ? 400 : e.status === 401 ? 400 : 502, 'bambu', e.status === 401 ? 'E-Mail, Passwort oder Code stimmt nicht.' : e.message);
      throw e;
    }
    return fail(res, 400, 'aktion', 'Unbekannte Aktion');
  }

  if (req.method === 'GET') {
    if (!(await requireAuth(req, res))) return;
    const kamera = typeof req.query.kamera === 'string' ? req.query.kamera.slice(0, 60) : '';
    if (kamera) return res.json((await r.get(camKey(kamera))) || { bild: null });
    await r.set(ZUSCHAUER, 1, { ex: 30 });
    const [live, filament, angelegt, auftraege, u1, erg] = await Promise.all([r.get(LIVE), bestandLaden(r), r.get(ANGELEGT), r.get<Auftrag[]>(AUFTRAEGE), r.get<{ url: string }>(U1URL), r.get<{ zeit: string }[]>(BEFEHL_ERG)]);
    return res.json({ ...((live as object) || { zeit: null, drucker: [] }), filament, lagerAngelegt: angelegt || null, offeneAuftraege: (auftraege || []).length, snapmakerUrl: (u1 || U1_STANDARD).url,
      befehlErgebnisse: (erg || []).filter((x) => Date.now() - Date.parse(x.zeit) < 10 * 60_000) });
  }
  return fail(res, 405, 'method', 'Nur GET oder POST');
}
