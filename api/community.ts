import { createHash } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Resend } from 'resend';
import { db } from './_lib/intern.js';
import { LIVE, ZUSCHAUER, camKey } from './_lib/live.js';
import { alle, clip, heute, holen, kontaktSichern, neueId, normMail, speichern } from './_lib/crm.js';

/**
 * Öffentliche Seite der TikTok-Verlosungen (ohne Anmeldung).
 *  GET  ?live=1          → Status des aktuellen Community-Drucks für layer-form.de/live (keine Personendaten)
 *  GET  ?bild=1          → Kamerabild (JPEG) des Druckers, nur während der Community-Druck läuft
 *  GET  ?code=XXXX       → { ok, titel, offen } für layer-form.de/gewinn/XXXX
 *  POST { code, name, strasse, plz, ort, email } → legt den Gewinn als Auftrag (0 €, versandbereit) im CRM an
 *
 * Verlosungen liegen in der Sammlung "verlosungen" (gepflegt in der Werkstatt, Reiter Verlosung).
 * Der Gewinner-Code ist zufällig (8 Zeichen) und nur einmal nutzbar.
 */
type Verlosung = {
  id: string; titel?: string; ideeVon?: string; platte?: string; live?: boolean; code?: string; status?: string;
  gewinner?: string; auftragId?: string; angelegt?: string; versendet?: string; [k: string]: unknown;
};
type Platte = { status?: string; drucker?: string; name?: string; fertig?: string };
type LiveDrucker = { id: string; zustand?: string; fortschritt?: number | null; restMin?: number | null; schicht?: number | null; schichten?: number | null; online?: boolean };

const CODE = /^[A-Z0-9]{8}$/;
const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 32);
const cdn = (res: VercelResponse, sek: number) => {
  // Das CDN hält die Antwort kurz vor, damit viele Zuschauer nicht jede Sekunde die Datenbank abfragen.
  res.setHeader('Vercel-CDN-Cache-Control', `max-age=${sek}, stale-while-revalidate=${sek * 2}`);
  res.setHeader('CDN-Cache-Control', `max-age=${sek}`);
  res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
};

async function aktuelle(r: NonNullable<ReturnType<typeof db>>) {
  const liste = await alle<Verlosung>(r, 'verlosungen');
  const v = liste.filter((x) => x.live).sort((a, b) => String(b.angelegt || '').localeCompare(String(a.angelegt || '')))[0] || null;
  const platte = v?.platte ? await holen<Platte>(r, 'drucke', v.platte) : null;
  let drucker: LiveDrucker | null = null;
  if (platte?.status === 'druckt' && platte.drucker) {
    const live = await r.get<{ drucker?: LiveDrucker[] }>(LIVE);
    drucker = (live?.drucker || []).find((d) => d.id === platte.drucker) || null;
  }
  return { liste, v, platte, drucker };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const r = db();
  if (!r) { res.setHeader('Cache-Control', 'no-store'); return res.status(503).json({ error: 'Gerade nicht verfügbar.' }); }

  if (req.method === 'GET' && req.query.live) {
    const { liste, v, platte, drucker } = await aktuelle(r);
    const druckt = Boolean(drucker && ['druckt', 'pause', 'vorbereitung'].includes(String(drucker.zustand)));
    if (druckt) await r.set(ZUSCHAUER, 1, { ex: 30 }); // Brücke schickt dann Kamerabilder
    const bild = druckt && drucker ? Boolean(await r.exists(camKey(drucker.id))) : false;
    const zustand = !v ? 'keiner' : druckt ? 'druckt' : platte?.status === 'fertig' ? 'fertig' : 'bald';
    const letzte = liste.filter((x) => x.id !== v?.id && ['gezogen', 'adresse', 'versendet', 'erledigt'].includes(String(x.status)) && x.titel)
      .sort((a, b) => String(b.angelegt || '').localeCompare(String(a.angelegt || ''))).slice(0, 6)
      .map((x) => ({ titel: clip(x.titel, 80), ideeVon: clip(x.ideeVon, 40), datum: String(x.angelegt || '').slice(0, 10) }));
    cdn(res, 8);
    return res.json({
      zustand, titel: v ? clip(v.titel, 80) : '', ideeVon: v ? clip(v.ideeVon, 40) : '', bild,
      fortschritt: druckt ? drucker?.fortschritt ?? null : null, restMin: druckt ? drucker?.restMin ?? null : null,
      schicht: druckt ? drucker?.schicht ?? null : null, schichten: druckt ? drucker?.schichten ?? null : null,
      pause: drucker?.zustand === 'pause', letzte, zeit: new Date().toISOString(),
    });
  }

  if (req.method === 'GET' && req.query.bild) {
    const { drucker } = await aktuelle(r);
    const cam = drucker ? await r.get<{ bild?: string }>(camKey(drucker.id)) : null;
    if (!cam?.bild) { res.setHeader('Cache-Control', 'no-store'); return res.status(404).end(); }
    await r.set(ZUSCHAUER, 1, { ex: 30 });
    cdn(res, 8);
    res.setHeader('Content-Type', 'image/jpeg');
    return res.send(Buffer.from(cam.bild, 'base64'));
  }

  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  if (req.method === 'GET' && typeof req.query.code === 'string') {
    const code = req.query.code.toUpperCase();
    if (!CODE.test(code)) return res.status(404).json({ ok: false });
    const v = (await alle<Verlosung>(r, 'verlosungen')).find((x) => x.code === code);
    if (!v) return res.status(404).json({ ok: false });
    return res.json({ ok: true, titel: clip(v.titel, 80), offen: !v.auftragId });
  }

  if (req.method === 'POST') {
    if (String(req.headers['content-type']).split(';')[0] !== 'application/json') return res.status(415).json({ error: 'JSON erforderlich' });
    if (req.headers.origin) {
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
      let gleich = false; try { gleich = new URL(String(req.headers.origin)).host === host; } catch { /* ungültig */ }
      if (!gleich) return res.status(403).json({ error: 'Herkunft nicht erlaubt' });
    }
    const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
    const n = await r.incr('lf:gewinn:rate:' + sha(ip)); if (n === 1) await r.expire('lf:gewinn:rate:' + sha(ip), 3600);
    if (n > 10) return res.status(429).json({ error: 'Zu viele Versuche. Bitte in einer Stunde erneut.' });
    const b = (req.body || {}) as Record<string, unknown>;
    if (b.website) return res.json({ ok: true }); // verstecktes Feld: Bot
    const code = clip(b.code, 12).toUpperCase();
    const name = clip(b.name, 120), strasse = clip(b.strasse, 160), plz = clip(b.plz, 10), ort = clip(b.ort, 100), email = normMail(b.email);
    if (!CODE.test(code)) return res.status(404).json({ error: 'Dieser Gewinn-Link ist ungültig.' });
    if (!name || !strasse || !/^\d{5}$/.test(plz) || !ort) return res.status(400).json({ error: 'Bitte Name und vollständige Adresse in Deutschland angeben.' });
    if (!email) return res.status(400).json({ error: 'Bitte eine gültige E-Mail-Adresse angeben.' });
    const v = (await alle<Verlosung>(r, 'verlosungen')).find((x) => x.code === code);
    if (!v) return res.status(404).json({ error: 'Dieser Gewinn-Link ist ungültig.' });
    // nur einmal nutzbar, auch bei zwei gleichzeitigen Absendungen
    if (v.auftragId || !(await r.set('lf:gewinn:genutzt:' + code, 1, { nx: true }))) return res.status(409).json({ error: 'Für diesen Gewinn wurde die Adresse schon eingetragen.' });
    try {
      const jetzt = new Date().toISOString();
      const adresse = `${strasse}, ${plz} ${ort}`;
      const vorname = name.split(/\s+/)[0] || '';
      const kontakt = await kontaktSichern(r, { name, vorname, nachname: name.split(/\s+/).slice(1).join(' '), email, strasse, plz, ort, adresse, kundentyp: 'privat', quelle: 'tiktok-verlosung' });
      const auftragId = neueId('g');
      await speichern(r, 'kunden', auftragId, {
        status: 'versandbereit', name, email, adresse, kanal: 'TikTok-Verlosung', kundentyp: 'privat',
        anliegen: `Gewinn: ${clip(v.titel, 80)}`, kontaktId: kontakt.id, kundennr: kontakt.kundennr, betrag: 0,
        verlosungId: v.id, quelle: 'verlosung', statusSeit: jetzt, letzteAktivitaet: jetzt, neu: true, naechster: 'Gewinn verpacken und versenden',
        anfrage: { quelle: 'TikTok-Verlosung', email, strasse, plz, ort, nachricht: `Gewinn aus der Verlosung „${clip(v.titel, 80)}“${v.gewinner ? ` (TikTok: ${clip(v.gewinner, 40)})` : ''}`, eingang: jetzt },
        verlauf: [`${heute()}: Gewinner hat die Adresse eingetragen${v.gewinner ? ` (TikTok: ${clip(v.gewinner, 40)})` : ''}`],
      });
      const { id, ...rest } = v; void id;
      await speichern(r, 'verlosungen', v.id, { ...rest, status: 'adresse', auftragId, adresseAm: jetzt });
      const key = process.env.RESEND_API_KEY;
      if (key) {
        try {
          const resend = new Resend(key);
          const from = process.env.ANFRAGE_ABSENDER || 'LayerForm <rechner@layer-form.de>';
          await resend.emails.send({
            from, to: process.env.ANFRAGE_EMPFAENGER || 'auftrag@layer-form.de', subject: `Gewinner-Adresse: ${clip(v.titel, 80)}`,
            text: `${name} hat die Adresse für „${clip(v.titel, 80)}“ eingetragen.\n\n${name}\n${strasse}\n${plz} ${ort}\n${email}\n\nIm CRM öffnen: https://www.layer-form.de/intern#auftrag=${auftragId}`,
          });
          await resend.emails.send({
            from, to: email, replyTo: process.env.ANFRAGE_EMPFAENGER || 'auftrag@layer-form.de', subject: 'Dein Gewinn ist bald unterwegs',
            text: `Hallo ${vorname},\n\nglückwunsch zu deinem Gewinn „${clip(v.titel, 80)}“! Deine Adresse ist angekommen. Ich verpacke den Druck und schicke ihn dir in den nächsten Tagen. Sobald er unterwegs ist, bekommst du die Sendungsnummer.\n\nViele Grüße\nBenjamin Ridel\nLayerForm · www.layer-form.de`,
          });
        } catch { console.error('Gewinn-Mail fehlgeschlagen'); }
      }
      return res.json({ ok: true });
    } catch (e) {
      await r.del('lf:gewinn:genutzt:' + code).catch(() => {});
      console.error('Gewinn speichern fehlgeschlagen', e instanceof Error ? e.message : e);
      return res.status(502).json({ error: 'Speichern hat nicht geklappt. Bitte versuch es gleich noch einmal.' });
    }
  }
  return res.status(405).json({ error: 'Nicht erlaubt' });
}
