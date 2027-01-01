/* LayerForm intern – Anfragen, Aufträge, Kundenstamm, Aufgaben, Kalkulator.
 * Läuft komplett im Browser; Daten kommen über /api/intern/* (nur mit gültiger Sitzung, HttpOnly-Cookie).
 * Alle Texte aus Kundendaten werden vor der Ausgabe mit esc() entschärft. */
(() => {
'use strict';

/* ===================== Grundlagen ===================== */
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const euro = (v) => (v == null || v === '' || isNaN(v)) ? '' : Number(v).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
const euro0 = (v) => Number(v || 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const norm = (s) => String(s || '').trim().toLowerCase();
const parseNum = (s) => { const t = String(s ?? '').trim().replace(/\s|€/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'); const v = parseFloat(t); return isFinite(v) ? v : null; };
const DAY = 86400000;
const todayStr = () => new Date().toLocaleDateString('sv-SE');
const plusDays = (n) => new Date(Date.now() + n * DAY).toLocaleDateString('sv-SE');
const daysSince = (iso) => iso ? Math.floor((Date.now() - new Date(iso).getTime()) / DAY) : 0;
const dmy = (iso) => iso ? new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
const dmyhm = (iso) => iso ? new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
const ago = (iso) => {
  if (!iso) return '';
  const d = (Date.now() - new Date(iso).getTime()) / DAY;
  if (d < 1 / 24) return 'gerade eben';
  if (d < 1) return `vor ${Math.max(1, Math.floor(d * 24))} Std.`;
  if (d < 2) return 'gestern';
  if (d < 14) return `vor ${Math.floor(d)} Tagen`;
  return dmy(iso);
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const stamp = () => new Date().toLocaleDateString('de-DE');
const intlPhone = (t) => { let d = String(t || '').replace(/[^\d+]/g, ''); if (d.startsWith('+')) d = d.slice(1); else if (d.startsWith('00')) d = d.slice(2); else if (d.startsWith('0')) d = '49' + d.slice(1); return d.length >= 8 ? d : ''; };
const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

const STATUS = [
  { id: 'anfrage', label: 'Anfrage', color: '#0A8FB0' },
  { id: 'angebot', label: 'Angebot', color: '#3B82F6' },
  { id: 'rechnung', label: 'Rechnung', color: '#DB2777' },
  { id: 'bezahlt', label: 'Bezahlt', color: '#10B981' },
  { id: 'druck', label: 'Im Druck', color: '#7C3AED' },
  { id: 'versandbereit', label: 'Versandbereit', color: '#F59E0B' },
  { id: 'abgeschlossen', label: 'Abgeschlossen', color: '#94A3B8' },
  { id: 'abgesagt', label: 'Abgesagt', color: '#EF4444' },
];
const ORDER = Object.fromEntries(STATUS.map((s, i) => [s.id, i]));
const SL = (id) => STATUS[ORDER[id]] || STATUS[0];
const LEGACY = { neu: 'anfrage', klaerung: 'anfrage', austausch: 'anfrage', zugesagt: 'rechnung', versendet: 'abgeschlossen' };
const DONE = new Set(['abgeschlossen', 'abgesagt']);
const BEZAHLT_AB = new Set(['bezahlt', 'druck', 'versandbereit', 'abgeschlossen']);
const KANAELE = ['Website', 'Preisrechner', 'E-Mail', 'Kleinanzeigen', 'Etsy', 'WhatsApp', 'Telefon', 'Persönlich', 'Sonstiges'];
const GOOGLE_BEWERTUNG = 'https://www.google.com/maps/search/?api=1&query=LayerForm+3D+Druck+Service+Bargteheide';
const MWST = 'Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.';
const SIGNATUR = 'Viele Grüße\nBenjamin Ridel\nLayerForm · www.layer-form.de';

const ICON = {
  home: '<svg viewBox="0 0 256 256" class="i"><path d="M219.31 108.68 139.31 28.68a16 16 0 0 0-22.62 0l-80 80A15.86 15.86 0 0 0 32 120v96a8 8 0 0 0 8 8h64a8 8 0 0 0 8-8v-56h32v56a8 8 0 0 0 8 8h64a8 8 0 0 0 8-8v-96a15.86 15.86 0 0 0-4.69-11.32ZM208 208h-48v-56a8 8 0 0 0-8-8h-48a8 8 0 0 0-8 8v56H48v-88l80-80 80 80Z"/></svg>',
  inbox: '<svg viewBox="0 0 256 256" class="i"><path d="M208 32H48a16 16 0 0 0-16 16v160a16 16 0 0 0 16 16h160a16 16 0 0 0 16-16V48a16 16 0 0 0-16-16Zm0 16v104h-33.37a15.89 15.89 0 0 0-11.31 4.69L144 176h-32l-19.31-19.31A15.86 15.86 0 0 0 81.37 152H48V48Zm0 160H48v-40h33.37L100.69 187.31A15.86 15.86 0 0 0 112 192h32a15.86 15.86 0 0 0 11.31-4.69L174.63 168H208v40Z"/></svg>',
  board: '<svg viewBox="0 0 256 256" class="i"><path d="M216 48H40a16 16 0 0 0-16 16v128a16 16 0 0 0 16 16h176a16 16 0 0 0 16-16V64a16 16 0 0 0-16-16ZM40 64h56v128H40Zm72 128V64h32v128Zm104 0h-56V64h56v128Z"/></svg>',
  users: '<svg viewBox="0 0 256 256" class="i"><path d="M117.25 157.92a60 60 0 1 0-66.5 0 95.83 95.83 0 0 0-47.22 37.71 8 8 0 1 0 13.4 8.74 80 80 0 0 1 134.14 0 8 8 0 0 0 13.4-8.74 95.83 95.83 0 0 0-47.22-37.71ZM40 108a44 44 0 1 1 44 44 44.05 44.05 0 0 1-44-44Zm210.14 98.7a8 8 0 0 1-11.07-2.33A79.83 79.83 0 0 0 172 168a8 8 0 0 1 0-16 44 44 0 1 0-16.34-84.87 8 8 0 1 1-5.94-14.85 60 60 0 0 1 55.53 105.64 95.83 95.83 0 0 1 47.22 37.71 8 8 0 0 1-2.33 11.07Z"/></svg>',
  check: '<svg viewBox="0 0 256 256" class="i"><path d="M173.66 98.34a8 8 0 0 1 0 11.32l-56 56a8 8 0 0 1-11.32 0l-24-24a8 8 0 0 1 11.32-11.32L112 148.69l50.34-50.35a8 8 0 0 1 11.32 0ZM224 48v160a16 16 0 0 1-16 16H48a16 16 0 0 1-16-16V48a16 16 0 0 1 16-16h160a16 16 0 0 1 16 16Zm-16 160V48H48v160h160Z"/></svg>',
  calc: '<svg viewBox="0 0 256 256" class="i"><path d="M80 120h96a8 8 0 0 0 8-8V64a8 8 0 0 0-8-8H80a8 8 0 0 0-8 8v48a8 8 0 0 0 8 8Zm8-48h80v32H88Zm112-48H56a16 16 0 0 0-16 16v176a16 16 0 0 0 16 16h144a16 16 0 0 0 16-16V40a16 16 0 0 0-16-16Zm0 192H56V40h144ZM100 148a12 12 0 1 1-12-12 12 12 0 0 1 12 12Zm40 0a12 12 0 1 1-12-12 12 12 0 0 1 12 12Zm40 0a12 12 0 1 1-12-12 12 12 0 0 1 12 12Zm-80 40a12 12 0 1 1-12-12 12 12 0 0 1 12 12Zm40 0a12 12 0 1 1-12-12 12 12 0 0 1 12 12Zm40 0a12 12 0 1 1-12-12 12 12 0 0 1 12 12Z"/></svg>',
  x: '<svg class="i" viewBox="0 0 256 256"><path d="M205.66 194.34a8 8 0 0 1-11.32 11.32L128 139.31l-66.34 66.35a8 8 0 0 1-11.32-11.32L116.69 128 50.34 61.66a8 8 0 0 1 11.32-11.32L128 116.69l66.34-66.35a8 8 0 0 1 11.32 11.32L139.31 128Z"/></svg>',
  chev: '<svg class="i chev" viewBox="0 0 256 256"><path d="m213.66 101.66-80 80a8 8 0 0 1-11.32 0l-80-80a8 8 0 0 1 11.32-11.32L128 164.69l74.34-74.35a8 8 0 0 1 11.32 11.32Z"/></svg>',
  arrow: '<svg class="i" viewBox="0 0 256 256"><path d="m221.66 133.66-72 72a8 8 0 0 1-11.32-11.32L196.69 136H40a8 8 0 0 1 0-16h156.69l-58.35-58.34a8 8 0 0 1 11.32-11.32l72 72a8 8 0 0 1 0 11.32Z"/></svg>',
  link: '<svg viewBox="0 0 256 256" class="i"><path d="M137.54 186.36a8 8 0 0 1 0 11.31l-9.94 10a56 56 0 0 1-79.22-79.27l24.12-24.12a56 56 0 0 1 76.81-2.28 8 8 0 1 1-10.64 12 40 40 0 0 0-54.85 1.63L59.7 139.72a40 40 0 0 0 56.58 56.58l9.94-9.94a8 8 0 0 1 11.32 0Zm70.08-138a56.08 56.08 0 0 0-79.22 0l-9.94 9.95a8 8 0 0 0 11.32 11.31l9.94-9.94a40 40 0 0 1 56.58 56.58l-24.12 24.14a40 40 0 0 1-54.85 1.6 8 8 0 1 0-10.64 12 56 56 0 0 0 76.81-2.26l24.12-24.12a56.08 56.08 0 0 0 0-79.24Z"/></svg>',
  cal: '<svg viewBox="0 0 256 256" class="i"><path d="M208 32h-24v-8a8 8 0 0 0-16 0v8H88v-8a8 8 0 0 0-16 0v8H48a16 16 0 0 0-16 16v160a16 16 0 0 0 16 16h160a16 16 0 0 0 16-16V48a16 16 0 0 0-16-16ZM72 48v8a8 8 0 0 0 16 0v-8h80v8a8 8 0 0 0 16 0v-8h24v32H48V48Zm136 160H48V96h160v112Z"/></svg>',
  user: '<svg viewBox="0 0 256 256" class="i"><path d="M230.92 212c-15.23-26.33-38.7-45.21-66.09-54.16a72 72 0 1 0-73.66 0c-27.39 8.94-50.86 27.82-66.09 54.16a8 8 0 1 0 13.85 8c18.84-32.56 52.14-52 89.07-52s70.23 19.44 89.07 52a8 8 0 1 0 13.85-8ZM72 96a56 56 0 1 1 56 56 56.06 56.06 0 0 1-56-56Z"/></svg>',
  mail: '<svg viewBox="0 0 256 256" class="i"><path d="M224 48H32a8 8 0 0 0-8 8v136a16 16 0 0 0 16 16h176a16 16 0 0 0 16-16V56a8 8 0 0 0-8-8Zm-20.57 16L128 133.15 52.57 64ZM216 192H40V74.19l82.59 75.71a8 8 0 0 0 10.82 0L216 74.19V192Z"/></svg>',
  note: '<svg viewBox="0 0 256 256" class="i"><path d="m227.31 73.37-44.68-44.69a16 16 0 0 0-22.63 0L36.69 152A15.86 15.86 0 0 0 32 163.31V208a16 16 0 0 0 16 16h44.69a15.86 15.86 0 0 0 11.31-4.69L227.31 96a16 16 0 0 0 0-22.63ZM92.69 208H48v-44.69l88-88L180.69 120ZM192 108.68 147.31 64l24-24L216 84.68Z"/></svg>',
  printer: '<svg viewBox="0 0 256 256" class="i"><path d="M208 32H48a16 16 0 0 0-16 16v160a16 16 0 0 0 16 16h160a16 16 0 0 0 16-16V48a16 16 0 0 0-16-16Zm0 176H48V48h160Zm-40-120H88a8 8 0 0 0-8 8v16a8 8 0 0 0 8 8h32v20h-8a8 8 0 0 0 0 16h32a8 8 0 0 0 0-16h-8v-20h32a8 8 0 0 0 8-8V96a8 8 0 0 0-8-8Zm-8 16H96v0h64Zm-96 80h128a8 8 0 0 0 0-16H64a8 8 0 0 0 0 16Z"/></svg>',
  spool: '<svg viewBox="0 0 256 256" class="i"><path d="M128 24C70.6 24 24 70.6 24 128s46.6 104 104 104 104-46.6 104-104S185.4 24 128 24Zm0 192a88 88 0 1 1 88-88 88.1 88.1 0 0 1-88 88Zm0-136a48 48 0 1 0 48 48 48.05 48.05 0 0 0-48-48Zm0 80a32 32 0 1 1 32-32 32 32 0 0 1-32 32Zm12-32a12 12 0 1 1-12-12 12 12 0 0 1 12 12Z"/></svg>',
  box: '<svg viewBox="0 0 256 256" class="i"><path d="m223.68 66.15-88-48.15a15.88 15.88 0 0 0-15.36 0l-88 48.17a16 16 0 0 0-8.32 14v95.64a16 16 0 0 0 8.32 14l88 48.17a15.88 15.88 0 0 0 15.36 0l88-48.17a16 16 0 0 0 8.32-14V80.18a16 16 0 0 0-8.32-14.03ZM128 32l80.34 44L128 120 47.66 76ZM40 90l80 43.78v85.79l-80-43.75Zm96 129.57v-85.75L216 90v85.78Z"/></svg>',
  clip: '<svg class="i" viewBox="0 0 256 256"><path d="M209.66 122.34a8 8 0 0 1 0 11.32l-82.05 82a56 56 0 0 1-79.2-79.21l99.26-100.72a40 40 0 1 1 56.61 56.55L105 193a24 24 0 1 1-34-34l83.3-84.62a8 8 0 1 1 11.4 11.22l-83.31 84.71a8 8 0 1 0 11.27 11.36L192.93 81A24 24 0 1 0 159 47L59.76 147.68a40 40 0 1 0 56.53 56.62l82.06-82a8 8 0 0 1 11.31.04Z"/></svg>',
};

/* ===================== Server ===================== */
let locked = true;
async function api(path, body) {
  let res;
  try {
    res = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-LF-Intern': '1' }, body: JSON.stringify(body || {}) });
  } catch { setOnline(false); const e = new Error('Keine Verbindung zum Server'); e.code = 'offline'; throw e; }
  setOnline(true);
  let data = null; try { data = await res.json(); } catch {}
  if (res.status === 401 && path !== '/api/intern/login' && !locked) showLock('Deine Sitzung ist abgelaufen. Bitte neu anmelden.');
  if (!res.ok) { const e = new Error(data?.error || 'Fehler ' + res.status); e.code = data?.code; e.status = res.status; throw e; }
  return data;
}
async function apiGet(path) {
  const res = await fetch(path, { method: 'GET', credentials: 'same-origin', headers: { 'X-LF-Intern': '1' } });
  let data = null; try { data = await res.json(); } catch {}
  if (res.status === 401 && !locked) showLock('Deine Sitzung ist abgelaufen. Bitte neu anmelden.');
  if (!res.ok) { const e = new Error(data?.error || 'Fehler ' + res.status); e.status = res.status; throw e; }
  return data;
}
function setOnline(ok) { const d = $('syncDot'); if (!d) return; d.classList.toggle('off', !ok); d.title = ok ? 'Verbunden' : 'Keine Verbindung'; }
const DB = '/api/intern/db';
const S = { kunden: [], kontakte: [], aufgaben: [], produkte: [], drucke: [], rechnungen: [], meta: {}, kalkverlauf: [], rev: null, loaded: false };
async function loadCol(col) { const r = await api(DB, { op: 'list', path: col }); return (r.docs || []).map((d) => ({ ...d.data, id: d.id })); }
function migrate(list) {
  for (const c of list) if (LEGACY[c.status]) c.status = LEGACY[c.status];
  return list;
}
let syncing = null;
async function sync(force = false) {
  if (syncing) return syncing;
  syncing = (async () => {
    const { rev } = await api(DB, { op: 'rev' });
    const cols = ['kunden', 'kontakte', 'aufgaben', 'produkte', 'drucke', 'rechnungen', 'meta'];
    const changed = cols.filter((c) => force || !S.rev || String(rev[c] ?? '0') !== String(S.rev[c] ?? '0'));
    if (!changed.length && S.loaded) return false;
    const results = await Promise.all(changed.map(loadCol));
    changed.forEach((c, i) => {
      if (c === 'meta') S.meta = Object.fromEntries(results[i].map((d) => [d.id, d]));
      else S[c] = c === 'kunden' ? migrate(results[i]) : results[i];
    });
    S.rev = rev; S.loaded = true;
    renderAll(changed);
    return true;
  })().finally(() => { syncing = null; });
  return syncing;
}
function upsertLocal(col, id, data) {
  if (col === 'meta') { S.meta[id] = { ...data, id }; return; }
  const list = S[col]; const i = list.findIndex((x) => x.id === id);
  const doc = { ...data, id };
  if (col === 'kunden' && LEGACY[doc.status]) doc.status = LEGACY[doc.status];
  if (i >= 0) list[i] = doc; else list.push(doc);
}
async function put(col, id, data) { const r = await api(DB, { op: 'set', path: `${col}/${id}`, data }); upsertLocal(col, id, r.data || data); renderAll([col]); return r.data || data; }
async function patch(col, id, data) { const r = await api(DB, { op: 'update', path: `${col}/${id}`, data }); upsertLocal(col, id, r.data); renderAll([col]); return r.data; }
async function remove(col, id) { await api(DB, { op: 'delete', path: `${col}/${id}` }); if (col !== 'meta') S[col] = S[col].filter((x) => x.id !== id); renderAll([col]); }
const errMsg = (e) => e?.status === 413 ? e.message : e?.code === 'offline' ? 'Keine Verbindung. Bitte Internet prüfen.' : (e?.message || 'Das hat nicht geklappt. Bitte erneut versuchen.');

let toastTimer;
function toast(msg, isErr = false) {
  const t = $('toast'); t.textContent = msg; t.className = 'toast show' + (isErr ? ' err' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = 'toast'; }, isErr ? 6000 : 3200);
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; }
  catch { const ta = document.createElement('textarea'); ta.value = t; document.body.append(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch {} ta.remove(); return ok; }
}
const kunde = (id) => S.kunden.find((x) => x.id === id);
const kontakt = (id) => S.kontakte.find((x) => x.id === id);
const kontaktVon = (a) => (a?.kontaktId && kontakt(a.kontaktId)) || (a?.email && S.kontakte.find((k) => norm(k.email) === norm(a.email))) || null;
const auftraegeVon = (k) => S.kunden.filter((a) => a.kontaktId === k.id || (k.email && norm(a.email) === norm(k.email)));
const paidDate = (c) => c.bezahltAm || c.statusSeit || c.letzteAktivitaet || '';
const eingang = (a) => a.anfrage?.eingang || a.statusSeit || a.letzteAktivitaet || '';
const telOf = (a) => a?.telefon || a?.anfrage?.telefon || kontaktVon(a)?.telefon || '';
const mailOf = (a) => a?.email || a?.anfrage?.email || kontaktVon(a)?.email || '';
const istBezahlt = (c) => BEZAHLT_AB.has(c.status) && !(c.zahlungNachLieferung && !c.bezahltAm);
const sumOf = (list) => list.reduce((s, c) => s + (Number(c.betrag) || 0), 0);

/* ===================== Anmeldung ===================== */
let setupToken = '';
function showLock(msg = '') {
  locked = true;
  $('lock').hidden = false; $('app').hidden = true;
  $('lockErr').textContent = msg;
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  setTimeout(() => (setupToken ? $('setupCode') : $('lockPw')).focus(), 50);
}
async function checkSession() {
  try {
    const s = await api('/api/intern/login', { op: 'status' });
    $('lockWarn').hidden = !s.passwortKurz;
    $('lockCode').hidden = !s.zweiFaktor;
    if (s.angemeldet) return startApp();
  } catch (e) { $('lockErr').textContent = e.code === 'offline' ? 'Server nicht erreichbar.' : e.message; }
  showLock($('lockErr').textContent);
}
$('lockForm').onsubmit = async (e) => {
  e.preventDefault();
  const btn = $('lockBtn'); btn.disabled = true; $('lockErr').textContent = '';
  try {
    if (setupToken) {
      await api('/api/intern/login', { op: 'einrichten', passwort: $('lockPw').value, einrichtung: setupToken, code: $('setupCode').value, merken: $('lockRemember').checked });
      setupToken = ''; $('lockSetup').hidden = true; $('lockStep1').hidden = false;
      $('lockPw').value = ''; $('setupCode').value = '';
      toast('Authenticator-App eingerichtet. Ab jetzt brauchst du beim Anmelden den Code.');
      return startApp();
    }
    const r = await api('/api/intern/login', { op: 'login', passwort: $('lockPw').value, code: $('lockCode').value, merken: $('lockRemember').checked });
    if (r.einrichten) {
      setupToken = r.einrichtung;
      $('setupQr').src = r.qr; $('setupKey').textContent = r.schluessel;
      $('lockStep1').hidden = true; $('lockSetup').hidden = false; $('lockBtn').textContent = 'Einrichtung bestätigen';
      setTimeout(() => $('setupCode').focus(), 50);
      return;
    }
    $('lockPw').value = ''; $('lockCode').value = '';
    startApp();
  } catch (err) {
    $('lockErr').textContent = err.message;
    if (err.code === 'expired') { setupToken = ''; $('lockSetup').hidden = true; $('lockStep1').hidden = false; $('lockBtn').textContent = 'Anmelden'; }
    if (!setupToken) $('lockCode').value = '';
  } finally { btn.disabled = false; }
};

/* ===================== Navigation ===================== */
const VIEWS = [
  { id: 'start', label: 'Übersicht', short: 'Start', icon: 'home' },
  { id: 'anfragen', label: 'Anfragen', short: 'Anfragen', icon: 'inbox' },
  { id: 'auftraege', label: 'Aufträge', short: 'Aufträge', icon: 'board' },
  { id: 'rechnungen', label: 'Rechnungen', short: 'Rechnung', icon: 'note' },
  { id: 'kunden', label: 'Kunden', short: 'Kunden', icon: 'users' },
  { id: 'aufgaben', label: 'Aufgaben', short: 'Aufgaben', icon: 'check' },
  { id: 'kalk', label: 'Kalkulator', short: 'Kalk', icon: 'calc' },
  { id: 'katalog', label: 'Produkte & Vorlagen', short: 'Katalog', icon: 'box' },
  { id: 'werkstatt', label: 'Drucker', short: 'Drucker', icon: 'printer' },
];
let view = 'start';
function renderNav() {
  const nNeu = S.kunden.filter((a) => a.status === 'anfrage').length;
  const nTask = S.aufgaben.filter((a) => !a.erledigt && a.faellig && a.faellig <= todayStr()).length;
  const badge = (v) => (v.id === 'anfragen' && nNeu ? `<span class="badge">${nNeu}</span>` : v.id === 'aufgaben' && nTask ? `<span class="badge">${nTask}</span>` : '');
  $('tabs').innerHTML = VIEWS.map((v) => `<button data-view="${v.id}" ${v.id === view ? 'aria-current="page"' : ''}>${esc(v.label)}${badge(v)}</button>`).join('');
  $('bottomnav').innerHTML = VIEWS.map((v) => `<button data-view="${v.id}" ${v.id === view ? 'aria-current="page"' : ''}>${ICON[v.icon]}<span>${esc(v.short)}</span>${badge(v)}</button>`).join('');
}
function go(v, opts = {}) {
  if (!VIEWS.some((x) => x.id === v)) v = 'start';
  view = v;
  for (const x of VIEWS) $('v-' + x.id).hidden = x.id !== v;
  renderNav(); renderView();
  window.LFWerkstatt?.sichtbar();
  if (!opts.keepScroll) window.scrollTo({ top: 0 });
  try { sessionStorage.setItem('lf-view', v); } catch {}
}
document.addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b && (b.closest('#tabs') || b.closest('#bottomnav') || b.dataset.go !== undefined)) go(b.dataset.view); });
function renderView() {
  if (view === 'start') renderStart();
  else if (view === 'anfragen') renderAnfragen();
  else if (view === 'auftraege') renderAuftraege();
  else if (view === 'rechnungen') renderRechnungen();
  else if (view === 'kunden') renderKunden();
  else if (view === 'aufgaben') renderAufgaben();
  else if (view === 'kalk') renderKalk();
  else if (view === 'katalog') renderKatalog();
  else if (view === 'werkstatt') window.LFWerkstatt?.render();
}
function renderAll(changed = []) {
  if (!S.loaded) return;
  try { window.LFWerkstatt?.geaendert(changed); } catch (e) { console.warn(e); }
  renderNav();
  const sec = $('v-' + view), ae = document.activeElement;
  const typing = ae && sec && sec.contains(ae) && /INPUT|TEXTAREA|SELECT/.test(ae.tagName);
  if (view === 'kalk') renderResult(); else if (!typing) renderView();
  if ($('auftragDlg').open && openId) refreshAuftrag();
  if ($('kundeDlg').open && openKundeId) refreshKunde();
}

/* Menü */
$('menuBtn').onclick = (e) => { e.stopPropagation(); const m = $('menu'); m.hidden = !m.hidden; $('menuBtn').setAttribute('aria-expanded', String(!m.hidden)); };
document.addEventListener('click', (e) => { if (!e.target.closest('#menu') && !e.target.closest('#menuBtn')) $('menu').hidden = true; });
$('menu').onclick = async (e) => {
  const b = e.target.closest('button[data-m]'); if (!b) return;
  $('menu').hidden = true;
  try {
    switch (b.dataset.m) {
      case 'sync': await sync(true); toast('Aktualisiert'); break;
      case 'kundenstamm': {
        const r = await api(DB, { op: 'kundenstamm' });
        await sync(true);
        toast(`${r.verknuepft} Aufträge verknüpft, ${r.neu} neue Kunden angelegt.`);
        break;
      }
      case 'jarvis': await jarvisDialog(); break;
      case 'export': await exportData(); break;
      case 'import': $('importFile').click(); break;
      case 'logout': await api('/api/intern/login', { op: 'abmelden' }); location.reload(); break;
      case 'logoutAll':
        if (!confirm('Auf allen Geräten abmelden? Auch dieses Gerät wird abgemeldet.')) return;
        await api('/api/intern/login', { op: 'ueberall-abmelden' }); location.reload(); break;
    }
  } catch (err) { toast(errMsg(err), true); }
};
async function exportData() {
  const sammlungen = {};
  for (const c of ['kunden', 'kontakte', 'aufgaben', 'produkte', 'lager', 'drucke', 'rechnungen', 'kalkverlauf', 'meta']) sammlungen[c] = (await loadCol(c)).map(({ id, ...data }) => ({ id, data }));
  const blob = new Blob([JSON.stringify({ quelle: 'LayerForm intern', erstellt: new Date().toISOString(), sammlungen }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `layerform-intern-${todayStr()}.json`; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
$('importFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  let j; try { j = JSON.parse(await f.text()); } catch { toast('Die Datei ist kein gültiges JSON.', true); return; }
  const cols = j.sammlungen || j; const allowed = ['kunden', 'kontakte', 'aufgaben', 'produkte', 'lager', 'drucke', 'kalkverlauf', 'meta', 'posteingang']; // Rechnungen sind festgeschrieben und werden nicht zurückgespielt
  const items = allowed.flatMap((c) => (Array.isArray(cols[c]) ? cols[c] : []).map((x) => ({ c, ...x }))).filter((x) => x.id && x.data);
  if (!items.length) { toast('In der Datei wurden keine Daten gefunden.', true); return; }
  if (!confirm(`${items.length} Einträge importieren? Vorhandene Einträge mit gleicher ID werden überschrieben.`)) return;
  let n = 0;
  for (const x of items) { try { await api(DB, { op: 'set', path: `${x.c}/${x.id}`, data: x.data }); n++; } catch {} }
  await sync(true);
  toast(`Import fertig: ${n} von ${items.length} Einträgen übernommen.`);
};
$('newBtn').onclick = () => openAuftrag(null);

/* ===================== Heute zu tun ===================== */
function taskFor(c) {
  if (DONE.has(c.status)) return null;
  const wv = c.wiedervorlage, t0 = todayStr();
  if (wv && wv <= t0) return { c, prio: 0, text: c.naechster || 'Wiedervorlage', sub: wv < t0 ? `fällig seit ${dmy(wv)}` : 'heute fällig', late: wv < t0 };
  if (c.neu && c.status !== 'anfrage') return { c, prio: 1, text: 'Neue Nachricht beantworten', sub: ago(c.letzteAktivitaet), late: daysSince(c.letzteAktivitaet) >= 1 };
  if (wv && wv > t0) return null;
  const d = daysSince(c.statusSeit || c.letzteAktivitaet);
  const t = (text, sub, late = false, prio = 5) => ({ c, prio, text: c.naechster || text, sub, late });
  switch (c.status) {
    case 'anfrage': {
      if (c.neu) return t('Anfrage beantworten', d ? `seit ${plural(d, 'Tag', 'Tagen')} offen` : 'heute eingegangen', d >= 1, 2);
      const a = daysSince(c.letzteAktivitaet);
      return a >= 3 ? t('Nachhaken', `keine Bewegung seit ${a} Tagen`, a >= 7, 4) : null;
    }
    case 'angebot': return d >= 4 ? t('Zum Angebot nachfragen', `Angebot seit ${d} Tagen offen`, d >= 10, 4) : null;
    case 'rechnung': return d >= 7 ? t('Zahlung prüfen', `Rechnung seit ${d} Tagen offen`, d >= 14, 3) : null;
    case 'bezahlt': return t('Druck starten', d ? `bezahlt seit ${plural(d, 'Tag', 'Tagen')}` : 'heute bezahlt', d >= 2, 1);
    case 'druck': return d >= 3 ? t('Druck prüfen', `im Druck seit ${d} Tagen`, d >= 5, 5) : null;
    case 'versandbereit': return t('Versenden oder übergeben', d ? `bereit seit ${plural(d, 'Tag', 'Tagen')}` : 'heute fertig', d >= 2, 1);
  }
  return null;
}
function heuteListe() {
  const t0 = todayStr();
  const own = S.aufgaben.filter((a) => !a.erledigt && a.faellig && a.faellig <= t0).map((a) => ({
    aufgabe: a, c: kunde(a.kundeId), prio: 0, text: a.titel, sub: a.faellig < t0 ? `fällig seit ${dmy(a.faellig)}` : 'heute fällig', late: a.faellig < t0,
  }));
  return [...own, ...S.kunden.map(taskFor).filter(Boolean)].sort((a, b) => (b.late - a.late) || (a.prio - b.prio));
}
const taskHtml = (k) => `<button class="task" ${k.c ? `data-open="${esc(k.c.id)}"` : 'data-view="aufgaben" data-go'}><span class="lbl"><b>${esc(k.text)}</b><small>${k.c ? esc(k.c.name || k.c.email || 'Kunde') + ' · ' : ''}${esc(k.sub)}</small></span><span class="chip ${k.late ? 'warn' : 'cy'}">${esc(k.aufgabe ? 'Aufgabe' : SL(k.c.status).label)}</span></button>`;

/* ===================== Übersicht ===================== */
let showAllTasks = false;
function renderStart() {
  const box = $('v-start'); if (!S.loaded) return;
  const now = new Date(), ym = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const paid = S.kunden.filter((c) => istBezahlt(c) && Number(c.betrag) > 0);
  const monat = (d) => paid.filter((c) => String(paidDate(c)).slice(0, 7) === ym(d));
  const diesM = monat(now), vorM = monat(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  const sDies = sumOf(diesM), sVor = sumOf(vorM);
  const delta = sVor > 0 ? Math.round((sDies - sVor) / sVor * 100) : null;
  const anfr = S.kunden.filter((c) => c.status === 'anfrage');
  const anfrNeu = anfr.filter((c) => c.neu).length;
  const ang = S.kunden.filter((c) => c.status === 'angebot');
  const rech = S.kunden.filter((c) => c.status === 'rechnung');
  const rechAlt = rech.filter((c) => daysSince(c.statusSeit) > 14).length;
  const tasks = heuteListe();
  const shown = showAllTasks ? tasks : tasks.slice(0, 6);

  // Pipeline
  const pipe = STATUS.filter((s) => !DONE.has(s.id)).map((s) => { const l = S.kunden.filter((c) => c.status === s.id); return { s, n: l.length, sum: sumOf(l) }; });
  const maxN = Math.max(1, ...pipe.map((p) => p.n));
  // 12 Monate
  const months = [...Array(12)].map((_, i) => new Date(now.getFullYear(), now.getMonth() - 11 + i, 1));
  const vals = months.map((d) => sumOf(monat(d)));
  const maxV = Math.max(1, ...vals);
  const used = vals.filter((v) => v > 0);
  const avg = used.length ? used.reduce((a, b) => a + b, 0) / used.length : 0;
  const MON = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
  // Kennzahlen 90 Tage
  const seit90 = Date.now() - 90 * DAY;
  const inq90 = S.kunden.filter((c) => new Date(eingang(c)).getTime() >= seit90);
  const won90 = inq90.filter((c) => BEZAHLT_AB.has(c.status)).length;
  const lost90 = inq90.filter((c) => c.status === 'abgesagt').length;
  const quote = won90 + lost90 ? Math.round(won90 / (won90 + lost90) * 100) : null;
  const avgOrder = paid.length ? sumOf(paid) / paid.length : 0;
  const kanal = {}; for (const c of inq90) { const k = c.kanal || 'Sonstiges'; kanal[k] = (kanal[k] || 0) + 1; }
  const kanalList = Object.entries(kanal).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const maxK = Math.max(1, ...kanalList.map((k) => k[1]));
  const neueste = [...anfr].sort((a, b) => String(eingang(b)).localeCompare(String(eingang(a)))).slice(0, 5);
  const work = S.kunden.filter((c) => ['bezahlt', 'druck', 'versandbereit'].includes(c.status)).sort((a, b) => ORDER[b.status] - ORDER[a.status]);
  const gm = S.meta.gmail;
  const hallo = now.getHours() < 11 ? 'Guten Morgen' : now.getHours() < 18 ? 'Hallo' : 'Guten Abend';

  box.innerHTML = `
  <div class="view-head"><div><h1>${hallo}, Benjamin</h1><p>${esc(now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' }))} · ${tasks.length ? plural(tasks.length, 'Punkt', 'Punkte') + ' für heute' : 'heute ist nichts fällig'}</p></div>
    <p class="note">${gm?.letzterAbgleich ? `Gmail-Abgleich ${esc(ago(gm.letzterAbgleich))}` : 'Gmail-Abgleich noch nicht gelaufen'}</p></div>
  <div class="grid g-kpi">
    <button class="kpi hero" data-view="auftraege" data-go><p>Umsatz ${esc(now.toLocaleDateString('de-DE', { month: 'long' }))}</p><b>${esc(euro(sDies) || '0,00 €')}</b><small>${delta == null ? `Vormonat ${esc(euro0(sVor))}` : `<span class="${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta)} %</span> zum Vormonat (${esc(euro0(sVor))})`}</small></button>
    <button class="kpi" data-view="anfragen" data-go><p>Offene Anfragen</p><b>${anfr.length}</b><small>${anfrNeu ? `<span class="up">${anfrNeu} neu</span> · ` : ''}${anfr.length ? 'älteste ' + esc(ago(anfr.map(eingang).sort()[0])) : 'alles beantwortet'}</small></button>
    <button class="kpi" data-view="auftraege" data-go><p>Offene Angebote</p><b>${esc(euro0(sumOf(ang)))}</b><small>${plural(ang.length, 'Angebot', 'Angebote')} warten auf Antwort</small></button>
    <button class="kpi" data-view="auftraege" data-go><p>Offene Rechnungen</p><b>${esc(euro0(sumOf(rech)))}</b><small>${plural(rech.length, 'Rechnung', 'Rechnungen')}${rechAlt ? ` · <span class="down">${rechAlt} über 14 Tage</span>` : ''}</small></button>
  </div>
  <div class="grid g-2" style="margin-top:14px">
    <section class="panel todo"><h2>Heute zu tun <small>${plural(tasks.length, 'Punkt', 'Punkte')}</small></h2>
      ${tasks.length ? shown.map(taskHtml).join('') : '<p class="empty">Nichts fällig. Neue Anfragen und Antworten erscheinen hier automatisch.</p>'}
      ${tasks.length > 6 ? `<button class="link-btn" style="margin-top:10px" data-a="allTasks">${showAllTasks ? 'Weniger anzeigen' : `Alle ${tasks.length} anzeigen`}</button>` : ''}
    </section>
    <section class="panel"><h2>Pipeline <small>Anzahl · Wert</small></h2>
      <div class="pipe">${pipe.map((p) => `<button data-view="${p.s.id === 'anfrage' ? 'anfragen' : 'auftraege'}" data-go data-stage="${p.s.id}"><span class="lab"><span class="dot" style="background:${p.s.color}"></span>${esc(p.s.label)}</span><span class="track"><span class="fill" style="width:${Math.round(p.n / maxN * 100)}%;background:${p.s.color}"></span></span><span class="val">${p.n} <small>· ${esc(euro0(p.sum))}</small></span></button>`).join('')}</div>
      <div class="mini-stats">
        <div><span>Abschlussquote 90 T.</span><b>${quote == null ? '–' : quote + ' %'}</b></div>
        <div><span>Ø Auftragswert</span><b>${esc(euro0(avgOrder))}</b></div>
        <div><span>Kunden</span><b>${S.kontakte.length}</b></div>
      </div>
    </section>
  </div>
  <div class="grid g-2" style="margin-top:14px">
    <section class="panel"><h2>Umsatz letzte 12 Monate <small>bezahlte Aufträge · Ø ${esc(euro0(avg))}</small></h2>
      <div class="chart" role="img" aria-label="Umsatz der letzten 12 Monate">
        ${avg > 0 ? `<div class="avg" style="bottom:${Math.round(avg / maxV * 100)}%"><span>Ø</span></div>` : ''}
        ${months.map((d, i) => `<button class="bar${i === 11 ? ' cur' : ''}" aria-label="${esc(MON[d.getMonth()])} ${d.getFullYear()}: ${esc(euro(vals[i]) || '0 €')}"><span class="tip">${esc(MON[d.getMonth()])} ${d.getFullYear()} · ${esc(euro(vals[i]) || '0,00 €')}</span><i style="height:${vals[i] ? Math.max(2, Math.round(vals[i] / maxV * 100)) : 0}%"></i></button>`).join('')}
      </div>
      <div class="chart-x">${months.map((d) => `<span>${esc(MON[d.getMonth()])}</span>`).join('')}</div>
    </section>
    <section class="panel"><h2>Anfragen nach Kanal <small>letzte 90 Tage · ${inq90.length}</small></h2>
      ${kanalList.length ? `<div class="pipe">${kanalList.map(([k, n]) => `<button data-view="anfragen" data-go><span class="lab">${esc(k)}</span><span class="track"><span class="fill" style="width:${Math.round(n / maxK * 100)}%"></span></span><span class="val">${n}</span></button>`).join('')}</div>` : '<p class="empty">Noch keine Anfragen in den letzten 90 Tagen.</p>'}
    </section>
  </div>
  <div class="grid g-2" style="margin-top:14px">
    <section class="panel"><h2>Neueste Anfragen <button class="link-btn" data-view="anfragen" data-go>Alle anzeigen</button></h2>
      ${neueste.length ? `<div class="rows">${neueste.map((c) => `<button class="row" data-open="${esc(c.id)}">${c.neu ? '<span class="new-dot"></span>' : ''}<span class="main"><b><span>${esc(c.name || c.email || 'Unbekannt')}</span></b><small>${esc(c.anliegen || '')}</small></span><span class="side"><span class="chip">${esc(c.kanal || '')}</span><small>${esc(ago(eingang(c)))}</small></span></button>`).join('')}</div>` : '<p class="empty">Keine offenen Anfragen.</p>'}
    </section>
    <section class="panel"><h2>In Arbeit <small>${work.length}</small></h2>
      ${work.length ? `<div class="rows">${work.slice(0, 6).map((c) => `<button class="row" data-open="${esc(c.id)}"><span class="dot" style="background:${SL(c.status).color}"></span><span class="main"><b><span>${esc(c.name || 'Unbekannt')}</span></b><small>${esc(SL(c.status).label)} · ${esc(c.anliegen || '')}</small></span><span class="side"><b>${esc(euro(c.betrag))}</b></span></button>`).join('')}</div>` : '<p class="empty">Gerade nichts in Arbeit.</p>'}
    </section>
  </div>`;
}
$('v-start').addEventListener('click', (e) => {
  const o = e.target.closest('[data-open]'); if (o) { openAuftrag(o.dataset.open); return; }
  const st = e.target.closest('[data-stage]'); if (st) stageFilter = st.dataset.stage === 'anfrage' ? stageFilter : st.dataset.stage;
  if (e.target.closest('[data-a="allTasks"]')) { showAllTasks = !showAllTasks; renderStart(); }
});

/* ===================== Seitenweise Listen ===================== */
function pager(total, page, per, key) {
  const pages = Math.max(1, Math.ceil(total / per));
  if (pages <= 1) return total ? `<div class="pager"><span class="info">${total} ${total === 1 ? 'Eintrag' : 'Einträge'}</span></div>` : '';
  const nums = [];
  for (let i = 1; i <= pages; i++) if (i === 1 || i === pages || Math.abs(i - page) <= 2) nums.push(i); else if (nums[nums.length - 1] !== '…') nums.push('…');
  return `<div class="pager" data-pager="${key}">
    <button data-p="${page - 1}" ${page <= 1 ? 'disabled' : ''} aria-label="Vorherige Seite">‹</button>
    ${nums.map((n) => n === '…' ? '<span class="note">…</span>' : `<button data-p="${n}" ${n === page ? 'aria-current="page"' : ''}>${n}</button>`).join('')}
    <button data-p="${page + 1}" ${page >= pages ? 'disabled' : ''} aria-label="Nächste Seite">›</button>
    <span class="info">${(page - 1) * per + 1}–${Math.min(total, page * per)} von ${total}</span></div>`;
}

/* ===================== Anfragen ===================== */
const AF = { q: '', filter: 'alle', page: 1, open: new Set(), status: 'offen' };
const FELD = [
  ['quelle', 'Eingang über'], ['themen', 'Thema'], ['kundentyp', 'Kundentyp'], ['firma', 'Firma'], ['vorname', 'Vorname'], ['nachname', 'Nachname'],
  ['email', 'E-Mail'], ['telefon', 'Telefon'], ['strasse', 'Straße'], ['plz', 'PLZ'], ['ort', 'Ort'], ['stueckzahl', 'Stückzahl'], ['wunschtermin', 'Wunschtermin'],
  ['material', 'Material'], ['filament', 'Filament'], ['farbe', 'Farbe'], ['qualitaet', 'Qualität'], ['infill', 'Infill %'], ['richtpreis', 'Richtpreis Rechner'],
  ['bestellnummer', 'Bestellnummer'], ['artikel', 'Artikel'], ['lieferadresse', 'Lieferadresse'], ['betreff', 'Betreff'], ['eingang', 'Eingegangen'],
];
function feldWert(k, v) {
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '';
  if (k === 'eingang') return dmyhm(v);
  if (k === 'kundentyp') return v === 'unternehmen' ? 'Unternehmen' : v === 'privat' ? 'Privat' : v;
  if (k === 'betrag') return euro(v);
  if (Array.isArray(v)) return v.join(', ');
  return String(v);
}
function anfrageFelder(a) {
  const f = a.anfrage || {};
  const g = { ...f };
  const name = [g.vorname, g.nachname].filter(Boolean).join(' ');
  const adresse = [g.strasse, [g.plz, g.ort].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const felder = FELD.flatMap(([k, label]) => {
    if (k === 'vorname') return name ? [['name', 'Name']] : [];
    if (k === 'nachname' || k === 'plz' || k === 'ort') return [];
    if (k === 'strasse') return adresse ? [['adresse', 'Adresse']] : [];
    return [[k, label]];
  });
  g.name = name; g.adresse = adresse;
  const out = felder.map(([k, label]) => [label, feldWert(k, g[k])]).filter(([, v]) => v);
  if (!a.anfrage) {
    for (const [label, v] of [['E-Mail', a.email], ['Telefon', a.telefon], ['Firma', a.firma], ['Adresse', a.adresse], ['Kanal', a.kanal]]) if (v) out.push([label, v]);
  }
  return out;
}
function kurzLink(l) {
  try { return new URL(l).hostname.replace(/^(www|eu|de|store)\./g, '').replace(/^(www|eu|de|store)\./g, ''); } catch { return 'Link'; }
}
function anfrageDetails(a) {
  const felder = anfrageFelder(a);
  const nachricht = a.anfrage?.nachricht || (!a.anfrage ? a.notiz : '');
  const platten = Array.isArray(a.anfrage?.platten) ? a.anfrage.platten : [];
  const dateien = [...(a.dateien || []), ...(a.anhaenge || [])].filter((d) => d && /^https:\/\//i.test(String(d.url || '')));
  const links = (Array.isArray(a.anfrage?.links) ? a.anfrage.links : []).map(String).filter((l) => /^https?:\/\/[^\s"'<>]+$/i.test(l));
  return `${felder.length ? `<div class="fields">${felder.map(([l, v]) => `<div class="field"><span>${esc(l)}</span><b>${esc(v)}</b></div>`).join('')}</div>` : ''}
    ${platten.length ? `<div><span class="lbl">Teile aus dem Preisrechner</span><table class="pos"><thead><tr><th>Platte</th><th>Teile</th></tr></thead><tbody>${platten.map((p) => `<tr><td>${esc(p.plate)}</td><td style="text-align:left">${(p.items || []).map((i) => `${esc(i.qty)} × ${esc(i.name)}`).join('<br>')}</td></tr>`).join('')}</tbody></table></div>` : ''}
    ${nachricht ? `<div><span class="lbl">Nachricht des Kunden</span><div class="msgbox">${esc(nachricht)}</div></div>` : ''}
    ${links.length ? `<div><span class="lbl">Links</span><div class="files">${links.map((l) => `<a href="${esc(l)}" target="_blank" rel="noopener noreferrer" title="${esc(l)}">${ICON.link}<span>${esc(kurzLink(l))}</span><small>öffnen ↗</small></a>`).join('')}</div></div>` : ''}
    ${dateien.length ? `<div><span class="lbl">Dateien</span><div class="files">${dateien.map((d) => `<a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">${ICON.clip}<span>${esc(d.name || 'Datei')}</span></a>`).join('')}</div></div>` : ''}`;
}
function renderAnfragen() {
  const box = $('v-anfragen');
  const base = S.kunden.filter((a) => AF.status === 'offen' ? a.status === 'anfrage' : true);
  const counts = { alle: base.length, neu: base.filter((a) => a.neu).length };
  for (const k of KANAELE) counts[k] = base.filter((a) => (a.kanal || 'Sonstiges') === k).length;
  const q = norm(AF.q);
  let list = base.filter((a) => AF.filter === 'alle' || (AF.filter === 'neu' ? a.neu : (a.kanal || 'Sonstiges') === AF.filter));
  if (q) list = list.filter((a) => [a.name, a.email, a.telefon, a.firma, a.anliegen, a.kundennr, a.anfrage?.nachricht].some((f) => norm(f).includes(q)));
  list.sort((a, b) => String(eingang(b)).localeCompare(String(eingang(a))));
  const per = 10, pages = Math.max(1, Math.ceil(list.length / per));
  if (AF.page > pages) AF.page = pages;
  const pageItems = list.slice((AF.page - 1) * per, AF.page * per);
  const chips = [['alle', 'Alle'], ['neu', 'Neu'], ...KANAELE.filter((k) => counts[k]).map((k) => [k, k])];
  box.innerHTML = `<div class="view-head"><div><h1>Anfragen</h1><p>${plural(base.length, AF.status === 'offen' ? 'offene Anfrage' : 'Vorgang', AF.status === 'offen' ? 'offene Anfragen' : 'Vorgänge')} · neueste zuerst · 10 pro Seite</p></div>
    <div class="actions"><label class="toggle"><input type="checkbox" id="afAll" ${AF.status === 'alle' ? 'checked' : ''}> auch bearbeitete zeigen</label><button class="btn sm" data-a="new">+ Anfrage erfassen</button></div></div>
    <div class="toolbar"><input class="search" id="afSearch" type="search" placeholder="Name, E-Mail, Nachricht, Kundennummer …" value="${esc(AF.q)}" aria-label="Anfragen durchsuchen"></div>
    <div class="filters" style="margin-bottom:12px">${chips.map(([k, l]) => `<button data-f="${esc(k)}" aria-pressed="${AF.filter === k}">${esc(l)} <span class="note">${counts[k] ?? 0}</span></button>`).join('')}</div>
    <section class="panel" style="padding:6px 12px">${pageItems.length ? pageItems.map((a) => {
      const open = AF.open.has(a.id);
      const preview = a.anfrage?.nachricht || a.anliegen || '';
      return `<div class="inq${open ? ' open' : ''}" data-id="${esc(a.id)}">
        <button class="inq-head" data-toggle aria-expanded="${open}">${a.neu ? '<span class="new-dot" title="neu"></span>' : `<span class="dot" style="background:${AF.status === 'alle' ? SL(a.status).color : 'rgba(17,28,46,.18)'}"></span>`}
          <span class="who"><b>${esc(a.name || a.email || 'Unbekannt')}${a.firma ? ` <span class="note">· ${esc(a.firma)}</span>` : ''}</b><small>${esc(String(preview).replace(/\s+/g, ' ').slice(0, 140))}</small></span>
          <span class="meta">${AF.status === 'alle' ? `<span class="chip">${esc(SL(a.status).label)}</span>` : ''}<span class="chip">${esc(a.kanal || '–')}</span>${a.betrag ? `<span class="chip cy">${esc(euro(a.betrag))}</span>` : ''}${(a.dateien || []).length ? `<span class="chip">${ICON.clip}${(a.dateien || []).length}</span>` : ''}</span>
          <span class="when">${esc(ago(eingang(a)))}<br>${ICON.chev}</span></button>
        ${open ? `<div class="inq-body">${anfrageDetails(a)}
          <div class="actions"><button class="btn sm" data-a="open">Öffnen</button><select class="status-sel" data-a="tplsel" aria-label="Mit Vorlage antworten" ${mailOf(a) || intlPhone(telOf(a)) ? '' : 'disabled'}><option value="">Antworten mit Vorlage …</option>${vorlagen().map((t) => `<option value="${esc(t.id)}">${esc(t.label)}</option>`).join('')}</select><button class="btn ghost sm" data-a="dupA">Duplizieren</button><button class="btn ghost sm" data-a="kalk">Angebot kalkulieren</button>${a.status === 'anfrage' ? '<button class="btn danger sm" data-a="absage">Absagen</button>' : ''}</div></div>` : ''}
      </div>`;
    }).join('') : `<p class="empty" style="padding:14px 4px">${base.length ? 'Keine Anfrage passt zu Suche oder Filter.' : 'Keine offenen Anfragen. Neue kommen automatisch von der Website, dem Preisrechner, Kleinanzeigen/E-Mail (Gmail-Label „Lead“) und Etsy.'}</p>`}</section>
    ${pager(list.length, AF.page, per, 'af')}`;
}
$('v-anfragen').addEventListener('input', (e) => { if (e.target.id === 'afSearch') { AF.q = e.target.value; AF.page = 1; const pos = e.target.selectionStart; renderAnfragen(); const s = $('afSearch'); s.focus(); s.setSelectionRange(pos, pos); } });
$('v-anfragen').addEventListener('change', (e) => {
  if (e.target.id === 'afAll') { AF.status = e.target.checked ? 'alle' : 'offen'; AF.page = 1; renderAnfragen(); return; }
  if (e.target.dataset.a === 'tplsel' && e.target.value) { const id = e.target.closest('.inq')?.dataset.id; const v = e.target.value; e.target.value = ''; if (id) openAuftrag(id, 'nachrichten', v); }
});
$('v-anfragen').addEventListener('click', async (e) => {
  const f = e.target.closest('[data-f]'); if (f) { AF.filter = f.dataset.f; AF.page = 1; renderAnfragen(); return; }
  const p = e.target.closest('[data-pager] [data-p]'); if (p && !p.disabled) { AF.page = +p.dataset.p; renderAnfragen(); $('v-anfragen').scrollIntoView({ block: 'start' }); window.scrollTo({ top: 0 }); return; }
  if (e.target.closest('[data-a="new"]')) { openAuftrag(null); return; }
  const item = e.target.closest('.inq'); if (!item) return;
  const id = item.dataset.id, a = kunde(id); if (!a) return;
  if (e.target.closest('[data-toggle]')) {
    if (AF.open.has(id)) AF.open.delete(id); else { AF.open.add(id); if (a.neu) patch('kunden', id, { neu: false }).catch(() => {}); }
    renderAnfragen(); return;
  }
  const act = e.target.closest('[data-a]')?.dataset.a;
  if (act === 'tplsel') return;
  if (act === 'open') openAuftrag(id);
  else if (act === 'reply') openAuftrag(id, 'nachrichten');
  else if (act === 'dupA') { if (confirm(`Anfrage von ${a.name || a.email} als neuen Auftrag duplizieren?`)) { try { await duplizieren(a); } catch (err) { toast(errMsg(err), true); } } }
  else if (act === 'kalk') kalkFuerAuftrag(id);
  else if (act === 'absage') { if (confirm(`Anfrage von ${a.name || a.email} als abgesagt markieren?`)) { try { await setStatus(a, 'abgesagt'); toast('Als abgesagt markiert'); } catch (err) { toast(errMsg(err), true); } } }
});

/* ===================== Aufträge (Board wie HubSpot) ===================== */
const PHASEN = [
  { id: 'anfrage', label: 'Neue Anfrage', st: ['anfrage'], p: 10, color: '#0A8FB0' },
  { id: 'angebot', label: 'Angebot gesendet', st: ['angebot'], p: 40, color: '#3B82F6' },
  { id: 'rechnung', label: 'Zusage – Rechnung gestellt', st: ['rechnung'], p: 80, color: '#DB2777' },
  { id: 'produktion', label: 'Bezahlt – in Produktion', st: ['bezahlt', 'druck', 'versandbereit'], p: 95, color: '#7C3AED', drop: 'bezahlt' },
  { id: 'gewonnen', label: 'Versendet / abgeholt (gewonnen)', st: ['abgeschlossen'], p: 100, color: '#10B981', drop: 'abgeschlossen' },
  { id: 'verloren', label: 'Verloren', st: ['abgesagt'], p: 0, color: '#EF4444', drop: 'abgesagt' },
];
const phaseVon = (status) => PHASEN.find((p) => p.st.includes(status)) || PHASEN[0];
let stageFilter = 'angebot', dragId = null;
const AQ = { q: '', erstellt: 'alle', aktiv: 'alle', abschluss: 'alle', kanal: 'alle', sort: 'aktivitaet', zu: new Set() };
const ZEITRAUM = [['alle', 'Alle'], ['7', 'Letzte 7 Tage'], ['30', 'Letzte 30 Tage'], ['90', 'Letzte 90 Tage'], ['jahr', 'Dieses Jahr']];
const SORT = [['aktivitaet', 'Letzte Aktivität'], ['erstellt', 'Erstellungsdatum'], ['betrag', 'Betrag'], ['name', 'Name']];
const letzteAkt = (c) => c.letzteAktivitaet || c.statusSeit || eingang(c) || '';
const abschlussVon = (c) => (DONE.has(c.status) ? (c.bezahltAm && c.status === 'abgeschlossen' ? c.bezahltAm : c.statusSeit) : '') || '';
function imZeitraum(iso, z) {
  if (z === 'alle') return true;
  if (!iso) return false;
  const d = new Date(iso);
  if (z === 'jahr') return d.getFullYear() === new Date().getFullYear();
  return Date.now() - d.getTime() <= Number(z) * 86400000;
}
function letzteArt(c) {
  const n = (c.nachrichten || []).reduce((m, x) => (!m || String(x.datum || '') > String(m.datum || '') ? x : m), null);
  return n && String(n.datum || '') >= String(letzteAkt(c)).slice(0, 10) ? 'mail' : 'note';
}
function cardHtml(c) {
  const idx = ORDER[c.status];
  const nxt = !DONE.has(c.status) ? STATUS[idx + 1] && !DONE.has(STATUS[idx + 1].id) ? STATUS[idx + 1] : (c.status === 'versandbereit' ? SL('abgeschlossen') : null) : null;
  const kn = c.kundennr || kontaktVon(c)?.kundennr;
  const titel = [c.anliegen || (c.status === 'anfrage' ? 'Anfrage' : 'Auftrag'), c.name && !String(c.anliegen || '').includes(c.name) ? c.name.split(/\s+/).slice(-1)[0] : ''].filter(Boolean).join(' – ');
  const akt = letzteAkt(c);
  const alt = !DONE.has(c.status) && akt && Date.now() - new Date(akt).getTime() > 7 * 86400000;
  const ph = phaseVon(c.status);
  const sub = ph.st.length > 1 ? `<span class="chip" style="color:${SL(c.status).color}">${esc(SL(c.status).label)}</span>` : '';
  const fertig = abschlussVon(c);
  return `<div class="card hs" draggable="true" data-id="${esc(c.id)}"><button class="card-main" data-open="${esc(c.id)}">
    <div class="ttl">${c.neu ? '<span class="new-dot"></span>' : ''}<span>${esc(titel)}</span></div>
    <div class="ln" title="Erstellt">${ICON.cal}<span>${esc(dmy(eingang(c)))}</span></div>
    ${fertig ? `<div class="ln" title="Abschlussdatum">${ICON.check}<span>${esc(dmy(fertig))}</span></div>` : ''}
    ${c.betrag ? `<div class="ln amt" title="Betrag"><span class="eur">€</span><span>${esc(euro(c.betrag))}</span></div>` : ''}
    <div class="ln who" title="Kontakt">${ICON.user}<span>${esc(c.name || c.email || 'Unbekannt')}${c.firma ? ` · ${esc(c.firma)}` : ''}</span></div>
    ${sub || kn || c.rechnungsnr || c.zahlungNachLieferung || c.wiedervorlage ? `<div class="meta">${sub}<span class="chip">${esc(c.kanal || 'E-Mail')}</span>${kn ? `<span>${esc(kn)}</span>` : ''}${c.rechnungsnr ? `<span class="chip">${esc(c.rechnungsnr)}</span>` : ''}${c.zahlungNachLieferung && !DONE.has(c.status) ? '<span class="chip">auf Rechnung</span>' : ''}${c.wiedervorlage && !DONE.has(c.status) ? `<span class="chip ${c.wiedervorlage <= todayStr() ? 'warn' : ''}">WV ${esc(dmy(c.wiedervorlage).slice(0, 6))}</span>` : ''}</div>` : ''}
    </button>
    <div class="card-foot"><span class="act ${alt ? 'alt' : ''}" title="Letzte Aktivität">${letzteArt(c) === 'mail' ? ICON.mail : ICON.note}<span>${esc(ago(akt))}</span></span>
    ${nxt ? `<button class="next" data-move="${esc(c.id)}" data-to="${nxt.id}" title="Weiter zu ${esc(nxt.label)}" aria-label="Weiter zu ${esc(nxt.label)}"><span>${esc(nxt.label)}</span>${ICON.arrow}</button>` : ''}</div></div>`;
}
function phaseFuss(ph, items) {
  const summe = sumOf(items);
  const gew = Math.round(summe * ph.p) / 100;
  const zweite = ph.id === 'gewonnen' ? `Gewonnen (100 %)` : ph.id === 'verloren' ? 'Verloren (0 %)' : `${esc(euro0(gew))} (${ph.p} %) | Gewichteter Betrag`;
  return `<div class="col-foot"><span><b>${esc(euro0(summe))}</b> | Gesamtbetrag</span><span>${zweite}</span></div>`;
}
function renderAuftraege() {
  const box = $('v-auftraege');
  const q = norm(AQ.q);
  const kanaele = [...new Set(S.kunden.map((c) => c.kanal || 'E-Mail'))].sort();
  const list = S.kunden.filter((c) => (!q || [c.name, c.email, c.telefon, c.anliegen, c.rechnungsnr, c.kundennr, c.firma].some((f) => norm(f).includes(q)))
    && imZeitraum(eingang(c), AQ.erstellt) && imZeitraum(letzteAkt(c), AQ.aktiv) && (AQ.abschluss === 'alle' || imZeitraum(abschlussVon(c), AQ.abschluss))
    && (AQ.kanal === 'alle' || (c.kanal || 'E-Mail') === AQ.kanal));
  const sortFn = {
    aktivitaet: (a, b) => String(letzteAkt(b)).localeCompare(String(letzteAkt(a))),
    erstellt: (a, b) => String(eingang(b)).localeCompare(String(eingang(a))),
    betrag: (a, b) => (Number(b.betrag) || 0) - (Number(a.betrag) || 0),
    name: (a, b) => String(a.anliegen || a.name || '').localeCompare(String(b.anliegen || b.name || ''), 'de'),
  }[AQ.sort];
  const proPhase = (ph) => list.filter((c) => ph.st.includes(c.status)).sort(sortFn);
  if (!PHASEN.some((p) => p.id === stageFilter)) stageFilter = 'angebot';
  const sp = PHASEN.find((p) => p.id === stageFilter);
  const stageItems = proPhase(sp);
  const sel = (id, opts, val, label) => `<label class="flt ${val !== 'alle' && id !== 'aqSort' ? 'on' : ''}"><span>${label}</span><select id="${id}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === val ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  const aktiveFilter = ['erstellt', 'aktiv', 'abschluss', 'kanal'].some((k) => AQ[k] !== 'alle');
  box.innerHTML = `<div class="view-head"><div><h1>Aufträge</h1><p>${plural(list.length, 'Auftrag', 'Aufträge')} · ${esc(euro0(sumOf(list.filter((c) => c.status !== 'abgesagt'))))} Gesamtbetrag · Karten ziehen oder mit dem Pfeil weiterschieben</p></div>
    <div class="actions"><button class="btn sm" data-a="new">+ Auftrag</button></div></div>
    <div class="toolbar hs-bar"><input class="search" id="aqSearch" type="search" placeholder="Suchen: Auftrag, Kunde, Rechnungsnummer …" value="${esc(AQ.q)}" aria-label="Aufträge durchsuchen">
      <div class="flts">${sel('aqErstellt', ZEITRAUM, AQ.erstellt, 'Erstellungsdatum')}${sel('aqAktiv', ZEITRAUM, AQ.aktiv, 'Letzte Aktivität')}${sel('aqAbschluss', ZEITRAUM, AQ.abschluss, 'Abschlussdatum')}${sel('aqKanal', [['alle', 'Alle'], ...kanaele.map((k) => [k, k])], AQ.kanal, 'Kanal')}${sel('aqSort', SORT, AQ.sort, 'Sortieren nach')}
      ${aktiveFilter ? '<button class="link-btn" data-a="reset">Filter zurücksetzen</button>' : ''}</div></div>
    <div class="filters stage-pick" style="margin-bottom:8px">${PHASEN.map((p) => `<button data-stage="${p.id}" aria-pressed="${p.id === stageFilter}"><span class="dot" style="background:${p.color}"></span>${esc(p.label)} <span class="note">${proPhase(p).length}</span></button>`).join('')}</div>
    <div class="stage-list"><div class="cards">${stageItems.length ? stageItems.map(cardHtml).join('') : '<p class="empty">Keine Aufträge in dieser Phase.</p>'}</div>${phaseFuss(sp, stageItems)}</div>
    <div class="board hs-board">${PHASEN.map((p) => {
      const items = proPhase(p);
      if (AQ.zu.has(p.id)) return `<section class="col zu" data-col="${p.id}"><button class="col-toggle" data-zu="${p.id}" title="Spalte aufklappen" aria-label="${esc(p.label)} aufklappen"><span class="cnt">${items.length}</span><span class="vlabel">${esc(p.label)}</span></button></section>`;
      return `<section class="col" data-col="${p.id}"><div class="col-head"><span class="ch-l"><span class="dot" style="background:${p.color}"></span><span class="ch-t" title="${esc(p.label)}">${esc(p.label)}</span><span class="cnt">${items.length}</span></span><button class="icon-btn col-toggle" data-zu="${p.id}" title="Spalte einklappen" aria-label="${esc(p.label)} einklappen">${ICON.chev}</button></div>
        <div class="cards">${items.length ? items.map(cardHtml).join('') : '<p class="empty">–</p>'}</div>${phaseFuss(p, items)}</section>`;
    }).join('')}</div>`;
}
const vA = $('v-auftraege');
vA.addEventListener('input', (e) => { if (e.target.id === 'aqSearch') { AQ.q = e.target.value; const pos = e.target.selectionStart; renderAuftraege(); const s = $('aqSearch'); s.focus(); s.setSelectionRange(pos, pos); } });
vA.addEventListener('change', (e) => {
  const map = { aqErstellt: 'erstellt', aqAktiv: 'aktiv', aqAbschluss: 'abschluss', aqKanal: 'kanal', aqSort: 'sort' };
  if (map[e.target.id]) { AQ[map[e.target.id]] = e.target.value; renderAuftraege(); }
});
vA.addEventListener('click', async (e) => {
  const zu = e.target.closest('[data-zu]'); if (zu) { const id = zu.dataset.zu; if (AQ.zu.has(id)) AQ.zu.delete(id); else AQ.zu.add(id); renderAuftraege(); return; }
  if (e.target.closest('[data-a="new"]')) { openAuftrag(null); return; }
  if (e.target.closest('[data-a="reset"]')) { Object.assign(AQ, { erstellt: 'alle', aktiv: 'alle', abschluss: 'alle', kanal: 'alle' }); renderAuftraege(); return; }
  const st = e.target.closest('[data-stage]'); if (st) { stageFilter = st.dataset.stage; renderAuftraege(); return; }
  const mv = e.target.closest('[data-move]'); if (mv) { const c = kunde(mv.dataset.move); if (c) { try { await setStatus(c, mv.dataset.to); } catch (err) { toast(errMsg(err), true); } } return; }
  const o = e.target.closest('[data-open]'); if (o) openAuftrag(o.dataset.open);
});
vA.addEventListener('dragstart', (e) => { const c = e.target.closest('.card'); if (!c) return; dragId = c.dataset.id; c.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); });
vA.addEventListener('dragend', () => { dragId = null; vA.querySelectorAll('.dragging,.drop').forEach((x) => x.classList.remove('dragging', 'drop')); });
vA.addEventListener('dragover', (e) => { const col = e.target.closest('.col'); if (col && dragId) { e.preventDefault(); vA.querySelectorAll('.col.drop').forEach((x) => x !== col && x.classList.remove('drop')); col.classList.add('drop'); } });
vA.addEventListener('drop', async (e) => {
  const col = e.target.closest('.col'); if (!col || !dragId) return; e.preventDefault();
  const c = kunde(dragId); dragId = null; col.classList.remove('drop');
  const ph = PHASEN.find((p) => p.id === col.dataset.col);
  if (c && ph && !ph.st.includes(c.status)) { try { await setStatus(c, ph.drop || ph.st[0]); } catch (err) { toast(errMsg(err), true); } }
});

/* Statuswechsel mit automatischen Folgeschritten */
const FOLGE = {
  angebot: { naechster: 'Zum Angebot nachfragen', wv: 4 },
  rechnung: { naechster: 'Zahlungseingang prüfen', wv: 10 },
  bezahlt: { naechster: 'Druck starten', wv: 0 },
  druck: { naechster: 'Druck fertigstellen', wv: 0 },
  versandbereit: { naechster: 'Versenden oder übergeben', wv: 0 },
  abgeschlossen: { naechster: '', wv: 0 },
  abgesagt: { naechster: '', wv: 0 },
  anfrage: { naechster: '', wv: 0 },
};
const FOLGE_LIEFERUNG = {
  druck: { naechster: 'Drucken', wv: 0 }, versandbereit: { naechster: 'Liefern, dann Rechnung schreiben', wv: 0 },
  rechnung: { naechster: 'Zahlungseingang prüfen', wv: 10 }, bezahlt: { naechster: 'Abschließen', wv: 0 },
};
async function setStatus(c, status, extra = {}) {
  if (!c || c.status === status) return;
  const f = FOLGE[status] || { naechster: '', wv: 0 };
  const data = {
    status, statusSeit: new Date().toISOString(), letzteAktivitaet: new Date().toISOString(), neu: false,
    naechster: f.naechster, wiedervorlage: f.wv ? plusDays(f.wv) : '',
    verlauf: [...(c.verlauf || []), `${stamp()}: Status „${SL(status).label}“`].slice(-40), ...extra,
  };
  if (BEZAHLT_AB.has(status) && !c.bezahltAm && (!c.zahlungNachLieferung || status === 'bezahlt' || status === 'abgeschlossen')) data.bezahltAm = new Date().toISOString();
  if (data.bezahltAm && c.rechnungId && !rechnungVon(c.rechnungId)?.bezahltAm) { try { await api(RE_API, { aktion: 'bezahlt', id: c.rechnungId }); } catch (e) { toast('Rechnung konnte nicht als bezahlt markiert werden: ' + errMsg(e), true); } }
  if (c.zahlungNachLieferung && FOLGE_LIEFERUNG[status]) { data.naechster = FOLGE_LIEFERUNG[status].naechster; data.wiedervorlage = FOLGE_LIEFERUNG[status].wv ? plusDays(FOLGE_LIEFERUNG[status].wv) : ''; }
  await patch('kunden', c.id, data);
}

/* ===================== Kunden ===================== */
const KQ = { q: '', page: 1, nurAuftraege: false };
function umsatzVon(k) { return sumOf(auftraegeVon(k).filter(istBezahlt)); }
function renderKunden() {
  const box = $('v-kunden');
  const q = norm(KQ.q);
  const enriched = S.kontakte.map((k) => { const au = auftraegeVon(k); return { k, n: au.length, u: sumOf(au.filter(istBezahlt)) }; });
  let list = enriched.filter((x) => (!KQ.nurAuftraege || x.n) && (!q || [x.k.name, x.k.email, x.k.firma, x.k.telefon, x.k.kundennr, x.k.ort].some((f) => norm(f).includes(q))));
  list.sort((a, b) => String(b.k.letzteAnfrage || b.k.angelegt || '').localeCompare(String(a.k.letzteAnfrage || a.k.angelegt || '')));
  const per = 20, pages = Math.max(1, Math.ceil(list.length / per));
  if (KQ.page > pages) KQ.page = pages;
  const items = list.slice((KQ.page - 1) * per, KQ.page * per);
  const mitAuftrag = enriched.filter((x) => x.n).length;
  box.innerHTML = `<div class="view-head"><div><h1>Kunden</h1><p>${plural(S.kontakte.length, 'Kontakt', 'Kontakte')} · ${mitAuftrag} mit Auftrag · entsteht automatisch aus jeder Anfrage</p></div>
    <div class="actions"><button class="btn ghost sm" data-a="csv">Kunden als CSV</button><button class="btn sm" data-a="new">+ Kunde</button></div></div>
    <div class="toolbar"><input class="search" id="kqSearch" type="search" placeholder="Name, Firma, E-Mail, Ort, Kundennummer …" value="${esc(KQ.q)}" aria-label="Kunden durchsuchen"><label class="toggle"><input type="checkbox" id="kqOnly" ${KQ.nurAuftraege ? 'checked' : ''}> nur mit Auftrag</label></div>
    <section class="panel" style="padding:4px 12px"><div class="rows">${items.length ? items.map(({ k, n, u }) => `<button class="row" data-k="${esc(k.id)}">
      <span class="main"><b><span>${esc(k.name || k.email || 'Ohne Namen')}</span>${k.firma ? `<span class="note">${esc(k.firma)}</span>` : ''}</b><small>${esc([k.kundennr, k.email, k.telefon, k.ort].filter(Boolean).join(' · ') || '–')}</small></span>
      <span class="side">${u ? `<b>${esc(euro0(u))}</b>` : ''}<small>${n ? plural(n, 'Auftrag', 'Aufträge') : 'kein Auftrag'}</small></span></button>`).join('') : `<p class="empty" style="padding:14px 4px">${S.kontakte.length ? 'Kein Kunde gefunden.' : 'Noch keine Kunden. Über das Menü (⋮) „Kundenstamm aus Aufträgen aufbauen“.'}</p>`}</div></section>
    ${pager(list.length, KQ.page, per, 'kq')}`;
}
const vK = $('v-kunden');
vK.addEventListener('input', (e) => { if (e.target.id === 'kqSearch') { KQ.q = e.target.value; KQ.page = 1; const pos = e.target.selectionStart; renderKunden(); const s = $('kqSearch'); s.focus(); s.setSelectionRange(pos, pos); } });
vK.addEventListener('change', (e) => { if (e.target.id === 'kqOnly') { KQ.nurAuftraege = e.target.checked; KQ.page = 1; renderKunden(); } });
vK.addEventListener('click', (e) => {
  const p = e.target.closest('[data-pager] [data-p]'); if (p && !p.disabled) { KQ.page = +p.dataset.p; renderKunden(); window.scrollTo({ top: 0 }); return; }
  if (e.target.closest('[data-a="new"]')) { openKunde(null); return; }
  if (e.target.closest('[data-a="csv"]')) { kundenCsv(); return; }
  const r = e.target.closest('[data-k]'); if (r) openKunde(r.dataset.k);
});
function csvCell(v) { let s = String(v ?? ''); if (/^[=@\t\r]/.test(s)) s = "'" + s; return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }
function splitName(k) {
  if (k.vorname || k.nachname) return [k.vorname || '', k.nachname || ''];
  const p = String(k.name || '').trim().split(/\s+/); return p.length > 1 ? [p.slice(0, -1).join(' '), p[p.length - 1]] : ['', p[0] || ''];
}
function addrParts(k) {
  if (k.strasse || k.plz || k.ort) return [k.strasse || '', k.plz || '', k.ort || ''];
  const m = String(k.adresse || '').match(/^(.*?),\s*(\d{4,5})\s+(.+)$/);
  return m ? [m[1], m[2], m[3]] : [k.adresse || '', '', ''];
}
function kundenCsv() {
  const head = ['Kundennummer', 'Firmenname', 'Vorname', 'Nachname', 'Straße', 'PLZ', 'Ort', 'Land', 'E-Mail', 'Telefon'];
  const rows = S.kontakte.filter((k) => auftraegeVon(k).length || k.email || k.telefon).map((k) => {
    const [vn, nn] = splitName(k); const [st, plz, ort] = addrParts(k);
    return [k.kundennr, k.firma, vn, nn, st, plz, ort, 'Deutschland', k.email, k.telefon].map(csvCell).join(';');
  });
  const blob = new Blob(['﻿' + [head.join(';'), ...rows].join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `layerform-kunden-${todayStr()}.csv`; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`${rows.length} Kunden exportiert`);
}

/* ===================== Aufgaben ===================== */
let showDoneTasks = false;
function renderAufgaben() {
  const box = $('v-aufgaben');
  const byDue = (a, b) => String(a.faellig || '9999').localeCompare(String(b.faellig || '9999'));
  const open = S.aufgaben.filter((a) => !a.erledigt).sort(byDue);
  const done = S.aufgaben.filter((a) => a.erledigt).sort((a, b) => String(b.erledigtAm || '').localeCompare(String(a.erledigtAm || '')));
  const act = S.kunden.filter((c) => !DONE.has(c.status)).sort((a, b) => String(a.name || a.email).localeCompare(String(b.name || b.email)));
  box.innerHTML = `<div class="view-head"><div><h1>Aufgaben</h1><p>${plural(open.length, 'offene Aufgabe', 'offene Aufgaben')}</p></div></div>
    <form class="panel form" id="tForm" style="margin-bottom:14px">
      <label class="fld full">Neue Aufgabe<input name="titel" placeholder="z. B. Filament bestellen" required autocomplete="off"></label>
      <label class="fld">Fällig am<input name="faellig" type="date"></label>
      <label class="fld">Zu Auftrag<select name="kundeId"><option value="">Ohne Auftrag</option>${act.map((c) => `<option value="${esc(c.id)}">${esc(c.name || c.email || c.telefon)}${c.anliegen ? ' · ' + esc(String(c.anliegen).slice(0, 30)) : ''}</option>`).join('')}</select></label>
      <div class="full"><button class="btn" type="submit">Hinzufügen</button></div>
    </form>
    <section class="panel"><h2>Offen <small>${open.length}</small></h2><div class="rows">${open.length ? open.map(taskRow).join('') : '<p class="empty">Keine offenen Aufgaben.</p>'}</div></section>
    <section class="panel" style="margin-top:14px"><h2>Erledigt <button class="link-btn" data-a="toggleDone">${showDoneTasks ? 'Ausblenden' : 'Anzeigen'}</button></h2>${showDoneTasks ? `<div class="rows">${done.slice(0, 50).map(taskRow).join('') || '<p class="empty">Noch nichts erledigt.</p>'}</div>` : ''}</section>`;
}
function taskRow(a) {
  const c = kunde(a.kundeId);
  const late = !a.erledigt && a.faellig && a.faellig < todayStr();
  return `<div class="row" style="${a.erledigt ? 'opacity:.6' : ''}"><button class="icon-btn" data-done="${esc(a.id)}" aria-label="${a.erledigt ? 'Wieder öffnen' : 'Als erledigt markieren'}" style="width:34px;height:34px;border-radius:9px;box-shadow:inset 0 0 0 2px ${a.erledigt ? 'var(--cyan)' : 'var(--line-2)'};${a.erledigt ? 'background:var(--cyan);color:var(--ink)' : ''}">${a.erledigt ? '✓' : ''}</button>
    <span class="main" ${c ? `data-open="${esc(c.id)}" style="cursor:pointer"` : ''}><b><span style="${a.erledigt ? 'text-decoration:line-through' : ''}">${esc(a.titel)}</span></b><small>${esc([a.faellig ? dmy(a.faellig) : 'ohne Datum', c ? (c.name || c.email) : ''].filter(Boolean).join(' · '))}</small></span>
    ${late ? '<span class="chip warn">überfällig</span>' : ''}<button class="icon-btn" data-del="${esc(a.id)}" aria-label="Aufgabe löschen">${ICON.x}</button></div>`;
}
async function taskAction(e) {
  const d = e.target.closest('[data-done]'), del = e.target.closest('[data-del]'), o = e.target.closest('[data-open]');
  try {
    if (d) { const a = S.aufgaben.find((x) => x.id === d.dataset.done); if (a) await patch('aufgaben', a.id, { erledigt: !a.erledigt, erledigtAm: !a.erledigt ? new Date().toISOString() : '' }); return true; }
    if (del) { if (confirm('Aufgabe löschen?')) await remove('aufgaben', del.dataset.del); return true; }
  } catch (err) { toast(errMsg(err), true); return true; }
  if (o && !$('auftragDlg').open) { openAuftrag(o.dataset.open); return true; }
  return false;
}
async function addTask(titel, faellig, kundeId) {
  await put('aufgaben', uid('a'), { titel, faellig: faellig || '', kundeId: kundeId || '', erledigt: false, angelegt: new Date().toISOString() });
}
const vT = $('v-aufgaben');
vT.addEventListener('click', async (e) => { if (e.target.closest('[data-a="toggleDone"]')) { showDoneTasks = !showDoneTasks; renderAufgaben(); return; } await taskAction(e); });
vT.addEventListener('submit', async (e) => {
  if (e.target.id !== 'tForm') return; e.preventDefault();
  const f = e.target; const titel = f.titel.value.trim(); if (!titel) return;
  try { await addTask(titel, f.faellig.value, f.kundeId.value); toast('Aufgabe angelegt'); } catch (err) { toast(errMsg(err), true); }
});

/* ===================== Dialoge & Zurück-Taste ===================== */
let popping = false, backPending = false, afterBack = null;
function openDialog(d) {
  const show = () => { if (!history.state?.dlg) history.pushState({ dlg: 1 }, ''); if (!d.open) d.showModal(); };
  if (backPending) afterBack = show; else show();
}
['auftragDlg', 'kundeDlg', 'editDlg', 'drDlg', 'firmaDlg', 'jarvisDlg'].forEach((id) => $(id).addEventListener('close', () => {
  if (id === 'auftragDlg') { openId = null; aDirty = false; }
  if (id === 'kundeDlg') openKundeId = null;
  if (id === 'editDlg') edit = null;
  const otherOpen = document.querySelector('dialog[open]');
  if (!popping && !otherOpen && history.state?.dlg) { backPending = true; history.back(); }
  if (!otherOpen) renderView();
}));
window.addEventListener('popstate', () => {
  if (backPending) { backPending = false; const f = afterBack; afterBack = null; if (f) f(); return; }
  popping = true; document.querySelectorAll('dialog[open]').forEach((d) => d.close()); popping = false;
});

/* ===================== Vorlagen ===================== */
const DEFAULT_VORLAGEN = [
  { id: 'frei', label: 'Freier Text', betreff: 'Ihre Anfrage bei LayerForm', text: '{anrede}\n\n\n\n{signatur}' },
  { id: 'eingang', label: 'Anfrage erhalten', betreff: 'Ihre Anfrage bei LayerForm', text: '{anrede}\n\nvielen Dank für Ihre Anfrage{anliegen_klammer}. Ich schaue mir alles in Ruhe an und melde mich bis [Tag] mit einem Angebot bei Ihnen.\n\n{signatur}' },
  { id: 'rueckfrage', label: 'Infos benötigt', betreff: 'Ein paar Angaben fehlen noch', text: '{anrede}\n\nvielen Dank für Ihre Anfrage{anliegen_klammer}. Damit ich Ihnen ein genaues Angebot machen kann, brauche ich noch:\n- die 3D-Datei (STL oder STEP) oder ein Foto mit Maßen\n- die gewünschte Stückzahl\n- falls bekannt: Material und Farbe\n- bis wann Sie die Teile benötigen\n\nSie können die Dateien einfach als Antwort auf diese Mail schicken.\n\n{signatur}' },
  { id: 'problem', label: 'Problem mit der Datei', betreff: 'Rückfrage zu Ihrer Datei', text: '{anrede}\n\nich habe mir Ihre Datei angesehen. Dabei ist mir Folgendes aufgefallen:\n[Problem beschreiben, z. B. Wandstärke zu dünn, Maße unklar, Datei beschädigt]\n\nIch schlage vor: [Lösungsvorschlag]. Passt das für Sie, oder schicken Sie mir eine angepasste Datei?\n\n{signatur}' },
  { id: 'angebot', label: 'Angebot senden', betreff: 'Ihr Angebot von LayerForm', text: '{anrede}\n\nvielen Dank für Ihre Anfrage. Gerne fertige ich Ihren Auftrag{anliegen_doppelpunkt}.\n\n{positionen}\nGesamt: {betrag} zzgl. Versand\n{mwst}\n\nLieferzeit: ca. [Lieferzeit] nach Zahlungseingang.\n\nWenn das für Sie passt, geben Sie mir kurz Bescheid. Ich erstelle Ihnen dann die Rechnung und starte den Druck, sobald die Zahlung eingegangen ist. Für die Rechnung benötige ich Ihren vollständigen Namen und Ihre Adresse, falls noch nicht geschickt.\n\n{signatur}' },
  { id: 'nachfassen', label: 'Nachfassen', betreff: 'Kurze Rückfrage zu Ihrem Angebot', text: '{anrede}\n\nich wollte kurz nachfragen, ob Sie mein Angebot über {betrag} erhalten haben und ob noch Fragen offen sind. Ich passe es gerne an.\n\n{signatur}' },
  { id: 'termin', label: 'Liefertermin bestätigen', betreff: 'Ihr Liefertermin', text: '{anrede}\n\nvielen Dank für Ihren Auftrag{anliegen_klammer}. Ich habe ihn eingeplant, voraussichtlich ist er am [Datum] fertig.\n\nSobald alles bereit ist, melde ich mich wieder.\n\n{signatur}' },
  { id: 'freigabe', label: 'Muster zur Freigabe', betreff: 'Bitte um Freigabe', text: '{anrede}\n\nanbei ein Foto vom ersten Musterteil. Bitte schauen Sie kurz drüber und geben Sie mir Bescheid, ob alles so passt. Danach starte ich die restliche Produktion.\n\n{signatur}' },
  { id: 'erinnerung', label: 'Zahlungserinnerung', betreff: 'Erinnerung zu Ihrer Rechnung', text: '{anrede}\n\nich wollte kurz an die Rechnung {rechnungsnr} über {betrag} erinnern. Sobald die Zahlung eingegangen ist, starte ich den Druck.\n\nFalls Sie bereits überwiesen haben, betrachten Sie diese Nachricht einfach als erledigt.\n\n{signatur}' },
  { id: 'zahlung', label: 'Zahlung erhalten', betreff: 'Zahlung erhalten, Druck startet', text: '{anrede}\n\nvielen Dank, Ihre Zahlung ist eingegangen. Ich starte jetzt den Druck und melde mich, sobald Ihr Auftrag versandbereit ist.\n\n{signatur}' },
  { id: 'versand', label: 'Versand', betreff: 'Ihr Auftrag ist unterwegs', text: '{anrede}\n\nIhr Auftrag ist fertig und heute auf dem Weg zu Ihnen. Sendungsnummer: [Sendungsnummer]\n\nBei Fragen melden Sie sich jederzeit gerne.\n\n{signatur}' },
  { id: 'abholung', label: 'Abholbereit', betreff: 'Ihr Auftrag ist abholbereit', text: '{anrede}\n\nIhr Auftrag ist fertig und kann in Bargteheide abgeholt werden. Wann passt es Ihnen?\n\n{signatur}' },
  { id: 'bewertung', label: 'Bewertung', betreff: 'Wie zufrieden sind Sie?', text: '{anrede}\n\nich hoffe, Ihre Teile sind gut angekommen und passen. Wenn Sie zufrieden sind, würde ich mich sehr über eine kurze Bewertung bei Google freuen, das hilft mir als kleinem Betrieb enorm:\n{bewertungslink}\n\nVielen Dank!\n{signatur}' },
  { id: 'absage', label: 'Absage', betreff: 'Ihre Anfrage bei LayerForm', text: '{anrede}\n\nvielen Dank für Ihre Anfrage. Leider kann ich diesen Auftrag nicht übernehmen.\n\nIch wünsche Ihnen viel Erfolg bei Ihrem Projekt.\n\n{signatur}' },
];
const vorlagen = () => (Array.isArray(S.meta.vorlagen?.items) && S.meta.vorlagen.items.length ? S.meta.vorlagen.items : DEFAULT_VORLAGEN);
function fuelleVorlage(text, c) {
  const pos = positionenVon(c);
  const posText = pos.length ? pos.map((p) => `${p.menge} × ${p.name}${p.mats ? ` (${p.mats})` : ''}: ${euro(p.summe ?? (Number(p.menge) || 0) * (Number(p.einzel) || 0))}`).join('\n') + '\n' : '';
  const name = c.name || ''; const vorname = c.vorname || c.anfrage?.vorname || name.split(/\s+/)[0] || '';
  const werte = {
    anrede: name ? `Hallo ${name},` : 'Hallo,', name, vorname, firma: c.firma || '', anliegen: c.anliegen || '',
    anliegen_klammer: c.anliegen ? ` (${c.anliegen})` : '', anliegen_doppelpunkt: c.anliegen ? `: ${c.anliegen}` : '',
    betrag: c.betrag ? euro(c.betrag) : '[Preis]', positionen: posText, rechnungsnr: c.rechnungsnr || '', kundennr: c.kundennr || kontaktVon(c)?.kundennr || '',
    mwst: MWST, bewertungslink: GOOGLE_BEWERTUNG, signatur: SIGNATUR,
  };
  return String(text).replace(/\{(\w+)\}/g, (m, k) => (k in werte ? werte[k] : m)).replace(/ {2,}/g, ' ').replace(/ ([.,])/g, '$1').replace(/\n{3,}(?=\S)/g, (x) => x.length > 4 ? '\n\n\n\n' : x);
}
const STATUS_TPL = { anfrage: 'eingang', angebot: 'nachfassen', rechnung: 'erinnerung', bezahlt: 'zahlung', druck: 'zahlung', versandbereit: 'versand', abgeschlossen: 'bewertung', abgesagt: 'frei' };

/* ===================== Auftrag (Detailansicht) ===================== */
let openId = null, aTab = 'ueberblick', aDirty = false;
let comp = null; // { tpl, betreff, text, antwortAuf }
const isNew = () => openId === '__neu';
function openAuftrag(id, tab, vorlage) {
  openId = id || '__neu'; aDirty = false; comp = null; posDraft = null;
  aTab = id ? (vorlage ? 'nachrichten' : (tab || 'ueberblick')) : 'daten';
  const a = id ? kunde(id) : null;
  if (id && !a) { toast('Auftrag nicht gefunden', true); return; }
  if (a && vorlage) setComposer(a, vorlage);
  if (a?.neu) patch('kunden', a.id, { neu: false }).catch(() => {});
  renderAuftrag();
  openDialog($('auftragDlg'));
  if ($('kundeDlg').open) $('kundeDlg').close();
}
function refreshAuftrag() {
  if (isNew()) return;
  const a = kunde(openId); if (!a) { $('auftragDlg').close(); return; }
  const active = document.activeElement;
  const typing = active && $('auftragBox').contains(active) && /INPUT|TEXTAREA|SELECT/.test(active.tagName);
  if (aTab === 'nachrichten' && $('aThread')) { $('aHead').innerHTML = headHtml(a); $('aTabs').innerHTML = tabsHtml(a); $('aThread').innerHTML = threadHtml(a); return; }
  if (typing || (aTab === 'daten' && aDirty) || (aTab === 'rechnung' && $('reName') && !a.rechnungId)) { $('aHead').innerHTML = headHtml(a); return; }
  renderAuftrag();
}
function headHtml(a) {
  const kn = a.kundennr || kontaktVon(a)?.kundennr;
  return `<div class="ttl"><h2 id="aTitle">${esc(a.name || a.email || 'Unbekannt')}${kn ? ` <button class="chip cy" data-a="kunde" style="border:0;cursor:pointer">${esc(kn)}</button>` : ''}</h2>
    <p>${esc([a.kanal, a.anliegen, 'Eingang ' + dmy(eingang(a))].filter(Boolean).join(' · '))}</p></div>
    <select class="status-sel" id="aStatus" aria-label="Status">${STATUS.map((s) => `<option value="${s.id}" ${s.id === a.status ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select>
    <button class="icon-btn" data-a="close" aria-label="Schließen">${ICON.x}</button>`;
}
function tabsHtml(a) {
  const n = (a.nachrichten || []).length, k = (a.kalkulationen || []).length, t = S.aufgaben.filter((x) => x.kundeId === a.id && !x.erledigt).length;
  const tabs = [['ueberblick', 'Überblick'], ['nachrichten', 'Nachrichten' + (n ? ` <span class="note">${n}</span>` : '')], ['kalk', 'Kalkulation' + (k ? ` <span class="note">${k}</span>` : '')], ['rechnung', 'Rechnung'], ['aufgaben', 'Aufgaben' + (t ? ` <span class="note">${t}</span>` : '')], ['daten', 'Daten']];
  return tabs.map(([id, l]) => `<button role="tab" data-tab="${id}" aria-selected="${id === aTab}">${l}</button>`).join('');
}
function renderAuftrag() {
  const box = $('auftragBox');
  if (isNew()) {
    box.innerHTML = `<div class="dlg-head" id="aHead"><div class="ttl"><h2 id="aTitle">Neuer Auftrag</h2><p>Für Anfragen per Telefon, WhatsApp oder persönlich</p></div><button class="icon-btn" data-a="close" aria-label="Schließen">${ICON.x}</button></div>
      <div class="dlg-body" id="aBody">${datenForm(null)}</div>`;
    return;
  }
  const a = kunde(openId); if (!a) return;
  box.innerHTML = `<div class="dlg-head" id="aHead">${headHtml(a)}</div><div class="subtabs" id="aTabs" role="tablist">${tabsHtml(a)}</div><div class="dlg-body" id="aBody"></div>`;
  renderATab(a);
}
function renderATab(a) {
  const body = $('aBody');
  if (aTab === 'ueberblick') body.innerHTML = ueberblickHtml(a);
  else if (aTab === 'nachrichten') { body.innerHTML = `<div class="thread" id="aThread">${threadHtml(a)}</div><div class="composer" id="aComposer"></div>`; renderComposer(a); const th = $('aThread'); setTimeout(() => { body.scrollTop = th.scrollHeight; }, 0); }
  else if (aTab === 'kalk') body.innerHTML = kalkTabHtml(a);
  else if (aTab === 'rechnung') body.innerHTML = rechnungHtml(a);
  else if (aTab === 'aufgaben') body.innerHTML = aufgabenTabHtml(a);
  else if (aTab === 'daten') body.innerHTML = datenForm(a);
}
const NEXT = {
  anfrage: { text: 'Anfrage prüfen, Rückfragen klären oder direkt kalkulieren.', btns: [['kalk', 'Angebot kalkulieren'], ['reply', 'Antworten']] },
  angebot: { text: 'Wartet auf Zusage. Bei Zusage die Rechnung schreiben.', btns: [['zusage', 'Zusage erhalten → Rechnung'], ['tpl:nachfassen', 'Nachfassen']] },
  rechnung: { text: 'Rechnung ist raus. Sobald das Geld da ist, auf „Bezahlt“.', btns: [['status:bezahlt', 'Zahlung eingegangen'], ['zusage', 'Rechnung und Erinnerung']] },
  bezahlt: { text: 'Bezahlt. Druck starten.', btns: [['status:druck', 'Druck gestartet'], ['tpl:zahlung', 'Zahlung bestätigen']] },
  druck: { text: 'Im Druck. Wenn fertig und verpackt: versandbereit.', btns: [['status:versandbereit', 'Fertig – versandbereit']] },
  versandbereit: { text: 'Versenden oder Abholung vereinbaren.', btns: [['versendet', 'Versendet / übergeben'], ['tpl:abholung', 'Abholung anbieten']] },
  abgeschlossen: { text: 'Erledigt. Um eine Bewertung bitten?', btns: [['tpl:bewertung', 'Bewertung anfragen']] },
  abgesagt: { text: 'Abgesagt.', btns: [['status:anfrage', 'Wieder öffnen']] },
};
const NEXT_LIEFERUNG = {
  druck: { text: 'Lieferung auf Rechnung: drucken. Bezahlt wird nach Lieferung.', btns: [['status:versandbereit', 'Fertig – liefern']] },
  versandbereit: { text: 'Liefern und danach die Rechnung schreiben.', btns: [['zusage', 'Rechnung schreiben']] },
  bezahlt: { text: 'Bezahlt. Auftrag abschließen.', btns: [['status:abgeschlossen', 'Abschließen']] },
};
function ueberblickHtml(a) {
  const nx = (a.zahlungNachLieferung && NEXT_LIEFERUNG[a.status]) || NEXT[a.status] || NEXT.anfrage;
  const tel = intlPhone(telOf(a));
  const verlauf = (a.verlauf || []).slice(-10).reverse();
  return `<div class="nextbar"><p><b>Nächster Schritt:</b> ${esc(a.naechster || nx.text)}${a.wiedervorlage ? ` · Wiedervorlage ${esc(dmy(a.wiedervorlage))}` : ''}</p>${nx.btns.map(([k, l], i) => `<button class="btn ${i ? 'ghost ' : ''}sm" data-a="${esc(k)}">${esc(l)}</button>`).join('')}</div>
    <div class="actions">${mailOf(a) ? `<button class="btn ghost sm" data-a="reply">E-Mail schreiben</button>` : ''}${tel ? `<a class="btn ghost sm" href="tel:+${esc(tel)}">Anrufen</a><a class="btn ghost sm" href="https://wa.me/${esc(tel)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>` : ''}<button class="btn ghost sm" data-a="dup">Duplizieren</button>${a.status !== 'abgesagt' && !DONE.has(a.status) ? '<button class="btn danger sm" data-a="status:abgesagt">Absagen</button>' : ''}</div>
    <div class="fields">
      <div class="field"><span>Betrag</span><b>${esc(euro(a.betrag) || '–')}</b></div>
      <div class="field"><span>Status seit</span><b>${esc(dmy(a.statusSeit) || '–')}</b></div>
      ${a.rechnungsnr ? `<div class="field"><span>Rechnung</span><b>${esc(a.rechnungsnr)}</b></div>` : ''}
      ${a.bezahltAm ? `<div class="field"><span>Bezahlt am</span><b>${esc(dmy(a.bezahltAm))}</b></div>` : ''}
    </div>
    <div><span class="lbl">Anfrage</span>${anfrageDetails(a) || '<p class="empty">Keine strukturierten Anfragedaten (älterer Auftrag).</p>'}</div>
    ${verlauf.length ? `<div><span class="lbl">Verlauf</span><div class="log">${verlauf.map(esc).join('\n')}</div></div>` : ''}`;
}
function threadHtml(a) {
  const ms = [...(a.nachrichten || [])].sort((x, y) => String(x.datum).localeCompare(String(y.datum)));
  if (!ms.length) return `<p class="empty">Noch keine Nachrichten. ${mailOf(a) ? 'Antworten des Kunden kommen automatisch aus Gmail hierher.' : 'Für E-Mails fehlt beim Auftrag noch die E-Mail-Adresse (Reiter Daten).'}</p>`;
  return ms.map((m, i) => {
    const aus = (m.richtung || 'aus') === 'aus';
    const long = String(m.text || '').length > 600;
    return `<div class="msg ${aus ? 'aus' : 'ein'}"><div class="mh"><span>${aus ? 'Du' : esc(String(m.von || a.name || 'Kunde').replace(/<.*>/, '').trim() || 'Kunde')}${m.quelle === 'gmail' ? ' · Gmail' : m.quelle === 'crm' ? ' · CRM' : ''}</span><span>${esc(dmyhm(m.datum))}</span></div>
      ${m.betreff ? `<div class="mt">${esc(m.betreff)}</div>` : ''}<div class="mb${long ? ' clamp' : ''}" id="mb${i}">${esc(m.text || '')}</div>${long ? `<button class="link-btn" data-more="mb${i}" style="font-size:.82rem;margin-top:4px">Ganze Nachricht</button>` : ''}</div>`;
  }).join('');
}
function letzteEingehende(a) { return [...(a.nachrichten || [])].filter((m) => m.richtung === 'ein').sort((x, y) => String(y.datum).localeCompare(String(x.datum)))[0]; }
function setComposer(a, tplId, preset) {
  const tpls = vorlagen();
  const tpl = tpls.find((t) => t.id === tplId) || tpls[0];
  const last = letzteEingehende(a);
  const reBetreff = last?.betreff ? (/^(re|aw):/i.test(last.betreff) ? last.betreff : 'Re: ' + last.betreff) : '';
  comp = {
    tpl: tpl.id,
    betreff: preset?.betreff || (['frei', 'rueckfrage', 'problem', 'eingang'].includes(tpl.id) && reBetreff ? reBetreff : tpl.betreff),
    text: preset?.text || (tpl.id === 'angebot' && a.angebotstext ? a.angebotstext.replace(/\nViele Grüße\n[\s\S]*$/, '\n' + SIGNATUR) : fuelleVorlage(tpl.text, a)),
    antwortAuf: last?.mid && /^<.+>$/.test(last.mid) ? last.mid : '',
    an: mailOf(a),
  };
}
function renderComposer(a) {
  if (!comp) setComposer(a, letzteEingehende(a) ? 'frei' : (STATUS_TPL[a.status] || 'frei'));
  const tel = intlPhone(telOf(a));
  $('aComposer').innerHTML = `<div class="tpl-chips">${vorlagen().map((t) => `<button type="button" data-tpl="${t.id}" aria-pressed="${t.id === comp.tpl}">${esc(t.label)}</button>`).join('')}</div>
    <div class="form"><label class="fld">An<input id="cAn" type="email" value="${esc(comp.an)}" placeholder="E-Mail des Kunden"></label><label class="fld">Betreff<input id="cBetreff" value="${esc(comp.betreff)}"></label>
    <label class="fld full">Nachricht<textarea id="cText" rows="9">${esc(comp.text)}</textarea></label></div>
    ${comp.antwortAuf ? '<p class="note">Wird als Antwort auf die letzte Kundenmail gesendet (bleibt beim Kunden im selben Verlauf).</p>' : ''}
    <div class="actions"><button class="btn" data-a="send" ${comp.an ? '' : 'disabled'}>Senden</button>${tel ? '<button class="btn ghost" data-a="wa">Per WhatsApp</button>' : ''}<button class="btn ghost" data-a="copyMsg">Kopieren</button></div>`;
}
function kalkTabHtml(a) {
  const ks = [...(a.kalkulationen || [])].sort((x, y) => (y.ts || 0) - (x.ts || 0));
  return `<div class="actions"><button class="btn" data-a="kalk">+ Neue Kalkulation</button><span class="note">Der Kalkulator öffnet sich mit diesem Auftrag verknüpft.</span></div>
    ${ks.length ? ks.map((k) => `<div class="kalk-item"><div class="main"><b>${esc(k.label || 'Kalkulation')} · ${esc(euro(k.gesamt))}</b><small>${esc(k.info || '')} · ${esc(dmy(new Date(k.ts).toISOString()))}${a.angebotKalkId === k.id ? ' · <b style="color:var(--cyan)">als Angebot verwendet</b>' : ''}</small></div>
      <button class="btn sm" data-a="kuse" data-k="${esc(k.id)}">Als Angebot senden</button><button class="btn ghost sm" data-a="kopen" data-k="${esc(k.id)}">Bearbeiten</button><button class="icon-btn" data-a="kdel" data-k="${esc(k.id)}" aria-label="Kalkulation löschen">${ICON.x}</button></div>`).join('') : '<p class="empty">Noch keine Kalkulation zu diesem Auftrag.</p>'}`;
}
function positionenVon(a) {
  if (Array.isArray(a.positionen) && a.positionen.length) return a.positionen;
  return a.betrag ? [{ name: a.anliegen || '3D-Druck', menge: 1, einzel: Number(a.betrag), summe: Number(a.betrag) }] : [];
}
function kundenBlock(a) {
  const k = kontaktVon(a) || {};
  const [st, plz, ort] = addrParts(k.strasse || k.plz || k.adresse ? k : { adresse: a.adresse });
  return [k.firma || a.firma, k.name || a.name, st, [plz, ort].filter(Boolean).join(' '), k.email || a.email].filter(Boolean).join('\n');
}
function aufgabenTabHtml(a) {
  const list = S.aufgaben.filter((x) => x.kundeId === a.id).sort((x, y) => (x.erledigt - y.erledigt) || String(x.faellig || '9999').localeCompare(String(y.faellig || '9999')));
  return `<form class="form" id="atForm"><label class="fld full">Neue Aufgabe zu diesem Auftrag<input name="titel" required autocomplete="off" placeholder="z. B. Maße nachfragen"></label><label class="fld">Fällig am<input name="faellig" type="date"></label><div style="display:flex;align-items:flex-end"><button class="btn" type="submit">Hinzufügen</button></div></form>
    <div class="rows" id="atList">${list.length ? list.map(taskRow).join('') : '<p class="empty">Keine Aufgaben zu diesem Auftrag.</p>'}</div>`;
}
function datenForm(a) {
  const c = a || { status: 'anfrage', kanal: 'Telefon' };
  return `<form class="form" id="aForm">
    ${a ? '' : `<label class="fld">Status<select name="status">${STATUS.map((s) => `<option value="${s.id}" ${s.id === c.status ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select></label>`}
    <label class="fld ${a ? 'full' : ''}">Name<input name="name" value="${esc(c.name)}" autocomplete="off"></label>
    <label class="fld">E-Mail<input name="email" type="email" value="${esc(c.email)}" autocomplete="off"></label>
    <label class="fld">Telefon<input name="telefon" inputmode="tel" value="${esc(c.telefon)}" autocomplete="off"></label>
    <label class="fld">Firma<input name="firma" value="${esc(c.firma)}" autocomplete="off"></label>
    <label class="fld">Kanal<select name="kanal">${KANAELE.map((k) => `<option ${k === (c.kanal || 'Sonstiges') ? 'selected' : ''}>${esc(k)}</option>`).join('')}${c.kanal && !KANAELE.includes(c.kanal) ? `<option selected>${esc(c.kanal)}</option>` : ''}</select></label>
    <label class="fld full">Adresse<input name="adresse" value="${esc(c.adresse)}" placeholder="Straße Nr., PLZ Ort" autocomplete="off"></label>
    <label class="fld full">Worum geht es<input name="anliegen" value="${esc(c.anliegen)}" autocomplete="off"></label>
    <label class="fld">Betrag €<input name="betrag" inputmode="decimal" value="${esc(c.betrag != null ? String(c.betrag).replace('.', ',') : '')}" autocomplete="off"></label>
    <label class="fld">Rechnungsnummer<input name="rechnungsnr" value="${esc(c.rechnungsnr)}" autocomplete="off"></label>
    <label class="fld">Nächster Schritt<input name="naechster" value="${esc(c.naechster)}" placeholder="z. B. Datei anfordern" autocomplete="off"></label>
    <label class="fld">Wiedervorlage<input name="wiedervorlage" type="date" value="${esc(c.wiedervorlage)}"></label>
    <label class="fld full">Notiz<textarea name="notiz" rows="4">${esc(c.notiz)}</textarea></label>
    <label class="toggle full"><input type="checkbox" name="zahlungNachLieferung" ${c.zahlungNachLieferung ? 'checked' : ''}> Lieferung auf Rechnung (erst liefern, dann Rechnung, z. B. Firmenkunden)</label>
    <div class="full actions" style="justify-content:space-between">${a ? '<span class="actions"><button type="button" class="btn danger" data-a="delete">Löschen</button><button type="button" class="btn ghost" data-a="dup">Duplizieren</button></span>' : '<span></span>'}<button class="btn" type="submit">${a ? 'Speichern' : 'Auftrag anlegen'}</button></div>
  </form>`;
}

async function kontaktFuer(data) {
  const ex = (data.email && S.kontakte.find((k) => norm(k.email) === norm(data.email))) || (data.telefon && S.kontakte.find((k) => k.telefon && String(k.telefon).replace(/\D/g, '').slice(-9) === String(data.telefon).replace(/\D/g, '').slice(-9)));
  if (ex) return ex;
  if (!data.name && !data.email && !data.telefon) return null;
  const id = uid('c');
  const [st, plz, ort] = addrParts({ adresse: data.adresse });
  return await put('kontakte', id, { name: data.name || data.email || data.telefon, email: data.email, telefon: data.telefon, firma: data.firma, adresse: data.adresse, strasse: st, plz, ort, quelle: String(data.kanal || 'manuell').toLowerCase(), angelegt: new Date().toISOString(), letzteAnfrage: new Date().toISOString(), anfragen: 1 }).then((d) => ({ ...d, id }));
}

const aBox = $('auftragBox');
aBox.addEventListener('input', (e) => {
  if (reEntwurf && ['reAn', 'reBetreff', 'reText'].includes(e.target.id)) { reEntwurf[{ reAn: 'an', reBetreff: 'betreff', reText: 'text' }[e.target.id]] = e.target.value; if (e.target.id === 'reAn') { const b = aBox.querySelector('[data-a="reSenden"]'); if (b) b.disabled = !e.target.value.trim(); } return; }
  if (e.target.closest('#aForm')) aDirty = true;
  if (comp && e.target.id === 'cText') comp.text = e.target.value;
  if (comp && e.target.id === 'cBetreff') comp.betreff = e.target.value;
  if (comp && e.target.id === 'cAn') { comp.an = e.target.value.trim(); const b = aBox.querySelector('[data-a="send"]'); if (b) b.disabled = !comp.an; }
});
aBox.addEventListener('change', async (e) => {
  if (e.target.id !== 'aStatus') return;
  const a = kunde(openId); if (!a) return;
  try { await setStatus(a, e.target.value); toast(`Status: ${SL(e.target.value).label}`); } catch (err) { toast(errMsg(err), true); }
});
aBox.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (e.target.id === 'atForm') {
    const f = e.target; const t = f.titel.value.trim(); if (!t) return;
    try { await addTask(t, f.faellig.value, openId); } catch (err) { toast(errMsg(err), true); }
    return;
  }
  if (e.target.id !== 'aForm') return;
  const f = e.target;
  const data = {
    name: f.name.value.trim(), email: f.email.value.trim(), telefon: f.telefon.value.trim(), firma: f.firma.value.trim(),
    kanal: f.kanal.value, adresse: f.adresse.value.trim(), anliegen: f.anliegen.value.trim(), betrag: parseNum(f.betrag.value),
    rechnungsnr: f.rechnungsnr.value.trim(), naechster: f.naechster.value.trim(), wiedervorlage: f.wiedervorlage.value || '', notiz: f.notiz.value.trim(),
    zahlungNachLieferung: f.zahlungNachLieferung.checked,
  };
  if (!data.name && !data.email && !data.telefon) { toast('Bitte Name, E-Mail oder Telefon angeben.', true); f.name.focus(); return; }
  if (data.email && !/^\S+@\S+\.\S+$/.test(data.email)) { toast('Die E-Mail-Adresse sieht nicht vollständig aus.', true); f.email.focus(); return; }
  const btn = f.querySelector('[type=submit]'); btn.disabled = true;
  try {
    if (isNew()) {
      const status = f.status.value;
      const k = await kontaktFuer(data);
      const id = uid('m'), jetzt = new Date().toISOString();
      await put('kunden', id, {
        ...data, status, statusSeit: jetzt, letzteAktivitaet: jetzt, neu: false, quelle: 'manuell', kontaktId: k?.id || '', kundennr: k?.kundennr || '',
        anfrage: { quelle: data.kanal, eingang: jetzt, nachricht: data.notiz }, ...(BEZAHLT_AB.has(status) ? { bezahltAm: jetzt } : {}),
        verlauf: [`${stamp()}: von Hand angelegt`],
      });
      aDirty = false; openId = id; aTab = 'ueberblick'; renderAuftrag(); toast('Auftrag angelegt');
    } else {
      const a = kunde(openId);
      const extra = {};
      if (!a.kontaktId && (data.email || data.telefon)) { const k = await kontaktFuer(data); if (k) { extra.kontaktId = k.id; extra.kundennr = k.kundennr || ''; } }
      await patch('kunden', openId, { ...data, ...extra });
      aDirty = false; toast('Gespeichert');
    }
  } catch (err) { toast(errMsg(err), true); } finally { btn.disabled = false; }
});
aBox.addEventListener('click', async (e) => {
  const tabBtn = e.target.closest('#aTabs [data-tab]');
  if (tabBtn) { if (aTab === 'daten' && aDirty && !confirm('Ungespeicherte Änderungen verwerfen?')) return; aDirty = false; aTab = tabBtn.dataset.tab; $('aTabs').innerHTML = tabsHtml(kunde(openId)); renderATab(kunde(openId)); return; }
  const more = e.target.closest('[data-more]'); if (more) { $(more.dataset.more)?.classList.remove('clamp'); more.remove(); return; }
  const tplBtn = e.target.closest('[data-tpl]'); if (tplBtn) { const a = kunde(openId); const an = comp?.an; setComposer(a, tplBtn.dataset.tpl); if (an) comp.an = an; renderComposer(a); return; }
  if (await taskAction(e)) return;
  const reArt = e.target.closest('[data-reart]');
  if (reArt && reEntwurf) { const a = kunde(openId); const re = rechnungVon(reEntwurf.id); if (a && re) { Object.assign(reEntwurf, reMail(re, a, reArt.dataset.reart)); renderATab(a); } return; }
  const beleg = e.target.closest('.re-belege [data-re]');
  if (beleg) { reAnsicht = beleg.dataset.re; reEntwurf = null; renderATab(kunde(openId)); return; }
  const actEl = e.target.closest('[data-a]'); if (!actEl) return;
  const act = actEl.dataset.a;
  if (act === 'close') { $('auftragDlg').close(); return; }
  if (isNew()) return;
  const a = kunde(openId); if (!a) return;
  try {
    if (act.startsWith('status:')) { const st = act.slice(7); if (st === 'abgesagt' && !confirm('Auftrag als abgesagt markieren?')) return; await setStatus(a, st); toast(`Status: ${SL(st).label}`); return; }
    if (['rePdf', 'rePdfLaden', 'reBezahlt', 'reOffen', 'reStorno', 'reSenden'].includes(act)) { await reAktion(act, a, actEl); return; }
    if (act === 'reErstellen') { await reErstellen(a, actEl); return; }
    if (act === 'firma') { firmaDialog(); return; }
    if (act === 'reZurueck') { reAnsicht = null; renderATab(a); return; }
    if (act.startsWith('tpl:')) { aTab = 'nachrichten'; setComposer(a, act.slice(4)); $('aTabs').innerHTML = tabsHtml(a); renderATab(a); return; }
    switch (act) {
      case 'kunde': { const k = kontaktVon(a); if (k) openKunde(k.id); return; }
      case 'dup': { if (!confirm(`Auftrag „${a.anliegen || a.name || ''}“ duplizieren?`)) return; await duplizieren(a); return; }
      case 'ppAdd': posDraft.list.push({ name: '', mats: '', menge: 1, einzel: 0 }); posDraft.dirty = true; renderATab(a); return;
      case 'ppDel': posDraft.list.splice(+actEl.dataset.i, 1); posDraft.dirty = true; renderATab(a); return;
      case 'ppSave': await ppSpeichern(a); return;
      case 'reply': aTab = 'nachrichten'; comp = null; $('aTabs').innerHTML = tabsHtml(a); renderATab(a); return;
      case 'kalk': kalkFuerAuftrag(a.id); return;
      case 'zusage': aTab = 'rechnung'; $('aTabs').innerHTML = tabsHtml(a); renderATab(a); return;
      case 'versendet': await setStatus(a, 'abgeschlossen', { naechster: 'Bewertung anfragen', wiedervorlage: plusDays(5) }); aTab = 'nachrichten'; setComposer(kunde(a.id), 'versand'); $('aTabs').innerHTML = tabsHtml(kunde(a.id)); renderATab(kunde(a.id)); return;
      case 'send': {
        const an = (comp.an || '').trim(), betreff = (comp.betreff || '').trim(), text = (comp.text || '').trim();
        if (!/^\S+@\S+\.\S+$/.test(an)) { toast('Bitte eine gültige E-Mail-Adresse eintragen.', true); return; }
        if (/\[[^\]]+\]/.test(text)) { toast('Bitte zuerst die Platzhalter in eckigen Klammern ausfüllen.', true); return; }
        if (!betreff || text.length < 5) { toast('Betreff und Nachricht dürfen nicht leer sein.', true); return; }
        if (!confirm(`E-Mail „${betreff}“ jetzt an ${an} senden?`)) return;
        actEl.disabled = true; actEl.textContent = 'Sendet …';
        await api('/api/intern/mail', { kundeId: a.id, an, betreff, text, vorlage: vorlagen().find((t) => t.id === comp.tpl)?.label || '', antwortAuf: comp.antwortAuf });
        const tpl = comp.tpl;
        if (!a.email) await patch('kunden', a.id, { email: an });
        if (tpl === 'angebot' && a.status === 'anfrage') await setStatus(a, 'angebot');
        if (tpl === 'absage' && !DONE.has(a.status)) await setStatus(a, 'abgesagt');
        comp = null; await sync(); toast(`E-Mail an ${an} gesendet`);
        if (aTab === 'nachrichten' && kunde(a.id)) renderATab(kunde(a.id));
        return;
      }
      case 'wa': { const tel = intlPhone(telOf(a)); if (tel) { window.open(`https://wa.me/${tel}?text=${encodeURIComponent(comp.text)}`, '_blank', 'noopener'); await patch('kunden', a.id, { verlauf: [...(a.verlauf || []), `${stamp()}: WhatsApp „${vorlagen().find((t) => t.id === comp.tpl)?.label || 'Nachricht'}“ geöffnet`].slice(-40) }); } return; }
      case 'copyMsg': if (await copyText(comp.text)) toast('Nachricht kopiert'); return;
      case 'kopen': kalkFuerAuftrag(a.id, actEl.dataset.k); return;
      case 'kdel': { if (!confirm('Kalkulation löschen?')) return; await patch('kunden', a.id, { kalkulationen: (a.kalkulationen || []).filter((k) => k.id !== actEl.dataset.k) }); return; }
      case 'kuse': {
        const k = (a.kalkulationen || []).find((x) => x.id === actEl.dataset.k); if (!k) return;
        const upd = await patch('kunden', a.id, { betrag: k.gesamt, positionen: k.positionen || [], angebotstext: k.angebotstext || '', angebotKalkId: k.id, verlauf: [...(a.verlauf || []), `${stamp()}: Kalkulation „${k.label || ''}“ (${euro(k.gesamt)}) als Angebot übernommen`].slice(-40) });
        aTab = 'nachrichten'; setComposer({ ...a, ...upd }, 'angebot'); $('aTabs').innerHTML = tabsHtml(kunde(a.id)); renderATab(kunde(a.id));
        toast('Angebot vorbereitet – prüfen und senden'); return;
      }
      case 'delete': {
        if (!confirm(`Auftrag „${a.name || a.anliegen || ''}“ endgültig löschen? Das kann nicht rückgängig gemacht werden.`)) return;
        await remove('kunden', a.id); $('auftragDlg').close(); toast('Auftrag gelöscht'); return;
      }
    }
  } catch (err) { toast(errMsg(err), true); if (act === 'send') { actEl.disabled = false; actEl.textContent = 'Senden'; } }
});

/* ===================== Rechnungen (eigene, ohne Lexware) ===================== */
const RE_API = '/api/intern/rechnung';
const ZAHLARTEN = ['Überweisung', 'PayPal', 'Bar', 'Etsy', 'Karte'];
const rechnungen = () => S.rechnungen || [];
const rechnungVon = (id) => rechnungen().find((r) => r.id === id);
const firmaDaten = () => S.meta.firma || {};
const FIRMA_VORGABE = { name: 'LayerForm', inhaber: 'Benjamin Ridel', strasse: 'Ludwig-Bechstein-Weg 25a', plz: '22941', ort: 'Bargteheide', email: 'info@layer-form.de', telefon: '+49 176 85922649', web: 'www.layer-form.de', praefix: 'RE', zahlungsziel: 14, kleinunternehmer: true };
function firmaFehlt() { const f = firmaDaten(); return [!f.strasse && 'Straße', !f.plz && 'PLZ', !f.ort && 'Ort', !f.steuernummer && !f.ustid && 'Steuernummer'].filter(Boolean); }
function reStatus(r) {
  if (r.typ === 'storno') return { t: 'Storno', c: '', k: 'storno' };
  if (r.storniertDurch) return { t: 'Storniert', c: '', k: 'storniert' };
  if (r.bezahltAm) return { t: `Bezahlt ${dmy(r.bezahltAm)}`, c: 'ok', k: 'bezahlt' };
  if (r.faellig && r.faellig < todayStr()) return { t: `Überfällig seit ${dmy(r.faellig)}`, c: 'warn', k: 'ueberfaellig' };
  return { t: r.faellig ? `Offen, fällig ${dmy(r.faellig)}` : 'Offen', c: 'cy', k: 'offen' };
}
const reName = (r) => r.empfaenger?.firma || r.empfaenger?.name || 'Ohne Namen';
async function rePdf(id, laden) {
  const r = rechnungVon(id);
  const w = laden ? null : window.open('', '_blank');
  try {
    const res = await fetch(`${RE_API}?pdf=${encodeURIComponent(id)}`, { credentials: 'same-origin', headers: { 'X-LF-Intern': '1' } });
    if (!res.ok) { let m = ''; try { m = (await res.json()).error; } catch {} throw new Error(m || 'PDF nicht verfügbar'); }
    const url = URL.createObjectURL(await res.blob());
    if (w) w.location.href = url;
    else { const a = document.createElement('a'); a.href = url; a.download = `${r?.typ === 'storno' ? 'Stornorechnung' : 'Rechnung'}-${r?.nummer || id}.pdf`; document.body.append(a); a.click(); a.remove(); }
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  } catch (e) { w?.close(); toast(errMsg(e), true); }
}
function reZeile(r, mitKunde) {
  const st = reStatus(r);
  return `<button class="row" data-re="${esc(r.id)}"><span class="main"><b class="re-nr"><span>${esc(r.typ === 'storno' ? 'Storno ' : '')}${esc(r.nummer)}</span>${mitKunde ? `<span class="note">${esc(reName(r))}</span>` : ''}</b><small>${esc(dmy(r.datum))}${r.typ === 'storno' && r.bezug ? ` · zu ${esc(r.bezug.nummer)}` : ''}${r.versendetAm ? ' · per E-Mail versendet' : ''}</small></span>
    <span class="side"><b class="num">${esc(euro(r.summe))}</b><span class="chip ${st.c}">${esc(st.t)}</span></span></button>`;
}

/* ---- Reiter „Rechnung“ im Auftrag ---- */
let reEntwurf = null, reAnsicht = null;
function reMail(re, a, art) {
  const c = { ...a, rechnungsnr: re.nummer, betrag: re.summe };
  const zahlung = re.bezahltAm ? 'Der Betrag ist bereits bezahlt, vielen Dank!' : re.faellig ? `Bitte überweisen Sie den Betrag bis zum ${dmy(re.faellig)} mit dem Verwendungszweck ${re.nummer}. Die Bankverbindung steht auf der Rechnung.` : '';
  if (art === 'erinnerung') return { art, betreff: `Zahlungserinnerung: Rechnung ${re.nummer}`, text: fuelleVorlage(`{anrede}\n\nich wollte kurz an die Rechnung ${re.nummer} vom ${dmy(re.datum)} über ${euro(re.summe)} erinnern${re.faellig ? `, die am ${dmy(re.faellig)} fällig war` : ''}. Die Rechnung hängt noch einmal an.\n\nFalls Sie bereits überwiesen haben, betrachten Sie diese Nachricht einfach als erledigt.\n\n{signatur}`, c) };
  if (art === 'storno') return { art, betreff: `Stornorechnung ${re.nummer}`, text: fuelleVorlage(`{anrede}\n\nanbei die Stornorechnung ${re.nummer} zur Rechnung ${re.bezug?.nummer || ''}. ${re.bezahltAm ? 'Den bereits gezahlten Betrag erstatte ich Ihnen.' : 'Sie müssen nichts bezahlen.'}\n\n{signatur}`, c) };
  return { art: 'rechnung', betreff: `Ihre Rechnung ${re.nummer} von LayerForm`, text: fuelleVorlage(`{anrede}\n\nvielen Dank für Ihren Auftrag! Im Anhang finden Sie die Rechnung ${re.nummer} über ${euro(re.summe)}.\n\n${zahlung}\n\n{signatur}`, c).replace(/\n{3,}/g, '\n\n') };
}
function reSendenHtml(re, a) {
  const ueber = !re.bezahltAm && re.faellig && re.faellig < todayStr();
  const vorgabe = re.typ === 'storno' ? 'storno' : ueber && re.versendetAm ? 'erinnerung' : 'rechnung';
  if (!reEntwurf || reEntwurf.id !== re.id) reEntwurf = { id: re.id, an: re.empfaenger?.email || mailOf(a) || '', ...reMail(re, a, vorgabe) };
  const E = reEntwurf;
  return `<div class="re-senden"><div class="re-senden-kopf"><h3>Per E-Mail senden</h3>${re.typ === 'storno' ? '' : `<div class="tpl-chips"><button type="button" data-reart="rechnung" aria-pressed="${E.art === 'rechnung'}">Rechnung</button><button type="button" data-reart="erinnerung" aria-pressed="${E.art === 'erinnerung'}">Zahlungserinnerung</button></div>`}</div>
    <div class="form"><label class="fld">An<input id="reAn" type="email" value="${esc(E.an)}" placeholder="E-Mail des Kunden" autocomplete="off"></label><label class="fld">Betreff<input id="reBetreff" value="${esc(E.betreff)}" autocomplete="off"></label>
    <label class="fld full">Nachricht<textarea id="reText" rows="8">${esc(E.text)}</textarea></label></div>
    <div class="actions"><button class="btn" data-a="reSenden" ${E.an ? '' : 'disabled'}>Mit PDF senden</button><span class="note">${re.typ === 'storno' ? 'Stornorechnung' : 'Rechnung'}-${esc(re.nummer)}.pdf hängt an.</span></div></div>`;
}
function reKarteHtml(re, a) {
  const st = reStatus(re);
  return `<div class="re-karte">
    <div class="re-kopf"><div><span class="re-typ">${re.typ === 'storno' ? 'Stornorechnung' : 'Rechnung'}</span><h3 class="num">${esc(re.nummer)}</h3></div><span class="chip ${st.c}">${esc(st.t)}</span></div>
    <div class="fields">
      <div class="field"><span>Betrag</span><b class="num">${esc(euro(re.summe))}</b></div>
      <div class="field"><span>Rechnungsdatum</span><b>${esc(dmy(re.datum))}</b></div>
      <div class="field"><span>An</span><b>${esc(reName(re))}</b></div>
      <div class="field"><span>Versendet</span><b>${re.versendetAm ? esc(dmyhm(re.versendetAm)) : 'noch nicht'}</b></div>
    </div>
    <div class="actions"><button class="btn ghost sm" data-a="rePdf" data-id="${esc(re.id)}">PDF ansehen</button><button class="btn ghost sm" data-a="rePdfLaden" data-id="${esc(re.id)}">Herunterladen</button>
      ${re.typ !== 'storno' && !re.storniertDurch && !re.bezahltAm ? `<button class="btn sm" data-a="reBezahlt" data-id="${esc(re.id)}">Zahlung eingegangen</button>` : ''}
      ${re.typ !== 'storno' && re.bezahltAm ? `<button class="link-btn" data-a="reOffen" data-id="${esc(re.id)}">Doch nicht bezahlt</button>` : ''}
      ${re.typ !== 'storno' && !re.storniertDurch ? `<button class="btn danger sm" data-a="reStorno" data-id="${esc(re.id)}">Stornieren</button>` : ''}</div>
  </div>`;
}
function rechnungHtml(a) {
  const re = a.rechnungId ? rechnungVon(a.rechnungId) : null;
  const frueher = rechnungen().filter((r) => r.auftragId === a.id && r.id !== a.rechnungId).sort((x, y) => String(y.erstellt).localeCompare(String(x.erstellt)));
  const belege = frueher.length ? `<div><span class="lbl">Frühere Belege zu diesem Auftrag</span><div class="rows re-belege">${frueher.map((r) => reZeile(r, false)).join('')}</div></div>` : '';
  const ansicht = reAnsicht ? rechnungVon(reAnsicht) : null;
  if (ansicht && ansicht.auftragId === a.id && ansicht.id !== a.rechnungId) return `<div class="actions"><button class="link-btn" data-a="reZurueck">← Zurück zur aktuellen Rechnung</button></div>` + reKarteHtml(ansicht, a) + reSendenHtml(ansicht, a);
  if (a.rechnungId && !re) return '<p class="empty">Rechnung wird geladen …</p>';
  if (re) return reKarteHtml(re, a) + reSendenHtml(re, a) + belege;
  const fehlt = firmaFehlt();
  if (fehlt.length) return `<div class="re-hinweis"><b>Einmal die Firmendaten eintragen</b><p>Damit die Rechnung alle Pflichtangaben hat, fehlen noch: ${esc(fehlt.join(', '))}.</p><div class="actions"><button class="btn sm" data-a="firma">Firmendaten eintragen</button></div></div>` + belege;
  const k = kontaktVon(a) || {};
  const [st, plz, ort] = addrParts(k.strasse || k.plz || k.adresse ? k : { adresse: a.adresse });
  const F = firmaDaten();
  const alt = a.rechnungsnr && !a.rechnungId ? `<p class="note re-alt">Eingetragen ist noch die Rechnung ${esc(a.rechnungsnr)} aus Lexware. Du kannst hier eine neue Rechnung erstellen, falls nötig.</p>` : '';
  return `${alt}<div class="steps">
    <div class="step"><h3>Rechnung an</h3><div class="form">
      <label class="fld">Name<input id="reName" value="${esc(k.name || a.name || '')}" autocomplete="off"></label>
      <label class="fld">Firma<input id="reFirma" value="${esc(k.firma || a.firma || '')}" placeholder="optional" autocomplete="off"></label>
      <label class="fld full">Straße und Hausnummer<input id="reStrasse" value="${esc(st || '')}" autocomplete="off"></label>
      <label class="fld">PLZ<input id="rePlz" value="${esc(plz || '')}" inputmode="numeric" autocomplete="off"></label>
      <label class="fld">Ort<input id="reOrt" value="${esc(ort || '')}" autocomplete="off"></label>
      <label class="fld full">E-Mail für den Versand<input id="reMail" type="email" value="${esc(k.email || a.email || '')}" autocomplete="off"></label>
    </div><p class="note">Bis 250 € reicht der Name (Kleinbetragsrechnung), darüber braucht es die volle Anschrift.</p></div>
    <div class="step"><h3>Positionen</h3>${posEditorHtml(a)}</div>
    <div class="step"><h3>Datum und Zahlung</h3><div class="form">
      <label class="fld">Rechnungsdatum<input id="reDatum" type="date" value="${todayStr()}" max="${todayStr()}"></label>
      <label class="fld">Leistungsdatum<input id="reLeistung" type="date" value="${esc(/^\d{4}-\d{2}-\d{2}$/.test(a.lieferdatum || '') && a.lieferdatum <= todayStr() ? a.lieferdatum : todayStr())}"></label>
      <label class="fld">Zahlungsziel in Tagen<input id="reZiel" inputmode="numeric" value="${esc(String(F.zahlungsziel ?? 14))}"></label>
      <label class="fld">Zahlart<select id="reZahlart">${ZAHLARTEN.map((z) => `<option>${z}</option>`).join('')}</select></label>
      <label class="toggle full"><input type="checkbox" id="reBez" ${BEZAHLT_AB.has(a.status) || a.bezahltAm ? 'checked' : ''}> Ist schon bezahlt (z. B. über PayPal oder Etsy)</label>
      <label class="fld full">Hinweis auf der Rechnung<input id="reBem" placeholder="optional, z. B. Abholung in Bargteheide" autocomplete="off"></label>
    </div></div>
  </div>
  <div class="re-fuss"><button class="btn" data-a="reErstellen">Rechnung erstellen</button><span class="note">Bekommt die nächste Rechnungsnummer und ist danach festgeschrieben. Korrekturen gehen per Storno.</span></div>${belege}`;
}
async function reErstellen(a, btn) {
  const list = posDraft && posDraft.id === a.id ? posDraft.list : positionenVon(a);
  const pos = list.filter((p) => String(p.name || '').trim()).map((p) => ({ name: String(p.name).trim(), beschreibung: String(p.mats || '').trim(), menge: Number(p.menge) || 0, einzel: Number(p.einzel) || 0 }));
  if (!pos.length) { toast('Bitte mindestens eine Position mit Bezeichnung und Preis anlegen.', true); return; }
  if (pos.some((p) => p.menge <= 0)) { toast('Jede Position braucht eine Menge über 0.', true); return; }
  const summe = Math.round(pos.reduce((n, p) => n + p.menge * p.einzel, 0) * 100) / 100;
  if (summe <= 0) { toast('Der Rechnungsbetrag muss größer als 0 sein.', true); return; }
  const v = (id) => ($(id)?.value || '').trim();
  const emp = { name: v('reName'), firma: v('reFirma'), strasse: v('reStrasse'), plz: v('rePlz'), ort: v('reOrt'), email: v('reMail'), kundennr: kontaktVon(a)?.kundennr || a.kundennr || '' };
  if (!emp.name && !emp.firma) { toast('Bitte den Namen des Kunden eintragen.', true); $('reName').focus(); return; }
  if (summe > 250 && (!emp.strasse || !emp.plz || !emp.ort)) { toast('Ab 250 € braucht die Rechnung die volle Anschrift.', true); $('reStrasse').focus(); return; }
  const bez = $('reBez').checked;
  if (!confirm(`Rechnung über ${euro(summe)} an ${emp.firma || emp.name} erstellen?\n\nSie bekommt die nächste Rechnungsnummer und ist danach festgeschrieben. Korrekturen gehen nur per Storno.`)) return;
  btn.disabled = true; btn.textContent = 'Wird erstellt …';
  try {
    if (posDraft?.dirty && posDraft.id === a.id) await ppSpeichern(a);
    const j = await api(RE_API, { aktion: 'erstellen', auftragId: a.id, empfaenger: emp, positionen: pos, datum: v('reDatum'), leistungsdatum: v('reLeistung'), zahlungsziel: Number(v('reZiel')) || 0, bezahltAm: bez ? todayStr() : '', zahlart: bez ? v('reZahlart') : '', bemerkung: v('reBem') });
    reEntwurf = null; await sync();
    const neu = kunde(a.id) || a; const re = j.rechnung;
    const vorRechnung = ['anfrage', 'angebot'].includes(neu.status) || (neu.zahlungNachLieferung && neu.status === 'versandbereit');
    if (bez && (vorRechnung || neu.status === 'rechnung')) await setStatus(neu, 'bezahlt', { bezahltAm: new Date().toISOString() });
    else if (!bez && vorRechnung) await setStatus(neu, 'rechnung', re.faellig ? { wiedervorlage: re.faellig } : {});
    if (emp.email && !neu.email) await patch('kunden', a.id, { email: emp.email });
    toast(`Rechnung ${re.nummer} erstellt${emp.email ? '. Jetzt noch per E-Mail senden.' : ''}`);
  } catch (e) { toast(errMsg(e), true); btn.disabled = false; btn.textContent = 'Rechnung erstellen'; }
}
async function reAktion(act, a, el) {
  const id = el.dataset.id || a?.rechnungId; const re = rechnungVon(id);
  if (act === 'rePdf' || act === 'rePdfLaden') { rePdf(id, act === 'rePdfLaden'); return true; }
  if (!re) return false;
  if (act === 'reBezahlt') {
    await api(RE_API, { aktion: 'bezahlt', id }); re.bezahltAm = todayStr();
    if (a && !BEZAHLT_AB.has(a.status)) await setStatus(a, 'bezahlt', { bezahltAm: new Date().toISOString() });
    else if (a && !a.bezahltAm) await patch('kunden', a.id, { bezahltAm: new Date().toISOString() });
    await sync(); toast(`Rechnung ${re.nummer} ist bezahlt`); return true;
  }
  if (act === 'reOffen') { if (!confirm(`Rechnung ${re.nummer} wieder als offen markieren?`)) return true; await api(RE_API, { aktion: 'bezahlt', id, am: null }); await sync(); return true; }
  if (act === 'reStorno') {
    const grund = prompt(`Rechnung ${re.nummer} über ${euro(re.summe)} stornieren?\n\nEs entsteht eine Stornorechnung mit eigener Nummer. Danach kannst du eine neue Rechnung schreiben.\n\nGrund (optional):`, '');
    if (grund === null) return true;
    const j = await api(RE_API, { aktion: 'storno', id, grund });
    reEntwurf = null; await sync();
    toast(`Storniert mit ${j.rechnung.nummer}. Die Stornorechnung kannst du unter „Frühere Belege“ senden.`); return true;
  }
  if (act === 'reSenden') {
    const E = reEntwurf || {}; const an = ($('reAn')?.value || '').trim(), betreff = ($('reBetreff')?.value || '').trim(), text = ($('reText')?.value || '').trim();
    if (!/^\S+@\S+\.\S+$/.test(an)) { toast('Bitte eine gültige E-Mail-Adresse eintragen.', true); return true; }
    if (!betreff || text.length < 5) { toast('Betreff und Nachricht dürfen nicht leer sein.', true); return true; }
    if (!confirm(`${E.art === 'erinnerung' ? 'Zahlungserinnerung' : re.typ === 'storno' ? 'Stornorechnung' : 'Rechnung'} ${re.nummer} jetzt an ${an} senden?`)) return true;
    el.disabled = true; el.textContent = 'Sendet …';
    try { await api(RE_API, { aktion: 'senden', id, an, betreff, text, vorlage: E.art === 'erinnerung' ? 'Zahlungserinnerung' : 'Rechnung' }); }
    catch (e) { el.disabled = false; el.textContent = 'Mit PDF senden'; throw e; }
    reEntwurf = null; await sync(); if ($('auftragDlg').open && openId) refreshAuftrag(); toast(`An ${an} gesendet`); return true;
  }
  return false;
}

/* ---- Übersicht „Rechnungen“ ---- */
const RF = { status: 'alle', jahr: String(new Date().getFullYear()), q: '' };
function renderRechnungen() {
  const box = $('v-rechnungen');
  const alleRe = rechnungen();
  const jahre = [...new Set([String(new Date().getFullYear()), ...alleRe.map((r) => String(r.jahr || String(r.datum).slice(0, 4)))])].sort().reverse();
  const imJahr = alleRe.filter((r) => RF.jahr === 'alle' || String(r.datum).startsWith(RF.jahr));
  const echt = imJahr.filter((r) => r.typ !== 'storno' && !r.storniertDurch);
  const summe = (l) => l.reduce((n, r) => n + (Number(r.summe) || 0), 0);
  const bezahlt = echt.filter((r) => r.bezahltAm), offen = echt.filter((r) => !r.bezahltAm), ueber = offen.filter((r) => r.faellig && r.faellig < todayStr());
  const q = norm(RF.q);
  const liste = imJahr.filter((r) => RF.status === 'alle' || reStatus(r).k === RF.status || (RF.status === 'offen' && reStatus(r).k === 'ueberfaellig') || (RF.status === 'storniert' && reStatus(r).k === 'storno'))
    .filter((r) => !q || [r.nummer, r.empfaenger?.name, r.empfaenger?.firma, r.empfaenger?.kundennr].some((x) => norm(x).includes(q)))
    .sort((x, y) => String(y.datum).localeCompare(String(x.datum)) || (y.lfd || 0) - (x.lfd || 0));
  const fehlt = firmaFehlt();
  const filter = [['alle', 'Alle'], ['offen', 'Offen'], ['ueberfaellig', 'Überfällig'], ['bezahlt', 'Bezahlt'], ['storniert', 'Storniert']];
  box.innerHTML = `<div class="view-head"><div><h1>Rechnungen</h1><p>${plural(echt.length, 'Rechnung', 'Rechnungen')} ${RF.jahr === 'alle' ? 'insgesamt' : RF.jahr} · Kleinunternehmer nach § 19 UStG</p></div>
      <div class="actions"><button class="btn ghost sm" data-a="firma">Firmendaten</button><button class="btn ghost sm" data-a="reCsv" ${imJahr.length ? '' : 'disabled'}>CSV für die Steuer</button></div></div>
    ${fehlt.length ? `<div class="re-hinweis"><b>Bevor du die erste Rechnung schreibst</b><p>Trag einmal deine Firmendaten ein. Es fehlen noch: ${esc(fehlt.join(', '))}.</p><div class="actions"><button class="btn sm" data-a="firma">Firmendaten eintragen</button></div></div>` : ''}
    <div class="grid g-kpi re-kpis">
      <div class="kpi hero"><p>Bezahlt ${RF.jahr === 'alle' ? '' : RF.jahr}</p><b class="num">${esc(euro(summe(bezahlt)) || '0,00 €')}</b><small>${plural(bezahlt.length, 'Rechnung', 'Rechnungen')}</small></div>
      <div class="kpi"><p>Offen</p><b class="num">${esc(euro(summe(offen)) || '0,00 €')}</b><small>${plural(offen.length, 'Rechnung', 'Rechnungen')}</small></div>
      <div class="kpi"><p>Überfällig</p><b class="num" ${ueber.length ? 'style="color:var(--warn)"' : ''}>${esc(euro(summe(ueber)) || '0,00 €')}</b><small>${ueber.length ? plural(ueber.length, 'Rechnung', 'Rechnungen') + ' nachfassen' : 'nichts überfällig'}</small></div>
      <div class="kpi"><p>Nächste Nummer</p><b class="num re-naechste">${esc(reNaechsteVorschau())}</b><small>fortlaufend je Jahr</small></div>
    </div>
    <div class="toolbar"><input class="search" id="rfSearch" type="search" placeholder="Nummer, Kunde, Kundennummer …" value="${esc(RF.q)}" aria-label="Rechnungen durchsuchen">
      <div class="filters">${filter.map(([k, l]) => `<button data-rf="${k}" aria-pressed="${RF.status === k}">${l}</button>`).join('')}</div>
      <select id="rfJahr" class="status-sel" aria-label="Jahr">${['alle', ...jahre].map((j) => `<option value="${j}" ${RF.jahr === j ? 'selected' : ''}>${j === 'alle' ? 'Alle Jahre' : j}</option>`).join('')}</select></div>
    <section class="panel" style="padding:4px 12px"><div class="rows">${liste.length ? liste.map((r) => reZeile(r, true)).join('') : `<p class="empty" style="padding:14px 4px">${alleRe.length ? 'Keine Rechnung passt zum Filter.' : 'Noch keine Rechnung. Rechnungen schreibst du im Auftrag im Reiter „Rechnung“.'}</p>`}</div></section>`;
}
function reNaechsteVorschau() {
  const F = firmaDaten(); const jahr = new Date().getFullYear(); const praefix = String(F.praefix || 'RE').replace(/[^A-Za-z0-9]/g, '') || 'RE';
  const hoechste = Math.max(0, ...rechnungen().filter((r) => Number(r.jahr) === jahr).map((r) => Number(r.lfd) || 0));
  return `${praefix}-${jahr}-${String(Math.max(hoechste + 1, Number(F.naechsteNummer) || 1)).padStart(4, '0')}`;
}
function reCsv() {
  const list = rechnungen().filter((r) => RF.jahr === 'alle' || String(r.datum).startsWith(RF.jahr)).sort((x, y) => String(x.datum).localeCompare(String(y.datum)) || (x.lfd || 0) - (y.lfd || 0));
  const zahl = (n) => (Number(n) || 0).toFixed(2).replace('.', ',');
  const head = ['Rechnungsnummer', 'Art', 'Rechnungsdatum', 'Leistungsdatum', 'Kunde', 'Firma', 'Kundennummer', 'Betrag EUR', 'Fällig', 'Bezahlt am', 'Zahlart', 'Status', 'Bezug'];
  const rows = list.map((r) => [r.nummer, r.typ === 'storno' ? 'Storno' : 'Rechnung', dmy(r.datum), /^\d{4}-\d{2}-\d{2}$/.test(r.leistungsdatum) ? dmy(r.leistungsdatum) : r.leistungsdatum, r.empfaenger?.name, r.empfaenger?.firma, r.empfaenger?.kundennr, zahl(r.summe), dmy(r.faellig), dmy(r.bezahltAm), r.zahlart, reStatus(r).t, r.bezug?.nummer || (r.storniertDurch ? rechnungVon(r.storniertDurch)?.nummer : '')].map(csvCell).join(';'));
  const blob = new Blob(['\uFEFF' + [head.join(';'), ...rows].join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `layerform-rechnungen-${RF.jahr}.csv`; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`${rows.length} Belege exportiert`);
}
const vR = $('v-rechnungen');
vR.addEventListener('input', (e) => { if (e.target.id === 'rfSearch') { RF.q = e.target.value; const pos = e.target.selectionStart; renderRechnungen(); const s = $('rfSearch'); s.focus(); s.setSelectionRange(pos, pos); } });
vR.addEventListener('change', (e) => { if (e.target.id === 'rfJahr') { RF.jahr = e.target.value; renderRechnungen(); } });
vR.addEventListener('click', (e) => {
  const f = e.target.closest('[data-rf]'); if (f) { RF.status = f.dataset.rf; renderRechnungen(); return; }
  const z = e.target.closest('[data-re]'); if (z) { const r = rechnungVon(z.dataset.re); if (r?.auftragId && kunde(r.auftragId)) openAuftrag(r.auftragId, 'rechnung'); else rePdf(z.dataset.re); return; }
  const a = e.target.closest('[data-a]')?.dataset.a;
  if (a === 'firma') firmaDialog(); else if (a === 'reCsv') reCsv();
});

/* ---- Firmendaten ---- */
function firmaDialog() {
  const F = { ...FIRMA_VORGABE, ...firmaDaten() };
  const fld = (n, l, o = {}) => `<label class="fld ${o.full ? 'full' : ''}">${l}<input name="${n}" value="${esc(F[n] ?? '')}" ${o.ph ? `placeholder="${esc(o.ph)}"` : ''} ${o.mode ? `inputmode="${o.mode}"` : ''} autocomplete="off"></label>`;
  $('firmaBox').innerHTML = `<div class="dlg-head"><div class="ttl"><h2>Firmendaten für Rechnungen</h2><p>Stehen im Kopf und Fuß jeder Rechnung. Änderungen gelten nur für neue Rechnungen.</p></div><button class="icon-btn" data-a="close" aria-label="Schließen">${ICON.x}</button></div>
    <form class="dlg-body" id="firmaForm"><div class="form">
      ${fld('name', 'Firmenname')}${fld('inhaber', 'Inhaber')}
      ${fld('strasse', 'Straße und Hausnummer', { full: true })}${fld('plz', 'PLZ', { mode: 'numeric' })}${fld('ort', 'Ort')}
      ${fld('email', 'E-Mail')}${fld('telefon', 'Telefon')}${fld('web', 'Website', { full: true })}
      ${fld('steuernummer', 'Steuernummer', { ph: 'vom Finanzamt, z. B. 30/123/45678' })}${fld('ustid', 'USt-IdNr. oder Kleinunternehmer-ID', { ph: 'optional' })}
      ${fld('bank', 'Bank', { ph: 'z. B. N26' })}${fld('kontoinhaber', 'Kontoinhaber', { ph: 'optional' })}
      ${fld('iban', 'IBAN', { full: true, ph: 'DE..' })}${fld('bic', 'BIC', { ph: 'optional' })}
      ${fld('zahlungsziel', 'Zahlungsziel in Tagen', { mode: 'numeric' })}
      ${fld('praefix', 'Kürzel vor der Nummer', { ph: 'RE' })}${fld('naechsteNummer', 'Nächste Rechnungsnummer', { mode: 'numeric', ph: '1' })}
      <p class="note full">Hast du dieses Jahr schon Rechnungen in Lexware geschrieben? Dann trag hier die nächste freie Nummer ein, z. B. 13. Weiter geht es dann mit ${esc(String(F.praefix || 'RE'))}-${new Date().getFullYear()}-0013. Niedriger als bereits vergebene Nummern geht nicht.</p>
      <label class="toggle full"><input type="checkbox" name="kleinunternehmer" ${F.kleinunternehmer !== false ? 'checked' : ''}> Kleinunternehmer nach § 19 UStG (keine Umsatzsteuer auf der Rechnung)</label>
      <label class="fld full">Zusatztext unten auf der Rechnung<input name="fusstext" value="${esc(F.fusstext || '')}" placeholder="optional" autocomplete="off"></label>
    </div><div class="actions"><button class="btn" type="submit">Speichern</button></div></form>`;
  openDialog($('firmaDlg'));
}
$('firmaBox').addEventListener('click', (e) => { if (e.target.closest('[data-a="close"]')) $('firmaDlg').close(); });
$('firmaBox').addEventListener('submit', async (e) => {
  e.preventDefault(); const f = e.target; const d = Object.fromEntries(new FormData(f));
  d.kleinunternehmer = f.kleinunternehmer.checked;
  d.zahlungsziel = Math.min(90, Math.max(0, parseInt(d.zahlungsziel, 10) || 14));
  d.naechsteNummer = Math.max(1, parseInt(d.naechsteNummer, 10) || 1);
  d.iban = String(d.iban || '').replace(/\s+/g, '').toUpperCase().replace(/(.{4})/g, '$1 ').trim();
  d.bic = String(d.bic || '').trim().toUpperCase();
  if (d.iban && !/^[A-Z]{2}\d{2}[A-Z0-9 ]{10,40}$/.test(d.iban)) { toast('Die IBAN sieht nicht richtig aus.', true); return; }
  if (!d.steuernummer && !d.ustid) { toast('Bitte die Steuernummer eintragen. Sie muss auf jeder Rechnung stehen.', true); f.steuernummer.focus(); return; }
  try { await put('meta', 'firma', d); $('firmaDlg').close(); toast('Firmendaten gespeichert'); if ($('auftragDlg').open && openId) refreshAuftrag(); } catch (err) { toast(errMsg(err), true); }
});


/* ===================== Sprachassistent (Jarvis) ===================== */
const JV = '/api/intern/jarvis';
let jvSchluessel = '';
async function jarvisDialog() {
  const box = $('jarvisBox');
  box.innerHTML = `<div class="dlg-head"><div class="ttl"><h2>Sprachassistent Jarvis</h2><p>Zugang für deinen Echo Dot über Home Assistant</p></div><button class="icon-btn" data-a="close" aria-label="Schließen">${ICON.x}</button></div><div class="dlg-body"><p class="empty">Wird geladen …</p></div>`;
  openDialog($('jarvisDlg'));
  try {
    const [s, g] = await Promise.all([apiGet(JV + '?was=schluessel'), apiGet(JV + '?was=geplant')]);
    jarvisRender(s, g.geplant || []);
  } catch (e) { box.querySelector('.dlg-body').innerHTML = `<p class="warn-t">${esc(errMsg(e))}</p>`; }
}
function jarvisRender(s, geplant) {
  const box = $('jarvisBox');
  box.querySelector('.dlg-body').innerHTML = `
    <div class="jv-status"><span class="chip ${s.verbunden ? 'ok' : ''}">${s.verbunden ? 'Schlüssel eingerichtet' : 'Noch nicht verbunden'}</span>${s.zuletzt ? `<span class="note">Zuletzt benutzt ${esc(dmyhm(s.zuletzt))}</span>` : ''}</div>
    ${jvSchluessel ? `<div class="jv-schluessel"><b>Dein neuer Schlüssel</b><p class="note">Wird nur jetzt angezeigt. Auf dem Server einmal einrichten:</p>
      <pre>echo 'LF_JARVIS_SCHLUESSEL=${esc(jvSchluessel)}' > ~/.jarvis/crm.env
chmod 600 ~/.jarvis/crm.env</pre><div class="actions"><button class="btn sm" data-a="jvKopieren">Befehl kopieren</button></div></div>` : ''}
    <p class="note">Jarvis kann damit: Tagesüberblick vorlesen, Aufträge finden, Status setzen, Aufgaben und Notizen anlegen und Kunden-Mails aus deinen Vorlagen senden oder für später planen. Jede Mail an einen Kunden fragt vorher nach deinem „Ja“.</p>
    <div class="actions"><button class="btn ${s.verbunden ? 'ghost' : ''} sm" data-a="jvNeu">${s.verbunden ? 'Neuen Schlüssel erzeugen' : 'Schlüssel erzeugen'}</button>${s.verbunden ? '<button class="btn ghost danger sm" data-a="jvTrennen">Verbindung trennen</button>' : ''}</div>
    <h3 class="jv-h">Geplante Mails</h3>
    ${geplant.length ? `<div class="rows">${geplant.map((g) => `<div class="row"><span class="main"><b>${esc(g.betreff)}</b><small>${esc(g.name || g.an)} · am ${esc(dmy(g.am))}${g.fehler ? ` · ${esc(g.fehler)}` : ''}</small></span><span class="side"><button class="btn ghost sm" data-a="jvStopp" data-id="${esc(g.id)}">Nicht senden</button></span></div>`).join('')}</div>` : '<p class="note">Keine geplanten Mails.</p>'}`;
}
$('jarvisBox').addEventListener('click', async (e) => {
  const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
  try {
    if (a === 'close') { $('jarvisDlg').close(); return; }
    if (a === 'jvKopieren') { if (await copyText(`echo 'LF_JARVIS_SCHLUESSEL=${jvSchluessel}' > ~/.jarvis/crm.env && chmod 600 ~/.jarvis/crm.env`)) toast('Kopiert. Auf dem Server einfügen.'); return; }
    if (a === 'jvNeu') {
      const s0 = await apiGet(JV + '?was=schluessel');
      if (s0.verbunden && !confirm('Neuen Schlüssel erzeugen? Der alte funktioniert dann nicht mehr, Jarvis braucht den neuen.')) return;
      jvSchluessel = (await api(JV, { aktion: 'schluesselNeu' })).schluessel;
    }
    if (a === 'jvTrennen') { if (!confirm('Jarvis vom CRM trennen?')) return; await api(JV, { aktion: 'schluesselLoeschen' }); jvSchluessel = ''; }
    if (a === 'jvStopp') { const r = await api(JV, { aktion: 'geplantLoeschen', id: e.target.closest('[data-id]').dataset.id }); toast(r.text || 'Gestoppt'); }
    const [s, g] = await Promise.all([apiGet(JV + '?was=schluessel'), apiGet(JV + '?was=geplant')]);
    jarvisRender(s, g.geplant || []);
  } catch (err) { toast(errMsg(err), true); }
});
$('jarvisDlg').addEventListener('close', () => { jvSchluessel = ''; });
/* ===================== Kunde (Kundenkarte) ===================== */
let openKundeId = null;
function openKunde(id) {
  openKundeId = id || '__neu';
  renderKundeDlg();
  openDialog($('kundeDlg'));
  if ($('auftragDlg').open) $('auftragDlg').close();
}
function refreshKunde() {
  const active = document.activeElement;
  if (active && $('kundeBox').contains(active) && /INPUT|TEXTAREA|SELECT/.test(active.tagName)) return;
  if (openKundeId !== '__neu' && !kontakt(openKundeId)) { $('kundeDlg').close(); return; }
  renderKundeDlg();
}
function renderKundeDlg() {
  const neu = openKundeId === '__neu';
  const k = neu ? { kundentyp: 'privat' } : kontakt(openKundeId);
  const au = neu ? [] : auftraegeVon(k).sort((a, b) => String(eingang(b)).localeCompare(String(eingang(a))));
  const [st, plz, ort] = addrParts(k);
  const ums = sumOf(au.filter((a) => BEZAHLT_AB.has(a.status)));
  const msgs = au.flatMap((a) => (a.nachrichten || []).map((m) => ({ ...m, auftrag: a }))).sort((a, b) => String(b.datum).localeCompare(String(a.datum))).slice(0, 5);
  $('kundeBox').innerHTML = `<div class="dlg-head"><div class="ttl"><h2 id="kTitle">${esc(neu ? 'Neuer Kunde' : (k.name || k.email || 'Kunde'))}${k.kundennr ? ` <span class="chip cy">${esc(k.kundennr)}</span>` : ''}</h2><p>${neu ? 'Kundenstamm' : esc([k.firma, k.quelle ? 'Quelle: ' + k.quelle : '', k.angelegt ? 'seit ' + dmy(k.angelegt) : ''].filter(Boolean).join(' · '))}</p></div><button class="icon-btn" data-a="close" aria-label="Schließen">${ICON.x}</button></div>
  <div class="dlg-body">
    ${neu ? '' : `<div class="fields"><div class="field"><span>Aufträge</span><b>${au.length}</b></div><div class="field"><span>Umsatz (bezahlt)</span><b>${esc(euro(ums) || '0,00 €')}</b></div><div class="field"><span>Letzte Anfrage</span><b>${esc(dmy(k.letzteAnfrage) || '–')}</b></div></div>
    <div class="actions"><button class="btn sm" data-a="neuerAuftrag">+ Auftrag für diesen Kunden</button><button class="btn ghost sm" data-a="lex">Adresse kopieren</button>${k.email ? `<a class="btn ghost sm" href="mailto:${esc(k.email)}">Mail-App</a>` : ''}${intlPhone(k.telefon) ? `<a class="btn ghost sm" href="tel:+${esc(intlPhone(k.telefon))}">Anrufen</a>` : ''}</div>`}
    <form class="form" id="kForm">
      <label class="fld full">Name<input name="name" value="${esc(k.name)}" autocomplete="off"></label>
      <label class="fld">Firma<input name="firma" value="${esc(k.firma)}" autocomplete="off"></label>
      <label class="fld">Kundentyp<select name="kundentyp"><option value="privat" ${k.kundentyp !== 'unternehmen' ? 'selected' : ''}>Privat</option><option value="unternehmen" ${k.kundentyp === 'unternehmen' ? 'selected' : ''}>Unternehmen</option></select></label>
      <label class="fld">E-Mail<input name="email" type="email" value="${esc(k.email)}" autocomplete="off"></label>
      <label class="fld">Telefon<input name="telefon" inputmode="tel" value="${esc(k.telefon)}" autocomplete="off"></label>
      <label class="fld full">Straße und Nr.<input name="strasse" value="${esc(st)}" autocomplete="off"></label>
      <label class="fld">PLZ<input name="plz" value="${esc(plz)}" inputmode="numeric" autocomplete="off"></label>
      <label class="fld">Ort<input name="ort" value="${esc(ort)}" autocomplete="off"></label>
      <label class="fld full">Notiz<textarea name="notiz" rows="3">${esc(k.notiz)}</textarea></label>
      <div class="full actions" style="justify-content:space-between">${neu ? '<span></span>' : '<button type="button" class="btn danger" data-a="kdelete">Kunde löschen</button>'}<button class="btn" type="submit">${neu ? 'Kunde anlegen' : 'Speichern'}</button></div>
    </form>
    ${neu ? '' : `<div><span class="lbl">Aufträge</span>${au.length ? `<div class="rows">${au.map((a) => `<button class="row" data-open="${esc(a.id)}"><span class="dot" style="background:${SL(a.status).color}"></span><span class="main"><b><span>${esc(a.anliegen || 'Auftrag')}</span></b><small>${esc(SL(a.status).label)} · ${esc(dmy(eingang(a)))}${a.rechnungsnr ? ' · ' + esc(a.rechnungsnr) : ''}</small></span><span class="side"><b>${esc(euro(a.betrag))}</b></span></button>`).join('')}</div>` : '<p class="empty">Noch kein Auftrag.</p>'}</div>
    ${msgs.length ? `<div><span class="lbl">Letzte Nachrichten</span><div class="rows">${msgs.map((m) => `<button class="row" data-open="${esc(m.auftrag.id)}" data-tab="nachrichten"><span class="main"><b><span>${esc(m.betreff || '(ohne Betreff)')}</span></b><small>${m.richtung === 'ein' ? 'vom Kunden' : 'von dir'} · ${esc(dmyhm(m.datum))}</small></span></button>`).join('')}</div></div>` : ''}`}
  </div>`;
}
const kBox = $('kundeBox');
kBox.addEventListener('submit', async (e) => {
  if (e.target.id !== 'kForm') return; e.preventDefault();
  const f = e.target;
  const d = Object.fromEntries(['name', 'firma', 'kundentyp', 'email', 'telefon', 'strasse', 'plz', 'ort', 'notiz'].map((n) => [n, f[n].value.trim()]));
  if (!d.name && !d.email && !d.telefon) { toast('Bitte Name, E-Mail oder Telefon angeben.', true); return; }
  d.adresse = [d.strasse, [d.plz, d.ort].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  try {
    if (openKundeId === '__neu') {
      const id = uid('c');
      await put('kontakte', id, { ...d, quelle: 'manuell', angelegt: new Date().toISOString(), letzteAnfrage: new Date().toISOString(), anfragen: 0 });
      openKundeId = id; renderKundeDlg(); toast('Kunde angelegt');
    } else { await patch('kontakte', openKundeId, d); toast('Gespeichert'); }
  } catch (err) { toast(errMsg(err), true); }
});
kBox.addEventListener('click', async (e) => {
  const o = e.target.closest('[data-open]'); if (o) { openAuftrag(o.dataset.open, o.dataset.tab); return; }
  const act = e.target.closest('[data-a]')?.dataset.a; if (!act) return;
  if (act === 'close') { $('kundeDlg').close(); return; }
  const k = kontakt(openKundeId); if (!k) return;
  if (act === 'lex') {
    const [st, plz, ort] = addrParts(k);
    if (await copyText([k.firma, k.name, st, [plz, ort].filter(Boolean).join(' '), k.email, k.telefon].filter(Boolean).join('\n'))) toast('Kundendaten kopiert');
  } else if (act === 'neuerAuftrag') {
    openAuftrag(null);
    const f = $('aForm'); f.name.value = k.name || ''; f.email.value = k.email || ''; f.telefon.value = k.telefon || ''; f.firma.value = k.firma || ''; f.adresse.value = k.adresse || addrParts(k).filter(Boolean).join(', ');
  } else if (act === 'kdelete') {
    if (!confirm(`${k.name || k.email || 'Diesen Kunden'} endgültig aus dem Kundenstamm löschen? Aufträge bleiben erhalten.`)) return;
    try { await remove('kontakte', k.id); $('kundeDlg').close(); toast('Kunde gelöscht'); } catch (err) { toast(errMsg(err), true); }
  }
});

/* ===================== Katalog: Produkte und Vorlagen ===================== */
const KAT = { tab: 'produkte', q: '' };
const produkte = () => [...S.produkte].sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'de'));
const PLATZHALTER = [
  ['{anrede}', 'Hallo Name,'], ['{name}', 'Name'], ['{vorname}', 'Vorname'], ['{firma}', 'Firma'], ['{anliegen}', 'Worum geht es'],
  ['{betrag}', 'Betrag'], ['{positionen}', 'Positionsliste'], ['{rechnungsnr}', 'Rechnungsnummer'], ['{kundennr}', 'Kundennummer'],
  ['{mwst}', '§ 19 UStG-Hinweis'], ['{bewertungslink}', 'Google-Bewertung'], ['{signatur}', 'Grußformel'],
];
function renderKatalog() {
  const box = $('v-katalog');
  const q = norm(KAT.q);
  const head = `<div class="view-head"><div><h1>Produkte &amp; Vorlagen</h1><p>Produkte landen mit einem Klick als Position im Auftrag und auf der Rechnung. Vorlagen nutzt du beim Antworten.</p></div>
    <div class="actions">${KAT.tab === 'produkte' ? '<button class="btn sm" data-a="pNew">+ Produkt</button>' : '<button class="btn sm" data-a="vNew">+ Vorlage</button>'}</div></div>
    <div class="filters" style="margin-bottom:12px"><button data-kt="produkte" aria-pressed="${KAT.tab === 'produkte'}">Produkte <span class="note">${S.produkte.length}</span></button><button data-kt="vorlagen" aria-pressed="${KAT.tab === 'vorlagen'}">E-Mail-Vorlagen <span class="note">${vorlagen().length}</span></button></div>`;
  if (KAT.tab === 'produkte') {
    const list = produkte().filter((p) => !q || [p.name, p.artikelnr, p.material, p.beschreibung].some((f) => norm(f).includes(q)));
    box.innerHTML = head + `<div class="toolbar"><input class="search" id="katSearch" type="search" placeholder="Produkt, Artikelnummer, Material …" value="${esc(KAT.q)}" aria-label="Produkte durchsuchen"></div>
      <section class="panel" style="padding:4px 12px"><div class="rows">${list.length ? list.map((p) => `<button class="row" data-prod="${esc(p.id)}">
        <span class="dot" style="background:${p.aktiv === false ? 'var(--subtle)' : 'var(--cyan)'}"></span>
        <span class="main"><b><span>${esc(p.name)}</span>${p.artikelnr ? `<span class="note">${esc(p.artikelnr)}</span>` : ''}${(p.dateien || []).length ? `<span class="chip">${ICON.clip}${p.dateien.length}</span>` : ''}</b><small>${esc([p.beschreibung, p.material, p.aktiv === false ? 'inaktiv' : ''].filter(Boolean).join(' · ') || '–')}</small></span>
        <span class="side"><b>${esc(euro(p.preis))}</b><small>je ${esc(p.einheit || 'Stück')}</small></span></button>`).join('') : `<p class="empty" style="padding:14px 4px">${S.produkte.length ? 'Kein Produkt gefunden.' : 'Noch keine Produkte. Lege Artikel an, die du öfter verkaufst, oder speichere eine Kalkulation als Produkt.'}</p>`}</div></section>`;
  } else {
    box.innerHTML = head + `<section class="panel" style="padding:4px 12px"><div class="rows">${vorlagen().map((v) => `<button class="row" data-vorl="${esc(v.id)}">
        <span class="main"><b><span>${esc(v.label)}</span></b><small>${esc(v.betreff)} · ${esc(String(v.text).replace(/\{\w+\}/g, '').replace(/\s+/g, ' ').trim().slice(0, 90))}</small></span>
        <span class="side"><small>bearbeiten</small></span></button>`).join('')}</div></section>
      <p class="note" style="margin-top:10px">Platzhalter werden beim Schreiben automatisch gefüllt: ${PLATZHALTER.map(([k]) => esc(k)).join(' ')}. Text in [eckigen Klammern] musst du vor dem Senden ersetzen.</p>
      <div class="actions" style="margin-top:10px"><button class="btn ghost sm" data-a="vReset">Standardvorlagen wiederherstellen</button></div>`;
  }
}
const vKat = $('v-katalog');
vKat.addEventListener('input', (e) => { if (e.target.id === 'katSearch') { KAT.q = e.target.value; const pos = e.target.selectionStart; renderKatalog(); const s = $('katSearch'); s.focus(); s.setSelectionRange(pos, pos); } });
vKat.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-kt]'); if (t) { KAT.tab = t.dataset.kt; KAT.q = ''; renderKatalog(); return; }
  const p = e.target.closest('[data-prod]'); if (p) { openProdukt(p.dataset.prod); return; }
  const v = e.target.closest('[data-vorl]'); if (v) { openVorlage(v.dataset.vorl); return; }
  const a = e.target.closest('[data-a]')?.dataset.a;
  if (a === 'pNew') openProdukt(null);
  else if (a === 'vNew') openVorlage(null);
  else if (a === 'vReset') {
    if (!confirm('Alle Vorlagen auf den Standard zurücksetzen? Eigene Änderungen gehen verloren.')) return;
    try { await put('meta', 'vorlagen', { items: DEFAULT_VORLAGEN }); renderKatalog(); toast('Standardvorlagen wiederhergestellt'); } catch (err) { toast(errMsg(err), true); }
  }
});

/* Bearbeiten-Dialog für Produkt oder Vorlage */
let edit = null; // { art: 'produkt'|'vorlage', id, neu }
function openProdukt(id, preset) {
  const p = id ? S.produkte.find((x) => x.id === id) : { einheit: 'Stück', aktiv: true, ...(preset || {}) };
  if (!p) return;
  edit = { art: 'produkt', id: id || uid('p'), neu: !id, dateien: JSON.parse(JSON.stringify(p.dateien || [])), laeuft: 0, kalk: p.kalk || null };
  $('editBox').innerHTML = `<div class="dlg-head"><div class="ttl"><h2>${id ? esc(p.name) : 'Neues Produkt'}</h2><p>Erscheint als Position in Aufträgen und auf der Rechnung</p></div><button class="icon-btn" data-a="close" aria-label="Schließen">${ICON.x}</button></div>
  <div class="dlg-body"><form class="form" id="eForm">
    <label class="fld full">Bezeichnung (wie auf der Rechnung)<input name="name" value="${esc(p.name)}" required autocomplete="off" placeholder="z. B. Box komplett (Box + Deckel)"></label>
    <label class="fld">Preis je Einheit €<input name="preis" inputmode="decimal" value="${esc(p.preis != null ? String(p.preis).replace('.', ',') : '')}" autocomplete="off"></label>
    <label class="fld">Einheit<input name="einheit" value="${esc(p.einheit || 'Stück')}" autocomplete="off"></label>
    <label class="fld">Artikelnummer<input name="artikelnr" value="${esc(p.artikelnr)}" autocomplete="off" placeholder="optional"></label>
    <label class="fld">Material / Farbe<input name="material" value="${esc(p.material)}" autocomplete="off" placeholder="z. B. PETG schwarz"></label>
    <label class="fld full">Beschreibung (zweite Zeile auf der Rechnung)<input name="beschreibung" value="${esc(p.beschreibung)}" autocomplete="off"></label>
    <label class="fld full">Interne Notiz<textarea name="notiz" rows="3" placeholder="Druckzeit, Gewicht, Druckprofil …">${esc(p.notiz)}</textarea></label>
    <div class="fld full"><span>3D-Dateien und Bilder</span><div id="pFiles" class="pfiles"></div>
      <label class="btn ghost sm pupl"><input type="file" id="pFileIn" multiple hidden accept=".stl,.3mf,.step,.stp,.obj,.f3d,.f3z,.iges,.igs,.blend,.scad,.gcode,.jpg,.jpeg,.png,.webp,.heic,.pdf,.dxf,.svg,.zip">${ICON.clip} Datei anhängen</label>
      <small class="note">STL, 3MF, STEP, OBJ, F3D, Bilder, PDF … bis 200 MB je Datei</small></div>
    ${p.kalk ? `<div class="fld full"><span>Kalkulation</span><button type="button" class="btn ghost sm" data-a="pKalk" style="justify-self:start">${ICON.calc || ''} Im Kalkulator öffnen</button></div>` : ''}
    <label class="toggle"><input type="checkbox" name="aktiv" ${p.aktiv !== false ? 'checked' : ''}> aktiv (in Auswahllisten anzeigen)</label>
    <div class="full actions" style="justify-content:space-between">${id ? '<button type="button" class="btn danger" data-a="eDel">Löschen</button>' : '<span></span>'}<button class="btn" type="submit">${id ? 'Speichern' : 'Produkt anlegen'}</button></div>
  </form></div>`;
  openDialog($('editDlg'));
  zeigeProduktDateien();
}
const groesse = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round((b || 0) / 1024))} KB`);
function zeigeProduktDateien() {
  const box = $('pFiles'); if (!box || !edit) return;
  box.innerHTML = edit.dateien.length ? edit.dateien.map((d, i) => `<div class="pf"><a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer" download>${ICON.clip}<span>${esc(d.name)}</span></a><small>${esc(groesse(d.size))}</small><button type="button" class="icon-btn" data-a="pfDel" data-i="${i}" aria-label="${esc(d.name)} entfernen">${ICON.x}</button></div>`).join('')
    : '<p class="empty" style="margin:0">Noch keine Dateien.</p>';
  if (edit.laeuft) box.insertAdjacentHTML('beforeend', `<p class="note">${edit.laeuft === 1 ? 'Datei wird' : `${edit.laeuft} Dateien werden`} hochgeladen …</p>`);
}
let blobLib = null;
function ladeBlob() {
  if (blobLib) return blobLib;
  blobLib = new Promise((ok, err) => { const sc = document.createElement('script'); sc.src = '/blob-client.js'; sc.onload = () => ok(window.LFBlob); sc.onerror = () => { blobLib = null; err(new Error('Upload-Modul nicht geladen')); }; document.head.appendChild(sc); });
  return blobLib;
}
async function produktDateienHochladen(files) {
  const e = edit; if (!e || e.art !== 'produkt') return;
  const lib = await ladeBlob();
  for (const f of files) {
    if (f.size > 200 * 1024 * 1024) { toast(`${f.name} ist größer als 200 MB`, true); continue; }
    e.laeuft++; zeigeProduktDateien();
    try {
      const safe = f.name.replace(/[^\w.\-]+/g, '_').slice(-120);
      const blob = await lib.upload(`produkte/${e.id}/${safe}`, f, { access: 'public', handleUploadUrl: '/api/upload', headers: { 'X-LF-Intern': '1' } });
      e.dateien.push({ name: f.name, url: blob.url, size: f.size, hochgeladen: new Date().toISOString() });
      if (!e.neu) { const alt = S.produkte.find((x) => x.id === e.id); if (alt) await patch('produkte', e.id, { dateien: e.dateien }); }
    } catch (err) { toast(`${f.name}: ${errMsg(err)}`, true); }
    e.laeuft--; if (edit === e) zeigeProduktDateien();
  }
}
function openVorlage(id) {
  const v = id ? vorlagen().find((x) => x.id === id) : { label: '', betreff: 'Ihre Anfrage bei LayerForm', text: '{anrede}\n\n\n\n{signatur}' };
  if (!v) return;
  edit = { art: 'vorlage', id: id || uid('v'), neu: !id };
  $('editBox').innerHTML = `<div class="dlg-head"><div class="ttl"><h2>${id ? esc(v.label) : 'Neue Vorlage'}</h2><p>Platzhalter in geschweiften Klammern werden beim Schreiben gefüllt</p></div><button class="icon-btn" data-a="close" aria-label="Schließen">${ICON.x}</button></div>
  <div class="dlg-body"><form class="form" id="eForm">
    <label class="fld">Name der Vorlage<input name="label" value="${esc(v.label)}" required autocomplete="off" placeholder="z. B. Lieferzeit bestätigen"></label>
    <label class="fld">Betreff<input name="betreff" value="${esc(v.betreff)}" required autocomplete="off"></label>
    <label class="fld full">Text<textarea name="text" rows="14" required>${esc(v.text)}</textarea></label>
    <div class="full tpl-chips" style="flex-wrap:wrap">${PLATZHALTER.map(([k, l]) => `<button type="button" data-ins="${esc(k)}" title="${esc(l)}">${esc(k)}</button>`).join('')}</div>
    <div class="full actions" style="justify-content:space-between">${id && id !== 'frei' ? '<button type="button" class="btn danger" data-a="eDel">Löschen</button>' : '<span></span>'}<button class="btn" type="submit">${id ? 'Speichern' : 'Vorlage anlegen'}</button></div>
  </form></div>`;
  openDialog($('editDlg'));
}
const eBox = $('editBox');
eBox.addEventListener('change', (e) => { if (e.target.id === 'pFileIn') { const fl = [...e.target.files]; e.target.value = ''; produktDateienHochladen(fl).catch((err) => toast(errMsg(err), true)); } });
eBox.addEventListener('click', async (e) => {
  const pfd = e.target.closest('[data-a="pfDel"]');
  if (pfd) { const d = edit.dateien[+pfd.dataset.i]; if (d && confirm(`${d.name} vom Produkt entfernen?`)) { edit.dateien.splice(+pfd.dataset.i, 1); if (!edit.neu) { try { await patch('produkte', edit.id, { dateien: edit.dateien }); } catch (err) { toast(errMsg(err), true); } } zeigeProduktDateien(); } return; }
  const ins = e.target.closest('[data-ins]');
  if (ins) { const ta = eBox.querySelector('textarea[name=text]'); const s = ta.selectionStart; ta.setRangeText(ins.dataset.ins, s, ta.selectionEnd, 'end'); ta.focus(); return; }
  const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
  if (a === 'close') { $('editDlg').close(); return; }
  if (a === 'pKalk' && edit?.kalk) { calc = { ...emptyCalc(), ...JSON.parse(JSON.stringify(edit.kalk)) }; kalkCtx = null; ui.label = ''; ui.details = false; $('editDlg').close(); go('kalk'); return; }
  if (a === 'eDel') {
    try {
      if (edit.art === 'produkt') { if (!confirm('Produkt löschen? Bestehende Aufträge behalten ihre Positionen.')) return; await remove('produkte', edit.id); }
      else { if (!confirm('Vorlage löschen?')) return; await put('meta', 'vorlagen', { items: vorlagen().filter((x) => x.id !== edit.id) }); }
      $('editDlg').close(); toast('Gelöscht'); renderView();
    } catch (err) { toast(errMsg(err), true); }
  }
});
eBox.addEventListener('submit', async (e) => {
  if (e.target.id !== 'eForm') return; e.preventDefault();
  const f = e.target;
  try {
    if (edit.art === 'kalkSend') { const btn = f.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Wird gesendet …'; try { if (await kalkSendSpeichern(f)) $('editDlg').close(); } finally { btn.disabled = false; btn.textContent = 'Angebot jetzt senden'; } return; }
    if (edit.art === 'produkt') {
      if (edit.laeuft) { toast('Bitte warten, bis alle Dateien hochgeladen sind.', true); return; }
      const d = { dateien: edit.dateien, name: f.name.value.trim(), preis: parseNum(f.preis.value), einheit: f.einheit.value.trim() || 'Stück', artikelnr: f.artikelnr.value.trim(), material: f.material.value.trim(), beschreibung: f.beschreibung.value.trim(), notiz: f.notiz.value.trim(), aktiv: f.aktiv.checked, ...(edit.kalk ? { kalk: edit.kalk } : {}) };
      if (!d.name) { toast('Bitte eine Bezeichnung eintragen.', true); return; }
      const alt = S.produkte.find((x) => x.id === edit.id) || {};
      await put('produkte', edit.id, { ...alt, ...d, id: undefined, angelegt: alt.angelegt || new Date().toISOString() });
    } else {
      const d = { id: edit.id, label: f.label.value.trim(), betreff: f.betreff.value.trim(), text: f.text.value.replace(/\r/g, '') };
      if (!d.label) { toast('Bitte einen Namen eintragen.', true); return; }
      const list = vorlagen().map((x) => ({ ...x }));
      const i = list.findIndex((x) => x.id === edit.id);
      if (i >= 0) list[i] = d; else list.push(d);
      await put('meta', 'vorlagen', { items: list });
    }
    $('editDlg').close(); toast(edit.neu ? 'Angelegt' : 'Gespeichert'); renderView();
  } catch (err) { toast(errMsg(err), true); }
});

/* Drucker-Übersicht steht in /drucker.js */

/* Auftrag duplizieren: Kunde, Positionen, Betrag und Notiz übernehmen, Verlauf und Nachrichten nicht */
const DUP_FELDER = ['name', 'email', 'telefon', 'firma', 'adresse', 'kanal', 'kundentyp', 'anliegen', 'betrag', 'positionen', 'notiz', 'material', 'kontaktId', 'kundennr', 'zahlungNachLieferung', 'angebotstext'];
async function duplizieren(a) {
  const id = uid('m'), jetzt = new Date().toISOString();
  const data = Object.fromEntries(DUP_FELDER.filter((k) => a[k] != null && a[k] !== '').map((k) => [k, JSON.parse(JSON.stringify(a[k]))]));
  const status = a.status === 'anfrage' ? 'anfrage' : 'angebot';
  await put('kunden', id, {
    ...data, status, statusSeit: jetzt, letzteAktivitaet: jetzt, neu: false, quelle: 'kopie', kopieVon: a.id,
    naechster: 'Kopie prüfen: Menge, Preis und Status anpassen', wiedervorlage: '',
    anfrage: { quelle: 'Kopie', eingang: jetzt, nachricht: a.anfrage?.nachricht || a.anliegen || '' },
    verlauf: [`${stamp()}: Kopie von „${a.anliegen || a.name || 'Auftrag'}“ (${dmy(eingang(a))})`],
  });
  openAuftrag(id, 'rechnung');
  toast('Kopie angelegt. Positionen anpassen und Status oben wählen.');
}

/* Positionen bearbeiten (Reiter Rechnung) */
let posDraft = null; // { id, list }
function posEditorHtml(a) {
  if (!posDraft || posDraft.id !== a.id) posDraft = { id: a.id, list: JSON.parse(JSON.stringify(positionenVon(a))), dirty: false };
  const list = posDraft.list;
  const summe = list.reduce((s, p) => s + (Number(p.menge) || 0) * (Number(p.einzel) || 0), 0);
  const aktiv = produkte().filter((p) => p.aktiv !== false);
  const inp = (i, f, v, ph, mode, w) => `<input class="search pp" data-pp="${i}" data-f="${f}" value="${esc(v)}" placeholder="${ph}" ${mode ? `inputmode="${mode}"` : ''} style="${w}" aria-label="${ph}">`;
  return `<div class="pos-edit">${list.map((p, i) => `<div class="pe-row">
      <div class="pe-name">${inp(i, 'name', p.name, 'Bezeichnung', '', '')}${inp(i, 'mats', p.mats || '', 'Beschreibung (optional)', '', 'height:34px;font-size:13px;margin-top:4px')}</div>
      <div class="pe-num"><label><span>Menge</span>${inp(i, 'menge', p.menge, 'Menge', 'decimal', '')}</label><label><span>Einzel €</span>${inp(i, 'einzel', String(p.einzel ?? '').replace('.', ','), 'Einzelpreis', 'decimal', '')}</label>
      <span class="pe-sum" id="ppSum${i}">${esc(euro((Number(p.menge) || 0) * (Number(p.einzel) || 0)))}</span>
      <button type="button" class="icon-btn" data-a="ppDel" data-i="${i}" aria-label="Position entfernen">${ICON.x}</button></div></div>`).join('') || '<p class="empty">Noch keine Positionen.</p>'}
    <div class="actions" style="margin-top:8px"><button type="button" class="btn ghost sm" data-a="ppAdd">+ Position</button>
      ${aktiv.length ? `<select id="ppProd" class="status-sel" aria-label="Produkt hinzufügen"><option value="">+ Produkt aus Katalog …</option>${aktiv.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(euro(p.preis))}</option>`).join('')}</select>` : '<button type="button" class="link-btn" data-view="katalog" data-go>Produkte anlegen</button>'}</div>
    <div class="pe-foot"><span>Gesamt <b id="ppTotal">${esc(euro(summe))}</b></span><button type="button" class="btn sm" data-a="ppSave" ${posDraft.dirty ? '' : 'disabled'}>Positionen speichern</button></div></div>`;
}
function ppRefresh() {
  const list = posDraft.list;
  list.forEach((p, i) => { const c = $('ppSum' + i); if (c) c.textContent = euro((Number(p.menge) || 0) * (Number(p.einzel) || 0)); });
  const t = $('ppTotal'); if (t) t.textContent = euro(list.reduce((s, p) => s + (Number(p.menge) || 0) * (Number(p.einzel) || 0), 0));
  const b = aBox.querySelector('[data-a="ppSave"]'); if (b) b.disabled = !posDraft.dirty;
}
async function ppSpeichern(a) {
  const list = posDraft.list.filter((p) => String(p.name || '').trim()).map((p) => {
    const menge = Number(p.menge) || 0, einzel = Number(p.einzel) || 0;
    return { name: String(p.name).trim(), ...(String(p.mats || '').trim() ? { mats: String(p.mats).trim() } : {}), menge, einzel, summe: Math.round(menge * einzel * 100) / 100, ...(p.produktId ? { produktId: p.produktId } : {}) };
  });
  const betrag = Math.round(list.reduce((s, p) => s + p.summe, 0) * 100) / 100;
  await patch('kunden', a.id, { positionen: list, betrag: list.length ? betrag : a.betrag, verlauf: [...(a.verlauf || []), `${stamp()}: Positionen geändert (${euro(betrag)})`].slice(-40) });
  posDraft = null; renderATab(kunde(a.id)); toast('Positionen gespeichert');
}
aBox.addEventListener('input', (e) => {
  const t = e.target; if (!t.dataset.pp || !posDraft) return;
  const p = posDraft.list[+t.dataset.pp]; const f = t.dataset.f;
  p[f] = f === 'menge' || f === 'einzel' ? (parseNum(t.value) ?? 0) : t.value;
  posDraft.dirty = true; ppRefresh();
});
aBox.addEventListener('change', (e) => {
  if (e.target.id !== 'ppProd' || !e.target.value || !posDraft) return;
  const pr = S.produkte.find((x) => x.id === e.target.value); if (!pr) return;
  posDraft.list.push({ name: pr.name, mats: [pr.beschreibung, pr.material].filter(Boolean).join(', '), menge: 1, einzel: Number(pr.preis) || 0, produktId: pr.id });
  posDraft.dirty = true; renderATab(kunde(openId));
});

/* Direktlink: /intern#auftrag=ID&vorlage=rueckfrage (z. B. aus der Benachrichtigungsmail) */
function handleHash() {
  const m = location.hash.match(/auftrag=([\w-]+)/); if (!m) return;
  const t = (location.hash.match(/vorlage=([\w-]+)/) || [])[1];
  history.replaceState(history.state, '', location.pathname + location.search);
  if (kunde(m[1])) openAuftrag(m[1], t ? 'nachrichten' : undefined, t); else toast('Auftrag nicht gefunden', true);
}
window.addEventListener('hashchange', () => { if (!locked && S.loaded) handleHash(); });

/* ===================== Kalkulator (Werte wie src/pricing.ts der Website) ===================== */
const P = {
  filament: { PLA: 15, PETG: 16, ABS: 18, ASA: 26 }, // € pro 1000 g, TPU manuell
  ausschuss: 0.1, margeStd: 100, margeVorlagen: [50, 100, 150, 200],
  satz: 2.0, pauschale: 3.0, arbeit: 30, cad: 45,
  rabatt: [{ ab: 25, p: 10 }, { ab: 100, p: 20 }],
  handling: 0.5,   // € pro Teil: abnehmen, entgraten, prüfen, einzeln verpacken
  minStk: 2.0,     // € Mindestpreis pro Teil (ohne CAD und Versand)
  strom: 0.25 * 0.40, verschleiss: 0.25, // Strom: 250 W × 0,40 € pro kWh = 0,10 € pro Druckstunde
  zusatz: [
    { id: 'paket-klein', name: 'Kleines Paket', preis: 0.32 },
    { id: 'paket-gross', name: 'Großes Paket', preis: 0.4 },
    { id: 'verpackung', name: 'Verpackungsmaterial', preis: 0.3 },
    { id: 'versandtasche', name: 'Versandtasche', preis: 0.18 },
  ],
  mwst: 'Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.',
  // Sortiment: fertige Produkte, die du immer wieder verkaufst. Kein Aufwand pro Anfrage,
  // die Druckerstunde kostet nur Strom und Verschleiß, dein Gewinn kommt pro Druckerstunde dazu.
  sortiment: {
    gewinnH: 2, gewinnMin: 2, absatz: 20,
    // Etsy (Stand 12/2026): 6,5 % Transaktion + 4 % Zahlungsabwicklung auf Preis und Versand,
    // dazu 0,30 € Zahlungsgebühr und 0,20 USD (ca. 0,18 €) Einstellgebühr pro Verkauf
    etsy: { prozent: 10.5, fix: 0.48 },
  },
};
const MATS = ['PLA', 'PETG', 'ABS', 'ASA', 'TPU'];
const num = (x) => { let t = String(x ?? '').trim().replace(/\s/g, ''); if (!t) return 0; if (t.includes(',') && t.includes('.')) t = t.replace(/\./g, ''); const v = parseFloat(t.replace(',', '.')); return isFinite(v) && v >= 0 ? v : NaN; };
const cent = (v) => Math.round(v * 100) / 100;
const fmtN = (v) => String(Math.round(v * 100) / 100).replace('.', ',');
const newPlate = (mat = 'PLA') => ({ mat1: mat, tpu1: '', g1: '', h: '', m: '', multi: false, mat2: 'PETG', tpu2: '', g2: '', purge: '', teile: 1, mal: 1 });
const emptyS = () => ({ gewinnH: String(P.sortiment.gewinnH), gewinnMin: String(P.sortiment.gewinnMin), design: '', absatz: String(P.sortiment.absatz), kanal: 'direkt', versandK: '', preis: '' });
const emptyCalc = () => ({ modus: 'anfrage', s: emptyS(), plates: [newPlate()], nach: '', cad: '', mm: String(P.margeStd), satz: '2', pausch: '3', handling: '0,5', minStk: '2', extras: {} });
const sOf = () => (calc.s = { ...emptyS(), ...(calc.s || {}) });
const istSortiment = () => calc.modus === 'sortiment';
let calc = emptyCalc();
let extraStore = { items: null };      // eigene Zusatzpositionen (in der Datenbank, auf allen Geräten gleich)
let kalkHist = [];
const ui = { details: false, rates: false, editEx: false, label: '' };
const extraList = () => extraStore.items || P.zusatz;
const kgOf = (m, tpu) => (m === 'TPU' ? num(tpu) : P.filament[m]);

function compute() {
  const bad = (x) => Number.isNaN(x);
  const n = { nach: num(calc.nach), arbeit: num(calc.arbeit ?? String(P.arbeit)), cad: num(calc.cad), mm: num(calc.mm), satz: num(calc.satz), pausch: num(calc.pausch), handling: num(calc.handling ?? P.handling), minStk: num(calc.minStk ?? P.minStk) };
  if (Object.values(n).some(bad)) return null;
  // erst jedes Teil einzeln, dann der Auftrag
  const items = [];
  for (const [idx, p] of calc.plates.entries()) {
    const g1 = num(p.g1), h = num(p.h), m = num(p.m), g2 = num(p.g2), pu = num(p.purge);
    if ([g1, h, m, g2, pu].some(bad) || !(g1 > 0) || !(h * 60 + m > 0)) return null;
    const k1 = kgOf(p.mat1, p.tpu1); if (!(k1 > 0)) return null;
    const mal = Math.max(1, p.mal), menge = Math.max(1, p.teile) * mal;
    let einkauf = g1 / 1000 * k1 * mal, gramm = g1 * mal;
    if (p.multi) {
      const k2 = kgOf(p.mat2, p.tpu2); if (!(k2 > 0)) return null;
      einkauf += (g2 / 1000 * k2 + pu / 1000 * (k1 + k2) / 2) * mal; gramm += (g2 + pu) * mal;
    }
    const stunden = (h + m / 60) * mal;
    const mats = p.multi ? `${p.mat1} + ${p.mat2}` : p.mat1;
    items.push({ name: (p.name || '').trim() || `Teil ${idx + 1}`, mats, menge, einkauf, gramm, stunden });
  }
  const teile = items.reduce((a, x) => a + x.menge, 0);
  const einkauf = items.reduce((a, x) => a + x.einkauf, 0);
  const gramm = items.reduce((a, x) => a + x.gramm, 0);
  const stunden = items.reduce((a, x) => a + x.stunden, 0);
  const mitAusschuss = einkauf * (1 + P.ausschuss);
  const material = mitAusschuss * (1 + n.mm / 100);
  const maschine = stunden * n.satz;
  const produkt = material + maschine;
  // Nacharbeit wird für den ganzen Auftrag eingetragen (nicht pro Teil)
  const nacharbeit = n.nach / 60 * n.arbeit;
  const cadK = n.cad / 60 * P.cad;
  const chosen = extraList().filter((e) => (calc.extras[e.id] || 0) > 0);
  const zusatz = chosen.reduce((a, e) => a + e.preis * calc.extras[e.id], 0);
  const handling = n.handling * teile;
  const pauschInPreis = !!calc.pauschInPreis;

  // Jedes Teil wird für sich berechnet: Material, Druckzeit, Handling, Mengenrabatt und Mindestpreis.
  // Danach werden die Teile nur addiert, es gibt keinen Durchschnitt über verschiedene Teile.
  let rabatt = 0, minAufschlag = 0;
  const rabattStufen = [];
  const basisPositionen = items.map((x) => {
    const mat = x.einkauf * (1 + P.ausschuss) * (1 + n.mm / 100);
    const masch = x.stunden * n.satz;
    const rP = P.rabatt.filter((r) => x.menge >= r.ab).reduce((a, r) => Math.max(a, r.p), 0);
    const rab = (mat + masch) * rP / 100;
    if (rP) rabattStufen.push(`${x.name}: ${rP} %`);
    let teil = mat + masch - rab + n.handling * x.menge;
    const minT = Math.max(0, x.menge * n.minStk - teil);
    teil += minT;
    rabatt += rab; minAufschlag += minT;
    // Versand/Verpackung und auf Wunsch die Pauschale nach Stückzahl auf die Teile verteilen
    teil += zusatz * x.menge / teile + (pauschInPreis ? n.pausch * x.menge / teile : 0);
    return { ...x, teil, rabattP: rP };
  });
  // Nacharbeit proportional zu den bisherigen Positionskosten verteilen,
  // vor der einmaligen Rundung der Stückpreise. Fixpositionen bleiben separat.
  const basisSumme = basisPositionen.reduce((a, x) => a + x.teil, 0);
  const positionen = basisPositionen.map((x) => {
    const anteil = basisSumme > 0 ? x.teil / basisSumme : x.menge / teile;
    const teil = x.teil + nacharbeit * anteil;
    const einzel = Math.ceil(Math.round(teil / x.menge * 10000) / 100) / 100; // auf volle Cent aufrunden
    return { name: x.name, mats: x.mats, menge: x.menge, einzel, summe: cent(einzel * x.menge), rabattP: x.rabattP };
  });
  const rabattP = items.length === 1 ? positionen[0].rabattP : 0;
  if (!pauschInPreis && n.pausch > 0) positionen.push({ name: 'Bearbeitungspauschale', menge: 1, einzel: cent(n.pausch), summe: cent(n.pausch), fix: true });
  if (cadK > 0) positionen.push({ name: `CAD-Konstruktion (${fmtN(n.cad)} min)`, menge: 1, einzel: cent(cadK), summe: cent(cadK), fix: true });
  // Endpreis = Summe der Positionen, damit die Rechnung exakt aufgeht
  const gesamt = cent(positionen.reduce((a, x) => a + x.summe, 0));
  const kosten = mitAusschuss + stunden * (P.strom + P.verschleiss) + zusatz;
  return {
    einkauf: cent(einkauf), mitAusschuss: cent(mitAusschuss), material: cent(material), stunden, satz: n.satz, maschine: cent(maschine),
    produkt: cent(produkt), rabattP, rabattStufen, sorten: items.length, rabatt: cent(rabatt), pausch: cent(n.pausch), nacharbeit: cent(nacharbeit), nachMin: n.nach, arbeitSatz: n.arbeit,
    handling: cent(handling), handlingStk: n.handling, minAufschlag: cent(minAufschlag), minStk: n.minStk,
    cad: cent(cadK), zusatz: cent(zusatz), chosen, gesamt, teile, gramm, proStueck: cent(gesamt / teile), mm: n.mm,
    positionen, pauschInPreis,
    kosten: { material: cent(mitAusschuss), strom: cent(stunden * P.strom), verschleiss: cent(stunden * P.verschleiss), zusatz: cent(zusatz), summe: cent(kosten) },
    gewinn: cent(gesamt - kosten),
  };
}

/* Sortiment: Verkaufspreis für ein eigenes Produkt (ein Stück = alle Teile mit ihrer Anzahl) */
const schoenerPreis = (v) => cent(Math.max(0.9, Math.ceil(cent(v) - 0.9 - 1e-9) + 0.9)); // auf ,90 aufrunden
function computeSortiment() {
  const basis = compute(); if (!basis) return null;
  const s = sOf();
  const n = { gH: num(s.gewinnH), gMin: num(s.gewinnMin), design: num(s.design), absatz: num(s.absatz), versandK: num(s.versandK), preis: num(s.preis), handling: num(calc.handling ?? P.handling) };
  if (Object.values(n).some((x) => Number.isNaN(x))) return null;
  const stunden = basis.stunden;
  const material = basis.kosten.material;                      // Filament inkl. Ausschuss
  const maschine = stunden * (P.strom + P.verschleiss);        // echte Kosten der Druckerstunde
  const handling = n.handling * basis.teile;
  const verpackung = basis.zusatz;
  const design = n.design > 0 && n.absatz > 0 ? n.design / 60 * P.cad / n.absatz : 0;
  const kosten = material + maschine + handling + verpackung + design;
  const etsy = s.kanal === 'etsy';
  const a = etsy ? P.sortiment.etsy.prozent / 100 : 0, fix = etsy ? P.sortiment.etsy.fix : 0;
  const ziel = Math.max(n.gH * stunden, n.gMin);
  // Preis so, dass nach Gebühren und Kosten genau der Zielgewinn übrig bleibt
  const preisFuer = (g) => (kosten + g + a * n.versandK + fix) / (1 - a);
  const untergrenze = Math.ceil(cent(preisFuer(0) * 100)) / 100;
  const empfohlen = schoenerPreis(preisFuer(ziel));
  const eigen = n.preis > 0;
  const preis = eigen ? n.preis : empfohlen;
  const gebuehren = a * (preis + n.versandK) + fix;
  const gewinn = preis - kosten - gebuehren;
  return {
    basis, etsy, eigen, preis: cent(preis), empfohlen, untergrenze, ziel: cent(ziel), zielH: n.gH, zielMin: n.gMin,
    stunden, gramm: basis.gramm, teile: basis.teile, versandK: n.versandK,
    material: cent(material), maschine: cent(maschine), handling: cent(handling), handlingStk: n.handling, verpackung: cent(verpackung),
    design: cent(design), designMin: n.design, absatz: n.absatz,
    kosten: cent(kosten), gebuehren: cent(gebuehren), gewinn: cent(gewinn), proH: stunden > 0 ? cent(gewinn / stunden) : 0,
    anfrage: basis.gesamt,
  };
}

const positionsText = (r) => r.positionen.map((x, i) => `${i + 1}. ${x.name}${x.mats ? ` (${x.mats})` : ''}: ${x.menge} × ${euro(x.einzel)} = ${euro(x.summe)}`).join('\n') + `\nGesamt: ${euro(r.gesamt)} zzgl. Versand`;

function offerText(r, name = '') {
  const mats = [...new Set(calc.plates.flatMap((p) => (p.multi ? [p.mat1, p.mat2] : [p.mat1])))];
  const matTxt = mats.length > 1 ? `${mats.slice(0, -1).join(', ')} und ${mats[mats.length - 1]}` : mats[0];
  const L = [name ? `Hallo ${name},` : 'Hallo,', '', 'vielen Dank für Ihre Anfrage. Gerne fertige ich Ihr Teil im 3D-Druck:', '', `Material: ${matTxt}`, `Stückzahl: ${r.teile}`];
  if (r.cad > 0) L.push('inklusive CAD-Konstruktion');
  if (r.nacharbeit > 0) L.push('inklusive Nacharbeit');
  if (r.chosen.length) L.push('inklusive Verpackung');
  const druckPos = r.positionen.filter((x) => !x.fix);
  if (r.positionen.length > 1 || druckPos.some((x) => x.menge > 1)) {
    L.push('', ...r.positionen.map((x) => `${x.name}: ${x.menge} × ${euro(x.einzel)} = ${euro(x.summe)}`), '', `Gesamtpreis: ${euro(r.gesamt)} zzgl. Versand`);
  } else L.push('', `Preis: ${euro(r.gesamt)} zzgl. Versand`);
  if (r.rabattStufen.length) L.push('Mengenrabatt ist bereits abgezogen.');
  L.push(P.mwst, '', 'Wenn das für Sie passt, geben Sie mir kurz Bescheid. Ich erstelle Ihnen dann die Rechnung und starte den Druck, sobald die Zahlung eingegangen ist.', '',
    'Für die Rechnung benötige ich Ihren Vor- und Nachnamen, Ihre Adresse und Ihre E-Mail-Adresse. Falls Sie mir diese Daten noch nicht geschickt haben, senden Sie sie mir gerne direkt mit Ihrer Zusage:',
    '- Vor- und Nachname', '- Adresse', '- E-Mail-Adresse', '', ...SIGNATUR.split('\n'));
  return L.join('\n');
}
function flash(btn, txt) { const old = btn.innerHTML; btn.textContent = txt; setTimeout(() => { btn.innerHTML = old; }, 1500); }

/* ---------- Ergebnis oben ---------- */
function renderPositions(r) {
  const box = $('posBox'); if (!box) return;
  if (!r) { box.innerHTML = '<b>Rechnungspositionen</b><p class="note" style="margin-top:6px">Erscheinen, sobald Gewicht und Druckzeit eingetragen sind.</p>'; return; }
  box.innerHTML = `<div class="box-h"><b>Rechnungspositionen</b><button class="linkbtn" style="text-decoration:none;color:var(--cyan)" data-a="copyPos">Kopieren</button></div>
    <table class="pos"><thead><tr><th>Position</th><th>Menge</th><th>Einzel</th><th>Gesamt</th></tr></thead><tbody>
    ${r.positionen.map((x) => `<tr><td>${esc(x.name)}${x.mats ? `<small>${esc(x.mats)}</small>` : ''}</td><td>${x.menge}</td><td>${esc(euro(x.einzel))}</td><td>${esc(euro(x.summe))}</td></tr>`).join('')}
    </tbody><tfoot><tr><td colspan="3">Gesamt <small style="display:inline;font-weight:400">zzgl. Versand</small></td><td>${esc(euro(r.gesamt))}</td></tr></tfoot></table>
    ${r.zusatz > 0 ? `<p class="note" style="margin-top:8px">Verpackung (${esc(euro(r.zusatz))}) ist in den Stückpreisen enthalten. Versand kommt dazu.</p>` : ''}
    <label class="toggle" style="height:auto;margin-top:10px"><input type="checkbox" data-a="pauschToggle" ${r.pauschInPreis ? 'checked' : ''}> Bearbeitungspauschale in die Stückpreise einrechnen</label>
    <p class="note" style="margin-top:4px">${P.mwst}</p>`;
}
function renderResult() {
  if (istSortiment()) return renderSortiment();
  const r = compute();
  renderPositions(r);
  const box = $('kalkRes'); if (!box) return;
  const tile = (k, v, win) => `<div class="tile${win ? ' win' : ''}"><p>${k}</p><b>${v != null ? esc(euro(v)) : '–'}</b></div>`;
  const row = (k, v, cls = '') => `<div class="r ${cls}"><span>${esc(k)}</span><span>${esc(v)}</span></div>`;
  const active = S.kunden.filter((c) => !DONE.has(c.status)).sort((a, b) => String(eingang(b)).localeCompare(String(eingang(a))));
  box.innerHTML = `<div class="res-card">
    <div class="res-row"><div><small>Endpreis${r && r.teile > 1 ? ` für ${r.teile} Teile` : ''}${r && r.sorten > 1 ? ` (${r.sorten} verschiedene)` : ''}</small><div class="price">${r ? esc(euro(r.gesamt)) : '– €'}</div>${r ? '<div class="per">zzgl. Versand</div>' : ''}${r && r.sorten === 1 && r.teile > 1 ? `<div class="per">${esc(euro(r.positionen[0].einzel))} pro Stück</div>` : ''}${r && r.sorten > 1 ? `<div class="per">${r.positionen.filter((x) => !x.fix).map((x) => `${esc(x.name)}: ${x.menge} × ${esc(euro(x.einzel))}`).join('<br>')}</div>` : ''}</div>
      <button class="copy" data-a="copyPrice" ${r ? '' : 'disabled'}>Preis kopieren</button></div>
    <div class="tiles">${tile('Material', r?.material)}${tile('Maschine', r?.maschine)}${tile('Arbeit', r ? cent(r.pausch + r.nacharbeit + r.handling + r.cad) : null)}${tile('Gewinn', r?.gewinn, true)}</div>
    ${r && r.rabattStufen.length ? `<p class="cyan-note">Mengenrabatt: ${esc(r.rabattStufen.join(', '))}</p>` : ''}
    ${r && r.minAufschlag > 0 ? `<p class="cyan-note">Mindestpreis von ${euro(r.minStk)} pro Teil greift.</p>` : ''}
    <div class="two-btn"><button class="ghost2" data-a="copyOffer" ${r ? '' : 'disabled'}>Angebot kopieren</button><button class="ghost2" data-a="shareOffer" ${r ? '' : 'disabled'}>Angebot senden</button></div>
    <div class="two-btn" style="grid-template-columns:1fr"><button class="ghost2" data-a="asProduct" ${r ? '' : 'disabled'}>Als Produkt speichern</button></div>
    ${r ? (kalkCtx ? `<div class="two-btn"><button class="ghost2 cy" data-a="assign">Am Auftrag speichern</button><button class="ghost2" data-a="toOrder">Zum Auftrag</button></div>` : active.length ? `<div class="assign"><select id="assignSel" aria-label="Auftrag"><option value="">Am Auftrag speichern …</option>${active.map((c) => `<option value="${esc(c.id)}">${esc(c.name || c.email || c.telefon)}${c.anliegen ? ' · ' + esc(String(c.anliegen).slice(0, 28)) : ''}</option>`).join('')}</select><button class="ghost2" style="padding:0 14px" data-a="assign">Speichern</button></div>` : '') : ''}
    <button class="toggle-row" data-a="details" ${r ? '' : 'disabled'}>Aufschlüsselung <span>${ui.details ? '▲' : '▼'}</span></button>
    ${ui.details && r ? `<div class="bd">
      ${row(`Material (${fmtN(r.gramm)} g)`, euro(r.material))}
      ${row(`Einkauf ${euro(r.einkauf)} + ${P.ausschuss * 100} % Ausschuss`, euro(r.mitAusschuss), 'sub')}
      ${row(`+ ${r.mm} % Marge`, euro(cent(r.material - r.mitAusschuss)), 'sub')}
      ${row(`Maschine ${fmtN(r.stunden)} h × ${euro(r.satz)}`, euro(r.maschine))}
      ${row('Druck', euro(r.produkt), 's')}
      ${r.rabatt > 0 ? row(r.sorten > 1 ? 'Mengenrabatt' : `Mengenrabatt ${r.rabattP} %`, '− ' + euro(r.rabatt)) : ''}
      ${r.pausch > 0 ? row('Bearbeitungspauschale', euro(r.pausch)) : ''}
      ${r.nacharbeit > 0 ? row(`Nacharbeit ${fmtN(r.nachMin)} min × ${euro(r.arbeitSatz)} / h`, euro(r.nacharbeit)) : ''}
      ${r.handling > 0 ? row(`Handling ${r.teile} × ${euro(r.handlingStk)}`, euro(r.handling)) : ''}
      ${r.minAufschlag > 0 ? row(`Mindestpreis ${euro(r.minStk)} pro Teil`, '+ ' + euro(r.minAufschlag)) : ''}
      ${r.cad > 0 ? row('CAD-Konstruktion', euro(r.cad)) : ''}
      ${r.chosen.map((e) => row(`${calc.extras[e.id] > 1 ? calc.extras[e.id] + ' × ' : ''}${e.name}`, euro(e.preis * calc.extras[e.id]))).join('')}
      ${row('Endpreis', euro(r.gesamt), 's')}
      <div style="border-top:1px solid var(--line);margin-top:6px;padding-top:6px">
      ${row('Deine Kosten', euro(r.kosten.summe))}
      ${row('Filament inkl. Ausschuss', euro(r.kosten.material), 'sub')}
      ${row('Strom (250 W × 0,40 € / kWh = 0,10 € / h)', euro(r.kosten.strom), 'sub')}
      ${row('Verschleiß (0,25 € / h)', euro(r.kosten.verschleiss), 'sub')}
      ${r.kosten.zusatz > 0 ? row('Versand und Verpackung', euro(r.kosten.zusatz), 'sub') : ''}
      ${row('Gewinn (für deine Arbeitszeit)', euro(r.gewinn), 's')}</div>
      <p class="note" style="margin-top:6px">${P.mwst}</p></div>` : ''}
  </div>`;
}

function renderSortiment() {
  const r = computeSortiment();
  const pi = document.querySelector('[data-k="s.preis"]');
  if (pi) pi.placeholder = r ? `empfohlen ${r.empfohlen.toFixed(2).replace('.', ',')}` : 'optional';
  const box = $('kalkRes'); if (!box) return;
  const tile = (k, v, win, unit = '') => `<div class="tile${win ? ' win' : ''}"><p>${k}</p><b>${v != null ? esc(euro(v)) + unit : '–'}</b></div>`;
  const row = (k, v, cls = '') => `<div class="r ${cls}"><span>${esc(k)}</span><span>${esc(v)}</span></div>`;
  let status = '';
  if (r) {
    if (r.gewinn < 0) status = `<p class="warn-note">Unter deiner Preisuntergrenze von ${esc(euro(r.untergrenze))}: Du legst pro Stück ${esc(euro(-r.gewinn))} drauf.</p>`;
    else if (r.gewinn + 0.005 < r.ziel) status = `<p class="warn-note">Weniger Gewinn als dein Ziel von ${esc(euro(r.ziel))} pro Stück. Empfohlen wären ${esc(euro(r.empfohlen))}. Günstiger wird es über weniger Druckzeit, nicht über weniger Gewinn.</p>`;
    else status = `<p class="cyan-note">Preisuntergrenze ${esc(euro(r.untergrenze))}, darunter machst du Verlust.</p>`;
  }
  box.innerHTML = `<div class="res-card">
    <div class="res-row"><div><small>${r?.eigen ? 'Dein Verkaufspreis' : 'Empfohlener Verkaufspreis'}${r && r.teile > 1 ? ` (${r.teile} Teile)` : ''}</small><div class="price">${r ? esc(euro(r.preis)) : '– €'}</div>${r ? `<div class="per">pro Stück, zzgl. Versand${r.etsy ? ', Etsy-Gebühren eingerechnet' : ''}</div>` : ''}</div>
      <button class="copy" data-a="copyPrice" ${r ? '' : 'disabled'}>Preis kopieren</button></div>
    <div class="tiles">${tile('Kosten', r?.kosten)}${tile(r?.etsy ? 'Etsy-Gebühren' : 'Gebühren', r?.gebuehren)}${tile('Gewinn', r?.gewinn, true)}${tile('pro Stunde', r?.proH, true)}</div>
    ${status}
    ${r ? `<p class="note" style="margin-top:6px">Als Einzelanfrage kämen für dasselbe Teil ${esc(euro(r.anfrage))} heraus.</p>` : ''}
    <div class="two-btn" style="grid-template-columns:1fr"><button class="ghost2 cy" data-a="asProduct" ${r ? '' : 'disabled'}>Als Produkt speichern</button></div>
    <button class="toggle-row" data-a="details" ${r ? '' : 'disabled'}>Aufschlüsselung <span>${ui.details ? '▲' : '▼'}</span></button>
    ${ui.details && r ? `<div class="bd">
      ${row(`Filament inkl. ${P.ausschuss * 100} % Ausschuss (${fmtN(r.gramm)} g)`, euro(r.material))}
      ${row(`Drucker ${fmtN(r.stunden)} h × ${euro(P.strom + P.verschleiss)} (Strom und Verschleiß)`, euro(r.maschine))}
      ${r.handling > 0 ? row(`Handling ${r.teile} × ${euro(r.handlingStk)}`, euro(r.handling)) : ''}
      ${r.verpackung > 0 ? row('Verpackung', euro(r.verpackung)) : ''}
      ${r.design > 0 ? row(`Design ${fmtN(r.designMin)} min verteilt auf ${fmtN(r.absatz)} Verkäufe`, euro(r.design)) : ''}
      ${row('Deine Kosten pro Stück', euro(r.kosten), 's')}
      ${r.etsy ? row(`Etsy: ${fmtN(P.sortiment.etsy.prozent)} % von ${euro(r.preis + r.versandK)} + ${euro(P.sortiment.etsy.fix)}`, '− ' + euro(r.gebuehren)) : ''}
      ${row('Gewinn pro Stück', euro(r.gewinn), 's')}
      ${row('Gewinn pro Druckerstunde', euro(r.proH), 'sub')}
      ${row(`Ziel: ${euro(r.zielH)} pro Druckerstunde, mindestens ${euro(r.zielMin)}`, euro(r.ziel), 'sub')}
      <p class="note" style="margin-top:6px">${P.mwst}</p></div>` : ''}
  </div>`;
}

/* ---------- Eingaben ---------- */
const field = (label, key, val, unit, mode = 'decimal', ph = '0', p = null) =>
  `<div><span class="lbl">${label}</span><label class="inp${Number.isNaN(num(val)) ? ' bad' : ''}"><input inputmode="${mode}" autocomplete="off" placeholder="${ph}" value="${esc(val)}" data-k="${key}"${p != null ? ` data-p="${p}"` : ''} aria-label="${esc(label.replace(/<[^>]+>/g, ''))}"><span>${unit}</span></label></div>`;
const matPicker = (val, key, p) => `<div class="mats" role="radiogroup">${MATS.map((m) => `<button type="button" role="radio" aria-checked="${val === m}" data-mat="${m}" data-k="${key}" data-p="${p}">${m}<small>${m === 'TPU' ? 'manuell' : P.filament[m] + ' €'}</small></button>`).join('')}</div>`;

function renderKalk() {
  const k = $('kalk'); if (!k) return;
  const solo = calc.plates.length === 1;
  const changed = num(calc.mm) !== P.margeStd || num(calc.satz) !== P.satz || num(calc.pausch) !== P.pauschale || num(calc.handling ?? P.handling) !== P.handling || num(calc.minStk ?? P.minStk) !== P.minStk || num(calc.arbeit ?? String(P.arbeit)) !== P.arbeit;
  const exl = extraList();
  const ctxA = kalkCtx ? kunde(kalkCtx.auftragId) : null;
  if (kalkCtx && !ctxA) kalkCtx = null;
  const sort = istSortiment(); const s = sOf();
  if (sort) calc.plates.forEach((p) => { p.teile = 1; });
  const modusUmschalter = `<div class="modus" role="radiogroup" aria-label="Art der Kalkulation">
    <button role="radio" aria-checked="${!sort}" data-a="modus" data-v="anfrage"><b>Einzelanfrage</b><small>Angebot für einen Kunden</small></button>
    <button role="radio" aria-checked="${sort}" data-a="modus" data-v="sortiment"><b>Sortiment</b><small>Verkaufspreis für dein Produkt</small></button></div>`;
  k.innerHTML = `${modusUmschalter}${ctxA && !sort ? `<div class="ctxbar"><p>Kalkulation für <b>${esc(ctxA.name || ctxA.email || 'Auftrag')}</b>${ctxA.anliegen ? ' · ' + esc(ctxA.anliegen) : ''}${kalkCtx.kalkId ? ' · bearbeitet gespeicherte Kalkulation' : ''}</p><button class="btn ghost sm" data-a="toOrder">Zum Auftrag</button><button class="btn ghost sm" data-a="unbind">Lösen</button></div>` : ''}<div class="res" id="kalkRes"></div>
  ${calc.plates.map((p, i) => `<section class="plate${solo ? '' : ' boxed'}">
    <div class="plate-h"><label class="inp name-inp" style="flex:1"><input class="txt" autocomplete="off" placeholder="${sort ? (solo ? 'Produkt benennen, z. B. Parfümhalter' : `Bestandteil ${i + 1}, z. B. Deckel`) : `Teil ${i + 1} benennen, z. B. Halterung`}" value="${esc(p.name || '')}" data-k="name" data-p="${i}" aria-label="Name von Teil ${i + 1}"></label>${solo ? '' : `<button class="icon-round" data-a="delPlate" data-p="${i}" aria-label="Teil ${i + 1} entfernen">✕</button>`}</div>
    <div><span class="lbl">Material</span>${matPicker(p.mat1, 'mat1', i)}</div>
    ${p.mat1 === 'TPU' ? field('TPU-Preis', 'tpu1', p.tpu1, '€ / kg', 'decimal', 'z. B. 30', i) : ''}
    ${field('Gewicht pro Stück (inkl. Stützen)', 'g1', p.g1, 'g', 'decimal', '0', i)}
    <div class="grid2">${field('Druckzeit pro Stück', 'h', p.h, 'h', 'numeric', '0', i)}${field('Minuten', 'm', p.m, 'min', 'numeric', '0', i)}</div>
    ${!p.multi ? `<button class="dash" data-a="multi" data-p="${i}">+ Zweites Material / AMS</button>` : `<div class="sub-box">
      <div class="plate-h">Zweites Material<button class="icon-round" data-a="unmulti" data-p="${i}" aria-label="Zweites Material entfernen">✕</button></div>
      ${matPicker(p.mat2, 'mat2', i)}
      ${p.mat2 === 'TPU' ? field('TPU-Preis', 'tpu2', p.tpu2, '€ / kg', 'decimal', 'z. B. 30', i) : ''}
      <div class="grid2">${field('Gewicht', 'g2', p.g2, 'g', 'decimal', '0', i)}${field('AMS-Spülung', 'purge', p.purge, 'g', 'decimal', '0', i)}</div>
      <p class="note">Spülmenge zum Durchschnittspreis beider Materialien.</p></div>`}
    <div><span class="lbl">${sort ? 'Anzahl pro Produkt' : 'Menge'}</span><div class="step-ctl qty"><button data-a="dec" data-f="mal" data-p="${i}" aria-label="Weniger">−</button><input inputmode="numeric" value="${p.mal}" data-k="mal" data-p="${i}" aria-label="Menge"><button data-a="inc" data-f="mal" data-p="${i}" aria-label="Mehr">+</button></div>
      ${p.teile > 1 ? `<p class="note" style="margin-top:6px">Ältere Eingabe: ${p.teile} Teile pro Platte, wird mitgerechnet.</p>` : ''}</div>
  </section>`).join('')}
  <button class="dash cy" data-a="addPlate">${sort ? '+ Weiteren Bestandteil hinzufügen' : '+ Weiteres Teil hinzufügen'}</button>
  ${sort ? `<p class="note" style="margin-top:-8px">Gewicht und Druckzeit für ein Stück eintragen. Druckst du mehrere auf einer Platte, teile die Plattenzeit durch die Stückzahl. Weniger Druckzeit ist der größte Hebel für einen fairen Preis.</p>
  <section class="box">
    <b>Verkauf</b>
    <div style="display:flex;flex-direction:column;gap:12px;margin-top:12px">
      <div><span class="lbl">Wo verkaufst du?</span><div class="chips2" role="radiogroup" aria-label="Verkaufskanal"><button role="radio" aria-checked="${s.kanal !== 'etsy'}" data-a="kanal" data-v="direkt">Direkt</button><button role="radio" aria-checked="${s.kanal === 'etsy'}" data-a="kanal" data-v="etsy">Etsy</button></div></div>
      ${s.kanal === 'etsy' ? `${field('Versand, den der Käufer zahlt', 's.versandK', s.versandK, '€', 'decimal', '0')}<p class="note" style="margin-top:-8px">Etsy nimmt ${fmtN(P.sortiment.etsy.prozent)} % auf Preis und Versand plus ${euro(P.sortiment.etsy.fix)} pro Verkauf (Transaktion, Zahlung, Einstellgebühr).</p>` : ''}
      <div class="grid2">${field('Gewinn pro Druckerstunde', 's.gewinnH', s.gewinnH, '€ / h')}${field('Mindestgewinn pro Stück', 's.gewinnMin', s.gewinnMin, '€')}</div>
      <div class="grid2">${field('Design einmalig', 's.design', s.design, 'min', 'numeric')}${field('Erwartete Verkäufe', 's.absatz', s.absatz, 'Stk.', 'numeric')}</div>
      ${field('Handling pro Teil', 'handling', calc.handling ?? '0,5', '€')}
      ${field('Dein Verkaufspreis', 's.preis', s.preis, '€', 'decimal', 'optional')}
      <p class="note" style="margin-top:-8px">Leer lassen für den empfohlenen Preis. Trag einen eigenen Preis ein, z. B. was vergleichbare Produkte auf Etsy kosten, um deinen Gewinn dabei zu sehen.</p>
    </div>
  </section>` : `<p class="note" style="margin-top:-8px">Gewicht und Zeit für ein Stück eintragen. Die Menge multipliziert Material, Druckzeit und Handling. Nacharbeit trägst du für den ganzen Auftrag ein. Ihre Kosten werden anteilig nach Positionskosten in die Stückpreise eingerechnet.</p>
  <section class="box" id="posBox"></section>
  <div class="grid2">${field('Nacharbeit gesamt', 'nach', calc.nach, 'min', 'numeric')}${field('CAD-Konstruktion', 'cad', calc.cad, 'min', 'numeric')}</div>
  <p class="note" style="margin-top:-8px">CAD ${euro(P.cad)} pro Stunde. Mengenrabatt ab 25 Teilen 10 %, ab 100 Teilen 20 %.</p>`}

  ${sort ? '' : `<section class="box">
    <button class="box-h" data-a="rates"><span><b>Marge und Sätze</b><small class="${changed ? 'chg' : ''}">Material +${esc(calc.mm || 0)} % · Maschine ${esc(calc.satz || 0)} € / h · Pauschale ${esc(calc.pausch || 0)} € · Handling ${esc(calc.handling ?? '0,5')} € · min. ${esc(calc.minStk ?? '2')} € / Teil</small></span><span>${ui.rates ? '▲' : '▼'}</span></button>
    ${ui.rates ? `<div style="display:flex;flex-direction:column;gap:12px;margin-top:12px">
      <div class="chips4" role="radiogroup" aria-label="Materialmarge">${P.margeVorlagen.map((v) => `<button role="radio" aria-checked="${num(calc.mm) === v}" data-a="mm" data-v="${v}">${v} %</button>`).join('')}</div>
      ${field('Eigene Materialmarge', 'mm', calc.mm, '%', 'numeric')}
      <div class="grid2">${field('Maschinenstundensatz', 'satz', calc.satz, '€ / h')}${field('Pauschale', 'pausch', calc.pausch, '€')}</div>
      <div class="grid2">${field('Handling pro Teil', 'handling', calc.handling ?? '0,5', '€')}${field('Mindestpreis pro Teil', 'minStk', calc.minStk ?? '2', '€')}</div>
      ${field('Stundensatz Nacharbeit', 'arbeit', calc.arbeit ?? String(P.arbeit), '€ / h')}
      <button class="linkbtn" data-a="resetRates">Auf Standard zurücksetzen</button></div>` : ''}
  </section>`}

  <section class="box">
    <div class="box-h"><b>${sort ? 'Verpackung pro Stück' : 'Versand und Verpackung'} <small style="display:inline">ohne Marge</small></b><button class="linkbtn" style="text-decoration:none;color:var(--cyan)" data-a="editEx">${ui.editEx ? 'Fertig' : 'Bearbeiten'}</button></div>
    ${!ui.editEx ? `<div style="margin-top:6px">${exl.map((e) => { const q = calc.extras[e.id] || 0; return `<div class="ex"><div class="nm"><b>${esc(e.name)}</b><small class="${e.preis > 0 ? '' : 'miss'}">${e.preis > 0 ? esc(euro(e.preis)) : 'Preis fehlt'}</small></div>
      <div class="step-ctl" style="height:42px;width:126px"><button data-a="exDec" data-id="${esc(e.id)}" aria-label="${esc(e.name)} weniger">−</button><b>${q}</b><button data-a="exInc" data-id="${esc(e.id)}" aria-label="${esc(e.name)} mehr">+</button></div></div>`; }).join('')}</div>`
    : `<div style="display:flex;flex-direction:column;gap:8px;margin-top:10px">${exl.map((e, i) => `<div class="ex-edit"><input value="${esc(e.name)}" data-ex="name" data-i="${i}" aria-label="Bezeichnung"><input value="${e.preis ? String(e.preis).replace('.', ',') : ''}" inputmode="decimal" placeholder="0 €" data-ex="preis" data-i="${i}" aria-label="Preis"><button class="icon-round" data-a="exDel" data-i="${i}" aria-label="Löschen">✕</button></div>`).join('')}
      <button class="dash" data-a="exAdd">+ Position hinzufügen</button>
      <button class="linkbtn" data-a="exReset">Auf Standardliste zurücksetzen</button></div>`}
  </section>

  <button class="linkbtn" data-a="clear">Eingaben leeren</button>

  <section style="border-top:1px solid var(--line);padding-top:14px">
    <b style="font-size:1.05rem">Verlauf</b>
    <div class="save-row"><input id="histLabel" placeholder="Bezeichnung (optional)" value="${esc(ui.label)}"><button class="btn" style="height:46px" data-a="save">Speichern</button></div>
    ${kalkHist.length ? `<ul class="hist">${kalkHist.map((h) => `<li><button class="open" data-a="load" data-id="${esc(h.id)}"><b><span>${esc(h.label || 'Ohne Bezeichnung')}</span><span>${esc(euro(h.gesamt))}</span></b><small>${esc(h.info || '')} · ${new Date(h.ts).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })}</small></button><button class="icon-round" data-a="histDel" data-id="${esc(h.id)}" aria-label="Löschen">✕</button></li>`).join('')}</ul>` : '<p class="note" style="margin-top:10px">Noch keine gespeicherten Kalkulationen.</p>'}
  </section>`;
  renderResult();
}

/* ---------- Bedienung (ein Handler für alles) ---------- */
async function saveExtras(items) {
  extraStore = { items };
  try { await api(DB, { op: 'set', path: 'meta/zusatz', data: { items } }); S.meta.zusatz = { items, id: 'zusatz' }; } catch { toast('Zusatzkosten konnten nicht gespeichert werden.', true); }
}
function onKalkInput(e) {
  const t = e.target;
  if (t.id === 'histLabel') { ui.label = t.value; return; }
  if (t.dataset.ex) {
    const items = extraList().map((x) => ({ ...x })); const i = +t.dataset.i;
    if (t.dataset.ex === 'name') items[i].name = t.value; else { const v = num(t.value); if (Number.isNaN(v)) return; items[i].preis = v; }
    extraStore = { items }; clearTimeout(onKalkInput.tm); onKalkInput.tm = setTimeout(() => saveExtras(items), 600);
    renderResult(); return;
  }
  const k = t.dataset.k; if (!k) return;
  if (k.startsWith('s.')) { sOf()[k.slice(2)] = t.value; t.closest('.inp')?.classList.toggle('bad', Number.isNaN(num(t.value))); renderResult(); return; }
  if (t.dataset.p != null) calc.plates[+t.dataset.p][k] = k === 'mal' ? Math.max(1, Math.floor(num(t.value) || 1)) : t.value; else calc[k] = t.value;
  if (k !== 'name') t.closest('.inp')?.classList.toggle('bad', Number.isNaN(num(t.value)));
  renderResult();
}
async function onKalkClick(e) {
  const b = e.target.closest('button'); if (!b) return;
  const p = b.dataset.p != null ? +b.dataset.p : null;
  if (b.dataset.mat) { calc.plates[p][b.dataset.k] = b.dataset.mat; return renderKalk(); }
  const r = compute();
  const rs = istSortiment() ? computeSortiment() : null;
  switch (b.dataset.a) {
    case 'modus': calc.modus = b.dataset.v === 'sortiment' ? 'sortiment' : 'anfrage'; ui.details = false; return renderKalk();
    case 'kanal': sOf().kanal = b.dataset.v === 'etsy' ? 'etsy' : 'direkt'; return renderKalk();
    case 'copyPrice': if (istSortiment()) { if (rs && await copyText(euro(rs.preis))) flash(b, 'Kopiert'); return; } if (r && await copyText(euro(r.gesamt))) flash(b, 'Kopiert'); return;
    case 'copyPos': if (r && await copyText(positionsText(r))) flash(b, 'Kopiert'); return;
    case 'copyOffer': if (r && await copyText(offerText(r))) flash(b, 'Kopiert'); return;
    case 'shareOffer': if (r) openKalkSend(r); return;
    case 'assign': {
      const id = kalkCtx?.auftragId || $('assignSel')?.value; if (!r) return;
      if (!id) { toast('Bitte zuerst einen Auftrag auswählen.', true); return; }
      await kalkAmAuftragSpeichern(id, r, b); return;
    }
    case 'toOrder': if (kalkCtx) openAuftrag(kalkCtx.auftragId, 'kalk'); return;
    case 'asProduct': if (istSortiment()) {
      if (!rs) return;
      const mats = [...new Set(calc.plates.flatMap((q) => (q.multi ? [q.mat1, q.mat2] : [q.mat1])))].join(', ');
      const name = calc.plates.length === 1 ? (calc.plates[0].name || '').trim() : '';
      openProdukt(null, { name, preis: rs.preis, material: mats, kalk: JSON.parse(JSON.stringify(calc)),
        notiz: `Sortimentspreis vom ${stamp()}${rs.etsy ? ' (Etsy)' : ''}: ${fmtN(rs.gramm)} g, ${fmtN(rs.stunden)} h Druck. Kosten ${euro(rs.kosten)}, Gewinn ${euro(rs.gewinn)} pro Stück (${euro(rs.proH)} pro Druckerstunde).` });
      return;
    } if (r) { const n = Math.max(1, r.teile || 1); openProdukt(null, { preis: Math.round(r.gesamt / n * 100) / 100, material: [...new Set(calc.plates.map((p) => p.mat1).filter(Boolean))].join(', '), notiz: `Aus Kalkulation vom ${stamp()}: ${euro(r.gesamt)} für ${n} Teil${n === 1 ? '' : 'e'}` }); } return;
    case 'unbind': kalkCtx = null; return renderKalk();
    case 'details': ui.details = !ui.details; return renderResult();
    case 'rates': ui.rates = !ui.rates; return renderKalk();
    case 'mm': calc.mm = b.dataset.v; return renderKalk();
    case 'resetRates': calc.mm = String(P.margeStd); calc.satz = '2'; calc.pausch = '3'; calc.handling = '0,5'; calc.minStk = '2'; calc.arbeit = String(P.arbeit); return renderKalk();
    case 'multi': calc.plates[p].multi = true; return renderKalk();
    case 'unmulti': Object.assign(calc.plates[p], { multi: false, g2: '', purge: '', tpu2: '' }); return renderKalk();
    case 'inc': calc.plates[p][b.dataset.f]++; return renderKalk();
    case 'dec': calc.plates[p][b.dataset.f] = Math.max(1, calc.plates[p][b.dataset.f] - 1); return renderKalk();
    case 'addPlate': calc.plates.push(newPlate(calc.plates[calc.plates.length - 1].mat1)); return renderKalk();
    case 'delPlate': calc.plates.splice(p, 1); return renderKalk();
    case 'exInc': calc.extras[b.dataset.id] = (calc.extras[b.dataset.id] || 0) + 1; return renderKalk();
    case 'exDec': calc.extras[b.dataset.id] = Math.max(0, (calc.extras[b.dataset.id] || 0) - 1); return renderKalk();
    case 'editEx': ui.editEx = !ui.editEx; return renderKalk();
    case 'exAdd': await saveExtras([...extraList(), { id: 'z' + Date.now().toString(36), name: 'Neue Position', preis: 0 }]); return renderKalk();
    case 'exDel': await saveExtras(extraList().filter((_, i) => i !== +b.dataset.i)); return renderKalk();
    case 'exReset': extraStore = { items: null }; try { await api(DB, { op: 'delete', path: 'meta/zusatz' }); delete S.meta.zusatz; } catch {} return renderKalk();
    case 'clear': calc = emptyCalc(); ui.label = ''; return renderKalk();
    case 'save': {
      if (!r) { toast('Bitte erst Gewicht und Druckzeit eingeben.', true); return; }
      const mats = [...new Set(calc.plates.flatMap((q) => (q.multi ? [q.mat1, q.mat2] : [q.mat1])))].join(' + ');
      const info = `${istSortiment() ? 'Sortiment · ' : ''}${mats} · ${fmtN(r.gramm)} g · ${fmtN(r.stunden)} h${calc.plates.length > 1 ? ` · ${calc.plates.length} Teile-Arten` : ''}${r.teile > 1 ? ` · ${r.teile} Stk.` : ''}`;
      const id = 'h' + Date.now().toString(36);
      try {
        await api(DB, { op: 'set', path: 'kalkverlauf/' + id, data: { ts: Date.now(), label: ui.label.trim(), info, gesamt: istSortiment() && rs ? rs.preis : r.gesamt, inputs: JSON.parse(JSON.stringify(calc)) } });
        ui.label = ''; await loadHist();
        for (const old of kalkHist.slice(20)) await api(DB, { op: 'delete', path: 'kalkverlauf/' + old.id });
        if (kalkHist.length > 20) await loadHist();
        flash(b, 'Gespeichert');
      } catch (err) { toast(errMsg(err), true); }
      return;
    }
    case 'load': { const h = kalkHist.find((x) => x.id === b.dataset.id); if (h) { calc = { ...emptyCalc(), ...JSON.parse(JSON.stringify(h.inputs)) }; ui.label = h.label || ''; renderKalk(); window.scrollTo({ top: 0 }); } return; }
    case 'histDel': try { await api(DB, { op: 'delete', path: 'kalkverlauf/' + b.dataset.id }); await loadHist(); } catch (err) { toast(errMsg(err), true); } return;
  }
}
async function loadHist() {
  try { kalkHist = (await loadCol('kalkverlauf')).sort((a, b) => (b.ts || 0) - (a.ts || 0)); }
  catch { kalkHist = []; }
  if (view === 'kalk') renderKalk();
}
$('kalk').addEventListener('input', onKalkInput);
$('kalk').addEventListener('click', onKalkClick);
$('kalk').addEventListener('change', (e) => { if (e.target.dataset?.a === 'pauschToggle') { calc.pauschInPreis = e.target.checked; renderResult(); } });


/* ===================== Kalkulation ↔ Auftrag ===================== */
let kalkCtx = null; // { auftragId, kalkId }
function kalkFuerAuftrag(auftragId, kalkId) {
  const a = kunde(auftragId); if (!a) return;
  kalkCtx = { auftragId, kalkId: kalkId || '' };
  const k = kalkId ? (a.kalkulationen || []).find((x) => x.id === kalkId) : null;
  calc = k?.inputs ? { ...emptyCalc(), ...JSON.parse(JSON.stringify(k.inputs)) } : emptyCalc();
  calc.modus = 'anfrage';
  ui.label = k?.label || a.anliegen || '';
  if ($('auftragDlg').open) $('auftragDlg').close();
  go('kalk');
}
async function kalkAmAuftragSpeichern(id, r, btn, leise = false) {
  const a = kunde(id); if (!a) { toast('Auftrag nicht gefunden', true); return; }
  const mats = [...new Set(calc.plates.flatMap((q) => (q.multi ? [q.mat1, q.mat2] : [q.mat1])))].join(' + ');
  const info = `${mats} · ${fmtN(r.gramm)} g · ${fmtN(r.stunden)} h${r.teile > 1 ? ` · ${r.teile} Stk.` : ''}`;
  const kid = (kalkCtx && kalkCtx.auftragId === id && kalkCtx.kalkId) || uid('k');
  const entry = {
    id: kid, ts: Date.now(), label: (ui.label || '').trim() || a.anliegen || 'Kalkulation', info, gesamt: r.gesamt,
    positionen: r.positionen.map((p) => ({ name: p.name, mats: p.mats || '', menge: p.menge, einzel: p.einzel, summe: p.summe })),
    angebotstext: offerText(r, a.name || ''), inputs: JSON.parse(JSON.stringify(calc)),
  };
  const list = (a.kalkulationen || []).filter((k) => k.id !== kid);
  list.push(entry);
  try {
    await patch('kunden', id, { kalkulationen: list.slice(-10), verlauf: [...(a.verlauf || []), `${stamp()}: Kalkulation „${entry.label}“ gespeichert (${euro(r.gesamt)})`].slice(-40) });
    kalkCtx = { auftragId: id, kalkId: kid };
    if (btn) flash(btn, 'Gespeichert');
    renderKalk();
    if (!leise) toast(`Am Auftrag von ${a.name || 'Kunde'} gespeichert. Im Auftrag unter „Kalkulation“ als Angebot senden.`);
    return entry;
  } catch (err) { if (leise) throw err; toast(errMsg(err), true); }
}

/* Angebot direkt aus der Kalkulation per E-Mail senden */
function openKalkSend(r) {
  const a = kalkCtx ? kunde(kalkCtx.auftragId) : null;
  const offen = S.kunden.filter((c) => !DONE.has(c.status) || c.id === a?.id).sort((x, y) => String(eingang(y)).localeCompare(String(eingang(x))));
  edit = { art: 'kalkSend' };
  $('editBox').innerHTML = `<div class="dlg-head"><div class="ttl"><h2>Angebot senden</h2><p>${esc(euro(r.gesamt))} zzgl. Versand · geht direkt per E-Mail von info@layer-form.de raus</p></div><button class="icon-btn" data-a="close" aria-label="Schließen">${ICON.x}</button></div>
  <div class="dlg-body"><form class="form" id="eForm">
    <label class="fld full">Auftrag<select name="auftrag" id="ksAuftrag"><option value="">+ Neuer Kunde</option>${offen.map((c) => `<option value="${esc(c.id)}" ${a?.id === c.id ? 'selected' : ''}>${esc(c.name || mailOf(c) || c.telefon || 'Ohne Namen')}${c.anliegen ? ' · ' + esc(String(c.anliegen).slice(0, 30)) : ''}</option>`).join('')}</select></label>
    <label class="fld">Name<input name="name" id="ksName" value="${esc(a?.name || '')}" autocomplete="off"></label>
    <label class="fld">E-Mail<input name="an" id="ksAn" type="email" value="${esc(mailOf(a))}" required autocomplete="off"></label>
    <label class="fld full">Betreff<input name="betreff" value="Ihr Angebot von LayerForm${(ui.label || a?.anliegen) ? ': ' + esc(ui.label || a.anliegen) : ''}" required autocomplete="off"></label>
    <label class="fld full">Text<textarea name="text" id="ksText" rows="14">${esc(offerText(r, a?.name || ''))}</textarea></label>
    <p class="full note">Die Kalkulation wird am Auftrag gespeichert, der Auftrag steht danach auf „Angebot“. Antworten des Kunden landen wie gewohnt im Auftrag.</p>
    <div class="full actions" style="justify-content:flex-end"><button class="btn" type="submit">Angebot jetzt senden</button></div>
  </form></div>`;
  openDialog($('editDlg'));
  $('ksAuftrag').addEventListener('change', (e) => {
    const c = kunde(e.target.value);
    $('ksName').value = c?.name || ''; $('ksAn').value = mailOf(c);
    $('ksText').value = offerText(compute(), c?.name || '');
  });
  $('ksName').addEventListener('change', (e) => { const t = $('ksText'); t.value = t.value.replace(/^Hallo[^\n]*,/, e.target.value.trim() ? `Hallo ${e.target.value.trim()},` : 'Hallo,'); });
}
async function kalkSendSpeichern(f) {
  const r = compute(); if (!r) { toast('Kalkulation ist unvollständig.', true); return false; }
  const an = f.an.value.trim(), name = f.name.value.trim(), betreff = f.betreff.value.trim(), text = f.text.value.trim();
  if (!/^\S+@\S+\.\S+$/.test(an)) { toast('Bitte eine gültige E-Mail-Adresse eintragen.', true); f.an.focus(); return false; }
  let id = f.auftrag.value;
  if (!id) {
    const k = await kontaktFuer({ name, email: an });
    id = uid('m'); const jetzt = new Date().toISOString();
    await put('kunden', id, { name, email: an, telefon: '', firma: '', kanal: 'E-Mail', anliegen: (ui.label || '').trim(), status: 'anfrage', statusSeit: jetzt, letzteAktivitaet: jetzt, neu: false, quelle: 'kalkulation',
      kontaktId: k?.id || '', kundennr: k?.kundennr || '', anfrage: { quelle: 'E-Mail', eingang: jetzt, nachricht: '' }, verlauf: [`${stamp()}: aus der Kalkulation angelegt`] });
  }
  const entry = await kalkAmAuftragSpeichern(id, r, null, true);
  await api('/api/intern/mail', { kundeId: id, an, betreff, text, vorlage: 'Angebot' });
  await sync(true);
  const a = kunde(id);
  if (a) {
    await patch('kunden', id, { betrag: r.gesamt, positionen: entry?.positionen || [], angebotstext: text, angebotKalkId: entry?.id || '', ...(a.email ? {} : { email: an }), ...(a.name || !name ? {} : { name }) });
    if (['anfrage'].includes(a.status)) await setStatus(kunde(id), 'angebot');
  }
  toast(`Angebot an ${an} gesendet`);
  return true;
}

/* Schnittstelle für /drucker.js */
window.LFI = { S, esc, toast, copyText, errMsg, uid, put, patch, remove, api, apiGet, sync, norm, parseNum, dmyhm, ICON, openDialog, ladeBlob, openAuftrag, aktuelleAnsicht: () => view };

/* ===================== Start ===================== */
let pollTimer = null;
async function startApp() {
  locked = false;
  $('lock').hidden = true; $('app').hidden = false;
  try { view = sessionStorage.getItem('lf-view') || 'start'; } catch {}
  try { await sync(true); } catch (e) { toast(errMsg(e), true); }
  if (S.meta.zusatz && Array.isArray(S.meta.zusatz.items)) extraStore = { items: S.meta.zusatz.items };
  go(view);
  handleHash();
  loadHist();
  clearInterval(pollTimer);
  let takt = 0;
  pollTimer = setInterval(() => { takt++; if (!document.hidden && !locked && (view === 'werkstatt' || takt % 4 === 0)) sync().catch(() => {}); }, 4000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && !locked && S.loaded) sync().catch(() => {}); });
window.addEventListener('focus', () => { if (!locked && S.loaded) sync().catch(() => {}); });
checkSession();
})();
