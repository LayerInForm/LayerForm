/* Live-Seite: fragt alle 10 Sekunden den Stand des Community-Drucks ab (nur solange der Tab sichtbar ist). */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dauer = (min) => { if (min == null) return '–'; const h = Math.floor(min / 60), m = Math.round(min % 60); return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`; };
  const TEXT = {
    druckt: ['Live im Druck', 'Das Bild aktualisiert sich alle paar Sekunden.'],
    bald: ['Druck startet bald', 'Die Idee ist ausgewählt. Sobald der Drucker loslegt, siehst du hier das Kamerabild.'],
    fertig: ['Fertig gedruckt', 'Die Verlosung kommt im nächsten Video. Kommentiere dort, um dabei zu sein.'],
    keiner: ['Gerade kein Community-Druck', 'Schreib unter mein nächstes TikTok-Video, was ich drucken soll. Die Idee mit den meisten Likes landet hier auf dem Drucker.'],
  };
  let timer = null; let letzterBild = '';

  async function holen() {
    let d;
    try { const r = await fetch('/api/community?live=1', { headers: { Accept: 'application/json' } }); if (!r.ok) throw new Error(); d = await r.json(); }
    catch { $('info').textContent = 'Der Stand konnte gerade nicht geladen werden. Ich versuche es gleich noch einmal.'; return; }
    const [zust, info] = TEXT[d.zustand] || TEXT.keiner;
    const z = $('zustand'); z.classList.toggle('an', d.zustand === 'druckt' && !d.pause);
    z.innerHTML = `<i></i><span>${esc(d.pause ? 'Pausiert' : zust)}</span>`;
    $('titel').textContent = d.titel || 'Nächste Idee folgt';
    $('idee').innerHTML = d.ideeVon ? `Idee von <b>${esc(d.ideeVon)}</b> aus den TikTok-Kommentaren` : '';
    $('info').textContent = info;
    const fp = d.zustand === 'druckt' && d.fortschritt != null;
    $('fortschritt').hidden = !fp;
    if (fp) {
      const p = Math.max(0, Math.min(100, Math.round(d.fortschritt)));
      $('linie').style.transform = `scaleX(${p / 100})`;
      $('prozent').textContent = `${p} %`;
      $('rest').textContent = dauer(d.restMin);
      $('schicht').textContent = d.schicht != null && d.schichten ? `${d.schicht}/${d.schichten}` : '–';
    }
    // Kamerabild: gleiche Adresse für alle Zuschauer innerhalb von 10 Sekunden, damit das CDN es zwischenspeichert
    const cam = $('cam'), leer = $('bildLeer');
    if (d.zustand === 'druckt' && d.bild) {
      const src = '/api/community?bild=1&t=' + Math.floor(Date.now() / 10000);
      if (src !== letzterBild) {
        const img = new Image();
        img.onload = () => { cam.src = src; cam.hidden = false; leer.hidden = true; letzterBild = src; };
        img.onerror = () => { if (cam.hidden) { leer.hidden = false; leer.textContent = 'Kamerabild kommt gleich.'; } };
        img.src = src;
      }
    } else {
      cam.hidden = true; leer.hidden = false; letzterBild = '';
      leer.textContent = d.zustand === 'druckt' ? 'Kamerabild kommt gleich.' : d.zustand === 'fertig' ? 'Der Druck ist fertig.' : 'Der Drucker ist gerade nicht für die Community unterwegs.';
    }
    const L = d.letzte || [];
    $('bisher').hidden = !L.length;
    $('bisherListe').innerHTML = L.map((x) => `<li><b>${esc(x.titel)}</b>${x.ideeVon ? `<span class="spec">Idee von ${esc(x.ideeVon)}</span>` : ''}</li>`).join('');
  }
  function steuern() {
    clearInterval(timer); timer = null;
    if (document.visibilityState === 'visible') { holen(); timer = setInterval(holen, 10000); }
  }
  document.addEventListener('visibilitychange', steuern);
  steuern();
})();
