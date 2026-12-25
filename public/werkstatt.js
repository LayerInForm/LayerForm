/* LayerForm intern – Werkstatt.
 * Ablauf:  1 Teile (STL/3MF sammeln, Eigenschaften)  →  2 Platten (automatisch nach Material sortieren und anordnen,
 *          als 3MF für Bambu Studio/Orca)  →  3 Drucker (live, Kamera, Fertig)  ·  Filament (Bambu-Filamentmanager, nur lesen).
 * Nutzt die Helfer aus intern.js (window.LFI) und die Geometrie aus werkstatt-geo.js (window.LFGeo). */
(() => {
'use strict';
const I = window.LFI; const G = window.LFGeo;
if (!I || !G) { console.error('Werkstatt: Grundmodule fehlen'); return; }
const { S, esc, toast, errMsg, uid, put, patch, remove, apiGet, api } = I;
const $ = (id) => document.getElementById(id);

/* ===================== Stammdaten ===================== */
const DRUCKER = [
  { id: 'Drucker 1.0', modell: 'Bambu Lab P1S', bett: [256, 256] },
  { id: 'Drucker 1.1', modell: 'Bambu Lab P1S', bett: [256, 256] },
  { id: 'Drucker 1.2', modell: 'Bambu Lab P1S', bett: [256, 256] },
  { id: 'Snapmaker U1', modell: 'Snapmaker U1', bett: [270, 270] },
];
const RAND = 6, ABSTAND = 5;
const MATERIALIEN = ['PLA', 'PETG', 'TPU', 'ABS', 'ASA', 'PA', 'PC'];
const FARBNAMEN = [['Schwarz', '#1B1D20'], ['Weiß', '#F4F4F2'], ['Grau', '#8E949B'], ['Silber', '#C0C4C8'], ['Beige', '#E8DCC4'], ['Braun', '#7B4B2A'], ['Rot', '#C8102E'],
  ['Orange', '#F28C28'], ['Gelb', '#F5C400'], ['Grün', '#2FA84F'], ['Türkis', '#1AA5A5'], ['Blau', '#1F6FEB'], ['Dunkelblau', '#1E3A8A'], ['Lila', '#7E4BB8'], ['Rosa', '#F4A6C1'], ['Gold', '#C9A227']];
const rgb = (h) => G.hexRgb(h);
const farbAbstand = (a, b) => { const x = rgb(a), y = rgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
const farbName = (hex) => (hex ? FARBNAMEN.reduce((b, f) => (farbAbstand(hex, f[1]) < farbAbstand(hex, b[1]) ? f : b))[0] : '');
const matTyp = (m) => { const u = String(m || '').toUpperCase(); return MATERIALIEN.find((x) => u.includes(x === 'PA' ? 'PA' : x)) && (u.includes('PETG') ? 'PETG' : u.includes('PLA') ? 'PLA' : u.includes('TPU') ? 'TPU' : u.includes('ABS') ? 'ABS' : u.includes('ASA') ? 'ASA' : u.includes('PC') ? 'PC' : u.includes('PA') ? 'PA' : 'PLA') || 'PLA'; };
const zahl = (v, d = 0) => Number(v || 0).toLocaleString('de-DE', { maximumFractionDigits: d, minimumFractionDigits: d });
const gr = (g) => `${zahl(g, g < 10 ? 1 : 0)} g`;
const mm = (m) => (m ? `${zahl(m[0])} × ${zahl(m[1])} × ${zahl(m[2])} mm` : '–');
const dauer = (s) => { s = Math.round(Number(s) || 0); const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`; };
const uhr = (iso) => (iso ? new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '');
const druckerVon = (id) => DRUCKER.find((d) => d.id === id) || { id, modell: '', bett: [256, 256] };
const auftragName = (id) => { const a = S.kunden.find((x) => x.id === id); return a ? [a.name || a.email || 'Auftrag', a.anliegen].filter(Boolean).join(' · ') : ''; };
const offeneAuftraege = () => S.kunden.filter((a) => !['abgeschlossen', 'abgesagt'].includes(a.status)).sort((a, b) => String(b.letzteAktivitaet || '').localeCompare(String(a.letzteAktivitaet || '')));

/* ===================== Zustand ===================== */
const W = { tab: 'teile', filter: 'offen', q: '', auswahl: new Set(), live: { zeit: null, drucker: [], filament: null, offeneAbzuege: 0 }, bilder: {}, timer: null, netze: new Map(), arbeit: '', filTyp: 'alle', leere: false };
try { const t = sessionStorage.getItem('lf-wk-tab'); if (t) W.tab = t; } catch {}
const teile = () => [...(S.teile || [])].sort((a, b) => String(b.angelegt || '').localeCompare(String(a.angelegt || '')));
const platten = () => [...(S.drucke || [])].sort((a, b) => (a.nr || 0) - (b.nr || 0) || String(a.angelegt).localeCompare(String(b.angelegt)));
const aktivePlatten = () => platten().filter((p) => ['geplant', 'wartend', 'druckt'].includes(p.status));
/** Wie viele Stück eines Teils liegen schon auf (nicht abgebrochenen, nicht fertigen) Platten? */
const eingeplant = (teilId) => aktivePlatten().reduce((n, p) => n + (p.teile || []).filter((x) => x.teil === teilId).length, 0);
const offen = (t) => Math.max(0, (Number(t.anzahl) || 1) - (Number(t.gedruckt) || 0) - eingeplant(t.id));
const gewicht = (t) => G.gewichtSchaetzen(Number(t.volumen) || 0, Number(t.oberflaeche) || 0, matTyp(t.material));
const merke = (k, v) => { try { localStorage.setItem('lf-wk-' + k, JSON.stringify(v)); } catch {} };
const gemerkt = (k, d) => { try { return JSON.parse(localStorage.getItem('lf-wk-' + k)) ?? d; } catch { return d; } };

/* Filamentquellen: Bambu-Filamentmanager + was gerade in den AMS steckt */
const spulen = () => (W.live.filament?.spulen || []);
function farbAuswahl() {
  const m = new Map();
  const dazu = (typ, farbe, name) => { if (!typ || !farbe) return; const t = matTyp(typ); if ([...m.values()].some((x) => x.typ === t && farbAbstand(x.farbe, farbe) < 24)) return; m.set(`${t}|${farbe}`, { typ: t, farbe, name }); };
  for (const s of spulen()) if (!s.leer) dazu(s.typ, s.farbe, s.name);
  for (const d of W.live.drucker || []) for (const s of d.ams || []) dazu(s.typ, s.farbe, s.name || s.typ);
  return [...m.values()].sort((a, b) => a.typ.localeCompare(b.typ) || farbName(a.farbe).localeCompare(farbName(b.farbe), 'de'));
}
/** Drucker, in deren AMS das Material gerade steckt. */
function druckerMit(material, farbe) {
  return (W.live.drucker || []).filter((d) => d.online && (d.ams || []).some((s) => matTyp(s.typ) === matTyp(material) && (!farbe || !s.farbe || farbAbstand(s.farbe, farbe) < 70))).map((d) => d.id);
}

/* ===================== Hülle ===================== */
function render() {
  const box = $('v-werkstatt'); if (!box) return;
  const tabs = [['teile', 'Teile', teile().filter((t) => offen(t) > 0).length], ['platten', 'Platten', aktivePlatten().filter((p) => p.status !== 'druckt').length], ['drucker', 'Drucker', (W.live.drucker || []).filter((d) => d.zustand === 'druckt').length], ['filament', 'Filament', null], ['verlosung', 'Verlosung', verlosungen().filter((v) => verlStand(v).offen).length]];
  box.innerHTML = `<div class="wk">
    <header class="wk-kopf"><h1>Werkstatt</h1>
      <nav class="wk-tabs" aria-label="Werkstatt">${tabs.map(([id, l, n], i) => `<button data-wtab="${id}" ${W.tab === id ? 'aria-current="page"' : ''}>${i < 3 ? `<i>${i + 1}</i>` : ''}${l}${n ? `<span>${n}</span>` : ''}</button>`).join('')}</nav>
    </header>
    <div id="wkInhalt"></div></div>`;
  inhalt();
}
function inhalt() {
  const box = $('wkInhalt'); if (!box) return;
  if (W.tab === 'teile') renderTeile(box);
  else if (W.tab === 'platten') renderPlatten(box);
  else if (W.tab === 'drucker') renderDrucker(box);
  else if (W.tab === 'verlosung') renderVerlosung(box);
  else renderFilament(box);
  steuern();
}

/* ===================== 1 Teile ===================== */
function renderTeile(box) {
  const q = I.norm(W.q);
  const alle = teile();
  const list = alle.filter((t) => (W.filter === 'alle' || (W.filter === 'offen' ? offen(t) > 0 || eingeplant(t.id) > 0 : (Number(t.gedruckt) || 0) >= (Number(t.anzahl) || 1)))
    && (!q || [t.name, t.material, t.notiz, auftragName(t.auftragId), farbName(t.farbe)].some((f) => I.norm(f).includes(q))));
  for (const id of [...W.auswahl]) if (!alle.some((t) => t.id === id)) W.auswahl.delete(id);
  const ausgewaehlt = list.filter((t) => W.auswahl.has(t.id));
  const nOffen = alle.filter((t) => offen(t) > 0).length;
  box.innerHTML = `
    <label class="wk-drop" id="wkDrop"><input type="file" id="wkDatei" accept=".stl,.3mf" multiple hidden>
      <b>STL oder 3MF hier ablegen</b><span>oder klicken. Gesliced 3MF aus Bambu Studio/Orca kommen direkt zu den Platten.</span></label>
    ${W.arbeit ? `<p class="wk-arbeit">${esc(W.arbeit)}</p>` : ''}
    <div class="wk-leiste">
      <div class="filters">${[['offen', 'Offen'], ['fertig', 'Gedruckt'], ['alle', 'Alle']].map(([k, l]) => `<button data-wf="${k}" aria-pressed="${W.filter === k}">${l}</button>`).join('')}</div>
      <input class="search" id="wkSuche" type="search" placeholder="Name, Material, Auftrag …" value="${esc(W.q)}" aria-label="Teile durchsuchen">
      <button class="btn sm" data-wa="planen" ${nOffen ? '' : 'disabled'}>${ausgewaehlt.length ? `${ausgewaehlt.length} ausgewählte` : 'Alle offenen'} auf Platten verteilen</button>
    </div>
    ${ausgewaehlt.length ? `<div class="wk-auswahl"><span>${ausgewaehlt.length} ausgewählt</span>
      <select id="wkSetMat" aria-label="Material setzen"><option value="">Material setzen …</option>${farbAuswahl().map((f) => `<option value="${f.typ}|${f.farbe}">${f.typ} ${esc(farbName(f.farbe))}${f.name ? ` · ${esc(f.name)}` : ''}</option>`).join('')}${MATERIALIEN.map((m) => `<option value="${m}|">${m} (Farbe behalten)</option>`).join('')}</select>
      <button class="btn ghost sm" data-wa="auswahlWeg">Auswahl aufheben</button><button class="btn danger sm" data-wa="auswahlLoeschen">Löschen</button></div>` : ''}
    ${list.length ? `<div class="wk-tab" role="table">
      <div class="wk-tr wk-th" role="row"><span><input type="checkbox" data-wa="alle" ${ausgewaehlt.length && ausgewaehlt.length === list.length ? 'checked' : ''} aria-label="Alle auswählen"></span><span></span><span>Teil</span><span>Maße</span><span>Material</span><span class="r">Stück</span><span class="r">≈ Gewicht</span></div>
      ${list.map((t) => {
        const n = Number(t.anzahl) || 1, g = Number(t.gedruckt) || 0, e = eingeplant(t.id), o = offen(t);
        const stand = g >= n ? '<em class="ok">gedruckt</em>' : e ? `<em>${e} auf Platte${o ? `, ${o} offen` : ''}</em>` : `<em class="off">${o} offen</em>`;
        return `<div class="wk-tr" role="row" data-teil="${esc(t.id)}">
          <span><input type="checkbox" data-sel="${esc(t.id)}" ${W.auswahl.has(t.id) ? 'checked' : ''} aria-label="${esc(t.name)} auswählen"></span>
          <span class="wk-bild">${t.bild ? `<img src="${esc(t.bild)}" alt="">` : ''}</span>
          <span class="wk-name"><b>${esc(t.name)}</b><small>${t.auftragId ? esc(auftragName(t.auftragId)) : stand}</small>${t.auftragId ? `<small>${stand}</small>` : ''}</span>
          <span class="num">${mm(t.masse)}</span>
          <span><i class="wk-farbe" style="background:${esc(t.farbe || '#9AA0A6')}"></i>${esc(matTyp(t.material))} ${esc(t.farbName || farbName(t.farbe))}</span>
          <span class="r num">${g ? `${g}/` : ''}${n}</span>
          <span class="r num">${gr(gewicht(t))}</span>
        </div>`;
      }).join('')}</div>` : `<p class="empty">${alle.length ? 'Nichts gefunden.' : 'Noch keine Teile. Zieh deine STL- oder 3MF-Dateien oben hinein.'}</p>`}`;
}

/* ---------- Dateien aufnehmen ---------- */
let blob = null;
async function hochladen(pfad, datei) {
  blob = blob || await I.ladeBlob();
  const sicher = datei.name.replace(/[^\w.\-]+/g, '_').slice(-120);
  const b = await blob.upload(`${pfad}/${sicher}`, datei, { access: 'public', handleUploadUrl: '/api/upload', headers: { 'X-LF-Intern': '1' } });
  return { name: datei.name, url: b.url, size: datei.size };
}
async function vorschauBild(tris, farbe) {
  const r = G.rendern(tris, 176, farbe);
  const c = document.createElement('canvas'); c.width = r.breite; c.height = r.hoehe;
  c.getContext('2d').putImageData(new ImageData(r.pixel, r.breite, r.hoehe), 0, 0);
  const webp = c.toDataURL('image/webp', 0.82); return webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/png');
}
async function dateienAufnehmen(files) {
  const liste = [...files].filter((f) => /\.(stl|3mf)$/i.test(f.name));
  if (!liste.length) { toast('Bitte STL- oder 3MF-Dateien wählen.', true); return; }
  const std = gemerkt('material', { typ: 'PLA', farbe: '#1B1D20' });
  let neu = 0, fertigePlatten = 0;
  for (const [i, f] of liste.entries()) {
    W.arbeit = `${f.name} wird gelesen (${i + 1} von ${liste.length}) …`; if (W.tab === 'teile') inhalt();
    try {
      if (f.size > 200 * 1024 * 1024) throw new Error('größer als 200 MB');
      const inhaltDatei = await G.dateiLesen(f, f.name);
      if (inhaltDatei.art === 'gesliced') { fertigePlatten += await geslicedAufnehmen(f, inhaltDatei.z); continue; }
      const gruppe = uid('g');
      W.arbeit = `${f.name} wird hochgeladen …`; if (W.tab === 'teile') inhalt();
      const datei = await hochladen(`drucke/teile/${gruppe}`, f);
      for (const [k, t] of inhaltDatei.teile.entries()) {
        const a = G.auswerten(t.tris);
        const id = uid('t');
        W.netze.set(`${id}|original`, t.tris);
        await put('teile', id, {
          name: t.name, datei, objekt: k, lage: 'original', masse: a.masse, volumen: Math.round(a.volumen), oberflaeche: Math.round(a.oberflaeche), huelle: a.huelle,
          grundflaeche: Math.round(a.grundflaeche), dreiecke: a.dreiecke, bild: await vorschauBild(t.tris, std.farbe),
          material: std.typ, farbe: std.farbe, farbName: farbName(std.farbe), anzahl: t.anzahl || 1, gedruckt: 0, angelegt: new Date().toISOString(),
        });
        neu++;
      }
    } catch (e) { toast(`${f.name}: ${errMsg(e)}`, true); }
  }
  W.arbeit = '';
  if (neu || fertigePlatten) toast([neu ? `${neu} ${neu === 1 ? 'Teil' : 'Teile'} aufgenommen` : '', fertigePlatten ? `${fertigePlatten} fertige ${fertigePlatten === 1 ? 'Platte' : 'Platten'} bei Platten` : ''].filter(Boolean).join(' · '));
  inhalt();
}
/* Gesliced 3MF: Plattendaten (Zeit, Gewicht, Filamente) übernehmen */
async function geslicedAufnehmen(f, z) {
  const dec = new TextDecoder(); const txt = async (n) => (z[n] ? dec.decode(await G.zipLesen(f, z[n])) : '');
  const doc = new DOMParser().parseFromString(await txt('Metadata/slice_info.config') || '<config/>', 'application/xml');
  const gefunden = [];
  for (const pl of doc.querySelectorAll('plate')) {
    const md = (k) => pl.querySelector(`:scope > metadata[key="${k}"]`)?.getAttribute('value');
    const nr = Number(md('index')) || gefunden.length + 1;
    const filamente = [...pl.querySelectorAll(':scope > filament')].map((x) => ({ typ: x.getAttribute('type') || '', farbe: (x.getAttribute('color') || '').slice(0, 7).toUpperCase(), gramm: Number(x.getAttribute('used_g')) || 0 })).filter((x) => x.gramm > 0);
    const objekte = [...pl.querySelectorAll(':scope > object')].filter((o) => o.getAttribute('skipped') !== 'true').map((o) => o.getAttribute('name')).filter(Boolean);
    gefunden.push({ nr, zeit: Number(md('prediction')) || 0, gramm: Number(md('weight')) || filamente.reduce((n, x) => n + x.gramm, 0), filamente, objekte });
  }
  if (!gefunden.length) gefunden.push({ nr: 1, zeit: 0, gramm: 0, filamente: [], objekte: [] });
  const datei = await hochladen(`drucke/${uid('g')}`, f);
  let nr = Math.max(0, ...platten().map((p) => p.nr || 0));
  for (const p of gefunden) {
    let bild = '';
    const png = z[`Metadata/plate_${p.nr}.png`] || z[`Metadata/plate_${p.nr}_small.png`];
    if (png) { try { const bmp = await createImageBitmap(new Blob([await G.zipLesen(f, png)], { type: 'image/png' })); const c = document.createElement('canvas'); const s = 220 / Math.max(bmp.width, bmp.height); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s); c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bild = c.toDataURL('image/webp', 0.82); } catch {} }
    const fil = p.filamente[0] || {};
    const vorschlag = druckerMit(fil.typ || 'PLA', fil.farbe)[0] || '';
    await put('drucke', uid('d'), {
      quelle: '3mf', nr: ++nr, name: f.name.replace(/\.(gcode\.)?3mf$/i, '') + (gefunden.length > 1 ? ` · Platte ${p.nr}` : ''), datei, platte: p.nr, plattenGesamt: gefunden.length,
      zeit: p.zeit, gramm: p.gramm, filamente: p.filamente, objekte: p.objekte, bild, material: matTyp(fil.typ), farbe: fil.farbe || '', drucker: vorschlag, status: 'wartend', angelegt: new Date().toISOString(),
    });
  }
  return gefunden.length;
}

/* ---------- Teil bearbeiten ---------- */
function teilDialog(id) {
  const t = S.teile.find((x) => x.id === id); if (!t) return;
  const fa = farbAuswahl();
  const g1 = gewicht(t);
  $('wkBox').innerHTML = `<div class="dlg-head"><div class="ttl"><h2>${esc(t.name)}</h2><p>${esc(t.datei?.name || '')}</p></div><button class="icon-btn" data-wd="zu" aria-label="Schließen">${I.ICON.x}</button></div>
  <div class="dlg-body"><div class="wk-teil">
    <div class="wk-teil-bild">${t.bild ? `<img src="${esc(t.bild)}" alt="">` : ''}
      <dl class="wk-werte">
        <dt>Maße</dt><dd>${mm(t.masse)}</dd>
        <dt>Volumen</dt><dd>${zahl((t.volumen || 0) / 1000, 1)} cm³</dd>
        <dt>Grundfläche</dt><dd>${zahl((t.grundflaeche || 0) / 100, 1)} cm²</dd>
        <dt>Gewicht</dt><dd>≈ ${gr(g1)} pro Stück</dd>
        <dt>Dreiecke</dt><dd>${zahl(t.dreiecke)}</dd>
      </dl>
      <p class="note">Gewicht geschätzt für 2 Wände und 15 % Füllung. Genau rechnet erst der Slicer.</p>
    </div>
    <form class="form" id="wkTeilForm">
      <label class="fld full">Name<input name="name" value="${esc(t.name)}" required></label>
      <div class="fld full"><span>Material und Farbe</span>
        <div class="wk-farben">${fa.length ? fa.map((f) => `<button type="button" class="wk-fb ${matTyp(t.material) === f.typ && t.farbe && farbAbstand(t.farbe, f.farbe) < 40 ? 'an' : ''}" data-fb="${f.typ}|${f.farbe}" title="${esc(f.name || '')}"><i style="background:${esc(f.farbe)}"></i>${f.typ} ${esc(farbName(f.farbe))}</button>`).join('') : '<span class="note">Sobald die Brücke den Filamentmanager meldet, stehen hier deine Spulen zur Auswahl.</span>'}</div>
        <div class="wk-farbe-frei"><select name="material">${MATERIALIEN.map((m) => `<option ${matTyp(t.material) === m ? 'selected' : ''}>${m}</option>`).join('')}</select><input type="color" name="farbe" value="${esc(t.farbe || '#1B1D20')}" aria-label="Farbe"></div>
      </div>
      <label class="fld">Stückzahl<input name="anzahl" type="number" min="1" max="999" value="${Number(t.anzahl) || 1}"></label>
      <label class="fld">Schon gedruckt<input name="gedruckt" type="number" min="0" max="999" value="${Number(t.gedruckt) || 0}"></label>
      <label class="fld full">Lage auf der Platte<select name="lage"><option value="original" ${t.lage !== 'flach' ? 'selected' : ''}>Wie in der Datei</option><option value="flach" ${t.lage === 'flach' ? 'selected' : ''}>Auf die größte Fläche legen</option></select></label>
      <label class="fld full">Auftrag<select name="auftragId"><option value="">– kein Auftrag –</option>${offeneAuftraege().map((a) => `<option value="${esc(a.id)}" ${a.id === t.auftragId ? 'selected' : ''}>${esc(auftragName(a.id))}${a.kundennr ? ` (${esc(a.kundennr)})` : ''}</option>`).join('')}${t.auftragId && !offeneAuftraege().some((a) => a.id === t.auftragId) ? `<option value="${esc(t.auftragId)}" selected>${esc(auftragName(t.auftragId) || 'Auftrag')}</option>` : ''}</select></label>
      <label class="fld full">Notiz<textarea name="notiz" rows="2" placeholder="z. B. Stützen nötig, matte Seite oben">${esc(t.notiz || '')}</textarea></label>
      <div class="full actions" style="justify-content:space-between"><span class="actions"><button type="button" class="btn danger" data-wd="teilWeg">Löschen</button>${t.datei?.url ? `<a class="btn ghost" href="${esc(t.datei.url)}" download>Datei</a>` : ''}${t.auftragId ? `<button type="button" class="btn ghost" data-wd="auftrag">Zum Auftrag</button>` : ''}</span><button class="btn">Speichern</button></div>
    </form></div></div>`;
  W.offen = { art: 'teil', id };
  I.openDialog($('wkDlg'));
}
async function teilSpeichern(f) {
  const t = S.teile.find((x) => x.id === W.offen.id); if (!t) return;
  const material = f.material.value, farbe = f.farbe.value.toUpperCase();
  const d = { name: f.name.value.trim() || t.name, material, farbe, farbName: farbName(farbe), anzahl: Math.max(1, Number(f.anzahl.value) || 1), gedruckt: Math.max(0, Number(f.gedruckt.value) || 0), auftragId: f.auftragId.value, notiz: f.notiz.value.trim(), lage: f.lage.value };
  merke('material', { typ: material, farbe });
  if (d.lage !== t.lage || farbe !== t.farbe) { // Grundriss und Vorschau neu berechnen
    try {
      const tris = await netz({ ...t, lage: d.lage });
      const a = G.auswerten(tris);
      Object.assign(d, { masse: a.masse, huelle: a.huelle, grundflaeche: Math.round(a.grundflaeche), bild: await vorschauBild(tris, farbe) });
    } catch (e) { toast(`Datei konnte nicht neu gelesen werden: ${errMsg(e)}`, true); delete d.lage; }
  }
  await patch('teile', t.id, d);
  $('wkDlg').close(); toast('Gespeichert');
}
/** Netz eines Teils in seiner Drucklage (zwischengespeichert). */
async function netz(t) {
  const lage = t.lage === 'flach' ? 'flach' : 'original';
  const key = `${t.id}|${lage}`; if (W.netze.has(key)) return W.netze.get(key);
  let roh = W.netze.get(`${t.id}|original`);
  if (!roh) {
    if (!t.datei?.url) throw new Error('Datei fehlt');
    const r = await fetch(t.datei.url); if (!r.ok) throw new Error(`Datei nicht erreichbar (${r.status})`);
    const inh = await G.dateiLesen(await r.blob(), t.datei.name);
    if (inh.art !== 'teile') throw new Error('Datei enthält kein Modell');
    roh = (inh.teile[t.objekt || 0] || inh.teile[0]).tris; W.netze.set(`${t.id}|original`, roh);
  }
  const tris = lage === 'flach' ? G.drehen(roh, G.flachLegen(roh)) : roh;
  W.netze.set(key, tris);
  return tris;
}

/* ===================== 2 Platten ===================== */
/** Verteilt offene Teile (oder die Auswahl) nach Material und Farbe auf Platten. Bestehende, noch geplante Platten derselben Sorte werden neu mitgepackt. */
async function planen(nurIds) {
  const alleTeile = teile().filter((t) => (!nurIds || nurIds.includes(t.id)) && offen(t) > 0 && t.huelle?.length);
  if (!alleTeile.length) { toast('Keine offenen Teile zum Verteilen.'); return; }
  const gruppen = new Map();
  for (const t of alleTeile) { const k = `${matTyp(t.material)}|${(t.farbe || '').toUpperCase()}`; if (!gruppen.has(k)) gruppen.set(k, []); gruppen.get(k).push(t); }
  let nr = Math.max(0, ...platten().map((p) => p.nr || 0)); let angelegt = 0, geaendert = 0; const zuGross = [];
  for (const [k, liste] of gruppen) {
    const [material, farbe] = k.split('|');
    const vorhanden = aktivePlatten().filter((p) => p.quelle === 'plan' && p.status === 'geplant' && p.material === material && (p.farbe || '').toUpperCase() === farbe);
    const drucker = vorhanden[0]?.drucker || druckerWaehlen(material, farbe);
    const [bw, bd] = druckerVon(drucker).bett;
    const stuecke = [];
    for (const p of vorhanden) for (const x of p.teile || []) stuecke.push({ teil: x.teil });
    for (const t of liste) for (let i = 0; i < offen(t); i++) stuecke.push({ teil: t.id });
    const info = (id) => S.teile.find((x) => x.id === id);
    const rechteck = new Map();
    const eingabe = stuecke.map((s, i) => {
      const t = info(s.teil); if (!rechteck.has(s.teil)) rechteck.set(s.teil, G.kleinstesRechteck(t.huelle));
      const r = rechteck.get(s.teil); return { id: i, w: r.w, d: r.d };
    });
    const ergebnis = G.packen(eingabe, bw - 2 * RAND, bd - 2 * RAND, ABSTAND);
    const neuePlatten = [];
    for (const liegend of ergebnis) {
      const belegung = [];
      for (const s of liegend) {
        const st = stuecke[s.id]; const r = rechteck.get(st.teil);
        if (s.zuGross) { zuGross.push(info(st.teil).name); continue; }
        belegung.push({ teil: st.teil, winkel: Math.round((r.winkel + (s.gedreht ? 90 : 0)) * 100) / 100, x: Math.round((s.x + RAND - ABSTAND / 2) * 10) / 10, y: Math.round((s.y + RAND - ABSTAND / 2) * 10) / 10 });
      }
      if (belegung.length) neuePlatten.push(zentrieren(belegung, bw, bd));
    }
    for (const [i, belegung] of neuePlatten.entries()) {
      const gramm = belegung.reduce((n, b) => n + gewicht(info(b.teil)), 0);
      const auftraege = [...new Set(belegung.map((b) => info(b.teil).auftragId).filter(Boolean))];
      const basis = { quelle: 'plan', material, farbe, farbName: farbName(farbe), drucker, bett: [bw, bd], teile: belegung, gramm: Math.round(gramm * 10) / 10, auftraege, status: 'geplant' };
      if (vorhanden[i]) { const p = vorhanden[i]; await put('drucke', p.id, { ...p, ...basis, id: undefined, name: plattenName(p.nr, material, farbe), geaendert: new Date().toISOString() }); geaendert++; }
      else { nr++; await put('drucke', uid('d'), { ...basis, nr, name: plattenName(nr, material, farbe), angelegt: new Date().toISOString() }); angelegt++; }
    }
    for (const p of vorhanden.slice(neuePlatten.length)) await remove('drucke', p.id);
  }
  W.auswahl.clear();
  if (zuGross.length) toast(`Zu groß für die Platte: ${[...new Set(zuGross)].join(', ')}`, true);
  else toast(`${angelegt ? `${angelegt} neue ${angelegt === 1 ? 'Platte' : 'Platten'}` : ''}${angelegt && geaendert ? ', ' : ''}${geaendert ? `${geaendert} neu angeordnet` : ''}`);
  W.tab = 'platten'; render();
}
/** Belegung als Block in die Plattenmitte schieben (Bambu und Orca drucken in der Mitte am saubersten). */
function zentrieren(belegung, bw, bd) {
  const polys = belegungPolygone({ teile: belegung }); if (!polys.length) return belegung;
  const xs = polys.flatMap((q) => q.punkte.map((p) => p[0])), ys = polys.flatMap((q) => q.punkte.map((p) => p[1]));
  const dx = (bw - (Math.max(...xs) - Math.min(...xs))) / 2 - Math.min(...xs), dy = (bd - (Math.max(...ys) - Math.min(...ys))) / 2 - Math.min(...ys);
  for (const b of belegung) { b.x = Math.round((b.x + dx) * 10) / 10; b.y = Math.round((b.y + dy) * 10) / 10; }
  return belegung;
}
const plattenName = (nr, material, farbe) => `Platte ${nr} · ${material} ${farbName(farbe)}`;
function druckerWaehlen(material, farbe) {
  const passend = druckerMit(material, farbe);
  const kandidaten = passend.length ? passend : DRUCKER.filter((d) => d.id.startsWith('Drucker')).map((d) => d.id);
  const last = (id) => aktivePlatten().filter((p) => p.drucker === id).length + ((W.live.drucker || []).find((d) => d.id === id)?.zustand === 'druckt' ? 1 : 0);
  return [...kandidaten].sort((a, b) => last(a) - last(b))[0] || 'Drucker 1.0';
}
/** Lage aller Stücke einer Platte als Polygone in Plattenkoordinaten. */
function belegungPolygone(p) {
  return (p.teile || []).map((b, i) => {
    const t = S.teile.find((x) => x.id === b.teil); if (!t?.huelle?.length) return null;
    const h = G.huelleSetzen(t.huelle, b.winkel || 0, b.x, b.y);
    return { i, t, b, punkte: h.punkte, dx: h.dx, dy: h.dy };
  }).filter(Boolean);
}
function plattenSvg(p, gross = false) {
  const [bw, bd] = p.bett || druckerVon(p.drucker).bett; const polys = belegungPolygone(p);
  const konflikt = new Set();
  for (let a = 0; a < polys.length; a++) {
    const pa = polys[a].punkte; if (pa.some(([x, y]) => x < 0 || y < 0 || x > bw || y > bd)) konflikt.add(a);
    for (let b = a + 1; b < polys.length; b++) if (G.ueberlappen(pa, polys[b].punkte)) { konflikt.add(a); konflikt.add(b); }
  }
  const raster = []; for (let v = 50; v < Math.max(bw, bd); v += 50) { if (v < bw) raster.push(`<line x1="${v}" y1="0" x2="${v}" y2="${bd}"/>`); if (v < bd) raster.push(`<line x1="0" y1="${v}" x2="${bw}" y2="${v}"/>`); }
  const nummern = new Map(); let n = 0; for (const q of polys) if (!nummern.has(q.t.id)) nummern.set(q.t.id, ++n);
  return `<svg class="wk-bett${gross ? ' gross' : ''}" viewBox="-2 -2 ${bw + 4} ${bd + 4}" role="img" aria-label="${esc(p.name || 'Platte')}">
    <rect x="0" y="0" width="${bw}" height="${bd}" rx="3" class="flaeche"/><g class="raster">${raster.join('')}</g>
    <g transform="translate(0 ${bd}) scale(1 -1)">${polys.map((q, k) => `<polygon data-st="${q.i}" points="${q.punkte.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')}" fill="${esc(q.t.farbe || p.farbe || '#9AA0A6')}" class="${konflikt.has(k) ? 'konflikt' : ''}"/>`).join('')}</g>
    ${polys.map((q) => { const cx = q.punkte.reduce((s, v) => s + v[0], 0) / q.punkte.length, cy = q.punkte.reduce((s, v) => s + v[1], 0) / q.punkte.length; return `<text x="${cx.toFixed(1)}" y="${(bd - cy).toFixed(1)}" class="${G.hexRgb(q.t.farbe || '#888').reduce((s, c) => s + c, 0) < 380 ? 'hell' : ''}">${nummern.get(q.t.id)}</text>`; }).join('')}
  </svg>`;
}
function renderPlatten(box) {
  const aktiv = aktivePlatten(); const erledigt = platten().filter((p) => ['fertig', 'abgebrochen'].includes(p.status)).slice(-12).reverse();
  const nOffen = teile().filter((t) => offen(t) > 0).length;
  const karte = (p) => {
    const teileListe = [...new Map((p.teile || []).map((b) => [b.teil, S.teile.find((x) => x.id === b.teil)])).values()].filter(Boolean);
    const zaehl = (id) => (p.teile || []).filter((b) => b.teil === id).length;
    const druckerOpt = DRUCKER.map((d) => `<option ${d.id === p.drucker ? 'selected' : ''}>${esc(d.id)}</option>`).join('');
    const passt = p.drucker && (W.live.drucker || []).find((d) => d.id === p.drucker);
    const geladen = passt && (passt.ams || []).some((s) => matTyp(s.typ) === matTyp(p.material) && (!p.farbe || !s.farbe || farbAbstand(s.farbe, p.farbe) < 70));
    const st = { geplant: ['geplant', ''], wartend: ['bereit zum Drucken', 'cy'], druckt: ['druckt', 'ok'] }[p.status] || [p.status, ''];
    return `<article class="wk-platte" data-platte="${esc(p.id)}">
      <div class="wk-platte-bild" data-wp="oeffnen">${p.quelle === '3mf' ? (p.bild ? `<img src="${esc(p.bild)}" alt="">` : '<span class="note">gesliced</span>') : plattenSvg(p)}</div>
      <div class="wk-platte-text">
        <h3>${esc(p.name || 'Platte')}<span class="chip ${st[1]}">${esc(st[0])}</span></h3>
        <p class="num">${p.quelle === '3mf' ? `${dauer(p.zeit)} · ${gr(p.gramm)}` : `${(p.teile || []).length} Stück · ≈ ${gr(p.gramm)}`}${p.auftraege?.length ? ` · ${p.auftraege.map((a) => esc(auftragName(a))).filter(Boolean).join(', ')}` : ''}</p>
        ${p.quelle === 'plan' ? `<ol class="wk-legende">${teileListe.map((t, i) => `<li><i>${i + 1}</i>${esc(t.name)}${zaehl(t.id) > 1 ? ` <b>× ${zaehl(t.id)}</b>` : ''}</li>`).join('')}</ol>` : (p.objekte?.length ? `<p class="note">${esc(p.objekte.slice(0, 6).join(', '))}${p.objekte.length > 6 ? ' …' : ''}</p>` : '')}
        <div class="wk-platte-fuss">
          <select data-wpd="${esc(p.id)}" aria-label="Drucker" ${p.status === 'druckt' ? 'disabled' : ''}><option value="">Drucker wählen</option>${druckerOpt}</select>
          ${p.drucker && passt && !geladen && p.status !== 'druckt' ? `<span class="warn-t">${esc(p.material)} ${esc(farbName(p.farbe))} nicht im AMS</span>` : ''}
          <span class="actions">
            ${p.quelle === 'plan' ? `<button class="btn ${p.status === 'geplant' ? '' : 'ghost'} sm" data-wp="3mf">3MF</button>` : p.datei?.url ? `<a class="btn ghost sm" href="${esc(p.datei.url)}" download>Datei</a>` : ''}
            ${p.status === 'druckt' ? `<button class="btn sm" data-wp="fertig">Fertig</button><button class="btn ghost sm" data-wp="abbruch">Abgebrochen</button>` : `<button class="btn ghost sm" data-wp="start">Gestartet</button>`}
            ${p.status !== 'druckt' ? `<button class="icon-btn" data-wp="weg" aria-label="Platte löschen" title="Platte löschen">${I.ICON.x}</button>` : ''}
          </span>
        </div>
      </div>
    </article>`;
  };
  box.innerHTML = `
    <div class="wk-leiste"><p class="wk-hinweis">${nOffen ? `${nOffen} ${nOffen === 1 ? 'Teil wartet' : 'Teile warten'} auf eine Platte.` : 'Alle Teile sind eingeplant.'} Platten werden nach Material und Farbe getrennt und dicht angeordnet.</p>
      <button class="btn sm" data-wa="planen" ${nOffen ? '' : 'disabled'}>Offene Teile verteilen</button></div>
    ${aktiv.length ? `<div class="wk-platten">${aktiv.map(karte).join('')}</div>` : '<p class="empty">Keine Platten geplant. Lege Teile an und verteile sie, oder zieh eine geslicete 3MF bei Teile hinein.</p>'}
    <p class="wk-hinweis klein">3MF laden, in Bambu Studio oder Orca öffnen, slicen und drucken. Der Name bleibt gleich, so erkennt die Werkstatt den Druck am Drucker automatisch.</p>
    ${erledigt.length ? `<h2 class="wk-h2">Zuletzt erledigt</h2><div class="wk-erledigt">${erledigt.map((p) => `<div class="wk-tr klein"><span>${esc(p.name || 'Platte')}</span><span>${esc(p.drucker || '')}</span><span class="${p.status === 'fertig' ? 'ok-t' : 'warn-t'}">${p.status === 'fertig' ? 'fertig' : 'abgebrochen'} ${I.dmyhm(p.fertig || p.beendet || '')}</span><span class="note">${abzugText(p)}</span><button class="btn ghost sm" data-wpe="${esc(p.id)}">Nochmal</button></div>`).join('')}</div>` : ''}`;
}
function abzugText(p) {
  const a = p.abzug || []; if (!a.length) return '';
  return a.map((x) => (x.stand === 'erledigt' ? x.text || `−${gr(x.gramm)}` : x.stand === 'bambu' ? 'von Bambu abgezogen' : x.stand === 'fehler' ? `Abzug: ${x.text || 'fehlgeschlagen'}` : `${x.text || `−${gr(x.gramm)}`} (wird übertragen …)`)).map(esc).join(' · ');
}
async function dreiMfLaden(p) {
  W.arbeit = 'Druckplatte wird gebaut …'; toast('3MF wird gebaut …');
  try {
    const ids = [...new Set((p.teile || []).map((b) => b.teil))];
    const objekte = []; const index = new Map();
    for (const id of ids) { const t = S.teile.find((x) => x.id === id); if (!t) continue; index.set(id, objekte.length); objekte.push({ name: t.name, tris: await netz(t), farbe: t.farbe || p.farbe, material: matTyp(t.material) }); }
    const instanzen = belegungPolygone(p).map((q) => { const [tx, ty] = G.mitteNach(q.t.masse[0], q.t.masse[1], q.b.winkel || 0, q.dx, q.dy); return { objekt: index.get(q.t.id), tx, ty, winkel: q.b.winkel || 0 }; });
    const u8 = await G.dreiMfSchreiben(objekte, instanzen, { titel: p.name });
    const name = `LF ${String(p.name || 'Platte').replace(/[·/\\:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()}.3mf`;
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([u8], { type: 'model/3mf' })); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    if (p.status === 'geplant') await patch('drucke', p.id, { status: 'wartend', dateiname: name, exportiert: new Date().toISOString() });
    else await patch('drucke', p.id, { dateiname: name });
    toast(`${name} geladen. In Bambu Studio oder Orca öffnen und slicen.`);
  } catch (e) { toast(`3MF: ${errMsg(e)}`, true); } finally { W.arbeit = ''; }
}
/* Platte groß: verschieben per Ziehen, Teile entfernen */
function plattenDialog(id) {
  const p = S.drucke.find((x) => x.id === id); if (!p) return;
  W.offen = { art: 'platte', id, entwurf: JSON.parse(JSON.stringify(p.teile || [])) };
  plattenDialogZeichnen(); I.openDialog($('wkDlg'));
}
function plattenDialogZeichnen() {
  const p = S.drucke.find((x) => x.id === W.offen.id); if (!p) return;
  const entwurf = { ...p, teile: W.offen.entwurf };
  const liste = belegungPolygone(entwurf);
  $('wkBox').innerHTML = `<div class="dlg-head"><div class="ttl"><h2>${esc(p.name)}</h2><p>${esc(p.drucker || 'kein Drucker')} · ${esc((p.bett || druckerVon(p.drucker).bett).join(' × '))} mm</p></div><button class="icon-btn" data-wd="zu" aria-label="Schließen">${I.ICON.x}</button></div>
  <div class="dlg-body"><div class="wk-editor">
    <div class="wk-editor-bett" id="wkEditBett">${p.quelle === 'plan' ? plattenSvg(entwurf, true) : p.bild ? `<img src="${esc(p.bild)}" alt="">` : ''}</div>
    <div class="wk-editor-liste">
      ${p.quelle === 'plan' ? `<p class="note">Teile mit der Maus oder dem Finger verschieben. Rot heißt: überlappt oder ragt über den Rand.</p>
      <ul>${liste.map((q) => `<li><i class="wk-farbe" style="background:${esc(q.t.farbe)}"></i><span>${esc(q.t.name)}</span><small class="num">${zahl(q.b.x)} / ${zahl(q.b.y)} · ${zahl(q.b.winkel)}°</small><button class="icon-btn" data-wst="${q.i}" aria-label="Von der Platte nehmen" title="Von der Platte nehmen">${I.ICON.x}</button></li>`).join('')}</ul>
      <div class="actions"><button class="btn ghost sm" data-wd="neuAnordnen">Neu anordnen</button><button class="btn sm" data-wd="plattenSpeichern">Speichern</button></div>`
      : `<p>${dauer(p.zeit)} · ${gr(p.gramm)}</p>${(p.filamente || []).map((f) => `<p><i class="wk-farbe" style="background:${esc(f.farbe)}"></i>${esc(f.typ)} ${gr(f.gramm)}</p>`).join('')}<p class="note">${esc((p.objekte || []).join(', '))}</p>`}
      ${p.abzug?.length ? `<p class="note">${abzugText(p)}</p>` : ''}
    </div></div></div>`;
  if (p.quelle === 'plan') ziehenAktivieren(entwurf);
}
function ziehenAktivieren(entwurf) {
  const svg = document.querySelector('#wkEditBett svg'); if (!svg) return;
  const tiefe = (entwurf.bett || druckerVon(entwurf.drucker).bett)[1];
  const punkt = (ev) => { const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY; const q = pt.matrixTransform(svg.getScreenCTM().inverse()); return [q.x, tiefe - q.y]; };
  let zug = null;
  svg.addEventListener('pointerdown', (ev) => {
    const pg = ev.target.closest('[data-st]'); if (!pg) return;
    const i = Number(pg.dataset.st); const b = W.offen.entwurf[i];
    zug = { i, pg, start: punkt(ev), x: b.x, y: b.y }; svg.setPointerCapture(ev.pointerId); pg.classList.add('zieht'); ev.preventDefault();
  });
  svg.addEventListener('pointermove', (ev) => {
    if (!zug) return;
    const [x, y] = punkt(ev); const b = W.offen.entwurf[zug.i];
    b.x = Math.round((zug.x + x - zug.start[0]) * 2) / 2; b.y = Math.round((zug.y + y - zug.start[1]) * 2) / 2;
    const q = belegungPolygone({ ...entwurf, teile: W.offen.entwurf }).find((v) => v.i === zug.i);
    if (q) zug.pg.setAttribute('points', q.punkte.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' '));
  });
  const los = () => { if (!zug) return; zug = null; plattenDialogZeichnen(); };
  svg.addEventListener('pointerup', los); svg.addEventListener('pointercancel', los);
}
async function plattenSpeichern() {
  const p = S.drucke.find((x) => x.id === W.offen.id); if (!p) return;
  const t = W.offen.entwurf; const gramm = t.reduce((n, b) => n + gewicht(S.teile.find((x) => x.id === b.teil) || {}), 0);
  if (!t.length) { await remove('drucke', p.id); $('wkDlg').close(); toast('Platte war leer und wurde gelöscht'); return; }
  await patch('drucke', p.id, { teile: t, gramm: Math.round(gramm * 10) / 10, status: p.status === 'wartend' ? 'geplant' : p.status, geaendert: new Date().toISOString() });
  $('wkDlg').close(); toast(p.status === 'wartend' ? 'Gespeichert. Bitte die 3MF neu laden.' : 'Gespeichert');
}
function neuAnordnen() {
  const p = S.drucke.find((x) => x.id === W.offen.id); if (!p) return;
  const [bw, bd] = p.bett || druckerVon(p.drucker).bett;
  const rechteck = new Map();
  const eingabe = W.offen.entwurf.map((b, i) => { const t = S.teile.find((x) => x.id === b.teil); if (!rechteck.has(b.teil)) rechteck.set(b.teil, G.kleinstesRechteck(t.huelle)); const r = rechteck.get(b.teil); return { id: i, w: r.w, d: r.d }; });
  const erg = G.packen(eingabe, bw - 2 * RAND, bd - 2 * RAND, ABSTAND);
  if (erg.length > 1) toast('Passt nicht mehr auf eine Platte. Nimm ein Teil herunter oder nutze „Offene Teile verteilen“.', true);
  for (const s of erg[0]) { const b = W.offen.entwurf[s.id]; const r = rechteck.get(b.teil); Object.assign(b, { winkel: Math.round((r.winkel + (s.gedreht ? 90 : 0)) * 100) / 100, x: Math.round((s.x + RAND - ABSTAND / 2) * 10) / 10, y: Math.round((s.y + RAND - ABSTAND / 2) * 10) / 10 }); }
  zentrieren(W.offen.entwurf.filter((b, i) => erg[0].some((s) => s.id === i)), bw, bd);
  plattenDialogZeichnen();
}

/* ---------- Druck starten / beenden ---------- */
async function gestartet(p) {
  if (!p.drucker) { toast('Bitte zuerst einen Drucker wählen.', true); return; }
  if (aktivePlatten().some((x) => x.status === 'druckt' && x.drucker === p.drucker && x.id !== p.id)) { toast(`${p.drucker} druckt laut Werkstatt schon. Erst dort „Fertig“ melden.`, true); return; }
  await patch('drucke', p.id, { status: 'druckt', gestartet: new Date().toISOString() });
}
function fertigDialog(p) {
  const kandidaten = spulen().filter((s) => !s.leer && matTyp(s.typ) === matTyp(p.material || p.filamente?.[0]?.typ || 'PLA'))
    .sort((a, b) => (b.drucker === p.drucker) - (a.drucker === p.drucker) || farbAbstand(a.farbe, p.farbe || p.filamente?.[0]?.farbe) - farbAbstand(b.farbe, p.farbe || p.filamente?.[0]?.farbe));
  W.offen = { art: 'fertig', id: p.id };
  $('wkBox').innerHTML = `<div class="dlg-head"><div class="ttl"><h2>Fertig: ${esc(p.name)}</h2><p>${esc(p.drucker || '')}</p></div><button class="icon-btn" data-wd="zu" aria-label="Schließen">${I.ICON.x}</button></div>
  <div class="dlg-body"><form class="form" id="wkFertigForm">
    ${W.live.filament?.verbunden ? `<label class="fld full">Von welcher Spule abziehen?<select name="spule"><option value="">Nichts abziehen</option>${kandidaten.map((s, i) => `<option value="${esc(s.id)}" ${i === 0 ? 'selected' : ''}>${esc([s.typ, s.name, farbName(s.farbe)].filter(Boolean).join(' · '))} · ${s.rest != null ? gr(s.rest) : '?'}${s.drucker ? ` · ${esc(s.drucker)} ${esc(s.slot)}` : ' · Regal'}</option>`).join('')}</select></label>
    <label class="fld">Gramm<input name="gramm" inputmode="decimal" value="${esc(String(Math.round((p.gramm || 0) * 10) / 10).replace('.', ','))}"></label>
    <p class="note full">Wird direkt im Bambu-Filamentmanager abgezogen.</p>`
    : '<p class="note full">Das Bambu-Konto ist nicht verbunden (Werkstatt → Filament), daher wird nichts abgezogen.</p>'}
    <div class="full actions" style="justify-content:flex-end"><button class="btn">Als fertig melden</button></div>
  </form></div>`;
  I.openDialog($('wkDlg'));
}
async function fertigSpeichern(f) {
  const p = S.drucke.find((x) => x.id === W.offen.id); if (!p) return;
  const d = { status: 'fertig', fertig: new Date().toISOString() };
  const spule = f.spule?.value; const gramm = I.parseNum(f.gramm?.value || '') || 0;
  if (spule && gramm > 0) {
    try {
      const r = await api('/api/intern/werkstatt', { aktion: 'abzug', jobId: p.id, drucker: p.drucker, posten: [{ spule, gramm }] });
      d.abzug = r.abzug || [];
      const x = d.abzug[0]; if (x) toast(x.stand === 'fehler' ? `Abzug: ${x.text}` : x.text, x.stand === 'fehler');
    } catch (e) { toast(`Abzug: ${errMsg(e)}`, true); }
  }
  await patch('drucke', p.id, d);
  $('wkDlg').close(); if (!d.abzug) toast('Als fertig gemeldet');
}
/* Fertige Platten auf die Teile anrechnen (einmalig je Platte) */
let zaehltGerade = false;
async function fertigeAnrechnen() {
  if (zaehltGerade) return; zaehltGerade = true;
  try {
    for (const p of platten().filter((x) => x.status === 'fertig' && x.quelle === 'plan' && !x.gezaehlt)) {
      const anzahl = new Map(); for (const b of p.teile || []) anzahl.set(b.teil, (anzahl.get(b.teil) || 0) + 1);
      await patch('drucke', p.id, { gezaehlt: true });
      for (const [id, n] of anzahl) { const t = S.teile.find((x) => x.id === id); if (t) await patch('teile', id, { gedruckt: (Number(t.gedruckt) || 0) + n }); }
    }
  } catch (e) { console.warn('Anrechnen', e); } finally { zaehltGerade = false; }
}

/* ===================== 3 Drucker ===================== */
const ZUSTAND = { frei: 'bereit', vorbereitung: 'startet', druckt: 'druckt', pause: 'pausiert', fertig: 'fertig', fehler: 'Fehler', offline: 'offline' };
function renderDrucker(box) {
  const live = W.live; const ids = [...new Set([...DRUCKER.map((d) => d.id), ...(live.drucker || []).map((d) => d.id)])];
  const verbunden = live.zeit && Date.now() - new Date(live.zeit).getTime() < 120000;
  box.innerHTML = `${verbunden ? '' : `<p class="wk-hinweis">${live.zeit ? `Druckerbrücke zuletzt ${uhr(live.zeit)} gemeldet.` : 'Keine Verbindung zur Druckerbrücke.'}</p>`}
  <div class="wk-drucker">${ids.map((id) => {
    const L = (live.drucker || []).find((d) => d.id === id); const zs = L ? L.zustand : 'offline';
    const lauf = aktivePlatten().find((p) => p.status === 'druckt' && p.drucker === id);
    const bild = W.bilder[id];
    const pct = L?.fortschritt ?? null;
    return `<article class="wk-dr ${zs}">
      <header><h3>${esc(id)}</h3><span class="wk-zs">${esc(ZUSTAND[zs] || zs)}</span></header>
      ${bild ? `<div class="wk-cam"><img src="${bild.src}" alt="Kamera ${esc(id)}"><small>${esc(uhr(bild.zeit))}</small></div>` : ''}
      ${['druckt', 'pause', 'vorbereitung'].includes(zs) || lauf ? `<div class="wk-lauf"><b>${esc(lauf?.name || L?.datei || 'Druck')}</b>
        <div class="wk-balken"><i style="width:${Math.max(0, Math.min(100, pct || 0))}%"></i></div>
        <small class="num">${pct != null ? `${Math.round(pct)} %` : ''}${L?.restMin != null ? ` · noch ${dauer(L.restMin * 60)}` : ''}${L?.schicht != null && L?.schichten ? ` · Schicht ${L.schicht}/${L.schichten}` : ''}</small>
        ${lauf ? `<div class="actions"><button class="btn sm" data-wdf="${esc(lauf.id)}">Fertig</button><button class="btn ghost sm" data-wdx="${esc(lauf.id)}">Abgebrochen</button></div>` : ''}</div>` : ''}
      ${L?.fehler ? `<p class="warn-t">${esc(L.fehler)}</p>` : ''}
      ${L?.ams?.length ? `<ul class="wk-ams">${L.ams.map((s) => {
        const sp = spulen().find((x) => x.drucker === id && x.slot === s.slot);
        return `<li class="${s.aktiv ? 'an' : ''}"><i style="background:${esc(s.farbe || 'transparent')}"></i><span><b>${esc(s.slot)}</b> ${esc(s.typ || 'leer')}</span><small class="num">${sp?.rest != null ? gr(sp.rest) : s.rest != null && s.rest >= 0 ? `${s.rest} %` : ''}</small></li>`;
      }).join('')}</ul>` : ''}
      ${L && (L.duese != null || L.bett != null) && zs !== 'offline' ? `<footer class="num">Düse ${Math.round(L.duese || 0)} °C · Bett ${Math.round(L.bett || 0)} °C</footer>` : ''}
      ${zs === 'offline' && /snapmaker|u1/i.test(id) ? snapmakerHilfe(L) : ''}
    </article>`;
  }).join('')}</div>
  ${live.version ? `<p class="wk-hinweis klein">Druckerbrücke ${esc(live.version)}</p>` : ''}`;
}
const versionZahl = (v) => (/^\d+\.\d+\.\d+$/.test(v || '') ? v.split('.').map(Number).reduce((a, n, i) => a + n * [10000, 100, 1][i], 0) : 0);
/** Warum der Snapmaker offline ist, und Feld für seine IP-Adresse. */
function snapmakerHilfe(L) {
  const live = W.live; const su = live.suche || {};
  let grund;
  if (L?.fehler) grund = L.fehler;
  else if (versionZahl(live.version) < 20200) grund = `Deine Druckerbrücke (Version ${live.version || 'unbekannt'}) kennt den U1 noch nicht. Sie holt sich das Update stündlich selbst.`;
  else if (su.stand === 'sucht') grund = 'Die Druckerbrücke sucht den U1 gerade im Netz …';
  else if (su.stand === 'nicht_gefunden') grund = `${su.text}. Ist der U1 eingeschaltet und im selben Netz wie der Server?`;
  else grund = 'Noch nicht gefunden.';
  return `<div class="wk-u1">
    <p class="wk-hinweis klein">${esc(grund)}</p>
    <form id="wkU1Form" class="wk-u1-form"><label class="fld">IP-Adresse des U1<input name="url" inputmode="decimal" autocomplete="off" placeholder="z. B. 192.168.178.60" value="${esc(String(live.snapmakerUrl || '').replace(/^https?:\/\//, ''))}"></label><button class="btn sm">Übernehmen</button></form>
    <p class="wk-hinweis klein">Die IP steht am Touchscreen des U1 in den Netzwerk- bzw. WLAN-Einstellungen. Die Brücke übernimmt sie beim nächsten Melden.</p>
  </div>`;
}

/* ===================== Filament ===================== */
const brueckeNeu = () => /^\d+\.\d+\.\d+$/.test(W.live.version || '') && W.live.version.split('.').map(Number).reduce((a, n, i) => a + n * [10000, 100, 1][i], 0) >= 20100;
function lagerZeile() {
  const la = W.live.lagerAngelegt; const offen = W.live.offeneAuftraege || 0;
  if (la?.am) return `<p class="wk-hinweis klein">Dein CRM-Lager wurde übertragen: ${la.ok || 0} von ${la.anzahl} Spulen angelegt${la.fehler ? `, ${la.fehler} abgelehnt` : ''}${offen ? ` · ${offen} in Arbeit …` : ''}.</p>`;
  if (!brueckeNeu()) return '';
  return `<div class="wk-auswahl"><span>Deine Spulen aus dem alten CRM-Lager in den Bambu-Filamentmanager übertragen?</span><button class="btn sm" data-wa="lagerAnlegen">Lager in Bambu anlegen</button></div>`;
}
function renderFilament(box) {
  const f = W.live.filament; const alle = spulen();
  if (!f) { box.innerHTML = '<p class="empty">Verbindung zu Bambu wird geprüft …</p>'; return; }
  if (!f.verbunden) {
    box.innerHTML = `<form class="wk-anleitung" id="wkBambuForm" autocomplete="on">
      <h2>Mit dem Bambu-Konto verbinden</h2>
      <p>Dein Filament kommt aus dem Filamentmanager in Bambu Studio bzw. Bambu Handy. Einmal anmelden, danach lädt das CRM den Bestand selbst und zieht nach jedem Druck das Gewicht ab.</p>
      ${W.bambuCode ? `<p>Bambu hat einen Code an <b>${esc(W.bambuCode)}</b> geschickt. Bitte immer den aus der <b>neuesten</b> Mail nehmen.</p>
        <label class="fld">Code aus der Mail<input name="code" inputmode="numeric" autocomplete="one-time-code" required></label>`
      : `<label class="fld">E-Mail des Bambu-Kontos<input name="email" type="email" autocomplete="username" value="${esc(f?.email || '')}" required></label>
        <label class="fld">Passwort<input name="passwort" type="password" autocomplete="current-password" required></label>`}
      ${f?.fehler ? `<p class="warn-t">${esc(f.fehler)}</p>` : ''}
      <div class="actions"><button class="btn">${W.bambuCode ? 'Bestätigen' : 'Verbinden'}</button>${W.bambuCode ? '<button type="button" class="btn ghost" data-wa="bambuNeuerCode">Neuen Code senden</button><button type="button" class="btn ghost" data-wa="bambuZurueck">Zurück</button>' : ''}</div>
      <p class="note">Das Passwort geht nur an Bambu und wird nicht gespeichert. Gespeichert wird ein Zugangsschlüssel, den Bambu nach einigen Monaten ablaufen lässt; dann erscheint dieses Feld wieder.</p>
    </form>`;
    return;
  }
  const typen = [...new Set(alle.map((s) => matTyp(s.typ)))].sort();
  const list = alle.filter((s) => (W.filTyp === 'alle' || matTyp(s.typ) === W.filTyp) && (W.leere || (!s.leer && s.rest !== 0)));
  const gruppen = typen.filter((t) => W.filTyp === 'alle' || t === W.filTyp).map((t) => [t, list.filter((s) => matTyp(s.typ) === t)]).filter(([, l]) => l.length);
  const summe = (l) => l.reduce((n, s) => n + (Number(s.rest) || 0), 0);
  box.innerHTML = `
    <div class="wk-leiste"><div class="filters"><button data-wft="alle" aria-pressed="${W.filTyp === 'alle'}">Alle</button>${typen.map((t) => `<button data-wft="${t}" aria-pressed="${W.filTyp === t}">${t}</button>`).join('')}</div>
      <label class="wk-check"><input type="checkbox" id="wkLeere" ${W.leere ? 'checked' : ''}> leere zeigen</label>
      <span class="wk-hinweis klein">${f.ok ? `Verbunden mit ${esc(f.email || 'Bambu')} · Stand ${uhr(f.stand)}` : `Verbunden mit ${esc(f.email || 'Bambu')}, Abruf gerade gesperrt: ${esc(f.fehler || 'Fehler')}`}</span>
      <button class="btn ghost sm" data-wa="filamentJetzt">Aktualisieren</button><button class="btn ghost sm" data-wa="bambuTrennen">Trennen</button></div>
    ${lagerZeile()}
    ${gruppen.map(([t, l]) => `<h2 class="wk-h2">${t} <span>${l.length} ${l.length === 1 ? 'Spule' : 'Spulen'} · ${zahl(summe(l) / 1000, 1)} kg</span></h2>
      <div class="wk-tab wk-fil">${l.sort((a, b) => (b.imDrucker - a.imDrucker) || farbName(a.farbe).localeCompare(farbName(b.farbe), 'de')).map((s) => {
        const anteil = s.rest != null && s.gesamt ? Math.max(0, Math.min(100, s.rest / s.gesamt * 100)) : null;
        return `<div class="wk-tr"><span><i class="wk-farbe gross" style="background:${s.farben?.length > 1 ? `linear-gradient(135deg,${s.farben.slice(0, 2).map(esc).join(',')})` : esc(s.farbe || '#ccc')}"></i></span>
          <span class="wk-name"><b>${esc(s.name || s.typ)}</b><small>${esc([s.hersteller, farbName(s.farbe), s.notiz].filter(Boolean).join(' · '))}</small></span>
          <span>${s.imDrucker ? `${esc(s.drucker || 'Drucker')} ${esc(s.slot)}` : '<span class="note">Regal</span>'}</span>
          <span class="wk-rest num">${s.rest != null ? gr(s.rest) : '–'}${s.gesamt ? `<small> / ${gr(s.gesamt)}</small>` : ''}${anteil != null ? `<span class="wk-balken klein"><i style="width:${anteil}%" class="${anteil < 15 ? 'knapp' : ''}"></i></span>` : ''}</span></div>`;
      }).join('')}</div>`).join('') || `<p class="empty">${f.ok ? 'Keine Spulen im Bambu-Filamentmanager.' : brueckeNeu() ? 'Die Druckerbrücke holt den Bestand gleich ab …' : 'Das Konto ist verbunden. Bambu sperrt den Abruf vom Webserver; sobald die neue Druckerbrücke läuft, kommt der Bestand über dein Heimnetz. Du musst dich nicht neu anmelden.'}</p>`}`;
}

/* ===================== Live-Daten ===================== */
async function liveHolen() {
  try {
    const j = await apiGet('/api/intern/werkstatt');
    const fp = (f) => JSON.stringify([f?.verbunden, f?.ok, f?.fehler, f?.spulen || [], W.live.lagerAngelegt, W.live.offeneAuftraege]);
    const vorherFil = fp(W.live.filament);
    W.live = { zeit: j.zeit, drucker: j.drucker || [], filament: j.filament, version: j.version, lagerAngelegt: j.lagerAngelegt, offeneAuftraege: j.offeneAuftraege || 0, suche: j.suche || null, snapmakerUrl: j.snapmakerUrl || '' };
    if (W.tab === 'drucker') {
      await Promise.all(W.live.drucker.filter((d) => d.kamera && d.online).map(async (d) => {
        try { const b = await apiGet('/api/intern/werkstatt?kamera=' + encodeURIComponent(d.id)); if (b.bild) W.bilder[d.id] = { src: 'data:image/jpeg;base64,' + b.bild, zeit: b.zeit }; } catch {}
      }));
    }
    const dlgOffen = $('wkDlg')?.open; const ae = document.activeElement;
    const tippt = ae && $('v-werkstatt')?.contains(ae) && /INPUT|SELECT|TEXTAREA/.test(ae.tagName);
    if (!dlgOffen && !tippt && I.aktuelleAnsicht() === 'werkstatt' && (W.tab === 'drucker' || (W.tab === 'filament' && vorherFil !== fp(W.live.filament)))) inhalt();
  } catch { /* still */ }
}
function steuern() {
  const sichtbar = I.aktuelleAnsicht() === 'werkstatt' && !document.hidden;
  const takt = W.tab === 'drucker' ? 4000 : 20000;
  if (W.timer && W.takt === takt && sichtbar) return;
  clearInterval(W.timer); W.timer = null;
  if (sichtbar) { W.takt = takt; W.timer = setInterval(liveHolen, takt); }
}
document.addEventListener('visibilitychange', steuern);

/* ===================== Verlosung (TikTok: Idee aus den Kommentaren drucken und verlosen) ===================== */
const SEITE = 'https://www.layer-form.de';
const ABSENDER = 'LayerForm · Benjamin Ridel · Ludwig-Bechstein-Weg 25a · 22941 Bargteheide';
const VERPACKUNG = 0.3, FILAMENT_KG = 15; // € (wie im Kalkulator: PLA 15 € pro kg, 10 % Ausschuss)
const verlosungen = () => [...(S.verlosungen || [])].sort((a, b) => String(b.angelegt || '').localeCompare(String(a.angelegt || '')));
const euro = (v) => `${zahl(v, 2)} €`;
const verlKosten = (v) => (Number(v.gramm) || 0) / 1000 * FILAMENT_KG * 1.1 + VERPACKUNG + (Number(v.versand) || 0);
const neuerCode = () => { const z = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; const a = crypto.getRandomValues(new Uint8Array(8)); return [...a].map((n) => z[n % z.length]).join(''); };
const gewinnLink = (v) => `${SEITE}/gewinn/${v.code}`;
const dmText = (v) => `Glückwunsch, du hast ${v.titel ? `„${v.titel}“` : 'die Verlosung'} gewonnen! Trag hier bitte deine Versandadresse ein, dann schicke ich dir den Druck kostenlos zu: ${gewinnLink(v)}`;
function verlStand(v) {
  const a = v.auftragId ? S.kunden.find((x) => x.id === v.auftragId) : null;
  const p = v.platte ? S.drucke.find((x) => x.id === v.platte) : null;
  if (a && ['abgeschlossen'].includes(a.status)) return { text: 'versendet', cls: 'ok', schritt: 4, a, p, offen: false };
  if (a) return { text: 'Adresse da, bitte versenden', cls: 'cy', schritt: 3, a, p, offen: true };
  if (v.code) return { text: 'wartet auf Adresse', cls: '', schritt: 2, a, p, offen: true };
  if (p?.status === 'druckt') return { text: 'druckt', cls: 'ok', schritt: 1, a, p, offen: true };
  if (p?.status === 'fertig') return { text: 'gedruckt, Gewinner ziehen', cls: 'cy', schritt: 1, a, p, offen: true };
  return { text: p ? 'geplant' : 'Idee ausgewählt', cls: '', schritt: 0, a, p, offen: true };
}
function renderVerlosung(box) {
  const liste = verlosungen();
  const monat = new Date().toISOString().slice(0, 7);
  const imMonat = liste.filter((v) => String(v.angelegt || '').slice(0, 7) === monat);
  const kostenMonat = imMonat.reduce((n, v) => n + verlKosten(v), 0);
  const budget = Number(S.meta?.verlosung?.budget) || 30;
  const karte = (v) => {
    const st = verlStand(v);
    const live = v.live ? `<span class="chip ${st.p?.status === 'druckt' ? 'ok' : 'cy'}">${st.p?.status === 'druckt' ? 'live auf /live' : 'auf /live angekündigt'}</span>` : '';
    let schritt = '';
    if (st.schritt <= 1) schritt = `<div class="wk-verl-ziehen">
        <label class="fld">Kommentare im Video<input type="number" min="1" max="100000" data-vz="${esc(v.id)}" placeholder="z. B. 214"></label>
        <button class="btn ghost sm" data-wv="zahl">Zufallszahl</button><b class="wk-zufall" data-zufall="${esc(v.id)}"></b>
        <label class="fld">Gewinner auf TikTok<input data-vg="${esc(v.id)}" value="${esc(v.gewinner || '')}" placeholder="@name"></label>
        <button class="btn sm" data-wv="link">Gewinner-Link erzeugen</button></div>`;
    else if (st.schritt === 2) schritt = `<div class="wk-verl-link"><p>Schick ${v.gewinner ? `<b>${esc(v.gewinner)}</b>` : 'dem Gewinner'} diese Nachricht auf TikTok:</p>
        <blockquote>${esc(dmText(v))}</blockquote>
        <span class="actions"><button class="btn sm" data-wv="dm">Nachricht kopieren</button><button class="btn ghost sm" data-wv="neuLink">Anderer Gewinner</button></span></div>`;
    else if (st.schritt === 3) schritt = `<div class="wk-verl-link"><p><b>${esc(st.a.name || '')}</b>, ${esc(st.a.adresse || '')}</p>
        <span class="actions"><button class="btn sm" data-wv="etikett">Etikett drucken</button><button class="btn ghost sm" data-wv="auftrag">Zum Auftrag</button></span>
        <p class="note">Nach dem Versand im Auftrag auf „Versendet“ klicken und die Sendungsnummer in die Versand-Mail eintragen.</p></div>`;
    else schritt = `<p class="note">Versendet an ${esc(st.a?.name || '')}. <button class="linkbtn" data-wv="auftrag">Auftrag öffnen</button></p>`;
    return `<article class="wk-verl" data-verl="${esc(v.id)}">
      <div class="wk-verl-kopf"><div><h3>${esc(v.titel || 'Verlosung')}</h3><p class="note">${v.ideeVon ? `Idee von ${esc(v.ideeVon)} · ` : ''}${st.p ? esc(st.p.name || 'Platte') : 'keine Platte verknüpft'} · Kosten ≈ ${euro(verlKosten(v))}</p></div>
        <span class="actions"><span class="chip ${st.cls}">${esc(st.text)}</span>${live}<button class="btn ghost sm" data-wv="bearbeiten">Bearbeiten</button></span></div>
      ${schritt}
    </article>`;
  };
  box.innerHTML = `
    <div class="wk-leiste"><p class="wk-hinweis">Idee mit den meisten Likes auswählen, drucken, verlosen. Diesen Monat: ${imMonat.length} ${imMonat.length === 1 ? 'Verlosung' : 'Verlosungen'}, ≈ ${euro(kostenMonat)} von ${euro(budget)} Budget${kostenMonat > budget ? ' <b class="warn-t">Budget überschritten</b>' : ''}.</p>
      <a class="btn ghost sm" href="/live" target="_blank" rel="noopener">Live-Seite</a><button class="btn sm" data-wv="neu">Neue Verlosung</button></div>
    ${liste.length ? `<div class="wk-verls">${liste.map(karte).join('')}</div>` : '<p class="empty">Noch keine Verlosung. Wähl unter deinem letzten TikTok die Idee mit den meisten Likes aus und leg sie hier an. Die Teile dafür planst du wie immer unter Teile und Platten.</p>'}
    <p class="wk-hinweis klein">Ist eine Verlosung als live markiert, zeigt layer-form.de/live während des Drucks das Kamerabild ihrer Platte. Den Gewinner-Link öffnet nur, wer ihn von dir bekommt.</p>`;
}
function verlosungDialog(id) {
  const v = id ? S.verlosungen.find((x) => x.id === id) : { versand: 4, live: true };
  if (!v) return;
  const pl = platten().filter((p) => ['geplant', 'wartend', 'druckt'].includes(p.status) || p.id === v.platte).concat(platten().filter((p) => p.status === 'fertig' && p.id !== v.platte).slice(-8).reverse());
  const budget = Number(S.meta?.verlosung?.budget) || 30;
  $('wkBox').innerHTML = `<div class="dlg-head"><div class="ttl"><h2>${id ? esc(v.titel || 'Verlosung') : 'Neue Verlosung'}</h2><p>Idee aus den TikTok-Kommentaren</p></div><button class="icon-btn" data-wd="zu" aria-label="Schließen">${I.ICON.x}</button></div>
  <div class="dlg-body"><form class="form" id="wkVerlForm">
    <label class="fld full">Was wird gedruckt?<input name="titel" value="${esc(v.titel || '')}" required maxlength="80" placeholder="z. B. Kopfhörerhalter für den Schreibtisch"></label>
    <label class="fld">Idee von<input name="ideeVon" value="${esc(v.ideeVon || '')}" maxlength="40" placeholder="@name auf TikTok"></label>
    <label class="fld">Platte<select name="platte"><option value="">– später –</option>${pl.map((p) => `<option value="${esc(p.id)}" data-g="${Number(p.gramm) || 0}" ${p.id === v.platte ? 'selected' : ''}>${esc(p.name || 'Platte')} (${esc(p.status)})</option>`).join('')}</select></label>
    <label class="fld">Filament für den Gewinn<input name="gramm" type="number" min="0" max="2000" step="1" value="${esc(v.gramm ?? '')}" placeholder="g"></label>
    <label class="fld">Versandkosten<input name="versand" inputmode="decimal" value="${esc(String(v.versand ?? 4).replace('.', ','))}"></label>
    <label class="toggle full"><input type="checkbox" name="live" ${v.live ? 'checked' : ''}> Auf layer-form.de/live zeigen (Kamerabild nur während diese Platte druckt)</label>
    <label class="fld">Monatsbudget für alle Verlosungen<input name="budget" inputmode="decimal" value="${esc(String(budget).replace('.', ','))}"></label>
    <div class="full actions" style="justify-content:space-between">${id ? '<button type="button" class="btn danger" data-wd="verlWeg">Löschen</button>' : '<span></span>'}<button class="btn">${id ? 'Speichern' : 'Anlegen'}</button></div>
  </form></div>`;
  W.offen = { art: 'verlosung', id: id || '' };
  I.openDialog($('wkDlg'));
}
async function verlosungSpeichern(f) {
  const n = (x) => Number(String(x || '').replace(',', '.')) || 0;
  const d = { titel: f.titel.value.trim(), ideeVon: f.ideeVon.value.trim(), platte: f.platte.value, gramm: n(f.gramm.value), versand: n(f.versand.value), live: f.live.checked };
  if (!d.titel) { toast('Bitte eintragen, was gedruckt wird.', true); return; }
  const id = W.offen.id || uid('v');
  // nur eine Verlosung zur Zeit auf der Live-Seite
  if (d.live) for (const x of S.verlosungen.filter((y) => y.live && y.id !== id)) await patch('verlosungen', x.id, { live: false });
  if (W.offen.id) await patch('verlosungen', id, d);
  else await put('verlosungen', id, { ...d, status: 'offen', angelegt: new Date().toISOString() });
  const b = n(f.budget.value); if (b > 0 && b !== (Number(S.meta?.verlosung?.budget) || 30)) await put('meta', 'verlosung', { budget: b });
  const warNeu = !W.offen.id; $('wkDlg').close(); toast(warNeu ? 'Verlosung angelegt' : 'Gespeichert');
}
function etikettDrucken(a) {
  const q = a.anfrage || {};
  const zeilen = q.strasse ? [a.name, q.strasse, `${q.plz || ''} ${q.ort || ''}`.trim()] : [a.name, ...String(a.adresse || '').split(/,\s*/)];
  const w = window.open('', '_blank', 'width=520,height=420');
  if (!w) { toast('Bitte Pop-ups für das Etikett erlauben.', true); return; }
  w.document.write(`<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>Etikett ${esc(a.name || '')}</title><style>
    @page{size:100mm 62mm;margin:0}body{margin:0;font-family:Arial,Helvetica,sans-serif}
    .e{width:100mm;height:62mm;box-sizing:border-box;padding:5mm 6mm;display:flex;flex-direction:column;justify-content:space-between}
    .a{font-size:7pt;color:#333;border-bottom:.3mm solid #333;padding-bottom:1mm}.z{font-size:13pt;line-height:1.35}.z b{font-size:14pt}
  </style></head><body><div class="e"><div class="a">${esc(ABSENDER)}</div><div class="z">${zeilen.filter(Boolean).map((z, i) => (i ? esc(z) : `<b>${esc(z)}</b>`)).join('<br>')}</div><div></div></div></body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 200);
}
async function verlosungKlick(t) {
  const wv = t.closest('[data-wv]')?.dataset.wv; if (!wv) return false;
  if (wv === 'neu') { verlosungDialog(null); return true; }
  const v = S.verlosungen.find((x) => x.id === t.closest('[data-verl]')?.dataset.verl); if (!v) return true;
  const karte = t.closest('[data-verl]');
  if (wv === 'bearbeiten') verlosungDialog(v.id);
  else if (wv === 'zahl') {
    const n = Math.floor(Number(karte.querySelector('[data-vz]').value) || 0);
    if (n < 1) { toast('Erst eintragen, wie viele Kommentare das Video hat.', true); return true; }
    const z = 1 + (crypto.getRandomValues(new Uint32Array(1))[0] % n);
    karte.querySelector('[data-zufall]').textContent = `Kommentar Nr. ${z}`;
  } else if (wv === 'link') {
    const g = karte.querySelector('[data-vg]').value.trim();
    if (!g) { toast('Bitte den TikTok-Namen des Gewinners eintragen.', true); return true; }
    await patch('verlosungen', v.id, { gewinner: g, code: neuerCode(), status: 'gezogen', gezogen: new Date().toISOString() });
    toast('Gewinner-Link erzeugt');
  } else if (wv === 'neuLink') {
    if (!confirm('Den alten Link ungültig machen und einen neuen Gewinner ziehen?')) return true;
    await patch('verlosungen', v.id, { code: '', gewinner: '', status: 'offen' });
  } else if (wv === 'dm') { if (await I.copyText(dmText(v))) toast('Nachricht kopiert. In TikTok einfügen.'); }
  else if (wv === 'etikett') { const a = S.kunden.find((x) => x.id === v.auftragId); if (a) etikettDrucken(a); }
  else if (wv === 'auftrag') { if (v.auftragId) I.openAuftrag(v.auftragId); }
  return true;
}

/* ===================== Bedienung ===================== */
const ansicht = $('v-werkstatt');
ansicht.addEventListener('click', async (e) => {
  const t = e.target;
  const tab = t.closest('[data-wtab]'); if (tab) { W.tab = tab.dataset.wtab; try { sessionStorage.setItem('lf-wk-tab', W.tab); } catch {} render(); if (W.tab === 'drucker' || W.tab === 'filament') liveHolen(); return; }
  const wf = t.closest('[data-wf]'); if (wf) { W.filter = wf.dataset.wf; inhalt(); return; }
  const wft = t.closest('[data-wft]'); if (wft) { W.filTyp = wft.dataset.wft; inhalt(); return; }
  const sel = t.closest('[data-sel]'); if (sel) { if (sel.checked) W.auswahl.add(sel.dataset.sel); else W.auswahl.delete(sel.dataset.sel); inhalt(); return; }
  try { if (await verlosungKlick(t)) return; } catch (err) { toast(errMsg(err), true); return; }
  const wa = t.closest('[data-wa]')?.dataset.wa;
  try {
    if (wa === 'alle') { const ids = [...ansicht.querySelectorAll('[data-sel]')].map((x) => x.dataset.sel); const an = t.checked; ids.forEach((id) => (an ? W.auswahl.add(id) : W.auswahl.delete(id))); inhalt(); return; }
    if (wa === 'planen') { await planen(W.tab === 'teile' && W.auswahl.size ? [...W.auswahl] : null); return; }
    if (wa === 'auswahlWeg') { W.auswahl.clear(); inhalt(); return; }
    if (wa === 'auswahlLoeschen') { const ids = [...W.auswahl]; if (!confirm(`${ids.length} ${ids.length === 1 ? 'Teil' : 'Teile'} löschen? Sie verschwinden auch von geplanten Platten.`)) return; for (const id of ids) await teilLoeschen(id); W.auswahl.clear(); toast('Gelöscht'); return; }
    if (wa === 'filamentJetzt') { const j = await api('/api/intern/werkstatt', { aktion: 'filament' }); W.live.filament = j.filament; inhalt(); toast(j.filament?.ok ? 'Bestand aktualisiert' : (j.filament?.fehler || 'Nicht geklappt'), !j.filament?.ok); return; }
    if (wa === 'bambuTrennen') { if (!confirm('Verbindung zum Bambu-Konto trennen?')) return; await api('/api/intern/werkstatt', { aktion: 'bambuTrennen' }); W.live.filament = { ok: false, verbunden: false }; inhalt(); return; }
    if (wa === 'lagerAnlegen') { if (!confirm('Alle Spulen aus dem alten CRM-Lager im Bambu-Filamentmanager anlegen?')) return; const j = await api('/api/intern/werkstatt', { aktion: 'lagerAnlegen' }); toast(`${j.anzahl} Spulen werden über die Druckerbrücke angelegt …`); setTimeout(liveHolen, 15000); setTimeout(liveHolen, 40000); return; }
    if (wa === 'bambuZurueck') { W.bambuCode = ''; inhalt(); return; }
    if (wa === 'bambuNeuerCode') { await api('/api/intern/werkstatt', { aktion: 'bambuNeuerCode', email: W.bambuCode }); toast('Neuer Code ist unterwegs. Bitte den aus der neuesten Mail eingeben.'); const c = ansicht.querySelector('[name=code]'); if (c) { c.value = ''; c.focus(); } return; }
  } catch (err) { toast(errMsg(err), true); return; }
  if (t.closest('input,select,a,button')) {
    const pk = t.closest('[data-platte]');
    const wp = t.closest('[data-wp]')?.dataset.wp;
    if (pk && wp) {
      const p = S.drucke.find((x) => x.id === pk.dataset.platte); if (!p) return;
      try {
        if (wp === '3mf') await dreiMfLaden(p);
        else if (wp === 'start') await gestartet(p);
        else if (wp === 'fertig') fertigDialog(p);
        else if (wp === 'abbruch') { if (confirm('Druck als abgebrochen markieren? Die Teile kommen zurück in die offenen Teile.')) await patch('drucke', p.id, { status: 'abgebrochen', beendet: new Date().toISOString() }); }
        else if (wp === 'weg') { if (confirm(`${p.name} löschen?${p.quelle === 'plan' ? ' Die Teile werden wieder offen.' : ''}`)) await remove('drucke', p.id); }
      } catch (err) { toast(errMsg(err), true); }
      return;
    }
    const nochmal = t.closest('[data-wpe]'); if (nochmal) { const p = S.drucke.find((x) => x.id === nochmal.dataset.wpe); if (p) { const { id, abzug, gestartet: g0, fertig, beendet, gezaehlt, ...rest } = p; void id; void abzug; void g0; void fertig; void beendet; void gezaehlt;
      const nr = Math.max(0, ...platten().map((x) => x.nr || 0)) + 1;
      try { await put('drucke', uid('d'), { ...rest, nr, name: p.quelle === 'plan' ? plattenName(nr, p.material, p.farbe) : rest.name, status: p.quelle === 'plan' ? 'geplant' : 'wartend', angelegt: new Date().toISOString() }); toast('Wieder eingeplant'); } catch (err) { toast(errMsg(err), true); } } return; }
    const fd = t.closest('[data-wdf]'); if (fd) { const p = S.drucke.find((x) => x.id === fd.dataset.wdf); if (p) fertigDialog(p); return; }
    const fx = t.closest('[data-wdx]'); if (fx) { if (confirm('Druck als abgebrochen markieren?')) { try { await patch('drucke', fx.dataset.wdx, { status: 'abgebrochen', beendet: new Date().toISOString() }); } catch (err) { toast(errMsg(err), true); } } return; }
    return;
  }
  const pb = t.closest('[data-wp="oeffnen"]'); if (pb) { plattenDialog(pb.closest('[data-platte]').dataset.platte); return; }
  const zeile = t.closest('[data-teil]'); if (zeile) { teilDialog(zeile.dataset.teil); return; }
});
ansicht.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.id === 'wkDatei') { const f = [...t.files]; t.value = ''; dateienAufnehmen(f); return; }
  if (t.id === 'wkLeere') { W.leere = t.checked; inhalt(); return; }
  if (t.dataset.wpd) { const p = S.drucke.find((x) => x.id === t.dataset.wpd); if (!p) return; const bett = druckerVon(t.value).bett; const groesser = p.quelle === 'plan' && (bett[0] < (p.bett?.[0] || 256) || bett[1] < (p.bett?.[1] || 256)); try { await patch('drucke', p.id, { drucker: t.value, ...(p.quelle === 'plan' ? { bett } : {}) }); if (groesser) toast('Kleinere Platte: bitte prüfen, ob noch alles passt.', true); } catch (err) { toast(errMsg(err), true); } return; }
  if (t.id === 'wkSetMat' && t.value) {
    const [typ, farbe] = t.value.split('|');
    try { for (const id of W.auswahl) { const x = S.teile.find((y) => y.id === id); if (!x) continue; const d = { material: typ }; if (farbe) Object.assign(d, { farbe, farbName: farbName(farbe) }); await patch('teile', id, d); } toast('Material gesetzt'); } catch (err) { toast(errMsg(err), true); }
  }
});
ansicht.addEventListener('submit', async (e) => {
  if (e.target.id === 'wkU1Form') {
    e.preventDefault(); const f = e.target; const btn = f.querySelector('button'); btn.disabled = true;
    try { await api('/api/intern/werkstatt', { aktion: 'snapmakerAdresse', url: f.url.value.trim() }); W.live.snapmakerUrl = f.url.value.trim(); toast('Adresse gespeichert. Die Druckerbrücke verbindet sich gleich.'); setTimeout(liveHolen, 15000); }
    catch (err) { toast(errMsg(err), true); }
    btn.disabled = false; return;
  }
  if (e.target.id !== 'wkBambuForm') return; e.preventDefault();
  const f = e.target; const btn = f.querySelector('button.btn:not([type=button])'); btn.disabled = true; btn.textContent = 'Einen Moment …';
  try {
    const j = W.bambuCode ? await api('/api/intern/werkstatt', { aktion: 'bambuCode', email: W.bambuCode, code: f.code.value })
      : await api('/api/intern/werkstatt', { aktion: 'bambuLogin', email: f.email.value.trim(), passwort: f.passwort.value });
    if (j.code) { W.bambuCode = f.email ? f.email.value.trim() : W.bambuCode; inhalt(); setTimeout(() => ansicht.querySelector('[name=code]')?.focus(), 50); return; }
    W.bambuCode = ''; W.live.filament = j.filament; inhalt();
    toast(j.filament?.ok ? `Verbunden: ${(j.filament.spulen || []).length} Spulen` : (j.filament?.fehler || 'Verbunden'));
  } catch (err) { toast(errMsg(err), true); btn.disabled = false; btn.textContent = W.bambuCode ? 'Bestätigen' : 'Verbinden'; }
});
ansicht.addEventListener('input', (e) => { if (e.target.id === 'wkSuche') { W.q = e.target.value; const pos = e.target.selectionStart; inhalt(); const s = $('wkSuche'); if (s) { s.focus(); s.setSelectionRange(pos, pos); } } });
ansicht.addEventListener('dragover', (e) => { const d = e.target.closest('#wkDrop'); if (d) { e.preventDefault(); d.classList.add('over'); } });
ansicht.addEventListener('dragleave', (e) => { const d = e.target.closest('#wkDrop'); if (d) d.classList.remove('over'); });
ansicht.addEventListener('drop', (e) => { const d = e.target.closest('#wkDrop'); if (!d) return; e.preventDefault(); d.classList.remove('over'); dateienAufnehmen(e.dataTransfer.files); });
async function teilLoeschen(id) {
  for (const p of aktivePlatten().filter((x) => x.status !== 'druckt' && (x.teile || []).some((b) => b.teil === id))) {
    const rest = p.teile.filter((b) => b.teil !== id);
    if (rest.length) await patch('drucke', p.id, { teile: rest, status: p.status === 'wartend' ? 'geplant' : p.status }); else await remove('drucke', p.id);
  }
  await remove('teile', id);
}

const box = $('wkBox');
box.addEventListener('change', (e) => { const f = e.target.form; if (f?.id === 'wkVerlForm' && e.target.name === 'platte' && !f.gramm.value) { const g = Number(e.target.selectedOptions[0]?.dataset.g) || 0; if (g) f.gramm.value = Math.round(g); } });
box.addEventListener('click', async (e) => {
  const t = e.target;
  const fb = t.closest('[data-fb]'); if (fb) { const [typ, farbe] = fb.dataset.fb.split('|'); const f = $('wkTeilForm'); f.material.value = typ; f.farbe.value = farbe.toLowerCase(); box.querySelectorAll('.wk-fb').forEach((b) => b.classList.toggle('an', b === fb)); return; }
  const wst = t.closest('[data-wst]'); if (wst) { W.offen.entwurf.splice(Number(wst.dataset.wst), 1); plattenDialogZeichnen(); return; }
  const a = t.closest('[data-wd]')?.dataset.wd; if (!a) return;
  try {
    if (a === 'zu') $('wkDlg').close();
    else if (a === 'teilWeg') { if (confirm('Teil löschen?')) { await teilLoeschen(W.offen.id); $('wkDlg').close(); toast('Gelöscht'); } }
    else if (a === 'auftrag') { const id = S.teile.find((x) => x.id === W.offen.id)?.auftragId; $('wkDlg').close(); if (id) setTimeout(() => I.openAuftrag(id), 50); }
    else if (a === 'verlWeg') { if (confirm('Verlosung löschen? Ein schon verschickter Gewinner-Link wird ungültig.')) { await remove('verlosungen', W.offen.id); $('wkDlg').close(); toast('Gelöscht'); } }
    else if (a === 'neuAnordnen') neuAnordnen();
    else if (a === 'plattenSpeichern') await plattenSpeichern();
  } catch (err) { toast(errMsg(err), true); }
});
box.addEventListener('submit', async (e) => {
  e.preventDefault(); const f = e.target; const btn = f.querySelector('button:not([type=button])'); if (btn) btn.disabled = true;
  try { if (f.id === 'wkTeilForm') await teilSpeichern(f); else if (f.id === 'wkFertigForm') await fertigSpeichern(f); else if (f.id === 'wkVerlForm') await verlosungSpeichern(f); }
  catch (err) { toast(errMsg(err), true); } finally { if (btn) btn.disabled = false; }
});
$('wkDlg').addEventListener('close', () => { W.offen = null; if (I.aktuelleAnsicht() === 'werkstatt') inhalt(); });

/* ===================== Anbindung an intern.js ===================== */
window.LFWerkstatt = {
  render() { if (!$('wkInhalt')) render(); else if (!$('wkDlg').open) { const ae = document.activeElement; if (!(ae && $('v-werkstatt').contains(ae) && /INPUT|TEXTAREA/.test(ae.tagName) && ae.type !== 'checkbox')) render(); } },
  geaendert(cols) { if (cols.includes('drucke')) fertigeAnrechnen(); if (I.aktuelleAnsicht() === 'werkstatt' && W.tab === 'verlosung' && cols.some((c) => ['verlosungen', 'kunden', 'drucke'].includes(c)) && !$('wkDlg').open) { const ae = document.activeElement; if (!(ae && /INPUT/.test(ae.tagName) && $('v-werkstatt').contains(ae))) inhalt(); } },
  sichtbar() { steuern(); if (I.aktuelleAnsicht() === 'werkstatt') liveHolen(); },
};
if (I.aktuelleAnsicht() === 'werkstatt' && S.loaded) { render(); liveHolen(); }
})();
