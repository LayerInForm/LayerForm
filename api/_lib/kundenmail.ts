import { Resend } from 'resend';
import type { Redis } from '@upstash/redis';
import { heute, holen, mitNachricht, speichern, type Nachricht } from './crm.js';

/**
 * E-Mail an einen Kunden senden (Resend, Domain layer-form.de) und im Auftrag unter „Nachrichten“ eintragen.
 * Genutzt von /api/intern/mail (CRM), /api/intern/jarvis (Sprachassistent) und der täglichen Erinnerung (geplante Mails).
 * Umgebungsvariablen: RESEND_API_KEY, CRM_ABSENDER, CRM_ANTWORT_AN, CRM_BCC + CRM_KOPIE=an (sonst keine Kopie)
 */
export const MAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export class MailFehler extends Error { constructor(public status: number, public code: string, msg: string) { super(msg); } }

export async function kundenMailSenden(r: Redis, kundeId: string, m: { an: string; betreff: string; text: string; vorlage?: string; antwortAuf?: string; quelle?: string }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new MailFehler(503, 'not_configured', 'E-Mail-Versand ist nicht eingerichtet (RESEND_API_KEY fehlt).');
  const an = String(m.an || '').trim(); const betreff = String(m.betreff || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
  const text = String(m.text || '').replace(/\r/g, '').trim().slice(0, 20000); const antwortAuf = String(m.antwortAuf || '').trim();
  if (!/^[\w.-]{1,120}$/.test(kundeId)) throw new MailFehler(400, 'bad_request', 'Auftrag fehlt');
  if (!MAIL.test(an) || an.length > 200) throw new MailFehler(400, 'bad_request', 'E-Mail-Adresse ungültig');
  if (!betreff || text.length < 2) throw new MailFehler(400, 'bad_request', 'Betreff oder Text fehlt');
  if (antwortAuf && !/^<[^<>\s]{3,300}>$/.test(antwortAuf)) throw new MailFehler(400, 'bad_request', 'Ungültiger Verweis');
  const auftrag = await holen<Record<string, unknown>>(r, 'kunden', kundeId);
  if (!auftrag) throw new MailFehler(404, 'not_found', 'Auftrag nicht gefunden');
  const from = process.env.CRM_ABSENDER || 'LayerForm <info@layer-form.de>';
  const replyTo = process.env.CRM_ANTWORT_AN || 'info@layer-form.de';
  const bcc = process.env.CRM_KOPIE === 'an' ? (process.env.CRM_BCC || '') : '';
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#111;max-width:600px;white-space:pre-wrap">${esc(text)}</div>`;
  const headers: Record<string, string> = { 'X-LayerForm-CRM': kundeId };
  if (antwortAuf) { headers['In-Reply-To'] = antwortAuf; headers.References = antwortAuf; }
  const sent = await new Resend(key).emails.send({ from, to: an, replyTo, ...(bcc ? { bcc } : {}), subject: betreff, text, html, headers });
  if (sent.error) { console.error('Mailversand fehlgeschlagen', sent.error.message); throw new MailFehler(502, 'send_failed', 'Die E-Mail konnte nicht gesendet werden. Bitte später erneut versuchen.'); }
  const jetzt = new Date().toISOString();
  const n: Nachricht = { id: 'r' + (sent.data?.id || Date.now().toString(36)), datum: jetzt, richtung: 'aus', von: from, an, betreff, text: text.slice(0, 4000), quelle: m.quelle || 'crm', vorlage: String(m.vorlage || '').slice(0, 40) };
  // Die Mail ist raus: ein Fehler beim Eintragen darf nicht zu einem zweiten Versand führen
  try {
  const aktuell = (await holen<Record<string, unknown>>(r, 'kunden', kundeId)) || auftrag;
  const { liste } = mitNachricht(aktuell.nachrichten, n);
  const verlauf = Array.isArray(aktuell.verlauf) ? aktuell.verlauf : [];
  await speichern(r, 'kunden', kundeId, { ...aktuell, letzteAktivitaet: jetzt, neu: false, nachrichten: liste, verlauf: [...verlauf, `${heute()}: E-Mail „${betreff}“ gesendet${m.quelle === 'jarvis' ? ' (per Sprachassistent)' : m.quelle === 'geplant' ? ' (geplant)' : ''}`].slice(-40) });
  } catch (e) { console.error('Mail gesendet, aber nicht im Auftrag eingetragen', e instanceof Error ? e.message : e); }
  return n;
}
