/* Gewinner-Formular: layer-form.de/gewinn/<CODE>. Die Adresse landet als Auftrag (0 €) im CRM von LayerForm. */
(() => {
  'use strict';
  const box = document.getElementById('box');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const code = (location.pathname.split('/').filter(Boolean)[1] || new URLSearchParams(location.search).get('code') || '').toUpperCase();
  const zeige = (titel, text, link = true) => { box.innerHTML = `<h1>${esc(titel)}</h1><p class="text" style="margin-top:14px">${esc(text)}</p>${link ? '<p style="margin-top:24px"><a class="btn zweit" href="/live">Zur Live-Seite</a></p>' : ''}`; };

  function formular(titel) {
    box.innerHTML = `<h1>Glückwunsch, du hast gewonnen</h1>
      <p class="text" style="margin-top:14px">Dein Gewinn: <b>${esc(titel)}</b>. Trag hier ein, wohin ich ihn schicken soll. Versand ist kostenlos und nur innerhalb Deutschlands möglich.</p>
      <form id="f" novalidate>
        <div class="feld"><label for="name">Vor- und Nachname</label><input id="name" name="name" autocomplete="name" required maxlength="120"></div>
        <div class="feld"><label for="strasse">Straße und Hausnummer</label><input id="strasse" name="strasse" autocomplete="street-address" required maxlength="160"></div>
        <div class="feld halb"><label for="plz">PLZ</label><input id="plz" name="plz" autocomplete="postal-code" inputmode="numeric" pattern="\\d{5}" required maxlength="5"></div>
        <div class="feld halb"><label for="ort">Ort</label><input id="ort" name="ort" autocomplete="address-level2" required maxlength="100"></div>
        <div class="feld"><label for="email">E-Mail</label><input id="email" name="email" type="email" autocomplete="email" required maxlength="200"><small>Hierhin schicke ich dir die Sendungsnummer.</small></div>
        <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
        <p class="hinweis">Deine Angaben nutze ich nur, um dir den Gewinn zu schicken. Mehr dazu in der <a href="/datenschutz">Datenschutzerklärung</a>.</p>
        <p class="fehler" id="fehler" role="alert" hidden></p>
        <div><button class="btn" type="submit">Adresse senden</button></div>
      </form>`;
    const f = document.getElementById('f');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fehler = document.getElementById('fehler'); fehler.hidden = true;
      const d = Object.fromEntries(new FormData(f));
      const fehlt = !d.name.trim() ? 'Bitte deinen Namen eintragen.' : !d.strasse.trim() ? 'Bitte Straße und Hausnummer eintragen.' : !/^\d{5}$/.test(d.plz.trim()) ? 'Bitte eine fünfstellige PLZ eintragen.' : !d.ort.trim() ? 'Bitte den Ort eintragen.' : !/^\S+@\S+\.\S+$/.test(d.email.trim()) ? 'Bitte eine gültige E-Mail-Adresse eintragen.' : '';
      if (fehlt) { fehler.textContent = fehlt; fehler.hidden = false; return; }
      const btn = f.querySelector('button'); btn.disabled = true; btn.textContent = 'Wird gesendet …';
      try {
        const r = await fetch('/api/community', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...d, code }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'Das hat nicht geklappt. Bitte versuch es gleich noch einmal.');
        zeige('Danke, deine Adresse ist da', 'Ich verpacke deinen Gewinn und schicke ihn in den nächsten Tagen los. Die Sendungsnummer bekommst du per E-Mail.');
      } catch (err) { fehler.textContent = err.message; fehler.hidden = false; btn.disabled = false; btn.textContent = 'Adresse senden'; }
    });
  }

  (async () => {
    if (!/^[A-Z0-9]{8}$/.test(code)) return zeige('Dieser Link ist unvollständig', 'Bitte öffne den Link genau so, wie du ihn von mir bekommen hast.');
    try {
      const r = await fetch('/api/community?code=' + encodeURIComponent(code));
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) return zeige('Dieser Gewinn-Link ist ungültig', 'Bitte prüf, ob du den ganzen Link kopiert hast, oder schreib mir auf TikTok.');
      if (!j.offen) return zeige('Adresse ist schon eingetragen', `Für „${j.titel}“ habe ich deine Adresse schon. Der Gewinn ist bald unterwegs.`);
      formular(j.titel);
    } catch { zeige('Gerade nicht erreichbar', 'Bitte versuch es in ein paar Minuten noch einmal.', false); }
  })();
})();
