import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'motion/react';

/**
 * Mikro-Interaktionen der Website:
 * Magnetic Button, Velocity Tilt, Hold to Confirm, Squash Toggle, Button to Progress, Skeleton Handoff.
 * Alle respektieren „Bewegung reduzieren“ und funktionieren ohne Maus (Tastatur, Touch).
 */

const feinerZeiger = () => typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

/* ---------- Magnetic Button: zieht sich leicht zum Mauszeiger ---------- */
export const Magnetic: React.FC<{ children: React.ReactElement; strength?: number; className?: string }> = ({ children, strength = 0.28, className }) => {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const x = useSpring(0, { stiffness: 260, damping: 18, mass: 0.6 });
  const y = useSpring(0, { stiffness: 260, damping: 18, mass: 0.6 });
  const innerX = useTransform(x, (v) => v * 0.35);
  const innerY = useTransform(y, (v) => v * 0.35);
  const onMove = (e: React.PointerEvent) => {
    if (reduce || e.pointerType !== 'mouse' || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    x.set((e.clientX - (r.left + r.width / 2)) * strength);
    y.set((e.clientY - (r.top + r.height / 2)) * strength);
  };
  const reset = () => { x.set(0); y.set(0); };
  return (
    <motion.span ref={ref} onPointerMove={onMove} onPointerLeave={reset} style={{ x, y, display: 'inline-flex' }} className={className}>
      <motion.span style={{ x: innerX, y: innerY, display: 'inline-flex', width: '100%' }}>{children}</motion.span>
    </motion.span>
  );
};

/* ---------- Velocity Tilt: Karte kippt in Richtung und Tempo der Mausbewegung ---------- */
export const VelocityTilt: React.FC<{ children: React.ReactNode; className?: string; max?: number }> = ({ children, className, max = 7 }) => {
  const reduce = useReducedMotion();
  const rotX = useSpring(0, { stiffness: 180, damping: 16 });
  const rotY = useSpring(0, { stiffness: 180, damping: 16 });
  const last = useRef<{ x: number; y: number; t: number } | null>(null);
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onMove = (e: React.PointerEvent) => {
    if (reduce || e.pointerType !== 'mouse') return;
    const now = performance.now();
    const p = last.current;
    last.current = { x: e.clientX, y: e.clientY, t: now };
    if (!p) return;
    const dt = Math.max(8, now - p.t);
    const vx = (e.clientX - p.x) / dt; // px pro ms
    const vy = (e.clientY - p.y) / dt;
    const clamp = (v: number) => Math.max(-max, Math.min(max, v));
    rotY.set(clamp(vx * 6));
    rotX.set(clamp(-vy * 6));
    clearTimeout(idle.current);
    idle.current = setTimeout(() => { rotX.set(0); rotY.set(0); }, 90);
  };
  const reset = () => { last.current = null; rotX.set(0); rotY.set(0); };
  useEffect(() => () => clearTimeout(idle.current), []);
  return (
    <motion.div onPointerMove={onMove} onPointerLeave={reset} style={{ rotateX: rotX, rotateY: rotY, transformPerspective: 900 }} className={className}>
      {children}
    </motion.div>
  );
};

/* ---------- Hold to Confirm: gedrückt halten, bis sich der Ring füllt ---------- */
export const HoldToConfirm: React.FC<{
  onConfirm: () => void; label: string; children: React.ReactNode; className?: string; ms?: number;
}> = ({ onConfirm, label, children, className, ms = 650 }) => {
  const reduce = useReducedMotion();
  const p = useMotionValue(0);
  const ctrl = useRef<ReturnType<typeof animate> | null>(null);
  const [holding, setHolding] = useState(false);
  const dash = useTransform(p, (v) => `${v * 69.1} 69.1`);
  const start = () => {
    setHolding(true);
    ctrl.current?.stop();
    ctrl.current = animate(p, 1, { duration: reduce ? 0.3 : ms / 1000, ease: 'linear', onComplete: () => { setHolding(false); p.set(0); onConfirm(); } });
  };
  const stop = () => {
    if (!holding) return;
    setHolding(false);
    ctrl.current?.stop();
    ctrl.current = animate(p, 0, { duration: 0.2, ease: 'easeOut' });
  };
  useEffect(() => () => ctrl.current?.stop(), []);
  return (
    <motion.button
      type="button"
      aria-label={`${label} (gedrückt halten)`}
      title="Gedrückt halten zum Bestätigen"
      onPointerDown={(e) => { e.preventDefault(); start(); }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); start(); } }}
      onKeyUp={(e) => { if (e.key === 'Enter' || e.key === ' ') stop(); }}
      onContextMenu={(e) => e.preventDefault()}
      animate={{ scale: holding && !reduce ? 0.9 : 1 }}
      transition={{ type: 'spring', stiffness: 400, damping: 22 }}
      className={`relative grid place-items-center ${className ?? ''}`}
    >
      <svg viewBox="0 0 24 24" className="pointer-events-none absolute inset-0 h-full w-full -rotate-90" aria-hidden="true">
        <motion.circle cx="12" cy="12" r="11" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" style={{ strokeDasharray: dash, opacity: holding ? 1 : 0 }} className="text-red-300" />
      </svg>
      {children}
    </motion.button>
  );
};

/* ---------- Squash Toggle: Daumen staucht sich beim Drücken und federt hinüber ---------- */
export function SquashSegment<T extends string>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: string; icon?: React.ReactNode }[]; onChange: (v: T) => void; label: string;
}) {
  const reduce = useReducedMotion();
  const [pressed, setPressed] = useState<T | null>(null);
  const idx = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div role="radiogroup" aria-label={label} className="relative grid rounded-xl border border-black/12 bg-bg/60 p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0,1fr))` }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        const n = (idx + (e.key === 'ArrowRight' ? 1 : -1) + options.length) % options.length;
        onChange(options[n].value);
        (e.currentTarget.querySelectorAll('[role=radio]')[n] as HTMLElement | undefined)?.focus();
      }}>
      <motion.span
        aria-hidden="true"
        className="absolute inset-y-1 rounded-[0.6rem] bg-cyan shadow-[0_4px_16px_rgba(10,124,149,.25)]"
        style={{ width: `calc((100% - 0.5rem) / ${options.length})`, left: '0.25rem', originX: 0.5 }}
        animate={{ x: `${idx * 100}%`, scaleX: pressed && !reduce ? 1.08 : 1, scaleY: pressed && !reduce ? 0.86 : 1 }}
        transition={reduce ? { duration: 0 } : { x: { type: 'spring', stiffness: 520, damping: 30, mass: 0.8 }, scaleX: { type: 'spring', stiffness: 700, damping: 18 }, scaleY: { type: 'spring', stiffness: 700, damping: 18 } }}
      />
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1}
            onPointerDown={() => setPressed(o.value)} onPointerUp={() => setPressed(null)} onPointerLeave={() => setPressed(null)}
            onClick={() => onChange(o.value)}
            className={`relative z-10 flex min-h-11 items-center justify-center gap-2 rounded-[0.6rem] px-3 text-[15px] font-semibold transition-colors duration-200 ${on ? 'text-ink' : 'text-fg-muted hover:text-fg'}`}>
            {o.icon}{o.label}
          </button>
        );
      })}
    </div>
  );
}

/* ---------- Button to Progress: Knopf wird zur Fortschrittsanzeige ---------- */
export const ProgressButton: React.FC<{
  busy: boolean; progress: number | null; label: string; busyLabel: string; disabled?: boolean; className?: string;
}> = ({ busy, progress, label, busyLabel, disabled, className }) => {
  const reduce = useReducedMotion();
  const pct = progress == null ? null : Math.max(0, Math.min(1, progress));
  return (
    <motion.button
      type="submit"
      disabled={disabled}
      aria-busy={busy}
      layout={!reduce}
      transition={{ type: 'spring', stiffness: 380, damping: 32 }}
      className={`btn-primary relative w-full overflow-hidden disabled:!opacity-100 ${busy ? '!bg-surface !text-fg ring-1 ring-cyan/40' : ''} ${className ?? ''}`}
    >
      {busy && (
        <motion.span
          aria-hidden="true"
          className="absolute inset-y-0 left-0 bg-cyan/25"
          initial={{ width: '0%' }}
          animate={pct == null ? { width: ['0%', '70%'] } : { width: `${Math.round(pct * 100)}%` }}
          transition={pct == null ? { duration: 6, ease: [0.1, 0.6, 0.2, 1] } : { type: 'spring', stiffness: 120, damping: 24 }}
        />
      )}
      <span className="relative flex items-center gap-3">
        {busy && <span className="h-4 w-4 animate-spin rounded-full border-2 border-cyan/30 border-t-cyan" aria-hidden="true" />}
        {busy ? busyLabel : label}
        {busy && pct != null && <span className="tabular-nums text-fg-muted">{Math.round(pct * 100)} %</span>}
      </span>
    </motion.button>
  );
};

/* ---------- Skeleton Handoff: Platzhalter schimmert, bis das Bild da ist, dann weiche Übergabe ---------- */
export const SkeletonImage: React.FC<React.ImgHTMLAttributes<HTMLImageElement>> = ({ className, onLoad, ...props }) => {
  const reduce = useReducedMotion();
  const [loaded, setLoaded] = useState(false);
  const ref = useCallback((img: HTMLImageElement | null) => { if (img?.complete && img.naturalWidth) setLoaded(true); }, []);
  return (
    <>
      <span aria-hidden="true" className={`skeleton absolute inset-0 transition-opacity duration-500 ${loaded ? 'opacity-0' : 'opacity-100'}`} />
      <img
        ref={ref}
        {...props}
        onLoad={(e) => { setLoaded(true); onLoad?.(e); }}
        className={`${className ?? ''} transition-[opacity,filter,transform] duration-700 ease-out ${loaded || reduce ? 'opacity-100 blur-0' : 'opacity-0 blur-md'}`}
      />
    </>
  );
};

/* ---------- Crossfade Icons mit Blur: Symbolwechsel ohne harten Sprung ---------- */
export const IconSwap: React.FC<{ swapKey: string; children: React.ReactNode }> = ({ swapKey, children }) => {
  const reduce = useReducedMotion();
  return (
    <span className="relative grid place-items-center">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={swapKey}
          className="grid place-items-center"
          initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.5, filter: 'blur(6px)' }}
          animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.5, filter: 'blur(6px)' }}
          transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
};

/* ---------- Pulse to Confirm: kurzer Ring-Puls als Bestätigung ---------- */
export const PulseConfirm: React.FC<{ pulseKey: string | number; children: React.ReactNode; className?: string; color?: string }> = ({ pulseKey, children, className, color = 'rgba(10,124,149,.55)' }) => {
  const reduce = useReducedMotion();
  return (
    <span className={`relative ${className ?? 'inline-grid'}`}>
      {!reduce && (
        <AnimatePresence>
          <motion.span
            key={pulseKey}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[inherit]"
            style={{ boxShadow: `0 0 0 2px ${color}`, borderRadius: 'inherit' }}
            initial={{ opacity: 0.9, scale: 1 }}
            animate={{ opacity: 0, scale: 1.25 }}
            transition={{ duration: 0.7, ease: 'easeOut' }}
          />
        </AnimatePresence>
      )}
      {children}
    </span>
  );
};

/* ---------- Reveal with Mask: Inhalt wird beim Scrollen von unten freigelegt ---------- */
export const MaskReveal: React.FC<{ children: React.ReactNode; className?: string; delay?: number }> = ({ children, className, delay = 0 }) => {
  const reduce = useReducedMotion();
  if (reduce) return <div className={className}>{children}</div>;
  return (
    <motion.div
      className={className}
      initial={{ clipPath: 'inset(0% 0% 100% 0% round 1.25rem)' }}
      whileInView={{ clipPath: 'inset(0% 0% 0% 0% round 0rem)' }}
      viewport={{ once: true, margin: '0px 0px -10% 0px' }}
      transition={{ duration: 0.9, delay, ease: [0.77, 0, 0.175, 1] }}
    >
      {children}
    </motion.div>
  );
};
