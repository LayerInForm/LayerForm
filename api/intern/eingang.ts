import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createHash, timingSafeEqual } from 'node:crypto';
import { db, fail } from '../_lib/intern.js';
import {
  ERLEDIGT, alle, anlegenFallsNeu, clip, findeKontakt, heute, holen, kontaktSichern, mitNachricht, neuerText, normMail,
  speichern, tagIso, type Nachricht,
} from '../_lib/crm.js';

/**
 * Eingang für das Google Apps Script „LayerForm Gmail → CRM“ (läuft in deinem Google-Konto).
 *   quelle "gmail": Mails von/an bekannte Kunden landen im Verlauf ihres Auftrags; Mails mit dem Gmail-Label „Lead“
 *                   von unbekannten Absendern werden als neue Anfrage angelegt (inkl. Kleinanzeigen-Anfragen).
 *   quelle "etsy":  Etsy-Verkaufsmail → Auftrag im Status „Bezahlt“ (genau einmal pro Bestellung).
 * Schutz: Header "x-eingang-secret" muss EINGANG_SECRET entsprechen.
 * Umgebungsvariable optional: CRM_EIGENE_DOMAINS (Standard "layer-form.de"), Absender dieser Domains gelten als „du“.
 */
function geheimOk(req: VercelRequest) {
  const want = process.env.EINGANG_SECRET || '';
  if (want.length < 16) return false;
  const a = createHash('sha256').update(String(req.headers['x-eingang-secret'] || '')).digest();
  const b = createHash('sha256').update(want).digest();
  return timingSafeEqual(a, b);
}

/* ---------------- Etsy ---------------- */
export function etsyAuslesen(betreff: string, text: string) {
  const t = text.replace(/\r/g, '');
  const nr = (t.match(/(?:Bestellnummer|Bestellung|Order number|Order)\s*[:#]?\s*#?(\d{6,})/i) || betreff.match(/#?(\d{7,})/))?.[1] || '';
  const summe = t.match(/(?:Bestellsumme|Gesamtsumme|Summe|Order total|Total)\s*:?\s*(?:€|EUR)?\s*([\d.]+,\d{2}|\d+[.,]\d{2})\s*(?:€|EUR)?/i)?.[1] || '';
  const betrag = summe ? Number(summe.replace(/\.(?=\d{3}\b)/g, '').replace(',', '.')) : null;
  const block = t.match(/(?:Versand an|Lieferadresse|Ship to|Shipping address)\s*:?\s*\n((?:[^\n]+\n){1,6})/i)?.[1] || '';
  const zeilen = block.split('\n').map((z) => z.trim()).filter(Boolean);
  const kaeufer = clip(zeilen[0], 120);
  const adresse = zeilen.slice(1, 5).join(', ');
  const plz = adresse.match(/\b\d{5}\b/)?.[0] || '';
  const artikel = clip(t.match(/(?:Artikel|Item)\s*:?\s*\n?\s*([^\n]{4,140})/i)?.[1] || betreff.replace(/^.*?:\s*/, ''), 140);
  return { nr, betrag: Number.isFinite(betrag) ? betrag : null, kaeufer, adresse, plz, artikel };
}

async function etsy(r: NonNullable<ReturnType<typeof db>>, b: Record<string, unknown>) {
  const messageId = clip(b.messageId, 120), betreff = clip(b.betreff, 300), text = clip(b.text, 20000);
  if (!messageId || !text) return { status: 400, body: { error: 'messageId und text sind Pflicht' } };
  const e = etsyAuslesen(betreff, text);
  const id = 'e' + (e.nr || createHash('sha256').update(messageId).digest('hex').slice(0, 16));
  if (await r.exists('lf:doc:kunden/' + id)) return { status: 200, body: { ok: true, neu: false, id } };
  const jetzt = new Date().toISOString();
  const kontakt = e.kaeufer ? await kontaktSichern(r, {
    name: e.kaeufer, adresse: e.adresse, plz: e.plz, kundentyp: 'privat', quelle: 'etsy', etsyKey: `${e.kaeufer}|${e.plz}`.toLowerCase(),
  }) : null;
  const neu = await anlegenFallsNeu(r, 'kunden', id, {
    status: 'bezahlt', name: e.kaeufer || 'Etsy-Kunde', email: '', telefon: '', firma: '', adresse: e.adresse,
    kanal: 'Etsy', kundentyp: 'privat', anliegen: e.artikel || 'Etsy-Bestellung', kontaktId: kontakt?.id || '', kundennr: kontakt?.kundennr || '',
    betrag: e.betrag, rechnungsnr: e.nr ? `Etsy ${e.nr}` : '', bezahltAm: jetzt, notiz: '',
    anfrage: { quelle: 'Etsy', bestellnummer: e.nr, artikel: e.artikel, betrag: e.betrag, lieferadresse: e.adresse, nachricht: `${betreff}\n\n${text}`.slice(0, 6000), eingang: jetzt },
    statusSeit: jetzt, letzteAktivitaet: jetzt, neu: true, quelle: 'etsy',
    naechster: 'Drucken und versenden', wiedervorlage: tagIso(2),
    verlauf: [`${heute()}: Etsy-Bestellung${e.nr ? ' ' + e.nr : ''} eingegangen (automatisch)`],
  });
  return { status: 200, body: { ok: true, neu, id, erkannt: e } };
}

/* ---------------- Gmail ---------------- */
interface GmailMsg { id?: string; threadId?: string; mid?: string; datum?: string; von?: string; an?: string; cc?: string; betreff?: string; text?: string; lead?: boolean }
const adressen = (s: unknown) => (String(s ?? '').match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) || []).map((x) => x.toLowerCase());
const anzeigeName = (s: unknown) => {
  const m = String(s ?? '').match(/^\s*"?([^"<]+?)"?\s*</);
  return m ? m[1].replace(/\s+über Kleinanzeigen$/i, '').trim() : '';
};
const istKleinanzeigen = (mail: string) => /@mail\.kleinanzeigen\.de$/i.test(mail);
function kleinanzeigenText(t: string, name: string) {
  let body = t;
  const start = name ? body.indexOf('Nachricht von ' + name) : -1;
  if (start >= 0) body = body.slice(start + ('Nachricht von ' + name).length);
  else { const i = body.search(/Nachricht von /i); if (i >= 0) body = body.slice(i).replace(/^Nachricht von [^\n]*\n/i, ''); }
  const end = body.search(/Beantworte diese Nachricht|Schütze dich vor Betrug/i);
  return (end >= 0 ? body.slice(0, end) : body).replace(/[ \t]+\n/g, '\n').trim();
}

async function gmail(r: NonNullable<ReturnType<typeof db>>, b: Record<string, unknown>) {
  const liste = (Array.isArray(b.nachrichten) ? b.nachrichten : []).slice(0, 60) as GmailMsg[];
  const eigene = (process.env.CRM_EIGENE_DOMAINS || 'layer-form.de').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
  const istEigen = (m: string) => eigene.some((d) => m.endsWith('@' + d));
  const einst = (await holen<{ ignorieren?: string[] }>(r, 'meta', 'einstellungen')) || {};
  const ignorieren = (einst.ignorieren || []).map((x) => String(x).toLowerCase().replace(/^@/, ''));
  const ignoriert = (m: string) => ignorieren.some((x) => m === x || m.endsWith('@' + x) || m.endsWith('.' + x));

  let auftraege: (Record<string, unknown> & { id: string })[] | null = null;
  const ergebnis = { zugeordnet: 0, neueAnfragen: 0, uebersprungen: 0 };

  for (const m of liste) {
    const gid = clip(m.id, 80);
    if (!/^[\w-]{6,80}$/.test(gid)) { ergebnis.uebersprungen++; continue; }
    const von = normMail(m.von);
    const ausgehend = istEigen(von);
    const partner = ausgehend ? [...adressen(m.an), ...adressen(m.cc)].find((x) => !istEigen(x)) || '' : von;
    if (!partner || istEigen(partner) || ignoriert(partner)) { ergebnis.uebersprungen++; continue; }

    const roh = String(m.text || '');
    const ka = istKleinanzeigen(partner);
    const text = ka && !ausgehend ? kleinanzeigenText(roh, anzeigeName(m.von)).slice(0, 3500) : neuerText(roh);
    const datum = (m.datum && !Number.isNaN(Date.parse(m.datum))) ? new Date(m.datum).toISOString() : new Date().toISOString();
    const n: Nachricht = {
      id: 'g' + gid, mid: clip(m.mid, 300), datum, richtung: ausgehend ? 'aus' : 'ein',
      von: clip(m.von, 200), an: clip(m.an, 300), betreff: clip(m.betreff, 200) || '(ohne Betreff)', text, quelle: 'gmail',
    };

    const gefunden = await findeKontakt(r, { email: partner });
    let zielId = '';
    if (gefunden) {
      auftraege ??= await alle<Record<string, unknown>>(r, 'kunden');
      const passend = auftraege.filter((a) => a.kontaktId === gefunden.id || normMail(a.email) === partner)
        .sort((a, c) => String(c.letzteAktivitaet || c.statusSeit || '').localeCompare(String(a.letzteAktivitaet || a.statusSeit || '')));
      // offener Auftrag > kürzlich (30 Tage) bearbeiteter Auftrag > bei normaler Mail der letzte Auftrag; bei neuem Lead sonst neuer Auftrag
      const grenze = new Date(Date.parse(datum) - 30 * 864e5).toISOString();
      zielId = (passend.find((a) => !ERLEDIGT.has(String(a.status)))
        || passend.find((a) => String(a.letzteAktivitaet || a.statusSeit || '') >= grenze)
        || (m.lead ? null : passend[0]))?.id || '';
    }

    if (!zielId) {
      if (ausgehend || !m.lead) { ergebnis.uebersprungen++; continue; }
      // Neue Anfrage aus einer als „Lead“ markierten Mail
      const name = anzeigeName(m.von) || (gefunden?.kontakt.name as string) || partner;
      const k = gefunden ? { id: gefunden.id, kundennr: String(gefunden.kontakt.kundennr || ''), neu: false }
        : await kontaktSichern(r, { name, email: partner, quelle: ka ? 'kleinanzeigen' : 'email' });
      const id = 'g' + clip(m.threadId || gid, 60).replace(/[^\w-]/g, '');
      const betreff = n.betreff.replace(/^Nutzer-Anfrage zu deiner Anzeige\s*/i, '').replace(/^"|"$/g, '');
      const anliegen = clip(text.split(/\n|(?<=[.!?])\s/)[0] || betreff, 90);
      const neu = await anlegenFallsNeu(r, 'kunden', id, {
        status: 'anfrage', name, email: partner, telefon: '', firma: '', adresse: '', kanal: ka ? 'Kleinanzeigen' : 'E-Mail',
        kundentyp: '', anliegen, betrag: null, notiz: '', kontaktId: k.id, kundennr: k.kundennr,
        anfrage: { quelle: ka ? 'Kleinanzeigen' : 'E-Mail', betreff: ka ? `Anzeige: ${betreff}` : betreff, email: partner, nachricht: text, eingang: datum },
        nachrichten: [n], statusSeit: datum, letzteAktivitaet: datum, neu: true, quelle: ka ? 'kleinanzeigen' : 'email',
        verlauf: [`${heute()}: Anfrage per ${ka ? 'Kleinanzeigen' : 'E-Mail'} übernommen${k.neu ? ' (neuer Kunde ' + k.kundennr + ')' : ''}`],
      });
      if (neu) { ergebnis.neueAnfragen++; auftraege = null; continue; }
      zielId = id;
    }

    const akt = await holen<Record<string, unknown>>(r, 'kunden', zielId);
    if (!akt) { ergebnis.uebersprungen++; continue; }
    const { liste: nl, neu } = mitNachricht(akt.nachrichten, n);
    if (!neu) { ergebnis.uebersprungen++; continue; }
    const neuer = datum > String(akt.letzteAktivitaet || '');
    await speichern(r, 'kunden', zielId, {
      ...akt, nachrichten: nl,
      ...(neuer ? { letzteAktivitaet: datum } : {}),
      ...(!ausgehend && neuer ? { neu: true } : {}),
    });
    ergebnis.zugeordnet++;
  }
  await speichern(r, 'meta', 'gmail', { letzterAbgleich: new Date().toISOString(), ...ergebnis, geprueft: liste.length });
  return { status: 200, body: { ok: true, ...ergebnis } };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return fail(res, 405, 'method', 'Nur POST');
  if (!geheimOk(req)) return fail(res, 401, 'unauthorized', 'Nicht erlaubt');
  const r = db();
  if (!r) return fail(res, 503, 'db_not_configured', 'Datenbank nicht eingerichtet');
  const b = (req.body || {}) as Record<string, unknown>;
  try {
    const out = b.quelle === 'gmail' ? await gmail(r, b) : await etsy(r, b);
    return res.status(out.status).json(out.body);
  } catch (e) {
    console.error('eingang', e instanceof Error ? e.message : e);
    return fail(res, 500, 'server', 'Verarbeitung fehlgeschlagen');
  }
}
