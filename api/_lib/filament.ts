/** Farb- und Materialhilfen für Filamente (Werkstatt, Druckplan, Sprachassistent). */
export const rgb = (h: string | undefined) => { const m = /^#?([0-9a-f]{6})/i.exec(h || ''); if (!m) return null; const v = parseInt(m[1], 16); return [v >> 16 & 255, v >> 8 & 255, v & 255]; };
export const abstand = (a?: string, b?: string) => { const x = rgb(a), y = rgb(b); return x && y ? Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) : 999; };
export const matTyp = (m: unknown) => { const u = String(m || '').toUpperCase(); return u.includes('TPU') ? 'TPU' : u.includes('PETG') ? 'PETG' : u.includes('ABS') ? 'ABS' : u.includes('ASA') ? 'ASA' : u.includes('PLA') ? 'PLA' : 'Sonstige'; };
export const FARBNAMEN: [string, string][] = [['Schwarz', '#1B1D20'], ['Weiß', '#F4F4F2'], ['Grau', '#8E949B'], ['Silber', '#C0C4C8'], ['Beige', '#E8DCC4'], ['Braun', '#7B4B2A'], ['Rot', '#C8102E'],
  ['Orange', '#F28C28'], ['Gelb', '#F5C400'], ['Grün', '#2FA84F'], ['Türkis', '#1AA5A5'], ['Blau', '#1F6FEB'], ['Dunkelblau', '#1E3A8A'], ['Lila', '#7E4BB8'], ['Rosa', '#F4A6C1'], ['Gold', '#C9A227']];
/** Nächster Farbname zu einem Hexwert ("#1B1D20" → "Schwarz"). */
export const farbName = (hex?: string) => (rgb(hex) ? FARBNAMEN.reduce((b, f) => (abstand(hex, f[1]) < abstand(hex, b[1]) ? f : b))[0] : '');
/** Farbname → Hexwert ("schwarz" → "#1B1D20"), auch "weiss", "dunkel blau" usw. */
export const farbHex = (name: unknown) => {
  const n = String(name || '').toLowerCase().replace(/ß/g, 'ss').replace(/ae|ä/g, 'a').replace(/oe|ö/g, 'o').replace(/ue|ü/g, 'u').replace(/[^a-z#0-9]/g, '');
  if (/^#[0-9a-f]{6}$/.test(n)) return n.toUpperCase();
  const f = FARBNAMEN.find(([k]) => k.toLowerCase().replace(/ß/g, 'ss').replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u') === n)
    || FARBNAMEN.find(([k]) => n.includes(k.toLowerCase().replace(/ß/g, 'ss').replace(/ü/g, 'u').replace(/ä/g, 'a')));
  return f ? f[1] : '';
};
/** Gilt eine Farbe als „gleich“ (gleicher Farbname oder sehr ähnlich)? */
export const farbeGleich = (a?: string, b?: string) => abstand(a, b) <= 120 || (Boolean(farbName(a)) && farbName(a) === farbName(b));
