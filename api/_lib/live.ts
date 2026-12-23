import { createHash } from 'node:crypto';

/** Gemeinsame Schlüssel der Live-Werkstatt (Druckerbrücke → Redis), genutzt vom CRM und der öffentlichen Live-Seite. */
export const LIVE = 'lf:live:status';
export const ZUSCHAUER = 'lf:live:viewer';
export const camKey = (id: string) => 'lf:live:cam:' + createHash('sha1').update(id).digest('hex').slice(0, 16);
