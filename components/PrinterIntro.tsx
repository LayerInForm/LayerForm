import React, { useEffect, useRef, useState } from 'react';
import type * as T3 from 'three';

/**
 * Intro beim ersten Besuch der Startseite (einmal pro Sitzung):
 * Ein schwarzer, geschlossener 3D-Drucker öffnet die Tür, das Licht geht an,
 * die Kamera fährt hinein, auf der Druckplatte entsteht Schicht für Schicht der LayerForm-Würfel,
 * dann blendet das Intro in die Website über.
 * - Überspringen per Knopf, Klick oder Escape
 * - entfällt bei „Bewegung reduzieren“, Datensparmodus, fehlendem WebGL und beim zweiten Aufruf
 * - three.js wird erst hier nachgeladen; ohne JavaScript blendet sich die Abdeckung per CSS nach kurzer Zeit aus
 */
const KEY = 'lf-intro-gesehen';
const DAUER = 4.4; // Sekunden bis zum Überblenden
const BG = 0xf6f4ef;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2); // easeInOutCubic
const span = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));

export const PrinterIntro: React.FC = () => {
  const [sichtbar, setSichtbar] = useState(true);
  const [aus, setAus] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const fertig = useRef<() => void>(() => {});

  useEffect(() => {
    let abbruch = false;
    let raf = 0;
    let cleanup = () => {};
    const ende = () => {
      if (abbruch) return;
      abbruch = true;
      try { sessionStorage.setItem(KEY, '1'); } catch { /* privat: egal */ }
      setAus(true);
      setTimeout(() => setSichtbar(false), 520);
    };
    fertig.current = ende;

    const ueberspringen = (() => {
      try { if (sessionStorage.getItem(KEY)) return true; } catch { /* ignorieren */ }
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return true;
      const c = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
      if (c?.saveData) return true;
      try { const t = document.createElement('canvas'); if (!(t.getContext('webgl2') || t.getContext('webgl'))) return true; } catch { return true; }
      return false;
    })();
    if (ueberspringen) { abbruch = true; setSichtbar(false); return; }

    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') ende(); };
    window.addEventListener('keydown', onKey);
    document.documentElement.style.overflow = 'hidden';
    document.documentElement.dataset.intro = '1';

    import('three').then((THREE) => {
      if (abbruch || !host.current) return;
      const el = host.current;
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(el.clientWidth, el.clientHeight);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      renderer.setClearColor(BG, 1);
      el.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      scene.fog = new THREE.Fog(BG, 160, 320);
      const cam = new THREE.PerspectiveCamera(32, el.clientWidth / el.clientHeight, 0.1, 600);

      /* Licht: helle Umgebung wie der Seitenhintergrund, damit der schwarze Drucker plastisch wirkt */
      scene.add(new THREE.HemisphereLight(0xffffff, 0xd8d2c6, 1.6));
      const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(-40, 80, 70); scene.add(key);
      const rim = new THREE.DirectionalLight(0xffffff, 1.0); rim.position.set(60, 40, -50); scene.add(rim);

      const schwarz = new THREE.MeshStandardMaterial({ color: 0x141516, roughness: 0.55, metalness: 0.15 });
      const innen = new THREE.MeshStandardMaterial({ color: 0x2a2c2f, roughness: 0.8, metalness: 0.05 });
      const metall = new THREE.MeshStandardMaterial({ color: 0x6b6f75, roughness: 0.35, metalness: 0.8 });

      const W = 40, H = 46, D = 40, T = 1.2; // Gehäusemaße (frei gewählt)
      const drucker = new THREE.Group(); scene.add(drucker);
      const box = (w: number, h: number, d: number, m: T3.Material, x: number, y: number, z: number) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); mesh.position.set(x, y, z); drucker.add(mesh); return mesh;
      };
      // Sockel, Dach, Seiten, Rückwand
      box(W, 7, D, schwarz, 0, 3.5, 0);
      box(W, T, D, schwarz, 0, H - T / 2, 0);
      box(T, H - 7, D, schwarz, -W / 2 + T / 2, 7 + (H - 7) / 2, 0);
      box(T, H - 7, D, schwarz, W / 2 - T / 2, 7 + (H - 7) / 2, 0);
      box(W, H - 7, T, innen, 0, 7 + (H - 7) / 2, -D / 2 + T / 2);
      // Innenseiten etwas heller, damit der Innenraum lesbar ist
      box(0.2, H - 9, D - 3, innen, -W / 2 + T + 0.1, 7 + (H - 7) / 2, 0);
      box(0.2, H - 9, D - 3, innen, W / 2 - T - 0.1, 7 + (H - 7) / 2, 0);
      // kleines Display im Sockel
      const disp = new THREE.Mesh(new THREE.PlaneGeometry(7, 2.6), new THREE.MeshBasicMaterial({ color: 0x0e3a44 }));
      disp.position.set(W / 2 - 7, 3.6, D / 2 + 0.01); drucker.add(disp);

      /* Druckplatte und Mechanik */
      const plattenY = 10;
      box(28, 0.8, 28, new THREE.MeshStandardMaterial({ color: 0x3a3833, roughness: 0.9, metalness: 0.3 }), 0, plattenY, 0);
      const stangen = new THREE.Group(); drucker.add(stangen);
      for (const z of [-3, 3]) {
        const r = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, W - 3, 16), metall);
        r.rotation.z = Math.PI / 2; r.position.set(0, 0, z); stangen.add(r);
      }
      const kopf = new THREE.Group();
      const kopfBox = new THREE.Mesh(new THREE.BoxGeometry(6.5, 7, 7.5), schwarz); kopf.add(kopfBox);
      const duese = new THREE.Mesh(new THREE.ConeGeometry(0.9, 2, 20), new THREE.MeshStandardMaterial({ color: 0xc9a227, metalness: 0.9, roughness: 0.3 }));
      duese.rotation.x = Math.PI; duese.position.y = -4.4; kopf.add(duese);
      const kopfLicht = new THREE.Mesh(new THREE.PlaneGeometry(4, 0.5), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      kopfLicht.position.set(0, 1.5, 3.8); kopf.add(kopfLicht);
      stangen.add(kopf);

      /* Innenbeleuchtung: Leiste unter dem Dach + Punktlicht */
      const leisteMat = new THREE.MeshBasicMaterial({ color: 0x3a3a3a });
      const leiste = new THREE.Mesh(new THREE.BoxGeometry(W - 6, 0.5, 1.2), leisteMat); leiste.position.set(0, H - 2.2, D / 2 - 4); drucker.add(leiste);
      const lampe = new THREE.PointLight(0xfff1dc, 0, 90, 1.6); lampe.position.set(0, H - 5, 8); drucker.add(lampe);

      /* Glastür, Scharnier links */
      const tuer = new THREE.Group(); tuer.position.set(-W / 2, 7, D / 2 + 0.4); drucker.add(tuer);
      const glas = new THREE.Mesh(new THREE.PlaneGeometry(W, H - 7.6), new THREE.MeshPhysicalMaterial({ color: 0x1c1f22, transparent: true, opacity: 0.55, roughness: 0.05, metalness: 0.1, clearcoat: 1, side: THREE.DoubleSide }));
      glas.position.set(W / 2, (H - 7.6) / 2, 0); tuer.add(glas);
      const griff = new THREE.Mesh(new THREE.BoxGeometry(0.8, 10, 1), schwarz); griff.position.set(W - 2.2, (H - 7.6) / 2, 0.7); tuer.add(griff);
      for (const [w, h, x, y] of [[W, 1, W / 2, 0.5], [W, 1, W / 2, H - 8.1], [1, H - 7.6, 0.5, (H - 7.6) / 2], [1, H - 7.6, W - 0.5, (H - 7.6) / 2]] as const) {
        const r = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.6), schwarz); r.position.set(x, y, 0); tuer.add(r);
      }

      /* Druckteil: der LayerForm-Würfel, Schicht für Schicht (quadratisch mit Öffnung, Verlauf Blau → Cyan) */
      const SCHICHTEN = 36, LH = 0.3, S = 9, LOCH = 4.4;
      const form = new THREE.Shape(); form.moveTo(-S / 2, -S / 2); form.lineTo(S / 2, -S / 2); form.lineTo(S / 2, S / 2); form.lineTo(-S / 2, S / 2); form.lineTo(-S / 2, -S / 2);
      const loch = new THREE.Path(); loch.moveTo(-LOCH / 2, -LOCH / 2); loch.lineTo(-LOCH / 2, LOCH / 2); loch.lineTo(LOCH / 2, LOCH / 2); loch.lineTo(LOCH / 2, -LOCH / 2); loch.lineTo(-LOCH / 2, -LOCH / 2);
      const geoVoll = new THREE.ExtrudeGeometry(form, { depth: LH * 0.92, bevelEnabled: false });
      const formOffen = form.clone(); formOffen.holes = [loch];
      const geoOffen = new THREE.ExtrudeGeometry(formOffen, { depth: LH * 0.92, bevelEnabled: false });
      const teil = new THREE.Group(); teil.position.y = plattenY + 0.4; drucker.add(teil);
      const schichten: T3.Mesh[] = [];
      const c1 = new THREE.Color(0x123a8c), c2 = new THREE.Color(0x00d9f5);
      for (let i = 0; i < SCHICHTEN; i++) {
        const m = new THREE.Mesh(i < 4 ? geoVoll : geoOffen, // Boden voll, darüber die Wände mit Öffnung wie im Logo
          new THREE.MeshStandardMaterial({ color: c1.clone().lerp(c2, i / (SCHICHTEN - 1)), roughness: 0.45, metalness: 0.05 }));
        m.rotation.x = -Math.PI / 2; m.position.y = i * LH; m.visible = false; teil.add(m); schichten.push(m);
      }

      /* weicher Schatten unter dem Drucker */
      const sc = document.createElement('canvas'); sc.width = sc.height = 128;
      const g = sc.getContext('2d')!; const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
      grad.addColorStop(0, 'rgba(0,0,0,.35)'); grad.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
      const schatten = new THREE.Mesh(new THREE.PlaneGeometry(W * 1.9, D * 1.6), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
      schatten.rotation.x = -Math.PI / 2; schatten.position.y = 0.02; scene.add(schatten);

      /* Kamerafahrt: von vorne-oben hinein bis vor das Druckteil */
      const camVon = new THREE.Vector3(6, 30, 150), camBis = new THREE.Vector3(5, plattenY + 13, 40);
      const zielVon = new THREE.Vector3(0, 24, 0), zielBis = new THREE.Vector3(0, plattenY + 6, 0);
      const pos = new THREE.Vector3(), ziel = new THREE.Vector3(), ende3 = new THREE.Vector3();

      const resize = () => { renderer.setSize(el.clientWidth, el.clientHeight); cam.aspect = el.clientWidth / el.clientHeight; cam.updateProjectionMatrix(); };
      window.addEventListener('resize', resize);
      const schmal = () => (cam.aspect < 0.8 ? 1.35 : 1); // Handy hochkant: etwas weiter weg starten

      const t0 = performance.now();
      const frame = (now: number) => {
        if (abbruch) return;
        const fest = (window as Window & { __LF_INTRO_T?: number }).__LF_INTRO_T; // nur für Tests: feste Zeit
        const t = fest ?? (now - t0) / 1000;
        // Tür öffnet 0.35–1.4 s
        tuer.rotation.y = -ease(span(t, 0.35, 1.4)) * 1.85;
        // Licht 0.7–1.2 s
        const l = ease(span(t, 0.7, 1.2));
        lampe.intensity = l * 2600; leisteMat.color.setRGB(0.23 + l * 0.77, 0.23 + l * 0.72, 0.23 + l * 0.62);
        // Druck 0.9–4.2 s
        const p = span(t, 0.9, 4.2);
        const n = Math.floor(p * SCHICHTEN);
        schichten.forEach((m, i) => { m.visible = i < n; });
        const hoehe = plattenY + 0.4 + n * LH + 5.2;
        stangen.position.y = hoehe;
        kopf.position.x = Math.sin(t * 9) * (S / 2) * 0.95;
        stangen.position.z = Math.cos(t * 6.3) * (S / 2) * 0.95;
        // Kamera 1.0–4.0 s
        const k = ease(span(t, 1.0, 4.0));
        const f = schmal();
        pos.set(camVon.x * f, camVon.y, camVon.z * f).lerp(ende3.set(camBis.x, camBis.y + (f - 1) * 6, camBis.z * (f > 1 ? 1.75 : 1)), k);
        ziel.copy(zielVon).lerp(zielBis, k);
        cam.position.copy(pos); cam.lookAt(ziel);
        renderer.render(scene, cam);
        if (t >= DAUER && fest == null) { ende(); return; }
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);

      cleanup = () => {
        cancelAnimationFrame(raf);
        window.removeEventListener('resize', resize);
        renderer.dispose();
        scene.traverse((o) => { const m = o as T3.Mesh; m.geometry?.dispose?.(); });
        renderer.domElement.remove();
      };
    }).catch(() => ende());

    return () => {
      abbruch = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      document.documentElement.style.overflow = '';
      delete document.documentElement.dataset.intro;
      cleanup();
    };
  }, []);

  useEffect(() => { if (aus) { document.documentElement.style.overflow = ''; delete document.documentElement.dataset.intro; } }, [aus]);

  if (!sichtbar) return null;
  return (
    <div
      className={`intro-cover fixed inset-0 z-[200] bg-bg transition-opacity duration-500 ${aus ? 'pointer-events-none opacity-0' : 'opacity-100'}`}
      onClick={() => fertig.current()}
      role="presentation"
    >
      <div ref={host} className="absolute inset-0" aria-hidden="true" />
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); fertig.current(); }}
        className="absolute bottom-[calc(20px+env(safe-area-inset-bottom))] right-5 rounded-full border border-black/15 bg-surface/80 px-4 py-2 text-sm font-medium text-fg-muted backdrop-blur-md transition-colors hover:text-fg"
      >
        Überspringen
      </button>
    </div>
  );
};

export default PrinterIntro;
