/**
 * Prüfung des LLM-Ergebnisses für die **Einarbeitung der Klammer-Einschübe**.
 *
 * Warum das nötig ist: Der Aufruf ändert den fertigen Befund des Arztes. Ein
 * Modell, das eine Angabe verliert oder den Text umschreibt, richtet dabei mehr
 * Schaden an als der sichtbare Klammer-Einschub. Deshalb gilt hier: **Im Zweifel
 * lieber nichts ändern** und den Text mit Klammern stehen lassen.
 *
 * Dieses Modul ist bewusst **rein** (kein LLM, kein Netz, kein React). Dadurch
 * lässt sich die Sicherung vollständig testen, auch wenn hier kein Modell
 * erreichbar ist — die eigentliche Modell-Antwort ist nicht prüfbar, die
 * Sicherung schon.
 */

import { looksLikeRawJson } from '@/lib/adaptTextGuard';
import { parseTemplateOptionBrackets, parseTemplatePlaceholders } from '@/lib/templateVoiceCommand';
import { isSimilarWord, normalizeWord } from '@/lib/wordSimilarity';

export interface AnnotationVerification {
  ok: boolean;
  /** Grund der Ablehnung (für Log/Diagnose), nur bei `ok === false`. */
  reason?: string;
}

export interface VerifyOptions {
  /**
   * Ab welchem Anteil der ursprünglichen Länge das Ergebnis noch als „vollständig“
   * gilt. Default 0.7 — ein stark verkürztes Ergebnis bedeutet Inhaltsschwund.
   */
  minLengthRatio?: number;
  /**
   * Wie viele Wörter des ursprünglichen Textes höchstens fehlen dürfen.
   * Default 2 — kleine Umformulierungen erlaubt, kein Satzverlust.
   */
  maxMissingWords?: number;
}

/**
 * Wörter eines Textes in Vergleichsform.
 *
 * Getrennt wird an **allen** Nicht-Buchstaben/-Ziffern, nicht nur an
 * Leerzeichen. Grund: Eine Angabe wie `15/25` oder `(15/25)` würde sonst zu
 * *einem* Token „1525“ verschmelzen. Im eingearbeiteten Text stehen die Zahlen
 * aber einzeln („Aufnahme 15, vor Entlassung 25“) — der Vergleich fände sie nie
 * wieder und der Prüfer würde korrekte Ergebnisse verwerfen.
 */
function words(text: string): string[] {
  return text
    .split(/[^\p{L}\p{N}]+/u)
    .map(normalizeWord)
    .filter(Boolean);
}

/**
 * `true`, wenn `word` im Ergebnis vorkommt — **tolerant** gegenüber Beugung.
 *
 * Ohne die Toleranz würde jede harmlose Umformulierung als Inhaltsverlust
 * gelten: „Allergien werden verneint“ → „Allergie wird verneint“ verlöre das
 * Wort „Allergien“. Der Prüfer würde dann ständig Ergebnisse verwerfen und die
 * ganze Funktion wäre wertlos. Genutzt wird dieselbe Toleranz wie beim
 * Schlagwort-Abgleich (eine Editier-Operation).
 */
function containsWord(resultWords: string[], word: string): boolean {
  if (resultWords.includes(word)) return true;
  return resultWords.some((candidate) => isSimilarWord(candidate, word));
}

/**
 * Die Wörter eines Textes, die **inhaltstragend** sind (länger als ein
 * Füllwort). Kurze Wörter wie „auf“, „der“, „und“ dürfen beim Umformulieren
 * wegfallen.
 */
function significantWords(text: string): string[] {
  return words(text).filter((word) => word.length > 3);
}

/**
 * Die Bestandteile einer **Angabe**, die im Ergebnis vorkommen müssen.
 *
 * Zwei Unterschiede zu {@link significantWords}:
 *
 * 1. **Auch an Satzzeichen getrennt.** Eine Angabe wie `15/25` ist *ein* Token
 *    für den Wortvergleich („1525“) und käme im Ergebnis nie vor — dort stehen
 *    die Zahlen einzeln („Aufnahme 15, vor Entlassung 25“). Ohne das Trennen
 *    verwirft der Prüfer jedes korrekte Ergebnis.
 * 2. **Zahlen zählen immer mit.** Sie sind der Kern dieser Angaben; ginge eine
 *    verloren, wäre die Einarbeitung wertlos. Die Längenschwelle gilt nur für
 *    Wörter (kurze Füllwörter dürfen wegfallen).
 */
function requiredAnnotationTokens(annotation: string): string[] {
  return words(annotation).filter((token) => token.length > 3 || /^\d+$/.test(token));
}

/**
 * Die Wörter, die in **Eingabefeldern** der Vorlage stehen (`[Wert]`).
 *
 * Sie dürfen nicht als Inhaltsverlust gelten: Felder sind dazu da, ersetzt zu
 * werden. Arbeitet das Modell die Angabe korrekt ein („Bei Aufnahme [Wert]“ →
 * „Bei Aufnahme 15“), verschwindet das Wort „Wert“ — für den Prüfer sah das wie
 * ein verlorener Satz aus und er verwarf **genau das richtige Ergebnis**.
 *
 * Bewusst über den echten Parser statt über ein eigenes Muster: Damit gelten
 * Optionsklammern (`[links/rechts]`, `[[a/b]]`) weiterhin als Inhalt, denn deren
 * Begriffe dürfen nicht verschwinden. Nur wenn eine Option **tatsächlich**
 * eingesetzt wurde, tritt sie an ihre Stelle — siehe
 * {@link findSelectionResolution}.
 */
function placeholderWords(original: string): Set<string> {
  const result = new Set<string>();
  for (const placeholder of parseTemplatePlaceholders(original, { duplicates: true })) {
    for (const word of words(placeholder.rawName)) result.add(word);
    if (placeholder.defaultValue) {
      for (const word of words(placeholder.defaultValue)) result.add(word);
    }
  }
  return result;
}

/**
 * Eine **Auswahlklammer**, die das Modell wirklich aufgelöst hat.
 *
 * Zugeordnet wird sie der **Angabe**, die direkt dahinter steht — nur dann darf
 * die Angabe wörtlich fehlen. Eine aufgelöste Klammer entschuldigt also **nicht**
 * beliebig viele Angaben, sondern genau die ihre.
 */
interface ResolvedSelection {
  /** Start der Klammer im Original. */
  start: number;
  /** Ende der Klammer im Original. */
  end: number;
  /** Die eingesetzte Option (wie im Ergebnis geschrieben). */
  chosen: string;
  /** Alle Begriffe der Klammer — versorgt oder ersetzt, nicht verloren. */
  optionWords: string[];
  /** Beschriftung vor der Klammer („Memory test“) — sie muss stehen bleiben. */
  labelWords: string[];
}

/**
 * Findet **Auswahlklammern**, die das Modell wirklich aufgelöst hat.
 *
 * Wozu: Eine Angabe kann nicht wörtlich im Ergebnis stehen, weil sie in einer
 * Auswahlklammer aufgegangen ist:
 *
 *     „Memory test: [positiv/negativ] (Patient fiel durch)“  →  „Memory test: negativ“
 *
 * Ohne diesen Fall verwürfe der Prüfer genau das gewünschte Ergebnis („Patient
 * fiel durch“ fehlt ja wörtlich).
 *
 * Die Bedingungen sind bewusst **eng**, damit nichts an Inhaltsschutz verloren
 * geht:
 *
 * - Die Klammer muss im Original **vorhanden** sein.
 * - Sie muss eine **Einfachauswahl** sein. `[[a/b]]` verlangt mehrere
 *   zutreffende Optionen — das ist keine Entscheidung, die eine Angabe treffen
 *   könnte.
 * - Sie darf im Ergebnis **nicht mehr stehen** (sonst wurde nichts aufgelöst).
 * - Mindestens **eine** ihrer Optionen muss im Ergebnis stehen. Steht keine,
 *   wurde nur gelöscht statt ausgewählt. Dass **beide** stehen können, ist
 *   kein Fehler: Dieselbe Klammer kann mehrfach in der Vorlage stehen und an
 *   verschiedenen Stellen verschieden aufgelöst werden.
 */
/**
 * Die Wörter der Beschriftung, die **unmittelbar** vor der Klammer steht.
 *
 * `optionLabelBefore` liefert alles bis zum letzten Doppelpunkt auf der Zeile.
 * Bei mehreren Klammern stecken darin auch frühere Angaben und Klammern
 * („… (war positiv) Bluttest“). Deren Wörter verschwinden durch die
 * Einarbeitung und dürfen deshalb nicht verlangt werden — sonst verwirft der
 * Prüfer ein korrektes Ergebnis.
 *
 * Deshalb zählt nur das Stück hinter dem letzten `:`, `)` oder `]`.
 */
function immediateLabelWords(label: string | undefined): string[] {
  if (!label) return [];
  const cut = Math.max(label.lastIndexOf(':'), label.lastIndexOf(')'), label.lastIndexOf(']'));
  return words(cut >= 0 ? label.slice(cut + 1) : label);
}

function findResolvedSelections(original: string, adapted: string): ResolvedSelection[] {
  const brackets = parseTemplateOptionBrackets(original);
  if (brackets.length === 0) return [];

  const openKeys = new Set(
    parseTemplateOptionBrackets(adapted).map((bracket) =>
      bracket.options.map((option) => option.name).join('|'),
    ),
  );
  const adaptedWords = words(adapted);
  const resolved: ResolvedSelection[] = [];

  for (const bracket of brackets) {
    // Mehrfachauswahl bleibt Sache des Arztes, nicht des Modells.
    if (bracket.multiple) continue;

    const key = bracket.options.map((option) => option.name).join('|');
    if (openKeys.has(key)) continue; // steht noch im Text → nicht aufgelöst

    // Mindestens eine Option muss im Ergebnis stehen. Tolerant gegenüber Beugung,
    // damit „Allergie“ ↔ „Allergien“ nicht fälschlich abgelehnt wird.
    //
    // **Nicht** „genau eine“: Steht dieselbe Klammer mehrfach in der Vorlage
    // („Erinnerungstest: [positiv/negativ] … Bluttest: [positiv/negativ]“) und
    // wird sie an einer Stelle zu „positiv“, an der anderen zu „negativ“, dann
    // stehen **beide** Optionswörter im Ergebnis. Eine Forderung nach genau
    // einer Option verstieße hier gegen ein völlig korrektes Ergebnis —
    // gemeldet am 23.10.2026.
    const present = bracket.options.filter((option) => {
      const name = normalizeWord(option.name);
      return name.length > 0 && containsWord(adaptedWords, name);
    });
    if (present.length === 0) continue;

    resolved.push({
      start: bracket.start,
      end: bracket.end,
      chosen: present[0].raw,
      optionWords: bracket.options.map((option) => normalizeWord(option.name)),
      labelWords: immediateLabelWords(bracket.label),
    });
  }

  return resolved;
}

/**
 * Wo die Angabe im Original als Klammer steht (`(seit 3 Tagen)`); `-1`, wenn sie
 * nicht wörtlich gefunden wird. Dann gilt sie **nicht** als entschuldigt — im
 * Zweifel lieber nichts ändern.
 */
function annotationStart(original: string, annotation: string): number {
  return original.indexOf(`(${annotation.trim()})`);
}

/**
 * `true`, wenn die Klammer **unmittelbar** vor der Angabe steht.
 *
 * Prüfbare Näherung für „der Einschub steht direkt daneben“: zwischen
 * Klammer-Ende und Angabe liegt **kein** Satzende und **keine weitere Klammer**.
 *
 * Beides ist nötig: Über einen Satzpunkt hinweg gehört die Angabe zu einer
 * anderen Aussage, und eine dazwischenliegende Klammer heißt, dass es bereits
 * eine andere Angabe gibt — die zweite darf sich nicht auf dieselbe Auflösung
 * berufen. Sonst könnte eine aufgelöste Klammer den Verlust beliebig vieler
 * Angaben verdecken.
 */
function inSameSentence(original: string, bracketEnd: number, annotationAt: number): boolean {
  if (annotationAt < bracketEnd) return false;
  const between = original.slice(bracketEnd, annotationAt);
  return !/[.!?\n()]/.test(between);
}

/**
 * Der Text, gegen den die Länge gemessen werden darf.
 *
 * Durch eine Auflösung wird der Text **legitim** kürzer: Aus
 * `[positiv/negativ]` wird `negativ`, und die Angabe dahinter verschwindet. Ohne
 * diese Korrektur verwürfe die Längenquote genau das richtige Ergebnis — mit
 * einer unveränderten Quote bliebe der Schutz aber scharf.
 */
function baselineAfterResolution(
  original: string,
  annotations: string[],
  resolved: ResolvedSelection[],
): string {
  // Von hinten nach vorn ersetzen, damit die Positionen gültig bleiben.
  let text = original;
  for (const selection of [...resolved].sort((a, b) => b.start - a.start)) {
    text = text.slice(0, selection.start) + selection.chosen + text.slice(selection.end);
  }
  for (const annotation of annotations) {
    text = text.replace(`(${annotation.trim()})`, '');
  }
  return text;
}

/**
 * Prüft, ob `adapted` ein brauchbares Ergebnis für `original` ist.
 *
 * Abgelehnt wird:
 * - leeres oder technisch verseuchtes Ergebnis (JSON-Hülle, Markdown-Reste)
 * - ein Ergebnis, in dem eine der Angaben **fehlt** (Inhaltsverlust)
 * - ein Ergebnis, dem Wörter des Originaltextes fehlen (Satzverlust)
 * - ein stark verkürztes Ergebnis
 *
 * **Nicht** geprüft wird, ob die Klammern verschwunden sind: Bleiben sie stehen,
 * ist das laut Vorgabe ein erlaubtes Ergebnis („wenn es nicht sauber geht, in
 * Klammern lassen“).
 */
export function verifyIntegratedAnnotations(
  original: string,
  adapted: string,
  annotations: string[],
  options: VerifyOptions = {},
): AnnotationVerification {
  const { minLengthRatio = 0.7, maxMissingWords = 2 } = options;

  const result = adapted.trim();
  if (!result) return { ok: false, reason: 'Ergebnis ist leer' };

  if (looksLikeRawJson(result)) {
    return { ok: false, reason: 'Ergebnis enthält technische Reste' };
  }
  if (/```/.test(result)) {
    return { ok: false, reason: 'Ergebnis enthält Markdown-Codeblöcke' };
  }

  const resultWords = words(result);
  // Wurde eine Auswahlklammer wirklich aufgelöst, tritt ihr Begriff an die Stelle
  // der Angabe dahinter („Patient fiel durch“ → „negativ“).
  const resolved = findResolvedSelections(original, result);

  // 1) Jede Angabe muss inhaltlich erhalten sein. Wortweise, damit eine
  //    Umformulierung („auf Penicillin“ → „Penicillin“) nicht fälschlich
  //    durchfällt, ein echter Verlust aber schon.
  //
  //    **Ausnahme, eng gefasst:** Nur eine Klammer, die *im selben Satz direkt
  //    hinter dieser Angabe* steht und dort aufgelöst wurde, entschuldigt diese
  //    eine Angabe. Eine aufgelöste Klammer entschuldigt also nicht beliebig
  //    viele Angaben — sonst könnte eine Auflösung den Verlust anderer Angaben
  //    verdecken.
  for (const annotation of annotations) {
    const missing = requiredAnnotationTokens(annotation).filter(
      (token) => !containsWord(resultWords, token),
    );
    if (missing.length === 0) continue;

    const at = annotationStart(original, annotation);
    const excused = at >= 0
      && resolved.some((selection) => inSameSentence(original, selection.end, at));
    if (!excused) {
      return { ok: false, reason: `Angabe „${annotation}“ fehlt im Ergebnis` };
    }
  }

  // 2) Kein Wort des Originaltextes darf in größerem Umfang verschwinden.
  //    Ausgenommen sind Wörter, die zur Angabe gehören (sie stehen im Original
  //    in der Klammer und nach dem Einbau im Satz), Wörter aus
  //    **Eingabefeldern** (`[Wert]`) — die sind zum Ersetzen da — und die
  //    Begriffe einer **aufgelösten** Auswahlklammer, die durch die Auswahl
  //    ersetzt wurden.
  const annotationWords = annotations.flatMap((annotation) => requiredAnnotationTokens(annotation));
  const fields = placeholderWords(original);
  const resolvedWords = resolved.flatMap((selection) => selection.optionWords);
  const missingOriginal = significantWords(original).filter(
    (word) =>
      !containsWord(resultWords, word)
      && !annotationWords.includes(word)
      && !fields.has(word)
      && !resolvedWords.includes(word),
  );

  if (resolved.length > 0) {
    /**
     * **Enger Fall:** Eine aufgelöste Auswahlklammer verkürzt den Text legitim —
     * aus „[positiv/negativ] (Patient fiel durch)“ wird „negativ“. Der
     * Inhalts-Schutz wird deshalb **strenger**: Es darf **kein** anderes Wort
     * fehlen, und die Beschriftung der Klammer muss stehen.
     *
     * Die Längenquote wird gegen den Text gemessen, den es nach der Auflösung
     * geben **soll** — nicht gegen das Original. Sonst verwürfe sie genau das
     * richtige Ergebnis; ganz ohne Quote könnte das Modell den Rest aber
     * eindampfen.
     */
    if (missingOriginal.length > 0) {
      return {
        ok: false,
        reason: `Neben der Auswahl fehlen Wörter (${missingOriginal.length})`,
      };
    }
    const labelWords = resolved.flatMap((selection) => selection.labelWords);
    const missingLabel = labelWords.filter((word) => !containsWord(resultWords, word));
    if (missingLabel.length > 0) {
      return { ok: false, reason: 'Beschriftung der Auswahl fehlt im Ergebnis' };
    }
    const baseline = baselineAfterResolution(original, annotations, resolved);
    const resolvedRatio = baseline.length > 0 ? result.length / baseline.length : 1;
    if (resolvedRatio < minLengthRatio) {
      return {
        ok: false,
        reason: `Ergebnis ist zu kurz (${Math.round(resolvedRatio * 100)} % der erwarteten Länge)`,
      };
    }
    return { ok: true };
  }

  if (missingOriginal.length > maxMissingWords) {
    return {
      ok: false,
      reason: `Originaltext verlor ${missingOriginal.length} Wörter (erlaubt: ${maxMissingWords})`,
    };
  }

  // 3) Kein stark verkürztes Ergebnis.
  const ratio = original.length > 0 ? result.length / original.length : 1;
  if (ratio < minLengthRatio) {
    return { ok: false, reason: `Ergebnis ist zu kurz (${Math.round(ratio * 100)} % der Vorlage)` };
  }

  return { ok: true };
}
