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
import { parseTemplatePlaceholders } from '@/lib/templateVoiceCommand';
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
 * Begriffe dürfen nicht verschwinden.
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
    const missing = requiredAnnotationTokens(annotation).filter(
      (token) => !containsWord(resultWords, token),
    );
    if (missing.length > 0) {
      return { ok: false, reason: `Angabe „${annotation}“ fehlt im Ergebnis` };
    }
  }

  // 2) Kein Wort des Originaltextes darf in größerem Umfang verschwinden.
  //    Ausgenommen sind Wörter, die zur Angabe gehören (sie stehen im Original
  //    in der Klammer und nach dem Einbau im Satz) und Wörter aus
  //    **Eingabefeldern** (`[Wert]`) — die sind zum Ersetzen da.
  const annotationWords = annotations.flatMap((annotation) => requiredAnnotationTokens(annotation));
  const fields = placeholderWords(original);
  const missingOriginal = significantWords(original).filter(
    (word) => !containsWord(resultWords, word) && !annotationWords.includes(word) && !fields.has(word),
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
