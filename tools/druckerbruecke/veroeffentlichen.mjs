// Kopiert die Brücke und ihre Einrichtungsskripte nach public/werkstatt-bruecke/ (dort holen Selbst-Update,
// einrichten.sh, einrichten.ps1 und update.sh sie ab) und schreibt version.json mit der Prüfsumme.
// Aufruf: npm run bruecke:veroeffentlichen
// Immer mit LF-Zeilenenden: So liefert Vercel die Dateien aus, und darüber wird die Prüfsumme gebildet.
import fs from 'node:fs'; import crypto from 'node:crypto';
const quelle = new URL('./', import.meta.url);
const ziel = new URL('../../public/werkstatt-bruecke/', import.meta.url); fs.mkdirSync(ziel, { recursive: true });
const lf = (name) => fs.readFileSync(new URL(name, quelle), 'utf8').replace(/\r\n/g, '\n');
const DATEIEN = ['bruecke.mjs', 'einrichten.sh', 'einrichten.ps1', 'update.sh', 'package.json', 'package-lock.json'];
for (const name of DATEIEN) {
  const text = lf(name);
  if (/"geheimnis"\s*:\s*"(?!HIER_)[^"]{24,}"/.test(text)) throw new Error(`${name} enthält ein Geheimnis – abgebrochen`);
  fs.writeFileSync(new URL(name, ziel), text);
}
const code = lf('bruecke.mjs');
const version = /export const VERSION = '([\d.]+)'/.exec(code)?.[1];
if (!version) throw new Error('VERSION in bruecke.mjs nicht gefunden');
fs.writeFileSync(new URL('./version.json', ziel), JSON.stringify({ version, sha256: crypto.createHash('sha256').update(code).digest('hex') }, null, 2) + '\n');
console.log('Brücke', version, 'veröffentlicht:', DATEIEN.join(', '));
