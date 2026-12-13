import { randomBytes } from 'node:crypto';
import type { Redis } from '@upstash/redis';

/**
 * Eigenes CRM von LayerForm: gleiche Ablage wie /api/intern/db
 * (Dokument unter "lf:doc:<sammlung>/<id>", ID-Liste unter "lf:col:<sammlung>").
 */
export const SAMMLUNGEN = ['kunden', 'kontakte', 'aufgaben', 'posteingang', 'kalkverlauf', 'meta'] as const;

/** Status der Aufträge, Reihenfolge = Spalten im Kanban. */
export const STATUS = ['anfrage', 'angebot', 'rechnung', 'bezahlt', 'druck', 'versandbereit', 'abgeschlossen', 'abgesagt'] as const;
export type Status = typeof STATUS[number];
export const BEZAHLT_AB = new Set<Status>(['bezahlt', 'druck', 'versandbereit', 'abgeschlossen']);

export const neueId = (prefix: string) => prefix + Date.now().toString(36) + randomBytes(3).toString('hex');
export const heute = () => new Date().toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' });

export async function holen<T = Record<string, unknown>>(r: Redis, col: string, id: string) {
  return r.get<T>(`lf:doc:${col}/${id}`);
}
export async function speichern(r: Redis, col: string, id: string, data: Record<string, unknown>) {
  await r.set(`lf:doc:${col}/${id}`, data);
  await r.sadd(`lf:col:${col}`, id);
}
/** Nur anlegen, wenn die ID noch frei ist (für Wiederholungen derselben Anfrage). */
export async function anlegenFallsNeu(r: Redis, col: string, id: string, data: Record<string, unknown>) {
  const ok = await r.set(`lf:doc:${col}/${id}`, data, { nx: true });
  if (ok) await r.sadd(`lf:col:${col}`, id);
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

export interface Auftrag {
  status: Status; name: string; email?: string; telefon?: string; firma?: string; adresse?: string;
  kanal: string; anliegen: string; betrag?: number | null; notiz?: string; kundentyp?: string; material?: string;
  statusSeit: string; letzteAktivitaet: string; verlauf: string[]; neu?: boolean; dateien?: { name: string; url: string }[];
  rechnungsnr?: string; naechster?: string; wiedervorlage?: string; bezahltAm?: string;
  quelle?: string; hubspotId?: string; positionen?: unknown[]; nachrichten?: unknown[];
}
