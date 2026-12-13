import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Resend } from 'resend';
import { db, fail, requireAuth } from '../_lib/intern.js';
import { heute, holen, speichern } from '../_lib/crm.js';

/**
 * E-Mail an einen Kunden direkt aus layer-form.de/intern senden (über Resend, Domain layer-form.de).
 * Antworten des Kunden landen im normalen Postfach (Reply-To). Eine Kopie geht per BCC an das eigene Postfach,
 * damit der Verlauf auch in Gmail vollständig ist.
 * Umgebungsvariablen: RESEND_API_KEY, CRM_ABSENDER, CRM_ANTWORT_AN, CRM_BCC (leer = keine Kopie)
 */
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return fail(res, 405, 'method', 'Nur POST');
  if (!requireAuth(req, res)) return;
  const key = process.env.RESEND_API_KEY;
  if (!key) return fail(res, 503, 'not_configured', 'E-Mail-Versand ist nicht eingerichtet (RESEND_API_KEY fehlt).');
  const r = db();
  if (!r) return fail(res, 503, 'db_not_configured', 'Datenbank nicht eingerichtet');

  const b = (req.body || {}) as { kundeId?: unknown; an?: unknown; betreff?: unknown; text?: unknown; vorlage?: unknown };
  const kundeId = String(b.kundeId || '');
  const an = String(b.an || '').trim();
  const betreff = String(b.betreff || '').trim().slice(0, 200);
  const text = String(b.text || '').replace(/\r/g, '').trim().slice(0, 20000);
  if (!/^[\w.-]{1,120}$/.test(kundeId)) return fail(res, 400, 'bad_request', 'Kunde fehlt');
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(an)) return fail(res, 400, 'bad_request', 'E-Mail-Adresse ungültig');
  if (!betreff || text.length < 2) return fail(res, 400, 'bad_request', 'Betreff oder Text fehlt');

  const kunde = await holen<Record<string, unknown>>(r, 'kunden', kundeId);
  if (!kunde) return fail(res, 404, 'not_found', 'Kunde nicht gefunden');

  const from = process.env.CRM_ABSENDER || 'LayerForm <info@layer-form.de>';
  const replyTo = process.env.CRM_ANTWORT_AN || 'info@layer-form.de';
  const bcc = process.env.CRM_BCC ?? 'info@layer-form.de';
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#111;max-width:600px;white-space:pre-wrap">${esc(text)}</div>`;
  try {
    const sent = await new Resend(key).emails.send({ from, to: an, replyTo, ...(bcc ? { bcc } : {}), subject: betreff, text, html });
    if (sent.error) throw new Error(sent.error.message);
    const jetzt = new Date().toISOString();
    const nachrichten = Array.isArray(kunde.nachrichten) ? kunde.nachrichten : [];
    const verlauf = Array.isArray(kunde.verlauf) ? kunde.verlauf : [];
    await speichern(r, 'kunden', kundeId, {
      ...kunde,
      letzteAktivitaet: jetzt,
      nachrichten: [...nachrichten, { datum: jetzt, an, betreff, text: text.slice(0, 4000), id: sent.data?.id || '' }].slice(-30),
      verlauf: [...verlauf, `${heute()}: E-Mail „${betreff}“ gesendet${b.vorlage ? ` (Vorlage ${String(b.vorlage).slice(0, 40)})` : ''}`].slice(-40),
    });
    return res.json({ ok: true });
  } catch (e) {
    console.error('Mailversand fehlgeschlagen', e instanceof Error ? e.message : e);
    return fail(res, 502, 'send_failed', 'Die E-Mail konnte nicht gesendet werden. Bitte später erneut versuchen.');
  }
}
