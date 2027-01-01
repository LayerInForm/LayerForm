import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Resend } from 'resend';
import { timingSafeEqual } from 'node:crypto';
import { db } from '../_lib/intern.js';
import { alle, dauerauftraegeAusfuehren } from '../_lib/crm.js';
import { geplanteMailsSenden } from '../_lib/geplant.js';

/**
 * Tägliche Erinnerung (Vercel Cron, siehe vercel.json): fällige Aufgaben, Wiedervorlagen und offene Schritte per E-Mail.
 * Schutz: Vercel sendet "Authorization: Bearer <CRON_SECRET>", wenn CRON_SECRET gesetzt ist.
 * Umgebungsvariablen: CRON_SECRET, RESEND_API_KEY, CRM_ERINNERUNG_AN (Empfänger), CRM_ERINNERUNG=aus zum Abschalten
 */
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const tag = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }); // JJJJ-MM-TT
const DONE = new Set(['abgeschlossen', 'abgesagt']);

function erlaubt(req: VercelRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return String(req.headers['user-agent'] || '').startsWith('vercel-cron/');
  const got = Buffer.from(String(req.headers.authorization || ''));
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

type Zeile = { text: string; sub: string };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (!erlaubt(req)) return res.status(401).json({ error: 'Nicht erlaubt' });
  if (process.env.CRM_ERINNERUNG === 'aus') return res.json({ ok: true, aus: true });
  const r = db(); const key = process.env.RESEND_API_KEY; const an = process.env.CRM_ERINNERUNG_AN || 'info@layer-form.de';
  if (!r || !key) return res.status(503).json({ error: 'Nicht eingerichtet' });

  const heute = tag();
  let neueDauer: string[] = [];
  try { neueDauer = await dauerauftraegeAusfuehren(r, heute); } catch (e) { console.error('Daueraufträge', e instanceof Error ? e.message : e); }
  let geplant: { name: string; betreff: string; fehler?: string }[] = [];
  try { geplant = await geplanteMailsSenden(r); } catch (e) { console.error('Geplante Mails', e instanceof Error ? e.message : e); }
  const [aufgaben, kunden] = await Promise.all([
    alle<{ titel?: string; faellig?: string; erledigt?: boolean; kundeId?: string }>(r, 'aufgaben'),
    alle<{ name?: string; status?: string; wiedervorlage?: string; naechster?: string; neu?: boolean; anliegen?: string }>(r, 'kunden'),
  ]);
  const name = (id?: string) => kunden.find((k) => k.id === id)?.name || '';
  const wer = (k: { name?: string; anliegen?: string }) => `${k.name || 'Kunde'}${k.anliegen ? ' · ' + k.anliegen : ''}`;
  const faellig: Zeile[] = aufgaben.filter((a) => !a.erledigt && a.faellig && a.faellig <= heute)
    .map((a) => ({ text: a.titel || 'Aufgabe', sub: [name(a.kundeId), a.faellig! < heute ? `überfällig seit ${new Date(a.faellig!).toLocaleDateString('de-DE')}` : 'heute'].filter(Boolean).join(' · ') }));
  const wv: Zeile[] = kunden.filter((k) => !DONE.has(k.status || '') && k.wiedervorlage && k.wiedervorlage <= heute)
    .map((k) => ({ text: k.naechster || 'Wiedervorlage', sub: wer(k) }));
  const dauer: Zeile[] = kunden.filter((k) => neueDauer.includes(k.id)).map((k) => ({ text: 'Neuer Dauerauftrag zum Drucken', sub: wer(k) }));
  const neu: Zeile[] = kunden.filter((k) => k.neu && k.status === 'anfrage').map((k) => ({ text: k.anliegen || 'Neue Anfrage', sub: k.name || '' }));
  const antworten: Zeile[] = kunden.filter((k) => k.neu && k.status !== 'anfrage' && !DONE.has(k.status || '')).map((k) => ({ text: 'Neue Nachricht', sub: wer(k) }));
  const bezahlt: Zeile[] = kunden.filter((k) => k.status === 'bezahlt').map((k) => ({ text: 'Druck starten', sub: wer(k) }));
  const versand: Zeile[] = kunden.filter((k) => k.status === 'versandbereit').map((k) => ({ text: 'Versenden', sub: wer(k) }));

  const gepl: Zeile[] = geplant.map((g) => ({ text: g.fehler ? `Nicht gesendet: ${g.betreff}` : `Gesendet: ${g.betreff}`, sub: [g.name, g.fehler].filter(Boolean).join(' · ') }));
  const gruppen: [string, Zeile[]][] = [['Geplante Mails', gepl], ['Daueraufträge – heute erstellt', dauer], ['Fällige Aufgaben', faellig], ['Wiedervorlagen', wv], ['Neue Anfragen', neu], ['Antworten von Kunden', antworten], ['Bezahlt, Druck starten', bezahlt], ['Versandbereit', versand]];
  const voll = gruppen.filter(([, l]) => l.length);
  const anzahl = voll.reduce((s, [, l]) => s + l.length, 0);
  if (!anzahl) return res.json({ ok: true, gesendet: false });

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#111;max-width:600px;font-size:15px;line-height:1.5">
<h2 style="margin:0 0 4px">Heute bei LayerForm</h2><p style="margin:0 0 16px;color:#555">${anzahl} ${anzahl === 1 ? 'Punkt' : 'Punkte'} – <a href="https://www.layer-form.de/intern">intern öffnen</a></p>
${voll.map(([t, l]) => `<h3 style="margin:18px 0 6px;font-size:15px">${esc(t)} (${l.length})</h3><ul style="margin:0;padding-left:18px">${l.map((x) => `<li><b>${esc(x.text)}</b>${x.sub ? ` – ${esc(x.sub)}` : ''}</li>`).join('')}</ul>`).join('')}
</div>`;
  const text = voll.map(([t, l]) => `${t}:\n${l.map((x) => `- ${x.text}${x.sub ? ' – ' + x.sub : ''}`).join('\n')}`).join('\n\n') + '\n\nhttps://www.layer-form.de/intern';
  const sent = await new Resend(key).emails.send({
    from: process.env.CRM_ERINNERUNG_VON || 'LayerForm intern <rechner@layer-form.de>', to: an,
    subject: `Heute: ${anzahl} ${anzahl === 1 ? 'Punkt' : 'Punkte'} bei LayerForm`, html, text,
  });
  if (sent.error) { console.error('Erinnerung', sent.error.message); return res.status(502).json({ error: 'Versand fehlgeschlagen' }); }
  return res.json({ ok: true, gesendet: true, anzahl });
}
