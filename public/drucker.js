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
  fehl: {}, tag: 'alle', neu: null,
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
    ${pruefenHtml()}
    <div class="dr-grid">${DRUCKER.map(karte).join('')}</div>
    ${planHtml()}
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
        ${!L && W.live.zeit ? `<p class="dr-fehler">${verbunden() ? `Die Druckerbrücke (Version ${esc(W.live.version || 'unbekannt')}) meldet diesen Drucker gar nicht.${versionZahl(W.live.version) < 20401 ? ' Sie ist noch nicht auf dem neuesten Stand (2.4.1) und holt sich das Update stündlich selbst.' : ''}` : 'Die Druckerbrücke meldet sich gerade nicht.'}</p>` : ''}
        ${naechsterHtml(d, L, z)}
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
    <form class="dr-ip" id="drU1Form"><label class="fld">IP-Adresse des U1<input name="url" inputmode="decimal" autocomplete="off" placeholder="z. B. 192.168.178.164:7125" value="${esc(String(W.live.snapmakerUrl || '').replace(/^https?:\/\//, ''))}"></label><button class="btn ghost sm">Speichern</button></form>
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

/* ===================== Druckplan ===================== */
const PLAN_OFFEN = ['geplant', 'gesendet', 'druckt', 'abgebrochen'];
const heuteIso = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const tagPlus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const tagName = (t) => { if (!t) return 'Ohne Tag'; if (t === heuteIso()) return 'Heute'; if (t === tagPlus(1)) return 'Morgen'; if (t < heuteIso()) return 'Überfällig'; return new Date(t + 'T12:00:00').toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }); };
const planJobs = () => (S.drucke || []).filter((j) => j.quelle === 'plan' && PLAN_OFFEN.includes(j.status))
  .sort((a, b) => String(a.tag || '9').localeCompare(String(b.tag || '9')) || (a.reihenfolge || 0) - (b.reihenfolge || 0) || String(a.angelegt).localeCompare(String(b.angelegt)));
const pruefJobs = () => (S.drucke || []).filter((j) => j.quelle === 'plan' && j.status === 'pruefen');
const istBambu = (id) => /^Drucker /.test(id);
const kannDrucken = (j) => {
  const L = liveVon(j.drucker);
  if (!j.drucker) return 'Kein Drucker gewählt';
  if (versionZahl(W.live.version) < 20400) return 'Druckerbrücke braucht Version 2.4 (aktualisiert sich selbst)';
  if (!L || L.online === false || L.zustand === 'offline') return `${j.drucker} ist offline`;
  if (!(L.steuerung || []).includes('drucken')) return 'Drucker kann noch keine Dateien annehmen';
  if (!['frei', 'fertig'].includes(L.zustand)) return `${j.drucker} ist beschäftigt`;
  if (Object.values(W.laufend).some((b) => b.drucker === j.drucker)) return 'Wird gerade gesendet …';
  return '';
};
const jobInfo = (j) => [j.objekte?.length ? `${j.objekte.length} ${j.objekte.length === 1 ? 'Teil' : 'Teile'}` : '', j.dauerMin ? dauerMin(j.dauerMin) : '', j.gramm ? gr(j.gramm) : '',
  (j.filamente || []).map((f) => `${matTyp(f.typ) || f.typ} ${farbName(f.farbe)}`.trim()).filter((x, i, a) => x && a.indexOf(x) === i).join(', ')].filter(Boolean).join(' · ');
const naechsterFuer = (id) => planJobs().find((j) => j.drucker === id && j.status === 'geplant' && (!j.tag || j.tag <= heuteIso()));

function startKnopf(j, klein) {
  const grund = kannDrucken(j);
  return `<button class="btn ${klein ? 'sm' : ''}" data-d="planStart" data-job="${esc(j.id)}" ${grund ? `disabled title="${esc(grund)}"` : ''}>Platte frei, jetzt drucken</button>`;
}
function naechsterHtml(d, L, z) {
  if (!['frei', 'fertig'].includes(z)) return '';
  const j = naechsterFuer(d.id); if (!j) return '';
  return `<div class="dr-naechster"><span><small>Als Nächstes</small><b>${esc(j.name)}</b><small>${esc(jobInfo(j))}</small></span>${startKnopf(j, true)}</div>`;
}

function pruefenHtml() {
  const liste = pruefJobs(); if (!liste.length) return '';
  return `<section class="dr-pruefen">${liste.map((j) => {
    const fehl = W.fehl[j.id] || new Set();
    return `<article class="dr-pruef" data-job="${esc(j.id)}">
      ${j.bild ? `<img src="${esc(j.bild)}" alt="">` : ''}
      <div class="dr-pruef-text"><small>${esc(j.drucker || '')} · fertig ${esc(tagUhr(j.fertig))}</small><h3>${esc(j.name)}: Hat alles geklappt?</h3>
        <p class="note">Tippe die Teile an, die nichts geworden sind. Die kommen als Nachdruck wieder in den Plan, die guten werden dabei übersprungen.</p>
        <div class="dr-teile">${(j.objekte || []).map((o) => `<button type="button" data-d="teil" data-teil="${esc(o.id)}" aria-pressed="${fehl.has(String(o.id))}">${esc(o.name)}</button>`).join('')}</div>
        <div class="actions">${fehl.size ? `<button class="btn" data-d="pruefNachdruck">${fehl.size} ${fehl.size === 1 ? 'Teil' : 'Teile'} nachdrucken</button><button class="btn ghost" data-d="pruefKeine">Doch alles gut</button>` : '<button class="btn" data-d="pruefOk">Alles in Ordnung</button>'}</div>
      </div></article>`;
  }).join('')}</section>`;
}

function planHtml() {
  const alle = planJobs();
  const tage = [...new Set(alle.map((j) => (j.tag && j.tag < heuteIso() ? 'ueber' : j.tag || 'ohne')))];
  const reiter = [['alle', 'Alle'], ...(tage.includes('ueber') ? [['ueber', 'Überfällig']] : []), [heuteIso(), 'Heute'], [tagPlus(1), 'Morgen'],
    ...tage.filter((t) => t > tagPlus(1) && t !== 'ohne' && t !== 'ueber').slice(0, 6).map((t) => [t, tagName(t)]), ...(tage.includes('ohne') ? [['ohne', 'Ohne Tag']] : [])];
  if (!reiter.some(([k]) => k === W.tag)) W.tag = 'alle';
  const passt = (j) => W.tag === 'alle' || (W.tag === 'ueber' ? j.tag && j.tag < heuteIso() : W.tag === 'ohne' ? !j.tag : j.tag === W.tag);
  const liste = alle.filter(passt);
  const zahl = (k) => alle.filter((j) => k === 'alle' || (k === 'ueber' ? j.tag && j.tag < heuteIso() : k === 'ohne' ? !j.tag : j.tag === k)).length;
  let letzterTag = null;
  return `<section class="dr-plan">
    <div class="dr-plan-kopf"><div><h2>Druckplan</h2><p class="dr-sub">${alle.length ? `${alle.length} ${alle.length === 1 ? 'Druck' : 'Drucke'} geplant` : 'Noch nichts geplant'}</p></div><button class="btn sm" data-d="planNeu">Druck einplanen</button></div>
    <div class="filters dr-tage">${reiter.map(([k, l]) => `<button data-d="planTag" data-tag="${k}" aria-pressed="${W.tag === k}">${esc(l)}${zahl(k) ? ` <span class="num">${zahl(k)}</span>` : ''}</button>`).join('')}</div>
    ${liste.length ? `<div class="dr-jobs">${liste.map((j) => {
      const tk = j.tag && j.tag < heuteIso() ? 'ueber' : j.tag || 'ohne';
      const tagKopf = W.tag === 'alle' && tk !== letzterTag ? `<h3 class="dr-tagkopf">${esc(tagName(j.tag))}</h3>` : ''; letzterTag = tk;
      const L = liveVon(j.drucker);
      const status = j.status === 'gesendet' ? '<span class="chip cy">Wird gestartet …</span>'
        : j.status === 'druckt' ? `<span class="chip cy">Druckt${L?.fortschritt != null && L?.zustand === 'druckt' ? ` · ${Math.round(L.fortschritt)} %` : ''}</span>`
        : j.status === 'abgebrochen' ? '<span class="chip warn">Abgebrochen</span>' : '';
      return `${tagKopf}<article class="dr-job2" data-job="${esc(j.id)}">
        <div class="dr-thumb">${j.bild ? `<img src="${esc(j.bild)}" alt="">` : '<span>3D</span>'}</div>
        <div class="dr-job2-text"><b>${esc(j.name)}${j.nachdruckVon ? ' <span class="chip">Nachdruck</span>' : ''}</b><small>${esc(jobInfo(j))}</small>
          <small>${esc(j.drucker || 'Kein Drucker')}${j.auftragName ? ` · für ${esc(j.auftragName)}` : ''}${j.notiz ? ` · ${esc(j.notiz)}` : ''}</small>
          ${j.fehler ? `<p class="dr-fehler">${esc(j.fehler)}</p>` : ''}${j.status === 'gesendet' && j.zuordnung?.length ? `<small class="note">${esc(j.zuordnung.join(' · '))}</small>` : ''}</div>
        <div class="dr-job2-akt">${status}${j.status === 'geplant' ? startKnopf(j, true) : ''}${j.status === 'abgebrochen' ? '<button class="btn sm ghost" data-d="planWieder">Nochmal einplanen</button>' : ''}
          ${['geplant', 'abgebrochen'].includes(j.status) ? '<button class="btn sm ghost" data-d="planBearbeiten">Bearbeiten</button>' : ''}
          ${j.status === 'gesendet' && Date.now() - Date.parse(j.gesendet || 0) > 15 * 60000 ? '<button class="btn sm ghost" data-d="planZurueck">Zurück in den Plan</button>' : ''}</div>
      </article>`;
    }).join('')}</div>` : `<p class="empty dr-leer">${alle.length ? 'Für diesen Tag ist nichts geplant.' : 'Lade eine fertig gesliced Datei hoch (3MF aus Bambu Studio oder G-Code für den Snapmaker) und leg Tag und Drucker fest.'}</p>`}
  </section>`;
}

/* ---- Datei lesen: 3MF (Zip) und G-Code ---- */
async function zipLesen(file) {
  const n = file.size;
  const ende = new DataView(await file.slice(Math.max(0, n - 65557)).arrayBuffer());
  let eocd = -1; for (let i = ende.byteLength - 22; i >= 0; i--) if (ende.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Die Datei ist keine gültige 3MF.');
  let anzahl = ende.getUint16(eocd + 10, true), cdGroesse = ende.getUint32(eocd + 12, true), cdStart = ende.getUint32(eocd + 16, true);
  if (cdStart === 0xFFFFFFFF || anzahl === 0xFFFF) {
    const loc = eocd - 20;
    if (loc >= 0 && ende.getUint32(loc, true) === 0x07064b50) { const off = Number(ende.getBigUint64(loc + 8, true)); const z = new DataView(await file.slice(off, off + 56).arrayBuffer()); anzahl = Number(z.getBigUint64(32, true)); cdGroesse = Number(z.getBigUint64(40, true)); cdStart = Number(z.getBigUint64(48, true)); }
  }
  const cd = new DataView(await file.slice(cdStart, cdStart + cdGroesse).arrayBuffer());
  const eintraege = {}; const dec = new TextDecoder(); let p = 0;
  for (let k = 0; k < anzahl && p + 46 <= cd.byteLength && cd.getUint32(p, true) === 0x02014b50; k++) {
    const methode = cd.getUint16(p + 10, true); let csize = cd.getUint32(p + 20, true), usize = cd.getUint32(p + 24, true);
    const nl = cd.getUint16(p + 28, true), xl = cd.getUint16(p + 30, true), kl = cd.getUint16(p + 32, true); let off = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nl));
    for (let q = p + 46 + nl; q + 4 <= p + 46 + nl + xl;) { const id = cd.getUint16(q, true), len = cd.getUint16(q + 2, true); if (id === 1) { let r = q + 4; if (usize === 0xFFFFFFFF) { usize = Number(cd.getBigUint64(r, true)); r += 8; } if (csize === 0xFFFFFFFF) { csize = Number(cd.getBigUint64(r, true)); r += 8; } if (off === 0xFFFFFFFF) off = Number(cd.getBigUint64(r, true)); } q += 4 + len; }
    eintraege[name] = { methode, csize, off }; p += 46 + nl + xl + kl;
  }
  const lesen = async (name, art = 'text') => {
    const e = eintraege[name]; if (!e) return null;
    const lh = new DataView(await file.slice(e.off, e.off + 30).arrayBuffer());
    const start = e.off + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
    let blob = file.slice(start, start + e.csize);
    if (e.methode === 8) blob = await new Response(blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    else if (e.methode !== 0) throw new Error('Die 3MF ist ungewöhnlich gepackt.');
    return art === 'text' ? blob.text() : blob;
  };
  return { namen: Object.keys(eintraege), lesen };
}
async function vorschau(blob) {
  try {
    const bmp = await createImageBitmap(blob); const s = Math.min(1, 240 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    const g = c.getContext('2d'); g.fillStyle = '#EEF2F7'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  } catch { return ''; }
}
const nummerieren = (objekte) => { const z = {}; objekte.forEach((o) => { z[o.name] = (z[o.name] || 0) + 1; }); const i = {}; return objekte.map((o) => (z[o.name] > 1 ? { ...o, name: `${o.name} ${(i[o.name] = (i[o.name] || 0) + 1)}` } : o)); };
const teilName = (n) => String(n || 'Teil').replace(/\.(stl|3mf|step|stp|obj)$/i, '').replace(/_id_\d+_copy_\d+$/i, '').replace(/_/g, ' ').trim() || 'Teil';
async function bambuLesen(file) {
  const z = await zipLesen(file);
  const platten = z.namen.map((x) => /^Metadata\/plate_(\d+)\.gcode$/.exec(x)).filter(Boolean).map((m) => Number(m[1])).sort((a, b) => a - b);
  if (!platten.length) throw new Error('In dieser 3MF steckt noch kein G-Code. In Bambu Studio erst slicen und dann „Druckplatte exportieren“ bzw. „Alle gesliced exportieren“ wählen.');
  const xml = await z.lesen('Metadata/slice_info.config');
  const doc = xml ? new DOMParser().parseFromString(xml, 'application/xml') : null;
  const out = [];
  for (const nr of platten) {
    const pl = doc ? [...doc.getElementsByTagName('plate')].find((p) => [...p.getElementsByTagName('metadata')].some((m) => m.getAttribute('key') === 'index' && m.getAttribute('value') === String(nr))) : null;
    const meta = (k) => (pl ? [...pl.getElementsByTagName('metadata')].find((m) => m.getAttribute('key') === k)?.getAttribute('value') : null);
    const objekte = nummerieren(pl ? [...pl.getElementsByTagName('object')].filter((o) => o.getAttribute('skipped') !== 'true').map((o) => ({ id: String(o.getAttribute('identify_id')), name: teilName(o.getAttribute('name')) })) : []);
    const filamente = pl ? [...pl.getElementsByTagName('filament')].map((f) => ({ idx: Number(f.getAttribute('id')) || 1, typ: f.getAttribute('type') || '', farbe: String(f.getAttribute('color') || '').slice(0, 7).toUpperCase(), gramm: Math.round((Number(f.getAttribute('used_g')) || 0) * 10) / 10 })) : [];
    const bild = (await z.lesen(`Metadata/plate_${nr}.png`, 'blob')) || (await z.lesen(`Metadata/plate_${nr}_small.png`, 'blob'));
    out.push({ platte: nr, dauerMin: Math.round((Number(meta('prediction')) || 0) / 60), gramm: Math.round((Number(meta('weight')) || filamente.reduce((s, f) => s + f.gramm, 0)) * 10) / 10, objekte, filamente, bild: bild ? await vorschau(bild) : '' });
  }
  return out;
}
async function gcodeLesen(file) {
  const kopf = await file.slice(0, 3_000_000).text(); const fuss = file.size > 3_000_000 ? await file.slice(-600_000).text() : '';
  const alles = kopf + '\n' + fuss; const w = (re) => (re.exec(alles) || [])[1];
  const zeit = w(/;\s*estimated printing time[^=]*=\s*([^\n]+)/i) || w(/;\s*total estimated time:\s*([^\n;]+)/i) || '';
  const sek = (zeit.match(/(\d+)\s*d/) ? 86400 * RegExp.$1 : 0) + (/(\d+)\s*h/.test(zeit) ? 3600 * Number(/(\d+)\s*h/.exec(zeit)[1]) : 0) + (/(\d+)\s*m(?!s)/.test(zeit) ? 60 * Number(/(\d+)\s*m(?!s)/.exec(zeit)[1]) : 0) + (/(\d+)\s*s/.test(zeit) ? Number(/(\d+)\s*s/.exec(zeit)[1]) : 0);
  const typen = String(w(/;\s*filament_type\s*=\s*([^\n]+)/) || '').split(';').map((s) => s.trim());
  const farben = String(w(/;\s*filament_colou?r\s*=\s*([^\n]+)/) || '').split(';').map((s) => s.trim().slice(0, 7).toUpperCase());
  const proTool = String(w(/;\s*filament used \[g\]\s*=\s*([^\n]+)/) || '').split(',').map((s) => Number(s.trim()) || 0);
  const filamente = proTool.map((g, i) => ({ idx: i + 1, typ: typen[i] || typen[0] || '', farbe: farben[i] || '', gramm: Math.round(g * 10) / 10 })).filter((f) => f.gramm > 0);
  const gesamt = Number(w(/;\s*total filament used \[g\]\s*=\s*([\d.]+)/)) || filamente.reduce((s, f) => s + f.gramm, 0);
  const namen = [...new Set([...kopf.matchAll(/EXCLUDE_OBJECT_DEFINE\s+NAME=['"]?([^\s'"]+)/g)].map((m) => m[1]))];
  let bild = ''; let best = 0;
  for (const m of kopf.matchAll(/; thumbnail(?:_PNG)? begin (\d+)x(\d+) \d+\r?\n([\s\S]*?); thumbnail(?:_PNG)? end/g)) {
    if (Number(m[1]) * Number(m[2]) <= best) continue; best = Number(m[1]) * Number(m[2]);
    try { const b64 = m[3].replace(/^;\s?/gm, '').replace(/\s+/g, ''); const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); bild = await vorschau(new Blob([bin], { type: 'image/png' })); } catch { /* ohne Bild */ }
  }
  return [{ platte: 1, dauerMin: Math.round(sek / 60), gramm: Math.round(gesamt * 10) / 10, objekte: nummerieren(namen.map((n) => ({ id: n, name: teilName(n) }))), filamente, bild }];
}

/* ---- Dialog: Druck einplanen / bearbeiten ---- */
function planDialog(job) {
  W.vollbild = null; W.neu = job ? { job } : { datei: null, platten: [], wahl: new Set() };
  $('drDlg').classList.add('wide'); planDialogRender(); I.openDialog($('drDlg'));
}
function planDialogRender() {
  const N = W.neu; const box = $('drBox'); const job = N.job;
  const auftraege = (S.kunden || []).filter((a) => !['abgeschlossen', 'abgesagt'].includes(a.status)).sort((a, b) => String(b.letzteAktivitaet || '').localeCompare(String(a.letzteAktivitaet || '')));
  const typ = job ? job.datei?.typ : N.typ;
  const druckerWahl = DRUCKER.filter((d) => !typ || (typ === '3mf' ? istBambu(d.id) : !istBambu(d.id)));
  const vorDrucker = job?.drucker || N.drucker || druckerWahl[0]?.id || '';
  const kopf = `<div class="dlg-head"><div class="ttl"><h2>${job ? 'Druck bearbeiten' : 'Druck einplanen'}</h2><p>${job ? esc(job.datei?.name || '') : 'Fertig gesliced Datei hochladen, Tag und Drucker wählen'}</p></div><button class="icon-btn" data-d="zu" aria-label="Schließen">${I.ICON.x}</button></div>`;
  const platten = !job && N.platten.length ? `<div class="dr-platten">${N.platten.map((p) => `<label class="dr-platte ${N.wahl.has(p.platte) ? 'an' : ''}"><input type="checkbox" data-d="platteWahl" value="${p.platte}" ${N.wahl.has(p.platte) ? 'checked' : ''} ${N.platten.length === 1 ? 'disabled' : ''}>
      ${p.bild ? `<img src="${esc(p.bild)}" alt="">` : ''}<span><b>${N.platten.length > 1 ? `Platte ${p.platte}` : 'Druckplatte'}</b><small>${esc(jobInfo(p) || 'keine Angaben in der Datei')}</small>
      ${p.objekte.length ? `<small>${esc(p.objekte.map((o) => o.name).join(', ')).slice(0, 220)}</small>` : '<small class="warn-t">Keine Teileliste gefunden: Nachdruck einzelner Teile geht dann nicht.</small>'}</span></label>`).join('')}</div>` : '';
  box.innerHTML = `${kopf}<form class="dlg-body" id="drPlanForm" autocomplete="off"><div class="form">
    ${job ? '' : `<label class="fld full">Datei (3MF aus Bambu Studio oder G-Code)<input type="file" name="datei" accept=".3mf,.gcode" ${N.laedt ? 'disabled' : ''}></label>`}
    ${N.lesen ? '<p class="note full">Datei wird gelesen …</p>' : ''}${N.fehler ? `<p class="warn-t full">${esc(N.fehler)}</p>` : ''}
    ${platten ? `<div class="full">${platten}</div>` : ''}
    ${job || N.platten.length ? `
    <label class="fld full">Name<input name="name" value="${esc(job?.name || N.name || '')}" required maxlength="80"></label>
    <label class="fld">Drucktag<input type="date" name="tag" value="${esc(job ? job.tag || '' : N.tag || heuteIso())}"></label>
    <label class="fld">Drucker<select name="drucker">${druckerWahl.map((d) => `<option ${d.id === vorDrucker ? 'selected' : ''}>${esc(d.id)}</option>`).join('')}</select></label>
    <label class="fld full">Für Auftrag<select name="auftrag"><option value="">Kein Auftrag (Lager / Etsy)</option>${auftraege.map((a) => `<option value="${esc(a.id)}" ${job?.auftragId === a.id ? 'selected' : ''}>${esc([a.name, a.anliegen].filter(Boolean).join(' · ').slice(0, 80))}</option>`).join('')}</select></label>
    <label class="fld full">Notiz<input name="notiz" value="${esc(job?.notiz || '')}" maxlength="200" placeholder="optional, z. B. Platte vorher reinigen"></label>` : ''}
    ${N.laedt ? `<div class="full dr-upload"><div class="dr-balken"><i style="transform:scaleX(${(N.prozent || 0) / 100})"></i></div><small class="note">Wird hochgeladen … ${Math.round(N.prozent || 0)} %</small></div>` : ''}
  </div><div class="actions">${job ? '<button type="button" class="btn ghost danger" data-d="planLoeschen">Löschen</button>' : ''}<button class="btn" ${(!job && !N.wahl.size) || N.laedt ? 'disabled' : ''}>${job ? 'Speichern' : N.wahl.size > 1 ? `${N.wahl.size} Drucke einplanen` : 'Einplanen'}</button></div></form>`;
}
async function dateiGewaehlt(file) {
  const N = W.neu; if (!N || N.job) return;
  const typ = /\.3mf$/i.test(file.name) ? '3mf' : /\.gcode$/i.test(file.name) ? 'gcode' : '';
  Object.assign(N, { datei: file, typ, platten: [], wahl: new Set(), fehler: '', lesen: true }); planDialogRender();
  try {
    if (!typ) throw new Error('Bitte eine .3mf oder .gcode Datei wählen.');
    if (file.size > 200 * 1024 * 1024) throw new Error('Die Datei ist größer als 200 MB.');
    N.platten = typ === '3mf' ? await bambuLesen(file) : await gcodeLesen(file);
    N.wahl = new Set(N.platten.map((p) => p.platte));
    N.name = file.name.replace(/\.(gcode\.)?3mf$|\.gcode$/i, '').replace(/_/g, ' ').slice(0, 80);
    const frei = DRUCKER.filter((d) => (typ === '3mf' ? istBambu(d.id) : !istBambu(d.id)));
    N.drucker = (frei.find((d) => !planJobs().some((j) => j.drucker === d.id && j.tag === heuteIso())) || frei[0])?.id;
  } catch (e) { N.fehler = errMsg(e); }
  N.lesen = false; planDialogRender();
}
async function planSpeichern(f) {
  const N = W.neu; const v = (k) => (f.elements[k]?.value || '').trim();
  const auftragId = v('auftrag'); const a = auftragId ? (S.kunden || []).find((x) => x.id === auftragId) : null;
  const gemeinsam = { name: v('name') || 'Druck', tag: v('tag'), drucker: v('drucker'), auftragId, auftragName: a ? a.name || '' : '', notiz: v('notiz') };
  if (N.job) { await I.patch('drucke', N.job.id, gemeinsam); $('drDlg').close(); toast('Gespeichert'); return; }
  const lib = await I.ladeBlob();
  N.laedt = true; N.prozent = 0; planDialogRender();
  try {
    const gid = I.uid('pl'); const safe = N.datei.name.replace(/[^\w.\-]+/g, '_').slice(-120);
    const blob = await lib.upload(`drucke/${gid}/${safe}`, N.datei, { access: 'public', handleUploadUrl: '/api/upload', headers: { 'X-LF-Intern': '1' }, multipart: N.datei.size > 30 * 1024 * 1024,
      onUploadProgress: (p) => { N.prozent = p.percentage; const bar = $('drBox').querySelector('.dr-upload i'); if (bar) bar.style.transform = `scaleX(${p.percentage / 100})`; const t = $('drBox').querySelector('.dr-upload small'); if (t) t.textContent = `Wird hochgeladen … ${Math.round(p.percentage)} %`; } });
    const gewaehlt = N.platten.filter((p) => N.wahl.has(p.platte));
    let i = 0;
    for (const p of gewaehlt) {
      const id = I.uid('d');
      await I.put('drucke', id, { quelle: 'plan', status: 'geplant', ...gemeinsam, name: gewaehlt.length > 1 ? `${gemeinsam.name} · Platte ${p.platte}` : gemeinsam.name,
        datei: { url: blob.url, name: N.datei.name, typ: N.typ, groesse: N.datei.size }, platte: p.platte, objekte: p.objekte, alleObjekte: p.objekte, skip: [], filamente: p.filamente,
        gramm: p.gramm, dauerMin: p.dauerMin, bild: p.bild, angelegt: new Date().toISOString(), reihenfolge: Date.now() + i++ });
    }
    W.tag = gemeinsam.tag || 'ohne';
    $('drDlg').close(); toast(gewaehlt.length > 1 ? `${gewaehlt.length} Drucke eingeplant` : 'Eingeplant');
  } catch (e) { N.laedt = false; N.fehler = errMsg(e); planDialogRender(); }
}
async function planStart(jobId) {
  const j = (S.drucke || []).find((x) => x.id === jobId); if (!j) return;
  const grund = kannDrucken(j); if (grund) { toast(grund, true); return; }
  if (!confirm(`Ist die Druckplatte von ${j.drucker} frei?\n\n„${j.name}“ wird jetzt an den Drucker geschickt und gestartet.${j.skip?.length ? `\n${j.skip.length} schon gute Teile werden übersprungen.` : ''}`)) return;
  try {
    const r = await api('/api/intern/werkstatt', { aktion: 'befehl', drucker: j.drucker, befehl: 'drucken', wert: { job: j.id } });
    W.laufend[r.id] = { drucker: j.drucker, befehl: 'drucken', zeit: Date.now(), name: j.name };
    await I.sync(); render(); takt();
    toast(`${j.name} wird an ${j.drucker} geschickt …${r.zuordnung?.length ? ` (${r.zuordnung.join(', ')})` : ''}`);
  } catch (e) { toast(errMsg(e), true); }
}
async function pruefAbschliessen(jobId, mitNachdruck) {
  const j = (S.drucke || []).find((x) => x.id === jobId); if (!j) return;
  const fehl = mitNachdruck ? [...(W.fehl[jobId] || [])] : [];
  try {
    if (fehl.length) {
      const alle = j.alleObjekte?.length ? j.alleObjekte : j.objekte || [];
      const neuObj = alle.filter((o) => fehl.includes(String(o.id)));
      const anteil = neuObj.length / Math.max(1, (j.objekte || []).length);
      const { id: _x, status: _s, gesendet: _g, gestartet: _st, fertig: _f, abzug: _a, slots: _sl, schnappschuss: _sn, ergebnis: _e, fehler: _fe, zuordnung: _z, startText: _t, ...basis } = j;
      await I.put('drucke', I.uid('d'), { ...basis, status: 'geplant', name: j.name.replace(/ · Nachdruck$/, '') + ' · Nachdruck', objekte: neuObj, alleObjekte: alle,
        skip: alle.filter((o) => !fehl.includes(String(o.id))).map((o) => o.id), tag: heuteIso(), nachdruckVon: j.nachdruckVon || j.id,
        gramm: Math.round((j.gramm || 0) * anteil * 10) / 10, dauerMin: Math.round((j.dauerMin || 0) * Math.max(anteil, 0.3)),
        filamente: (j.filamente || []).map((f) => ({ ...f, gramm: Math.round((f.gramm || 0) * anteil * 10) / 10 })), angelegt: new Date().toISOString(), reihenfolge: Date.now() });
    }
    await I.patch('drucke', jobId, { status: 'fertig', ergebnis: { gut: (j.objekte || []).length - fehl.length, fehl: (j.objekte || []).filter((o) => fehl.includes(String(o.id))).map((o) => o.name) }, geprueft: new Date().toISOString() });
    delete W.fehl[jobId];
    toast(fehl.length ? `${fehl.length} ${fehl.length === 1 ? 'Teil ist' : 'Teile sind'} für heute zum Nachdruck eingeplant` : 'Abgehakt');
  } catch (e) { toast(errMsg(e), true); }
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
    if (b.befehl === 'drucken') toast(e.ok ? `${b.drucker}: ${b.name || 'Druck'} ${e.text || 'gestartet'}` : `${b.drucker}: ${e.text || 'Start fehlgeschlagen'}`, !e.ok);
    else toast(e.ok ? `${b.drucker}: ${BEFEHL_TEXT[b.befehl] || b.befehl} ${e.text === 'bestätigt' ? 'bestätigt' : 'ausgeführt'}` : `${b.drucker}: ${e.text || 'Befehl fehlgeschlagen'}`, !e.ok);
    if (b.befehl === 'drucken') I.sync();
  }
  for (const [id, b] of Object.entries(W.laufend)) if (Date.now() - b.zeit > (b.befehl === 'drucken' ? 300000 : 45000)) { delete W.laufend[id]; toast(`${b.drucker}: keine Rückmeldung von der Druckerbrücke`, true); }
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
  const jobId = t.dataset.job || t.closest('[data-job]')?.dataset.job;
  if (d === 'planNeu') { planDialog(); return; }
  if (d === 'planTag') { W.tag = t.dataset.tag; render(); return; }
  if (d === 'planStart') { planStart(jobId); return; }
  if (d === 'planBearbeiten') { const j = (S.drucke || []).find((x) => x.id === jobId); if (j) planDialog(j); return; }
  if (d === 'planWieder') { I.patch('drucke', jobId, { status: 'geplant', tag: heuteIso(), fehler: '' }).catch((e) => toast(errMsg(e), true)); return; }
  if (d === 'planZurueck') { I.patch('drucke', jobId, { status: 'geplant', fehler: 'Der Druck hat nicht begonnen.' }).catch((e) => toast(errMsg(e), true)); return; }
  if (d === 'teil') { const s = W.fehl[jobId] || (W.fehl[jobId] = new Set()); const k = t.dataset.teil; if (s.has(k)) s.delete(k); else s.add(k); render(); return; }
  if (d === 'pruefOk' || d === 'pruefKeine') { pruefAbschliessen(jobId, false); return; }
  if (d === 'pruefNachdruck') { pruefAbschliessen(jobId, true); return; }
}
async function dialogKlick(e) {
  const t = e.target.closest('[data-d]'); if (!t) return;
  const d = t.dataset.d;
  try {
    if (d === 'zu') { $('drDlg').close(); return; }
    if (d === 'planLoeschen' && W.neu?.job) {
      const j = W.neu.job; if (!confirm(`„${j.name}“ aus dem Plan löschen?`)) return;
      await I.remove('drucke', j.id); $('drDlg').close(); toast('Gelöscht');
      if (j.datei?.url) api('/api/intern/werkstatt', { aktion: 'dateiLoeschen', url: j.datei.url }).catch(() => {});
      return;
    }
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
  if (f.id === 'drPlanForm') { e.preventDefault(); try { await planSpeichern(f); } catch (err) { toast(errMsg(err), true); } return; }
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
$('drBox')?.addEventListener('change', (e) => {
  if (e.target.name === 'datei' && e.target.files?.[0]) { dateiGewaehlt(e.target.files[0]); return; }
  if (e.target.dataset.d === 'platteWahl' && W.neu) { const n = Number(e.target.value); if (e.target.checked) W.neu.wahl.add(n); else W.neu.wahl.delete(n); const f = $('drPlanForm'); const keep = f ? { name: f.elements.name?.value, tag: f.elements.tag?.value, drucker: f.elements.drucker?.value } : {}; Object.assign(W.neu, keep); planDialogRender(); }
});
$('drDlg')?.addEventListener('close', () => { W.vollbild = null; if (W.neu && !W.neu.laedt) W.neu = null; });
document.addEventListener('visibilitychange', () => { if (!document.hidden && I.aktuelleAnsicht() === 'werkstatt') { liveHolen(); takt(); } });

window.LFWerkstatt = {
  render() { render(); },
  sichtbar() { if (I.aktuelleAnsicht() === 'werkstatt') { liveHolen(); takt(); } else clearTimeout(W.timer); },
  geaendert(cols) { if (cols.includes('drucke') && I.aktuelleAnsicht() === 'werkstatt') zeichnen(); },
};
})();
