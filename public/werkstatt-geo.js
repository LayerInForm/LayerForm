/* LayerForm Werkstatt – Geometrie ohne Zusatzbibliotheken.
 * STL und 3MF lesen, Maße/Volumen/Grundfläche berechnen, Teile auf Druckplatten anordnen,
 * Vorschaubilder rendern und fertige 3MF-Dateien schreiben.
 * Läuft im Browser (window.LFGeo) und in Node (für Tests). */
(function (root) {
'use strict';

/* ======================= ZIP ======================= */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

async function zipEintraege(file) {
  const len = file.size, tailLen = Math.min(len, 65557 + 22);
  const tail = new DataView(await file.slice(len - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Keine gültige 3MF-Datei');
  let n = tail.getUint16(eocd + 10, true), cdSize = tail.getUint32(eocd + 12, true), cdOff = tail.getUint32(eocd + 16, true);
  if (cdOff === 0xffffffff || n === 0xffff) {
    const loc = eocd - 20;
    if (loc >= 0 && tail.getUint32(loc, true) === 0x07064b50) {
      const z64 = Number(tail.getBigUint64(loc + 8, true));
      const r = new DataView(await file.slice(z64, z64 + 56).arrayBuffer());
      n = Number(r.getBigUint64(32, true)); cdSize = Number(r.getBigUint64(40, true)); cdOff = Number(r.getBigUint64(48, true));
    }
  }
  const cd = new DataView(await file.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const dec = new TextDecoder(); const out = {};
  for (let p = 0, k = 0; k < n && p + 46 <= cd.byteLength; k++) {
    if (cd.getUint32(p, true) !== 0x02014b50) break;
    const meth = cd.getUint16(p + 10, true); let csize = cd.getUint32(p + 20, true), usize = cd.getUint32(p + 24, true);
    const nl = cd.getUint16(p + 28, true), xl = cd.getUint16(p + 30, true), cl = cd.getUint16(p + 32, true); let off = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nl));
    let x = p + 46 + nl; const xe = x + xl;
    while (x + 4 <= xe) { const id = cd.getUint16(x, true), sz = cd.getUint16(x + 2, true); if (id === 1) { let q = x + 4; if (usize === 0xffffffff) { usize = Number(cd.getBigUint64(q, true)); q += 8; } if (csize === 0xffffffff) { csize = Number(cd.getBigUint64(q, true)); q += 8; } if (off === 0xffffffff) off = Number(cd.getBigUint64(q, true)); } x += 4 + sz; }
    out[name.replace(/^\//, '')] = { meth, csize, off };
    p = xe + cl;
  }
  return out;
}
async function zipLesen(file, e) {
  const h = new DataView(await file.slice(e.off, e.off + 30).arrayBuffer());
  const start = e.off + 30 + h.getUint16(26, true) + h.getUint16(28, true);
  const blob = file.slice(start, start + e.csize);
  if (e.meth === 0) return new Uint8Array(await blob.arrayBuffer());
  if (e.meth !== 8) throw new Error('Unbekannte Kompression');
  return new Uint8Array(await new Response(blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
}
async function deflate(u8) {
  const s = new Blob([u8]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
/** Dateien [{name, data:Uint8Array|string}] → ZIP (Uint8Array). */
async function zipSchreiben(dateien) {
  const enc = new TextEncoder(); const teile = []; const zentral = []; let off = 0;
  for (const d of dateien) {
    const roh = typeof d.data === 'string' ? enc.encode(d.data) : d.data;
    const comp = await deflate(roh); const crc = crc32(roh); const nm = enc.encode(d.name);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 8, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, comp.length, true); lh.setUint32(22, roh.length, true); lh.setUint16(26, nm.length, true);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 8, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, comp.length, true); ch.setUint32(24, roh.length, true); ch.setUint16(28, nm.length, true); ch.setUint32(42, off, true);
    teile.push(new Uint8Array(lh.buffer), nm, comp); zentral.push(new Uint8Array(ch.buffer), nm);
    off += 30 + nm.length + comp.length;
  }
  const cdLen = zentral.reduce((n, b) => n + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, dateien.length, true); end.setUint16(10, dateien.length, true); end.setUint32(12, cdLen, true); end.setUint32(16, off, true);
  const alle = [...teile, ...zentral, new Uint8Array(end.buffer)];
  const out = new Uint8Array(alle.reduce((n, b) => n + b.length, 0)); let p = 0;
  for (const b of alle) { out.set(b, p); p += b.length; }
  return out;
}

/* ======================= Dateien lesen ======================= */
/** Binär- oder ASCII-STL → Float32Array (9 Werte pro Dreieck). */
function stlLesen(buf) {
  const u8 = new Uint8Array(buf);
  if (u8.length >= 84) {
    const dv = new DataView(buf instanceof ArrayBuffer ? buf : u8.buffer, u8.byteOffset);
    const n = dv.getUint32(80, true);
    if (84 + n * 50 === u8.length) {
      const t = new Float32Array(n * 9);
      for (let i = 0, p = 84; i < n; i++, p += 50) for (let k = 0; k < 9; k++) t[i * 9 + k] = dv.getFloat32(p + 12 + k * 4, true);
      return t;
    }
  }
  const txt = new TextDecoder().decode(u8);
  const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g; const v = []; let m;
  while ((m = re.exec(txt))) v.push(+m[1], +m[2], +m[3]);
  if (!v.length || v.length % 9) throw new Error('STL-Datei konnte nicht gelesen werden');
  return new Float32Array(v);
}

const attrs = (tag) => { const o = {}; const re = /([\w:]+)\s*=\s*"([^"]*)"/g; let m; while ((m = re.exec(tag))) o[m[1]] = m[2]; return o; };
const unescXml = (s) => String(s || '').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const matrix = (t) => { if (!t) return null; const a = t.trim().split(/\s+/).map(Number); return a.length === 12 && a.every(isFinite) ? a : null; };
// 3MF-Matrix: Zeilen m00..m22, letzte Zeile Verschiebung. Punkt p' = p * M
const mul = (a, b) => { if (!a) return b; if (!b) return a; const r = new Array(12);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j] + (i === 3 ? b[9 + j] : 0);
  return r; };

/** 3MF-Modell (XML) in Objekte zerlegen: {id → {name, verts, tris, comps}} */
function modellLesen(xml, pfad) {
  const objekte = {};
  const unitM = /<model[^>]*\sunit="(\w+)"/.exec(xml); const faktor = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 }[unitM?.[1] || 'millimeter'] || 1;
  const reObj = /<object\b([^>]*)>([\s\S]*?)<\/object>/g; let m;
  while ((m = reObj.exec(xml))) {
    const a = attrs(m[1]); const body = m[2]; const o = { name: unescXml(a.name || ''), comps: [], verts: null, tris: null, typ: a.type || 'model' };
    const nameMd = /<metadata\s+name="name"[^>]*>([^<]*)</.exec(body); if (!o.name && nameMd) o.name = unescXml(nameMd[1]);
    const vs = body.indexOf('<vertices');
    if (vs >= 0) {
      const ve = body.indexOf('</vertices>', vs); const vtxt = body.slice(vs, ve);
      const v = []; const rv = /<vertex\b([^>]*)\/?>/g; let q;
      while ((q = rv.exec(vtxt))) { const p = attrs(q[1]); v.push(+p.x * faktor, +p.y * faktor, +p.z * faktor); }
      const ts = body.indexOf('<triangles', ve); const te = body.indexOf('</triangles>', ts); const ttxt = body.slice(ts, te);
      const t = []; const rt = /<triangle\b([^>]*)\/?>/g;
      while ((q = rt.exec(ttxt))) { const p = attrs(q[1]); t.push(+p.v1, +p.v2, +p.v3); }
      o.verts = new Float64Array(v); o.tris = new Uint32Array(t);
    }
    const rc = /<component\b([^>]*)\/?>/g; let c;
    while ((c = rc.exec(body))) { const p = attrs(c[1]); o.comps.push({ id: p.objectid, pfad: (p['p:path'] || '').replace(/^\//, '') || pfad, m: matrix(p.transform) }); }
    objekte[a.id] = o;
  }
  const build = []; const rb = /<item\b([^>]*)\/?>/g; const bm = /<build\b[^>]*>([\s\S]*?)<\/build>/.exec(xml);
  if (bm) { let b; while ((b = rb.exec(bm[1]))) { const p = attrs(b[1]); if (p.printable === '0') continue; build.push({ id: p.objectid, pfad: (p['p:path'] || '').replace(/^\//, '') || pfad, m: matrix(p.transform) }); } }
  return { objekte, build };
}

/** Liest eine Datei (File/Blob). Ergebnis: {art:'teile', teile:[{name, tris}]} oder {art:'gesliced', platten:[…], z}. */
async function dateiLesen(file, name = file.name || '') {
  const endung = name.toLowerCase().split('.').pop();
  if (endung === 'stl') return { art: 'teile', teile: [{ name: name.replace(/\.stl$/i, ''), tris: stlLesen(await file.arrayBuffer()) }] };
  if (endung !== '3mf') throw new Error('Bitte STL- oder 3MF-Dateien verwenden');
  const z = await zipEintraege(file); const dec = new TextDecoder();
  const txt = async (n) => (z[n] ? dec.decode(await zipLesen(file, z[n])) : '');
  if (Object.keys(z).some((k) => /^Metadata\/plate_\d+\.gcode$/.test(k))) return { art: 'gesliced', z };
  const hauptPfad = Object.keys(z).find((k) => /^3D\/[^/]+\.model$/i.test(k)) || '3D/3dmodel.model';
  const dateien = {}; const laden = async (p) => { if (!dateien[p]) dateien[p] = modellLesen(await txt(p), p); return dateien[p]; };
  const haupt = await laden(hauptPfad);
  // Objektnamen aus Bambu/Orca-Projekten
  const namen = {};
  const ms = await txt('Metadata/model_settings.config');
  if (ms) { const ro = /<object\s+id="(\d+)">([\s\S]*?)<\/object>/g; let o; while ((o = ro.exec(ms))) { const n = /key="name"\s+value="([^"]*)"/.exec(o[2]); if (n) namen[o[1]] = unescXml(n[1]); } }
  const teile = [];
  async function sammeln(id, pfad, m, ziel, tiefe = 0) {
    if (tiefe > 8) return;
    const mod = await laden(pfad); const o = mod.objekte[id]; if (!o) return;
    if (o.verts && o.tris.length) {
      const v = o.verts, t = o.tris, out = new Float32Array(t.length * 3);
      for (let i = 0; i < t.length; i++) {
        const x = v[t[i] * 3], y = v[t[i] * 3 + 1], zz = v[t[i] * 3 + 2];
        if (m) { out[i * 3] = x * m[0] + y * m[3] + zz * m[6] + m[9]; out[i * 3 + 1] = x * m[1] + y * m[4] + zz * m[7] + m[10]; out[i * 3 + 2] = x * m[2] + y * m[5] + zz * m[8] + m[11]; }
        else { out[i * 3] = x; out[i * 3 + 1] = y; out[i * 3 + 2] = zz; }
      }
      ziel.push(out);
    }
    for (const c of o.comps) await sammeln(c.id, c.pfad, mul(c.m, m), ziel, tiefe + 1);
  }
  const items = haupt.build.length ? haupt.build : Object.keys(haupt.objekte).filter((id) => !Object.values(haupt.objekte).some((o) => o.comps.some((c) => c.id === id && c.pfad === hauptPfad))).map((id) => ({ id, pfad: hauptPfad, m: null }));
  for (const it of items) {
    const stuecke = []; await sammeln(it.id, it.pfad, it.m, stuecke);
    const n = stuecke.reduce((s, a) => s + a.length, 0); if (!n) continue;
    const tris = new Float32Array(n); let p = 0; for (const s of stuecke) { tris.set(s, p); p += s.length; }
    const o = (await laden(it.pfad)).objekte[it.id];
    teile.push({ name: namen[it.id] || o?.name || `${name.replace(/\.3mf$/i, '')} ${teile.length + 1}`, tris });
  }
  if (!teile.length) throw new Error('In der 3MF-Datei wurde kein Modell gefunden');
  // Teile mit gleichem Namen und gleicher Form zusammenfassen (z. B. 4 × derselbe Halter)
  const gruppen = [];
  for (const t of teile) {
    const g = gruppen.find((x) => x.name === t.name && x.tris.length === t.tris.length);
    if (g) g.anzahl++; else gruppen.push({ ...t, anzahl: 1 });
  }
  return { art: 'teile', teile: gruppen };
}

/* ======================= Geometrie ======================= */
const ID = [1, 0, 0, 0, 1, 0, 0, 0, 1];
function drehen(tris, r = ID) {
  const o = new Float32Array(tris.length);
  for (let i = 0; i < tris.length; i += 3) { const x = tris[i], y = tris[i + 1], z = tris[i + 2]; o[i] = r[0] * x + r[1] * y + r[2] * z; o[i + 1] = r[3] * x + r[4] * y + r[5] * z; o[i + 2] = r[6] * x + r[7] * y + r[8] * z; }
  return o;
}
/** Drehung (3×3, zeilenweise), die die größte ebene Fläche nach unten legt. */
function flachLegen(tris) {
  const buckets = new Map();
  for (let i = 0; i < tris.length; i += 9) {
    const ax = tris[i + 3] - tris[i], ay = tris[i + 4] - tris[i + 1], az = tris[i + 5] - tris[i + 2];
    const bx = tris[i + 6] - tris[i], by = tris[i + 7] - tris[i + 1], bz = tris[i + 8] - tris[i + 2];
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx; const l = Math.hypot(nx, ny, nz); if (!l) continue;
    nx /= l; ny /= l; nz /= l;
    const key = `${Math.round(nx * 50)},${Math.round(ny * 50)},${Math.round(nz * 50)}`;
    const b = buckets.get(key) || { a: 0, x: 0, y: 0, z: 0 }; b.a += l / 2; b.x += nx * l; b.y += ny * l; b.z += nz * l; buckets.set(key, b);
  }
  let best = null; for (const b of buckets.values()) if (!best || b.a > best.a) best = b;
  if (!best) return ID;
  const l = Math.hypot(best.x, best.y, best.z); const n = [best.x / l, best.y / l, best.z / l];
  // Drehung, die n auf (0,0,-1) bringt (Rodrigues)
  const t = [0, 0, -1]; const c = n[0] * t[0] + n[1] * t[1] + n[2] * t[2];
  if (c > 0.9999) return ID;
  if (c < -0.9999) return [1, 0, 0, 0, -1, 0, 0, 0, -1];
  const v = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]]; const k = 1 / (1 + c);
  return [v[0] * v[0] * k + c, v[0] * v[1] * k - v[2], v[0] * v[2] * k + v[1],
    v[1] * v[0] * k + v[2], v[1] * v[1] * k + c, v[1] * v[2] * k - v[0],
    v[2] * v[0] * k - v[1], v[2] * v[1] * k + v[0], v[2] * v[2] * k + c];
}
function konvexeHuelle(pts) { // pts: [[x,y]] → Hülle gegen den Uhrzeigersinn
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = []; for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  const up = []; for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  up.pop(); lo.pop(); return lo.concat(up);
}
const polyFlaeche = (h) => { let a = 0; for (let i = 0; i < h.length; i++) { const p = h[i], q = h[(i + 1) % h.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) / 2; };
function vereinfachen(h, max = 48) { if (h.length <= max) return h; const schritt = h.length / max; const o = []; for (let i = 0; i < max; i++) o.push(h[Math.floor(i * schritt)]); return o; }
/** Kleinstes umschließendes Rechteck (Winkel in Grad, Breite, Tiefe). */
function kleinstesRechteck(h) {
  let best = { w: Infinity, d: Infinity, a: Infinity, winkel: 0 };
  const kanten = h.length < 3 ? [[1, 0]] : h.map((p, i) => { const q = h[(i + 1) % h.length]; return [q[0] - p[0], q[1] - p[1]]; });
  for (const [ex, ey] of kanten) {
    const w0 = Math.atan2(ey, ex); const c = Math.cos(-w0), s = Math.sin(-w0);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of h) { const rx = x * c - y * s, ry = x * s + y * c; if (rx < x0) x0 = rx; if (rx > x1) x1 = rx; if (ry < y0) y0 = ry; if (ry > y1) y1 = ry; }
    const w = x1 - x0, d = y1 - y0;
    if (w * d < best.a - 1e-6) best = { w, d, a: w * d, winkel: -w0 * 180 / Math.PI };
  }
  return best;
}
/** Kennzahlen eines Teils in der gewählten Lage. */
function auswerten(tris, lage = ID) {
  const t = lage === ID ? tris : drehen(tris, lage);
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, vol = 0, flaeche = 0;
  for (let i = 0; i < t.length; i += 9) {
    for (let k = 0; k < 9; k += 3) { const x = t[i + k], y = t[i + k + 1], z = t[i + k + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    const ax = t[i], ay = t[i + 1], az = t[i + 2], bx = t[i + 3], by = t[i + 4], bz = t[i + 5], cx = t[i + 6], cy = t[i + 7], cz = t[i + 8];
    vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    const ux = bx - ax, uy = by - ay, uz = bz - az, wx = cx - ax, wy = cy - ay, wz = cz - az;
    flaeche += Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
  }
  // Grundriss: konvexe Hülle aller Punkte (auf 0,2 mm gerastert, damit es schnell bleibt)
  const seen = new Set(); const pts = [];
  for (let i = 0; i < t.length; i += 3) { const x = Math.round((t[i] - x0) * 5), y = Math.round((t[i + 1] - y0) * 5); const k = x * 100003 + y; if (!seen.has(k)) { seen.add(k); pts.push([x / 5, y / 5]); } }
  const huelle = vereinfachen(konvexeHuelle(pts)).map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
  return { masse: [r1(x1 - x0), r1(y1 - y0), r1(z1 - z0)], volumen: Math.abs(vol), oberflaeche: flaeche, huelle, grundflaeche: polyFlaeche(huelle), dreiecke: t.length / 9 };
}
const r1 = (v) => Math.round(v * 10) / 10;

/* Material: Dichte g/cm³ */
const DICHTE = { PLA: 1.24, PETG: 1.27, TPU: 1.21, ABS: 1.04, ASA: 1.07, PA: 1.14, PC: 1.2, Sonstige: 1.24 };
/** Grobe Gewichtsschätzung für 2 Wände, 4 Decken/Böden (≈ 0,9 mm Hülle) und 15 % Füllung. */
function gewichtSchaetzen(volumen, oberflaeche, material = 'PLA') {
  const huelleCm3 = Math.min(volumen, oberflaeche * 0.9) / 1000;
  const innen = Math.max(0, volumen / 1000 - huelleCm3);
  return (huelleCm3 + innen * 0.15) * (DICHTE[material] || 1.24) * 1.05; // +5 % Zuschlag für Spülen/Rand
}

/* ======================= Anordnen (MaxRects) ======================= */
/** Rechtecke [{id, w, d}] auf Platten verteilen. Ergebnis: [[{id, x, y, gedreht}]] (x,y = linke untere Ecke). */
function packen(stuecke, breite, tiefe, abstand = 4) {
  const platten = [];
  const sortiert = [...stuecke].sort((a, b) => Math.max(b.w, b.d) - Math.max(a.w, a.d) || b.w * b.d - a.w * a.d);
  for (const s of sortiert) {
    const w = s.w + abstand, d = s.d + abstand;
    if ((w > breite + abstand || d > tiefe + abstand) && (d > breite + abstand || w > tiefe + abstand)) { platten.push({ frei: [], teile: [{ id: s.id, x: abstand / 2, y: abstand / 2, gedreht: false, zuGross: true }] }); continue; }
    let platziert = false;
    for (const p of platten) if (einsetzen(p, s, w, d)) { platziert = true; break; }
    if (!platziert) { const p = { frei: [{ x: 0, y: 0, w: breite + abstand, d: tiefe + abstand }], teile: [] }; platten.push(p); einsetzen(p, s, w, d); }
  }
  return platten.map((p) => p.teile);
  function einsetzen(p, s, w, d) {
    let best = null;
    for (const f of p.frei) for (const [ww, dd, rot] of [[w, d, false], [d, w, true]]) {
      if (ww <= f.w + 1e-6 && dd <= f.d + 1e-6) { const score = Math.min(f.w - ww, f.d - dd) * 1000 + f.y * 2 + f.x; if (!best || score < best.score) best = { x: f.x, y: f.y, w: ww, d: dd, rot, score }; }
    }
    if (!best) return false;
    p.teile.push({ id: s.id, x: best.x + abstand / 2, y: best.y + abstand / 2, gedreht: best.rot });
    const neu = [];
    for (const f of p.frei) {
      if (best.x >= f.x + f.w || best.x + best.w <= f.x || best.y >= f.y + f.d || best.y + best.d <= f.y) { neu.push(f); continue; }
      if (best.x > f.x) neu.push({ x: f.x, y: f.y, w: best.x - f.x, d: f.d });
      if (best.x + best.w < f.x + f.w) neu.push({ x: best.x + best.w, y: f.y, w: f.x + f.w - best.x - best.w, d: f.d });
      if (best.y > f.y) neu.push({ x: f.x, y: f.y, w: f.w, d: best.y - f.y });
      if (best.y + best.d < f.y + f.d) neu.push({ x: f.x, y: best.y + best.d, w: f.w, d: f.y + f.d - best.y - best.d });
    }
    p.frei = neu.filter((a, i) => !neu.some((b, j) => j !== i && a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.d <= b.y + b.d && (j < i || a.x !== b.x || a.y !== b.y || a.w !== b.w || a.d !== b.d)));
    return true;
  }
}
/** Hülle um Winkel (Grad) drehen und an (x,y) verschieben (linke untere Ecke der gedrehten Box). */
function huelleSetzen(h, winkel, x, y) {
  const c = Math.cos(winkel * Math.PI / 180), s = Math.sin(winkel * Math.PI / 180);
  const r = h.map(([px, py]) => [px * c - py * s, px * s + py * c]);
  const mx = Math.min(...r.map((p) => p[0])), my = Math.min(...r.map((p) => p[1]));
  return { punkte: r.map(([px, py]) => [px - mx + x, py - my + y]), dx: -mx + x, dy: -my + y };
}
/** Wohin wandert die Mitte der ursprünglichen Box (Breite w, Tiefe d) bei huelleSetzen(…, winkel, …)? */
function mitteNach(w, d, winkel, dx, dy) {
  const c = Math.cos(winkel * Math.PI / 180), s = Math.sin(winkel * Math.PI / 180);
  return [w / 2 * c - d / 2 * s + dx, w / 2 * s + d / 2 * c + dy];
}
/** Überlappen sich zwei konvexe Polygone? (Trennachsen) */
function ueberlappen(a, b) {
  for (const poly of [a, b]) for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length]; const nx = q[1] - p[1], ny = p[0] - q[0];
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const v of a) { const d = v[0] * nx + v[1] * ny; if (d < a0) a0 = d; if (d > a1) a1 = d; }
    for (const v of b) { const d = v[0] * nx + v[1] * ny; if (d < b0) b0 = d; if (d > b1) b1 = d; }
    if (a1 <= b0 + 1e-6 || b1 <= a0 + 1e-6) return false;
  }
  return true;
}

/* ======================= 3MF schreiben ======================= */
/** Dreiecksliste → indiziertes Netz (doppelte Punkte zusammenfassen). */
function indizieren(tris) {
  const n = tris.length / 3; const cap = 1 << Math.ceil(Math.log2(n * 2 + 16));
  const tab = new Int32Array(cap).fill(-1); const verts = new Float32Array(tris.length); const idx = new Uint32Array(n);
  const u32 = new Uint32Array(tris.buffer, tris.byteOffset, tris.length); const vu = new Uint32Array(verts.buffer); let nv = 0;
  for (let i = 0; i < n; i++) {
    const a = u32[i * 3], b = u32[i * 3 + 1], c = u32[i * 3 + 2];
    let h = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & (cap - 1);
    for (;;) {
      const j = tab[h];
      if (j < 0) { tab[h] = nv; verts[nv * 3] = tris[i * 3]; verts[nv * 3 + 1] = tris[i * 3 + 1]; verts[nv * 3 + 2] = tris[i * 3 + 2]; idx[i] = nv++; break; }
      if (vu[j * 3] === a && vu[j * 3 + 1] === b && vu[j * 3 + 2] === c) { idx[i] = j; break; }
      h = (h + 1) & (cap - 1);
    }
  }
  return { verts: verts.slice(0, nv * 3), idx };
}
const xmlEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const zahl = (v) => { const r = Math.round(v * 10000) / 10000; return Object.is(r, -0) ? '0' : String(r); };
/**
 * Fertige Druckplatte als 3MF.
 * objekte: [{name, tris (bereits in Drucklage, beliebige Position), farbe:'#RRGGBB'}]
 * instanzen: [{objekt: index, tx, ty, winkel}] – tx,ty = wohin die Mitte der Objekt-Box (vor dem Drehen) kommt
 */
async function dreiMfSchreiben(objekte, instanzen, info = {}) {
  const teile = []; let res = '';
  res += `  <resources>\n    <basematerials id="1">\n${objekte.map((o) => `      <base name="${xmlEsc(o.material || 'PLA')}" displaycolor="${xmlEsc((o.farbe || '#9AA0A6').slice(0, 7))}FF"/>`).join('\n')}\n    </basematerials>\n`;
  objekte.forEach((o, i) => {
    const { verts, idx } = indizieren(o.tris);
    let x0 = Infinity, y0 = Infinity, z0 = Infinity; let x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < verts.length; k += 3) { if (verts[k] < x0) x0 = verts[k]; if (verts[k] > x1) x1 = verts[k]; if (verts[k + 1] < y0) y0 = verts[k + 1]; if (verts[k + 1] > y1) y1 = verts[k + 1]; if (verts[k + 2] < z0) z0 = verts[k + 2]; }
    // Objekt um seine Mitte legen, Boden auf z = 0
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const vz = []; for (let k = 0; k < verts.length; k += 3) vz.push(`          <vertex x="${zahl(verts[k] - cx)}" y="${zahl(verts[k + 1] - cy)}" z="${zahl(verts[k + 2] - z0)}"/>`);
    const tz = []; for (let k = 0; k < idx.length; k += 3) { if (idx[k] === idx[k + 1] || idx[k + 1] === idx[k + 2] || idx[k] === idx[k + 2]) continue; tz.push(`          <triangle v1="${idx[k]}" v2="${idx[k + 1]}" v3="${idx[k + 2]}"/>`); }
    res += `    <object id="${i + 2}" name="${xmlEsc(o.name)}" type="model" pid="1" pindex="${i}">\n      <mesh>\n        <vertices>\n${vz.join('\n')}\n        </vertices>\n        <triangles>\n${tz.join('\n')}\n        </triangles>\n      </mesh>\n    </object>\n`;
  });
  res += '  </resources>\n';
  const items = instanzen.map((ins) => {
    const o = objekte[ins.objekt]; const w = (ins.winkel || 0) * Math.PI / 180; const c = Math.cos(w), s = Math.sin(w);
    void o;
    const m = [c, s, 0, -s, c, 0, 0, 0, 1, ins.tx, ins.ty, 0];
    return `    <item objectid="${ins.objekt + 2}" transform="${m.map(zahl).join(' ')}" printable="1"/>`;
  });
  const modell = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="de-DE" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n  <metadata name="Title">${xmlEsc(info.titel || 'LayerForm Druckplatte')}</metadata>\n  <metadata name="Designer">LayerForm</metadata>\n  <metadata name="Application">LayerForm Werkstatt</metadata>\n${res}  <build>\n${items.join('\n')}\n  </build>\n</model>\n`;
  teile.push({ name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>\n' });
  teile.push({ name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>\n' });
  teile.push({ name: '3D/3dmodel.model', data: modell });
  return zipSchreiben(teile);
}

/* ======================= Vorschaubild ======================= */
/** Rendert ein Teil schräg von oben mit Z-Puffer. Ergebnis: RGBA-Pixel. */
function rendern(tris, groesse = 220, farbe = '#9AA0A6') {
  const W = groesse, H = groesse; const px = new Uint8ClampedArray(W * H * 4); const zb = new Float32Array(W * H).fill(-Infinity);
  const [cr, cg, cb] = hexRgb(farbe);
  const az = -0.75, el = 0.6; const ca = Math.cos(az), sa = Math.sin(az), ce = Math.cos(el), se = Math.sin(el);
  const n = tris.length / 3; const P = new Float32Array(n * 3);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = tris[i * 3], y = tris[i * 3 + 1], z = tris[i * 3 + 2];
    const rx = x * ca - y * sa, ry = x * sa + y * ca;
    P[i * 3] = rx; P[i * 3 + 1] = -(z * ce + ry * se); P[i * 3 + 2] = z * se - ry * ce; // Bildschirm x, y (nach unten), Tiefe (größer = näher)
    if (P[i * 3] < x0) x0 = P[i * 3]; if (P[i * 3] > x1) x1 = P[i * 3]; if (P[i * 3 + 1] < y0) y0 = P[i * 3 + 1]; if (P[i * 3 + 1] > y1) y1 = P[i * 3 + 1];
  }
  const sk = (W * 0.86) / Math.max(x1 - x0, y1 - y0, 1e-6); const ox = (W - (x1 - x0) * sk) / 2 - x0 * sk, oy = (H - (y1 - y0) * sk) / 2 - y0 * sk;
  const L = norm3([0.35, -0.55, 0.75]);
  for (let i = 0; i < n; i += 3) {
    const ax = P[i * 3] * sk + ox, ay = P[i * 3 + 1] * sk + oy, az2 = P[i * 3 + 2];
    const bx = P[i * 3 + 3] * sk + ox, by = P[i * 3 + 4] * sk + oy, bz = P[i * 3 + 5];
    const cx = P[i * 3 + 6] * sk + ox, cy = P[i * 3 + 7] * sk + oy, cz = P[i * 3 + 8];
    const fl = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); if (Math.abs(fl) < 1e-9) continue;
    // Licht aus der Weltnormale
    const o = i * 3; const ux = tris[o + 3] - tris[o], uy = tris[o + 4] - tris[o + 1], uz = tris[o + 5] - tris[o + 2], vx = tris[o + 6] - tris[o], vy = tris[o + 7] - tris[o + 1], vz = tris[o + 8] - tris[o + 2];
    const nn = norm3([uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]);
    const hell = 0.42 + 0.58 * Math.abs(nn[0] * L[0] + nn[1] * L[1] + nn[2] * L[2]);
    const r = Math.min(255, cr * hell + 18), g = Math.min(255, cg * hell + 18), b = Math.min(255, cb * hell + 18);
    const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx))), maxX = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx)));
    const minY = Math.max(0, Math.floor(Math.min(ay, by, cy))), maxY = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const qx = x + 0.5, qy = y + 0.5;
      const w0 = ((bx - qx) * (cy - qy) - (by - qy) * (cx - qx)) / fl, w1 = ((cx - qx) * (ay - qy) - (cy - qy) * (ax - qx)) / fl, w2 = 1 - w0 - w1;
      if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
      const z = w0 * az2 + w1 * bz + w2 * cz; const k = y * W + x;
      if (z > zb[k]) { zb[k] = z; px[k * 4] = r; px[k * 4 + 1] = g; px[k * 4 + 2] = b; px[k * 4 + 3] = 255; }
    }
  }
  return { breite: W, hoehe: H, pixel: px };
}
const norm3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
function hexRgb(h) { const m = /^#?([0-9a-f]{6})/i.exec(h || ''); if (!m) return [154, 160, 166]; const n = parseInt(m[1], 16); return [n >> 16, (n >> 8) & 255, n & 255]; }

const LFGeo = { zipEintraege, zipLesen, zipSchreiben, crc32, stlLesen, dateiLesen, drehen, flachLegen, auswerten, kleinstesRechteck, gewichtSchaetzen, packen, huelleSetzen, mitteNach, ueberlappen, dreiMfSchreiben, rendern, hexRgb, DICHTE, ID };
if (typeof module === 'object' && module.exports) module.exports = LFGeo; else root.LFGeo = LFGeo;
})(typeof globalThis !== 'undefined' ? globalThis : self);
