/**
 * Filamentbestand lokal: das CRM-Lager (Sammlung „lager“) plus das, was die Drucker über die Druckerbrücke melden.
 * Kein Bambu-Konto nötig. Reine Funktionen ohne Datenbank, damit sie testbar sind.
 *
 *  Zuordnung Spule → AMS-Fach:  1. fest eingetragen (ort = Drucker, slot = Fach)  2. gleiche RFID (Bambu-Spulen)
 *                               3. gleiches Material und ähnliche Farbe, Spulen am selben Drucker bevorzugt.
 *  Fächer ohne passende Lager-Spule erscheinen als „nicht im Lager“ (virtuell) und lassen sich übernehmen.
 */
export type LagerSpule = {
  id: string; material?: string; farbe?: string; hersteller?: string; gramm?: number | string | null; gesamt?: number | string | null;
  ort?: string; slot?: string; zustand?: string; notiz?: string; uuid?: string; [k: string]: unknown;
};
export type AmsSlot = { slot: string; typ?: string; farbe?: string; rest?: number | null; aktiv?: boolean; name?: string; uuid?: string; gewicht?: number | null };
export type LiveDrucker = { id: string; ams?: AmsSlot[] };
export type Posten = { slot?: string; uuid?: string; spule?: string; typ?: string; farbe?: string; gramm: number };
export type Fil = { typ?: string; farbe?: string; gramm?: number };
export type Job = { anzahl?: number; slots?: AmsSlot[]; filamente?: Fil[]; gramm?: number };

const FARBEN: [RegExp, string][] = [
  [/dunkelblau|navy|marine/, '#1E3A8A'], [/hellblau|himmelblau|baby ?blau/, '#7FB8E6'], [/türkis|tuerkis|petrol|cyan/, '#1AA5A5'], [/blau/, '#1F6FEB'],
  [/schwarz|black/, '#1B1D20'], [/knochen|elfenbein|ivory|bone|creme|cream/, '#EDE6D6'], [/weiß|weiss|white/, '#F4F4F2'],
  [/silber|silver/, '#C0C4C8'], [/grau|grey|gray|anthrazit/, '#8E949B'], [/beige|sand|natur/, '#E8DCC4'], [/braun|brown|holz|wood/, '#7B4B2A'],
  [/gold/, '#C9A227'], [/orange/, '#F28C28'], [/gelb|yellow/, '#F5C400'], [/oliv/, '#6B7A2E'], [/grün|gruen|green/, '#2FA84F'],
  [/lila|violett|purple|flieder/, '#7E4BB8'], [/rosa|pink|magenta/, '#F4A6C1'], [/rot|red|bordeaux/, '#C8102E'],
];
/** Farbe als #RRGGBB: übernimmt Hex-Werte, erkennt deutsche und englische Farbnamen, sonst ''. */
export function farbeHex(v: unknown): string {
  const s = String(v ?? '').trim();
  const m = /^#?([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(s);
  if (m) return '#' + m[1].toUpperCase();
  const l = s.toLowerCase();
  return l ? (FARBEN.find(([re]) => re.test(l))?.[1] || '') : '';
}
export const matTyp = (m: unknown) => {
  const u = String(m || '').toUpperCase();
  return u.includes('TPU') ? 'TPU' : u.includes('PETG') ? 'PETG' : u.includes('ABS') ? 'ABS' : u.includes('ASA') ? 'ASA' : u.includes('PLA') ? 'PLA' : u.includes('PC') ? 'PC' : /\bPA\b|PA6|PA12|NYLON/.test(u) ? 'PA' : 'Sonstige';
};
const rgb = (h: string) => { const m = /^#?([0-9a-f]{6})/i.exec(h || ''); if (!m) return null; const v = parseInt(m[1], 16); return [v >> 16 & 255, v >> 8 & 255, v & 255]; };
/** Farbabstand 0…441; unbekannte Farbe zählt als mittlere Ähnlichkeit (60), damit das Material allein noch reichen kann. */
export const abstand = (a?: string, b?: string) => { const x = rgb(a || ''), y = rgb(b || ''); return x && y ? Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) : 60; };
export const grammVon = (v: unknown) => { const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
export const istLeer = (s: LagerSpule) => s.zustand === 'leer' || grammVon(s.gramm) <= 0;
const GRENZE = 120;

/** Wie gut passt eine Lager-Spule in dieses Fach? Kleiner ist besser, Infinity = nie. */
/** Liegt die Spule frei (Regal/Lager/ohne Ort)? Spulen, die bei einem anderen Drucker eingetragen sind, kommen nie in Frage. */
export const imRegal = (ort: unknown) => /^(|regal|lager)$/i.test(String(ort ?? "").trim());
function passung(s: LagerSpule, druckerId: string, a: AmsSlot) {
  if (!a.typ) return Infinity;
  if (s.slot && s.ort === druckerId && s.slot === a.slot) return 0;
  if (s.uuid && a.uuid && String(s.uuid).toUpperCase() === String(a.uuid).toUpperCase()) return 0;
  if (s.slot) return Infinity; // fest in ein anderes Fach gelegt
  const ort = String(s.ort || '');
  if (ort !== druckerId && !imRegal(ort)) return Infinity;
  return (matTyp(s.material) === matTyp(a.typ) ? 0 : 400) + abstand(farbeHex(s.farbe), a.farbe) + (ort === druckerId ? 0 : 40);
}
/** Lager-Spule ↔ AMS-Fach, jedes höchstens einmal. Schlüssel: Spulen-ID → { drucker, slot }. */
export function zuordnen(lager: LagerSpule[], live: LiveDrucker[]) {
  const paare: { s: LagerSpule; d: string; a: AmsSlot; p: number }[] = [];
  for (const s of lager) if (!istLeer(s)) for (const d of live) for (const a of d.ams || []) { const p = passung(s, d.id, a); if (p < GRENZE) paare.push({ s, d: d.id, a, p }); }
  paare.sort((x, y) => x.p - y.p);
  const spule = new Map<string, { drucker: string; slot: string; ams: AmsSlot }>(); const fach = new Set<string>();
  for (const { s, d, a } of paare) { const k = `${d}|${a.slot}`; if (spule.has(s.id) || fach.has(k)) continue; spule.set(s.id, { drucker: d, slot: a.slot, ams: a }); fach.add(k); }
  return spule;
}

export type BestandSpule = {
  id: string; typ: string; name: string; hersteller: string; farbe: string; farbText: string; rest: number | null; gesamt: number | null;
  imDrucker: boolean; leer: boolean; drucker: string; slot: string; ort: string; zustand: string; notiz: string; virtuell: boolean; amsProzent: number | null;
};
/** Bestand für die Werkstatt: alle Lager-Spulen (mit Fach, falls erkannt) und AMS-Fächer ohne Lager-Spule. */
export function bestand(lager: LagerSpule[], live: LiveDrucker[]): BestandSpule[] {
  const z = zuordnen(lager, live); const belegt = new Set([...z.values()].map((x) => `${x.drucker}|${x.slot}`));
  const out: BestandSpule[] = lager.map((s) => {
    const w = z.get(s.id); const gesamt = grammVon(s.gesamt) || null;
    return {
      id: s.id, typ: matTyp(s.material), name: String(s.material || '').slice(0, 80), hersteller: String(s.hersteller || '').slice(0, 60), farbe: farbeHex(s.farbe), farbText: String(s.farbe || '').slice(0, 40),
      rest: s.gramm == null || s.gramm === '' ? null : Math.max(0, grammVon(s.gramm)), gesamt, imDrucker: Boolean(w), leer: istLeer(s),
      drucker: w?.drucker || '', slot: w?.slot || '', ort: String(s.ort || ''), zustand: String(s.zustand || ''), notiz: String(s.notiz || '').slice(0, 200), virtuell: false,
      amsProzent: w?.ams.rest != null && w.ams.rest >= 0 ? w.ams.rest : null,
    };
  });
  for (const d of live) for (const a of d.ams || []) {
    if (!a.typ || belegt.has(`${d.id}|${a.slot}`)) continue;
    const pct = a.rest != null && a.rest >= 0 ? a.rest : null; const gesamt = Number(a.gewicht) > 0 ? Number(a.gewicht) : null;
    out.push({
      id: `ams:${d.id}:${a.slot}`, typ: matTyp(a.typ), name: a.name || a.typ, hersteller: /bambu/i.test(a.name || '') || a.uuid ? 'Bambu Lab' : '', farbe: farbeHex(a.farbe), farbText: '',
      rest: pct != null && gesamt ? Math.round(pct * gesamt / 100) : null, gesamt, imDrucker: true, leer: false, drucker: d.id, slot: a.slot, ort: d.id, zustand: '', notiz: '', virtuell: true, amsProzent: pct,
    });
  }
  return out;
}

/** Von welcher Lager-Spule wird dieser Posten abgezogen? null = keine passende gefunden. */
export function spuleFuerAbzug(lager: LagerSpule[], live: LiveDrucker[], druckerId: string, p: Posten): LagerSpule | null {
  if (p.spule) return lager.find((s) => s.id === p.spule && !istLeer(s)) || null;
  const z = zuordnen(lager, live);
  if (p.slot) { const id = [...z.entries()].find(([, w]) => w.drucker === druckerId && w.slot === p.slot)?.[0]; const s = id && lager.find((x) => x.id === id); if (s) return s; }
  const uuid = String(p.uuid || '').toUpperCase();
  if (uuid) { const s = lager.find((x) => !istLeer(x) && String(x.uuid || '').toUpperCase() === uuid); if (s) return s; }
  const fach: AmsSlot = { slot: p.slot || '?', typ: p.typ, farbe: farbeHex(p.farbe) };
  const kand = lager.filter((s) => !istLeer(s) && s.ort === druckerId && !s.slot).map((s) => ({ s, p: passung(s, druckerId, fach) })).filter((x) => x.p < GRENZE).sort((a, b) => a.p - b.p);
  return kand[0]?.s || null;
}
/** Neue Felder einer Spule nach dem Abzug. */
export function nachAbzug(s: LagerSpule, gramm: number) {
  const vorher = grammVon(s.gramm); const neu = Math.max(0, Math.round((vorher - gramm) * 10) / 10);
  const zustand = neu <= 0 ? 'leer' : !s.zustand || ['voll', 'originalverpackt'].includes(String(s.zustand)) ? 'angebrochen' : String(s.zustand);
  return { vorher, neu, felder: { gramm: neu, zustand } };
}

/** Wie viel Gramm von welchem AMS-Fach? (Druckdaten der Platte × Anzahl, verteilt auf die benutzten Fächer) */
export function postenFuer(job: Job, letzteAms: AmsSlot[]): Posten[] {
  const menge = Number(job.anzahl) || 1;
  const benutzt = (job.slots && job.slots.length ? job.slots : letzteAms.filter((s) => s.aktiv)).filter((s) => s.typ);
  const fil = (job.filamente || []).filter((f) => Number(f.gramm) > 0);
  const gesamt = (fil.length ? fil.reduce((n, f) => n + Number(f.gramm), 0) : Number(job.gramm) || 0) * menge;
  if (!gesamt) return [];
  const p = (s: AmsSlot | undefined, g: number, f?: Fil): Posten => ({ slot: s?.slot, uuid: s?.uuid || undefined, typ: s?.typ || f?.typ, farbe: s?.farbe || f?.farbe, gramm: Math.round(g * 10) / 10 });
  if (benutzt.length <= 1) return [p(benutzt[0], gesamt, fil[0])];
  if (fil.length) { // jedem Filament aus der 3MF das ähnlichste benutzte Fach zuordnen
    const wert = (s: AmsSlot, f: Fil) => (matTyp(s.typ) === matTyp(f.typ) ? 0 : 500) + abstand(s.farbe, f.farbe);
    return fil.map((f) => p([...benutzt].sort((a, b) => wert(a, f) - wert(b, f))[0], Number(f.gramm) * menge, f));
  }
  return benutzt.map((s) => p(s, gesamt / benutzt.length));
}
