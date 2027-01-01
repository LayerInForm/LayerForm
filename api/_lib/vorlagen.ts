/**
 * E-Mail-Vorlagen fürs CRM auf dem Server (gleich wie DEFAULT_VORLAGEN in public/intern.js).
 * Eigene Vorlagen aus dem CRM liegen unter meta/vorlagen und haben Vorrang.
 */
import type { Redis } from '@upstash/redis';
import { holen } from './crm.js';

export type Vorlage = { id: string; label: string; betreff: string; text: string };
export const GOOGLE_BEWERTUNG = 'https://www.google.com/maps/search/?api=1&query=LayerForm+3D+Druck+Service+Bargteheide';
export const MWST = 'Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.';
export const SIGNATUR = 'Viele Grüße\nBenjamin Ridel\nLayerForm · www.layer-form.de';
export const STANDARD_VORLAGEN: Vorlage[] = [
  { id: 'frei', label: 'Freier Text', betreff: 'Ihre Anfrage bei LayerForm', text: '{anrede}\n\n\n\n{signatur}' },
  { id: 'eingang', label: 'Anfrage erhalten', betreff: 'Ihre Anfrage bei LayerForm', text: '{anrede}\n\nvielen Dank für Ihre Anfrage{anliegen_klammer}. Ich schaue mir alles in Ruhe an und melde mich bis [Tag] mit einem Angebot bei Ihnen.\n\n{signatur}' },
  { id: 'rueckfrage', label: 'Infos benötigt', betreff: 'Ein paar Angaben fehlen noch', text: '{anrede}\n\nvielen Dank für Ihre Anfrage{anliegen_klammer}. Damit ich Ihnen ein genaues Angebot machen kann, brauche ich noch:\n- die 3D-Datei (STL oder STEP) oder ein Foto mit Maßen\n- die gewünschte Stückzahl\n- falls bekannt: Material und Farbe\n- bis wann Sie die Teile benötigen\n\nSie können die Dateien einfach als Antwort auf diese Mail schicken.\n\n{signatur}' },
  { id: 'problem', label: 'Problem mit der Datei', betreff: 'Rückfrage zu Ihrer Datei', text: '{anrede}\n\nich habe mir Ihre Datei angesehen. Dabei ist mir Folgendes aufgefallen:\n[Problem beschreiben, z. B. Wandstärke zu dünn, Maße unklar, Datei beschädigt]\n\nIch schlage vor: [Lösungsvorschlag]. Passt das für Sie, oder schicken Sie mir eine angepasste Datei?\n\n{signatur}' },
  { id: 'angebot', label: 'Angebot senden', betreff: 'Ihr Angebot von LayerForm', text: '{anrede}\n\nvielen Dank für Ihre Anfrage. Gerne fertige ich Ihren Auftrag{anliegen_doppelpunkt}.\n\n{positionen}\nGesamt: {betrag} zzgl. Versand\n{mwst}\n\nLieferzeit: ca. [Lieferzeit] nach Zahlungseingang.\n\nWenn das für Sie passt, geben Sie mir kurz Bescheid. Ich erstelle Ihnen dann die Rechnung und starte den Druck, sobald die Zahlung eingegangen ist. Für die Rechnung benötige ich Ihren vollständigen Namen und Ihre Adresse, falls noch nicht geschickt.\n\n{signatur}' },
  { id: 'nachfassen', label: 'Nachfassen', betreff: 'Kurze Rückfrage zu Ihrem Angebot', text: '{anrede}\n\nich wollte kurz nachfragen, ob Sie mein Angebot über {betrag} erhalten haben und ob noch Fragen offen sind. Ich passe es gerne an.\n\n{signatur}' },
  { id: 'termin', label: 'Liefertermin bestätigen', betreff: 'Ihr Liefertermin', text: '{anrede}\n\nvielen Dank für Ihren Auftrag{anliegen_klammer}. Ich habe ihn eingeplant, voraussichtlich ist er am [Datum] fertig.\n\nSobald alles bereit ist, melde ich mich wieder.\n\n{signatur}' },
  { id: 'freigabe', label: 'Muster zur Freigabe', betreff: 'Bitte um Freigabe', text: '{anrede}\n\nanbei ein Foto vom ersten Musterteil. Bitte schauen Sie kurz drüber und geben Sie mir Bescheid, ob alles so passt. Danach starte ich die restliche Produktion.\n\n{signatur}' },
  { id: 'erinnerung', label: 'Zahlungserinnerung', betreff: 'Erinnerung zu Ihrer Rechnung', text: '{anrede}\n\nich wollte kurz an die Rechnung {rechnungsnr} über {betrag} erinnern. Sobald die Zahlung eingegangen ist, starte ich den Druck.\n\nFalls Sie bereits überwiesen haben, betrachten Sie diese Nachricht einfach als erledigt.\n\n{signatur}' },
  { id: 'zahlung', label: 'Zahlung erhalten', betreff: 'Zahlung erhalten, Druck startet', text: '{anrede}\n\nvielen Dank, Ihre Zahlung ist eingegangen. Ich starte jetzt den Druck und melde mich, sobald Ihr Auftrag versandbereit ist.\n\n{signatur}' },
  { id: 'versand', label: 'Versand', betreff: 'Ihr Auftrag ist unterwegs', text: '{anrede}\n\nIhr Auftrag ist fertig und heute auf dem Weg zu Ihnen. Sendungsnummer: [Sendungsnummer]\n\nBei Fragen melden Sie sich jederzeit gerne.\n\n{signatur}' },
  { id: 'abholung', label: 'Abholbereit', betreff: 'Ihr Auftrag ist abholbereit', text: '{anrede}\n\nIhr Auftrag ist fertig und kann in Bargteheide abgeholt werden. Wann passt es Ihnen?\n\n{signatur}' },
  { id: 'bewertung', label: 'Bewertung', betreff: 'Wie zufrieden sind Sie?', text: '{anrede}\n\nich hoffe, Ihre Teile sind gut angekommen und passen. Wenn Sie zufrieden sind, würde ich mich sehr über eine kurze Bewertung bei Google freuen, das hilft mir als kleinem Betrieb enorm:\n{bewertungslink}\n\nVielen Dank!\n{signatur}' },
  { id: 'absage', label: 'Absage', betreff: 'Ihre Anfrage bei LayerForm', text: '{anrede}\n\nvielen Dank für Ihre Anfrage. Leider kann ich diesen Auftrag nicht übernehmen.\n\nIch wünsche Ihnen viel Erfolg bei Ihrem Projekt.\n\n{signatur}' },
];

export async function vorlagenLaden(r: Redis): Promise<Vorlage[]> {
  const m = await holen<{ items?: Vorlage[] }>(r, 'meta', 'vorlagen');
  return Array.isArray(m?.items) && m!.items!.length ? m!.items! : STANDARD_VORLAGEN;
}
const euro = (n: number) => `${(Number(n) || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
type Pos = { name?: string; menge?: number; einzel?: number; summe?: number; mats?: string };
/** Platzhalter {name} füllen. Eckige Klammern [..] bleiben stehen und müssen vor dem Senden ersetzt werden. */
export function fuellen(text: string, a: Record<string, unknown>, kontakt?: Record<string, unknown> | null, extra: Record<string, string> = {}) {
  const pos = (Array.isArray(a.positionen) ? a.positionen : []) as Pos[];
  const posText = pos.length ? pos.map((p) => `${p.menge} × ${p.name}${p.mats ? ` (${p.mats})` : ''}: ${euro(p.summe ?? (Number(p.menge) || 0) * (Number(p.einzel) || 0))}`).join('\n') + '\n' : '';
  const name = String(a.name || '');
  const werte: Record<string, string> = {
    anrede: name ? `Hallo ${name},` : 'Hallo,', name, vorname: String(a.vorname || name.split(/\s+/)[0] || ''), firma: String(a.firma || ''), anliegen: String(a.anliegen || ''),
    anliegen_klammer: a.anliegen ? ` (${a.anliegen})` : '', anliegen_doppelpunkt: a.anliegen ? `: ${a.anliegen}` : '',
    betrag: a.betrag ? euro(Number(a.betrag)) : '[Preis]', positionen: posText, rechnungsnr: String(a.rechnungsnr || ''), kundennr: String(a.kundennr || kontakt?.kundennr || ''),
    mwst: MWST, bewertungslink: GOOGLE_BEWERTUNG, signatur: SIGNATUR,
  };
  let t = String(text).replace(/\{(\w+)\}/g, (m, k) => (k in werte ? werte[k] : m)).replace(/ {2,}/g, ' ').replace(/ ([.,])/g, '$1');
  for (const [k, v] of Object.entries(extra)) if (v) t = t.replace(new RegExp(`\\[${k}\\]`, 'gi'), v);
  return t;
}
/** Noch offene Stellen wie [Sendungsnummer] */
export const offeneStellen = (t: string) => [...new Set([...String(t).matchAll(/\[([^\]\n]{2,40})\]/g)].map((m) => m[1]))];
