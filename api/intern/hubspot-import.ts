import type { VercelRequest, VercelResponse } from '@vercel/node';
import { db, fail, requireAuth } from '../_lib/intern.js';
import { anlegenFallsNeu, BEZAHLT_AB, findeKontakt, heute, holen, indexKontakt, naechsteKundennr, speichern, type Kontakt, type Status } from '../_lib/crm.js';

/**
 * Einmalige (wiederholbare) Übernahme aus HubSpot: alle Deals werden Aufträge, alle Kontakte landen im Adressbuch.
 * Schon übernommene Einträge werden nie überschrieben (IDs "hs<dealId>" und "hc<kontaktId>").
 * Umgebungsvariable: HUBSPOT_TOKEN
 */
export const config = { maxDuration: 60 };
const API = 'https://api.hubapi.com';
const STAGE: Record<string, Status> = {
  '6212936899': 'anfrage', '6212936900': 'angebot', '6212936901': 'rechnung',
  '6212936902': 'bezahlt', '6212936903': 'abgeschlossen', '6212936904': 'abgesagt',
};
const KANAL: Record<string, string> = { website: 'Website', email: 'E-Mail', whatsapp: 'WhatsApp', kleinanzeigen: 'Kleinanzeigen', telefon: 'Telefon' };
type Obj = { id: string; properties: Record<string, string | null>; associations?: { contacts?: { results: { id: string }[] } } };

async function hs(path: string) {
  const res = await fetch(API + path, { headers: { Authorization: `Bearer ${process.env.HUBSPOT_TOKEN}` }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw Object.assign(new Error('HubSpot ' + res.status), { status: res.status });
  return res.json();
}
async function alleSeiten(path: string): Promise<Obj[]> {
  const out: Obj[] = []; let after = '';
  for (let i = 0; i < 30; i++) {
    const r = await hs(path + (after ? `&after=${after}` : ''));
    out.push(...(r.results || []));
    after = r.paging?.next?.after || '';
    if (!after) break;
  }
  return out;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return fail(res, 405, 'method', 'Nur POST');
  if (!(await requireAuth(req, res))) return;
  if (!process.env.HUBSPOT_TOKEN) return fail(res, 503, 'not_configured', 'HUBSPOT_TOKEN fehlt in Vercel.');
  const r = db();
  if (!r) return fail(res, 503, 'db_not_configured', 'Datenbank nicht eingerichtet');
  try {
    const kontakte = await alleSeiten('/crm/v3/objects/contacts?limit=100&properties=firstname,lastname,email,phone,mobilephone,company,address,zip,city,createdate,lastmodifieddate');
    const deals = await alleSeiten('/crm/v3/objects/deals?limit=100&associations=contacts&properties=dealname,dealstage,amount,createdate,closedate,description,lf_kanal,lf_kundentyp,lf_material,lf_anforderungen,lf_stueckzahl,hs_lastmodifieddate,hs_v2_date_entered_current_stage');
    const kById = new Map(kontakte.map((k) => [k.id, k.properties]));
    const nameOf = (p?: Record<string, string | null>) => [p?.firstname, p?.lastname].filter(Boolean).join(' ').trim();
    const adresseOf = (p?: Record<string, string | null>) => [p?.address, [p?.zip, p?.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');

    let neuKontakte = 0, neuAuftraege = 0;
    const kontaktMap = new Map<string, string>();
    const eineKontakt = async (k: Obj) => {
      const p = k.properties;
      const kid = 'hc' + k.id;
      const daten: Kontakt = {
        name: nameOf(p) || p.email || 'Unbekannt', vorname: p.firstname || '', nachname: p.lastname || '', email: p.email || '',
        telefon: p.phone || p.mobilephone || '', firma: p.company || '', strasse: p.address || '', plz: p.zip || '', ort: p.city || '',
        adresse: adresseOf(p), angelegt: p.createdate || '', letzteAnfrage: p.lastmodifieddate || p.createdate || '', quelle: 'hubspot', hubspotId: k.id,
      };
      let gespeichert: Kontakt | null;
      // Gibt es den Kunden schon (z. B. aus einer Website-Anfrage)? Dann dort ergänzen statt doppelt anlegen.
      const vorhanden = await findeKontakt(r, { email: daten.email, telefon: daten.telefon });
      if (vorhanden && vorhanden.id !== kid) {
        const merged: Kontakt = { ...vorhanden.kontakt };
        for (const [key, v] of Object.entries(daten)) if (v && !merged[key]) merged[key] = v;
        await speichern(r, 'kontakte', vorhanden.id, merged);
        await indexKontakt(r, vorhanden.id, merged);
        kontaktMap.set(k.id, vorhanden.id);
        return;
      }
      kontaktMap.set(k.id, kid);
      if (await anlegenFallsNeu(r, 'kontakte', kid, daten)) {
        neuKontakte++;
        gespeichert = { ...daten, kundennr: await naechsteKundennr(r) };
        await speichern(r, 'kontakte', kid, gespeichert);
      } else gespeichert = await holen<Kontakt>(r, 'kontakte', kid);
      if (gespeichert) await indexKontakt(r, kid, gespeichert);
    };
    for (let i = 0; i < kontakte.length; i += 10) await Promise.all(kontakte.slice(i, i + 10).map(eineKontakt));
    for (const d of deals) {
      const p = d.properties;
      const ids = (d.associations?.contacts?.results || []).map((x) => x.id);
      const kp = ids.map((id) => kById.get(id)).filter(Boolean) as Record<string, string | null>[];
      const haupt = kp.find((x) => x.email && !/kleinanzeigen\.de$/i.test(x.email)) || kp[0];
      const status = STAGE[p.dealstage || ''] || 'anfrage';
      const statusSeit = p.hs_v2_date_entered_current_stage || p.closedate || p.createdate || new Date().toISOString();
      const titel = p.dealname || 'Auftrag';
      const nameAusTitel = titel.includes(' – ') ? titel.split(' – ').pop()! : '';
      const notiz = [p.lf_anforderungen ? `Anforderungen: ${p.lf_anforderungen}` : '', p.description || ''].filter(Boolean).join('\n\n').slice(0, 8000);
      if (await anlegenFallsNeu(r, 'kunden', 'hs' + d.id, {
        status, name: nameOf(haupt) || nameAusTitel || titel, email: haupt?.email || '', telefon: haupt?.phone || haupt?.mobilephone || '',
        firma: haupt?.company || '', adresse: adresseOf(haupt), kanal: KANAL[p.lf_kanal || ''] || 'E-Mail',
        kundentyp: p.lf_kundentyp || '', material: p.lf_material || '', anliegen: titel.split(' – ')[0].slice(0, 120),
        betrag: p.amount ? Number(p.amount) : null, notiz, statusSeit, letzteAktivitaet: p.hs_lastmodifieddate || statusSeit,
        ...(BEZAHLT_AB.has(status) ? { bezahltAm: p.closedate || statusSeit } : {}),
        weitereKontakte: kp.filter((x) => x !== haupt).map((x) => ({ name: nameOf(x), email: x.email || '' })),
        verlauf: [`${new Date(p.createdate || Date.now()).toLocaleDateString('de-DE')}: angelegt in HubSpot`, `${heute()}: aus HubSpot übernommen`],
        quelle: 'hubspot', hubspotId: d.id, neu: false,
        kontaktId: (() => { const hid = ids.find((cid) => kById.get(cid) === haupt); return hid ? kontaktMap.get(hid) || 'hc' + hid : ''; })(),
      })) neuAuftraege++;
    }
    return res.json({ ok: true, auftraege: deals.length, kontakte: kontakte.length, neuAuftraege, neuKontakte });
  } catch (e) {
    const status = (e as { status?: number }).status;
    console.error('HubSpot-Import', status || e);
    return fail(res, 502, 'hubspot', status === 401 || status === 403
      ? 'HubSpot verweigert den Zugriff. Der HubSpot-Schlüssel braucht Leserechte für Kontakte und Deals.'
      : 'HubSpot ist gerade nicht erreichbar. Bitte später erneut versuchen.');
  }
}
