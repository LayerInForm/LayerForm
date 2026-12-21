import React from 'react';
import { Reveal } from './effects';

interface AutomationProps {
  onInquiry: (topic?: string) => void;
}

/* Typische Abläufe, die kleine Unternehmen automatisieren */
const USE_CASES = [
  ['Anfragen und Leads', 'Anfragen aus Formularen und Postfächern erfassen, prüfen und ins CRM übernehmen, ohne doppelte Einträge.'],
  ['Angebote und Rechnungen', 'Angebote aus Vorlagen, Rechnungen direkt aus dem Auftrag, Zahlungserinnerungen ohne Nachfassen von Hand.'],
  ['KI im Arbeitsalltag', 'E-Mails vorsortieren, Antworten vorschlagen, Dokumente zusammenfassen. Mit klaren Regeln, wo es Zeit spart.'],
  ['Programme verbinden', 'Shop, CRM, Buchhaltung und Tabellen tauschen Daten selbst aus. Keine doppelte Eingabe mehr.'],
  ['Termine und Erinnerungen', 'Terminbuchung, Bestätigungen und Erinnerungen laufen von allein, auch die Bitte um eine Bewertung nach dem Auftrag.'],
  ['Auswertungen', 'Umsatz, offene Angebote und Anfragen auf einen Blick, statt jeden Monat neu zusammengesucht.'],
];

const STEPS = [
  ['Erstgespräch', '30 Minuten per Telefon oder Video. Sie erzählen, wo es hakt, ich zeige, was möglich ist.'],
  ['Prozess-Check', 'Ich nehme Ihre Abläufe auf und zeige, wo sich Automatisierung lohnt. Danach bekommen Sie ein klares Angebot.'],
  ['Umsetzung', 'Ich baue die Abläufe in Ihren Programmen, teste mit echten Fällen und passe an, bis alles sitzt.'],
  ['Übergabe', 'Kurze Einweisung und Dokumentation. Auf Wunsch kümmere ich mich weiter um Pflege und Erweiterungen.'],
];

const IT_SERVICES = [
  'Google Workspace und Microsoft 365 einrichten',
  'E-Mail-Postfächer, Domains und Zugänge',
  'Websites erstellen und pflegen',
  'Ein CRM einführen',
  'KI-Tools sicher im Team nutzen',
  'Ansprechpartner bei IT-Fragen',
];

export const Automation: React.FC<AutomationProps> = ({ onInquiry }) => (
  <section id="automatisierung" className="relative border-t border-black/[.08]">
    <div className="mx-auto max-w-7xl px-5 py-24 md:px-8 md:py-32">
      <Reveal>
        <h2 className="max-w-[22ch] text-[clamp(2rem,3.6vw,3rem)] leading-tight">
          Automatisierung und IT-Service für kleine Betriebe
        </h2>
        <p className="mt-5 max-w-[58ch] text-lg leading-relaxed text-fg-muted">
          Neben dem 3D-Druck richte ich für Selbstständige und kleine Unternehmen Abläufe ein, die sonst Zeit fressen.
          Mein eigenes Anfrage- und Auftragssystem läuft genau so: Eine Anfrage geht ein, wird geprüft, landet im CRM, der Kunde bekommt eine Bestätigung und ich eine Aufgabe.
        </p>
      </Reveal>

      {/* Einsatzbereiche als zweispaltige Liste, ohne Symbolkacheln */}
      <dl className="mt-14 grid gap-x-12 sm:grid-cols-2">
        {USE_CASES.map(([title, text], i) => (
          <Reveal key={title} delay={0.03 * (i % 2)}>
            <div className="border-t border-black/[.12] py-6">
              <dt className="text-lg font-semibold">{title}</dt>
              <dd className="mt-1.5 max-w-[48ch] leading-relaxed text-fg-muted">{text}</dd>
            </div>
          </Reveal>
        ))}
      </dl>

      <div className="mt-16 grid gap-12 lg:grid-cols-12 lg:gap-10">
        <Reveal className="lg:col-span-7">
          <h3 className="text-2xl">So arbeite ich</h3>
          <ol className="mt-6 grid gap-x-8 gap-y-7 sm:grid-cols-2">
            {STEPS.map(([title, text]) => (
              <li key={title}>
                <p className="font-semibold text-cyan">{title}</p>
                <p className="mt-1.5 leading-relaxed text-fg-muted">{text}</p>
              </li>
            ))}
          </ol>
        </Reveal>

        <Reveal delay={0.06} className="lg:col-span-5">
          <div className="h-full rounded-panel bg-surface-2 p-7 md:p-8">
            <h3 className="text-2xl">IT-Service</h3>
            <p className="mt-2 leading-relaxed text-fg-muted">Keine eigene IT-Abteilung? Ich kümmere mich um die Technik im Hintergrund.</p>
            <ul className="mt-5 space-y-2 text-[15px]">
              {IT_SERVICES.map((s) => <li key={s} className="border-b border-black/[.08] pb-2 last:border-0">{s}</li>)}
            </ul>
          </div>
        </Reveal>
      </div>

      <Reveal delay={0.04}>
        <div className="mt-14 flex flex-col gap-6 border-t border-black/[.12] pt-8 md:flex-row md:items-center md:justify-between">
          <p className="max-w-[60ch] text-[15px] leading-relaxed text-fg-muted">
            Ich arbeite mit Programmen, die Sie wahrscheinlich schon nutzen, etwa Google Workspace, Microsoft 365, Power Automate, n8n, Lexware sowie ChatGPT, Gemini und Claude.
          </p>
          <div className="shrink-0">
            <button onClick={() => onInquiry('Automatisierung')} className="btn-primary w-full md:w-auto">Erstgespräch vereinbaren</button>
            <p className="mt-2 text-sm text-fg-muted md:text-right">30 Minuten, kostenlos</p>
          </div>
        </div>
      </Reveal>
    </div>
  </section>
);
