const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// Die Brücke braucht ihr eigenes mqtt-Paket (tools/druckerbruecke: npm ci). Ohne das werden diese Tests übersprungen.
const ordner = path.resolve('tools/druckerbruecke');
const bereit = fs.existsSync(path.join(ordner, 'node_modules', 'mqtt'));
const laden = () => { process.env.LF_BRUECKE_TEST = '1'; return import(pathToFileURL(path.join(ordner, 'bruecke.mjs')).href); };

test('ssdp-meldung eines P1S wird gelesen, fremde meldungen nicht', { skip: !bereit && 'tools/druckerbruecke: npm ci fehlt' }, async () => {
  const { ssdpLesen } = await laden();
  const meldung = 'NOTIFY * HTTP/1.1\r\nHOST: 239.255.255.250:1990\r\nServer: UPnP/1.0\r\nLocation: 192.168.178.159\r\nNT: urn:bambulab-com:device:3dprinter:1\r\nUSN: 01P00C661801219\r\nCache-Control: max-age=1800\r\nDevModel.bambu.com: C12\r\nDevName.bambu.com: 1.0\r\nDevConnect.bambu.com: lan\r\nDevBind.bambu.com: free\r\n\r\n';
  assert.deepEqual(JSON.parse(JSON.stringify(ssdpLesen(meldung, '10.0.0.9'))), { ip: '192.168.178.159', seriennummer: '01P00C661801219', modellCode: 'C12', modell: 'Bambu Lab P1S', name: '1.0' });
  assert.equal(ssdpLesen(meldung.replace('Location: 192.168.178.159\r\n', ''), '192.168.178.7').ip, '192.168.178.7');
  assert.equal(ssdpLesen('NOTIFY * HTTP/1.1\r\nNT: upnp:rootdevice\r\nUSN: uuid:abc\r\n\r\n', '192.168.178.2'), null);
  assert.equal(ssdpLesen(meldung.replace('USN: 01P00C661801219', 'USN: <script>'), '1.2.3.4'), null);
});

test('unbekannte modelle bekommen einen lesbaren namen', { skip: !bereit && 'tools/druckerbruecke: npm ci fehlt' }, async () => {
  const { modellName, namensVorschlag } = await laden();
  assert.equal(modellName('N2S'), 'Bambu Lab A1');
  assert.equal(modellName('ZZ9'), 'Bambu Lab (ZZ9)');
  assert.equal(namensVorschlag('1.2'), 'Drucker 1.2');
  assert.equal(namensVorschlag('Werkstatt links'), 'Werkstatt links');
  assert.equal(namensVorschlag(''), 'Bambu-Drucker');
});

test('nur private heimnetze werden durchsucht, keine vpn- oder tailscale-netze', { skip: !bereit && 'tools/druckerbruecke: npm ci fehlt' }, async () => {
  const { lokaleNetze } = await laden();
  const netze = lokaleNetze({
    Ethernet: [{ family: 'IPv4', address: '192.168.178.46', internal: false }, { family: 'IPv6', address: 'fe80::1', internal: false }],
    Tailscale: [{ family: 'IPv4', address: '100.76.240.47', internal: false }],
    NordLynx: [{ family: 'IPv4', address: '10.5.0.2', internal: false }],
    Buero: [{ family: 'IPv4', address: '10.1.2.3', internal: false }],
    Loopback: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
    Docker: [{ family: 'IPv4', address: '172.17.0.1', internal: false }],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(netze.sort())), ['10.1.2', '192.168.178']);
});

test('brücken-schlüssel: platzhalter und zu kurze werte gelten nicht', { skip: !bereit && 'tools/druckerbruecke: npm ci fehlt' }, async () => {
  const { geheimnisOk, VERSION } = await laden();
  assert.equal(geheimnisOk('HIER_DAS_GEHEIMNIS_EINTRAGEN_xxxxxxxx'), false);
  assert.equal(geheimnisOk('zu-kurz'), false);
  assert.equal(geheimnisOk('a'.repeat(32)), true);
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
});

test('veröffentlichte brücke ist identisch mit dem quelltext und die prüfsumme stimmt', () => {
  const quelle = fs.readFileSync('tools/druckerbruecke/bruecke.mjs');
  const oeffentlich = fs.readFileSync('public/werkstatt-bruecke/bruecke.mjs');
  const v = JSON.parse(fs.readFileSync('public/werkstatt-bruecke/version.json', 'utf8'));
  assert.ok(quelle.equals(oeffentlich), 'npm run bruecke:veroeffentlichen vergessen?');
  assert.equal(v.sha256, require('node:crypto').createHash('sha256').update(quelle).digest('hex'));
  assert.equal(v.version, /export const VERSION = '([\d.]+)'/.exec(quelle.toString())[1]);
  for (const f of ['einrichten.sh', 'einrichten.ps1', 'package.json', 'package-lock.json']) assert.ok(fs.existsSync(`public/werkstatt-bruecke/${f}`), `${f} fehlt in public/werkstatt-bruecke`);
  for (const f of fs.readdirSync('public/werkstatt-bruecke')) assert.doesNotMatch(fs.readFileSync(`public/werkstatt-bruecke/${f}`, 'utf8'), /"geheimnis"\s*:\s*"(?!HIER_)[^"]{24,}"/, `${f} darf kein Geheimnis enthalten`);
});
