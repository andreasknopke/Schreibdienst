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

/** Wörter eines Textes in Vergleichsform. */
function words(text: string): string[] {
  return text
    .split(/\s+/)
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

  // 1) Jede Angabe muss inhaltlich erhalten sein. Wortweise, damit eine
  //    Umformulierung („auf Penicillin“ → „Penicillin“) nicht fälschlich
  //    durchfällt, ein echter Verlust aber schon.
  for (const annotation of annotations) {
    const missing = significantWords(annotation).filter((word) => !containsWord(resultWords, word));
    if (missing.length > 0) {
      return { ok: false, reason: `Angabe „${annotation}“ fehlt im Ergebnis` };
    }
  }

  // 2) Kein Wort des Originaltextes darf in größerem Umfang verschwinden.
  //    Wörter, die zur Angabe gehören, sind ausgenommen: Sie stehen im Original
  //    in der Klammer und nach dem Einbau im Satz – das ist kein Verlust.
  const annotationWords = annotations.flatMap((annotation) => words(annotation));
  const missingOriginal = significantWords(original).filter(
    (word) => !containsWord(resultWords, word) && !annotationWords.includes(word),
  );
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
