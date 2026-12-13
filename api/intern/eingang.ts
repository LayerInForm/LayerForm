import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createHash, timingSafeEqual } from 'node:crypto';
import { db, fail } from '../_lib/intern.js';
import { anlegenFallsNeu, heute } from '../_lib/crm.js';

/**
 * Eingang für automatisch weitergeleitete Bestellungen (Etsy).
 * Ein Google Apps Script im Postfach sucht neue Etsy-Verkaufsmails und schickt sie hierher.
 * Jede Bestellung wird genau einmal als Auftrag (Status "bezahlt") angelegt.
 * Schutz: Header "x-eingang-secret" muss EINGANG_SECRET entsprechen.
 */
const clip = (s: unknown, n = 300) => String(s ?? '').trim().slice(0, n);

function geheimOk(req: VercelRequest) {
  const want = process.env.EINGANG_SECRET || '';
  if (want.length < 16) return false;
  const a = createHash('sha256').update(String(req.headers['x-eingang-secret'] || '')).digest();
  const b = createHash('sha256').update(want).digest();
  return timingSafeEqual(a, b);
}

/** Liest die wichtigsten Angaben aus einer Etsy-Verkaufsmail (deutsch oder englisch). */
export function etsyAuslesen(betreff: string, text: string) {
  const t = text.replace(/\r/g, '');
  const nr = (t.match(/(?:Bestellnummer|Bestellung|Order number|Order)\s*[:#]?\s*#?(\d{6,})/i) || betreff.match(/#?(\d{7,})/))?.[1] || '';
  const summe = t.match(/(?:Bestellsumme|Gesamtsumme|Summe|Order total|Total)\s*:?\s*(?:€|EUR)?\s*([\d.]+,\d{2}|\d+[.,]\d{2})\s*(?:€|EUR)?/i)?.[1] || '';
  const betrag = summe ? Number(summe.replace(/\.(?=\d{3}\b)/g, '').replace(',', '.')) : null;
  const kaeufer = clip(t.match(/(?:Versand an|Lieferadresse|Ship to|Shipping address)\s*:?\s*\n\s*([^\n]+)/i)?.[1], 120);
  const adresseBlock = t.match(/(?:Versand an|Lieferadresse|Ship to|Shipping address)\s*:?\s*\n((?:[^\n]+\n){1,5})/i)?.[1] || '';
  const adresse = adresseBlock.split('\n').map((z) => z.trim()).filter(Boolean).slice(1, 5).join(', ');
  const artikel = clip(t.match(/(?:Artikel|Item)\s*:?\s*\n?\s*([^\n]{4,140})/i)?.[1] || betreff.replace(/^.*?:\s*/, ''), 140);
  return { nr, betrag: Number.isFinite(betrag) ? betrag : null, kaeufer, adresse, artikel };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return fail(res, 405, 'method', 'Nur POST');
  if (!geheimOk(req)) return fail(res, 401, 'unauthorized', 'Nicht erlaubt');
  const r = db();
  if (!r) return fail(res, 503, 'db_not_configured', 'Datenbank nicht eingerichtet');

  const b = (req.body || {}) as Record<string, unknown>;
  const quelle = clip(b.quelle, 20) || 'etsy';
  const messageId = clip(b.messageId, 120);
  const betreff = clip(b.betreff, 300);
  const text = clip(b.text, 20000);
  if (!messageId || !text) return fail(res, 400, 'bad_request', 'messageId und text sind Pflicht');

  const e = etsyAuslesen(betreff, text);
  const id = 'e' + (e.nr || createHash('sha256').update(messageId).digest('hex').slice(0, 16));
  const jetzt = new Date().toISOString();
  const neu = await anlegenFallsNeu(r, 'kunden', id, {
    status: 'bezahlt', name: e.kaeufer || 'Etsy-Kunde', email: '', telefon: '', firma: '', adresse: e.adresse,
    kanal: quelle === 'etsy' ? 'Etsy' : quelle, kundentyp: 'privat', anliegen: e.artikel || 'Etsy-Bestellung',
    betrag: e.betrag, rechnungsnr: e.nr ? `Etsy ${e.nr}` : '', bezahltAm: jetzt,
    notiz: `${betreff}\n\n${text}`.slice(0, 8000), statusSeit: jetzt, letzteAktivitaet: jetzt, neu: true, quelle,
    naechster: 'Drucken und versenden', wiedervorlage: new Date(Date.now() + 2 * 864e5).toLocaleDateString('sv-SE'),
    verlauf: [`${heute()}: Etsy-Bestellung${e.nr ? ' ' + e.nr : ''} eingegangen (automatisch)`],
  });
  return res.json({ ok: true, neu, id, erkannt: e });
}
