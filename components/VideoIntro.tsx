import React, { useEffect, useRef, useState } from 'react';

/**
 * Werkstatt-Intro (gerendert in Blender): Gebäude → Werkstatt → Monitor mit der Website.
 * Das letzte Videobild ist ein Screenshot der Startseite, danach blendet die echte Seite ein.
 * Einmal pro Sitzung, überspringbar (Knopf, Klick, Escape). Entfällt bei „Bewegung reduzieren“,
 * Datensparmodus, sehr langsamer Verbindung oder wenn das Video nicht schnell genug startet.
 */
const KEY = 'lf-intro-gesehen';
const SRC_MP4 = '/intro/werkstatt.mp4';
const SRC_WEBM = '/intro/werkstatt.webm';
const POSTER = '/intro/werkstatt-start.jpg';

export const VideoIntro: React.FC = () => {
  const [sichtbar, setSichtbar] = useState(true);
  const [aus, setAus] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const fertig = useRef<() => void>(() => {});

  useEffect(() => {
    let vorbei = false;
    const html = document.documentElement;
    const ende = () => {
      if (vorbei) return;
      vorbei = true;
      try { sessionStorage.setItem(KEY, '1'); } catch { /* egal */ }
      setAus(true);
      html.style.overflow = '';
      delete html.dataset.intro;
      setTimeout(() => setSichtbar(false), 700);
    };
    fertig.current = ende;

    const skip = (() => {
      try { if (sessionStorage.getItem(KEY)) return true; } catch { /* ignorieren */ }
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return true;
      const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
      if (c?.saveData || c?.effectiveType === '2g' || c?.effectiveType === 'slow-2g') return true;
      return false;
    })();
    if (skip) { vorbei = true; setSichtbar(false); return; }

    html.style.overflow = 'hidden';
    html.dataset.intro = '1';
    const v = video.current;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') ende(); };
    window.addEventListener('keydown', onKey);
    // Startet das Video nicht innerhalb von 3,5 s (Netz, Autoplay gesperrt), direkt zur Seite
    const startTimer = setTimeout(() => { if (!v || v.currentTime < 0.05) ende(); }, 3500);
    const onTime = () => {
      if (!v || !v.duration) return;
      // Hochformat: Das Desktop-Bild am Schluss nicht zeigen, vorher ausblenden
      const hoch = window.innerHeight > window.innerWidth;
      if (v.currentTime >= v.duration - (hoch ? 1.0 : 0.15)) ende();
    };
    v?.addEventListener('timeupdate', onTime);
    v?.addEventListener('ended', ende);
    v?.addEventListener('error', ende);
    v?.play().catch(() => ende());
    return () => {
      clearTimeout(startTimer);
      window.removeEventListener('keydown', onKey);
      v?.removeEventListener('timeupdate', onTime);
      v?.removeEventListener('ended', ende);
      v?.removeEventListener('error', ende);
      html.style.overflow = '';
      delete html.dataset.intro;
    };
  }, []);

  if (!sichtbar) return null;
  return (
    <div
      className={`intro-cover fixed inset-0 z-[200] bg-bg transition-opacity duration-700 ease-out ${aus ? 'pointer-events-none opacity-0' : 'opacity-100'}`}
      onClick={() => fertig.current()}
      role="presentation"
    >
      <video
        ref={video}
        className="h-full w-full object-cover"
        muted
        playsInline
        autoPlay
        preload="auto"
        poster={POSTER}
        aria-hidden="true"
      >
        <source src={SRC_WEBM} type="video/webm" />
        <source src={SRC_MP4} type="video/mp4" />
      </video>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); fertig.current(); }}
        className="absolute bottom-[calc(20px+env(safe-area-inset-bottom))] right-5 rounded-full border border-black/15 bg-surface/85 px-4 py-2 text-sm font-medium text-fg-muted backdrop-blur-md transition-colors hover:text-fg"
      >
        Überspringen
      </button>
    </div>
  );
};

export default VideoIntro;
