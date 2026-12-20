import { createHash, timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { db, fail, requireAuth, sameOrigin } from '../_lib/intern.js';
import { alle, speichern } from '../_lib/crm.js';
import { bestand, nachAbzug, postenFuer, spuleFuerAbzug, type AmsSlot, type LagerSpule, type Posten } from '../_lib/filament.js';

/**
 * Live-Werkstatt.
 *  Druckerbrücke (Heimnetz) → POST mit Kopf X-LF-Bruecke: Druckerstatus, AMS, Kamerabilder. Erkennt Druckstart und -ende.
 *  Filament: lokal aus dem CRM-Lager (Sammlung „lager“) plus den AMS-Daten der Drucker. Nach einem Druck wird das Gewicht
 *  von der passenden Lager-Spule abgezogen. Kein Bambu-Konto, keine Cloud.
 *
 *  POST (CRM) { aktion:'filament' } → Bestand neu
 *             { aktion:'abzug', jobId?, drucker, posten:[{spule|slot, gramm}] }
 *  GET  (CRM) → { zeit, drucker, version, filament }   ?kamera=<id> → { bild, zeit }   ?bruecke=1 → { geheimnis } (zum Einrichten)
 */
const LIVE = 'lf:live:status', ZUSCHAUER = 'lf:live:viewer';
const camKey = (id: string) => 'lf:live:cam:' + createHash('sha1').update(id).digest('hex').slice(0, 16);
const ZUSTAENDE = new Set(['frei', 'druckt', 'pause', 'fertig', 'fehler', 'offline', 'vorbereitung']);

type Fil = { typ?: string; farbe?: string; gramm?: number };
type Job = { id: string; status?: string; drucker?: string; datei?: { name?: string }; name?: string; filamente?: Fil[]; gramm?: number; anzahl?: number; slots?: AmsSlot[]; abzug?: unknown[]; [k: string]: unknown };
type Live = { id: string; zustand: string; datei?: string; ams?: AmsSlot[]; [k: string]: unknown };
type Redis = NonNullable<ReturnType<typeof db>>;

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
    gewicht: num(s.gewicht) && Number(s.gewicht) > 0 && Number(s.gewicht) <= 10000 ? Number(s.gewicht) : null,
  })) : [];
  return {
    id, name: clip(d.name || id, 60), modell: clip(d.modell, 40), zustand, online: d.online !== false, seriennummer: clip(d.seriennummer, 40),
    fortschritt: num(d.fortschritt), restMin: num(d.restMin), datei: clip(d.datei, 160), schicht: num(d.schicht), schichten: num(d.schichten),
    duese: num(d.duese), bett: num(d.bett), fehler: clip(d.fehler, 200), ams, kamera: d.kamera === true, zeit: new Date().toISOString(),
  };
}
const stamm = (s: unknown) => String(s || '').toLowerCase().replace(/\.(gcode\.)?3mf$|\.gcode$/i, '').replace(/^.*[\\/]/, '').replace(/^lf[\s_-]+/, '').replace(/[_\s-]*plate[_\s-]*\d+$/, '').replace(/[^a-z0-9äöüß]+/g, '');

/* ---------- Filament (lokal) ---------- */
const liveDrucker = async (r: Redis) => ((await r.get<{ drucker?: Live[] }>(LIVE))?.drucker) || [];
async function bestandLaden(r: Redis, live?: Live[]) {
  const [lager, l] = await Promise.all([alle<LagerSpule>(r, 'lager'), live ? Promise.resolve(live) : liveDrucker(r)]);
  return { ok: true, verbunden: true, quelle: 'lokal', spulen: bestand(lager, l), stand: new Date().toISOString() };
}
/** Gewicht von den passenden Lager-Spulen abziehen. live = AMS-Stand, mit dem gedruckt wurde. */
async function abziehen(r: Redis, druckerId: string, posten: Posten[], live: Live[]) {
  const lager = await alle<LagerSpule>(r, 'lager'); const out: Record<string, unknown>[] = []; const jetzt = new Date().toISOString();
  for (const p of posten) {
    if (p.spule?.startsWith('ams:')) { out.push({ ...p, stand: 'fehler', text: 'Diese Spule steht noch nicht im Lager. Bitte erst unter Werkstatt → Filament übernehmen.' }); continue; }
    const s = spuleFuerAbzug(lager, live, druckerId, p);
    if (!s) { out.push({ ...p, stand: 'fehler', text: `Keine passende Spule im Lager für ${p.slot ? `Fach ${p.slot}` : p.typ || 'diesen Druck'}` }); continue; }
    const { vorher, neu, felder } = nachAbzug(s, p.gramm);
    const { id, ...rest } = s;
    await speichern(r, 'lager', id, { ...rest, ...felder, geaendert: jetzt });
    Object.assign(s, felder); // weitere Posten derselben Spule rechnen mit dem neuen Stand
    out.push({ ...p, spule: id, stand: 'erledigt', text: `${[s.material, s.farbe].filter(Boolean).join(' ') || 'Spule'}: ${vorher} → ${neu} g` });
  }
  return out;
}

async function uebergaenge(r: Redis, alt: Live[], neu: Live[]) {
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
      const { id, ...rest } = treffer; const neuJob = { ...rest, status: 'druckt', drucker: d.id, gestartet: jetzt, automatisch: true, slots: [] };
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
    const abzug = posten.length ? await abziehen(r, d.id, posten, alt) : [];
    await speichern(r, 'drucke', id, { ...rest, status: 'fertig', fertig: jetzt, automatisch: true, abzug });
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  const r = db(); if (!r) return fail(res, 503, 'db', 'Datenbank nicht eingerichtet');

  if (req.method === 'POST' && req.headers['x-lf-bruecke']) {
    if (!geheimOk(req)) return fail(res, 401, 'unauthorized', 'Brücke nicht berechtigt');
    const b = (req.body || {}) as { drucker?: unknown; kameras?: unknown; nurPing?: unknown; version?: unknown };
    const version = /^\d+\.\d+\.\d+$/.test(String(b.version || '')) ? String(b.version) : '';
    const antwort = async () => ({ ok: true, kamera: Boolean(await r.get(ZUSCHAUER)) });
    if (b.nurPing === true) { await r.set(LIVE, { ...((await r.get<Record<string, unknown>>(LIVE)) || {}), version }, { keepTtl: true }); return res.json(await antwort()); }
    const neu = (Array.isArray(b.drucker) ? b.drucker.slice(0, 12) : []).map((d) => bereinigen(d as Record<string, unknown>)).filter(Boolean) as Live[];
    const alt = await liveDrucker(r);
    await r.set(LIVE, { zeit: new Date().toISOString(), drucker: neu, version }, { ex: 600 });
    if (b.kameras && typeof b.kameras === 'object') {
      for (const [id, bild] of Object.entries(b.kameras as Record<string, unknown>).slice(0, 12)) {
        if (typeof bild === 'string' && bild.length < 600_000 && /^[A-Za-z0-9+/=]+$/.test(bild.slice(0, 200))) await r.set(camKey(id), { bild, zeit: new Date().toISOString() }, { ex: 90 });
      }
    }
    try { await uebergaenge(r, alt, neu); } catch (e) { console.error('Werkstatt-Übergang', e instanceof Error ? e.message : e); }
    return res.json(await antwort());
  }

  if (req.method === 'POST') {
    if (!sameOrigin(req)) return fail(res, 403, 'origin', 'Nicht erlaubt');
    if (!(await requireAuth(req, res))) return;
    const b = (req.body || {}) as { aktion?: string; jobId?: string; drucker?: string; posten?: unknown };
    if (b.aktion === 'filament') return res.json({ ok: true, filament: await bestandLaden(r) });
    if (b.aktion === 'abzug') {
      const posten = (Array.isArray(b.posten) ? b.posten.slice(0, 16) : []).map((p: Record<string, unknown>) => ({
        spule: clip(p.spule, 80) || undefined, slot: clip(p.slot, 8) || undefined, typ: clip(p.typ, 24), farbe: hex(p.farbe), gramm: Math.max(0, Math.min(5000, Number(p.gramm) || 0)),
      })).filter((p) => p.gramm > 0 && (p.spule || p.slot));
      const abzug = posten.length ? await abziehen(r, clip(b.drucker, 60), posten, await liveDrucker(r)) : [];
      return res.json({ ok: true, abzug });
    }
    return fail(res, 400, 'aktion', 'Unbekannte Aktion');
  }

  if (req.method === 'GET') {
    if (!(await requireAuth(req, res))) return;
    if (req.query.bruecke === '1') { // Für „Druckerbrücke einrichten“: nur angemeldete CRM-Nutzer
      const g = process.env.WERKSTATT_SECRET || '';
      return g.length >= 24 ? res.json({ geheimnis: g }) : fail(res, 503, 'secret', 'WERKSTATT_SECRET ist in Vercel nicht gesetzt');
    }
    const kamera = typeof req.query.kamera === 'string' ? req.query.kamera.slice(0, 60) : '';
    if (kamera) return res.json((await r.get(camKey(kamera))) || { bild: null });
    await r.set(ZUSCHAUER, 1, { ex: 30 });
    const live = (await r.get<{ zeit?: string; drucker?: Live[]; version?: string }>(LIVE)) || { zeit: null, drucker: [] };
    return res.json({ ...live, filament: await bestandLaden(r, live.drucker || []) });
  }
  return fail(res, 405, 'method', 'Nur GET oder POST');
}
