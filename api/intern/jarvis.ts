import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Redis } from '@upstash/redis';
import { db, fail, requireAuth } from '../_lib/intern.js';
import { alle, BEZAHLT_AB, clip, ERLEDIGT, heute, holen, neueId, speichern, STATUS, tagIso, type Status } from '../_lib/crm.js';
import { LIVE } from '../_lib/live.js';
import { fuellen, offeneStellen, vorlagenLaden } from '../_lib/vorlagen.js';
import { GEPLANT, type Geplant } from '../_lib/geplant.js';
import { kundenMailSenden, MAIL, MailFehler } from '../_lib/kundenmail.js';
import { abstand, farbeGleich, farbHex, farbName, matTyp } from '../_lib/filament.js';

/**
 * Sprachassistent „Jarvis“ (Echo Dot → Home Assistant → Jarvis-Brücke → Claude) greift hierüber aufs CRM zu.
 * Anmeldung: "Authorization: Bearer lfj_…" (Schlüssel im CRM unter Menü → Sprachassistent erzeugen; gespeichert wird nur der Hash).
 * Das CRM selbst (Sitzung) darf dieselben Aufrufe nutzen, z. B. für die Liste geplanter Mails.
 *
 * GET  ?was=ueberblick | suche&q= | auftrag&id= | vorlagen | drucker | aufgaben | geplant | filamente | druckplan[&tag=] | passt&typ=&farbe=
 *      | werkzeuge (Werkzeugliste für die Jarvis-Brücke: neue Abfragen kommen so ohne Update der Brücke dazu)
 * POST aktion: mail (Entwurf, muss bestätigt werden) | bestaetigen | verwerfen | status | aufgabe | notiz | geplantLoeschen
 *      Sitzung: schluesselNeu | schluesselLoeschen | schluesselStatus
 * Mails an Kunden gehen nie ohne Bestätigung raus: "mail" legt einen Entwurf für 5 Minuten ab, erst "bestaetigen" sendet oder plant ihn.
 */
const TOKEN = 'lf:jarvis:token', ZULETZT = 'lf:jarvis:zuletzt', OFFEN = 'lf:jarvis:offen';
const ID = /^[\w.-]{1,120}$/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const STATUS_NAME: Record<string, string> = { anfrage: 'Anfrage', angebot: 'Angebot', rechnung: 'Rechnung offen', bezahlt: 'Bezahlt', druck: 'Im Druck', versandbereit: 'Fertig/versandbereit', abgeschlossen: 'Abgeschlossen', abgesagt: 'Abgesagt' };
const FOLGE: Record<string, { naechster: string; wv: number }> = {
  angebot: { naechster: 'Zum Angebot nachfragen', wv: 4 }, rechnung: { naechster: 'Zahlungseingang prüfen', wv: 10 }, bezahlt: { naechster: 'Druck starten', wv: 0 },
  druck: { naechster: 'Druck fertigstellen', wv: 0 }, versandbereit: { naechster: 'Versenden oder übergeben', wv: 0 },
};
const datum = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? `${Number(m[3])}.${Number(m[2])}.` : iso; };
const norm = (s: unknown) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9@. ]+/g, ' ').replace(/\s+/g, ' ').trim();

type Auftrag = Record<string, unknown> & { id: string; name?: string; anliegen?: string; status?: string; email?: string; kontaktId?: string; naechster?: string; wiedervorlage?: string; neu?: boolean; betrag?: number };
type Offen = { typ: 'mail'; auftrag: string; name: string; an: string; betreff: string; text: string; vorlage?: string; am?: string; angelegt: string };

async function anmelden(req: VercelRequest, res: VercelResponse, r: Redis): Promise<'jarvis' | 'crm' | null> {
  const h = String(req.headers.authorization || '');
  if (h.startsWith('Bearer ')) {
    const soll = await r.get<string>(TOKEN);
    const ist = sha(h.slice(7).trim());
    if (soll && soll.length === ist.length && timingSafeEqual(Buffer.from(soll), Buffer.from(ist))) { await r.set(ZULETZT, new Date().toISOString()); return 'jarvis'; }
    fail(res, 401, 'unauthorized', 'Schlüssel ungültig'); return null;
  }
  return (await requireAuth(req, res)) ? 'crm' : null;
}
const emailVon = async (r: Redis, a: Auftrag) => {
  if (a.email && MAIL.test(String(a.email))) return String(a.email);
  const k = a.kontaktId ? await holen<Record<string, unknown>>(r, 'kontakte', String(a.kontaktId)) : null;
  return k?.email && MAIL.test(String(k.email)) ? String(k.email) : '';
};

/* ---------------- Lesen ---------------- */
async function ueberblick(r: Redis) {
  const h = tagIso();
  const [kunden, aufgaben, rechnungen, drucke, live, geplant] = await Promise.all([
    alle<Auftrag>(r, 'kunden'), alle<{ titel?: string; faellig?: string; erledigt?: boolean; kundeId?: string }>(r, 'aufgaben'),
    alle<{ nummer?: string; summe?: number; faellig?: string; bezahltAm?: string; typ?: string; storniertDurch?: string; empfaenger?: { name?: string; firma?: string } }>(r, 'rechnungen'),
    alle<{ name?: string; status?: string; tag?: string; quelle?: string; drucker?: string }>(r, 'drucke'), r.get<{ drucker?: { id: string; zustand?: string; fortschritt?: number; restMin?: number }[]; zeit?: string }>(LIVE),
    r.get<Geplant[]>(GEPLANT),
  ]);
  const offen = kunden.filter((k) => !ERLEDIGT.has(String(k.status)));
  const wer = (k: Auftrag) => k.name || 'ein Kunde';
  const s: string[] = [];
  const neu = offen.filter((k) => k.neu && k.status === 'anfrage');
  if (neu.length) s.push(`${neu.length === 1 ? 'Eine neue Anfrage' : `${neu.length} neue Anfragen`}: ${neu.slice(0, 4).map(wer).join(', ')}.`);
  const antw = offen.filter((k) => k.neu && k.status !== 'anfrage');
  if (antw.length) s.push(`Neue Nachricht von ${antw.slice(0, 4).map(wer).join(', ')}.`);
  const auf = aufgaben.filter((a) => !a.erledigt && a.faellig && a.faellig <= h);
  if (auf.length) s.push(`${auf.length === 1 ? 'Eine fällige Aufgabe' : `${auf.length} fällige Aufgaben`}: ${auf.slice(0, 4).map((a) => a.titel || 'Aufgabe').join('; ')}.`);
  const wv = offen.filter((k) => k.wiedervorlage && String(k.wiedervorlage) <= h && k.naechster);
  if (wv.length) s.push(`Wiedervorlagen: ${wv.slice(0, 4).map((k) => `${wer(k)}: ${k.naechster}`).join('; ')}.`);
  const bez = offen.filter((k) => k.status === 'bezahlt');
  if (bez.length) s.push(`Bezahlt, Druck starten: ${bez.slice(0, 4).map(wer).join(', ')}.`);
  const druck = offen.filter((k) => k.status === 'druck');
  if (druck.length) s.push(`Im Druck: ${druck.slice(0, 4).map(wer).join(', ')}.`);
  const vers = offen.filter((k) => k.status === 'versandbereit');
  if (vers.length) s.push(`Fertig, noch versenden oder übergeben: ${vers.slice(0, 4).map(wer).join(', ')}.`);
  const ueber = rechnungen.filter((x) => x.typ !== 'storno' && !x.storniertDurch && !x.bezahltAm && x.faellig && x.faellig < h);
  if (ueber.length) s.push(`${ueber.length === 1 ? 'Eine Rechnung ist' : `${ueber.length} Rechnungen sind`} überfällig: ${ueber.slice(0, 3).map((x) => `${x.empfaenger?.firma || x.empfaenger?.name || ''} ${x.nummer}`.trim()).join(', ')}.`);
  const plan = drucke.filter((d) => d.quelle === 'plan' && d.status === 'geplant' && (!d.tag || d.tag <= h));
  if (plan.length) s.push(`${plan.length === 1 ? 'Ein Druck steht' : `${plan.length} Drucke stehen`} für heute im Druckplan.`);
  const pruef = drucke.filter((d) => d.status === 'pruefen');
  if (pruef.length) s.push(`${pruef.length === 1 ? 'Ein fertiger Druck wartet' : `${pruef.length} fertige Drucke warten`} auf deine Prüfung.`);
  const gep = (geplant || []).filter((g) => g.am <= h);
  if (gep.length) s.push(`Heute gehen ${gep.length} geplante Mails raus.`);
  const drk = druckerText(live);
  return { text: s.length ? s.join(' ') : 'Gerade ist nichts offen.', drucker: drk, offeneAuftraege: offen.length };
}
function druckerText(live: { drucker?: { id: string; zustand?: string; fortschritt?: number; restMin?: number }[]; zeit?: string } | null) {
  if (!live?.drucker?.length) return 'Die Druckerbrücke meldet gerade nichts.';
  const alt = live.zeit && Date.now() - Date.parse(live.zeit) > 180_000;
  const t = live.drucker.map((d) => {
    const z = d.zustand || 'unbekannt';
    if (z === 'druckt') return `${d.id} druckt, ${Math.round(Number(d.fortschritt) || 0)} Prozent${d.restMin != null ? `, noch ${d.restMin >= 60 ? `${Math.floor(d.restMin / 60)} Stunden ${d.restMin % 60} Minuten` : `${d.restMin} Minuten`}` : ''}`;
    return `${d.id} ${({ frei: 'ist frei', fertig: 'ist fertig', pause: 'ist pausiert', fehler: 'meldet einen Fehler', offline: 'ist offline', vorbereitung: 'startet gerade' } as Record<string, string>)[z] || z}`;
  }).join('. ');
  return (alt ? 'Stand vor ein paar Minuten: ' : '') + t + '.';
}
async function suchen(r: Redis, q: string) {
  const w = norm(q).split(' ').filter((x) => x.length > 1);
  if (!w.length) return [];
  const [kunden, kontakte] = await Promise.all([alle<Auftrag>(r, 'kunden'), alle<Record<string, unknown>>(r, 'kontakte')]);
  const kName = new Map(kontakte.map((k) => [k.id, norm([k.name, k.firma, k.email].join(' '))]));
  return kunden.map((a) => {
    const text = norm([a.name, a.firma, a.anliegen, a.email, a.kundennr].join(' ')) + ' ' + (kName.get(String(a.kontaktId)) || '');
    const treffer = w.filter((x) => text.includes(x)).length;
    return { a, punkte: treffer / w.length + (ERLEDIGT.has(String(a.status)) ? 0 : 0.2) + (Date.parse(String(a.letzteAktivitaet || 0)) > Date.now() - 30 * 864e5 ? 0.1 : 0) };
  }).filter((x) => x.punkte >= 0.5 + (w.length > 1 ? 0.2 : 0))
    .sort((x, y) => y.punkte - x.punkte).slice(0, 5)
    .map(({ a }) => ({ id: a.id, name: a.name || '', anliegen: a.anliegen || '', status: STATUS_NAME[String(a.status)] || a.status, naechster: a.naechster || '', email: a.email || '', betrag: a.betrag || null }));
}
async function auftragInfo(r: Redis, id: string) {
  const a = await holen<Auftrag>(r, 'kunden', id); if (!a) return null;
  const [geplant, aufgaben] = await Promise.all([r.get<Geplant[]>(GEPLANT), alle<{ titel?: string; faellig?: string; erledigt?: boolean; kundeId?: string }>(r, 'aufgaben')]);
  const nachrichten = (Array.isArray(a.nachrichten) ? a.nachrichten : []) as { datum?: string; richtung?: string; betreff?: string }[];
  return {
    id, name: a.name || '', anliegen: a.anliegen || '', status: STATUS_NAME[String(a.status)] || a.status, statusCode: a.status, naechster: a.naechster || '', email: await emailVon(r, { ...a, id }),
    betrag: a.betrag || null, rechnungsnr: a.rechnungsnr || '', positionen: (Array.isArray(a.positionen) ? a.positionen : []).map((p: { name?: string; menge?: number }) => `${p.menge || 1}× ${p.name || ''}`),
    letzteNachrichten: nachrichten.slice(-3).map((n) => `${datum(String(n.datum || '').slice(0, 10))} ${n.richtung === 'aus' ? 'gesendet' : 'erhalten'}: ${n.betreff || ''}`),
    aufgaben: aufgaben.filter((x) => x.kundeId === id && !x.erledigt).map((x) => `${x.titel}${x.faellig ? ` (bis ${datum(x.faellig)})` : ''}`),
    geplanteMails: (geplant || []).filter((g) => g.auftrag === id).map((g) => ({ id: g.id, am: g.am, betreff: g.betreff })),
  };
}

/* ---------------- Filamente & Druckplan ---------------- */
const FILAMENT = 'lf:live:filament';
type Fach = { slot: string; typ?: string; farbe?: string; rest?: number | null; aktiv?: boolean; name?: string };
type LiveDrucker = { id: string; name?: string; modell?: string; zustand?: string; seriennummer?: string; ams?: Fach[] };
type Spule = { typ?: string; name?: string; hersteller?: string; farbe?: string; rest?: number | null; imDrucker?: boolean; leer?: boolean; drucker?: string; slot?: string };
type PlanJob = { id: string; quelle?: string; status?: string; name?: string; tag?: string; drucker?: string; auftragId?: string; auftragName?: string; dauerMin?: number; gramm?: number;
  filamente?: { idx?: number; typ?: string; farbe?: string; gramm?: number }[]; datei?: { typ?: string }; fehler?: string; reihenfolge?: number; angelegt?: string; skip?: unknown[]; objekte?: unknown[] };

const dauerText = (min?: number | null) => { const m = Math.round(Number(min) || 0); if (!m) return ''; return m >= 60 ? `${Math.floor(m / 60)} Stunden${m % 60 ? ` ${m % 60} Minuten` : ''}` : `${m} Minuten`; };
const fachName = (slot: string) => (slot === 'Ext' ? 'extern' : slot);
const eingelegt = (d: LiveDrucker) => (d.ams || []).filter((f) => f.typ && !/^(unbekannt|leer|empty)$/i.test(f.typ));
const istBambu = (d: LiveDrucker) => Boolean(d.seriennummer) || (d.ams || []).some((f) => /^([A-D]\d|Ext)$/.test(f.slot)) || /bambu|p1s|p1p|x1|a1/i.test(String(d.modell || ''));
const fachText = (f: Fach) => `${fachName(f.slot)} ${f.typ}${farbName(f.farbe) ? ` ${farbName(f.farbe)}` : ''}${f.rest != null && f.rest >= 0 ? ` (${Math.round(f.rest)} Prozent)` : ''}`;
const filText = (f: { typ?: string; farbe?: string }) => `${matTyp(f.typ) === 'Sonstige' ? f.typ || 'Filament' : matTyp(f.typ)}${farbName(f.farbe) ? ` ${farbName(f.farbe)}` : ''}`;
const tagWort = (tag?: string) => { if (!tag) return 'ohne Tag'; const h = tagIso(); if (tag < h) return `vom ${datum(tag)}, überfällig`; if (tag === h) return 'heute'; if (tag === tagIso(1)) return 'morgen'; if (tag === tagIso(2)) return 'übermorgen'; return `am ${datum(tag)}`; };

/** Passt das Filament eines Drucks auf einen Drucker? Pro Filament das beste Fach. */
function pruefeDrucker(job: PlanJob, d: LiveDrucker) {
  const gcode = job.datei?.typ === 'gcode';
  if (gcode === istBambu(d)) return { stand: 'nein' as const, fehlt: [], abweichend: [], text: gcode ? 'G-Code geht nur auf den Snapmaker' : '3MF geht nur auf die Bambu-Drucker' };
  const fil = (job.filamente || []).filter((f) => f.typ || f.farbe);
  const faecher = eingelegt(d);
  const fehlt: string[] = [], abweichend: string[] = [], faecherText: string[] = [];
  for (const f of fil) {
    const passend = faecher.filter((x) => matTyp(x.typ) === matTyp(f.typ)).sort((a, b) => abstand(a.farbe, f.farbe) - abstand(b.farbe, f.farbe));
    const s = passend[0];
    if (!s) { fehlt.push(filText(f)); continue; }
    if (f.farbe && !farbeGleich(s.farbe, f.farbe)) abweichend.push(`${filText(f)} (eingelegt ist ${fachText(s)})`);
    else faecherText.push(`${filText(f)} in ${fachName(s.slot)}${s.rest != null && s.rest >= 0 && s.rest < 15 ? `, nur noch ${Math.round(s.rest)} Prozent` : ''}`);
  }
  const stand = fehlt.length ? 'nein' as const : abweichend.length ? 'farbe' as const : 'ja' as const;
  return { stand, fehlt, abweichend, text: stand === 'ja' ? (faecherText.length ? faecherText.join(', ') : 'kein Filament angegeben') : [fehlt.length ? `fehlt: ${fehlt.join(', ')}` : '', abweichend.length ? `andere Farbe: ${abweichend.join('; ')}` : ''].filter(Boolean).join('. ') };
}

async function filamente(r: Redis) {
  const [live, bestand] = await Promise.all([r.get<{ drucker?: LiveDrucker[]; zeit?: string }>(LIVE), r.get<{ spulen?: Spule[]; stand?: string }>(FILAMENT)]);
  const drucker = (live?.drucker || []).map((d) => ({ drucker: d.id, zustand: d.zustand, faecher: (d.ams || []).map((f) => ({ fach: f.slot, material: f.typ || 'leer', farbe: farbName(f.farbe), restProzent: f.rest ?? null, aktiv: f.aktiv || false, name: f.name || '' })) }));
  const regal = (bestand?.spulen || []).filter((s) => !s.imDrucker && !s.leer && !s.drucker);
  const teile = (live?.drucker || []).map((d) => { const e = eingelegt(d); return `${d.id}: ${e.length ? e.map(fachText).join(', ') : d.zustand === 'offline' ? 'ist offline' : 'nichts eingelegt gemeldet'}`; });
  const proTyp = new Map<string, number>(); for (const s of regal) proTyp.set(matTyp(s.typ), (proTyp.get(matTyp(s.typ)) || 0) + 1);
  const regalText = regal.length ? `Im Regal liegen ${regal.length} Spulen: ${[...proTyp].map(([k, n]) => `${n} ${k}`).join(', ')}.` : '';
  return {
    text: (teile.length ? teile.join('. ') + '.' : 'Die Druckerbrücke meldet gerade keine Drucker.') + (regalText ? ' ' + regalText : ''),
    drucker, regal: regal.slice(0, 60).map((s) => ({ material: s.typ, name: s.name || '', hersteller: s.hersteller || '', farbe: farbName(s.farbe), restGramm: s.rest ?? null })),
    bestandStand: bestand?.stand || null,
  };
}

async function passt(r: Redis, typ: string, farbe: string) {
  const [live, bestand] = await Promise.all([r.get<{ drucker?: LiveDrucker[] }>(LIVE), r.get<{ spulen?: Spule[] }>(FILAMENT)]);
  const hex = farbHex(farbe); const mt = matTyp(typ);
  const gleich = (t?: string, f?: string) => matTyp(t) === mt && (!hex || farbeGleich(f, hex));
  const drin = (live?.drucker || []).flatMap((d) => eingelegt(d).filter((f) => gleich(f.typ, f.farbe)).map((f) => ({ drucker: d.id, fach: fachName(f.slot), restProzent: f.rest ?? null, zustand: d.zustand })));
  const regal = (bestand?.spulen || []).filter((s) => !s.imDrucker && !s.leer && !s.drucker && gleich(s.typ, s.farbe)).map((s) => ({ name: s.name || s.typ, hersteller: s.hersteller || '', restGramm: s.rest ?? null }));
  const was = `${mt}${hex ? ` ${farbName(hex)}` : ''}`;
  const text = drin.length
    ? `${was} ist eingelegt in ${drin.map((x) => `${x.drucker} Fach ${x.fach}`).join(', ')}.${regal.length ? ` Dazu ${regal.length} Spule${regal.length > 1 ? 'n' : ''} im Regal.` : ''}`
    : regal.length ? `${was} ist in keinem Drucker eingelegt, aber ${regal.length === 1 ? 'eine Spule liegt' : `${regal.length} Spulen liegen`} im Regal.` : `${was} habe ich weder in einem Drucker noch im Regal gefunden.`;
  return { text, eingelegt: drin, regal };
}

async function druckplan(r: Redis, nurTag = '') {
  const [jobs, kunden, live, bestand] = await Promise.all([alle<PlanJob>(r, 'drucke'), alle<Auftrag>(r, 'kunden'), r.get<{ drucker?: LiveDrucker[] }>(LIVE), r.get<{ spulen?: Spule[] }>(FILAMENT)]);
  const drucker = live?.drucker || [];
  const regal = (bestand?.spulen || []).filter((s) => !s.imDrucker && !s.leer && !s.drucker);
  const imRegal = (txt: string) => regal.some((s) => filText(s) === txt);
  const offen = jobs.filter((j) => j.quelle === 'plan' && ['geplant', 'abgebrochen', 'gesendet', 'pruefen'].includes(String(j.status)))
    .sort((a, b) => String(a.tag || '9').localeCompare(String(b.tag || '9')) || (Number(a.reihenfolge) || 0) - (Number(b.reihenfolge) || 0) || String(a.angelegt).localeCompare(String(b.angelegt)));
  const gefiltert = nurTag ? offen.filter((j) => (j.tag || '') === nurTag || (nurTag === tagIso() && j.tag && j.tag < nurTag)) : offen;
  let nr = 0;
  const liste = [...gefiltert.filter((j) => j.status !== 'pruefen'), ...gefiltert.filter((j) => j.status === 'pruefen')].map((j) => {
    const pruefen = j.status === 'pruefen';
    const d = drucker.find((x) => x.id === j.drucker);
    const p = d && !pruefen ? pruefeDrucker(j, d) : null;
    const alternativ = pruefen ? [] : drucker.filter((x) => x.id !== j.drucker && x.zustand !== 'offline' && pruefeDrucker(j, x).stand === 'ja').map((x) => `${x.id} (${x.zustand || '?'})`);
    const regalHinweis = p ? p.fehlt.filter(imRegal).map((x) => `${x} liegt im Regal`).join(', ') : '';
    return {
      nr: pruefen ? null : ++nr, id: j.id, name: j.name || 'Druck', tag: j.tag || '', wann: tagWort(j.tag), drucker: j.drucker || '', auftrag: j.auftragName || '',
      status: ({ geplant: 'geplant', abgebrochen: 'abgebrochen, neu starten', gesendet: 'wird gerade gestartet', pruefen: 'fertig, wartet auf Prüfung' } as Record<string, string>)[String(j.status)] || j.status,
      dauer: dauerText(j.dauerMin), gramm: j.gramm || null, nachdruck: Array.isArray(j.skip) && j.skip.length > 0,
      filament: (j.filamente || []).map(filText).filter((x, k, a) => a.indexOf(x) === k).join(', '),
      filamentPasst: pruefen ? '' : p ? p.stand : 'drucker unbekannt', filamentHinweis: pruefen ? '' : p ? p.text + (regalHinweis ? ` (${regalHinweis})` : '') : `${j.drucker || 'Kein Drucker'} meldet sich gerade nicht`, passtAuch: alternativ, fehler: j.fehler || '',
    };
  });
  const eingeplant = new Set(offen.map((j) => j.auftragId).filter(Boolean));
  const nichtEingeplant = kunden.filter((k) => (k.status === 'bezahlt' || k.status === 'druck') && !eingeplant.has(k.id)).map((k) => ({ id: k.id, name: k.name || '', anliegen: k.anliegen || '', status: STATUS_NAME[String(k.status)] }));
  const zuDrucken = liste.filter((j) => j.status !== 'fertig, wartet auf Prüfung');
  const s: string[] = [];
  if (!zuDrucken.length) s.push(nurTag ? `Für ${tagWort(nurTag)} ist nichts im Druckplan.` : 'Im Druckplan steht gerade nichts.');
  else {
    s.push(`${zuDrucken.length === 1 ? 'Ein Druck steht' : `${zuDrucken.length} Drucke stehen`} im Druckplan.`);
    for (const j of zuDrucken.slice(0, 5)) {
      const fil = j.filamentPasst === 'ja' ? 'Filament passt' : j.filamentPasst === 'farbe' ? `Achtung, ${j.filamentHinweis}` : j.filamentPasst === 'nein' ? `Achtung, ${j.filamentHinweis}${j.passtAuch.length ? `, passt aber auf ${j.passtAuch.map((x) => x.split(' (')[0]).join(' oder ')}` : ''}` : j.filamentHinweis;
      s.push(`${j.nr}. ${j.wann}: ${j.name}${j.auftrag && j.auftrag !== j.name ? ` für ${j.auftrag}` : ''} auf ${j.drucker || 'keinem Drucker'}${j.dauer ? `, ${j.dauer}` : ''}${j.nachdruck ? ', Nachdruck' : ''}. ${fil}.`);
    }
    if (zuDrucken.length > 5) s.push(`Dazu ${zuDrucken.length - 5} weitere.`);
  }
  const pruef = liste.length - zuDrucken.length;
  if (pruef) s.push(`${pruef === 1 ? 'Ein fertiger Druck wartet' : `${pruef} fertige Drucke warten`} auf deine Prüfung.`);
  if (nichtEingeplant.length) s.push(`Noch nicht eingeplant: ${nichtEingeplant.slice(0, 4).map((k) => k.name || k.anliegen).join(', ')}.`);
  return { text: s.join(' '), drucke: liste, nichtEingeplant };
}

/** Werkzeuge, die die Jarvis-Brücke Claude anbietet (zusätzlich zu ihren eingebauten). Nur Lesezugriffe. */
const WERKZEUGE = [
  { name: 'crm_filamente', get: 'filamente', description: 'Welche Filamente (Material, Farbe, Rest in Prozent) in welchem Drucker und AMS-Fach eingelegt sind, plus die Spulen im Regal aus dem Bambu-Filamentmanager.', inputSchema: { type: 'object', properties: {} } },
  { name: 'crm_druckplan', get: 'druckplan', description: 'Der Druckplan in der geplanten Reihenfolge: Tag, Drucker, Auftrag, Dauer, benötigtes Filament, ob es auf dem geplanten Drucker eingelegt ist und welche Drucker es sonst könnten. Dazu bezahlte Aufträge, die noch nicht eingeplant sind.', inputSchema: { type: 'object', properties: { tag: { type: 'string', description: 'Nur diesen Tag (YYYY-MM-DD), leer für alles Offene' } } } },
  { name: 'crm_filament_passt', get: 'passt', description: 'Wo ein Material in einer Farbe eingelegt ist (Drucker und Fach) oder ob eine passende Spule im Regal liegt.', inputSchema: { type: 'object', properties: { typ: { type: 'string', description: 'Material, z. B. PLA, PETG, TPU' }, farbe: { type: 'string', description: 'Farbname, z. B. schwarz, weiß, rot' } }, required: ['typ'] } },
];
/** Sätze, die die Brücke ohne Claude beantwortet (Python-kompatible Regex, Text ist kleingeschrieben). */
const SCHNELL = [
  { muster: '\\b(welche filamente|welches filament|filamentstatus|filament status|filamente status|was ist (alles |gerade )?eingelegt|was ist (alles )?in den druckern( eingelegt)?|was liegt in den druckern|welche farben sind eingelegt)\\b', was: 'filamente' },
  { muster: '\\b(druckplan|was muss (ich )?(noch )?gedruckt werden|was (muss|soll) ich (als nächstes |heute |noch )?drucken|was steht zum drucken an|was wird als nächstes gedruckt)\\b', was: 'druckplan' },
];
const HINWEISE = 'Der Druckplan ist nach Tag und Reihenfolge sortiert, so soll gedruckt werden. Passt das Filament nicht, sag welches fehlt und auf welchem anderen Drucker es passt. Drucke starten kannst du nicht, das macht Benjamin im CRM, wenn die Druckplatte frei ist.';

/* ---------------- Handler ---------------- */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  const r = db(); if (!r) return fail(res, 503, 'db_not_configured', 'Datenbank nicht eingerichtet');
  const wer = await anmelden(req, res, r); if (!wer) return;
  try {
    if (req.method === 'GET') {
      const was = String(req.query.was || 'ueberblick');
      if (was === 'ueberblick') return res.json(await ueberblick(r));
      if (was === 'suche') return res.json({ treffer: await suchen(r, clip(req.query.q, 100)) });
      if (was === 'auftrag') { const id = String(req.query.id || ''); if (!ID.test(id)) return fail(res, 400, 'bad_request', 'Auftrag fehlt'); const a = await auftragInfo(r, id); return a ? res.json(a) : fail(res, 404, 'not_found', 'Auftrag nicht gefunden'); }
      if (was === 'vorlagen') return res.json({ vorlagen: (await vorlagenLaden(r)).map((v) => ({ id: v.id, name: v.label, offen: offeneStellen(v.text) })) });
      if (was === 'drucker') return res.json({ text: druckerText(await r.get(LIVE)) });
      if (was === 'aufgaben') { const kunden = await alle<Auftrag>(r, 'kunden'); return res.json({ aufgaben: (await alle<{ titel?: string; faellig?: string; erledigt?: boolean; kundeId?: string }>(r, 'aufgaben')).filter((a) => !a.erledigt).sort((x, y) => String(x.faellig || '9').localeCompare(String(y.faellig || '9'))).slice(0, 15).map((a) => ({ titel: a.titel, faellig: a.faellig || '', kunde: kunden.find((k) => k.id === a.kundeId)?.name || '' })) }); }
      if (was === 'geplant') return res.json({ geplant: ((await r.get<Geplant[]>(GEPLANT)) || []).sort((x, y) => x.am.localeCompare(y.am)).map(({ text: _t, ...g }) => g) });
      if (was === 'filamente') return res.json(await filamente(r));
      if (was === 'druckplan') return res.json(await druckplan(r, ISO.test(String(req.query.tag || '')) ? String(req.query.tag) : ''));
      if (was === 'passt') { const typ = clip(req.query.typ, 30); if (!typ) return fail(res, 400, 'bad_request', 'Material fehlt'); return res.json(await passt(r, typ, clip(req.query.farbe, 30))); }
      if (was === 'werkzeuge') return res.json({ version: 1, werkzeuge: WERKZEUGE, schnell: SCHNELL, hinweise: HINWEISE });
      if (was === 'schluessel' && wer === 'crm') return res.json({ verbunden: Boolean(await r.get(TOKEN)), zuletzt: (await r.get<string>(ZULETZT)) || null });
      return fail(res, 400, 'bad_request', 'Unbekannte Abfrage');
    }
    if (req.method !== 'POST') return fail(res, 405, 'method', 'Nur GET oder POST');
    const b = (req.body || {}) as Record<string, unknown>;
    const aktion = String(b.aktion || '');

    if (aktion === 'schluesselNeu' || aktion === 'schluesselLoeschen') {
      if (wer !== 'crm') return fail(res, 403, 'forbidden', 'Nur im CRM möglich');
      if (aktion === 'schluesselLoeschen') { await r.del(TOKEN); await r.del(ZULETZT); return res.json({ ok: true }); }
      const token = 'lfj_' + randomBytes(24).toString('base64url');
      await r.set(TOKEN, sha(token)); await r.del(ZULETZT);
      return res.json({ ok: true, schluessel: token });
    }

    if (aktion === 'mail') {
      const id = String(b.auftrag || ''); if (!ID.test(id)) return fail(res, 400, 'bad_request', 'Auftrag fehlt');
      const a = await holen<Auftrag>(r, 'kunden', id); if (!a) return fail(res, 404, 'not_found', 'Auftrag nicht gefunden');
      const kontakt = a.kontaktId ? await holen<Record<string, unknown>>(r, 'kontakte', String(a.kontaktId)) : null;
      const an = clip(b.an, 200) || await emailVon(r, { ...a, id });
      if (!MAIL.test(an)) return res.status(409).json({ ok: false, fehler: `Für ${a.name || 'diesen Auftrag'} ist keine E-Mail-Adresse hinterlegt.` });
      const felder: Record<string, string> = {}; for (const [k, v] of Object.entries((b.felder || {}) as Record<string, unknown>)) if (/^[\wäöüÄÖÜß -]{2,40}$/.test(k)) felder[k] = clip(v, 200);
      let betreff = '', text = '', vorlage = '';
      if (b.vorlage) {
        const v = (await vorlagenLaden(r)).find((x) => x.id === String(b.vorlage) || norm(x.label) === norm(b.vorlage));
        if (!v) return res.status(404).json({ ok: false, fehler: 'Diese Vorlage gibt es nicht.', vorlagen: (await vorlagenLaden(r)).map((x) => x.id) });
        vorlage = v.id; betreff = fuellen(v.betreff, a, kontakt, felder); text = fuellen(v.text, a, kontakt, felder);
        if (b.zusatz) text = text.replace(/\n\n([^\n]*\n)?Viele Grüße/, `\n\n${clip(b.zusatz, 1000)}\n\n$1Viele Grüße`);
      } else {
        const eigen = clip(b.text, 4000); if (eigen.length < 5) return fail(res, 400, 'bad_request', 'Vorlage oder Text fehlt');
        betreff = clip(b.betreff, 150) || 'Nachricht von LayerForm';
        text = fuellen(/^hallo/i.test(eigen) ? `${eigen}\n\n{signatur}` : `{anrede}\n\n${eigen}\n\n{signatur}`, a, kontakt, felder);
      }
      const fehlt = [...offeneStellen(betreff), ...offeneStellen(text)];
      if (fehlt.length) return res.status(409).json({ ok: false, fehlt, fehler: `In der Mail fehlt noch: ${fehlt.join(', ')}. Bitte als felder mitgeben.` });
      let am = '';
      if (b.inTagen != null) am = tagIso(Math.min(365, Math.max(1, Math.round(Number(b.inTagen) || 0))));
      else if (ISO.test(String(b.am || ''))) am = String(b.am);
      if (am && am <= tagIso()) am = '';
      const o: Offen = { typ: 'mail', auftrag: id, name: String(a.name || ''), an, betreff, text, vorlage, am: am || undefined, angelegt: new Date().toISOString() };
      await r.set(OFFEN, o, { ex: 300 });
      return res.json({ ok: true, bestaetigung: true, name: String(a.name || an), frage: `${am ? `Am ${datum(am)} ` : 'Jetzt '}die E-Mail „${betreff}“ an ${a.name || an} (${an}) senden?`, vorschau: { an, betreff, text, am: am || null } });
    }
    if (aktion === 'bestaetigen' || aktion === 'verwerfen') {
      const o = await r.get<Offen>(OFFEN); await r.del(OFFEN);
      if (!o) return res.status(409).json({ ok: false, fehler: 'Es wartet nichts auf Bestätigung (oder es ist länger als 5 Minuten her).' });
      if (aktion === 'verwerfen') return res.json({ ok: true, text: 'Verworfen, es wurde nichts gesendet.' });
      if (o.am) {
        const g: Geplant = { id: neueId('gm'), auftrag: o.auftrag, name: o.name, an: o.an, betreff: o.betreff, text: o.text, vorlage: o.vorlage, am: o.am, angelegt: new Date().toISOString() };
        await r.set(GEPLANT, [...((await r.get<Geplant[]>(GEPLANT)) || []), g].slice(-200));
        const a = await holen<Auftrag>(r, 'kunden', o.auftrag);
        if (a) await speichern(r, 'kunden', o.auftrag, { ...a, verlauf: [...(Array.isArray(a.verlauf) ? a.verlauf : []), `${heute()}: E-Mail „${o.betreff}“ für den ${datum(o.am)} geplant`].slice(-40) });
        return res.json({ ok: true, text: `Geplant: Die Mail an ${o.name || o.an} geht am ${datum(o.am)} morgens raus.` });
      }
      await kundenMailSenden(r, o.auftrag, { an: o.an, betreff: o.betreff, text: o.text, vorlage: o.vorlage, quelle: 'jarvis' });
      return res.json({ ok: true, text: `Gesendet an ${o.name || o.an}.` });
    }
    if (aktion === 'geplantLoeschen') {
      const id = String(b.id || ''); const liste = (await r.get<Geplant[]>(GEPLANT)) || [];
      const g = liste.find((x) => x.id === id); if (!g) return res.status(404).json({ ok: false, fehler: 'Diese geplante Mail gibt es nicht mehr.' });
      await r.set(GEPLANT, liste.filter((x) => x.id !== id));
      return res.json({ ok: true, text: `Die geplante Mail „${g.betreff}“ an ${g.name || g.an} wird nicht gesendet.` });
    }
    if (aktion === 'status') {
      const id = String(b.auftrag || ''); const st = String(b.status || '') as Status;
      if (!ID.test(id) || !(STATUS as readonly string[]).includes(st)) return fail(res, 400, 'bad_request', `Status muss einer von ${STATUS.join(', ')} sein`);
      const a = await holen<Auftrag>(r, 'kunden', id); if (!a) return fail(res, 404, 'not_found', 'Auftrag nicht gefunden');
      if (a.status === st) return res.json({ ok: true, text: `${a.name || 'Der Auftrag'} steht schon auf ${STATUS_NAME[st]}.` });
      const f = FOLGE[st] || { naechster: '', wv: 0 }; const jetzt = new Date().toISOString();
      const neu: Record<string, unknown> = { ...a, status: st, statusSeit: jetzt, letzteAktivitaet: jetzt, neu: false, naechster: f.naechster, wiedervorlage: f.wv ? tagIso(f.wv) : '',
        verlauf: [...(Array.isArray(a.verlauf) ? a.verlauf : []), `${heute()}: Status „${STATUS_NAME[st]}“ (per Sprachassistent)`].slice(-40) };
      if (BEZAHLT_AB.has(st) && !a.bezahltAm && (!a.zahlungNachLieferung || st === 'bezahlt' || st === 'abgeschlossen')) neu.bezahltAm = jetzt;
      delete (neu as { id?: string }).id;
      await speichern(r, 'kunden', id, neu);
      return res.json({ ok: true, text: `${a.name || 'Der Auftrag'} steht jetzt auf ${STATUS_NAME[st]}.` });
    }
    if (aktion === 'aufgabe') {
      const titel = clip(b.titel, 200); if (titel.length < 2) return fail(res, 400, 'bad_request', 'Titel fehlt');
      const faellig = ISO.test(String(b.faellig || '')) ? String(b.faellig) : b.inTagen != null ? tagIso(Math.max(0, Math.round(Number(b.inTagen) || 0))) : '';
      const kundeId = ID.test(String(b.auftrag || '')) ? String(b.auftrag) : '';
      await speichern(r, 'aufgaben', neueId('a'), { titel, faellig, kundeId, erledigt: false, angelegt: new Date().toISOString(), quelle: 'jarvis' });
      return res.json({ ok: true, text: `Aufgabe „${titel}“ angelegt${faellig ? ` für den ${datum(faellig)}` : '.'}` });
    }
    if (aktion === 'notiz') {
      const id = String(b.auftrag || ''); const text = clip(b.text, 500);
      if (!ID.test(id) || text.length < 2) return fail(res, 400, 'bad_request', 'Auftrag oder Text fehlt');
      const a = await holen<Auftrag>(r, 'kunden', id); if (!a) return fail(res, 404, 'not_found', 'Auftrag nicht gefunden');
      const { id: _i, ...rest } = a;
      await speichern(r, 'kunden', id, { ...rest, notiz: [String(a.notiz || ''), `${heute()}: ${text}`].filter(Boolean).join('\n').slice(-4000), letzteAktivitaet: new Date().toISOString() });
      return res.json({ ok: true, text: 'Notiz gespeichert.' });
    }
    return fail(res, 400, 'bad_request', 'Unbekannte Aktion');
  } catch (e) {
    if (e instanceof MailFehler) return fail(res, e.status, e.code, e.message);
    console.error('Jarvis', e instanceof Error ? e.message : e);
    return fail(res, 500, 'server', 'Das hat nicht geklappt.');
  }
}

