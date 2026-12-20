import { createHash, timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { db, fail, requireAuth } from '../_lib/intern.js';
import { alle, speichern } from '../_lib/crm.js';

/**
 * Live-Werkstatt: Die Druckerbrücke auf dem Server in der Werkstatt meldet hier Status und Kamerabilder.
 *
 *  POST (Brücke, Kopf X-LF-Bruecke: WERKSTATT_SECRET)  { drucker: [...], kameras?: { id: base64-JPEG } }
 *       → speichert den Stand (Redis, kurzlebig) und erkennt Druckstart / Druckende:
 *         Start: passender Auftrag aus der Warteschlange wird auf „druckt“ gesetzt.
 *         Ende:  laufender Auftrag wird „fertig“, die Gramm aus der 3MF werden vom Lager abgezogen.
 *       ← { ok, kamera }  kamera=true, solange jemand die Druckerübersicht offen hat (dann schickt die Brücke Bilder).
 *  GET  (CRM, angemeldet)  → { zeit, drucker }   und merkt „jemand schaut zu“ für 30 s
 *  GET  ?kamera=<id>       → { bild, zeit }      letztes Kamerabild als Base64-JPEG
 */
const LIVE = 'lf:live:status', ZUSCHAUER = 'lf:live:viewer';
const camKey = (id: string) => 'lf:live:cam:' + createHash('sha1').update(id).digest('hex').slice(0, 16);
const ZUSTAENDE = new Set(['frei', 'druckt', 'pause', 'fertig', 'fehler', 'offline', 'vorbereitung']);

type Fil = { typ?: string; farbe?: string; gramm?: number };
type Job = { id: string; status?: string; drucker?: string; datei?: { name?: string }; name?: string; filamente?: Fil[]; anzahl?: number; [k: string]: unknown };
type Spule = { id: string; ort?: string; material?: string; farbe?: string; gramm?: number | string | null; zustand?: string; [k: string]: unknown };
type Live = { id: string; zustand: string; datei?: string; [k: string]: unknown };

function geheimOk(req: VercelRequest) {
  const soll = process.env.WERKSTATT_SECRET || '';
  const ist = String(req.headers['x-lf-bruecke'] || '');
  if (soll.length < 24 || !ist) return false;
  const a = createHash('sha256').update(ist).digest(), b = createHash('sha256').update(soll).digest();
  return timingSafeEqual(a, b);
}
const clip = (s: unknown, n = 120) => String(s ?? '').slice(0, n);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function bereinigen(d: Record<string, unknown>): Live | null {
  const id = clip(d.id, 60).trim(); if (!id) return null;
  const zustand = ZUSTAENDE.has(String(d.zustand)) ? String(d.zustand) : 'offline';
  const ams = Array.isArray(d.ams) ? d.ams.slice(0, 16).map((s: Record<string, unknown>) => ({
    slot: clip(s.slot, 8), typ: clip(s.typ, 20), farbe: /^#[0-9a-f]{6}$/i.test(String(s.farbe)) ? String(s.farbe) : '', rest: num(s.rest), aktiv: s.aktiv === true,
  })) : [];
  return {
    id, name: clip(d.name || id, 60), modell: clip(d.modell, 40), zustand, online: d.online !== false,
    fortschritt: num(d.fortschritt), restMin: num(d.restMin), datei: clip(d.datei, 160), schicht: num(d.schicht), schichten: num(d.schichten),
    duese: num(d.duese), bett: num(d.bett), fehler: clip(d.fehler, 200), ams, kamera: d.kamera === true, zeit: new Date().toISOString(),
  };
}

/* --- Filament zuordnen (gleiche Logik wie im CRM) --- */
const FARBEN: [string, string][] = [['knochenweiß', '#EDE6D6'], ['babyblau', '#9FD3F0'], ['hellblau', '#9FD3F0'], ['dunkelblau', '#1E3A8A'], ['klein blue', '#002FA7'], ['dunkelgrau', '#4B5058'],
  ['transparent', '#E8EEF2'], ['vivid yellow', '#FFD400'], ['fuchsia', '#D3197F'], ['giftgrün', '#7AD63A'], ['schwarz', '#1B1D20'], ['weiß', '#FFFFFF'], ['grau', '#9AA0A6'], ['silber', '#C0C4C8'],
  ['gold', '#D4AF37'], ['rot', '#D7263D'], ['orange', '#F28C28'], ['gelb', '#FFD400'], ['grün', '#2FA84F'], ['blau', '#1F6FEB'], ['lila', '#8E44AD'], ['rosa', '#F4A6C1'], ['braun', '#8B5A2B']];
const farbHex = (n: unknown) => { const s = String(n || '').toLowerCase(); return FARBEN.find(([k]) => s.includes(k))?.[1] || null; };
const rgb = (h: string | null) => { const m = /^#?([0-9a-f]{6})/i.exec(h || ''); if (!m) return null; const v = parseInt(m[1], 16); return [v >> 16 & 255, v >> 8 & 255, v & 255]; };
const matTyp = (m: unknown) => { const u = String(m || '').toUpperCase(); return u.includes('TPU') ? 'TPU' : u.includes('PETG') ? 'PETG' : u.includes('ABS') ? 'ABS' : u.includes('ASA') ? 'ASA' : u.includes('PLA') ? 'PLA' : 'Sonstige'; };
function besteSpule(f: Fil, liste: Spule[]) {
  const a = rgb(f.farbe || '');
  const k = liste.filter((s) => matTyp(s.material) === matTyp(f.typ)).map((s) => {
    const b = rgb(farbHex(String(s.farbe || '').split('/')[0]));
    const d = a && b ? Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) + (String(s.farbe).includes('/') ? 60 : 0) : 500;
    return { s, d };
  }).sort((x, y) => x.d - y.d);
  return k[0]?.s || null;
}
const stamm = (s: unknown) => String(s || '').toLowerCase().replace(/\.(gcode\.)?3mf$|\.gcode$/i, '').replace(/^.*[\\/]/, '').replace(/[^a-z0-9äöüß]+/g, '');

async function uebergaenge(r: NonNullable<ReturnType<typeof db>>, alt: Live[], neu: Live[]) {
  const gestartet = neu.filter((d) => d.zustand === 'druckt' && !['druckt', 'pause'].includes(alt.find((a) => a.id === d.id)?.zustand || ''));
  const beendet = neu.filter((d) => d.zustand === 'fertig' && ['druckt', 'pause'].includes(alt.find((a) => a.id === d.id)?.zustand || ''));
  if (!gestartet.length && !beendet.length) return;
  const jobs = await alle<Job>(r, 'drucke');
  const jetzt = new Date().toISOString();
  for (const d of gestartet) {
    if (jobs.some((j) => j.status === 'druckt' && j.drucker === d.id)) continue;
    const st = stamm(d.datei);
    const wartend = jobs.filter((j) => j.status === 'wartend');
    const treffer = wartend.find((j) => st && (stamm(j.datei?.name) === st || stamm(j.name) === st))
      || (wartend.filter((j) => j.drucker === d.id).length === 1 ? wartend.find((j) => j.drucker === d.id) : undefined);
    if (treffer) { const { id, ...rest } = treffer; await speichern(r, 'drucke', id, { ...rest, status: 'druckt', drucker: d.id, gestartet: jetzt, automatisch: true }); }
  }
  for (const d of beendet) {
    const job = jobs.find((j) => j.status === 'druckt' && j.drucker === d.id);
    if (!job) continue;
    const spulen = (await alle<Spule>(r, 'lager')).filter((s) => s.ort === d.id);
    const abzug: Record<string, unknown>[] = [];
    for (const f of job.filamente || []) {
      const g = Math.round((Number(f.gramm) || 0) * (Number(job.anzahl) || 1) * 10) / 10;
      const s = besteSpule(f, spulen); if (!s || !g) continue;
      const rest = s.gramm == null || s.gramm === '' ? null : Math.max(0, Math.round((Number(s.gramm) - g) * 10) / 10);
      const { id, ...sr } = s;
      await speichern(r, 'lager', id, { ...sr, gramm: rest, zustand: s.zustand === 'voll' || s.zustand === 'originalverpackt' ? 'angebrochen' : s.zustand, geaendert: jetzt });
      abzug.push({ spule: id, name: [s.material, s.farbe].filter(Boolean).join(' · '), gramm: g, rest });
      s.gramm = rest;
    }
    const { id, ...rest } = job;
    await speichern(r, 'drucke', id, { ...rest, status: 'fertig', fertig: jetzt, abzug, automatisch: true });
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  const r = db(); if (!r) return fail(res, 503, 'db', 'Datenbank nicht eingerichtet');

  if (req.method === 'POST') {
    if (!geheimOk(req)) return fail(res, 401, 'unauthorized', 'Brücke nicht berechtigt');
    const b = (req.body || {}) as { drucker?: unknown; kameras?: unknown; nurPing?: unknown };
    const zuschauer = Boolean(await r.get(ZUSCHAUER));
    if (b.nurPing === true) return res.json({ ok: true, kamera: zuschauer });
    const neu = (Array.isArray(b.drucker) ? b.drucker.slice(0, 12) : []).map((d) => bereinigen(d as Record<string, unknown>)).filter(Boolean) as Live[];
    const alt = ((await r.get<{ drucker?: Live[] }>(LIVE))?.drucker) || [];
    await r.set(LIVE, { zeit: new Date().toISOString(), drucker: neu }, { ex: 600 });
    if (b.kameras && typeof b.kameras === 'object') {
      for (const [id, bild] of Object.entries(b.kameras as Record<string, unknown>).slice(0, 12)) {
        if (typeof bild === 'string' && bild.length < 600_000 && /^[A-Za-z0-9+/=]+$/.test(bild.slice(0, 200))) await r.set(camKey(id), { bild, zeit: new Date().toISOString() }, { ex: 90 });
      }
    }
    try { await uebergaenge(r, alt, neu); } catch (e) { console.error('Werkstatt-Übergang', e instanceof Error ? e.message : e); }
    return res.json({ ok: true, kamera: zuschauer });
  }

  if (req.method === 'GET') {
    if (!(await requireAuth(req, res))) return;
    const kamera = typeof req.query.kamera === 'string' ? req.query.kamera.slice(0, 60) : '';
    if (kamera) return res.json((await r.get(camKey(kamera))) || { bild: null });
    await r.set(ZUSCHAUER, 1, { ex: 30 });
    return res.json((await r.get(LIVE)) || { zeit: null, drucker: [] });
  }
  return fail(res, 405, 'method', 'Nur GET oder POST');
}
