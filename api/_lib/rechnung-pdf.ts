import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { LOGO_PNG } from './logo.js';

/**
 * Rechnungs-PDF von LayerForm (A4, Aufbau nach DIN 5008: Anschriftfeld fürs Fensterkuvert, Infoblock rechts).
 * Erzeugt wird einmal beim Erstellen; das PDF wird unverändert gespeichert und nie neu gebaut.
 */
export type Firma = {
  name: string; inhaber?: string; strasse: string; plz: string; ort: string; email?: string; telefon?: string; web?: string;
  steuernummer?: string; ustid?: string; bank?: string; iban?: string; bic?: string; kontoinhaber?: string;
  kleinunternehmer?: boolean; fusstext?: string;
};
export type Empfaenger = { name: string; firma?: string; strasse?: string; plz?: string; ort?: string; land?: string; email?: string; kundennr?: string };
export type Position = { name: string; beschreibung?: string; menge: number; einheit?: string; einzel: number; summe: number };
export type RechnungDaten = {
  typ: 'rechnung' | 'storno'; nummer: string; datum: string; leistungsdatum: string; faellig?: string;
  empfaenger: Empfaenger; positionen: Position[]; summe: number; firma: Firma;
  bezug?: { nummer: string; datum: string }; bezahltAm?: string; zahlart?: string; bemerkung?: string; auftrag?: string;
};

const MM = 72 / 25.4;
const A4 = { w: 210 * MM, h: 297 * MM };
const RAND_L = 25 * MM, RAND_R = 20 * MM;
const BREITE = A4.w - RAND_L - RAND_R;
const TINTE = rgb(0.067, 0.11, 0.18), GRAU = rgb(0.35, 0.42, 0.5), HELL = rgb(0.55, 0.6, 0.68), LINIE = rgb(0.86, 0.88, 0.91), AKZENT = rgb(0.04, 0.56, 0.69);

export const euro = (n: number) => `${n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const zahl = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 3 });
export const datumDe = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? `${m[3]}.${m[2]}.${m[1]}` : iso; };

// Helvetica kann nur WinAnsi. Alles andere wird ersetzt statt den Export abzubrechen.
const WIN = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
export function sauber(s: unknown): string {
  return String(s ?? '').replace(/\r/g, '').replace(/\t/g, ' ').replace(/−/g, '-').replace(/[\u2009\u202F\u00A0]/g, ' ')
    .replace(/[\u200B-\u200D\uFE0F]/g, '')
    .split(/(?:)/u).map((c) => {
      const k = c.codePointAt(0) || 0;
      if (c === '\n' || (k >= 0x20 && k < 0x7f) || (k >= 0xa0 && k <= 0xff) || WIN.has(c)) return c;
      if (c === '\u2212') return '-';
      if (/\p{Extended_Pictographic}/u.test(c) || k > 0xffff) return ''; // Emojis weglassen
      const n = c.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
      return n && n.charCodeAt(0) < 0x7f ? n : '?';
    }).join('').replace(/ {2,}/g, ' ');
}

function umbrechen(text: string, font: PDFFont, size: number, max: number): string[] {
  const out: string[] = [];
  for (const absatz of sauber(text).split('\n')) {
    let zeile = '';
    for (const wort of absatz.split(/\s+/).filter(Boolean)) {
      const probe = zeile ? `${zeile} ${wort}` : wort;
      if (font.widthOfTextAtSize(probe, size) <= max) { zeile = probe; continue; }
      if (zeile) out.push(zeile);
      // überlange Wörter (z. B. Dateinamen) hart trennen
      let rest = wort;
      while (font.widthOfTextAtSize(rest, size) > max) {
        let i = rest.length; while (i > 1 && font.widthOfTextAtSize(rest.slice(0, i), size) > max) i--;
        out.push(rest.slice(0, i)); rest = rest.slice(i);
      }
      zeile = rest;
    }
    out.push(zeile);
  }
  return out;
}

export async function rechnungPdf(d: RechnungDaten): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const titel = d.typ === 'storno' ? 'Stornorechnung' : 'Rechnung';
  pdf.setTitle(`${titel} ${d.nummer}`); pdf.setAuthor(sauber(d.firma.name)); pdf.setCreator('LayerForm intern'); pdf.setProducer('LayerForm intern');
  pdf.setCreationDate(new Date(`${d.datum}T12:00:00Z`)); pdf.setModificationDate(new Date(`${d.datum}T12:00:00Z`));
  const f = await pdf.embedFont(StandardFonts.Helvetica), fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  const logo = await pdf.embedPng(Buffer.from(LOGO_PNG, 'base64'));
  const F = d.firma;

  const text = (p: PDFPage, s: string, x: number, y: number, o: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; rechts?: boolean } = {}) => {
    const size = o.size ?? 9.5, font = o.font ?? f, t = sauber(s);
    p.drawText(t, { x: o.rechts ? x - font.widthOfTextAtSize(t, size) : x, y, size, font, color: o.color ?? TINTE });
  };
  const linie = (p: PDFPage, y: number, x1 = RAND_L, x2 = A4.w - RAND_R, farbe = LINIE, dicke = 0.6) => p.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: dicke, color: farbe });

  const fuss = (p: PDFPage, nr: number, von: number) => {
    const y0 = 22 * MM; linie(p, y0 + 12);
    const spalten = [
      [F.name + (F.inhaber ? ` · Inh. ${F.inhaber}` : ''), F.strasse, `${F.plz} ${F.ort}`],
      [F.telefon ? `Tel. ${F.telefon}` : '', F.email || '', F.web || ''],
      [F.kontoinhaber || F.bank ? (F.bank || 'Bank') : '', F.iban ? `IBAN ${F.iban}` : '', F.bic ? `BIC ${F.bic}` : ''],
      [F.steuernummer ? `Steuernummer ${F.steuernummer}` : '', F.ustid ? `USt-IdNr. ${F.ustid}` : '', F.kleinunternehmer !== false ? 'Kleinunternehmer (§ 19 UStG)' : ''],
    ];
    const x = [0, 0.26, 0.48, 0.78];
    spalten.forEach((sp, i) => sp.filter(Boolean).forEach((z, j) => text(p, z, RAND_L + x[i] * BREITE, y0 - j * 9.5, { size: 7, color: GRAU })));
    if (von > 1) text(p, `Seite ${nr} von ${von}`, A4.w - RAND_R, y0 + 18, { size: 7, color: HELL, rechts: true });
  };

  const seiten: PDFPage[] = [];
  const neueSeite = () => {
    const s = pdf.addPage([A4.w, A4.h]); seiten.push(s);
    if (seiten.length > 1) { s.drawText(sauber(`${F.name} · ${titel} ${d.nummer} vom ${datumDe(d.datum)}`), { x: RAND_L, y: A4.h - 18 * MM, size: 8.5, font: f, color: GRAU }); }
    return s;
  };

  // ---------- Seite 1: Kopf ----------
  let p = neueSeite();
  const lh = 13 * MM; p.drawImage(logo, { x: RAND_L, y: A4.h - 14 * MM - lh, width: lh, height: lh });
  text(p, F.name, RAND_L + lh + 3 * MM, A4.h - 14 * MM - lh / 2 - 6, { size: 17, font: fb });
  const kopfRechts = [F.strasse, `${F.plz} ${F.ort}`, F.telefon || '', F.email || '', F.web || ''].filter(Boolean);
  kopfRechts.forEach((z, i) => text(p, z, A4.w - RAND_R, A4.h - 16 * MM - i * 11, { size: 8.5, color: GRAU, rechts: true }));

  // Anschriftfeld (DIN 5008 Form B: 45 mm von oben, 85 x 45 mm)
  const feldOben = A4.h - 45 * MM;
  text(p, `${F.name} · ${F.strasse} · ${F.plz} ${F.ort}`, RAND_L, feldOben - 8, { size: 6.5, color: HELL });
  linie(p, feldOben - 11, RAND_L, RAND_L + 85 * MM, LINIE, 0.4);
  const E = d.empfaenger;
  const anschrift = [E.firma, E.name, E.strasse, [E.plz, E.ort].filter(Boolean).join(' '), E.land && !/^(de|deutschland|germany)$/i.test(E.land) ? E.land.toUpperCase() : ''].filter(Boolean) as string[];
  anschrift.slice(0, 6).forEach((z, i) => text(p, z, RAND_L, feldOben - 26 - i * 13, { size: 10.5 }));

  // Infoblock rechts
  const info: [string, string][] = [
    [d.typ === 'storno' ? 'Storno-Nr.' : 'Rechnungsnr.', d.nummer],
    ['Datum', datumDe(d.datum)],
    ...(d.typ === 'storno' && d.bezug ? [['Zu Rechnung', `${d.bezug.nummer} vom ${datumDe(d.bezug.datum)}`] as [string, string]] : []),
    ['Leistungsdatum', /^\d{4}-\d{2}-\d{2}$/.test(d.leistungsdatum) ? datumDe(d.leistungsdatum) : d.leistungsdatum],
    ...(E.kundennr ? [['Kundennr.', E.kundennr] as [string, string]] : []),
  ];
  const ix = A4.w - RAND_R - 70 * MM;
  info.forEach(([k, v], i) => { const y = feldOben - 26 - i * 14; text(p, k, ix, y, { size: 8.5, color: GRAU }); text(p, v, A4.w - RAND_R, y, { size: 9.5, font: fb, rechts: true }); });

  // Titel und Einleitung
  let y = A4.h - 103 * MM;
  text(p, `${titel} ${d.nummer}`, RAND_L, y, { size: 16, font: fb }); y -= 22;
  const anrede = d.typ === 'storno'
    ? `hiermit stornieren wir die Rechnung ${d.bezug?.nummer || ''}${d.bezug ? ` vom ${datumDe(d.bezug.datum)}` : ''} vollständig.`
    : 'vielen Dank für Ihren Auftrag. Für unsere Leistungen berechnen wir Ihnen:';
  for (const z of umbrechen(anrede, f, 10, BREITE)) { text(p, z, RAND_L, y, { size: 10 }); y -= 14; }
  y -= 8;

  // ---------- Positionen ----------
  const sp = { pos: RAND_L, name: RAND_L + 10 * MM, menge: RAND_L + BREITE - 62 * MM, einzel: RAND_L + BREITE - 26 * MM, summe: A4.w - RAND_R };
  const nameBreite = sp.menge - sp.name - 18 * MM;
  const tabellenKopf = () => {
    text(p, 'Pos.', sp.pos, y, { size: 8, color: GRAU }); text(p, 'Beschreibung', sp.name, y, { size: 8, color: GRAU });
    text(p, 'Menge', sp.menge, y, { size: 8, color: GRAU, rechts: true }); text(p, 'Einzelpreis', sp.einzel, y, { size: 8, color: GRAU, rechts: true });
    text(p, 'Gesamt', sp.summe, y, { size: 8, color: GRAU, rechts: true }); y -= 7; linie(p, y, RAND_L, A4.w - RAND_R, TINTE, 0.8); y -= 14;
  };
  const UNTEN = 42 * MM;
  tabellenKopf();
  d.positionen.forEach((pos, i) => {
    const zeilen = umbrechen(pos.name, fb, 9.5, nameBreite);
    const beschr = pos.beschreibung ? umbrechen(pos.beschreibung, f, 8.5, nameBreite) : [];
    const hoehe = zeilen.length * 12 + beschr.length * 11 + 10;
    if (y - hoehe < UNTEN) { p = neueSeite(); y = A4.h - 30 * MM; tabellenKopf(); }
    text(p, String(i + 1), sp.pos, y, { size: 9.5, color: GRAU });
    zeilen.forEach((z, j) => text(p, z, sp.name, y - j * 12, { size: 9.5, font: fb }));
    beschr.forEach((z, j) => text(p, z, sp.name, y - zeilen.length * 12 - j * 11, { size: 8.5, color: GRAU }));
    text(p, `${zahl(pos.menge)}${pos.einheit ? ` ${pos.einheit}` : ''}`, sp.menge, y, { size: 9.5, rechts: true });
    text(p, euro(pos.einzel), sp.einzel, y, { size: 9.5, rechts: true });
    text(p, euro(pos.summe), sp.summe, y, { size: 9.5, rechts: true });
    y -= hoehe - 2; linie(p, y + 8);
  });

  // ---------- Summe und Hinweise ----------
  const hinweise: string[] = [];
  if (F.kleinunternehmer !== false) hinweise.push('Gemäß § 19 UStG wird keine Umsatzsteuer berechnet (Kleinunternehmerregelung).');
  if (d.typ === 'storno') hinweise.push(d.bezahltAm ? 'Der bereits gezahlte Betrag wird Ihnen erstattet.' : 'Die stornierte Rechnung ist damit gegenstandslos. Sie müssen nichts bezahlen.');
  else if (d.bezahltAm) hinweise.push(`Der Betrag wurde am ${datumDe(d.bezahltAm)} bereits${d.zahlart ? ` per ${d.zahlart}` : ''} bezahlt. Vielen Dank!`);
  else if (d.faellig) hinweise.push(`Bitte überweisen Sie den Betrag bis zum ${datumDe(d.faellig)}${F.iban ? ` auf das unten genannte Konto` : ''} und geben Sie dabei die Rechnungsnummer ${d.nummer} an.`);
  if (d.bemerkung) hinweise.push(d.bemerkung);
  const hinweisZeilen = hinweise.flatMap((h) => [...umbrechen(h, f, 9.5, BREITE), '']);
  const gruss = d.typ === 'storno' ? [] : ['Vielen Dank und freundliche Grüße', F.inhaber || F.name];
  if (y - (40 + hinweisZeilen.length * 13 + gruss.length * 13) < UNTEN) { p = neueSeite(); y = A4.h - 30 * MM; }
  y -= 6;
  p.drawRectangle({ x: sp.menge - 20 * MM, y: y - 9, width: sp.summe - sp.menge + 20 * MM + 2, height: 26, color: rgb(0.94, 0.97, 0.98) });
  text(p, d.typ === 'storno' ? 'Stornobetrag' : 'Gesamtbetrag', sp.menge - 17 * MM, y, { size: 10.5, font: fb });
  text(p, euro(d.summe), sp.summe - 3, y, { size: 12, font: fb, color: AKZENT, rechts: true });
  y -= 36;
  for (const z of hinweisZeilen) { if (z) text(p, z, RAND_L, y, { size: 9.5 }); y -= z ? 13 : 6; }
  if (gruss.length) { y -= 6; gruss.forEach((z, i) => text(p, z, RAND_L, y - i * 13, { size: 9.5, font: i ? fb : f })); }
  if (F.fusstext) { y -= 40; for (const z of umbrechen(F.fusstext, f, 8, BREITE)) { if (y < UNTEN) break; text(p, z, RAND_L, y, { size: 8, color: GRAU }); y -= 10; } }

  seiten.forEach((s, i) => fuss(s, i + 1, seiten.length));
  return pdf.save({ useObjectStreams: true });
}
