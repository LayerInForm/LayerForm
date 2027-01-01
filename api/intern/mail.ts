import type { VercelRequest, VercelResponse } from '@vercel/node';
import { db, fail, requireAuth } from '../_lib/intern.js';
import { kundenMailSenden, MailFehler } from '../_lib/kundenmail.js';

/**
 * E-Mail an einen Kunden direkt aus layer-form.de/intern senden (über Resend, Domain layer-form.de).
 * Antworten des Kunden landen in Gmail (Reply-To) und kommen über den Gmail-Abgleich zurück in den Auftrag.
 * Bei einer Antwort auf eine Kundenmail werden In-Reply-To/References gesetzt, damit der Verlauf beim Kunden zusammenbleibt.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return fail(res, 405, 'method', 'Nur POST');
  if (!(await requireAuth(req, res))) return;
  const r = db();
  if (!r) return fail(res, 503, 'db_not_configured', 'Datenbank nicht eingerichtet');
  const b = (req.body || {}) as { kundeId?: unknown; an?: unknown; betreff?: unknown; text?: unknown; vorlage?: unknown; antwortAuf?: unknown };
  try {
    const n = await kundenMailSenden(r, String(b.kundeId || ''), { an: String(b.an || ''), betreff: String(b.betreff || ''), text: String(b.text || ''), vorlage: String(b.vorlage || ''), antwortAuf: String(b.antwortAuf || '') });
    return res.json({ ok: true, nachricht: n });
  } catch (e) {
    if (e instanceof MailFehler) return fail(res, e.status, e.code, e.message);
    console.error('Mailversand fehlgeschlagen', e instanceof Error ? e.message : e);
    return fail(res, 502, 'send_failed', 'Die E-Mail konnte nicht gesendet werden. Bitte später erneut versuchen.');
  }
}
