import { createHash, randomBytes } from 'node:crypto';
import type { Redis } from '@upstash/redis';

/**
 * Eigenes CRM von LayerForm: gleiche Ablage wie /api/intern/db
 * (Dokument unter "lf:doc:<sammlung>/<id>", ID-Liste unter "lf:col:<sammlung>").
 * "lf:rev" (Hash) zählt Änderungen je Sammlung, damit die Oberfläche nur bei Änderungen neu lädt.
 * "lf:idx:mail:<hash>" / "lf:idx:tel:<hash>" verweisen auf Kontakte (Kundenstamm).
 */
export const SAMMLUNGEN = ['kunden', 'kontakte', 'aufgaben', 'posteingang', 'kalkverlauf', 'meta', 'dauerauftraege', 'produkte', 'archiv', 'lager', 'drucke', 'teile', 'verlosungen'] as const;

/** Status der Aufträge, Reihenfolge = Spalten im Kanban. */
export const STATUS = ['anfrage', 'angebot', 'rechnung', 'bezahlt', 'druck', 'versandbereit', 'abgeschlossen', 'abgesagt'] as const;
export type Status = typeof STATUS[number];
export const BEZAHLT_AB = new Set<Status>(['bezahlt', 'druck', 'versandbereit', 'abgeschlossen']);
export const ERLEDIGT = new Set<string>(['abgeschlossen', 'abgesagt']);

export const neueId = (prefix: string) => prefix + Date.now().toString(36) + randomBytes(3).toString('hex');
export const heute = () => new Date().toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' });
export const tagIso = (plusTage = 0) => new Date(Date.now() + plusTage * 864e5).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 32);
export const clip = (s: unknown, n = 300) => String(s ?? '').trim().slice(0, n);

export const normMail = (s: unknown) => {
  const m = String(s ?? '').toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/);
  return m ? m[0] : '';
};
export const normTel = (s: unknown) => {
  const d = String(s ?? '').replace(/\D/g, '');
  return d.length >= 7 ? d.slice(-9) : '';
};

export async function bump(r: Redis, col: string) {
  try { await r.hincrby('lf:rev', col, 1); } catch { /* nur ein Hinweis für die Oberfläche */ }
}
export async function holen<T = Record<string, unknown>>(r: Redis, col: string, id: string) {
  return r.get<T>(`lf:doc:${col}/${id}`);
}
export async function speichern(r: Redis, col: string, id: string, data: Record<string, unknown>) {
  await r.set(`lf:doc:${col}/${id}`, data);
  await r.sadd(`lf:col:${col}`, id);
  await bump(r, col);
}
/** Nur anlegen, wenn die ID noch frei ist (für Wiederholungen derselben Anfrage). */
export async function anlegenFallsNeu(r: Redis, col: string, id: string, data: Record<string, unknown>) {
  const ok = await r.set(`lf:doc:${col}/${id}`, data, { nx: true });
  if (ok) { await r.sadd(`lf:col:${col}`, id); await bump(r, col); }
  return Boolean(ok);
}
export async function alle<T = Record<string, unknown>>(r: Redis, col: string): Promise<(T & { id: string })[]> {
  const ids = (await r.smembers(`lf:col:${col}`)) as string[];
  if (!ids.length) return [];
  const out: (T & { id: string })[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100);
    const vals = await r.mget<(T | null)[]>(...part.map((id) => `lf:doc:${col}/${id}`));
    part.forEach((id, j) => { if (vals[j]) out.push({ ...(vals[j] as T), id }); });
  }
  return out;
}

/* ---------------- Kundenstamm ---------------- */
export interface Kontakt {
  kundennr?: string; name?: string; vorname?: string; nachname?: string; email?: string; telefon?: string; firma?: string;
  strasse?: string; plz?: string; ort?: string; adresse?: string; kundentyp?: string; quelle?: string; notiz?: string;
  angelegt?: string; letzteAnfrage?: string; anfragen?: number; hubspotId?: string; etsyKey?: string; [k: string]: unknown;
}
export const adresseAus = (k: Kontakt) => k.adresse || [k.strasse, [k.plz, k.ort].filter(Boolean).join(' ')].filter(Boolean).join(', ');

export async function naechsteKundennr(r: Redis) {
  const n = await r.incr('lf:seq:kunde');
  return 'K-' + String(1000 + n);
}
/** Hält die Suchverweise (E-Mail, Telefon, Etsy-Käufer) für einen Kontakt aktuell. */
export async function indexKontakt(r: Redis, id: string, k: Kontakt) {
  const ops: Promise<unknown>[] = [];
  const m = normMail(k.email); if (m) ops.push(r.set('lf:idx:mail:' + sha(m), id));
  const t = normTel(k.telefon); if (t) ops.push(r.set('lf:idx:tel:' + sha(t), id));
  if (k.etsyKey) ops.push(r.set('lf:idx:etsy:' + sha(String(k.etsyKey)), id));
  await Promise.all(ops);
}
/** Sucht einen Kontakt über E-Mail, Telefon oder Etsy-Käufer. Verweise werden gegengeprüft (veraltete werden ignoriert). */
export async function findeKontakt(r: Redis, q: { email?: string; telefon?: string; etsyKey?: string }) {
  const tries: [string, (k: Kontakt) => boolean][] = [];
  const m = normMail(q.email); if (m) tries.push(['lf:idx:mail:' + sha(m), (k) => normMail(k.email) === m]);
  const t = normTel(q.telefon); if (t) tries.push(['lf:idx:tel:' + sha(t), (k) => normTel(k.telefon) === t]);
  if (q.etsyKey) tries.push(['lf:idx:etsy:' + sha(q.etsyKey), (k) => k.etsyKey === q.etsyKey]);
  for (const [key, check] of tries) {
    const id = await r.get<string>(key);
    if (!id) continue;
    const k = await holen<Kontakt>(r, 'kontakte', id);
    if (k && check(k)) return { id, kontakt: k };
  }
  return null;
}
/**
 * Legt einen Kunden im Kundenstamm an oder ergänzt den vorhandenen (leere Felder werden gefüllt, nichts überschrieben).
 */
export async function kontaktSichern(r: Redis, input: Kontakt): Promise<{ id: string; neu: boolean; kundennr: string }> {
  const jetzt = String(input.letzteAnfrage || new Date().toISOString());
  const clean: Kontakt = {};
  for (const [k, v] of Object.entries(input)) if (v != null && v !== '') clean[k] = typeof v === 'string' ? v.trim() : v;
  if (clean.email) clean.email = normMail(clean.email) || String(clean.email);
  const found = await findeKontakt(r, clean);
  if (found) {
    const cur = found.kontakt;
    const merged: Kontakt = { ...cur };
    for (const [k, v] of Object.entries(clean)) if ((merged[k] == null || merged[k] === '') && k !== 'quelle') merged[k] = v;
    if (!merged.kundennr) merged.kundennr = await naechsteKundennr(r);
    merged.letzteAnfrage = String(cur.letzteAnfrage || '') > jetzt ? cur.letzteAnfrage : jetzt;
    merged.anfragen = (Number(cur.anfragen) || 0) + 1;
    if (!merged.adresse) merged.adresse = adresseAus(merged);
    await speichern(r, 'kontakte', found.id, merged);
    await indexKontakt(r, found.id, merged);
    return { id: found.id, neu: false, kundennr: String(merged.kundennr) };
  }
  const id = neueId('c');
  const kundennr = await naechsteKundennr(r);
  const neu: Kontakt = { ...clean, kundennr, angelegt: new Date().toISOString(), letzteAnfrage: jetzt, anfragen: 1 };
  if (!neu.name) neu.name = [neu.vorname, neu.nachname].filter(Boolean).join(' ') || neu.firma || neu.email || 'Unbekannt';
  if (!neu.adresse) neu.adresse = adresseAus(neu);
  await speichern(r, 'kontakte', id, neu);
  await indexKontakt(r, id, neu);
  return { id, neu: true, kundennr };
}

/* ---------------- Nachrichten ---------------- */
export interface Nachricht {
  id: string; datum: string; richtung: 'ein' | 'aus'; von?: string; an?: string; betreff: string; text: string;
  mid?: string; quelle?: string; vorlage?: string;
}
/** Entfernt zitierte frühere Nachrichten und Signaturen grob, damit nur der neue Text gespeichert wird. */
export function neuerText(body: string, max = 3500) {
  const lines = String(body || '').replace(/\r/g, '').split('\n');
  const out: string[] = [];
  for (const line of lines) {
    if (/^\s*>/.test(line)) continue;
    if (/^\s*(Am|On) .{4,120}(schrieb|wrote)/i.test(line)) break;
    if (/^-{2,}\s*(Original|Ursprüngliche)/i.test(line)) break;
    if (/^\s*(Von|From):\s.+/i.test(line) && out.length > 2) break;
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}
/** Hängt eine Nachricht an (ohne Doppelte), hält höchstens 40 Nachrichten pro Auftrag. */
export function mitNachricht(liste: unknown, n: Nachricht): { liste: Nachricht[]; neu: boolean } {
  const arr = Array.isArray(liste) ? (liste as Nachricht[]) : [];
  if (arr.some((x) => x && (x.id === n.id || (n.mid && x.mid === n.mid)))) return { liste: arr, neu: false };
  const next = [...arr, n].sort((a, b) => String(a.datum).localeCompare(String(b.datum))).slice(-40);
  return { liste: next, neu: true };
}

export interface Auftrag {
  status: Status; name: string; email?: string; telefon?: string; firma?: string; adresse?: string;
  kanal: string; anliegen: string; betrag?: number | null; notiz?: string; kundentyp?: string; material?: string;
  statusSeit: string; letzteAktivitaet: string; verlauf: string[]; neu?: boolean; dateien?: { name: string; url: string }[];
  rechnungsnr?: string; naechster?: string; wiedervorlage?: string; bezahltAm?: string;
  quelle?: string; hubspotId?: string; positionen?: unknown[]; nachrichten?: Nachricht[];
  kontaktId?: string; kundennr?: string; anfrage?: Record<string, unknown>; kalkulationen?: unknown[];
}

/* ---------------- Daueraufträge ---------------- */
export interface Dauerauftrag {
  kontaktId?: string; kundennr?: string; name?: string; firma?: string; email?: string; telefon?: string; adresse?: string;
  bezeichnung?: string; positionen?: { name: string; mats?: string; menge: number; einzel: number; summe: number }[];
  intervallAnzahl?: number; intervallEinheit?: 'woche' | 'monat'; naechste?: string; vorlaufTage?: number; aktiv?: boolean;
  notiz?: string; letzteErstellt?: string; auftraege?: string[];
}
/** Nächster Termin nach "datum" (JJJJ-MM-TT) im Intervall. */
export function naechsterTermin(datum: string, anzahl = 1, einheit: 'woche' | 'monat' = 'monat') {
  const [y, m, d] = datum.split('-').map(Number);
  const n = Math.max(1, Math.min(52, Math.round(anzahl) || 1));
  if (einheit === 'woche') return new Date(Date.UTC(y, m - 1, d + 7 * n)).toISOString().slice(0, 10);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
/** Erzeugt für fällige Daueraufträge je einen Auftrag (genau einmal pro Termin) und rückt den Termin weiter. */
export async function dauerauftraegeAusfuehren(r: Redis, stichtag = tagIso(), opt: { id?: string; sofort?: boolean } = {}) {
  const liste = (await alle<Dauerauftrag>(r, 'dauerauftraege')).filter((d) => !opt.id || d.id === opt.id);
  const erstellt: string[] = [];
  for (const da of liste) {
    let runden = 0;
    while ((da.aktiv !== false || opt.sofort) && da.naechste && runden < (opt.sofort ? 1 : 3)) {
      const ab = new Date(Date.parse(da.naechste + 'T12:00:00Z') - (Number(da.vorlaufTage) || 0) * 864e5).toISOString().slice(0, 10);
      if (!opt.sofort && ab > stichtag) break;
      runden++;
      const id = 'd' + da.id.replace(/[^\w-]/g, '').slice(0, 30) + '-' + da.naechste.replace(/-/g, '');
      const pos = (da.positionen || []).map((p) => ({ ...p, summe: Math.round(Number(p.menge) * Number(p.einzel) * 100) / 100 }));
      const betrag = Math.round(pos.reduce((s, p) => s + p.summe, 0) * 100) / 100;
      const jetzt = new Date().toISOString();
      const neu = await anlegenFallsNeu(r, 'kunden', id, {
        status: 'druck', name: da.name || da.firma || 'Dauerauftrag', email: da.email || '', telefon: da.telefon || '', firma: da.firma || '',
        adresse: da.adresse || '', kanal: 'Dauerauftrag', kundentyp: 'unternehmen', anliegen: `${da.bezeichnung || 'Dauerauftrag'} (Lieferung ${da.naechste.split('-').reverse().join('.')})`,
        betrag, positionen: pos, kontaktId: da.kontaktId || '', kundennr: da.kundennr || '', dauerauftragId: da.id, zahlungNachLieferung: true,
        lieferdatum: da.naechste, naechster: 'Drucken, liefern, dann Rechnung in Lexware', wiedervorlage: da.naechste, notiz: da.notiz || '',
        anfrage: { quelle: 'Dauerauftrag', betreff: da.bezeichnung || '', wunschtermin: da.naechste.split('-').reverse().join('.'), eingang: jetzt },
        statusSeit: jetzt, letzteAktivitaet: jetzt, neu: true, quelle: 'dauerauftrag',
        verlauf: [`${heute()}: automatisch aus Dauerauftrag „${da.bezeichnung || ''}“ erstellt (Lieferung ${da.naechste.split('-').reverse().join('.')})`],
      });
      if (neu) erstellt.push(id);
      const { id: daId, ...rest } = da;
      da.auftraege = [...(da.auftraege || []), id].slice(-24);
      da.letzteErstellt = da.naechste;
      da.naechste = naechsterTermin(da.naechste, da.intervallAnzahl, da.intervallEinheit);
      await speichern(r, 'dauerauftraege', daId, { ...rest, auftraege: da.auftraege, letzteErstellt: da.letzteErstellt, naechste: da.naechste });
    }
  }
  return erstellt;
}
