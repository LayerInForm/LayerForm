import React from 'react';
import { Magnetic } from './interactions';
import { ArrowRight, Star, WhatsappLogo } from '@phosphor-icons/react';
import { formatRating, REVIEW_COUNT } from './Reviews';

interface HeroProps {
  onInquiryClick: () => void;
  onCalculatorClick?: () => void; // fehlt, wenn der Preisrechner ausgeschaltet ist
}

/** Porträt von Benjamin. Sobald die Datei existiert (z. B. public/benjamin.webp), hier den Pfad eintragen. */
const PORTRAIT_SRC: string | null = null;
const WHATSAPP_URL = 'https://wa.me/4917685922649';

const FAKTEN = [
  ['Material', 'PLA, PETG, ASA, ABS, TPU'],
  ['Stückzahl', 'vom Einzelteil bis zur Kleinserie'],
  ['Dateien', 'STL, STEP, 3MF oder einfach ein Foto'],
  ['Übergabe', 'Abholung in Bargteheide oder Versand'],
];

export const Hero: React.FC<HeroProps> = ({ onInquiryClick, onCalculatorClick }) => (
  <section className="border-b border-black/[.08]">
    <div className="mx-auto max-w-7xl px-5 pb-14 pt-28 md:px-8 md:pb-20 md:pt-36">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,0.65fr)] lg:gap-16">
        <div>
          <p className="text-[15px] text-fg-muted">LayerForm · Werkstatt in Bargteheide</p>
          <h1 className="mt-4 max-w-[18ch] text-[clamp(2.4rem,5.2vw,4.25rem)] font-semibold leading-[1.06] tracking-[-.025em]">
            3D-Druck und Konstruktion für Ersatzteile, Prototypen und Kleinserien
          </h1>
          <p className="mt-6 max-w-[56ch] text-lg leading-relaxed text-fg-muted">
            Ich bin Benjamin Ridel. In meiner Werkstatt in Bargteheide konstruiere und drucke ich Teile für Privatkunden und Firmen.
            Wenn es noch kein 3D-Modell gibt, zeichne ich es. Schicken Sie mir ein Foto, eine Skizze oder eine Datei, und Sie bekommen
            von mir persönlich einen Preis und eine Lieferzeit.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Magnetic>
              <button onClick={onInquiryClick} className="btn-primary">
                Anfrage stellen <ArrowRight size={16} weight="bold" aria-hidden="true" />
              </button>
            </Magnetic>
            <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer" className="btn-ghost">
              <WhatsappLogo size={18} aria-hidden="true" /> Per WhatsApp schreiben
            </a>
            {onCalculatorClick && <button onClick={onCalculatorClick} className="link-arrow ml-1 text-[15px]">Preis selbst berechnen</button>}
          </div>
          <p className="mt-6 flex items-center gap-2 text-sm text-fg-muted">
            <span className="flex text-[#E3A008]" aria-hidden="true">{Array.from({ length: 5 }).map((_, i) => <Star key={i} size={14} weight="fill" />)}</span>
            <span>{formatRating()} bei Google aus {REVIEW_COUNT} Bewertungen</span>
          </p>
        </div>

        <figure className="lg:pt-2">
          <div className="relative aspect-[4/5] overflow-hidden rounded-media bg-surface-2">
            {PORTRAIT_SRC ? (
              <img src={PORTRAIT_SRC} alt="Benjamin Ridel in seiner Werkstatt" width={800} height={1000} fetchPriority="high" className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-fg-subtle">
                <span className="grid h-24 w-24 place-items-center rounded-full bg-bg text-3xl font-semibold text-fg-muted">BR</span>
                <span className="text-sm">Foto folgt</span>
              </div>
            )}
          </div>
          <figcaption className="mt-3 text-sm text-fg-muted">Benjamin Ridel, Inhaber von LayerForm</figcaption>
        </figure>
      </div>

      <div className="mt-14 grid gap-4 sm:grid-cols-3 md:mt-16">
        {[
          ['/projects/designlampe.webp', 'Leuchte mit Wellenstruktur'],
          ['/projects/stativ-adapter.webp', 'Stativ-Adapter für ein Messgerät'],
          ['/projects/kraemer-gehaeuse.webp', 'Gehäuse-Serie mit eingeprägtem Firmenlogo'],
        ].map(([src, text], i) => (
          <figure key={src}>
            <div className="aspect-[4/3] overflow-hidden rounded-media bg-surface-2">
              <img src={src} alt={text} width={1200} height={900} loading={i === 0 ? 'eager' : 'lazy'} className="h-full w-full object-cover" />
            </div>
            <figcaption className="mt-2 text-sm text-fg-muted">{text}</figcaption>
          </figure>
        ))}
      </div>

      <dl className="mt-12 grid gap-x-8 gap-y-5 border-t border-black/[.08] pt-8 sm:grid-cols-2 lg:grid-cols-4">
        {FAKTEN.map(([k, v]) => (
          <div key={k}>
            <dt className="text-sm text-fg-subtle">{k}</dt>
            <dd className="mt-1 text-[15px] font-medium">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  </section>
);
