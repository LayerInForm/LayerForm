import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Resend } from 'resend';
import { inquiryGuard, deliveryError } from './_lib/inquiries.js';
import { hubspotAktiv, legeLeadAn, type Lead } from './_lib/hubspot.js';
import { inquiryStore } from './_lib/inquiries.js';
import { anlegenFallsNeu, heute, kontaktSichern } from './_lib/crm.js';

/**
 * Anfrageformular → als neue Anfrage ins eigene CRM (layer-form.de/intern).
 * HubSpot läuft optional parallel mit, solange HUBSPOT_TOKEN gesetzt ist und CRM_HUBSPOT nicht „aus“ ist.
 * Umgebungsvariablen: HUBSPOT_TOKEN, RESEND_API_KEY, ANFRAGE_EMPFAENGER, ANFRAGE_ABSENDER, ANFRAGE_BESTAETIGUNG
 */
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const clip = (s: unknown, n = 300) => String(s ?? '').trim().slice(0, n);

const LEISTUNG: Record<string, Lead['leistungen'][number]> = {
  'Giveaways': 'werbeartikel', 'CAD-Konstruktion': 'cad', 'Automatisierung': 'beratung', 'IT-Service': 'beratung',
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Nur POST erlaubt' });
  }
  // Browser dürfen das Formular nur von der eigenen Website absenden.
  // Anfragen ohne Origin bleiben für kompatible Server-Clients erlaubt.
  const requestOrigin = req.headers.origin;
  if (requestOrigin) {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
    let originHost = '';
    try {
      const parsed = new URL(String(requestOrigin));
      if (parsed.protocol !== 'https:') return res.status(403).json({ error: 'Herkunft nicht erlaubt' });
      originHost = parsed.host.toLowerCase();
    } catch {
      return res.status(403).json({ error: 'Herkunft nicht erlaubt' });
    }
    if (!host || originHost !== host) return res.status(403).json({ error: 'Herkunft nicht erlaubt' });
  }
  const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') return res.status(415).json({ error: 'JSON erforderlich' });
  const contentLength = Number(req.headers['content-length'] || 0);
  if (contentLength > 24_000) return res.status(413).json({ error: 'Anfrage zu groß' });
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({ error: 'Ungültige Anfrage' });
  }
  const b = req.body as Record<string, unknown>;
  if (JSON.stringify(b).length > 24_000) return res.status(413).json({ error: 'Anfrage zu groß' });
  // WhatsApp wird nur im Browser geöffnet, niemals als zugestellte Anfrage verbucht.
  if (b.via !== 'email') return res.status(400).json({ error: 'Ungültiger Versandweg' });
  if (b.website) return res.status(200).json({ ok: true }); // Spamschutz

  const via = 'email';
  const name = clip(b.name, 120), email = clip(b.email, 200), phone = clip(b.phone, 60), company = clip(b.company, 160);
  const message = clip(b.message, 5000), text = clip(b.text, 6000), subject = clip(b.subject, 160) || 'Anfrage';
  const topics = (Array.isArray(b.topics) ? b.topics : []).map((t) => clip(t, 40)).slice(0, 7);
  const kundentyp = b.type === 'unternehmen' ? 'unternehmen' : 'privat';
  if (!name || message.length < 10) return res.status(400).json({ error: 'Pflichtfelder fehlen' });
  if (email && !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'E-Mail ungültig' });
  if (via === 'email' && !email) return res.status(400).json({ error: 'E-Mail fehlt' });

  if (!await inquiryGuard(req, res)) return;
  try {
      const vornameIn = clip(b.vorname, 80);
      const nachnameIn = clip(b.nachname, 80) || name.split(/\s+/).slice(1).join(' ') || name;
      const strasse = clip(b.street, 200), plz = clip(b.zip, 20), ort = clip(b.city, 120);
      const adresse = [strasse, [plz, ort].filter(Boolean).join(' ')].filter(Boolean).join(', ');
      const dateien = (Array.isArray(b.dateien) ? b.dateien : []).slice(0, 20)
        .map((d) => ({ name: clip((d as { name?: unknown })?.name, 160), url: clip((d as { url?: unknown })?.url, 600) }))
        .filter((d) => d.name && /^https:\/\/[\w.-]+\.public\.blob\.vercel-storage\.com\//.test(d.url));
      const jetzt = new Date().toISOString();
      const store = inquiryStore();
      const auftragId = 'w' + String(b.requestId).replace(/-/g, '').slice(0, 20);
      if (await store.exists('lf:doc:kunden/' + auftragId)) return res.status(200).json({ ok: true, destination: 'crm', duplicate: true });
      // 1. Kundenstamm: vorhandenen Kunden (gleiche E-Mail/Telefon) ergänzen oder neu anlegen
      const kontakt = await kontaktSichern(store, {
        name: [vornameIn, nachnameIn].filter(Boolean).join(' ') || name, vorname: vornameIn, nachname: nachnameIn,
        email, telefon: phone, firma: company, strasse, plz, ort, adresse, kundentyp, quelle: 'website',
      });
      // 2. Auftrag mit allen Formularfeldern strukturiert. Gleiche Anfrage-ID legt nie einen zweiten Auftrag an.
      const neu = await anlegenFallsNeu(store, 'kunden', auftragId, {
        status: 'anfrage', name: [vornameIn, nachnameIn].filter(Boolean).join(' ') || name, email, telefon: phone, firma: company, adresse,
        kanal: 'Website', kundentyp, anliegen: topics[0] && topics[0] !== 'Sonstiges' ? topics[0] : 'Anfrage über die Website',
        betrag: null, notiz: '', material: clip(b.filament, 30), kontaktId: kontakt.id, kundennr: kontakt.kundennr,
        anfrage: {
          quelle: 'Kontaktformular', themen: topics, kundentyp, vorname: vornameIn, nachname: nachnameIn, firma: company,
          email, telefon: phone, strasse, plz, ort, stueckzahl: clip(b.quantity, 20), wunschtermin: clip(b.deadline, 80),
          filament: clip(b.filament, 30), farbe: clip(b.farbe, 60), nachricht: message, eingang: jetzt,
        },
        statusSeit: jetzt, letzteAktivitaet: jetzt, neu: true, quelle: 'website', dateien,
        verlauf: [`${heute()}: Anfrage über das Website-Formular${kontakt.neu ? ' (neuer Kunde ' + kontakt.kundennr + ')' : ' (Bestandskunde ' + kontakt.kundennr + ')'}`],
      });
      // 3. HubSpot nur noch als Spiegel; Fehler dort blockieren die Anfrage nicht.
      if (neu && hubspotAktiv() && process.env.CRM_HUBSPOT !== 'aus') try {
      const nachname = clip(b.nachname, 80) || name.split(/\s+/).slice(1).join(' ') || name;
      await legeLeadAn({
        requestId: String(b.requestId), source: "kontakt",
        titel: `${topics[0] ?? 'Anfrage'} – ${kundentyp === 'unternehmen' && company ? company : nachname}`,
        name, vorname: clip(b.vorname, 80), nachname, email, telefon: phone, firma: company,
        strasse: clip(b.street, 200), plz: clip(b.zip, 20), ort: clip(b.city, 120),
        kundentyp,
        kanal: 'website',
        leistungen: topics.length ? topics.map((t) => LEISTUNG[t] ?? '3d_druck') : ['3d_druck'],
        stueckzahl: clip(b.quantity, 20),
        anforderungen: [topics.length ? `Thema: ${topics.join(', ')}` : '', b.quantity ? `Stückzahl: ${clip(b.quantity, 20)}` : '',
          b.deadline ? `Wunschtermin: ${clip(b.deadline, 80)}` : '',
          b.filament ? `Filament: ${clip(b.filament, 30)}` : '', b.farbe ? `Farbe: ${clip(b.farbe, 60)}` : ''].filter(Boolean).join(' | '),
        beschreibung: message.slice(0, 2000),
        volltext: text || message,
      });
      } catch (e) { console.error('HubSpot-Spiegel fehlgeschlagen'); }
      const result = { duplicate: !neu };

  const key = process.env.RESEND_API_KEY;
  const from = process.env.ANFRAGE_ABSENDER || 'LayerForm <rechner@layer-form.de>';
  const to = process.env.ANFRAGE_EMPFAENGER || 'auftrag@layer-form.de';
  const resend = key ? new Resend(key) : null;
  // 4. Eingangsbestätigung an den Kunden (nur bei E-Mail; Fehler blockieren nichts)
  if (!result.duplicate && resend && process.env.ANFRAGE_BESTAETIGUNG !== 'aus') {
    const ctext = 'Vielen Dank für Ihre Anfrage. Hiermit bestätigen wir den Eingang Ihrer Anfrage.';
    try {
      const confirmation = await resend.emails.send({
        from, to: email, replyTo: to, subject: 'Bestätigung Ihrer Anfrage', text: ctext,
        html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111;max-width:560px;line-height:1.5;white-space:pre-wrap">${esc(ctext)}</div>`,
      });
      if (confirmation.error) throw new Error(confirmation.error.message);
    } catch (e) {
      console.error('Bestätigung fehlgeschlagen');
    }
  }

  return res.status(200).json({ ok: true, destination: 'crm', duplicate: result.duplicate });
  } catch (error) { return deliveryError(res, error); }
}
