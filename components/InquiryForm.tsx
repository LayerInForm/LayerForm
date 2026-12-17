import { useSpamProtection } from './SpamProtection';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { HoldToConfirm, ProgressButton, PulseConfirm, SquashSegment } from './interactions';
import { ArrowLeft, Buildings, CheckCircle, LinkSimple, Paperclip, UploadSimple, User, X } from '@phosphor-icons/react';

interface InquiryFormProps {
  /** Vorausgefüllter Produktname (optional) */
  initialProduct?: string;
  /** Vorausgefüllter Betreff / Text, z. B. "Anfrage: Giveaways für Unternehmen" */
  initialPersonalization?: string;
  onBack?: () => void;
  onPrivacy?: () => void;
  onSubmitted?: () => void;
}

const FILAMENTE = ['PLA', 'PETG', 'ASA', 'ABS', 'TPU'];
const FILAMENT_BESCHREIBUNG: Record<string, string> = {
  PLA: 'Für Deko, Anschauungsmodelle und Prototypen im Innenbereich. Steif und detailreich, für Wärme weniger geeignet.',
  PETG: 'Für funktionale Alltagsteile wie Halterungen und Gehäuse. Zäher als PLA und vielseitig einsetzbar.',
  ASA: 'Für Bauteile im Außenbereich. UV- und witterungsbeständig, zum Beispiel für Abdeckungen und Halterungen.',
  ABS: 'Für technische Gehäuse und funktionale Bauteile. Wärmebeständiger als PLA.',
  TPU: 'Für flexible Puffer, Schutzteile und Auflagen. Elastisch statt starr.',
};
const TOPICS = ['Automatisierung', 'IT-Service', 'Ersatzteil', 'Prototyp', 'Giveaways', 'Deko & Geschenke', 'Serienproduktion', 'CAD-Konstruktion', 'Sonstiges'];

type CustomerType = 'privat' | 'unternehmen';

/** Erlaubte Anhänge: 3D-Dateien, Bilder, Zeichnungen. Muss zu api/upload.ts passen. */
const DATEI_ENDUNGEN = ['stl', '3mf', 'step', 'stp', 'obj', 'jpg', 'jpeg', 'png', 'webp', 'heic', 'pdf', 'dxf', 'svg', 'zip'];
const MAX_DATEIEN = 10;
const MAX_MB = 50;
const groesse = (b: number) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

const inputCls =
  'w-full rounded-xl border border-white/[.12] bg-bg/70 px-4 py-3 text-[16px] text-fg placeholder:text-fg-subtle outline-none transition-[border-color,box-shadow] duration-200 focus:border-cyan focus:ring-4 focus:ring-cyan/15';

const Field: React.FC<{ label: string; optional?: boolean; error?: string; children: React.ReactNode; className?: string }> = ({
  label, optional, error, children, className = '',
}) => (
  <label className={`block ${className}`}>
    <span className="mb-1.5 flex items-baseline justify-between text-sm font-semibold text-fg">
      {label}
      {optional && <span className="text-xs font-normal text-fg-muted">optional</span>}
    </span>
    {children}
    {error && <span className="mt-1.5 block text-sm text-red-300">{error}</span>}
  </label>
);

export const InquiryForm: React.FC<InquiryFormProps> = ({ initialProduct, initialPersonalization, onBack, onPrivacy, onSubmitted }) => {
  const reduce = useReducedMotion();
  const spam = useSpamProtection();

  // Themen aus dem vorausgefüllten Text erkennen
  const preset = `${initialProduct ?? ''} ${initialPersonalization ?? ''}`;
  // Anfrage zu Automatisierung oder IT-Service: anderes Formular (kein Filament, Fokus auf Abläufe)
  const isIT = /automatisierung|it-service/i.test(preset);
  const presetType: CustomerType = isIT || /unternehmen|giveaway|serie/i.test(preset) ? 'unternehmen' : 'privat';
  const presetTopics = TOPICS.filter((t) => new RegExp(t.split(' ')[0], 'i').test(preset));

  const [type, setType] = useState<CustomerType>(presetType);
  const [topics] = useState<string[]>(presetTopics); // Thema nur noch aus vorausgefüllten Angeboten, keine Auswahl mehr
  const [form, setForm] = useState({
    vorname: '',
    nachname: '',
    filament: '',
    farbe: '',
    company: '',
    email: '',
    phone: '',
    street: '',
    zip: '',
    city: '',
    quantity: '',
    deadline: '',
    message: isIT ? '' : [initialProduct, initialPersonalization].filter(Boolean).join('\n'),
    links: '',
  });
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState('');
  const [drag, setDrag] = useState(false);
  const [progress, setProgress] = useState('');
  const [pct, setPct] = useState<number | null>(null);
  const uploaded = useRef<Map<File, { name: string; url: string; size: number }>>(new Map());
  const fileInput = useRef<HTMLInputElement>(null);

  const addFiles = (list: FileList | File[] | null) => {
    if (!list) return;
    const neu: File[] = []; const fehler: string[] = [];
    for (const f of Array.from(list)) {
      const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
      if (!DATEI_ENDUNGEN.includes(ext)) fehler.push(`${f.name}: Dateityp nicht unterstützt`);
      else if (f.size > MAX_MB * 1024 * 1024) fehler.push(`${f.name}: größer als ${MAX_MB} MB`);
      else neu.push(f);
    }
    setFiles((cur) => {
      const merged = [...cur, ...neu.filter((n) => !cur.some((c) => c.name === n.name && c.size === n.size))];
      if (merged.length > MAX_DATEIEN) fehler.push(`Höchstens ${MAX_DATEIEN} Dateien pro Anfrage`);
      return merged.slice(0, MAX_DATEIEN);
    });
    setFileError(fehler.join(' · '));
  };
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sent, setSent] = useState(false);
  const inquiry = useRef({ signature: '', id: '' });
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [sendError, setSendError] = useState('');
  const [hp, setHp] = useState(''); // Spamschutz (verstecktes Feld)

  useEffect(() => { window.scrollTo({ top: 0 }); }, []);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));


  // Vollständiger Anfrageinhalt für die Kundenverwaltung und Bestätigung.
  const text = useMemo(() => {
    const lines = [
      'Hallo LayerForm,',
      '',
      form.message.trim(),
      '',
      `Kunde: ${type === 'unternehmen' ? 'Unternehmen' : 'Privatkunde'}`,
      topics.length ? `Thema: ${topics.join(', ')}` : '',
      form.quantity ? `Stückzahl: ${form.quantity}` : '',
      form.deadline ? `Wunschtermin: ${form.deadline}` : '',
      isIT ? '' : `Filament: ${form.filament}`,
      !isIT && form.farbe.trim() ? `Farbe: ${form.farbe.trim()}` : '',
      form.links.trim() ? `Links: ${form.links.trim()}` : '',
      files.length ? `Dateien: ${files.map((f) => f.name).join(', ')}` : '',
      '',
      `Name: ${form.vorname.trim()} ${form.nachname.trim()}`,
      type === 'unternehmen' && form.company ? `Firma: ${form.company.trim()}` : '',
      form.email ? `E-Mail: ${form.email.trim()}` : '',
      form.phone ? `Telefon: ${form.phone.trim()}` : '',
      [form.street.trim(), [form.zip.trim(), form.city.trim()].filter(Boolean).join(' ')].filter(Boolean).length
        ? `Adresse: ${[form.street.trim(), [form.zip.trim(), form.city.trim()].filter(Boolean).join(' ')].filter(Boolean).join(', ')}`
        : '',
    ];
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }, [form, type, topics, files]);

  const validate = () => {
    const e: Record<string, string> = {};
    if (!form.vorname.trim()) e.vorname = 'Bitte geben Sie Ihren Vornamen an.';
    if (!form.nachname.trim()) e.nachname = 'Bitte geben Sie Ihren Nachnamen an.';
    if (form.message.trim().length < 10) e.message = 'Beschreiben Sie Ihr Projekt bitte in ein paar Worten.';
    if (!form.email.trim()) e.email = 'Bitte geben Sie Ihre E-Mail-Adresse an, damit wir Ihnen antworten können.';
    else if (form.email && !/^\S+@\S+\.\S+$/.test(form.email)) e.email = 'Diese E-Mail-Adresse sieht nicht vollständig aus.';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const subject = `Anfrage: ${topics[0] ?? 'Projekt'}${type === 'unternehmen' && form.company ? `, ${form.company}` : ''}`;

  // Direkt in HubSpot übermitteln. Der API-Versandweg bleibt für bestehende Retry-IDs unverändert.
  const transmit = async () => {
    const signature = JSON.stringify({ form, type, topics, files: files.map((f) => f.name + f.size) });
    if (inquiry.current.signature !== signature) inquiry.current = { signature, id: crypto.randomUUID() };
    // Dateien direkt in den Speicher laden (jede Datei nur einmal, auch bei erneutem Absenden)
    const dateien: { name: string; url: string; size: number }[] = [];
    let fehlgeschlagen = 0;
    if (files.length) {
      const { upload } = await import('@vercel/blob/client');
      const gesamt = files.reduce((n, f) => n + f.size, 0) || 1;
      let fertigBytes = 0;
      setPct(0);
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const fertig = uploaded.current.get(f);
        if (fertig) { dateien.push(fertig); fertigBytes += f.size; setPct((fertigBytes / gesamt) * 0.9); continue; }
        setProgress(`Datei ${i + 1} von ${files.length} wird hochgeladen …`);
        try {
          const safe = f.name.replace(/[^\w.\-]+/g, '_').slice(-120);
          const blob = await upload(`anfragen/${Date.now()}-${safe}`, f, {
            access: 'public', handleUploadUrl: '/api/upload',
            onUploadProgress: ({ loaded }) => setPct(((fertigBytes + loaded) / gesamt) * 0.9),
          });
          fertigBytes += f.size;
          const d = { name: f.name, url: blob.url, size: f.size };
          uploaded.current.set(f, d); dateien.push(d);
        } catch { fehlgeschlagen++; fertigBytes += f.size; }
      }
      setProgress('');
      setPct(0.92);
    }
    setChecking(true);
    let turnstileToken: string;
    try {
      turnstileToken = await spam.verify();
    } finally {
      setChecking(false);
    }
    const response = await fetch('/api/kontakt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ turnstileToken, requestId: inquiry.current.id, via: 'email', ...form, dateien, dateienFehlgeschlagen: fehlgeschlagen, name: `${form.vorname.trim()} ${form.nachname.trim()}`, type, topics, text, subject, website: hp }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof payload.error === 'string' ? payload.error : 'Übertragung fehlgeschlagen.');
    setPct(1);
    setFilesMissing(fehlgeschlagen);
  };
  const [filesMissing, setFilesMissing] = useState(0);

  const send = async () => {
    if (sending || !validate()) return;
    setSendError('');
    setSending(true);
    try {
      await transmit();
      setSent(true);
      onSubmitted?.();
    } catch (error) {
      setSendError(error instanceof Error ? error.message : 'Anfrage konnte nicht übertragen werden.');
    } finally {
      setSending(false);
    }
  };

  return (
    <section>
      <div className="mx-auto max-w-7xl px-5 pb-24 pt-8 md:px-8 md:pb-32">
        {onBack && (
          <button onClick={onBack} className="mb-8 inline-flex items-center gap-2 text-[15px] font-semibold text-fg-muted hover:text-fg">
            <ArrowLeft size={18} aria-hidden="true" /> Zur Startseite
          </button>
        )}

        <div className="mx-auto max-w-5xl">
          <div className="mb-8 md:mb-10">
            <h1 className="text-4xl font-semibold leading-[1.05] md:text-5xl">{isIT ? 'Erstgespräch anfragen' : 'Projekt anfragen'}</h1>
            <p className="mt-4 max-w-3xl text-lg leading-relaxed text-fg-muted">
              {isIT
                ? 'Beschreiben Sie kurz, welche Abläufe Sie Zeit kosten. Wir melden uns für ein kostenloses, unverbindliches Erstgespräch.'
                : 'Beschreiben Sie kurz, was Sie brauchen, und hängen Sie Fotos, Skizzen oder 3D-Dateien direkt an. Sie bekommen eine persönliche Rückmeldung mit Preis und Lieferzeit.'}
            </p>
          </div>

          {/* Formular */}
          <div className="rounded-panel border border-white/[.07] bg-surface p-6 md:p-12">
            <AnimatePresence mode="wait" initial={false}>
              {sent ? (
                <motion.div
                  key="done"
                  initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="py-10 text-center"
                >
                  <PulseConfirm pulseKey="ok" className="mx-auto grid w-fit rounded-full"><CheckCircle size={52} className="text-cyan" aria-hidden="true" /></PulseConfirm>
                  <h2 className="mt-6 text-3xl font-semibold">Anfrage eingegangen</h2>
                  <p className="mx-auto mt-3 max-w-md text-lg leading-relaxed text-fg-muted">
                    Vielen Dank! Ihre Anfrage ist bei uns eingegangen. Wir prüfen Ihre Angaben und melden uns persönlich bei Ihnen.
                  </p>
                  {filesMissing > 0 && (
                    <p className="mx-auto mt-4 max-w-md rounded-xl border border-amber-300/40 bg-amber-300/10 p-4 text-[15px] text-amber-100">
                      {filesMissing === 1 ? 'Eine Datei' : `${filesMissing} Dateien`} konnte{filesMissing === 1 ? '' : 'n'} nicht hochgeladen werden. Bitte senden Sie sie per E-Mail an info@layer-form.de nach.
                    </p>
                  )}
                </motion.div>
              ) : (
                <motion.form
                  key="form"
                  noValidate
                  aria-busy={sending}
                  onSubmit={(e) => { e.preventDefault(); void send(); }}
                  initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="space-y-6"
                >
                  {/* Kundentyp */}
                  <div>
                    <span className="mb-2 block text-sm font-semibold">Ich frage an als</span>
                    <SquashSegment
                      label="Ich frage an als"
                      value={type}
                      onChange={setType}
                      options={[
                        { value: 'privat', label: 'Privatkunde', icon: <User size={18} className="hidden shrink-0 min-[400px]:block" aria-hidden="true" /> },
                        { value: 'unternehmen', label: 'Unternehmen', icon: <Buildings size={18} className="hidden shrink-0 min-[400px]:block" aria-hidden="true" /> },
                      ]}
                    />
                  </div>

                  <Field label="Ihre Nachricht" error={errors.message}>
                    <textarea
                      aria-invalid={Boolean(errors.message)}
                      maxLength={5000}
                      required
                      rows={5}
                      value={form.message}
                      onChange={set('message')}
                      placeholder={isIT ? 'Welche Abläufe kosten Sie heute Zeit? Welche Programme nutzen Sie, z. B. Google Workspace, Microsoft 365, Lexware?' : 'Was soll gedruckt werden? Maße, Farbe, Einsatzzweck …'}
                      className={`${inputCls} resize-y`}
                    />
                  </Field>

                  {/* Anhänge: Dateien und Links */}
                  <div>
                    <span className="mb-1.5 flex items-baseline justify-between text-sm font-semibold text-fg">
                      Dateien und Links anhängen
                      <span className="text-xs font-normal text-fg-muted">optional</span>
                    </span>
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => fileInput.current?.click()}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.current?.click(); } }}
                      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
                      onDragLeave={() => setDrag(false)}
                      onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files); }}
                      className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-5 py-8 text-center transition ${
                        drag ? 'border-cyan bg-cyan/10' : 'border-white/15 bg-bg/40 hover:border-cyan/60 hover:bg-cyan/[.04]'
                      }`}
                    >
                      <UploadSimple size={30} className="text-cyan" aria-hidden="true" />
                      <span className="text-base font-semibold text-fg">Dateien hierher ziehen oder <span className="text-cyan underline underline-offset-4">auswählen</span></span>
                      <span className="text-sm text-fg-muted">STL, 3MF, STEP, OBJ, Fotos (JPG, PNG, HEIC), PDF, DXF oder ZIP · bis {MAX_MB} MB je Datei, max. {MAX_DATEIEN} Dateien</span>
                      <input
                        ref={fileInput}
                        type="file"
                        multiple
                        hidden
                        accept={DATEI_ENDUNGEN.map((e) => '.' + e).join(',') + ',image/*'}
                        onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }}
                      />
                    </div>
                    {fileError && <p className="mt-2 text-sm text-red-300">{fileError}</p>}
                    {files.length > 0 && (
                      <ul className="mt-3 space-y-2">
                        {files.map((f) => (
                          <motion.li key={f.name + f.size} initial={{ boxShadow: '0 0 0 3px rgba(0,229,255,.55)' }} animate={{ boxShadow: '0 0 0 0px rgba(0,229,255,0)' }} transition={{ duration: 0.8, ease: 'easeOut' }} className="flex items-center gap-3 rounded-xl border border-white/10 bg-bg/60 px-4 py-2.5 text-[15px]">
                            <Paperclip size={16} className="shrink-0 text-cyan" aria-hidden="true" />
                            <span className="min-w-0 flex-1 truncate">{f.name}</span>
                            <span className="shrink-0 text-sm text-fg-muted">{groesse(f.size)}</span>
                            <HoldToConfirm onConfirm={() => setFiles((cur) => cur.filter((c) => c !== f))} label={`${f.name} entfernen`} className="h-8 w-8 shrink-0 rounded-full text-fg-muted hover:bg-white/10 hover:text-fg">
                              <X size={16} aria-hidden="true" />
                            </HoldToConfirm>
                          </motion.li>
                        ))}
                      </ul>
                    )}
                    <label className="mt-3 block">
                      <span className="sr-only">Links zu Dateien oder Vorlagen</span>
                      <div className="relative">
                        <LinkSimple size={18} className="pointer-events-none absolute left-4 top-3.5 text-fg-muted" aria-hidden="true" />
                        <textarea
                          rows={2}
                          maxLength={2000}
                          value={form.links}
                          onChange={set('links')}
                          placeholder="Links, z. B. Printables, Thingiverse, MakerWorld, Google Drive oder WeTransfer (einer pro Zeile)"
                          className={`${inputCls} resize-y pl-11`}
                        />
                      </div>
                    </label>
                    <p className="mt-2 text-sm text-fg-muted">Ihre Dateien werden mit der Anfrage übertragen und nur zur Bearbeitung Ihres Projekts verwendet.</p>
                  </div>

                  {!isIT && (<>
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field label="Stückzahl" optional>
                      <input value={form.quantity} onChange={set('quantity')} inputMode="numeric" placeholder="z. B. 1 oder 250" className={inputCls} />
                    </Field>
                    <Field label="Wunschtermin" optional>
                      <input value={form.deadline} onChange={set('deadline')} placeholder="z. B. Mitte Oktober" className={inputCls} />
                    </Field>
                  </div>

                  {/* Filament und Farbe */}
                  <div>
                    <span className="mb-2 block text-sm font-semibold">Filament</span>
                    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Filament" aria-describedby="filament-beschreibung">
                      {FILAMENTE.map((f) => {
                        const on = form.filament === f;
                        return (
                          <button
                            key={f}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            onClick={() => setForm((x) => ({ ...x, filament: f }))}
                            className={`rounded-full border px-4 py-2 text-sm font-medium transition ${
                              on ? 'border-cyan bg-cyan/15 text-fg' : 'border-white/10 text-fg-muted hover:border-white/30 hover:text-fg'
                            }`}
                          >
                            {f}
                          </button>
                        );
                      })}
                    </div>
                    <p id="filament-beschreibung" aria-live="polite" className="mt-2 min-h-[3rem] text-sm font-normal leading-relaxed text-fg/80">
                      {FILAMENT_BESCHREIBUNG[form.filament] || 'Wählen Sie ein Material, um den typischen Einsatzzweck zu sehen.'}
                    </p>
                  </div>
                  <Field label="Farbe" optional>
                    <input value={form.farbe} onChange={set('farbe')} placeholder="z. B. Schwarz, Weiß oder RAL-Ton" className={inputCls} />
                  </Field>
                  </>)}

                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field label="Vorname" error={errors.vorname}>
                      <input aria-invalid={Boolean(errors.vorname)} maxLength={80} required value={form.vorname} onChange={set('vorname')} autoComplete="given-name" className={inputCls} />
                    </Field>
                    <Field label="Nachname" error={errors.nachname}>
                      <input aria-invalid={Boolean(errors.nachname)} maxLength={80} required value={form.nachname} onChange={set('nachname')} autoComplete="family-name" className={inputCls} />
                    </Field>
                    {type === 'unternehmen' ? (
                      <Field label="Firma" optional>
                        <input maxLength={160} value={form.company} onChange={set('company')} autoComplete="organization" className={inputCls} />
                      </Field>
                    ) : (
                      <Field label="Telefon" optional>
                        <input maxLength={60} value={form.phone} onChange={set('phone')} type="tel" autoComplete="tel" className={inputCls} />
                      </Field>
                    )}
                    <Field label="E-Mail" error={errors.email}>
                      <input aria-invalid={Boolean(errors.email)} maxLength={200} required value={form.email} onChange={set('email')} type="email" autoComplete="email" className={inputCls} />
                    </Field>
                    {type === 'unternehmen' && (
                      <Field label="Telefon" optional>
                        <input maxLength={60} value={form.phone} onChange={set('phone')} type="tel" autoComplete="tel" className={inputCls} />
                      </Field>
                    )}
                  </div>

                  {/* Adresse, optional */}
                  <fieldset>
                    <legend className="mb-1.5 flex w-full items-baseline justify-between text-sm font-semibold text-fg">
                      Adresse
                      <span className="text-xs font-normal text-fg-muted">optional, für Versand und Angebot</span>
                    </legend>
                    <div className="grid grid-cols-6 gap-3">
                      <input
                        value={form.street}
                        onChange={set('street')}
                        autoComplete="street-address"
                        placeholder="Straße und Hausnummer"
                        aria-label="Straße und Hausnummer"
                        className={`${inputCls} col-span-6`}
                      />
                      <input
                        maxLength={20}
                        value={form.zip}
                        onChange={set('zip')}
                        autoComplete="postal-code"
                        inputMode="numeric"
                        placeholder="PLZ"
                        aria-label="Postleitzahl"
                        className={`${inputCls} col-span-2`}
                      />
                      <input
                        value={form.city}
                        onChange={set('city')}
                        autoComplete="address-level2"
                        placeholder="Ort"
                        aria-label="Ort"
                        className={`${inputCls} col-span-4`}
                      />
                    </div>
                  </fieldset>

                  <p className="text-sm leading-relaxed text-fg-muted">
                    Wir verwenden Ihre Angaben zur Bearbeitung Ihrer Anfrage. Weitere Informationen finden Sie in unserer{' '}
                    <a href="/datenschutz" onClick={onPrivacy ? (event) => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) { event.preventDefault(); onPrivacy(); } } : undefined} className="font-semibold text-cyan underline">Datenschutzerklärung</a>.
                  </p>

                  <input
                    type="text"
                    name="website"
                    value={hp}
                    onChange={(e) => setHp(e.target.value)}
                    tabIndex={-1}
                    autoComplete="off"
                    aria-hidden="true"
                    className="absolute -left-[9999px] h-0 w-0 opacity-0"
                  />

                  <div className="border-t border-white/10 pt-6">
                    {Object.keys(errors).length > 0 && (
                      <div role="alert" className="mb-4 rounded-xl border border-red-400/40 bg-red-400/10 p-4 text-sm text-red-200">
                        Bitte prüfen Sie die markierten Pflichtfelder.
                      </div>
                    )}
                    {sendError && (
                      <div role="alert" className="mb-4 rounded-xl border border-red-400/40 bg-red-400/10 p-4 text-sm text-red-200">
                        <p>{sendError}</p>
                      </div>
                    )}
                    {spam.challenge}
                    <p role="status" className="sr-only">{checking ? 'Sicherheitsprüfung läuft.' : progress || (sending ? 'Ihre Anfrage wird übertragen.' : '')}</p>
                    <ProgressButton
                      busy={sending || checking}
                      disabled={sending}
                      progress={files.length ? pct : null}
                      label="Anfrage absenden"
                      busyLabel={checking ? 'Wird geprüft …' : progress ? progress : 'Wird gesendet …'}
                    />
                    <p className="mt-3 text-sm text-fg-muted">
                      Ihre Anfrage wird direkt an uns übermittelt. Bitte geben Sie Ihre E-Mail-Adresse für unsere Rückmeldung an.
                    </p>
                  </div>
                </motion.form>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </section>
  );
};
