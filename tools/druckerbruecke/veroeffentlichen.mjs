// Kopiert die Brücke nach public/werkstatt-bruecke/ (Selbst-Update und update.sh holen sie dort ab).
import fs from 'node:fs'; import crypto from 'node:crypto';
const ziel = new URL('../../public/werkstatt-bruecke/', import.meta.url); fs.mkdirSync(ziel, { recursive: true });
const code = fs.readFileSync(new URL('./bruecke.mjs', import.meta.url));
const version = /const VERSION = '([\d.]+)'/.exec(code.toString())[1];
fs.writeFileSync(new URL('./bruecke.mjs', ziel), code);
fs.copyFileSync(new URL('./update.sh', import.meta.url), new URL('./update.sh', ziel));
fs.writeFileSync(new URL('./version.json', ziel), JSON.stringify({ version, sha256: crypto.createHash('sha256').update(code).digest('hex') }, null, 2) + '\n');
console.log('Brücke', version, 'veröffentlicht');
