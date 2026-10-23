/**
 * Lebenszyklus eines **Bausteins** (Ticket 02, siehe `.scratch/vorlagen-lebenszyklus/`).
 *
 * **Ein Besitzer.** Der **Aktive Baustein** besitzt den ganzen Lebenszyklus; der
 * **Füll-Modus** ist eine Phase von ihm, kein zweiter Zustand daneben. Vorher
 * lagen zwei Zustandshalter nebeneinander — Folge: Während des Füllens zeigte die
 * grüne Box nichts oder den **vorigen** Baustein.
 *
 * **Entscheiden statt ausführen.** `decide` ist rein: Es bekommt den Zustand und
 * eine Äußerung und antwortet mit dem neuen Zustand plus einer geordneten Liste
 * von **Wirkungen**. Die Seitenkomponente führt sie aus und trifft keine eigene
 * Einordnung mehr. Deshalb ist jede Regel ohne Browser prüfbar.
 *
 * **Kein stilles Verschwinden.** Jede Äußerung erzeugt mindestens eine Wirkung —
 * notfalls `ignore`, das die bewusste Verwerfung festhält.
 *
 * **Noch nicht hier:** Der **Anker** (Ticket 04) und das Protokoll **Nicht
 * eingebaut** (Ticket 05) sind im Zustand vorgesehen, aber noch ohne Wirkung.
 * ADR-0004 beschreibt das Ziel, dieser Schritt die Entscheidungsleiter.
 */

import { classifyUtterance, type LastInsertedBaustein } from '@/lib/bausteinUtterance';
import {
  applyFillUtterance,
  isFillIdle,
  startFillSession,
  type TemplateFillSession,
} from '@/lib/templateFillSession';
import type { OptionalSelectionMap, OptionalSentenceSpan } from '@/lib/templateOptionalSentences';
import type { TemplateVoiceCommandResult, VoiceTemplate } from '@/lib/templateVoiceCommand';

/**
 * Der **aktive Baustein**: Kennung, Name, die optionalen Sätze und der Inhalt,
 * den Anzeige und Export brauchen.
 */
export interface ActiveBaustein {
  id: number;
  name: string;
  content: string;
  formatRanges: VoiceTemplate['formatRanges'];
  optionalSentences: VoiceTemplate['optionalSentences'];
}

/** Eine Zeile im Protokoll **Nicht eingebaut** (Wirkung folgt in Ticket 05). */
export interface BausteinLogEntry {
  bausteinName: string;
  text: string;
  reason?: string;
}

/**
 * Der Entscheidungszustand. Er ist die einzige Wahrheit für die Entscheidung;
 * die React-Zustände der Seitenkomponente sind Sichten darauf.
 */
export interface BausteinLifecycleState {
  /** Der Baustein, den der Arzt gerade führt — auch während des Füll-Modus. */
  activeBaustein: ActiveBaustein | null;
  /** Laufender Füll-Modus; `null`, wenn keiner läuft. */
  fillSession: TemplateFillSession | null;
  /** Auswahl der optionalen Sätze im aktiven Baustein. */
  selections: OptionalSelectionMap;
  /** Der **Anker**: Index des Satzes, auf den eine Äußerung ohne Schlagwort wirkt. */
  anchor: number | null;
  /** Protokoll **Nicht eingebaut**. */
  log: BausteinLogEntry[];
  /** `true`, wenn die Leerlaufzeit abgelaufen ist (Anzeige, kein Zeitgeber). */
  idleExpired: boolean;
}

/** Was außerhalb des Zustands für die Entscheidung nötig ist. */
export interface LifecycleContext {
  /** Bekannte Bausteine (Erkennung passiert im bestehenden Parser). */
  templates: VoiceTemplate[];
  /** Der bisherige Textlauf — Grundlage für den Dopplungs-Schutz. */
  currentText: string;
  /** Zuletzt eingesetzter Baustein — Grundlage für den Dopplungs-Schutz. */
  lastInsert: LastInsertedBaustein | null;
  /** `true`, wenn der aktive Baustein gesammeltes Diktat übernehmen soll. */
  autoIntegrate: boolean;
  /**
   * `true` = Auswahl nur **anhängen**, nie ersetzen. Im Sprach-Pfad hat das
   * Direkt-Diktat den Text bereits gesendet; dort ist Ersetzen unwiderruflich
   * falsch. Ticket 09 vereinheitlicht das.
   */
  appendOnly?: boolean;
}

/**
 * Eine **Wirkung**: Was die Seitenkomponente nach der Entscheidung tun muss.
 *
 * Die Reihenfolge ist bindend — insbesondere steht `dictation` immer am Ende,
 * weil es den normalen Textpfad weiterlaufen lässt.
 */
export type LifecycleEffect =
  /** Baustein mit diesem Stand in den Text einsetzen. */
  | {
      kind: 'insert-baustein';
      result: TemplateVoiceCommandResult;
      selections: OptionalSelectionMap;
      /** `true` = danach schließen („fertig“), `false` = aktiv lassen. */
      closeAfterInsert: boolean;
      /** Kurzgrund für das Protokoll der Seitenkomponente. */
      reason: string;
    }
  /** Den aktiven Baustein schließen (Vorschau, grüne Box, Auswahl). */
  | { kind: 'close-baustein' }
  /** Hinter dem Baustein einen leeren Freitext-Block für weiteres Diktat öffnen. */
  | { kind: 'open-empty-freetext' }
  /** Die Äußerung durch den normalen Textpfad laufen lassen. */
  | { kind: 'dictation'; text: string }
  /** Angaben unverändert an den Textlauf anhängen (Werte in den aktiven Baustein). */
  | { kind: 'append-to-run'; text: string }
  /** Die Auswahl der optionalen Sätze in den Text schreiben. */
  | {
      kind: 'apply-selection';
      selections: OptionalSelectionMap;
      /** Die Treffer, für das Protokoll der Seitenkomponente. */
      matches: OptionalSentenceSpan[];
      /** Was keinem Schlagwort zugeordnet werden konnte. */
      remainder: string;
      appendOnly: boolean;
      /** Herkunft: Schlagwort oder **Anker** (für das Protokoll). */
      source: 'keyword' | 'anchor';
    }
  /** **Klammerfassungen** jetzt durch das Modell einarbeiten lassen. */
  | { kind: 'integrate-annotations' }
  /** Die Vorschau (Karte, grüne Box) auf den neuen Stand ziehen. */
  | { kind: 'show-preview' }
  /** Die Äußerung wurde **bewusst** nicht verwendet. */
  | { kind: 'ignore'; reason: string };

/** Ein leerer Zustand — nichts aktiv. */
export function emptyLifecycleState(): BausteinLifecycleState {
  return {
    activeBaustein: null,
    fillSession: null,
    selections: {},
    anchor: null,
    log: [],
    idleExpired: false,
  };
}

/**
 * Hängt eine Zeile an das Protokoll **Nicht eingebaut**.
 *
 * Bewusst eine eigene, reine Funktion: Die Seitenkomponente schreibt damit auch
 * die Fälle fort, die sie selbst sieht (eine abgelehnte **Einarbeitung**), ohne
 * den Zustand nachzubauen.
 */
export function appendLog(
  state: BausteinLifecycleState,
  entry: BausteinLogEntry,
): BausteinLifecycleState {
  const text = entry.text.trim();
  if (!text) return state;
  return { ...state, log: [...state.log, { ...entry, text }] };
}

/**
 * Die Protokoll-Zeilen eines eingesetzten Bausteins.
 *
 * **Nur wenn keine Einarbeitung lief.** Werte, die an das Modell gingen, sind
 * damit versorgt — auch wenn sie später nicht wörtlich im Text stehen. Sie als
 * „nicht eingebaut“ zu melden war der Grund, warum das Protokoll ständig
 * falschen Alarm gab.
 */
function logEntriesFor(result: TemplateVoiceCommandResult): BausteinLogEntry[] {
  if (result.needsIntegration) return [];
  const text = result.unused.trim();
  if (!text) return [];
  return [{ bausteinName: result.templateName, text }];
}

/**
 * Faltet die Protokoll-Zeilen eines Einsetzens in den Zustand.
 *
 * Bewusst **kein** eigener Wirkungsfall: Der Zustand ist die Wahrheit für das
 * Protokoll, und die Oberfläche bekommt ihn ohnehin mit jeder Entscheidung. Eine
 * zusätzliche Wirkung hätte denselben Eintrag ein zweites Mal geschrieben.
 */
function withLog(
  result: { state: BausteinLifecycleState; effects: LifecycleEffect[] },
  inserted: TemplateVoiceCommandResult,
): { state: BausteinLifecycleState; effects: LifecycleEffect[] } {
  const entries = logEntriesFor(inserted);
  if (entries.length === 0) return result;
  return {
    state: entries.reduce((current, entry) => appendLog(current, entry), result.state),
    effects: result.effects,
  };
}

/** Der aktive Baustein in der Form, die die Einordnung braucht. */
function summaryOf(state: BausteinLifecycleState) {
  const baustein = state.activeBaustein;
  if (!baustein) return null;
  return {
    id: baustein.id,
    name: baustein.name,
    optionalSentences: baustein.optionalSentences ?? [],
  };
}

/**
 * Entscheidet, was mit einer Äußerung geschieht.
 *
 * Rein: gleicher Zustand und gleiche Äußerung ergeben denselben neuen Zustand und
 * dieselben Wirkungen. Kein Zugriff auf React, DOM, Netz oder Datenbank.
 */
export function decide(
  state: BausteinLifecycleState,
  utterance: { text: string; now: number },
  context: LifecycleContext,
): { state: BausteinLifecycleState; effects: LifecycleEffect[] } {
  const classification = classifyUtterance({
    text: utterance.text,
    now: utterance.now,
    fillSession: state.fillSession,
    activeBaustein: summaryOf(state),
    activeSelections: state.selections,
    anchor: state.anchor,
    autoIntegrate: context.autoIntegrate,
    lastInsert: context.lastInsert,
    currentText: context.currentText,
    templates: context.templates,
  });

  const result = applyClassification(state, classification, utterance, context);

  // Zwei Felder werden hier abschließend gepflegt, damit sie nicht in jedem
  // Zweig wiederholt werden müssen:
  //
  // - **Anker** gilt für **eine** Äußerung. Hat eine Auswahl ihn gerade gesetzt,
  //   bleibt er stehen; jede andere Äußerung verbraucht ihn.
  // - **Leerlauf** wird faul geprüft (kein Zeitgeber), aber im Zustand geführt,
  //   damit die Anzeige ihn zeigen kann.
  return {
    state: {
      ...result.state,
      anchor: classification.kind === 'selection' ? result.state.anchor : null,
      idleExpired: result.state.fillSession
        ? isFillIdle(result.state.fillSession, utterance.now)
        : false,
    },
    effects: result.effects,
  };
}

function applyClassification(
  state: BausteinLifecycleState,
  classification: ReturnType<typeof classifyUtterance>,
  utterance: { text: string; now: number },
  context: LifecycleContext,
): { state: BausteinLifecycleState; effects: LifecycleEffect[] } {
  switch (classification.kind) {
    // ── Füll-Modus ────────────────────────────────────────────────────────────
    case 'fill-continue':
    case 'fill-apply': {
      if (!state.fillSession) {
        // Kann nicht eintreten (die Einordnung setzt einen Füll-Modus voraus);
        // die Äußerung darf trotzdem nicht verschwinden.
        return { state, effects: [{ kind: 'dictation', text: utterance.text }] };
      }

      const outcome = applyFillUtterance(state.fillSession, classification.text, utterance.now);
      if (outcome.kind === 'collect') {
        return {
          state: { ...state, fillSession: outcome.session, idleExpired: false },
          effects: [{ kind: 'show-preview' }],
        };
      }

      const inserted: LifecycleEffect = {
        kind: 'insert-baustein',
        result: outcome.session.result,
        selections: outcome.session.selectedOptionals,
        // „fertig“ **und** „abbrechen“ schließen den Baustein (ADR-0004):
        // Abbrechen heißt „ich will hier raus“, nicht „behalte mich hier“.
        // Bei `absorb`/`leave` bleiben offene Stellen aktiv.
        closeAfterInsert: outcome.kind === 'complete' || outcome.kind === 'abort',
        reason: reasonForOutcome(outcome.kind),
      };

      const nextState: BausteinLifecycleState = {
        ...state,
        fillSession: null,
        selections: outcome.session.selectedOptionals,
        idleExpired: false,
      };

      // Nur beim Themenwechsel gehört die Äußerung noch dem normalen Diktat.
      // Bei `absorb` steckt der Rest bereits im eingesetzten Baustein.
      if (outcome.kind === 'leave') {
        return withLog(
          {
            state: nextState,
            effects: [inserted, { kind: 'dictation', text: utterance.text }],
          },
          outcome.session.result,
        );
      }
      return withLog({ state: nextState, effects: [inserted] }, outcome.session.result);
    }

    // ── Füll-Modus endet, Äußerung zählt neu ──────────────────────────────────
    case 'fill-end': {
      if (!state.fillSession) {
        return { state, effects: [{ kind: 'dictation', text: utterance.text }] };
      }
      const ended = state.fillSession;
      const inserted: LifecycleEffect = {
        kind: 'insert-baustein',
        result: ended.result,
        selections: ended.selectedOptionals,
        closeAfterInsert: false,
        reason:
          classification.reason === 'idle'
            ? 'Füll-Modus beendet (Leerlauf)'
            : 'Füll-Modus beendet (neuer Baustein)',
      };
      // Das Einsetzen verändert `lastInsert` und den Textlauf — deshalb wird die
      // Äußerung mit dem **neuen** Stand erneut eingeordnet.
      const nested = applyClassification(
        { ...state, fillSession: null, idleExpired: false },
        classifyUtterance({
          text: utterance.text,
          now: utterance.now,
          fillSession: null,
          activeBaustein: summaryOf(state),
          activeSelections: state.selections,
          anchor: null,
          autoIntegrate: context.autoIntegrate,
          lastInsert: context.lastInsert,
          currentText: context.currentText,
          templates: context.templates,
        }),
        utterance,
        context,
      );
      return withLog(
        { state: nested.state, effects: [inserted, ...nested.effects] },
        ended.result,
      );
    }

    // ── Aktiver Baustein ohne Füll-Modus ──────────────────────────────────────
    case 'selection': {
      const nextState: BausteinLifecycleState = {
        ...state,
        selections: classification.selections,
        // Jede Auswahl setzt den Anker (Ticket 04 macht ihn wirksam).
        anchor: classification.matches.length > 0
          ? classification.matches[classification.matches.length - 1].index
          : state.anchor,
      };
      // „Trauma fertig“: erst wählen, dann schließen.
      const selectionEffect: LifecycleEffect = {
        kind: 'apply-selection',
        selections: classification.selections,
        matches: classification.matches,
        remainder: classification.remainder,
        appendOnly: context.appendOnly ?? false,
        source: 'keyword',
      };
      if (classification.command) {
        return {
          state: { ...nextState, activeBaustein: null, anchor: null },
          effects: [{ kind: 'show-preview' }, selectionEffect, ...closeEffects()],
        };
      }
      return { state: nextState, effects: [{ kind: 'show-preview' }, selectionEffect] };
    }

    // ── Anker: Äußerung ohne Schlagwort gehört zum zuletzt gewählten Satz ────
    case 'anchored-annotation': {
      const sentence = state.selections[classification.anchor]?.sentence?.trim();
      if (!sentence) {
        // Kein Satz am Anker (z. B. reine Verneinungs-Markierung): Dann gibt es
        // nichts, wohin die Angabe gehört — sie bleibt Diktat, statt zu
        // verschwinden.
        return { state: { ...state, anchor: null }, effects: [{ kind: 'dictation', text: utterance.text }] };
      }

      // Die Angabe wird zur **Klammerfassung** dieses Satzes; die Einarbeitung
      // stößt `applyActiveOptionalSelections` selbst an.
      const selections: OptionalSelectionMap = {
        ...state.selections,
        [classification.anchor]: {
          ...state.selections[classification.anchor],
          annotation: classification.text,
        },
      };

      return {
        state: { ...state, selections, anchor: null },
        effects: [
          {
            kind: 'apply-selection',
            selections,
            matches: [],
            remainder: '',
            appendOnly: context.appendOnly ?? false,
            source: 'anchor',
          },
        ],
      };
    }

    case 'close':
      // Das Protokoll bleibt: Es wird nur vom Arzt geleert (ADR-0004).
      return {
        state: { ...state, activeBaustein: null, selections: {}, anchor: null },
        effects: closeEffects(),
      };

    // ── Bausteinname genannt ──────────────────────────────────────────────────
    case 'template-continue':
      // Werte gehören in den aktiven Baustein, statt ihn erneut einzusetzen.
      // Ohne Werte gibt es nichts anzuhängen — das wird protokolliert, statt die
      // Äußerung spurlos zu verwerfen.
      if (!classification.command.rawValueText.trim()) {
        return { state, effects: [{ kind: 'ignore', reason: 'keine Werte genannt' }] };
      }
      return {
        state,
        effects: [{ kind: 'append-to-run', text: classification.command.rawValueText.trim() }],
      };

    case 'template-duplicate':
      return { state, effects: [{ kind: 'ignore', reason: 'steht bereits im Text' }] };

    case 'template-start-fill': {
      const command = classification.command;
      const template = context.templates.find((candidate) => candidate.id === command.templateId);
      // Baustein nicht gefunden (veraltete Liste) oder keine Felder/Sätze:
      // nicht verlieren, einsetzen.
      const session = template ? startFillSession(template, command.rawValueText, utterance.now) : null;

      if (!template || !session) {
        // Nicht verlieren: einsetzen, was erkannt wurde.
        return withLog(
          {
            state,
            effects: [
              {
                kind: 'insert-baustein',
                result: command,
                selections: {},
                closeAfterInsert: false,
                reason: 'eingefügt',
              },
            ],
          },
          command,
        );
      }

      // Die Startäußerung enthielt schon alles („… fertig“): sofort einsetzen.
      if (session.finished) {
        return withLog(
          {
            state: { ...state, fillSession: null, idleExpired: false },
            effects: [
              {
                kind: 'insert-baustein',
                result: session.result,
                selections: session.selectedOptionals,
                closeAfterInsert: true,
                reason: 'Füll-Modus in einem Atemzug abgeschlossen',
              },
            ],
          },
          session.result,
        );
      }

      const nextState: BausteinLifecycleState = {
        ...state,
        activeBaustein: {
          id: template.id,
          name: template.name,
          content: template.content,
          formatRanges: template.formatRanges,
          optionalSentences: template.optionalSentences,
        },
        fillSession: session,
        selections: session.selectedOptionals,
        anchor: null,
        idleExpired: false,
      };

      const effects: LifecycleEffect[] = [{ kind: 'show-preview' }];
      // Prosa **vor** dem Befehl gehört zum Diktat und wird sofort übernommen;
      // der Baustein selbst erst am Ende des Füll-Modus.
      if (command.before.trim()) {
        effects.push({ kind: 'append-to-run', text: command.before.trim() });
      }
      return { state: nextState, effects };
    }

    case 'template-insert':
      return withLog(
        {
          state,
          effects: [
            {
              kind: 'insert-baustein',
              result: classification.command,
              selections: {},
              closeAfterInsert: false,
              reason: 'eingefügt',
            },
          ],
        },
        classification.command,
      );

    // ── Diktat ────────────────────────────────────────────────────────────────
    case 'dictation':
    default:
      return { state, effects: [{ kind: 'dictation', text: utterance.text }] };
  }
}

/**
 * Was ein Abschluss mit sich bringt.
 *
 * **Die Reihenfolge ist die Aussage: erst schließen, dann einarbeiten.**
 *
 * Solange der Baustein aktiv ist, hält `flushAnnotationIntegration` die
 * Klammer-Einschübe bewusst zurück (der Baustein-Pfad würde sie überspringen).
 * Stand das Einarbeiten vor dem Schließen, traf es den Baustein noch **aktiv**
 * an: Die Aufträge wurden verworfen und erneut eingereiht, danach wurde
 * geschlossen — und niemand stieß sie wieder an. Ergebnis: „(positiv)“ und
 * „(negativ)“ blieben dauerhaft stehen (gemeldet 23.10.2026).
 *
 * Danach der leere Freitext-Block: Er würde sonst zum Ziel der Einarbeitung.
 */
function closeEffects(): LifecycleEffect[] {
  return [
    { kind: 'close-baustein' },
    { kind: 'integrate-annotations' },
    { kind: 'open-empty-freetext' },
  ];
}

function reasonForOutcome(kind: 'complete' | 'absorb' | 'abort' | 'leave'): string {
  switch (kind) {
    case 'complete':
      return 'Füll-Modus abgeschlossen';
    case 'absorb':
      return 'Füll-Modus beendet (Diktat in derselben Ansage)';
    case 'abort':
      return 'Füll-Modus abgebrochen';
    case 'leave':
      return 'Füll-Modus beendet (Themenwechsel)';
  }
}
