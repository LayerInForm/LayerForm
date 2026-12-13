import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createHash, randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import {
  alleSitzungenBeenden, clientIp, db, fail, neueSitzung, passwordMatches, sameOrigin, sitzungBeenden, sitzungGueltig,
} from '../_lib/intern.js';
import { entschluesseln, neuesGeheimnis, otpauthUrl, pruefeCode, verschluesseln } from '../_lib/totp.js';

/**
 * Anmeldung für layer-form.de/intern: Passwort + 6-stelliger Code aus einer Authenticator-App.
 * Aktionen (op): status, login, einrichten (erste Einrichtung der App), abmelden, ueberall-abmelden.
 * Schutz: Sperre nach 8 Fehlversuchen pro IP (15 Min.) und 40 Fehlversuchen insgesamt (1 Std.),
 * jeder Code gilt nur einmal, Geheimnis verschlüsselt gespeichert.
 */
const TOTP_KEY = 'lf:auth:totp';
const LAST_KEY = 'lf:auth:totp:last';
const hash = (s: string) => createHash('sha256').update(s).digest('hex');

async function zaehleFehler(ip: string) {
  const r = db()!;
  const k1 = 'lf:intern:login:fail:' + hash(ip), k2 = 'lf:intern:login:fail:alle';
  const [a, b] = await Promise.all([r.incr(k1), r.incr(k2)]);
  if (a === 1) await r.expire(k1, 900);
  if (b === 1) await r.expire(k2, 3600);
}
async function gesperrt(ip: string) {
  const r = db()!;
  const [a, b] = await r.mget<(number | null)[]>('lf:intern:login:fail:' + hash(ip), 'lf:intern:login:fail:alle');
  return Number(a) >= 8 || Number(b) >= 40;
}
const langsam = () => new Promise((resolve) => setTimeout(resolve, 700));

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return fail(res, 405, 'method', 'Nur POST');
  if (!sameOrigin(req)) return fail(res, 403, 'origin', 'Anfrage nicht erlaubt');
  const r = db();
  if (!r) return fail(res, 503, 'db', 'Anmeldung vorübergehend nicht verfügbar');
  if (!process.env.INTERN_PASSWORT) return fail(res, 503, 'not_configured', 'Kein Passwort eingerichtet');
  const b = (req.body || {}) as { op?: string; passwort?: unknown; code?: unknown; merken?: unknown; einrichtung?: unknown };
  const ip = clientIp(req);

  try {
    const stored = await r.get<string>(TOTP_KEY);
    const resetErlaubt = process.env.INTERN_2FA_RESET === '1';
    const eingerichtet = Boolean(stored) && !resetErlaubt;

    if (b.op === 'status') {
      return res.json({ angemeldet: await sitzungGueltig(req), zweiFaktor: eingerichtet, passwortKurz: (process.env.INTERN_PASSWORT || '').length < 12 });
    }
    if (b.op === 'abmelden') { await sitzungBeenden(req, res); return res.json({ ok: true }); }
    if (b.op === 'ueberall-abmelden') {
      if (!(await sitzungGueltig(req))) return fail(res, 401, 'unauthorized', 'Nicht angemeldet');
      await alleSitzungenBeenden(res); return res.json({ ok: true });
    }

    if (await gesperrt(ip)) {
      res.setHeader('Retry-After', '900');
      return fail(res, 429, 'rate_limited', 'Zu viele Fehlversuche. Bitte in 15 Minuten erneut versuchen.');
    }
    const pw = typeof b.passwort === 'string' && b.passwort.length <= 1024 ? b.passwort : '';
    if (!passwordMatches(pw)) { await zaehleFehler(ip); await langsam(); return fail(res, 401, 'wrong', 'Passwort oder Code falsch'); }
    const code = String(b.code ?? '').replace(/\s/g, '');
    const merken = b.merken === true;

    if (b.op === 'login') {
      if (!eingerichtet) {
        // Erste Einrichtung: neues Geheimnis vorbereiten (10 Minuten gültig), erst nach bestätigtem Code aktiv.
        const secret = neuesGeheimnis();
        const einrichtung = randomBytes(24).toString('base64url');
        await r.set('lf:auth:totp:pending:' + hash(einrichtung), verschluesseln(secret), { ex: 600 });
        const url = otpauthUrl(secret, 'intern');
        const qr = await QRCode.toDataURL(url, { margin: 1, width: 240, errorCorrectionLevel: 'M' });
        return res.json({ einrichten: true, einrichtung, qr, schluessel: secret.replace(/(.{4})/g, '$1 ').trim() });
      }
      const secret = entschluesseln(stored!);
      if (!secret) return fail(res, 503, 'totp_key', 'Die gespeicherte Authenticator-Einrichtung passt nicht mehr zum Passwort. In Vercel INTERN_2FA_RESET=1 setzen, neu einrichten, danach wieder entfernen.');
      const counter = pruefeCode(secret, code);
      const last = Number(await r.get(LAST_KEY)) || 0;
      if (counter == null || counter <= last) { await zaehleFehler(ip); await langsam(); return fail(res, 401, 'wrong', 'Passwort oder Code falsch'); }
      await r.set(LAST_KEY, counter, { ex: 3600 });
      await r.del('lf:intern:login:fail:' + hash(ip));
      await neueSitzung(res, req, merken);
      return res.json({ ok: true });
    }

    if (b.op === 'einrichten') {
      if (eingerichtet) return fail(res, 409, 'exists', 'Die Authenticator-App ist bereits eingerichtet.');
      const token = String(b.einrichtung || '');
      const pending = token && token.length < 100 ? await r.get<string>('lf:auth:totp:pending:' + hash(token)) : null;
      const secret = pending ? entschluesseln(pending) : null;
      if (!secret) return fail(res, 410, 'expired', 'Die Einrichtung ist abgelaufen. Bitte neu anmelden.');
      const counter = pruefeCode(secret, code);
      if (counter == null) { await zaehleFehler(ip); return fail(res, 401, 'wrong', 'Der Code stimmt nicht. Uhrzeit am Handy prüfen und den aktuellen Code eingeben.'); }
      await r.set(TOTP_KEY, verschluesseln(secret));
      await r.set(LAST_KEY, counter, { ex: 3600 });
      await r.del('lf:auth:totp:pending:' + hash(token));
      await alleSitzungenBeenden(res);
      await neueSitzung(res, req, merken);
      return res.json({ ok: true, hinweis: resetErlaubt ? 'Neu eingerichtet. Bitte INTERN_2FA_RESET in Vercel wieder entfernen.' : '' });
    }
    return fail(res, 400, 'bad_request', 'Unbekannte Aktion');
  } catch (e) {
    console.error('login', e instanceof Error ? e.message : e);
    return fail(res, 503, 'server', 'Anmeldung vorübergehend nicht verfügbar');
  }
}
