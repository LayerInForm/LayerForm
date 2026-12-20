const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const moduleScope = { exports: {} };
const code = ts.transpileModule(fs.readFileSync('api/_lib/filament.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
vm.runInNewContext(code, { exports: moduleScope.exports });
const { farbeHex, zuordnen, bestand, spuleFuerAbzug, nachAbzug, postenFuer } = moduleScope.exports;
const j = (x) => JSON.parse(JSON.stringify(x));

const live = [
  { id: 'Drucker 1.0', ams: [
    { slot: 'A1', typ: 'PLA', farbe: '#000000', rest: 80, gewicht: 1000, uuid: 'ABCDEF0123456789' },
    { slot: 'A2', typ: 'PETG', farbe: '#FFFFFF', rest: -1 },
    { slot: 'A3', typ: '', farbe: '' },
    { slot: 'A4', typ: 'TPU', farbe: '#FF0000', rest: 50, gewicht: 500 },
  ] },
  { id: 'Drucker 1.1', ams: [{ slot: 'A1', typ: 'PLA', farbe: '#1B1D20', rest: -1 }] },
];

test('farbnamen aus dem alten lager werden zu hex, hex bleibt erhalten', () => {
  assert.equal(farbeHex('Schwarz'), '#1B1D20');
  assert.equal(farbeHex('Knochenweiß'), '#EDE6D6');
  assert.equal(farbeHex('Dunkelblau matt'), '#1E3A8A');
  assert.equal(farbeHex('#a1b2c3'), '#A1B2C3');
  assert.equal(farbeHex('a1b2c3ff'), '#A1B2C3');
  assert.equal(farbeHex(''), '');
  assert.equal(farbeHex('Regenbogen'), '');
});

test('feste zuordnung und rfid gehen vor farbe; jedes fach und jede spule nur einmal', () => {
  const lager = [
    { id: 's1', material: 'PLA Basic', farbe: 'Schwarz', gramm: 900, ort: 'Drucker 1.0' },
    { id: 's2', material: 'PLA', farbe: 'Rot', gramm: 500, ort: 'Drucker 1.1', slot: 'A1' },
    { id: 's3', material: 'PLA', farbe: 'Weiß', gramm: 700, uuid: 'abcdef0123456789' },
  ];
  const z = zuordnen(lager, live);
  assert.deepEqual(j({ drucker: z.get('s2').drucker, slot: z.get('s2').slot }), { drucker: 'Drucker 1.1', slot: 'A1' });
  assert.equal(z.get('s3').slot, 'A1'); assert.equal(z.get('s3').drucker, 'Drucker 1.0');
  assert.equal(z.has('s1'), false, 'A1 ist schon durch RFID belegt, Drucker 1.1/A1 fest vergeben');
});

test('spule mit fester druckerangabe landet nie im fach eines anderen druckers', () => {
  const lager = [{ id: 'p', material: 'PLA', farbe: '#1B1D20', gramm: 500, ort: 'Drucker 1.0' }];
  const z = zuordnen(lager, live);
  assert.equal(z.get('p').drucker, 'Drucker 1.0', 'trotz perfekter farbe bei Drucker 1.1');
  assert.equal(zuordnen([{ ...lager[0], ort: 'Drucker 1.1' }], [live[0]]).size, 0, 'auch wenn Drucker 1.1 gerade nicht meldet, wandert sie nicht');
});

test('leere spulen und falsches material werden nie zugeordnet', () => {
  const lager = [
    { id: 'leer', material: 'PETG', farbe: 'Weiß', gramm: 0, ort: 'Drucker 1.0' },
    { id: 'abs', material: 'ABS', farbe: 'Weiß', gramm: 800, ort: 'Drucker 1.0' },
  ];
  assert.equal(zuordnen(lager, live).size, 0);
});

test('bestand zeigt lager mit fach und ams-faecher ohne lagerspule als virtuell', () => {
  const lager = [{ id: 's1', material: 'PETG Basic', farbe: 'Weiß', hersteller: 'Bambu Lab', gramm: '650', gesamt: 1000, ort: 'Drucker 1.0', zustand: 'angebrochen' }];
  const b = bestand(lager, live);
  const s1 = b.find((x) => x.id === 's1');
  assert.equal(s1.imDrucker, true); assert.equal(s1.slot, 'A2'); assert.equal(s1.rest, 650); assert.equal(s1.typ, 'PETG'); assert.equal(s1.farbe, '#F4F4F2');
  const virt = b.filter((x) => x.virtuell).map((x) => `${x.drucker} ${x.slot}`).sort();
  assert.deepEqual(virt, ['Drucker 1.0 A1', 'Drucker 1.0 A4', 'Drucker 1.1 A1']);
  const a1 = b.find((x) => x.id === 'ams:Drucker 1.0:A1');
  assert.equal(a1.rest, 800); assert.equal(a1.gesamt, 1000); assert.equal(a1.amsProzent, 80); assert.equal(a1.hersteller, 'Bambu Lab');
  assert.equal(b.find((x) => x.id === 'ams:Drucker 1.1:A1').rest, null, 'unbekannter rest bleibt unbekannt');
});

test('abzug: fach, dann rfid, dann material und farbe am selben drucker; sonst keine spule', () => {
  const lager = [
    { id: 'schwarz', material: 'PLA', farbe: 'Schwarz', gramm: 900, ort: 'Drucker 1.0' },
    { id: 'weiss', material: 'PETG', farbe: 'Weiß', gramm: 400, ort: 'Drucker 1.0' },
    { id: 'regal', material: 'TPU', farbe: 'Rot', gramm: 300, ort: 'Regal' },
  ];
  assert.equal(spuleFuerAbzug(lager, live, 'Drucker 1.0', { slot: 'A1', gramm: 10 }).id, 'schwarz');
  assert.equal(spuleFuerAbzug(lager, live, 'Drucker 1.0', { slot: 'A2', gramm: 10 }).id, 'weiss');
  assert.equal(spuleFuerAbzug(lager, live, 'Drucker 1.0', { slot: 'A4', gramm: 10 }).id, 'regal', 'regal-spule mit gleicher farbe steckt erkennbar im fach');
  assert.equal(spuleFuerAbzug(lager, [], 'Drucker 1.0', { typ: 'PLA', farbe: '#101010', gramm: 10 }).id, 'schwarz', 'ohne live-daten über material/farbe');
  assert.equal(spuleFuerAbzug(lager, [], 'Drucker 1.0', { typ: 'ASA', farbe: '#101010', gramm: 10 }), null);
  assert.equal(spuleFuerAbzug(lager, [], 'Drucker 1.2', { typ: 'PLA', farbe: '#101010', gramm: 10 }), null, 'nie von spulen anderer drucker raten');
  assert.equal(spuleFuerAbzug(lager, [], 'x', { spule: 'weiss', gramm: 10 }).id, 'weiss');
});

test('nach dem abzug: nie negativ, zustand passt', () => {
  assert.deepEqual(j(nachAbzug({ gramm: 100, zustand: 'voll' }, 30.04).felder), { gramm: 70, zustand: 'angebrochen' });
  assert.deepEqual(j(nachAbzug({ gramm: '20,5', zustand: 'angebrochen' }, 50).felder), { gramm: 0, zustand: 'leer' });
  assert.equal(nachAbzug({ gramm: 100 }, 1).felder.zustand, 'angebrochen');
});

test('posten verteilen gramm aus der 3mf auf die benutzten faecher', () => {
  const slots = [{ slot: 'A1', typ: 'PLA', farbe: '#000000' }, { slot: 'A2', typ: 'PETG', farbe: '#FFFFFF' }];
  const p = postenFuer({ anzahl: 2, slots, filamente: [{ typ: 'PETG', farbe: '#FAFAFA', gramm: 10 }, { typ: 'PLA', farbe: '#111111', gramm: 5 }] }, []);
  assert.deepEqual(j(p.map((x) => [x.slot, x.gramm])), [['A2', 20], ['A1', 10]]);
  assert.equal(postenFuer({ gramm: 0 }, []).length, 0);
  assert.equal(postenFuer({ gramm: 12 }, [{ slot: 'B3', typ: 'PLA', aktiv: true }])[0].slot, 'B3');
});
