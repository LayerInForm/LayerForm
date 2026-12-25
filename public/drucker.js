/* LayerForm intern – Drucker.
 * Die vier Drucker live: Status, Kamera, Fortschritt, Filament und Steuerung (Pause, Fortsetzen, Abbrechen, Licht, Tempo).
 * Die Daten kommen über die Druckerbrücke im Heimnetz (/api/intern/werkstatt). Befehle gehen denselben Weg zurück.
 * Nutzt die Helfer aus intern.js (window.LFI). */
(() => {
'use strict';
const I = window.LFI;
if (!I) { console.error('Drucker: intern.js fehlt'); return; }
const { S, esc, toast, errMsg, apiGet, api } = I;
const $ = (id) => document.getElementById(id);

const DRUCKER = [
  { id: 'Drucker 1.0', modell: 'Bambu Lab P1S' },
  { id: 'Drucker 1.1', modell: 'Bambu Lab P1S' },
  { id: 'Drucker 1.2', modell: 'Bambu Lab P1S' },
  { id: 'Snapmaker U1', modell: 'Snapmaker U1' },
];
const ZUSTAND = { frei: 'Bereit', druckt: 'Druckt', pause: 'Pausiert', fertig: 'Fertig', fehler: 'Fehler', offline: 'Offline', vorbereitung: 'Startet' };
const TEMPO = [[1, 'Leise'], [2, 'Standard'], [3, 'Sport'], [4, 'Turbo']];
const BEFEHL_TEXT = { pause: 'Pause', fortsetzen: 'Fortsetzen', abbrechen: 'Abbrechen', licht: 'Licht', tempo: 'Tempo' };
const FARBNAMEN = [['Schwarz', '#1B1D20'], ['Weiß', '#F4F4F2'], ['Grau', '#8E949B'], ['Silber', '#C0C4C8'], ['Beige', '#E8DCC4'], ['Braun', '#7B4B2A'], ['Rot', '#C8102E'],
  ['Orange', '#F28C28'], ['Gelb', '#F5C400'], ['Grün', '#2FA84F'], ['Türkis', '#1AA5A5'], ['Blau', '#1F6FEB'], ['Dunkelblau', '#1E3A8A'], ['Lila', '#7E4BB8'], ['Rosa', '#F4A6C1'], ['Gold', '#C9A227']];
const rgb = (h) => { const m = /^#?([0-9a-f]{6})/i.exec(h || ''); const v = m ? parseInt(m[1], 16) : 0; return [v >> 16 & 255, v >> 8 & 255, v & 255]; };
const farbName = (hex) => (hex ? FARBNAMEN.reduce((b, f) => { const d = (x) => { const a = rgb(hex), c = rgb(x[1]); return Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]); }; return d(f) < d(b) ? f : b; })[0] : '');
const matTyp = (m) => { const u = String(m || '').toUpperCase(); return u.includes('PETG') ? 'PETG' : u.includes('TPU') ? 'TPU' : u.includes('ABS') ? 'ABS' : u.includes('ASA') ? 'ASA' : u.includes('PLA') ? 'PLA' : u ? 'Sonstige' : ''; };
const zahl = (v, d = 0) => Number(v || 0).toLocaleString('de-DE', { maximumFractionDigits: d, minimumFractionDigits: d });
const gr = (g) => `${zahl(g, g < 10 ? 1 : 0)} g`;
const dauerMin = (min) => { const m = Math.round(Number(min) || 0); const h = Math.floor(m / 60); return h ? `${h} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`; };
const uhr = (d) => (d ? new Date(d).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '');
const tagUhr = (d) => { if (!d) return ''; const x = new Date(d); const heute = new Date().toDateString() === x.toDateString(); return heute ? `heute ${uhr(d)}` : x.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ' ' + uhr(d); };
const versionZahl = (v) => (/^\d+\.\d+\.\d+$/.test(v || '') ? v.split('.').map(Number).reduce((a, n, i) => a + n * [10000, 100, 1][i], 0) : 0);

const W = {
  live: { zeit: null, drucker: [] }, bilder: {}, bildZeit: {}, timer: null, laufend: {}, gemeldet: new Set(), vollbild: null, bambuCode: '',
  offen: new Set((() => { try { return JSON.parse(localStorage.getItem('lf:drucker:offen') || '[]'); } catch { return []; } })()),
};
const offenSpeichern = () => { try { localStorage.setItem('lf:drucker:offen', JSON.stringify([...W.offen])); } catch { /* egal */ } };
const liveVon = (id) => (W.live.drucker || []).find((d) => d.id === id);
const spulen = () => W.live.filament?.spulen || [];
const verbunden = () => W.live.zeit && Date.now() - new Date(W.live.zeit).getTime() < 120000;
const laeuft = (z) => ['druckt', 'pause', 'vorbereitung'].includes(z);
const wartetAuf = (id) => Object.values(W.laufend).find((b) => b.drucker === id);

/* ===================== Darstellung ===================== */
function render() {
  const box = $('v-werkstatt'); if (!box) return;
  const online = DRUCKER.filter((d) => liveVon(d.id)?.online && liveVon(d.id)?.zustand !== 'offline').length;
  const aktiv = (W.live.drucker || []).filter((d) => laeuft(d.zustand)).length;
  box.innerHTML = `<div class="dr-kopf">
      <div><h1>Drucker</h1><p class="dr-sub">${verbunden()
        ? `${online} von ${DRUCKER.length} online${aktiv ? ` · ${aktiv} ${aktiv === 1 ? 'Druck läuft' : 'Drucke laufen'}` : ''} · Stand ${uhr(W.live.zeit)}`
        : `<span class="warn-t">${W.live.zeit ? `Druckerbrücke zuletzt ${tagUhr(W.live.zeit)} gemeldet` : 'Keine Verbindung zur Druckerbrücke'}</span>`}</p></div>
      <div class="actions"><button class="btn ghost sm" data-d="filament">Filament</button></div>
    </div>
    <div class="dr-grid">${DRUCKER.map(karte).join('')}</div>
    ${W.live.version ? `<p class="dr-fuss">Druckerbrücke ${esc(W.live.version)}${versionZahl(W.live.version) < 20300 ? ' · Für Pause, Abbrechen, Licht und Tempo braucht sie Version 2.3, sie aktualisiert sich stündlich selbst.' : ''}</p>` : ''}`;
}

function karte(d) {
  const L = liveVon(d.id); const z = L && L.online !== false ? L.zustand : 'offline';
  const offen = W.offen.has(d.id);
  const bild = W.bilder[d.id];
  const pct = L?.fortschritt != null ? Math.max(0, Math.min(100, L.fortschritt)) : null;
  const ende = L?.restMin != null && laeuft(z) ? new Date(Date.now() + L.restMin * 60000) : null;
  const job = aktuellerJob(d.id);
  return `<article class="dr-karte z-${z}${offen ? ' offen' : ''}" data-id="${esc(d.id)}">
    <button class="dr-kopfzeile" data-d="umschalten" aria-expanded="${offen}">
      <span class="dr-name"><b>${esc(d.id)}</b><small>${esc(L?.modell || d.modell)}</small></span>
      <span class="dr-status"><i></i>${esc(ZUSTAND[z] || z)}</span>
      <svg class="dr-pfeil" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>
    <div class="dr-inhalt">
      <div class="dr-kamera${bild ? '' : ' leer'}" ${bild ? 'data-d="vollbild" role="button" tabindex="0" aria-label="Kamera groß anzeigen"' : ''}>
        ${bild ? `<img src="${bild.src}" alt="Kamera ${esc(d.id)}"><span class="dr-zeit">${esc(uhr(bild.zeit))}</span>` : `<span>${z === 'offline' ? 'Offline' : L?.kamera === false ? 'Keine Kamera' : 'Kamerabild kommt …'}</span>`}
      </div>
      <div class="dr-info">
        ${laeuft(z) || z === 'fertig' ? `<div class="dr-job">
          <b title="${esc(L?.datei || '')}">${esc(job?.name || jobName(L?.datei) || 'Druck')}</b>
          <div class="dr-balken"><i style="transform:scaleX(${(pct ?? 0) / 100})"></i></div>
          <p class="num">${pct != null ? `<b>${Math.round(pct)} %</b>` : ''}${L?.restMin != null && laeuft(z) ? ` · noch ${dauerMin(L.restMin)}` : ''}${ende ? ` · fertig ${uhr(ende)}` : ''}</p>
          ${L?.schicht != null && L?.schichten ? `<p class="num klein">Schicht ${L.schicht} von ${L.schichten}</p>` : ''}
        </div>` : `<p class="dr-ruhe">${z === 'offline' ? 'Nicht erreichbar' : z === 'fehler' ? 'Fehler am Drucker' : 'Kein Druck aktiv'}</p>`}
        ${L?.fehler ? `<p class="dr-fehler">${esc(L.fehler)}</p>` : ''}
        ${offen ? steuerung(d, L, z) + werte(L, z) : L?.ams?.length ? `<ul class="dr-faecher">${L.ams.map((s) => fach(d.id, s, false)).join('')}</ul>` : ''}
      </div>
      ${offen ? details(d, L, z) : ''}
    </div>
  </article>`;
}

function fach(id, s, gross) {
  const sp = spulen().find((x) => x.drucker === id && x.slot === s.slot);
  const rest = sp?.rest != null ? gr(sp.rest) : s.rest != null && s.rest >= 0 ? `${s.rest} %` : '';
  const leer = !s.typ;
  return `<li class="${s.aktiv ? 'an' : ''}${leer ? ' leer' : ''}" title="${esc([s.slot, s.typ, farbName(s.farbe), s.name].filter(Boolean).join(' · '))}">
    <i style="background:${esc(s.farbe || 'transparent')}"></i><span><b>${esc(s.slot)}</b>${gross ? ` ${esc(leer ? 'leer' : s.typ)}${s.name ? ` <small>${esc(s.name)}</small>` : ''}` : ''}</span>${gross && rest ? `<small class="num">${esc(rest)}</small>` : ''}</li>`;
}

function steuerung(d, L, z) {
  const st = new Set(L?.steuerung || []);
  const bf = wartetAuf(d.id);
  const brueckeAlt = versionZahl(W.live.version) < 20300;
  const aus = (befehl) => bf || brueckeAlt || !st.has(befehl);
  const knopf = (befehl, text, art) => `<button class="btn ${art} sm" data-d="befehl" data-b="${befehl}" ${aus(befehl) || !laeuft(z) ? 'disabled' : ''}>${bf?.befehl === befehl ? 'Wird gesendet …' : esc(text)}</button>`;
  const tempo = L?.tempo ?? (L?.tempoProzent != null ? (L.tempoProzent < 75 ? 1 : L.tempoProzent < 112 ? 2 : L.tempoProzent < 145 ? 3 : 4) : null);
  if (z === 'offline') return '<p class="note">Der Drucker ist offline. Sobald er wieder erreichbar ist, kannst du ihn hier steuern.</p>';
  return `<div class="dr-steuerung">
    <div class="dr-knoepfe">${z === 'pause' ? knopf('fortsetzen', 'Fortsetzen', '') : knopf('pause', 'Pausieren', '')}${knopf('abbrechen', 'Druck abbrechen', 'danger')}</div>
    ${st.has('tempo') ? `<div class="dr-zeile"><span>Tempo${bf?.befehl === 'tempo' ? ' <small class="note">wird gesendet …</small>' : ''}</span><div class="dr-segment" role="group" aria-label="Drucktempo">${TEMPO.map(([n, t]) => `<button data-d="befehl" data-b="tempo" data-w="${n}" aria-pressed="${tempo === n}" ${aus('tempo') || !laeuft(z) ? 'disabled' : ''}>${t}</button>`).join('')}</div></div>` : ''}
    ${st.has('licht') ? `<div class="dr-zeile"><span>Innenbeleuchtung</span><button class="dr-schalter" role="switch" aria-label="Innenbeleuchtung" aria-checked="${L?.licht === true}" data-d="befehl" data-b="licht" data-w="${L?.licht === true ? '0' : '1'}" ${aus('licht') ? 'disabled' : ''}><i></i></button></div>` : ''}
    ${brueckeAlt ? `<p class="note">Steuern geht ab Druckerbrücke 2.3 (läuft gerade: ${esc(W.live.version || 'unbekannt')}). Sie aktualisiert sich stündlich selbst.</p>` : !laeuft(z) ? '<p class="note">Pausieren, Abbrechen und Tempo gehen, sobald ein Druck läuft.</p>' : ''}
  </div>`;
}

function werte(L, z) {
  const w = (t, v) => `<div><dt>${t}</dt><dd>${v}</dd></div>`;
  const on = z !== 'offline';
  return `<dl class="dr-werte num">
    ${w('Düse', L?.duese != null && on ? `${Math.round(L.duese)} °C` : '–')}
    ${w('Bett', L?.bett != null && on ? `${Math.round(L.bett)} °C` : '–')}
    ${L?.tempoProzent != null && on ? w('Tempo', `${L.tempoProzent} %`) : ''}
    ${L?.luefter != null && on ? w('Lüfter', `${L.luefter} %`) : ''}
  </dl>`;
}

function details(d, L, z) {
  const verlauf = (S.drucke || []).filter((j) => j.drucker === d.id && ['fertig', 'abgebrochen', 'druckt'].includes(j.status) && (j.gestartet || j.fertig))
    .sort((a, b) => String(b.gestartet || b.fertig).localeCompare(String(a.gestartet || a.fertig))).slice(0, 5);
  return `<div class="dr-details">
    ${L?.ams?.length ? `<section class="dr-block"><h3>Filament im Drucker</h3><ul class="dr-faecher gross">${L.ams.map((s) => fach(d.id, s, true)).join('')}</ul></section>` : ''}
    <section class="dr-block">
      <h3>Letzte Drucke</h3>
      ${verlauf.length ? `<ul class="dr-verlauf">${verlauf.map((j) => `<li><span><b>${esc(j.name || jobName(j.dateiname) || 'Druck')}</b><small>${esc(tagUhr(j.gestartet || j.fertig))}${j.gramm ? ` · ${gr(j.gramm)}` : ''}</small></span><span class="chip ${j.status === 'fertig' ? 'cy' : j.status === 'abgebrochen' ? 'warn' : ''}">${j.status === 'fertig' ? 'fertig' : j.status === 'abgebrochen' ? 'abgebrochen' : 'läuft'}</span></li>`).join('')}</ul>` : '<p class="note">Noch keine Drucke aufgezeichnet. Ab jetzt hält das CRM jeden Druck automatisch fest.</p>'}
    </section>
    ${/snapmaker|u1/i.test(d.id) ? u1Block(L, z) : ''}
  </div>`;
}

function u1Block(L, z) {
  const su = W.live.suche || {};
  let grund = '';
  if (z === 'offline') {
    if (L?.fehler) grund = '';
    else if (versionZahl(W.live.version) < 20200) grund = `Deine Druckerbrücke (Version ${W.live.version || 'unbekannt'}) kennt den U1 noch nicht. Sie holt sich das Update stündlich selbst.`;
    else if (su.stand === 'sucht') grund = 'Die Druckerbrücke sucht den U1 gerade im Netz …';
    else if (su.stand === 'nicht_gefunden') grund = `${su.text}. Ist der U1 eingeschaltet und im selben Netz wie der Server?`;
  }
  return `<section class="dr-block">
    <h3>Netzwerk</h3>
    ${grund ? `<p class="note">${esc(grund)}</p>` : ''}
    <form class="dr-ip" id="drU1Form"><label class="fld">IP-Adresse des U1<input name="url" inputmode="decimal" autocomplete="off" placeholder="z. B. 192.168.178.164" value="${esc(String(W.live.snapmakerUrl || '').replace(/^https?:\/\//, ''))}"></label><button class="btn ghost sm">Speichern</button></form>
  </section>`;
}

const jobName = (datei) => String(datei || '').replace(/^.*[\\/]/, '').replace(/\.(gcode\.)?3mf$|\.gcode$/i, '');
const aktuellerJob = (id) => (S.drucke || []).find((j) => j.drucker === id && j.status === 'druckt');

/* ===================== Kamera groß ===================== */
function vollbildOeffnen(id) {
  W.vollbild = id;
  const dlg = $('drDlg');
  $('drBox').innerHTML = `<div class="dlg-head"><div class="ttl"><h2>${esc(id)}</h2><p id="drVollZeit">Kamera</p></div><button class="icon-btn" data-d="zu" aria-label="Schließen">${I.ICON.x}</button></div>
    <div class="dlg-body"><div class="dr-vollbild"><img id="drVollBild" alt="Kamera ${esc(id)}" src="${W.bilder[id]?.src || ''}"></div></div>`;
  dlg.classList.add('wide'); I.openDialog(dlg);
  bilderHolen([id], true);
}
function vollbildAktualisieren() {
  if (!W.vollbild || !$('drDlg')?.open) return;
  const b = W.bilder[W.vollbild]; const img = $('drVollBild');
  if (b && img && img.getAttribute('src') !== b.src) img.src = b.src;
  const t = $('drVollZeit'); if (t && b) t.textContent = `Bild von ${uhr(b.zeit)} · aktualisiert sich alle paar Sekunden`;
}

/* ===================== Filament (Bambu-Filamentmanager) ===================== */
function filamentDialog() {
  W.vollbild = null;
  $('drDlg').classList.add('wide');
  filamentRender();
  I.openDialog($('drDlg'));
  if (!W.live.filament) api('/api/intern/werkstatt', { aktion: 'filament' }).then((j) => { W.live.filament = j.filament; filamentRender(); }).catch(() => {});
}
function filamentRender() {
  const box = $('drBox'); if (!box) return;
  const f = W.live.filament;
  const kopf = `<div class="dlg-head"><div class="ttl"><h2>Filament</h2><p>Aus dem Bambu-Filamentmanager</p></div><button class="icon-btn" data-d="zu" aria-label="Schließen">${I.ICON.x}</button></div>`;
  if (!f) { box.innerHTML = `${kopf}<div class="dlg-body"><p class="empty">Verbindung wird geprüft …</p></div>`; return; }
  if (!f.verbunden) {
    box.innerHTML = `${kopf}<div class="dlg-body"><form class="form" id="drBambuForm" autocomplete="on">
      <p class="full">Einmal anmelden, danach lädt das CRM den Bestand selbst und zieht nach Drucken mit dem Snapmaker das Gewicht ab.</p>
      ${W.bambuCode ? `<p class="full">Bambu hat einen Code an <b>${esc(W.bambuCode)}</b> geschickt. Bitte den aus der <b>neuesten</b> Mail nehmen.</p>
        <label class="fld full">Code aus der Mail<input name="code" inputmode="numeric" autocomplete="one-time-code" required></label>`
      : `<label class="fld full">E-Mail des Bambu-Kontos<input name="email" type="email" autocomplete="username" value="${esc(f.email || '')}" required></label>
        <label class="fld full">Passwort<input name="passwort" type="password" autocomplete="current-password" required></label>`}
      ${f.fehler ? `<p class="warn-t full">${esc(f.fehler)}</p>` : ''}
      <div class="actions full"><button class="btn">${W.bambuCode ? 'Bestätigen' : 'Verbinden'}</button>${W.bambuCode ? '<button type="button" class="btn ghost" data-d="bambuNeuerCode">Neuen Code senden</button><button type="button" class="btn ghost" data-d="bambuZurueck">Zurück</button>' : ''}</div>
      <p class="note full">Das Passwort geht nur an Bambu und wird nicht gespeichert.</p>
    </form></div>`;
    return;
  }
  const alle = spulen().filter((s) => !s.leer && s.rest !== 0);
  const gruppen = [...new Set(alle.map((s) => matTyp(s.typ) || 'Sonstige'))].sort().map((t) => [t, alle.filter((s) => (matTyp(s.typ) || 'Sonstige') === t)]);
  box.innerHTML = `${kopf}<div class="dlg-body">
    <div class="dr-filkopf"><span class="note">${f.ok ? `Verbunden mit ${esc(f.email || 'Bambu')} · Stand ${esc(uhr(f.stand))}` : `Verbunden, Abruf gerade gesperrt: ${esc(f.fehler || 'Fehler')}`}</span>
      <span class="actions"><button class="btn ghost sm" data-d="filamentJetzt">Aktualisieren</button><button class="btn ghost sm" data-d="bambuTrennen">Trennen</button></span></div>
    ${gruppen.map(([t, l]) => `<h3 class="dr-filtyp">${esc(t)} <span>${l.length} ${l.length === 1 ? 'Spule' : 'Spulen'} · ${zahl(l.reduce((n, s) => n + (Number(s.rest) || 0), 0) / 1000, 1)} kg</span></h3>
      <ul class="dr-spulen">${l.sort((a, b) => (b.drucker ? 1 : 0) - (a.drucker ? 1 : 0) || farbName(a.farbe).localeCompare(farbName(b.farbe), 'de')).map((s) => {
        const anteil = s.rest != null && s.gesamt ? Math.max(0, Math.min(100, s.rest / s.gesamt * 100)) : null;
        return `<li><i style="background:${s.farben?.length > 1 ? `linear-gradient(135deg,${s.farben.slice(0, 2).map(esc).join(',')})` : esc(s.farbe || '#ccc')}"></i>
          <span><b>${esc(s.name || s.typ)}</b><small>${esc([s.hersteller, farbName(s.farbe), s.drucker ? `${s.drucker} ${s.slot}` : 'Regal'].filter(Boolean).join(' · '))}</small></span>
          <span class="num">${s.rest != null ? gr(s.rest) : '–'}${anteil != null ? `<em class="${anteil < 15 ? 'knapp' : ''}"><b style="transform:scaleX(${anteil / 100})"></b></em>` : ''}</span></li>`;
      }).join('')}</ul>`).join('') || `<p class="empty">${f.ok ? 'Keine Spulen im Filamentmanager.' : 'Die Druckerbrücke holt den Bestand gleich ab …'}</p>`}
  </div>`;
}

/* ===================== Live-Daten ===================== */
async function liveHolen() {
  try {
    const j = await apiGet('/api/intern/werkstatt');
    W.live = { zeit: j.zeit, drucker: j.drucker || [], filament: j.filament ?? W.live.filament, version: j.version, suche: j.suche || null, snapmakerUrl: j.snapmakerUrl || '' };
    ergebnissePruefen(j.befehlErgebnisse || []);
    const sichtbar = DRUCKER.map((d) => liveVon(d.id)).filter((L) => L && L.kamera && L.online !== false && L.zustand !== 'offline').map((L) => L.id);
    // Ausgeklappte Drucker und die Großansicht jedes Mal, die anderen jede dritte Runde
    W.runde = (W.runde || 0) + 1;
    await bilderHolen(sichtbar.filter((id) => W.offen.has(id) || id === W.vollbild || W.runde % 3 === 1 || !W.bilder[id]));
  } catch (e) { if (!W.fehlerGezeigt) { console.warn('Drucker:', e); W.fehlerGezeigt = true; } }
  if (I.aktuelleAnsicht() === 'werkstatt') zeichnen();
}
async function bilderHolen(ids, sofort) {
  await Promise.all(ids.map(async (id) => {
    try {
      const b = await apiGet('/api/intern/werkstatt?kamera=' + encodeURIComponent(id));
      if (b.bild && b.zeit !== W.bildZeit[id]) { W.bilder[id] = { src: 'data:image/jpeg;base64,' + b.bild, zeit: b.zeit }; W.bildZeit[id] = b.zeit; }
    } catch { /* nächstes Mal */ }
  }));
  if (sofort) vollbildAktualisieren();
}
/** Neu zeichnen, ohne Eingaben oder geöffnete Dialoge zu stören; Kamerabilder werden nur ausgetauscht. */
function zeichnen() {
  vollbildAktualisieren();
  const ae = document.activeElement;
  if (ae && $('v-werkstatt')?.contains(ae) && /INPUT|SELECT|TEXTAREA/.test(ae.tagName)) return;
  const fokus = ae?.closest?.('[data-d]') && $('v-werkstatt')?.contains(ae) ? { id: ae.closest('[data-id]')?.dataset.id, d: ae.dataset.d, b: ae.dataset.b, w: ae.dataset.w } : null;
  render();
  if (fokus) $('v-werkstatt').querySelector(`[data-id="${CSS.escape(fokus.id || '')}"] [data-d="${fokus.d}"]${fokus.b ? `[data-b="${fokus.b}"]` : ''}${fokus.w ? `[data-w="${fokus.w}"]` : ''}`)?.focus();
  if ($('drDlg')?.open && !W.vollbild && $('drBox')?.querySelector('.dr-filkopf')) filamentRender();
}
function ergebnissePruefen(liste) {
  for (const e of liste) {
    const b = W.laufend[e.id]; if (!b || W.gemeldet.has(e.id)) continue;
    W.gemeldet.add(e.id); delete W.laufend[e.id];
    toast(e.ok ? `${b.drucker}: ${BEFEHL_TEXT[b.befehl] || b.befehl} ${e.text === 'bestätigt' ? 'bestätigt' : 'ausgeführt'}` : `${b.drucker}: ${e.text || 'Befehl fehlgeschlagen'}`, !e.ok);
  }
  for (const [id, b] of Object.entries(W.laufend)) if (Date.now() - b.zeit > 45000) { delete W.laufend[id]; toast(`${b.drucker}: keine Rückmeldung von der Druckerbrücke`, true); }
}
function takt() {
  clearTimeout(W.timer);
  const aktiv = I.aktuelleAnsicht() === 'werkstatt' && !document.hidden;
  if (!aktiv) return;
  W.timer = setTimeout(async () => { await liveHolen(); takt(); }, Object.keys(W.laufend).length ? 1500 : 4000);
}

/* ===================== Bedienung ===================== */
async function befehlSenden(id, befehl, wert) {
  if (befehl === 'abbrechen' && !confirm(`Druck auf ${id} wirklich abbrechen? Das lässt sich nicht rückgängig machen.`)) return;
  try {
    const j = await api('/api/intern/werkstatt', { aktion: 'befehl', drucker: id, befehl, wert: befehl === 'licht' ? wert === '1' : befehl === 'tempo' ? Number(wert) : undefined });
    W.laufend[j.id] = { drucker: id, befehl, zeit: Date.now() };
    render(); takt();
  } catch (e) { toast(errMsg(e), true); }
}
function klick(e) {
  const t = e.target.closest('[data-d]'); if (!t) return;
  const karte = t.closest('[data-id]'); const id = karte?.dataset.id;
  const d = t.dataset.d;
  if (d === 'umschalten') { if (W.offen.has(id)) W.offen.delete(id); else { W.offen.add(id); bilderHolen([id]).then(zeichnen); } offenSpeichern(); render(); return; }
  if (d === 'vollbild') { vollbildOeffnen(id); return; }
  if (d === 'befehl') { befehlSenden(id, t.dataset.b, t.dataset.w); return; }
  if (d === 'filament') { filamentDialog(); return; }
}
async function dialogKlick(e) {
  const t = e.target.closest('[data-d]'); if (!t) return;
  const d = t.dataset.d;
  try {
    if (d === 'zu') { $('drDlg').close(); return; }
    if (d === 'filamentJetzt') { const j = await api('/api/intern/werkstatt', { aktion: 'filament' }); W.live.filament = j.filament; filamentRender(); toast(j.filament?.ok ? 'Bestand aktualisiert' : (j.filament?.fehler || 'Nicht geklappt'), !j.filament?.ok); return; }
    if (d === 'bambuTrennen') { if (!confirm('Verbindung zum Bambu-Konto trennen?')) return; await api('/api/intern/werkstatt', { aktion: 'bambuTrennen' }); W.live.filament = { ok: false, verbunden: false }; filamentRender(); return; }
    if (d === 'bambuZurueck') { W.bambuCode = ''; filamentRender(); return; }
    if (d === 'bambuNeuerCode') { await api('/api/intern/werkstatt', { aktion: 'bambuNeuerCode', email: W.bambuCode }); toast('Neuer Code ist unterwegs. Bitte den aus der neuesten Mail eingeben.'); return; }
  } catch (err) { toast(errMsg(err), true); }
}
async function absenden(e) {
  const f = e.target;
  if (f.id === 'drU1Form') {
    e.preventDefault(); const btn = f.querySelector('button'); btn.disabled = true;
    try { await api('/api/intern/werkstatt', { aktion: 'snapmakerAdresse', url: f.url.value.trim() }); W.live.snapmakerUrl = f.url.value.trim(); toast('Gespeichert. Die Druckerbrücke verbindet sich gleich mit dem U1.'); f.url.blur(); }
    catch (err) { toast(errMsg(err), true); }
    btn.disabled = false; return;
  }
  if (f.id === 'drBambuForm') {
    e.preventDefault(); const btn = f.querySelector('button.btn:not([type=button])'); btn.disabled = true; btn.textContent = 'Einen Moment …';
    try {
      const j = W.bambuCode ? await api('/api/intern/werkstatt', { aktion: 'bambuCode', email: W.bambuCode, code: f.code.value })
        : await api('/api/intern/werkstatt', { aktion: 'bambuLogin', email: f.email.value.trim(), passwort: f.passwort.value });
      if (j.code) { W.bambuCode = f.email ? f.email.value.trim() : W.bambuCode; filamentRender(); setTimeout(() => $('drBox').querySelector('[name=code]')?.focus(), 50); return; }
      W.bambuCode = ''; W.live.filament = j.filament; filamentRender();
      toast(j.filament?.ok ? `Verbunden: ${(j.filament.spulen || []).length} Spulen` : (j.filament?.fehler || 'Verbunden'));
    } catch (err) { toast(errMsg(err), true); btn.disabled = false; btn.textContent = W.bambuCode ? 'Bestätigen' : 'Verbinden'; }
  }
}

const ansicht = $('v-werkstatt');
ansicht?.addEventListener('click', klick);
ansicht?.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-d="vollbild"]')) { e.preventDefault(); vollbildOeffnen(e.target.closest('[data-id]').dataset.id); } });
ansicht?.addEventListener('submit', absenden);
$('drBox')?.addEventListener('click', dialogKlick);
$('drBox')?.addEventListener('submit', absenden);
$('drDlg')?.addEventListener('close', () => { W.vollbild = null; });
document.addEventListener('visibilitychange', () => { if (!document.hidden && I.aktuelleAnsicht() === 'werkstatt') { liveHolen(); takt(); } });

window.LFWerkstatt = {
  render() { render(); },
  sichtbar() { if (I.aktuelleAnsicht() === 'werkstatt') { liveHolen(); takt(); } else clearTimeout(W.timer); },
  geaendert(cols) { if (cols.includes('drucke') && I.aktuelleAnsicht() === 'werkstatt') zeichnen(); },
};
})();
