/**
 * Einordnung einer Äußerung während eines aktiven Bausteins oder eines
 * **Füll-Modus**.
 *
 * **Warum das ein eigenes Modul ist.** Die Regeln standen als Kette
 * verschachtelter Bedingungen in der Seitenkomponente. Dort ließen sie sich nur
 * prüfen, indem man den Quelltext nach Mustern absuchte — Fehler wie „abbrechen
 * öffnet den Baustein" fielen dabei nicht auf. Hier stehen dieselben Regeln in
 * **einer** Reihenfolge, mit einer Ausgabe, die sich als Tabelle prüfen lässt.
 *
 * **Was das Modul nicht tut.** Es ändert keinen Zustand, schreibt keinen Text,
 * ruft kein Modell und keinen Server. Es sagt nur, **was** eine Äußerung ist. Die
 * Seitenkomponente führt danach aus.
 *
 * **Die Reihenfolge ist die Aussage.** Jede Regel setzt voraus, dass die
 * vorherigen nicht gegriffen haben:
 *
 * 1. **Füll-Modus läuft** — derselbe Baustein erneut genannt? Dann weiterführen
 *    statt neu einsetzen. Leerlauf abgelaufen? Sitzung beenden und die Äußerung
 *    normal weiterlaufen lassen. Sonst auf die Sitzung anwenden.
 * 2. **Aktiver Baustein + Schlagwort** — Auswahl der optionalen Sätze, auch
 *    mehrere in einer Äußerung. Ein Schließbefehl daneben („Trauma fertig") wird
 *    mitgeliefert: Erst wählen, dann schließen. Ohne diese Vorrangstellung ginge
 *    „Trauma" verloren, weil die zwei Wörter als eigenständiger Befehl durchgehen.
 * 3. **Aktiver Baustein + eigenständiger Schließbefehl** — „fertig" und
 *    „abbrechen" schließen beide (ADR 0004).
 * 4. **Aktiver Baustein + Anker** — noch ein Platzhalter: Der Anker entsteht erst
 *    in Ticket 04, deshalb greift die Regel heute nie.
 * 5. **Bausteinname genannt** — weiterführen, Duplikat erkennen, Füll-Modus
 *    starten oder einsetzen.
 * 6. **Alles Übrige** — Diktat.
 *
 * Punkt 6 ist der **Default**: Diktat wird nicht aus der Form der Äußerung
 * geraten, sondern ist das, was übrig bleibt.
 */

import {
  isFillComplete,
  isFillIdle,
  parseBausteinCloseCommand,
  type TemplateFillSession,
} from '@/lib/templateFillSession';import {
  applyOptionalUtterance,
  type OptionalSelectionMap,
  type OptionalSentence,
  type OptionalSentenceSpan,
} from '@/lib/templateOptionalSentences';
import {
  isTemplateBlockPresent,
  parseTemplateVoiceCommand,
  type TemplateVoiceCommandResult,
  type VoiceTemplate,
} from '@/lib/templateVoiceCommand';

/**
 * Der **aktive Baustein** in der Form, die die Einordnung braucht.
 *
 * Bewusst nur die Kennung, der Name und die optionalen Sätze: Alles andere
 * (Inhalt, Formate, Feld) ändert die Einordnung nicht.
 */
export interface ActiveBausteinSummary {
  id: number;
  name: string;
  optionalSentences: OptionalSentence[];
}

/** Der zuletzt eingesetzte Baustein, für den Dopplungs-Schutz. */
export interface LastInsertedBaustein {
  id: number;
  block: string;
}

/** Ein eigenständiger Schließbefehl. */
export type BausteinCloseCommand = 'finish' | 'abort';

/** Alles, was die Einordnung über den Zustand wissen muss. */
export interface UtteranceContext {
  /** Die Äußerung, wie sie transkribiert wurde. */
  text: string;
  /** Zeitpunkt der Äußerung (für die Leerlauf-Prüfung). */
  now: number;
  /** Laufender **Füll-Modus**, falls vorhanden. */
  fillSession: TemplateFillSession | null;
  /** Aktiver Baustein, falls vorhanden. */
  activeBaustein: ActiveBausteinSummary | null;
  /** Auswahl der optionalen Sätze im aktiven Baustein. */
  activeSelections: OptionalSelectionMap;
  /**
   * Der **Anker**: Index des Satzes, auf den sich eine Äußerung **ohne**
   * Schlagwort bezieht. Entsteht durch jede Auswahl, per Klick wie per Sprache.
   */
  anchor: number | null;
  /**
   * `true`, wenn der aktive Baustein gesammeltes Diktat übernehmen soll.
   * Entscheidet, ob ein erneut genannter Baustein Werte nachträgt (`template-continue`)
   * oder einen neuen Zyklus beginnt.
   */
  autoIntegrate: boolean;
  /** Zuletzt eingesetzter Baustein — Grundlage für den Dopplungs-Schutz. */
  lastInsert: LastInsertedBaustein | null;
  /** Bisheriger Text des Zielfelds (für den Dopplungs-Schutz). */
  currentText: string;
  /** Bekannte Bausteine (die Erkennung passiert im bestehenden Parser). */
  templates: VoiceTemplate[];
}

/**
 * Das Ergebnis der Einordnung.
 *
 * `fill-continue` und `fill-apply` erwarten einen laufenden **Füll-Modus**; alle
 * anderen Fälle sind ohne ihn möglich.
 */
export type UtteranceClassification =
  /** Derselbe Baustein erneut genannt: nur `text` (der Wertetext) übernehmen. */
  | { kind: 'fill-continue'; text: string }
  /** Äußerung auf den laufenden Füll-Modus anwenden (`applyFillUtterance`). */
  | { kind: 'fill-apply'; text: string }
  /**
   * Füll-Modus beenden und einsetzen; die Äußerung danach **normal weiterlaufen
   * lassen** (sie gehört ggf. schon zum nächsten Baustein oder zum Diktat).
   */
  | { kind: 'fill-end'; reason: 'new-template' | 'idle' }
  /** Aktiven Baustein schließen. */
  | { kind: 'close'; command: BausteinCloseCommand; bausteinName: string }
  /**
   * Schlagwörter zuordnen und die Auswahl übernehmen. `command` ist gesetzt, wenn
   * die Äußerung zusätzlich einen Schließbefehl enthielt („Trauma fertig").
   */
  | {
      kind: 'selection';
      matches: OptionalSentenceSpan[];
      selections: OptionalSelectionMap;
      remainder: string;
      command?: BausteinCloseCommand;
    }
  /**
   * Eine Äußerung **ohne** Schlagwort gehört zum **Anker**: Sie wird zur
   * Klammerfassung hinter diesem Satz.
   */
  | { kind: 'anchored-annotation'; anchor: number; text: string }
  /** Genannte Werte gehören in den bereits aktiven Baustein. */
  | { kind: 'template-continue'; command: TemplateVoiceCommandResult }
  /** Der Baustein steht bereits im Text — erneute Nennung ignorieren. */
  | { kind: 'template-duplicate'; command: TemplateVoiceCommandResult }
  /** Füll-Modus für diesen Baustein starten. */
  | { kind: 'template-start-fill'; command: TemplateVoiceCommandResult }
  /** Baustein sofort einsetzen (alles versorgt oder keine Felder). */
  | { kind: 'template-insert'; command: TemplateVoiceCommandResult }
  /** Gewöhnliches Diktat. */
  | { kind: 'dictation' };

/**
 * Höchstens so viele Wörter, damit eine Äußerung als **Zusatzangabe** zum
 * **Anker** gilt.
 *
 * Eine Angabe ist kurz („seit 3 Tagen“, „gutes“). Diktiert der Arzt nach einem
 * Klick einen ganzen Absatz, ist das Diktat: Ohne diese Grenze würde der Absatz
 * als eine endlose Klammer am angeklickten Satz hängen und der Arzt käme nur
 * über ein Schlagwort oder Schließen wieder heraus.
 */
const ANNOTATION_MAX_WORDS = 8;

/**
 * Ordnet eine Äußerung ein. Rein: gleiche Eingabe, gleiche Ausgabe, keine
 * Nebenwirkung.
 */
export function classifyUtterance(context: UtteranceContext): UtteranceClassification {
  const { text, now, fillSession, activeBaustein } = context;
  const templates = context.templates;
  // Der Bausteinname wird **einmal** geparst: Die Anker-Regel muss wissen, ob
  // ein Name genannt wurde, und Regel 5 braucht das Ergebnis ohnehin.
  const parsedCommand = parseTemplateVoiceCommand(text, templates);

  // 1. Ein Füll-Modus läuft: Der Arzt ergänzt gerade die Werte eines erkannten
  //    Bausteins. Denselben Baustein erneut zu nennen führt den Modus weiter,
  //    statt ihn einzusetzen und gleich darauf erneut zu füllen.
  if (fillSession) {
    const command = parseTemplateVoiceCommand(text, templates);
    const continues = command !== null && command.templateId === fillSession.template.id;

    if (continues) {
      return { kind: 'fill-continue', text: command.rawValueText };
    }

    if (command !== null) {
      // Anderer Baustein genannt: Füll-Modus beenden, die Äußerung läuft weiter.
      return { kind: 'fill-end', reason: 'new-template' };
    }

    if (isFillIdle(fillSession, now)) {
      return { kind: 'fill-end', reason: 'idle' };
    }

    return { kind: 'fill-apply', text };
  }

  if (activeBaustein) {
    // 2. Schlagwörter der optionalen Sätze — **vor** dem Schließbefehl. Sonst
    //    gälte „Trauma fertig" (zwei Wörter) als eigenständiger Befehl und die
    //    Auswahl ginge verloren. Ein Befehl im Rest wird mitgeliefert, damit der
    //    Baustein danach geschlossen werden kann.
    const optionalSentences = activeBaustein.optionalSentences;
    if (optionalSentences.length > 0) {
      const applied = applyOptionalUtterance(optionalSentences, context.activeSelections, text, {
        // Ohne diese Regel würde „Trauma fertig" aus dem Befehlswort eine
        // Zusatzangabe machen — der Satz endete dann mit „(fertig)".
        isCommand: (candidate) => parseBausteinCloseCommand(candidate) !== null,
      });
      if (applied.matches.length > 0) {
        const command = applied.remainder.trim()
          ? parseBausteinCloseCommand(applied.remainder) ?? undefined
          : undefined;
        return {
          kind: 'selection',
          matches: applied.matches,
          selections: applied.selections,
          // Ein erkannter Befehl ist kein „nicht verwendet" — er wird ausgeführt.
          remainder: command ? '' : applied.remainder,
          command,
        };
      }
    }

    // 3. Schließbefehl bei offenem Baustein. Die Prüfung gilt nur hier: Ohne
    //    Baustein ist „abbrechen" ein gewöhnliches Wort im Diktat.
    const closeCommand = parseBausteinCloseCommand(text);
    if (closeCommand) {
      return { kind: 'close', command: closeCommand, bausteinName: activeBaustein.name };
    }

    // 4. **Anker**: Der Satz, auf den sich eine Äußerung **ohne** Schlagwort
    //    bezieht — typisch „Klick auf Erscheinungsbild, dann ‚gutes'“. Vorher
    //    landete die Angabe am Ende des Befunds.
    //
    //    Ein erkannter Bausteinname schlägt auch den Anker („Vorlage Anamnese“
    //    darf keine Angabe am angeklickten Satz werden).
    const trimmed = text.trim();
    if (context.anchor !== null && trimmed && !parsedCommand) {
      // **Längengrenze.** Eine Zusatzangabe ist kurz („seit 3 Tagen“, „gutes“).
      //    Diktiert der Arzt nach einem Klick einen ganzen Absatz, ist das Diktat
      //    und keine Angabe — sonst würde der Absatz als eine endlose Klammer am
      //    angeklickten Satz hängen. Dieselbe Größenordnung wie die Wortzahl-Grenze
      //    für Schließbefehle.
      if (trimmed.split(/\s+/).filter(Boolean).length <= ANNOTATION_MAX_WORDS) {
        return { kind: 'anchored-annotation', anchor: context.anchor, text: trimmed };
      }
    }
  }

  // 5. Bausteinname genannt.
  const command = parsedCommand;
  if (command) {
    // Werte in den bereits aktiven Baustein, statt ihn erneut einzusetzen.
    if (
      activeBaustein
      && context.autoIntegrate
      && command.templateId === activeBaustein.id
    ) {
      return { kind: 'template-continue', command };
    }

    // Derselbe Baustein steht noch im Text: nicht erneut einsetzen.
    if (
      context.lastInsert
      && context.lastInsert.id === command.templateId
      && isTemplateBlockPresent(context.currentText, context.lastInsert.block)
    ) {
      return { kind: 'template-duplicate', command };
    }

    // Offene Eingabefelder ODER optionale Sätze: Füll-Modus starten.
    const hasOptionalSentences = command.optionalSentences.length > 0;
    const hasOpenFields = command.fields.length > 0 && !isFillComplete(command);
    if (hasOptionalSentences || hasOpenFields) {
      return { kind: 'template-start-fill', command };
    }

    return { kind: 'template-insert', command };
  }

  // 6. Alles Übrige ist Diktat.
  return { kind: 'dictation' };
}
