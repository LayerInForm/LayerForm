import React from 'react';
import { ArrowUpRight } from '@phosphor-icons/react';
import { Reveal } from './effects';

interface CorporateServicesProps { onInquiryClick: () => void; }

/* Wie ein Leistungsverzeichnis: links die Leistung, daneben in einem Satz, was Sie bekommen. */
const SERVICES = [
  { title: '3D-Druck', description: 'Funktionsteile, Ersatzteile, Prototypen und Serien. Ich drucke in PLA, PETG, ASA, ABS oder TPU, je nachdem, was das Teil aushalten muss.', href: '/3d-druck', detail: 'Material, Größe, Stückzahl' },
  { title: 'CAD-Konstruktion', description: 'Aus einer bemaßten Skizze, einem Foto oder einem alten Teil zeichne ich ein 3D-Modell. Auf Wunsch bekommen Sie es als STEP-Datei.', href: '/cad-konstruktion', detail: 'Skizze, Foto oder Muster' },
  { title: 'Kleinserien und Werbeartikel', description: 'Kleine Stückzahlen, Gehäuse mit Ihrem Logo und Giveaways für Messen oder Kunden.', href: '/3d-druck', detail: 'Logo, Farbe, Stückzahl' },
];

export const CorporateServices: React.FC<CorporateServicesProps> = ({ onInquiryClick }) => (
  <section id="leistungen" className="relative">
    <div className="mx-auto max-w-7xl px-5 py-20 md:px-8 md:py-28">
      <Reveal>
        <h2 className="text-[clamp(2rem,3.6vw,3rem)] leading-tight">Was ich für Sie mache</h2>
        <p className="mt-4 max-w-[52ch] text-lg leading-relaxed text-fg-muted">Ein Ansprechpartner vom ersten Entwurf bis zum fertigen Teil.</p>
      </Reveal>
      <div className="mt-12">
        {SERVICES.map((s, i) => (
          <Reveal key={s.title} delay={i * 0.05}>
            <article className="group grid gap-3 border-t border-black/[.12] py-8 md:grid-cols-12 md:gap-8 md:py-10">
              <h3 className="text-2xl md:col-span-4 md:text-[1.75rem]">
                <a href={s.href} className="transition-colors hover:text-cyan">{s.title}</a>
              </h3>
              <p className="max-w-[52ch] leading-relaxed text-fg-muted md:col-span-5 md:text-[17px]">{s.description}</p>
              <div className="flex items-start justify-between gap-4 md:col-span-3 md:flex-col md:items-end">
                <span className="spec text-fg-subtle">{s.detail}</span>
                <a href={s.href} className="link-arrow text-[15px] text-cyan" aria-label={`Mehr zu ${s.title}`}>
                  Mehr dazu <ArrowUpRight size={16} aria-hidden="true" />
                </a>
              </div>
            </article>
          </Reveal>
        ))}
        <div className="border-t border-black/[.12] pt-8">
          <button onClick={onInquiryClick} className="link-arrow text-[15px]">Etwas anderes? Schreiben Sie mir <ArrowUpRight size={16} aria-hidden="true" /></button>
        </div>
      </div>
    </div>
  </section>
);
