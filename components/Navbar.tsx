import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useMotionValueEvent, useReducedMotion, useScroll } from 'motion/react';
import { ArrowUpRight, List, MagnifyingGlass, X } from '@phosphor-icons/react';
import { ETSY_URL } from './links';
import type { View } from '../App';
import { PREISRECHNER_AKTIV } from '../src/features';
import { IconSwap, Magnetic } from './interactions';

interface NavbarProps {
  currentView: View;
  setView: (view: View) => void;
}

/** Würfel-Icon aus dem Logo. Datei liegt unter public/logo-icon.png */
export const LOGO_ICON_SRC = '/logo-icon.png';

/** Logo: Würfel + zweifarbiger Schriftzug ("Layer" cyan, "Form" hell) */
export const BrandLogo: React.FC<{ size?: 'sm' | 'md' }> = ({ size = 'md' }) => (
  <span className="flex items-center gap-2.5">
    <img src={LOGO_ICON_SRC} alt="" width={36} height={36} className={size === 'md' ? 'h-9 w-9' : 'h-7 w-7'} />
    <span className={`font-bold tracking-[-0.03em] ${size === 'md' ? 'text-xl' : 'text-lg'}`}>
      <span className="text-cyan">Layer</span>
      <span className="text-fg">Form</span>
    </span>
  </span>
);

type NavItem = { label: string; anchor?: string; href?: string; view?: View; hint?: string; keys?: string };

const NAV_ITEMS: NavItem[] = [
  { label: 'Projekte', anchor: 'projekte' },
  { label: 'Leistungen', anchor: 'leistungen' },
  { label: 'Automatisierung', anchor: 'automatisierung' },
  ...(PREISRECHNER_AKTIV ? [{ label: 'Preisrechner', view: 'rechner' as View }] : []),
  { label: 'Etsy-Shop', href: ETSY_URL },
];

/** Suchziele der Website (Suche in der Navigation) */
const SUCHE: NavItem[] = [
  { label: 'Projekt anfragen', view: 'inquiry', hint: 'Anfrage mit Dateien senden', keys: 'anfrage angebot preis stl step datei upload kontaktformular' },
  { label: '3D-Druck', view: '3d-druck', hint: 'Leistung', keys: 'druck pla petg asa tpu ersatzteil prototyp serie filament material' },
  { label: 'CAD-Konstruktion', view: 'cad-konstruktion', hint: 'Leistung', keys: 'cad konstruktion modell fusion step zeichnung nachkonstruktion reverse' },
  { label: 'Automatisierung', view: 'automatisierung', hint: 'IT-Service & Automatisierung', keys: 'ki agent workflow it prozesse software' },
  { label: 'Projekte', anchor: 'projekte', hint: 'Referenzen', keys: 'referenzen beispiele giveaway firmenlogo gehäuse' },
  { label: 'Leistungen', anchor: 'leistungen', hint: 'Überblick', keys: 'unternehmen service' },
  ...(PREISRECHNER_AKTIV ? [{ label: 'Preisrechner', view: 'rechner' as View, hint: 'Preis sofort berechnen', keys: 'kosten preis kalkulation' }] : []),
  { label: 'Kontakt', view: 'contact', hint: 'E-Mail, Telefon, Abholung', keys: 'telefon mail whatsapp adresse bargteheide abholung' },
  { label: 'Etsy-Shop', href: ETSY_URL, hint: 'Fertige Produkte', keys: 'shop kaufen etsy ordooffice' },
  { label: 'Impressum', view: 'impressum', hint: 'Rechtliches', keys: 'anbieter' },
  { label: 'Datenschutz', view: 'datenschutz', hint: 'Rechtliches', keys: 'dsgvo cookies' },
  { label: 'AGB', view: 'agb', hint: 'Rechtliches', keys: 'bedingungen' },
  { label: 'Widerruf', view: 'widerruf', hint: 'Rechtliches', keys: 'rückgabe' },
];

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const SPRING = { type: 'spring', stiffness: 420, damping: 36 } as const;

export const Navbar: React.FC<NavbarProps> = ({ currentView, setView }) => {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [tief, setTief] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [suche, setSuche] = useState(false);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [origin, setOrigin] = useState('100% 0%');
  const reduce = useReducedMotion();
  const { scrollY } = useScroll();
  const menuBtn = useRef<HTMLButtonElement>(null);
  const menuPanel = useRef<HTMLDivElement>(null);
  const suchFeld = useRef<HTMLInputElement>(null);
  const suchBox = useRef<HTMLDivElement>(null);

  useMotionValueEvent(scrollY, 'change', (y) => { setScrolled(y > 24); setTief(y > 700); });

  // Aktiven Abschnitt markieren
  useEffect(() => {
    if (currentView !== 'home') { setActive(null); return; }
    const ids = NAV_ITEMS.filter((i) => i.anchor).map((i) => i.anchor!);
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && setActive(e.target.id)),
      { rootMargin: '-45% 0px -50% 0px' }
    );
    ids.forEach((id) => { const el = document.getElementById(id); if (el) io.observe(el); });
    return () => io.disconnect();
  }, [currentView]);

  // Escape schließt Menü und Suche; Klick daneben schließt die Suche
  useEffect(() => {
    if (!open && !suche) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); setSuche(false); } };
    const onDown = (e: PointerEvent) => { if (suche && suchBox.current && !suchBox.current.contains(e.target as Node)) setSuche(false); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('pointerdown', onDown); };
  }, [open, suche]);

  // Origin-aware: Das Mobilmenü wächst genau aus dem Menü-Knopf heraus
  useLayoutEffect(() => {
    if (!open || !menuBtn.current || !menuPanel.current) return;
    const b = menuBtn.current.getBoundingClientRect();
    const p = menuPanel.current.getBoundingClientRect();
    setOrigin(`${b.left + b.width / 2 - p.left}px ${b.top + b.height / 2 - p.top}px`);
  }, [open]);

  useEffect(() => { if (suche) { setQ(''); setSel(0); setTimeout(() => suchFeld.current?.focus(), 60); } }, [suche]);

  const treffer = useMemo(() => {
    const t = norm(q.trim());
    if (!t) return SUCHE.slice(0, 6);
    return SUCHE.filter((i) => norm(`${i.label} ${i.hint ?? ''} ${i.keys ?? ''}`).includes(t)).slice(0, 7);
  }, [q]);

  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });

  const go = (item: NavItem) => {
    setOpen(false);
    setSuche(false);
    if (item.href) { window.open(item.href, '_blank', 'noopener,noreferrer'); return; }
    if (item.view) { setView(item.view); return; }
    if (!item.anchor) return;
    if (currentView === 'home') scrollTo(item.anchor);
    else {
      setView('home');
      setTimeout(() => scrollTo(item.anchor!), 80);
    }
  };

  const kompakt = scrolled || currentView !== 'home';
  const istAktiv = (item: NavItem) => active === item.anchor || (!!item.view && item.view === currentView);
  const pillZiel = hover ?? NAV_ITEMS.find(istAktiv)?.label ?? null;

  const suchListe = (mobil: boolean) => (
    <ul role="listbox" aria-label="Suchergebnisse" className={mobil ? 'mt-2' : 'p-1.5'}>
      {treffer.length ? treffer.map((t, i) => (
        <li key={t.label} role="option" aria-selected={i === sel}>
          <button
            type="button"
            onMouseEnter={() => setSel(i)}
            onClick={() => go(t)}
            className={`flex w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors ${i === sel ? 'bg-black/[.08]' : ''}`}
          >
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-medium text-fg">{t.label}</span>
              {t.hint && <span className="block truncate text-xs text-fg-subtle">{t.hint}</span>}
            </span>
            {t.href ? <ArrowUpRight size={14} className="shrink-0 text-fg-subtle" aria-hidden="true" /> : <span aria-hidden="true" className="shrink-0 text-xs text-fg-subtle">↵</span>}
          </button>
        </li>
      )) : <li className="px-3.5 py-3 text-sm text-fg-subtle">Nichts gefunden. Schreib uns einfach über „Projekt anfragen“.</li>}
    </ul>
  );

  const suchTasten = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(treffer.length - 1, s + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === 'Enter' && treffer[sel]) { e.preventDefault(); go(treffer[sel]); }
  };

  return (
    <header className={`pointer-events-none fixed inset-x-0 top-0 z-nav flex justify-center transition-[padding] duration-300 ${currentView !== 'home' || scrolled ? 'px-2.5 sm:px-4' : 'px-0'}`}>
      {/* Liquid Notch: volle Glasleiste oben, beim Scrollen fließt sie zur schwebenden Pille zusammen */}
      <motion.div
        initial={false}
        animate={{
          maxWidth: kompakt ? 1080 : 2400,
          marginTop: kompakt ? 10 : 0,
          borderRadius: kompakt ? 28 : 0,
        }}
        transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 30, mass: 0.9 }}
        className={`liquid-glass pointer-events-auto relative w-full ${kompakt ? 'is-compact' : ''} ${open ? 'is-open' : ''}`}
      >
        <nav className={`mx-auto flex w-full max-w-7xl items-center justify-between gap-3 px-4 transition-[height] duration-300 md:px-8 ${kompakt ? 'h-[3.75rem]' : 'h-[4.5rem]'}`} aria-label="Hauptnavigation">
          <a href="/" onClick={() => { setOpen(false); }} aria-label="LayerForm, zur Startseite" className="shrink-0">
            <BrandLogo size={kompakt ? 'sm' : 'md'} />
          </a>

          <div className="hidden items-center gap-1 md:flex" onMouseLeave={() => setHover(null)}>
            {/* Tap Pill Glide: eine Pille gleitet zum Ziel unter dem Zeiger bzw. zum aktiven Abschnitt */}
            {NAV_ITEMS.map((item) => {
              const aktiv = istAktiv(item);
              const inner = (
                <>
                  {pillZiel === item.label && (
                    <motion.span layoutId="nav-pill" className="absolute inset-0 rounded-full bg-black/[.09] shadow-[inset_0_1px_0_rgba(255,255,255,.08)]" transition={reduce ? { duration: 0 } : SPRING} />
                  )}
                  <span className="relative flex items-center gap-1">{item.label}{item.href && <ArrowUpRight size={14} weight="bold" aria-hidden="true" />}</span>
                </>
              );
              const cls = `relative rounded-full px-4 py-2 text-[15px] font-medium transition-colors hover:text-fg ${aktiv ? 'text-fg' : 'text-fg-muted'}`;
              return item.href ? (
                <a key={item.label} href={item.href} target="_blank" rel="noopener noreferrer" onMouseEnter={() => setHover(item.label)} onFocus={() => setHover(item.label)} className={cls}>{inner}</a>
              ) : (
                <a
                  key={item.label}
                  href={item.anchor ? `/#${item.anchor}` : '/preisrechner'}
                  onMouseEnter={() => setHover(item.label)}
                  onFocus={() => setHover(item.label)}
                  onClick={(event) => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) { event.preventDefault(); go(item); } }}
                  aria-current={aktiv ? 'true' : undefined}
                  className={cls}
                >{inner}</a>
              );
            })}

            {/* Search Expand: Lupe wächst zum Suchfeld, Ergebnisse klappen aus der Lupe heraus auf */}
            <div ref={suchBox} className="relative ml-1 hidden lg:block">
              <motion.div
                initial={false}
                animate={{ width: suche ? 250 : 44 }}
                transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34 }}
                className={`flex h-11 items-center overflow-hidden rounded-full border transition-colors ${suche ? 'border-cyan/50 bg-bg/70' : 'border-transparent hover:bg-black/[.07]'}`}
              >
                <button type="button" onClick={() => setSuche((s) => !s)} aria-label={suche ? 'Suche schließen' : 'Website durchsuchen'} aria-expanded={suche} className="grid h-11 w-11 shrink-0 place-items-center text-fg-muted hover:text-fg">
                  <IconSwap swapKey={suche ? 'x' : 'lupe'}>{suche ? <X size={18} weight="bold" aria-hidden="true" /> : <MagnifyingGlass size={19} weight="bold" aria-hidden="true" />}</IconSwap>
                </button>
                {suche && (
                  <input
                    ref={suchFeld}
                    value={q}
                    onChange={(e) => { setQ(e.target.value); setSel(0); }}
                    onKeyDown={suchTasten}
                    placeholder="Suchen …"
                    aria-label="Website durchsuchen"
                    className="h-full min-w-0 flex-1 bg-transparent pr-4 text-[15px] text-fg outline-none placeholder:text-fg-subtle"
                  />
                )}
              </motion.div>
              <AnimatePresence>
                {suche && (
                  <motion.div
                    initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: -4 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: -4 }}
                    transition={{ type: 'spring', stiffness: 500, damping: 36 }}
                    style={{ transformOrigin: '22px 0px' }}
                    className="liquid-glass absolute left-0 top-[3.25rem] w-[300px] rounded-2xl"
                  >
                    {suchListe(false)}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <Magnetic className="ml-2">
              <button onClick={() => setView('inquiry')} className="btn-primary !min-h-11 !px-5 !py-2.5">
                Projekt anfragen
              </button>
            </Magnetic>
          </div>

          <button
            ref={menuBtn}
            className="relative -mr-1 grid h-11 w-11 place-items-center rounded-full text-fg transition-colors hover:bg-black/10 md:hidden"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls="mobile-menu"
            aria-label={open ? 'Menü schließen' : 'Menü öffnen'}
          >
            <IconSwap swapKey={open ? 'x' : 'list'}>{open ? <X size={22} /> : <List size={22} />}</IconSwap>
          </button>
        </nav>
      </motion.div>

      {/* Stage the focus: der Rest der Seite tritt zurück, solange das Menü offen ist */}
      <AnimatePresence>
        {open && (
          <motion.div key="stage" aria-hidden="true" onClick={() => setOpen(false)} className="pointer-events-auto fixed inset-0 -z-10 bg-bg/55 backdrop-blur-[3px] md:hidden"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} />
        )}
      </AnimatePresence>
      {/* Origin-aware Menü (Handy): skaliert aus dem Menü-Knopf heraus */}
      <AnimatePresence>
        {open && (
          <motion.div
            id="mobile-menu"
            ref={menuPanel}
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.7 }}
            transition={reduce ? { duration: 0.15 } : { type: 'spring', stiffness: 420, damping: 34 }}
            style={{ transformOrigin: origin }}
            className="liquid-glass pointer-events-auto absolute inset-x-2.5 top-[4.9rem] rounded-[1.6rem] p-3 md:hidden"
          >
            <label className="flex h-12 items-center gap-2.5 rounded-2xl border border-black/10 bg-bg/60 px-4">
              <MagnifyingGlass size={18} className="text-fg-subtle" aria-hidden="true" />
              <input value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }} onKeyDown={suchTasten} placeholder="Website durchsuchen …" aria-label="Website durchsuchen" className="h-full min-w-0 flex-1 bg-transparent text-base text-fg outline-none placeholder:text-fg-subtle" />
            </label>
            {q.trim() ? suchListe(true) : (
              <motion.ul className="mt-1" initial="h" animate="s" variants={{ s: { transition: { staggerChildren: reduce ? 0 : 0.035, delayChildren: 0.05 } } }}>
                {NAV_ITEMS.map((item) => (
                  <motion.li key={item.label} variants={{ h: { opacity: 0, y: reduce ? 0 : -6 }, s: { opacity: 1, y: 0 } }}>
                    <a
                      href={item.href ?? (item.anchor ? `/#${item.anchor}` : '/preisrechner')}
                      target={item.href ? '_blank' : undefined}
                      rel={item.href ? 'noopener noreferrer' : undefined}
                      onClick={(event) => { if (item.href) { setOpen(false); return; } if (!event.ctrlKey && !event.metaKey) { event.preventDefault(); go(item); } }}
                      className="flex w-full items-center gap-1.5 rounded-2xl px-4 py-3.5 text-lg font-medium text-fg active:bg-black/10"
                    >
                      {item.label} {item.href && <ArrowUpRight size={16} weight="bold" aria-hidden="true" />}
                    </a>
                  </motion.li>
                ))}
              </motion.ul>
            )}
            <button onClick={() => { setOpen(false); setView('inquiry'); }} className="btn-primary mt-2 w-full">
              Projekt anfragen
            </button>
          </motion.div>
        )}
      </AnimatePresence>
      {/* Fitts: großer Anfrage-Knopf im Daumenbereich (Handy, nach dem Hero) */}
      <AnimatePresence>
        {tief && !open && currentView === 'home' && (
          <motion.div
            className="pointer-events-auto fixed inset-x-3 bottom-[calc(12px+env(safe-area-inset-bottom))] md:hidden"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? { opacity: 0 } : { opacity: 0, y: 40 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
          >
            <button onClick={() => setView('inquiry')} className="btn-primary h-14 w-full rounded-2xl text-base shadow-[0_12px_32px_-8px_rgba(10,124,149,.45)]">
              Projekt anfragen <ArrowUpRight size={16} weight="bold" aria-hidden="true" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
};
