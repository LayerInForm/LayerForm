import { createHash, timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { db, fail, requireAuth, sameOrigin } from '../_lib/intern.js';
import { alle, holen, speichern } from '../_lib/crm.js';
import { BambuFehler, ROH, anmelden, kontoHolen, mitCode, neuerCode, spuleSetzen, spulenHolen, type RohSpule } from '../_lib/bambu.js';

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
const LIVE = 'lf:live:status', ZUSCHAUER = 'lf:live:viewer', FILAMENT = 'lf:live:filament', AUFTRAEGE = 'lf:live:auftraege';
const camKey = (id: string) => 'lf:live:cam:' + createHash('sha1').update(id).digest('hex').slice(0, 16);
const ZUSTAENDE = new Set(['frei', 'druckt', 'pause', 'fertig', 'fehler', 'offline', 'vorbereitung']);

type Posten = { slot?: string; uuid?: string; spule?: string; typ?: string; farbe?: string; gramm: number };
type Auftrag = { id: string; art: 'abzug'; drucker: string; jobId?: string; posten: Posten[]; angelegt: string; versuche?: number };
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
  return out;
}
function fuerCrm(roh: RohSpule[], live: Live[]) {
  const z = zuordnen(roh, live);
  return roh.map((s) => spuleBereinigen({
    id: String(s.id), typ: s.filamentType, name: s.filamentName, hersteller: s.filamentVendor, farbe: '#' + String(s.color || '').replace('#', '').slice(0, 6),
    farben: Array.isArray(s.colors) ? s.colors.map((c) => '#' + String(c).replace('#', '').slice(0, 6)) : [], rest: s.netWeight != null ? Number(s.netWeight) : null, gesamt: s.totalNetWeight != null ? Number(s.totalNetWeight) : null,
    imDrucker: imDrucker(s), leer: s.depleted === true || s.depleted === 1, drucker: z.get(String(s.id))?.drucker || '', slot: imDrucker(s) && s.amsId != null ? slotName(s.amsId, s.slotId) : '', rfid: Boolean(s.RFID), notiz: s.note,
  }));
}
type Bestand = { ok: boolean; verbunden: boolean; email?: string; ablauf?: string; spulen?: ReturnType<typeof spuleBereinigen>[]; stand?: string; fehler?: string; versucht?: string };
async function bestandLaden(r: NonNullable<ReturnType<typeof db>>, sofort = false): Promise<Bestand> {
  const konto = await kontoHolen(r); const alt = (await r.get<Bestand>(FILAMENT)) || { ok: false, verbunden: false };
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
async function abziehen(r: NonNullable<ReturnType<typeof db>>, druckerId: string, posten: Posten[], schnappschuss?: Record<string, number>) {
  const konto = await kontoHolen(r);
  if (!konto) return posten.map((p) => ({ ...p, stand: 'fehler', text: 'Bambu-Konto nicht verbunden' }));
  let roh: RohSpule[];
  try { roh = await spulenHolen(r, konto); } catch (e) { return posten.map((p) => ({ ...p, stand: 'fehler', text: e instanceof Error ? e.message : 'Fehler' })); }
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
    try { await spuleSetzen(konto, s, neu); s.netWeight = neu; out.push({ ...p, spule: String(s.id), stand: 'erledigt', text: `${s.filamentName || s.filamentType}: ${jetzt} → ${neu} g` }); }
    catch (e) { out.push({ ...p, spule: String(s.id), stand: 'fehler', text: e instanceof Error ? e.message : 'Fehler' }); }
  }
  await r.del(FILAMENT); // beim nächsten Abruf frisch laden
  return out;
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
    const wartend = jobs.filter((j) => j.status === 'wartend' || j.status === 'geplant');
    const treffer = wartend.find((j) => st && (stamm(j.datei?.name) === st || stamm(j.name) === st || stamm(j.dateiname) === st))
      || (wartend.filter((j) => j.drucker === d.id && j.status === 'wartend').length === 1 ? wartend.find((j) => j.drucker === d.id && j.status === 'wartend') : undefined);
    if (treffer) {
      let schnappschuss: Record<string, number> | undefined;
      const konto = await kontoHolen(r);
      if (konto) { try { schnappschuss = Object.fromEntries((await spulenHolen(r, konto)).map((x) => [String(x.id), Number(x.netWeight) || 0])); } catch { /* ohne Schnappschuss */ } }
      const { id, ...rest } = treffer; const neuJob = { ...rest, status: 'druckt', drucker: d.id, gestartet: jetzt, automatisch: true, slots: [], ...(schnappschuss ? { schnappschuss } : {}) };
      Object.assign(treffer, neuJob); await speichern(r, 'drucke', id, neuJob);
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
    const abzug = posten.length ? await abziehen(r, d.id, posten, rest.schnappschuss as Record<string, number> | undefined) : [];
    await speichern(r, 'drucke', id, { ...rest, status: 'fertig', fertig: jetzt, automatisch: true, abzug });
  }
}

async function erledigtMelden(r: NonNullable<ReturnType<typeof db>>, erledigt: unknown) {
  if (!Array.isArray(erledigt) || !erledigt.length) return;
  const liste = (await r.get<Auftrag[]>(AUFTRAEGE)) || [];
  const ids = new Set<string>();
  for (const e of erledigt.slice(0, 50) as { id?: string; ok?: boolean; text?: string; posten?: { stand?: string; text?: string }[] }[]) {
    const a = liste.find((x) => x.id === e.id); if (!a) continue;
    ids.add(a.id);
    if (a.jobId) {
      const job = await holen<Job>(r, 'drucke', a.jobId);
      if (job) {
        const abzug = (job.abzug as Record<string, unknown>[] || []).map((p, i) => (p.auftrag === a.id ? { ...p, stand: clip(e.posten?.[i]?.stand || (e.ok ? 'erledigt' : 'fehler'), 20), text: clip(e.posten?.[i]?.text || e.text, 200) } : p));
        await speichern(r, 'drucke', a.jobId, { ...job, abzug });
      }
    }
  }
  if (ids.size) await r.set(AUFTRAEGE, liste.filter((a) => !ids.has(a.id)));
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  const r = db(); if (!r) return fail(res, 503, 'db', 'Datenbank nicht eingerichtet');

  if (req.method === 'POST' && req.headers['x-lf-bruecke']) {
    if (!geheimOk(req)) return fail(res, 401, 'unauthorized', 'Brücke nicht berechtigt');
    const b = (req.body || {}) as { drucker?: unknown; kameras?: unknown; nurPing?: unknown; filament?: { ok?: unknown; fehler?: unknown; spulen?: unknown }; erledigt?: unknown; version?: unknown };
    const zuschauer = await r.get(ZUSCHAUER);
    try { await erledigtMelden(r, b.erledigt); } catch (e) { console.error('Werkstatt-Abzug', e instanceof Error ? e.message : e); }
    // Filament und Abzug macht das CRM selbst; die Brücke bekommt keine Aufträge mehr.
    const antwort = { ok: true, kamera: Boolean(zuschauer), filamentJetzt: false, auftraege: [] as Auftrag[] };
    if (b.nurPing === true) return res.json(antwort);
    const neu = (Array.isArray(b.drucker) ? b.drucker.slice(0, 12) : []).map((d) => bereinigen(d as Record<string, unknown>)).filter(Boolean) as Live[];
    const alt = ((await r.get<{ drucker?: Live[] }>(LIVE))?.drucker) || [];
    await r.set(LIVE, { zeit: new Date().toISOString(), drucker: neu, version: clip(b.version, 20) }, { ex: 600 });
    if (b.kameras && typeof b.kameras === 'object') {
      for (const [id, bild] of Object.entries(b.kameras as Record<string, unknown>).slice(0, 12)) {
        if (typeof bild === 'string' && bild.length < 600_000 && /^[A-Za-z0-9+/=]+$/.test(bild.slice(0, 200))) await r.set(camKey(id), { bild, zeit: new Date().toISOString() }, { ex: 90 });
      }
    }
    try { await uebergaenge(r, alt, neu); } catch (e) { console.error('Werkstatt-Übergang', e instanceof Error ? e.message : e); }
    return res.json(antwort);
  }

  if (req.method === 'POST') {
    if (!sameOrigin(req)) return fail(res, 403, 'origin', 'Nicht erlaubt');
    if (!(await requireAuth(req, res))) return;
    const b = (req.body || {}) as { aktion?: string; jobId?: string; drucker?: string; posten?: unknown; email?: unknown; passwort?: unknown; code?: unknown };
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
      if (b.aktion === 'bambuNeuerCode') { await neuerCode(clip(b.email, 120).trim()); return res.json({ ok: true }); }
      if (b.aktion === 'bambuTrennen') { await r.del('lf:bambu:konto'); await r.del(ROH); await r.set(FILAMENT, { ok: false, verbunden: false }); return res.json({ ok: true }); }
      if (b.aktion === 'filament') return res.json({ ok: true, filament: await bestandLaden(r, true) });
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
    const [live, filament] = await Promise.all([r.get(LIVE), bestandLaden(r)]);
    return res.json({ ...((live as object) || { zeit: null, drucker: [] }), filament });
  }
  return fail(res, 405, 'method', 'Nur GET oder POST');
}
