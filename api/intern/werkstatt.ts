import { createHash, timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { db, fail, requireAuth, sameOrigin } from '../_lib/intern.js';
import { alle, holen, neueId, speichern } from '../_lib/crm.js';

/**
 * Live-Werkstatt. Die Druckerbrücke im Heimnetz meldet hier Druckerstatus, Kamerabilder und den
 * Filamentbestand aus dem Bambu-Filamentmanager (Cloud). Das CRM selbst speichert kein Filament mehr.
 *
 *  POST (Brücke, Kopf X-LF-Bruecke: WERKSTATT_SECRET)
 *       { drucker:[…], kameras?:{id:base64}, filament?:{ok, fehler?, spulen:[…]}, erledigt?:[{id, ok, text}], nurPing? }
 *       ← { ok, kamera, filamentJetzt, auftraege:[{id, art:'abzug', drucker, posten:[{slot?, uuid?, spule?, typ, farbe, gramm}]}] }
 *       Erkennt Druckstart (Platte aus der Warteschlange → „druckt“) und Druckende (→ „fertig“ + Abzugsauftrag an die Brücke,
 *       die das Gewicht im Bambu-Filamentmanager abzieht, falls Bambu es nicht schon selbst getan hat).
 *  POST (CRM, angemeldet) { aktion:'abzug', jobId?, drucker, posten:[…] }  → Abzug von Hand (z. B. „Fertig melden“)
 *                          { aktion:'filament' }                           → Brücke soll den Bestand sofort neu holen
 *  GET  (CRM, angemeldet)  → { zeit, drucker, filament }   und merkt „jemand schaut zu“ für 30 s
 *  GET  ?kamera=<id>       → { bild, zeit }
 */
const LIVE = 'lf:live:status', ZUSCHAUER = 'lf:live:viewer', FILAMENT = 'lf:live:filament', AUFTRAEGE = 'lf:live:auftraege', JETZT = 'lf:live:filamentJetzt';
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

async function auftragAnlegen(r: NonNullable<ReturnType<typeof db>>, a: Omit<Auftrag, 'id' | 'angelegt'>) {
  if (!a.posten.length) return null;
  const liste = (await r.get<Auftrag[]>(AUFTRAEGE)) || [];
  const neu: Auftrag = { ...a, id: neueId('ab'), angelegt: new Date().toISOString() };
  liste.push(neu); await r.set(AUFTRAEGE, liste.slice(-50));
  return neu;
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
    if (treffer) { const { id, ...rest } = treffer; const neuJob = { ...rest, status: 'druckt', drucker: d.id, gestartet: jetzt, automatisch: true, slots: [] }; Object.assign(treffer, neuJob); await speichern(r, 'drucke', id, neuJob); }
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
    const a = await auftragAnlegen(r, { art: 'abzug', drucker: d.id, jobId: id, posten });
    await speichern(r, 'drucke', id, { ...rest, status: 'fertig', fertig: jetzt, automatisch: true, abzug: posten.map((p) => ({ ...p, auftrag: a?.id, stand: 'offen' })) });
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
    const [zuschauer, jetztFlag] = await Promise.all([r.get(ZUSCHAUER), r.get(JETZT)]);
    if (b.filament && typeof b.filament === 'object') {
      const spulen = Array.isArray(b.filament.spulen) ? b.filament.spulen.slice(0, 400).map((s) => spuleBereinigen(s as Record<string, unknown>)) : null;
      const alt = (await r.get<Record<string, unknown>>(FILAMENT)) || {};
      await r.set(FILAMENT, { ...alt, ok: b.filament.ok === true, fehler: clip(b.filament.fehler, 200), ...(spulen ? { spulen, stand: new Date().toISOString() } : {}), geprueft: new Date().toISOString() });
      if (jetztFlag) await r.del(JETZT);
    }
    try { await erledigtMelden(r, b.erledigt); } catch (e) { console.error('Werkstatt-Abzug', e instanceof Error ? e.message : e); }
    const auftraege = ((await r.get<Auftrag[]>(AUFTRAEGE)) || []).slice(0, 10);
    const antwort = { ok: true, kamera: Boolean(zuschauer), filamentJetzt: Boolean(jetztFlag), auftraege };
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
    return res.json({ ...antwort, auftraege: ((await r.get<Auftrag[]>(AUFTRAEGE)) || []).slice(0, 10) });
  }

  if (req.method === 'POST') {
    if (!sameOrigin(req)) return fail(res, 403, 'origin', 'Nicht erlaubt');
    if (!(await requireAuth(req, res))) return;
    const b = (req.body || {}) as { aktion?: string; jobId?: string; drucker?: string; posten?: unknown };
    if (b.aktion === 'filament') { await r.set(JETZT, 1, { ex: 300 }); return res.json({ ok: true }); }
    if (b.aktion === 'abzug') {
      const posten = (Array.isArray(b.posten) ? b.posten.slice(0, 16) : []).map((p: Record<string, unknown>) => ({
        spule: clip(p.spule, 40) || undefined, slot: clip(p.slot, 8) || undefined, typ: clip(p.typ, 24), farbe: hex(p.farbe), gramm: Math.max(0, Math.min(5000, Number(p.gramm) || 0)),
      })).filter((p) => p.gramm > 0 && (p.spule || p.slot));
      const a = await auftragAnlegen(r, { art: 'abzug', drucker: clip(b.drucker, 60), jobId: clip(b.jobId, 60) || undefined, posten });
      return res.json({ ok: true, auftrag: a });
    }
    return fail(res, 400, 'aktion', 'Unbekannte Aktion');
  }

  if (req.method === 'GET') {
    if (!(await requireAuth(req, res))) return;
    const kamera = typeof req.query.kamera === 'string' ? req.query.kamera.slice(0, 60) : '';
    if (kamera) return res.json((await r.get(camKey(kamera))) || { bild: null });
    await r.set(ZUSCHAUER, 1, { ex: 30 });
    const [live, filament, auftraege] = await Promise.all([r.get(LIVE), r.get(FILAMENT), r.get<Auftrag[]>(AUFTRAEGE)]);
    return res.json({ ...((live as object) || { zeit: null, drucker: [] }), filament: filament || null, offeneAbzuege: (auftraege || []).length });
  }
  return fail(res, 405, 'method', 'Nur GET oder POST');
}
