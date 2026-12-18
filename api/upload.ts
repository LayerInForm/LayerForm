import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import { createHash } from 'node:crypto';
import { db, requireAuth } from './_lib/intern.js';

/**
 * Erzeugt Upload-Berechtigungen für den Preisrechner.
 * Die Dateien gehen direkt vom Browser in den Vercel-Blob-Speicher (auch große STL-Dateien).
 * Benötigt die Umgebungsvariable BLOB_READ_WRITE_TOKEN (wird beim Verbinden eines Blob-Speichers automatisch gesetzt).
 * Schutz: nur von der eigenen Website, höchstens 30 Dateien pro Stunde und Anschluss, nur 3D-Formate, Bilder, PDF/DXF/ZIP bis 50 MB.
 */
const LIMIT_PRO_STUNDE = 40;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Nur POST erlaubt' });
  const body = req.body as HandleUploadBody;
  // Interner Bereich: Dateien an Produkte (nur angemeldet, größere Dateien erlaubt)
  const intern = body?.type === 'blob.generate-client-token' && /^(produkte|drucke)\//.test(String(body.payload?.pathname || ''));
  if (intern && !(await requireAuth(req, res))) return;
  if (body?.type === 'blob.generate-client-token' && !intern) {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
    let ok = false;
    try { const u = new URL(String(req.headers.origin || '')); ok = u.protocol === 'https:' && u.host.toLowerCase() === host; } catch { ok = false; }
    if (!ok) return res.status(403).json({ error: 'Herkunft nicht erlaubt' });
    const r = db();
    if (r) {
      const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
      const key = 'lf:upload:rate:' + createHash('sha256').update(ip).digest('hex');
      try {
        const n = await r.incr(key);
        if (n === 1) await r.expire(key, 3600);
        if (n > LIMIT_PRO_STUNDE) { res.setHeader('Retry-After', '3600'); return res.status(429).json({ error: 'Zu viele Uploads. Bitte später erneut versuchen.' }); }
      } catch { /* Begrenzung nicht verfügbar: Upload trotzdem erlauben */ }
    }
  }
  if (!process.env.BLOB_READ_WRITE_TOKEN) return res.status(503).json({ error: 'Datei-Upload ist gerade nicht verfügbar. Bitte senden Sie die Datei per E-Mail.' });
  try {
    const json = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async (pathname) => {
        if (intern) {
          if (!/^(produkte|drucke)\/[\w-]+\/[\w.\-]+\.(stl|3mf|step|stp|obj|f3d|f3z|iges|igs|blend|scad|gcode|jpe?g|png|webp|heic|pdf|dxf|svg|zip)$/i.test(pathname)) throw new Error('Dateityp nicht erlaubt');
          return { maximumSizeInBytes: 200 * 1024 * 1024, addRandomSuffix: true };
        }
        if (!/^anfragen\/[\w.\-]+\.(stl|3mf|step|stp|obj|jpe?g|png|webp|heic|pdf|dxf|svg|zip)$/i.test(pathname)) throw new Error('Dateityp nicht erlaubt');
        return { maximumSizeInBytes: 50 * 1024 * 1024, addRandomSuffix: true };
      },
    });
    return res.status(200).json(json);
  } catch (e) {
    return res.status(400).json({ error: (e as Error).message });
  }
}
