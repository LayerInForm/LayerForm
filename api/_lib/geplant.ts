import type { Redis } from '@upstash/redis';
import { tagIso } from './crm.js';
import { kundenMailSenden } from './kundenmail.js';

/** Geplante Kunden-Mails (z. B. „in 5 Tagen Bewertungsmail“ über Jarvis). Versand morgens über die tägliche Erinnerung. */
export const GEPLANT = 'lf:mails:geplant';
export type Geplant = { id: string; auftrag: string; name: string; an: string; betreff: string; text: string; vorlage?: string; am: string; angelegt: string; versuche?: number; fehler?: string };

/** Fällige geplante Mails senden (aus der täglichen Erinnerung aufgerufen). */
export async function geplanteMailsSenden(r: Redis) {
  const h = tagIso(); const liste = (await r.get<Geplant[]>(GEPLANT)) || [];
  const gesendet: Geplant[] = []; const bleibt: Geplant[] = [];
  for (const g of liste) {
    if (g.am > h) { bleibt.push(g); continue; }
    try { await kundenMailSenden(r, g.auftrag, { an: g.an, betreff: g.betreff, text: g.text, vorlage: g.vorlage, quelle: 'geplant' }); gesendet.push(g); }
    catch (e) { const v = (g.versuche || 0) + 1; if (v < 3) bleibt.push({ ...g, versuche: v, fehler: e instanceof Error ? e.message : 'Fehler' }); else gesendet.push({ ...g, fehler: 'Nach 3 Versuchen aufgegeben' }); }
  }
  await r.set(GEPLANT, bleibt);
  return gesendet;
}
