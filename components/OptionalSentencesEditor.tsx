'use client';

import { useId, useState } from 'react';
import OptionalSentenceList from './OptionalSentenceList';
import {
  optionalSentenceInfos,
  type OptionalSentence,
  type OptionalSentenceVariant,
} from '@/lib/templateOptionalSentences';

/**
 * Editor für die optionalen Sätze einer Vorlage (Checklisten-Konzept).
 *
 * Jeder Eintrag ist ein **Schlagwort** mit dem Satz, der beim Ansagen
 * eingesetzt wird. Über „Varianten“ bekommt derselbe Punkt weitere
 * Sprechweisen mit eigenem Wortlaut – typisch für Verneinungen:
 *
 *     Schlagwort: „Allergien“        Satz: „Allergien sind bekannt.“
 *     Variante:   „keine Allergien“  Satz: „Allergien werden verneint.“
 *
 * **Verneinung.** Eine Variante kann mit der Checkbox „Verneinung“ markiert
 * werden („kein Trauma“). Nur diese Markierung lässt die Liste `(kein) Trauma`
 * zeigen und beim Ansagen ✗ statt ✓ setzen – es wird nichts geraten. Der Satz
 * darf dabei leer bleiben: dann ist die Verneinung eine reine Markierung.
 *
 * Die Reihenfolge der Einträge bestimmt später die Reihenfolge der Sätze im
 * Befund. Leere Einträge werden beim Speichern verworfen
 * (`sanitizeOptionalSentences`) – die Eingabe darf also währenddessen leer sein.
 *
 * Platzbedarf: Der Bereich hat eine feste Höhenobergrenze und scrollt intern,
 * damit viele Einträge den Rest des Formulars (Textfeld, Speichern-Knopf) nicht
 * nach unten schieben. Zusätzlich lässt sich der Bereich ein-/ausklappen.
 *
 * **Vorschau.** Unten steht dieselbe Liste, die beim Diktieren auf der
 * Baustein-Karte erscheint (`OptionalSentenceList`) – so sieht der Autor schon
 * beim Schreiben, was der Arzt später ansagen kann.
 */
interface OptionalSentencesEditorProps {
  value: OptionalSentence[];
  onChange: (value: OptionalSentence[]) => void;
  disabled?: boolean;
  /** Beschriftung über der Liste (z. B. um den Kontext der Ansicht zu zeigen). */
  label?: string;
  /**
   * Höhenobergrenze der Liste (Tailwind-Klassen). Standardmäßig ca. 20 rem bzw.
   * 40 % der Fensterhöhe – je nach Platzbedarf der Ansicht anpassbar.
   */
  maxHeightClass?: string;
  /**
   * Sagt, ob der Vorlagentext schon einen Marker mit diesem Namen enthält.
   * Damit meldet der Editor einen Abschnitt, den es im Text nicht (mehr) gibt –
   * statt den Satz stillschweigend ans Ende zu setzen (ADR 0003).
   */
  sectionExists?: (name: string) => boolean;
  /**
   * Namen der Abschnitte in der Reihenfolge des Vorlagentexts. Füllt das
   * Auswahlfeld und die Vorschlagsliste (`datalist`).
   *
   * Als Funktion, nicht als Array: Der Abschnittsname steht in der **Zeile**,
   * die dieses Feld enthält. Die Suche über den ganzen Dialog könnte bei
   * mehreren Dialogen oder in anderen Reitern die falsche Zeile finden.
   */
  getSectionOptions?: () => string[];
}

/** Ersetzt einen Eintrag unveränderlich. */
function patchEntry(
  list: OptionalSentence[],
  index: number,
  patch: Partial<OptionalSentence>,
): OptionalSentence[] {
  return list.map((entry, i) => (i === index ? { ...entry, ...patch } : entry));
}

export default function OptionalSentencesEditor({
  value,
  onChange,
  disabled = false,
  label = 'Optionale Sätze (Schlagwörter)',
  maxHeightClass = 'max-h-[min(20rem,40vh)]',
  sectionExists,
  getSectionOptions,
}: OptionalSentencesEditorProps) {
  const bodyId = useId();
  const sectionListId = useId();
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [open, setOpen] = useState(true);
  /**
   * Die Abschnitte des Vorlagentexts, einmal beim Öffnen gelesen.
   *
   * Bewusst **nicht** bei jeder Textänderung neu gelesen: Solange der Autor
   * tippt, ist eine Zeile mal ein Marker und mal nicht („Anamnes“ → „Anamnese:“),
   * und das Auswahlfeld würde unter der Hand flackern. Ein Klick auf „Aktualisieren“
   * liest neu — das passiert genau dann, wenn der Autor selbst einen Marker
   * hinzugefügt hat.
   */
  const [sectionList, setSectionList] = useState<string[]>(() => getSectionOptions?.() ?? []);

  const toggleVariants = (index: number) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const addEntry = () => {
    // Ein neuer Eintrag darf nicht im eingeklappten Zustand verschwinden.
    setOpen(true);
    onChange([...value, { keyword: '', sentence: '' }]);
  };

  const removeEntry = (index: number) => {
    onChange(value.filter((_, i) => i !== index));
    setExpanded((current) => {
      const next = new Set<number>();
      current.forEach((i) => {
        if (i < index) next.add(i);
        else if (i > index) next.add(i - 1);
      });
      return next;
    });
  };

  const patchVariant = (index: number, variantIndex: number, patch: Partial<OptionalSentenceVariant>) => {
    const entry = value[index];
    const variants = (entry.variants ?? []).map((variant, i) =>
      i === variantIndex ? { ...variant, ...patch } : variant,
    );
    onChange(patchEntry(value, index, { variants }));
  };

  const addVariant = (index: number) => {
    const entry = value[index];
    onChange(patchEntry(value, index, { variants: [...(entry.variants ?? []), { match: '', sentence: '' }] }));
    setExpanded((current) => new Set(current).add(index));
  };

  const removeVariant = (index: number, variantIndex: number) => {
    const entry = value[index];
    const variants = (entry.variants ?? []).filter((_, i) => i !== variantIndex);
    // Ein leeres Varianten-Array wird nicht gespeichert (siehe Sanitizer).
    onChange(patchEntry(value, index, variants.length > 0 ? { variants } : { variants: undefined }));
  };

  /**
   * Setzt die Verneinungs-Markierung einer Variante. Je Eintrag trägt **höchstens
   * eine** Variante die Markierung: Eine neue nimmt sie den anderen weg. Damit
   * zeigt der Editor schon vor dem Speichern dasselbe Bild wie der Sanitizer
   * (der eine zweite Markierung ohnehin verwerfen würde).
   */
  const setNegation = (index: number, variantIndex: number, on: boolean) => {
    const entry = value[index];
    const variants = (entry.variants ?? []).map((variant, i) => {
      if (i === variantIndex) return { ...variant, negated: on ? true : undefined };
      return on ? { ...variant, negated: undefined } : variant;
    });
    onChange(patchEntry(value, index, { variants }));
  };

  // Ohne Auswahl: alle Kästchen offen. Die Vorschau zeigt damit genau das, was
  // der Arzt beim Ansagen vorfindet – nur noch ohne Häkchen.
  const preview = optionalSentenceInfos(value);

  return (
    <div
      className={`flex min-h-[3.5rem] min-w-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-900/40 ${maxHeightClass}`}
    >
      {/* Kopfzeile bleibt stehen; bei vielen Einträgen scrollt nur die Liste. */}
      <div className="flex shrink-0 items-center gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          aria-expanded={open}
          aria-controls={bodyId}
          title={open ? 'Bereich einklappen' : 'Bereich ausklappen'}
        >
          <span className="w-3 shrink-0 text-xs text-gray-400 dark:text-gray-500">
            {open ? '▾' : '▸'}
          </span>
          <span className="truncate text-sm font-medium text-gray-700 dark:text-gray-300">
            {label}
          </span>
          {value.length > 0 && (
            <span className="shrink-0 rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] font-medium text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">
              {value.length}
            </span>
          )}
        </button>
        {getSectionOptions && (
          <button
            type="button"
            className="btn btn-secondary shrink-0 text-xs"
            onClick={() => setSectionList(getSectionOptions())}
            title="Abschnitte aus dem Vorlagentext neu einlesen (nachdem du einen Marker hinzugefügt hast)"
          >
            ↻ Abschnitte
          </button>
        )}
        <button
          type="button"
          className="btn btn-secondary shrink-0 text-xs"
          onClick={addEntry}
          disabled={disabled}
        >
          + Schlagwort
        </button>
      </div>

      {open && (
        <div
          id={bodyId}
          className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto border-t border-gray-200 p-3 dark:border-gray-700"
        >
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Ansage-Beispiel: „Vorlage Anamnese“ … „Trauma“ … „Belastungsschmerz“ … „fertig“.
            Eine <strong>Briefvorlage</strong> ruft man mit „Briefvorlage …“ auf — beide Wörter
            funktionieren. Die Sätze kommen ans Ende **ihres Abschnitts** — ohne Abschnitt ans
            Ende der Vorlage. In dieser Reihenfolge.
          </p>

          {value.map((entry, index) => {
            const variants = entry.variants ?? [];
            const isExpanded = expanded.has(index);
            return (
              <div
                key={index}
                className="flex flex-col gap-2 rounded-md border border-gray-200 bg-white p-2 dark:border-gray-700 dark:bg-gray-800"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-4 shrink-0 text-center text-xs font-medium text-gray-400 dark:text-gray-500">
                    {index + 1}.
                  </span>
                  <input
                    type="text"
                    className="input min-w-[7rem] flex-1 text-sm"
                    placeholder="Schlagwort, z. B. Trauma"
                    value={entry.keyword}
                    onChange={(event) => onChange(patchEntry(value, index, { keyword: event.target.value }))}
                    disabled={disabled}
                    aria-label={`Schlagwort ${index + 1}`}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary shrink-0 text-xs"
                    onClick={() => toggleVariants(index)}
                    disabled={disabled}
                    aria-expanded={isExpanded}
                    title="Weitere Sprechweisen (z. B. Verneinungen) mit eigenem Satz"
                  >
                    {isExpanded ? '▾' : '▸'} Varianten{variants.length > 0 ? ` (${variants.length})` : ''}
                  </button>
                  <button
                    type="button"
                    className="shrink-0 rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
                    onClick={() => removeEntry(index)}
                    disabled={disabled}
                    title="Eintrag entfernen"
                    aria-label={`Eintrag ${index + 1} entfernen`}
                  >
                    ✕
                  </button>
                </div>

                <textarea
                  className="textarea w-full min-h-[52px] text-sm"
                  placeholder="Satz, z. B. Der Patient berichtet über ein vorausgegangenes Trauma."
                  value={entry.sentence}
                  onChange={(event) => onChange(patchEntry(value, index, { sentence: event.target.value }))}
                  disabled={disabled}
                  aria-label={`Satz zu ${entry.keyword || `Eintrag ${index + 1}`}`}
                />

                {/* Abschnitt nur anbieten, wenn der Aufrufer die Marker kennt —
                    sonst wäre jede Zeile um ein nutzloses Feld länger. */}
                {getSectionOptions && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500">
                      Abschnitt
                    </span>
                    <input
                      type="text"
                      list={sectionListId}
                      className="input min-w-[8rem] flex-1 text-sm"
                      placeholder="ohne Abschnitt → ans Ende der Vorlage"
                      value={entry.section ?? ''}
                      onChange={(event) =>
                        onChange(patchEntry(value, index, { section: event.target.value || undefined }))
                      }
                      disabled={disabled}
                      aria-label={`Abschnitt für ${entry.keyword || `Eintrag ${index + 1}`}`}
                    />
                    {entry.section && sectionExists && !sectionExists(entry.section) && (
                      <span
                        className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                        title="Im Vorlagentext gibt es keine Zeile mit diesem Namen. Der Satz kommt ans Ende der Vorlage."
                      >
                        Abschnitt fehlt
                      </span>
                    )}
                  </div>
                )}

                {isExpanded && (
                  <div className="flex flex-col gap-2 rounded border border-dashed border-gray-300 p-2 dark:border-gray-600">
                    {variants.map((variant, variantIndex) => (
                      <div key={variantIndex} className="flex flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="w-16 shrink-0 text-[10px] font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500">
                            Variante {variantIndex + 1}
                          </span>
                          <input
                            type="text"
                            className="input min-w-[7rem] flex-1 text-sm"
                            placeholder="Gesprochen, z. B. keine Allergien"
                            value={variant.match}
                            onChange={(event) =>
                              patchVariant(index, variantIndex, { match: event.target.value })
                            }
                            disabled={disabled}
                            aria-label={`Variante ${variantIndex + 1} – Auslöser`}
                          />
                          <label
                            className="flex shrink-0 items-center gap-1 text-xs text-gray-600 dark:text-gray-300"
                            title="Diese Sprechweise verneint den Punkt – sie zeigt ✗ in der Liste"
                          >
                            <input
                              type="checkbox"
                              className="h-3.5 w-3.5"
                              checked={variant.negated === true}
                              onChange={(event) =>
                                setNegation(index, variantIndex, event.target.checked)
                              }
                              disabled={disabled}
                            />
                            Verneinung
                          </label>
                          <button
                            type="button"
                            className="shrink-0 rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
                            onClick={() => removeVariant(index, variantIndex)}
                            disabled={disabled}
                            title="Variante entfernen"
                            aria-label={`Variante ${variantIndex + 1} entfernen`}
                          >
                            ✕
                          </button>
                        </div>
                        <textarea
                          className="textarea w-full min-h-[44px] text-sm"
                          placeholder={
                            variant.negated
                              ? 'Satz, z. B. Allergien werden verneint. (leer lassen = nur ✗)'
                              : 'Satz, z. B. Allergien werden verneint.'
                          }
                          value={variant.sentence}
                          onChange={(event) =>
                            patchVariant(index, variantIndex, { sentence: event.target.value })
                          }
                          disabled={disabled}
                          aria-label={`Variante ${variantIndex + 1} – Satz`}
                        />
                      </div>
                    ))}
                    <button
                      type="button"
                      className="btn btn-secondary self-start text-xs"
                      onClick={() => addVariant(index)}
                      disabled={disabled}
                    >
                      + Variante
                    </button>
                  </div>
                )}
              </div>
            );
          })}

          {/* Vorschläge für die Abschnittsfelder – einmal gerendert, alle Zeilen
              teilen sie über `list={sectionListId}`. */}
          <datalist id={sectionListId}>
            {sectionList.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>

          {/* Live-Vorschau: dieselbe Liste wie auf der Baustein-Karte, nur ohne
              Auswahl – hier steht noch jedes Kästchen offen. */}
          <div className="rounded-md border border-gray-200 bg-white p-2 dark:border-gray-700 dark:bg-gray-800">
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-xs font-medium text-gray-600 dark:text-gray-300">Vorschau</span>
              <span className="text-[10px] text-gray-400 dark:text-gray-500">
                beim Diktieren: ✓ bejaht · ✗ verneint · Zahl = getroffene Variante
              </span>
            </div>
            <OptionalSentenceList
              items={preview}
              showSections={Boolean(getSectionOptions)}
              emptyText="Noch keine optionalen Sätze – der Baustein wird dann sofort eingesetzt."
            />
          </div>
        </div>
      )}
    </div>
  );
}
