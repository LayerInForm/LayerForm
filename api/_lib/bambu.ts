import type { Redis } from '@upstash/redis';

/**
 * Bambu-Cloud (inoffizielle Schnittstelle von api.bambulab.com, wie sie Bambu Studio/Orca nutzen).
 * Das CRM meldet sich einmal mit dem Bambu-Konto an (Passwort wird nicht gespeichert, nur der Zugangsschlüssel),
 * liest den Filamentmanager und zieht nach einem Druck das Gewicht dort ab.
 */
const API = 'https://api.bambulab.com';
const KOPF = {
  'User-Agent': 'bambu_network_agent/01.09.05.01', 'X-BBL-Client-Name': 'OrcaSlicer', 'X-BBL-Client-Type': 'slicer', 'X-BBL-Client-Version': '01.09.05.51',
  'X-BBL-Language': 'de-DE', 'X-BBL-OS-Type': 'linux', 'X-BBL-OS-Version': '6.2.0', 'X-BBL-Agent-Version': '01.09.05.01', 'X-BBL-Executable-info': '{}', 'X-BBL-Agent-OS-Type': 'linux',
  Accept: 'application/json', 'Content-Type': 'application/json', 'Accept-Encoding': 'gzip, deflate',
};
export const KONTO = 'lf:bambu:konto', ROH = 'lf:bambu:roh', FIL = '/v1/design-user-service/my/filament/v2';

export type Konto = { email: string; token: string; ablauf?: string; angemeldet: string };
export type RohSpule = Record<string, unknown> & { id: number | string; netWeight?: number; totalNetWeight?: number; inPrinter?: boolean | number; amsId?: number; slotId?: number; filamentType?: string; filamentName?: string; filamentVendor?: string; color?: string; colors?: string[]; depleted?: boolean | number; RFID?: string; note?: string };

export class BambuFehler extends Error { status: number; daten: Record<string, unknown>; constructor(m: string, s: number, d: Record<string, unknown> = {}) { super(m); this.status = s; this.daten = d; } }

export async function bambu<T = Record<string, unknown>>(methode: string, pfad: string, body?: unknown, token?: string, versuch = 0): Promise<T> {
  const r = await fetch(API + pfad, { method: methode, headers: { ...KOPF, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(12000) });
  const text = await r.text(); let j: Record<string, unknown> = {};
  try { j = text ? JSON.parse(text) : {}; } catch { j = { roh: text.slice(0, 160) }; }
  if (!r.ok) console.warn('Bambu', methode, pfad, r.status, r.headers.get('server') || '', r.headers.get('cf-ray') ? 'cf' : '', text.replace(/\s+/g, ' ').slice(0, 220));
  if (r.status === 403 && versuch < 2 && !/cloudflare/i.test(text)) { await new Promise((ok) => setTimeout(ok, 800 * (versuch + 1))); return bambu<T>(methode, pfad, body, token, versuch + 1); }
  if (!r.ok) {
    const msg = String(j.message || j.error || '').slice(0, 160);
    const schritt = pfad.includes('/login') ? 'Anmeldung' : pfad.includes('/bind') ? 'Kontoprüfung' : pfad.includes('/filament') ? 'Filament abrufen' : pfad.includes('sendemail') ? 'Code senden' : pfad;
    throw new BambuFehler(r.status === 401 ? 'Bambu-Anmeldung abgelaufen oder falsch' : r.status === 403 ? `Bambu-Cloud lehnt die Anfrage ab (403, ${schritt}${/cloudflare/i.test(text) ? ', Cloudflare' : ''})` : `Bambu-Cloud antwortet ${r.status}${msg ? `: ${msg}` : ''}`, r.status, j);
  }
  return j as T;
}

export async function kontoHolen(r: Redis) { return r.get<Konto>(KONTO); }

/** Schritt 1: E-Mail + Passwort. Liefert entweder ein Konto oder { code: true }, wenn Bambu einen Mail-Code verlangt. */
export async function anmelden(r: Redis, email: string, passwort: string) {
  const a = await bambu<{ accessToken?: string; expiresIn?: number; loginType?: string; tfaKey?: string }>('POST', '/v1/user-service/user/login', { account: email, password: passwort });
  if (a.accessToken) return { konto: await speichern(r, email, a.accessToken, a.expiresIn) };
  if (a.loginType === 'tfa') throw new BambuFehler('Dein Bambu-Konto nutzt eine Authenticator-App. Das wird hier noch nicht unterstützt.', 400);
  if (!passwort) await neuerCode(email); // Konten ohne Passwort (Google/Apple): Code anfordern
  // Bei loginType "verifyCode" schickt Bambu den Code selbst. Kein zweiter Code, sonst wird der erste ungültig.
  return { code: true };
}
export async function neuerCode(email: string) { await bambu('POST', '/v1/user-service/user/sendemail/code', { email, type: 'codeLogin' }); }
/** Schritt 2: Code aus der Mail. */
export async function mitCode(r: Redis, email: string, code: string) {
  let a: { accessToken?: string; expiresIn?: number };
  try { a = await bambu('POST', '/v1/user-service/user/login', { account: email, code }); }
  catch (e) {
    if (e instanceof BambuFehler && e.status === 400 && Number(e.daten.code) === 1) { await neuerCode(email); throw new BambuFehler('Der Code war abgelaufen. Bambu hat gerade einen neuen geschickt – bitte den aus der neuesten Mail eingeben.', 409); }
    if (e instanceof BambuFehler && e.status === 400 && Number(e.daten.code) === 2) throw new BambuFehler('Der Code stimmt nicht. Bitte den aus der neuesten Mail von Bambu eingeben.', 409);
    throw e;
  }
  if (!a.accessToken) throw new BambuFehler('Code nicht angenommen', 400);
  return { konto: await speichern(r, email, a.accessToken, a.expiresIn) };
}
async function speichern(r: Redis, email: string, token: string, expiresIn?: number) {
  const sek = Number(expiresIn) || 90 * 86400;
  const konto: Konto = { email, token, angemeldet: new Date().toISOString(), ablauf: new Date(Date.now() + sek * 1000).toISOString() };
  await r.set(KONTO, konto, { ex: Math.max(3600, sek) });
  return konto;
}

/** Rohdaten aller Spulen aus dem Filamentmanager. */
export async function spulenHolen(r: Redis, konto: Konto): Promise<RohSpule[]> {
  try {
    const j = await bambu<{ hits?: RohSpule[]; data?: RohSpule[] }>('GET', FIL, undefined, konto.token);
    const liste = Array.isArray(j.hits) ? j.hits : Array.isArray(j.data) ? j.data : [];
    await r.set(ROH, liste);
    return liste;
  } catch (e) {
    if (e instanceof BambuFehler && e.status === 401) await r.del(KONTO);
    throw e;
  }
}
export async function spuleSetzen(konto: Konto, s: RohSpule, netWeight: number) {
  await bambu('PUT', FIL, { ...s, netWeight }, konto.token);
}
