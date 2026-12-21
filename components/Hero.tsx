import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowRight, WhatsappLogo } from '@phosphor-icons/react';
import { EASE_OUT } from './effects';

interface HeroProps {
  onInquiryClick: () => void;
  onCalculatorClick?: () => void; // fehlt, wenn der Preisrechner ausgeschaltet ist
}

const WHATSAPP_URL = 'https://wa.me/4917685922649';

const FAKTEN = [
  ['Material', 'PLA, PETG, ASA, ABS, TPU'],
  ['Stückzahl', 'Einzelteil bis Kleinserie'],
  ['Dateien', 'STL, STEP, 3MF oder ein Foto'],
  ['Übergabe', 'Abholung in Bargteheide oder Versand'],
];

export const Hero: React.FC<HeroProps> = ({ onInquiryClick, onCalculatorClick }) => {
  const reduce = useReducedMotion();
  const ein = (d: number) => (reduce ? {} : { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.6, delay: d, ease: EASE_OUT } });
  return (
    <section className="border-b border-black/[.08]">
      <div className="mx-auto max-w-7xl px-5 pb-12 pt-28 md:px-8 md:pb-16 md:pt-32">
        <div className="grid items-center gap-12 lg:grid-cols-12 lg:gap-10">
          <div className="lg:col-span-6">
            <motion.h1 {...ein(0.05)} className="max-w-[16ch] text-[clamp(2.4rem,4.3vw,3.7rem)] leading-[1.04] [hyphens:manual]">
              3D-Druck und CAD-Konstruktion aus Bargteheide
            </motion.h1>
            <motion.p {...ein(0.1)} className="mt-6 max-w-[42ch] text-lg leading-relaxed text-fg-muted">
              Ich bin Benjamin Ridel und fertige Ersatzteile, Prototypen und Kleinserien für Privatkunden und Firmen. Ein Foto oder eine Skizze genügt.
            </motion.p>
            <motion.div {...ein(0.15)} className="mt-8 flex flex-wrap items-center gap-3">
              <button onClick={onInquiryClick} className="btn-primary">
                Anfrage stellen <ArrowRight size={16} weight="bold" aria-hidden="true" />
              </button>
              <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer" className="btn-ghost">
                <WhatsappLogo size={18} aria-hidden="true" /> WhatsApp
              </a>
              {onCalculatorClick && <button onClick={onCalculatorClick} className="link-arrow ml-1 text-[15px]">Preis selbst berechnen</button>}
            </motion.div>
          </div>

          {/* Zwei echte Arbeiten, leicht versetzt übereinander */}
          <div className="relative lg:col-span-6">
            <motion.figure
              initial={reduce ? false : { opacity: 0, scale: 0.985 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.8, ease: EASE_OUT }}
              className="ml-auto w-full sm:w-[88%]"
            >
              <div className="aspect-[4/3] overflow-hidden rounded-media bg-surface-2">
                <img src="/projects/kraemer-gehaeuse.webp" alt="Gehäuse-Serie mit eingeprägtem Firmenlogo, frisch vom Drucker" width={1600} height={1200} fetchPriority="high" className="h-full w-full object-cover" />
              </div>
              <figcaption className="mt-2 text-right text-sm text-fg-subtle">Gehäuse-Serie für einen Firmenkunden</figcaption>
            </motion.figure>
            <motion.figure
              initial={reduce ? false : { opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.8, delay: 0.25, ease: EASE_OUT }}
              className="absolute -bottom-6 left-0 hidden w-[38%] sm:block"
            >
              <div className="aspect-[4/5] overflow-hidden rounded-media border-[5px] border-bg bg-surface-2 shadow-[0_24px_48px_-24px_rgba(22,26,29,.45)]">
                <img src="/projects/stativ-adapter.webp" alt="Stativ-Adapter für ein Messgerät" width={1200} height={900} loading="eager" className="h-full w-full object-cover" />
              </div>
            </motion.figure>
          </div>
        </div>

        <dl className="mt-16 grid gap-x-8 gap-y-5 border-t border-black/[.1] pt-6 sm:grid-cols-2 lg:mt-20 lg:grid-cols-4">
          {FAKTEN.map(([k, v]) => (
            <div key={k}>
              <dt className="spec text-fg-subtle">{k}</dt>
              <dd className="mt-1 text-[15px] font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
};
