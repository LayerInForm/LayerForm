import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';

/** Zeitbasierte Einmalcodes (RFC 6238, 6 Stellen, 30 Sekunden) für Authenticator-Apps. */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(s: string) {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0; const out: number[] = [];
  for (const c of clean) {
    value = (value << 5) | ALPHABET.indexOf(c); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
export const neuesGeheimnis = () => base32Encode(randomBytes(20));

function hotp(secret: Buffer, counter: number) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', secret).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const code = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(code % 1_000_000).padStart(6, '0');
}
/** Prüft einen Code (±1 Zeitfenster). Gibt den verwendeten Zähler zurück, damit derselbe Code nicht zweimal gilt. */
export function pruefeCode(secretB32: string, code: string, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const secret = base32Decode(secretB32);
  const t = Math.floor(now / 30000);
  for (const d of [0, -1, 1]) if (hotp(secret, t + d) === code) return t + d;
  return null;
}
export const otpauthUrl = (secret: string, konto = 'intern', aussteller = 'LayerForm') =>
  `otpauth://totp/${encodeURIComponent(aussteller)}:${encodeURIComponent(konto)}?secret=${secret}&issuer=${encodeURIComponent(aussteller)}&algorithm=SHA1&digits=6&period=30`;

/* Verschlüsselte Ablage des Geheimnisses in der Datenbank (AES-256-GCM, Schlüssel nur in Vercel). */
const key = () => createHash('sha256').update('lf-2fa:' + (process.env.SESSION_SECRET || process.env.INTERN_PASSWORT || '')).digest();
export function verschluesseln(text: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.');
}
export function entschluesseln(blob: string): string | null {
  try {
    const [iv, tag, enc] = blob.split('.').map((s) => Buffer.from(s, 'base64url'));
    const d = createDecipheriv('aes-256-gcm', key(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
  } catch { return null; }
}
