import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Resend } from 'resend';
import type { Redis } from '@upstash/redis';
import { db, fail, requireAuth } from '../_lib/intern.js';
import { clip, heute, holen, mitNachricht, speichern, tagIso, type Nachricht } from '../_lib/crm.js';
import { euro, rechnungPdf, type Empfaenger, type Firma, type Position, type RechnungDaten } from '../_lib/rechnung-pdf.js';

/**
 * Eigene Rechnungen von LayerForm (ersetzt Lexware).
 * - Nummern laufen fortlaufend je Jahr über einen Zähler in Redis (INCR, also nie doppelt): <Präfix>-<Jahr>-<0001>.
 * - Beim Erstellen werden Inhalt und PDF festgeschrieben: das Dokument unter "rechnungen/<id>" enthält eine Kopie aller
 *   Angaben, das PDF liegt unverändert unter "lf:rechnung:pdf:<id>". Über /api/intern/db lässt sich beides nicht ändern.
 *   Änderbar sind nur Verwaltungsfelder (bezahltAm, versendetAm, storniertDurch).
 * - Korrekturen nur per Stornorechnung (eigene Nummer, negative Beträge, Verweis auf das Original).
 * Firmendaten: "meta/firma" (pflegt das CRM unter Rechnungen → Firmendaten).
 * GET  ?pdf=<id>                               PDF (application/pdf)
 * POST aktion: erstellen | senden | bezahlt | storno
 */
const ID = /^[\w.-]{1,120}$/;
const MAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const rund = (n: number) => Math.round(n * 100) / 100;
const pdfKey = (id: string) => `lf:rechnung:pdf:${id}`;

export type Rechnung = RechnungDaten & {
  id: string; jahr: number; lfd: number; auftragId?: string; kontaktId?: string; erstellt: string;
  versendetAm?: string; versendetAn?: string; storniertDurch?: string; storniertAm?: string; stornoVon?: string; grund?: string;
};

async function firmaLaden(r: Redis): Promise<{ firma: Firma; praefix: string; ziel: number; naechste: number } | string> {
  const m = (await holen<Record<string, unknown>>(r, 'meta', 'firma')) || {};
  const s = (k: string, n = 120) => clip(m[k], n);
  const firma: Firma = {
    name: s('name') || 'LayerForm', inhaber: s('inhaber'), strasse: s('strasse'), plz: s('plz', 10), ort: s('ort'), email: s('email'), telefon: s('telefon', 40),
    web: s('web'), steuernummer: s('steuernummer', 40), ustid: s('ustid', 20), bank: s('bank'), iban: s('iban', 42).toUpperCase(), bic: s('bic', 11).toUpperCase(),
    kontoinhaber: s('kontoinhaber'), kleinunternehmer: m.kleinunternehmer !== false, fusstext: s('fusstext', 400),
  };
  const fehlt = [!firma.strasse && 'Straße', !firma.plz && 'PLZ', !firma.ort && 'Ort', !firma.steuernummer && !firma.ustid && 'Steuernummer'].filter(Boolean);
  if (fehlt.length) return `In den Firmendaten fehlt noch: ${fehlt.join(', ')}. Bitte unter Rechnungen → Firmendaten ergänzen.`;
  const praefix = (s('praefix', 8) || 'RE').replace(/[^A-Za-z0-9]/g, '') || 'RE';
  return { firma, praefix, ziel: Math.min(90, Math.max(0, Number(m.zahlungsziel) || 14)), naechste: Math.max(1, Math.floor(Number(m.naechsteNummer) || 1)) };
}

/** Nächste freie Nummer. "naechsteNummer" aus den Firmendaten hebt den Zähler an (z. B. um die Lexware-Nummern fortzusetzen), senkt ihn aber nie. */
async function naechsteNummer(r: Redis, praefix: string, jahr: number, mindestens: number) {
  const key = `lf:rechnung:zaehler:${jahr}`;
  if (mindestens > 1) {
    const jetzt = Number(await r.get(key)) || 0;
    if (jetzt < mindestens - 1) await r.set(key, mindestens - 1);
  }
  let lfd = await r.incr(key);
  // Sicherheitsnetz: niemals eine schon vergebene Nummer wiederverwenden
  for (let i = 0; i < 5 && (await r.exists(`lf:rechnung:nr:${praefix}-${jahr}-${lfd}`)); i++) lfd = await r.incr(key);
  await r.set(`lf:rechnung:nr:${praefix}-${jahr}-${lfd}`, 1);
  return { lfd, nummer: `${praefix}-${jahr}-${String(lfd).padStart(4, '0')}` };
}

function positionenPruefen(roh: unknown): Position[] | string {
  if (!Array.isArray(roh) || !roh.length) return 'Bitte mindestens eine Position angeben.';
  if (roh.length > 60) return 'Zu viele Positionen (höchstens 60).';
  const out: Position[] = [];
  for (const p of roh as Record<string, unknown>[]) {
    const name = clip(p?.name, 200); const menge = Number(String(p?.menge ?? 1).replace(',', '.')); const einzel = Number(String(p?.einzel ?? '').replace(',', '.'));
    if (!name) return 'Jede Position braucht eine Bezeichnung.';
    if (!Number.isFinite(menge) || menge <= 0 || menge > 100000) return `Menge bei „${name}“ ist ungültig.`;
    if (!Number.isFinite(einzel) || Math.abs(einzel) > 1e6) return `Preis bei „${name}“ ist ungültig.`;
    out.push({ name, beschreibung: clip(p?.beschreibung, 400) || undefined, menge, einheit: clip(p?.einheit, 12) || undefined, einzel: rund(einzel), summe: rund(menge * einzel) });
  }
  return out;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!(await requireAuth(req, res))) return;
  const r = db();
  if (!r) return fail(res, 503, 'db_not_configured', 'Datenbank nicht eingerichtet');

  if (req.method === 'GET') {
    const id = String(req.query.pdf || '');
    if (!ID.test(id)) return fail(res, 400, 'bad_request', 'Rechnung fehlt');
    const [b64, doc] = await Promise.all([r.get<string>(pdfKey(id)), holen<Rechnung>(r, 'rechnungen', id)]);
    if (!b64 || !doc) return fail(res, 404, 'not_found', 'Rechnung nicht gefunden');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${doc.typ === 'storno' ? 'Storno' : 'Rechnung'}-${doc.nummer}.pdf"`);
    return res.send(Buffer.from(b64, 'base64'));
  }
  if (req.method !== 'POST') return fail(res, 405, 'method', 'Nur GET oder POST');
  const b = (req.body || {}) as Record<string, unknown>;
  const aktion = String(b.aktion || '');

  try {
    if (aktion === 'erstellen') {
      const fl = await firmaLaden(r); if (typeof fl === 'string') return fail(res, 400, 'firma', fl);
      const auftragId = String(b.auftragId || '');
      if (auftragId && !ID.test(auftragId)) return fail(res, 400, 'bad_request', 'Ungültiger Auftrag');
      const auftrag = auftragId ? await holen<Record<string, unknown>>(r, 'kunden', auftragId) : null;
      if (auftragId && !auftrag) return fail(res, 404, 'not_found', 'Auftrag nicht gefunden');
      if (auftrag?.rechnungId) {
        const alt = await holen<Rechnung>(r, 'rechnungen', String(auftrag.rechnungId));
        if (alt && !alt.storniertDurch) return fail(res, 409, 'exists', `Zu diesem Auftrag gibt es schon die Rechnung ${alt.nummer}. Für Änderungen zuerst stornieren.`);
      }
      const pos = positionenPruefen(b.positionen); if (typeof pos === 'string') return fail(res, 400, 'bad_request', pos);
      const summe = rund(pos.reduce((n, p) => n + p.summe, 0));
      if (summe <= 0) return fail(res, 400, 'bad_request', 'Der Rechnungsbetrag muss größer als 0 sein.');
      const e = (b.empfaenger || {}) as Record<string, unknown>;
      const empfaenger: Empfaenger = { name: clip(e.name, 120), firma: clip(e.firma, 120) || undefined, strasse: clip(e.strasse, 120) || undefined, plz: clip(e.plz, 10) || undefined, ort: clip(e.ort, 80) || undefined, land: clip(e.land, 40) || undefined, email: clip(e.email, 200) || undefined, kundennr: clip(e.kundennr, 20) || undefined };
      if (!empfaenger.name && !empfaenger.firma) return fail(res, 400, 'bad_request', 'Name oder Firma des Kunden fehlt.');
      // Über 250 € (keine Kleinbetragsrechnung) muss die vollständige Anschrift drauf
      if (summe > 250 && (!empfaenger.strasse || !empfaenger.plz || !empfaenger.ort)) return fail(res, 400, 'adresse', 'Ab 250 € braucht die Rechnung die vollständige Anschrift des Kunden (Straße, PLZ, Ort).');
      const datum = ISO.test(String(b.datum)) ? String(b.datum) : tagIso();
      if (datum > tagIso(1)) return fail(res, 400, 'bad_request', 'Das Rechnungsdatum darf nicht in der Zukunft liegen.');
      const leistungsdatum = clip(b.leistungsdatum, 40) || datum;
      const ziel = b.zahlungsziel != null ? Math.min(90, Math.max(0, Number(b.zahlungsziel) || 0)) : fl.ziel;
      const bezahltAm = ISO.test(String(b.bezahltAm)) ? String(b.bezahltAm) : undefined;
      const jahr = Number(datum.slice(0, 4));
      const { lfd, nummer } = await naechsteNummer(r, fl.praefix, jahr, fl.naechste);
      const id = `re${jahr}${String(lfd).padStart(4, '0')}${Date.now().toString(36).slice(-4)}`;
      const faellig = bezahltAm ? undefined : new Date(Date.parse(`${datum}T12:00:00Z`) + ziel * 864e5).toISOString().slice(0, 10);
      const daten: RechnungDaten = { typ: 'rechnung', nummer, datum, leistungsdatum, faellig, empfaenger, positionen: pos, summe, firma: fl.firma, bezahltAm, zahlart: clip(b.zahlart, 30) || undefined, bemerkung: clip(b.bemerkung, 600) || undefined, auftrag: auftragId || undefined };
      const pdf = await rechnungPdf(daten);
      const doc: Rechnung = { ...daten, id, jahr, lfd, auftragId: auftragId || undefined, kontaktId: clip(auftrag?.kontaktId, 60) || undefined, erstellt: new Date().toISOString() };
      await r.set(pdfKey(id), Buffer.from(pdf).toString('base64'));
      await speichern(r, 'rechnungen', id, doc as unknown as Record<string, unknown>);
      if (auftrag && auftragId) {
        const aktuell = (await holen<Record<string, unknown>>(r, 'kunden', auftragId)) || auftrag;
        const verlauf = Array.isArray(aktuell.verlauf) ? aktuell.verlauf : [];
        await speichern(r, 'kunden', auftragId, { ...aktuell, rechnungId: id, rechnungsnr: nummer, rechnungsdatum: datum, faellig: faellig || '', betrag: summe, positionen: pos.map((p) => ({ name: p.name, menge: p.menge, einzel: p.einzel, summe: p.summe })),
          letzteAktivitaet: new Date().toISOString(), verlauf: [...verlauf, `${heute()}: Rechnung ${nummer} über ${euro(summe)} erstellt`].slice(-40) });
      }
      return res.json({ ok: true, rechnung: doc });
    }

    const id = String(b.id || '');
    if (!ID.test(id)) return fail(res, 400, 'bad_request', 'Rechnung fehlt');
    const re = await holen<Rechnung>(r, 'rechnungen', id);
    if (!re) return fail(res, 404, 'not_found', 'Rechnung nicht gefunden');

    if (aktion === 'bezahlt') {
      const am = b.am === null ? undefined : ISO.test(String(b.am)) ? String(b.am) : tagIso();
      if (re.typ === 'storno') return fail(res, 400, 'bad_request', 'Eine Stornorechnung wird nicht bezahlt.');
      await speichern(r, 'rechnungen', id, { ...re, bezahltAm: am } as unknown as Record<string, unknown>);
      return res.json({ ok: true });
    }

    if (aktion === 'senden') {
      const key = process.env.RESEND_API_KEY;
      if (!key) return fail(res, 503, 'not_configured', 'E-Mail-Versand ist nicht eingerichtet (RESEND_API_KEY fehlt).');
      const an = String(b.an || '').trim();
      const betreff = String(b.betreff || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
      const text = String(b.text || '').replace(/\r/g, '').trim().slice(0, 20000);
      if (!MAIL.test(an) || an.length > 200) return fail(res, 400, 'bad_request', 'E-Mail-Adresse ungültig');
      if (!betreff || text.length < 2) return fail(res, 400, 'bad_request', 'Betreff oder Text fehlt');
      const b64 = await r.get<string>(pdfKey(id));
      if (!b64) return fail(res, 404, 'not_found', 'PDF fehlt');
      const from = process.env.CRM_ABSENDER || 'LayerForm <info@layer-form.de>';
      const replyTo = process.env.CRM_ANTWORT_AN || 'info@layer-form.de';
      const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
      const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#111;max-width:600px;white-space:pre-wrap">${esc(text)}</div>`;
      const datei = `${re.typ === 'storno' ? 'Stornorechnung' : 'Rechnung'}-${re.nummer}.pdf`;
      const sent = await new Resend(key).emails.send({ from, to: an, replyTo, subject: betreff, text, html, attachments: [{ filename: datei, content: b64 }], headers: re.auftragId ? { 'X-LayerForm-CRM': re.auftragId } : {} });
      if (sent.error) { console.error('Rechnungsversand', sent.error.message); return fail(res, 502, 'send_failed', 'Die E-Mail konnte nicht gesendet werden. Bitte später erneut versuchen.'); }
      const jetzt = new Date().toISOString();
      await speichern(r, 'rechnungen', id, { ...re, versendetAm: jetzt, versendetAn: an } as unknown as Record<string, unknown>);
      if (re.auftragId) {
        const a = await holen<Record<string, unknown>>(r, 'kunden', re.auftragId);
        if (a) {
          const n: Nachricht = { id: 'r' + (sent.data?.id || Date.now().toString(36)), datum: jetzt, richtung: 'aus', von: from, an, betreff, text: `${text.slice(0, 3900)}\n\n[Anhang: ${datei}]`, quelle: 'crm', vorlage: clip(b.vorlage, 40) };
          const { liste } = mitNachricht(a.nachrichten, n);
          const verlauf = Array.isArray(a.verlauf) ? a.verlauf : [];
          await speichern(r, 'kunden', re.auftragId, { ...a, nachrichten: liste, letzteAktivitaet: jetzt, neu: false, verlauf: [...verlauf, `${heute()}: ${re.typ === 'storno' ? 'Stornorechnung' : 'Rechnung'} ${re.nummer} per E-Mail an ${an}`].slice(-40) });
        }
      }
      return res.json({ ok: true });
    }

    if (aktion === 'storno') {
      if (re.typ === 'storno') return fail(res, 400, 'bad_request', 'Eine Stornorechnung kann nicht storniert werden.');
      if (re.storniertDurch) return fail(res, 409, 'exists', 'Diese Rechnung ist schon storniert.');
      const fl = await firmaLaden(r); if (typeof fl === 'string') return fail(res, 400, 'firma', fl);
      const datum = tagIso(); const jahr = Number(datum.slice(0, 4));
      const { lfd, nummer } = await naechsteNummer(r, fl.praefix, jahr, fl.naechste);
      const sid = `re${jahr}${String(lfd).padStart(4, '0')}${Date.now().toString(36).slice(-4)}`;
      const grund = clip(b.grund, 300);
      const daten: RechnungDaten = {
        typ: 'storno', nummer, datum, leistungsdatum: re.leistungsdatum, empfaenger: re.empfaenger, firma: fl.firma,
        positionen: re.positionen.map((p) => ({ ...p, einzel: -p.einzel, summe: -p.summe })), summe: -re.summe,
        bezug: { nummer: re.nummer, datum: re.datum }, bezahltAm: re.bezahltAm, bemerkung: grund ? `Grund: ${grund}` : undefined, auftrag: re.auftragId,
      };
      const pdf = await rechnungPdf(daten);
      const doc: Rechnung = { ...daten, id: sid, jahr, lfd, auftragId: re.auftragId, kontaktId: re.kontaktId, erstellt: new Date().toISOString(), stornoVon: id, grund: grund || undefined };
      await r.set(pdfKey(sid), Buffer.from(pdf).toString('base64'));
      await speichern(r, 'rechnungen', sid, doc as unknown as Record<string, unknown>);
      await speichern(r, 'rechnungen', id, { ...re, storniertDurch: sid, storniertAm: datum } as unknown as Record<string, unknown>);
      if (re.auftragId) {
        const a = await holen<Record<string, unknown>>(r, 'kunden', re.auftragId);
        if (a && a.rechnungId === id) {
          const verlauf = Array.isArray(a.verlauf) ? a.verlauf : [];
          await speichern(r, 'kunden', re.auftragId, { ...a, rechnungId: '', rechnungsnr: '', faellig: '', letzteAktivitaet: new Date().toISOString(), verlauf: [...verlauf, `${heute()}: Rechnung ${re.nummer} storniert (${nummer})${grund ? `: ${grund}` : ''}`].slice(-40) });
        }
      }
      return res.json({ ok: true, rechnung: doc });
    }
    return fail(res, 400, 'bad_request', 'Unbekannte Aktion');
  } catch (err) {
    console.error('Rechnung', err instanceof Error ? err.message : err);
    return fail(res, 500, 'server', 'Rechnung konnte nicht verarbeitet werden.');
  }
}

