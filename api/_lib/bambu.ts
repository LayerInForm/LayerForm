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

/* ---------- CRM-Lager → Bambu-Filamentmanager ---------- */
const BAMBU_KATALOG: Record<string, [string, string, boolean?]> = { // Name (ohne "Bambu ") → [filamentId, filamentType, isSupport]
  'pla basic': ['GFA00', 'PLA'], 'pla': ['GFA00', 'PLA'], 'pla matte': ['GFA01', 'PLA'], 'pla silk': ['GFA05', 'PLA'], 'pla silk+': ['GFA06', 'PLA'], 'pla metal': ['GFA02', 'PLA'],
  'pla marble': ['GFA07', 'PLA'], 'pla sparkle': ['GFA08', 'PLA'], 'pla tough': ['GFA09', 'PLA'], 'pla tough+': ['GFA10', 'PLA'], 'pla translucent': ['GFA17', 'PLA'], 'pla wood': ['GFA16', 'PLA'],
  'pla galaxy': ['GFA15', 'PLA'], 'pla glow': ['GFA12', 'PLA'], 'pla lite': ['GFA18', 'PLA'], 'pla-cf': ['GFA50', 'PLA-CF'], 'petg basic': ['GFG00', 'PETG'], 'petg': ['GFG00', 'PETG'], 'petg hf': ['GFG02', 'PETG'],
  'petg translucent': ['GFG01', 'PETG'], 'petg matte': ['GFG03', 'PETG'], 'petg-cf': ['GFG50', 'PETG-CF'], 'abs': ['GFB00', 'ABS'], 'asa': ['GFB01', 'ASA'], 'pc': ['GFC00', 'PC'],
  'tpu for ams': ['GFU02', 'TPU-AMS'], 'tpu 85a': ['GFU04', 'TPU'], 'tpu 90a': ['GFU03', 'TPU'], 'tpu 95a': ['GFU01', 'TPU'], 'tpu 95a hf': ['GFU00', 'TPU'],
  'support for pla': ['GFS02', 'PLA', true], 'support for pla/petg': ['GFS05', 'PLA', true], 'pva': ['GFS04', 'PVA', true],
};
const FARBEN: [string, string][] = [['knochenweiß', '#EDE6D6'], ['babyblau', '#9FD3F0'], ['hellblau', '#9FD3F0'], ['dunkelblau', '#1E3A8A'], ['klein blue', '#002FA7'], ['dunkelgrau', '#4B5058'],
  ['transparent', '#E8EEF2'], ['vivid yellow', '#FFD400'], ['fuchsia', '#D3197F'], ['giftgrün', '#7AD63A'], ['schwarz', '#000000'], ['weiß', '#FFFFFF'], ['grau', '#8E949B'], ['silber', '#C0C4C8'],
  ['gold', '#D4AF37'], ['rot', '#C8102E'], ['orange', '#F28C28'], ['gelb', '#FFD400'], ['grün', '#2FA84F'], ['blau', '#0A2989'], ['lila', '#7E4BB8'], ['rosa', '#F4A6C1'], ['braun', '#7B4B2A']];
const farbe = (n: string) => FARBEN.find(([k]) => n.toLowerCase().includes(k))?.[1] || '';
export type LagerSpule = { material?: string; farbe?: string; hersteller?: string; gramm?: number | string | null; ort?: string; notiz?: string; zustand?: string };
/** Datensatz zum Anlegen im Filamentmanager. */
export function lagerZuBambu(s: LagerSpule) {
  const herst = String(s.hersteller || '').trim(); const mat = String(s.material || '').trim(); const m = mat.toLowerCase();
  let id = '', typ = '', support = false, vendor = herst || 'Generic', name = mat;
  if (/bambu/i.test(herst) && BAMBU_KATALOG[m]) { [id, typ, support = false] = BAMBU_KATALOG[m] as [string, string, boolean?]; vendor = 'Bambu Lab'; name = m === 'pla' ? 'PLA Basic' : m === 'petg' ? 'PETG Basic' : mat; }
  else if (/tpu/.test(m)) { id = 'GFU99'; typ = 'TPU'; }
  else if (/petg/.test(m)) { id = 'GFG99'; typ = 'PETG'; }
  else if (/silk/.test(m) && /pla/.test(m)) { id = 'GFL96'; typ = 'PLA'; }
  else if (/pla/.test(m)) { id = 'GFL99'; typ = 'PLA'; }
  else if (/asa/.test(m)) { id = 'GFB98'; typ = 'ASA'; }
  else if (/abs/.test(m)) { id = 'GFB99'; typ = 'ABS'; }
  else if (/fiberon|pa6|pa-cf|nylon/.test(m)) { id = 'GFN98'; typ = 'PA-CF'; }
  else { id = 'GFL99'; typ = 'PLA'; }
  const teile = String(s.farbe || '').split('/').map((t) => farbe(t)).filter(Boolean);
  const g = s.gramm == null || s.gramm === '' ? 1000 : Math.max(0, Math.round(Number(s.gramm) || 0));
  const notiz = [s.farbe && teile.length !== 1 ? s.farbe : '', s.notiz || '', s.ort && s.ort !== 'Lager' ? `CRM: ${s.ort}` : ''].filter(Boolean).join(' · ').slice(0, 100);
  return {
    createType: 'manual', filamentVendor: vendor, filamentType: typ, filamentName: name, filamentId: id, isSupport: support,
    color: (teile[0] || '#FFFFFF') + 'FF', colorType: 0, netWeight: g, totalNetWeight: Math.max(1000, g), note: notiz,
  };
}
