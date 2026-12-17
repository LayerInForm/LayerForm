import React from 'react';
import { SkeletonImage } from './interactions';
import { ArrowUpRight } from '@phosphor-icons/react';
import { Reveal } from './effects';

interface CorporateServicesProps { onInquiryClick: () => void; }

const SERVICES = [
  { number: '01', title: '3D-Druck', description: 'Funktionsteile, Ersatzteile, Prototypen und Serien. Ich drucke in PLA, PETG, ASA, ABS oder TPU, je nachdem, was das Teil aushalten muss.', image: '/projects/kraemer-gehaeuse.webp', alt: '3D-gedruckte Gehäuse in Serie' },
  { number: '02', title: 'CAD & Entwicklung', description: 'Aus einer bemaßten Skizze, einem Foto oder einem alten Teil zeichne ich ein 3D-Modell. Sie bekommen es auf Wunsch auch als STEP-Datei.', image: '/projects/cad-aussen.webp', alt: 'CAD-Konstruktion eines Bauteils' },
  { number: '03', title: 'Kleinserien & Werbeartikel', description: 'Kleine Stückzahlen, Gehäuse mit Ihrem Logo und Giveaways für Messen oder Kunden.', image: '/projects/oktopus-anhaenger.webp', alt: '3D-gedruckte Schlüsselanhänger in Kleinserie' },
];

export const CorporateServices: React.FC<CorporateServicesProps> = ({ onInquiryClick }) => (
  <section id="leistungen" className="relative border-y border-black/[.07] bg-surface">
    <div className="mx-auto max-w-7xl px-5 py-20 md:px-8 md:py-24">
      <Reveal>
        <div className="flex flex-wrap items-end justify-between gap-6 border-b border-black/[.1] pb-8">
          <h2 className="text-[clamp(2rem,3.6vw,3rem)] font-semibold leading-tight tracking-[-.02em]">Was ich für Sie mache</h2>
          <p className="max-w-[40ch] text-fg-muted">Sie haben einen Ansprechpartner, vom ersten Entwurf bis zum fertigen Teil.</p>
        </div>
      </Reveal>
      <div className="divide-y divide-black/10">
        {SERVICES.map((s) => (
          <Reveal key={s.number}>
            <article className="group grid items-center gap-7 py-9 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:gap-10 md:py-12">
              
              <div>
                <h3 className="text-2xl font-semibold tracking-[-.015em] md:text-3xl">{s.title}</h3>
                <p className="mt-5 max-w-[42ch] text-base leading-relaxed text-fg-muted md:text-lg">{s.description}</p>
                <button onClick={onInquiryClick} className="link-arrow mt-6 text-[15px] text-cyan">Dazu anfragen <ArrowUpRight size={17} aria-hidden="true" /></button>
              </div>
              <div className="relative aspect-[16/10] overflow-hidden rounded-xl bg-surface">
                <SkeletonImage src={s.image} alt={s.alt} width={1200} height={750} loading="lazy" className="relative h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.04]" />
              </div>
            </article>
          </Reveal>
        ))}
      </div>
    </div>
  </section>
);
