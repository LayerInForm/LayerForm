import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Resend } from 'resend';
import { db, fail, requireAuth } from '../_lib/intern.js';
import { heute, holen, mitNachricht, speichern, type Nachricht } from '../_lib/crm.js';

/**
 * E-Mail an einen Kunden direkt aus layer-form.de/intern senden (über Resend, Domain layer-form.de).
 * Antworten des Kunden landen in Gmail (Reply-To) und kommen über den Gmail-Abgleich zurück in den Auftrag.
 * Bei einer Antwort auf eine Kundenmail werden In-Reply-To/References gesetzt, damit der Verlauf beim Kunden zusammenbleibt.
 * Die Kopie (BCC) trägt den Kopf "X-LayerForm-CRM", damit der Gmail-Abgleich sie nicht doppelt einträgt.
 * Umgebungsvariablen: RESEND_API_KEY, CRM_ABSENDER, CRM_ANTWORT_AN, CRM_BCC + CRM_KOPIE=an (sonst keine Kopie)
 */
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const MAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return fail(res, 405, 'method', 'Nur POST');
  if (!(await requireAuth(req, res))) return;
  const key = process.env.RESEND_API_KEY;
  if (!key) return fail(res, 503, 'not_configured', 'E-Mail-Versand ist nicht eingerichtet (RESEND_API_KEY fehlt).');
  const r = db();
  if (!r) return fail(res, 503, 'db_not_configured', 'Datenbank nicht eingerichtet');

  const b = (req.body || {}) as { kundeId?: unknown; an?: unknown; betreff?: unknown; text?: unknown; vorlage?: unknown; antwortAuf?: unknown };
  const kundeId = String(b.kundeId || '');
  const an = String(b.an || '').trim();
  const betreff = String(b.betreff || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
  const text = String(b.text || '').replace(/\r/g, '').trim().slice(0, 20000);
  const antwortAuf = String(b.antwortAuf || '').trim();
  if (!/^[\w.-]{1,120}$/.test(kundeId)) return fail(res, 400, 'bad_request', 'Auftrag fehlt');
  if (!MAIL.test(an) || an.length > 200) return fail(res, 400, 'bad_request', 'E-Mail-Adresse ungültig');
  if (!betreff || text.length < 2) return fail(res, 400, 'bad_request', 'Betreff oder Text fehlt');
  if (antwortAuf && !/^<[^<>\s]{3,300}>$/.test(antwortAuf)) return fail(res, 400, 'bad_request', 'Ungültiger Verweis');

  const auftrag = await holen<Record<string, unknown>>(r, 'kunden', kundeId);
  if (!auftrag) return fail(res, 404, 'not_found', 'Auftrag nicht gefunden');

  const from = process.env.CRM_ABSENDER || 'LayerForm <info@layer-form.de>';
  const replyTo = process.env.CRM_ANTWORT_AN || 'info@layer-form.de';
  // Keine Kopie an LayerForm: gesendete Mails stehen im Auftrag unter „Nachrichten“. Nur mit CRM_KOPIE=an wieder aktiv.
  const bcc = process.env.CRM_KOPIE === 'an' ? (process.env.CRM_BCC || '') : '';
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#111;max-width:600px;white-space:pre-wrap">${esc(text)}</div>`;
  const headers: Record<string, string> = { 'X-LayerForm-CRM': kundeId };
  if (antwortAuf) { headers['In-Reply-To'] = antwortAuf; headers.References = antwortAuf; }
  try {
    const sent = await new Resend(key).emails.send({ from, to: an, replyTo, ...(bcc ? { bcc } : {}), subject: betreff, text, html, headers });
    if (sent.error) throw new Error(sent.error.message);
    const jetzt = new Date().toISOString();
    const n: Nachricht = { id: 'r' + (sent.data?.id || Date.now().toString(36)), datum: jetzt, richtung: 'aus', von: from, an, betreff, text: text.slice(0, 4000), quelle: 'crm', vorlage: String(b.vorlage || '').slice(0, 40) };
    // frisch lesen, damit parallel eingegangene Nachrichten nicht verloren gehen
    const aktuell = (await holen<Record<string, unknown>>(r, 'kunden', kundeId)) || auftrag;
    const { liste } = mitNachricht(aktuell.nachrichten, n);
    const verlauf = Array.isArray(aktuell.verlauf) ? aktuell.verlauf : [];
    await speichern(r, 'kunden', kundeId, {
      ...aktuell, letzteAktivitaet: jetzt, neu: false, nachrichten: liste,
      verlauf: [...verlauf, `${heute()}: E-Mail „${betreff}“ gesendet`].slice(-40),
    });
    return res.json({ ok: true, nachricht: n });
  } catch (e) {
    console.error('Mailversand fehlgeschlagen', e instanceof Error ? e.message : e);
    return fail(res, 502, 'send_failed', 'Die E-Mail konnte nicht gesendet werden. Bitte später erneut versuchen.');
  }
}
