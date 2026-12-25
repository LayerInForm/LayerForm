import type { VercelRequest, VercelResponse } from '@vercel/node';
import { db, fail, requireAuth } from '../_lib/intern.js';
import { SAMMLUNGEN, alle, bump, dauerauftraegeAusfuehren, indexKontakt, kontaktSichern, naechsteKundennr, speichern, type Kontakt } from '../_lib/crm.js';

/**
 * Dokumentspeicher für den internen Bereich (nur mit gültiger Sitzung).
 * Dokumente liegen als JSON unter "lf:doc:<pfad>", jede Sammlung hat eine Liste ihrer IDs unter "lf:col:<sammlung>".
 * Pfade werden streng geprüft (feste Sammlungen, IDs nur aus Buchstaben, Ziffern, . _ -). Es gibt keine Abfragesprache,
 * die man über Eingaben manipulieren könnte: jeder Zugriff ist ein einzelner Schlüssel.
 * ops: rev | list | get | set | update | delete | kundenstamm | dauerauftrag-jetzt
 */
const COLLECTIONS = new Set<string>(SAMMLUNGEN);
const ID = /^[\w.-]{1,120}$/;
const okPath = (p: string, kind: 'doc' | 'col') => {
  const parts = p.split('/');
  if (kind === 'col') return parts.length === 1 && COLLECTIONS.has(parts[0]);
  return parts.length === 2 && COLLECTIONS.has(parts[0]) && ID.test(parts[1]);
};
const MAX = 400_000;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return fail(res, 405, 'method', 'Nur POST');
  if (!(await requireAuth(req, res))) return;
  const r = db();
  if (!r) return fail(res, 503, 'db_not_configured', 'Datenbank nicht eingerichtet');
  const { op, path, data } = (req.body || {}) as { op?: string; path?: string; data?: Record<string, unknown> };
  const p = String(path || '');
  try {
    if (op === 'rev') return res.json({ rev: (await r.hgetall('lf:rev')) || {} });
    if (op === 'list') {
      if (!okPath(p, 'col')) return fail(res, 400, 'bad_request', 'Ungültige Sammlung');
      return res.json({ docs: (await alle(r, p)).map(({ id, ...d }) => ({ id, data: d })) });
    }
    if (op === 'dauerauftrag-jetzt') {
      const id = String((req.body || {}).id || '');
      if (!/^[\w.-]{1,120}$/.test(id)) return fail(res, 400, 'bad_request', 'Ungültige ID');
      return res.json({ ok: true, erstellt: await dauerauftraegeAusfuehren(r, undefined, { id, sofort: true }) });
    }
    if (op === 'kundenstamm') {
      // Baut den Kundenstamm aus allen Aufträgen auf (wiederholbar, verknüpft jeden Auftrag mit seinem Kunden).
      const auftraege = await alle<Record<string, unknown>>(r, 'kunden');
      let verknuepft = 0, neu = 0;
      for (const a of auftraege) {
        if (a.kontaktId) continue;
        if (!a.email && !a.telefon && !a.name) continue;
        const adr = String(a.adresse || '');
        const k = await kontaktSichern(r, {
          name: String(a.name || ''), email: String(a.email || ''), telefon: String(a.telefon || ''), firma: String(a.firma || ''),
          adresse: adr, kundentyp: String(a.kundentyp || ''), quelle: String(a.quelle || a.kanal || 'bestand'),
          letzteAnfrage: String(a.statusSeit || a.letzteAktivitaet || ''),
        });
        const { id, ...rest } = a;
        await r.set(`lf:doc:kunden/${id}`, { ...rest, kontaktId: k.id, kundennr: k.kundennr });
        verknuepft++; if (k.neu) neu++;
      }
      if (verknuepft) await bump(r, 'kunden');
      return res.json({ ok: true, verknuepft, neu });
    }
    if (!okPath(p, 'doc')) return fail(res, 400, 'bad_request', 'Ungültiger Pfad');
    const [col, id] = p.split('/');
    const key = `lf:doc:${p}`;
    if (op === 'get') return res.json({ data: (await r.get(key)) ?? null });
    // Rechnungen sind festgeschrieben: ändern, stornieren und bezahlt melden nur über /api/intern/rechnung
    if (col === 'rechnungen') return fail(res, 403, 'readonly', 'Rechnungen lassen sich nicht direkt ändern. Für Korrekturen bitte stornieren.');
    if (op === 'set' || op === 'update') {
      if (!data || typeof data !== 'object' || Array.isArray(data)) return fail(res, 400, 'bad_request', 'Daten fehlen');
      let next: Record<string, unknown> = data;
      if (op === 'update') {
        const cur = await r.get<Record<string, unknown>>(key);
        if (!cur) return fail(res, 404, 'not_found', 'Dokument fehlt');
        next = { ...cur, ...data };
      }
      delete next.id;
      if (JSON.stringify(next).length > MAX) return fail(res, 413, 'too_large', 'Eintrag zu groß (z. B. zu viele Nachrichten oder Kalkulationen)');
      if (col === 'kontakte' && !next.kundennr) next.kundennr = await naechsteKundennr(r);
      await speichern(r, col, id, next);
      if (col === 'kontakte') await indexKontakt(r, id, next as Kontakt);
      return res.json({ ok: true, data: next });
    }
    if (op === 'delete') { await r.del(key); await r.srem(`lf:col:${col}`, id); await bump(r, col); return res.json({ ok: true }); }
    return fail(res, 400, 'bad_request', 'Unbekannte Aktion');
  } catch (e) {
    console.error('db', e instanceof Error ? e.message : e);
    return fail(res, 500, 'server_unavailable', 'Datenbankfehler');
  }
}
