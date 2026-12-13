import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Redis } from '@upstash/redis';

/**
 * Gemeinsame Hilfen für den internen Bereich (layer-form.de/intern).
 *
 * Anmeldung: Passwort (INTERN_PASSWORT) + Code aus einer Authenticator-App.
 * Sitzung: zufälliger Schlüssel in einem HttpOnly-Cookie (für Skripte im Browser unsichtbar);
 * in der Datenbank liegt nur dessen Hash mit Ablaufzeit. Abmelden löscht die Sitzung serverseitig.
 *
 * Umgebungsvariablen:
 *   INTERN_PASSWORT        Passwort für die Anmeldung (Pflicht, mind. 12 Zeichen empfohlen)
 *   SESSION_SECRET         optional, zusätzlicher Schlüssel für die verschlüsselte 2FA-Ablage
 *   INTERN_2FA_RESET=1     erlaubt vorübergehend, die Authenticator-App neu einzurichten
 *   KV_REST_API_URL / KV_REST_API_TOKEN  (oder UPSTASH_REDIS_REST_URL / _TOKEN) – Datenbank
 */
export const fail = (res: VercelResponse, status: number, code: string, error: string) => res.status(status).json({ code, error });

export const COOKIE = '__Host-lf_s';
const sessKey = (token: string) => 'lf:sess:' + createHash('sha256').update(token).digest('hex');
const SESS_SET = 'lf:sessions';

let redis: Redis | null = null;
export function db(): Redis | null {
  if (redis) return redis;
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  redis = new Redis({ url, token });
  return redis;
}

export function passwordMatches(input: string) {
  const pw = process.env.INTERN_PASSWORT || '';
  const a = createHash('sha256').update(input).digest(), b = createHash('sha256').update(pw).digest();
  return pw.length > 0 && timingSafeEqual(a, b);
}

export const clientIp = (req: VercelRequest) => String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();

function readCookie(req: VercelRequest, name: string) {
  const raw = String(req.headers.cookie || '');
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}

/** Nur Anfragen von der eigenen Seite (Schutz gegen fremde Seiten, die im Namen des Browsers senden). */
export function sameOrigin(req: VercelRequest) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  const origin = String(req.headers.origin || '');
  if (origin) {
    try { const u = new URL(origin); if (u.protocol !== 'https:' || u.host.toLowerCase() !== host) return false; } catch { return false; }
  }
  return req.headers['x-lf-intern'] === '1';
}

export async function neueSitzung(res: VercelResponse, req: VercelRequest, merken: boolean) {
  const r = db(); if (!r) throw new Error('db');
  const token = randomBytes(32).toString('base64url');
  const ttl = merken ? 30 * 86400 : 12 * 3600;
  const key = sessKey(token);
  await r.set(key, { seit: new Date().toISOString(), ua: String(req.headers['user-agent'] || '').slice(0, 160), merken }, { ex: ttl });
  await r.sadd(SESS_SET, key);
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${ttl}`);
}
export async function sitzungBeenden(req: VercelRequest, res: VercelResponse) {
  const r = db(); const token = readCookie(req, COOKIE);
  if (r && token) { const key = sessKey(token); await r.del(key); await r.srem(SESS_SET, key); }
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`);
}
export async function alleSitzungenBeenden(res: VercelResponse) {
  const r = db(); if (!r) return;
  const keys = (await r.smembers(SESS_SET)) as string[];
  if (keys.length) await r.del(...keys);
  await r.del(SESS_SET);
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`);
}
export async function sitzungGueltig(req: VercelRequest) {
  const r = db(); const token = readCookie(req, COOKIE);
  if (!r || !token || token.length > 100) return false;
  return Boolean(await r.get(sessKey(token)));
}

/** Für alle internen Schnittstellen: gleiche Herkunft + gültige Sitzung. */
export async function requireAuth(req: VercelRequest, res: VercelResponse): Promise<boolean> {
  res.setHeader('Cache-Control', 'no-store');
  if (!sameOrigin(req)) { fail(res, 403, 'origin', 'Anfrage nicht erlaubt'); return false; }
  try {
    if (!(await sitzungGueltig(req))) { fail(res, 401, 'unauthorized', 'Nicht angemeldet'); return false; }
  } catch { fail(res, 503, 'db', 'Datenbank nicht erreichbar'); return false; }
  return true;
}

export const origin = (req: VercelRequest) => {
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0];
  return `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
};
