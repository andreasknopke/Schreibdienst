/**
 * Verlauf der KI-Chat-Anweisungen.
 *
 * Der Chat („✨ Abschnitt/Brief bearbeiten…“) ist zustandslos: Nach dem Absenden
 * ist die Anweisung weg. Wer dieselbe Formulierung später noch einmal braucht,
 * muss sie neu tippen oder diktieren. Dieser Verlauf hält die letzten
 * Anweisungen fest — aufklappbar, damit er die Werkzeugleiste nicht füllt
 * (Wunsch 28.10.2026).
 *
 * **Was hier drinsteckt** (und damit die Aufrufer nicht interessiert):
 * Begrenzung, Zusammenfassen gleicher Anweisungen, Aufräumen der Speicherform
 * und die Zeitbeschriftung. Der Aufrufer kennt nur eine Liste von Einträgen.
 *
 * **Was bewusst NICHT gespeichert wird:** das Modellergebnis. Es kann beliebig
 * lang sein, enthält Patiententext und hat im Verlauf keinen Nutzen — dort
 * steht nur, **was** gefragt wurde und **was damit passiert ist**.
 */

/** Wie ist die Anweisung ausgegangen? */
export type AiChatHistoryStatus = 'ok' | 'error';

/**
 * Was ist mit dem Ergebnis passiert? Nur zur Anzeige — der Verlauf ändert
 * damit nichts am Text.
 */
export type AiChatHistoryOutcome = 'apply' | 'copy' | 'ask';

export interface AiChatHistoryEntry {
  /** Eindeutig nur innerhalb der Liste — keine Datenbank-ID. */
  id: string;
  /** Die abgeschickte Anweisung, bereits getrimmt. */
  prompt: string;
  status: AiChatHistoryStatus;
  /** Nur bei `status === 'ok'` gesetzt. */
  outcome?: AiChatHistoryOutcome;
  /** Zeitpunkt des Absendens (ms seit Epoche). */
  createdAt: number;
}

/** So viele Anweisungen bleiben erhalten. */
export const AI_CHAT_HISTORY_LIMIT = 20;

const STORAGE_KEY = 'schreibdienst:ai-chat-history';

/** Kürzt die Anweisung für die Speicherung nicht — nur die Anzeige kürzt. */
function normalizePrompt(prompt: string): string {
  return prompt.replace(/\s+/g, ' ').trim();
}

/** Macht aus einem beliebigen Wert einen gültigen Eintrag — oder `null`. */
function parseEntry(value: unknown): AiChatHistoryEntry | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const prompt = typeof raw.prompt === 'string' ? normalizePrompt(raw.prompt) : '';
  if (!prompt) return null;
  if (raw.status !== 'ok' && raw.status !== 'error') return null;
  const createdAt = typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
    ? raw.createdAt
    : null;
  if (createdAt === null) return null;
  const outcome = raw.outcome === 'apply' || raw.outcome === 'copy' || raw.outcome === 'ask'
    ? raw.outcome
    : undefined;
  const id = typeof raw.id === 'string' && raw.id
    ? raw.id
    : `${createdAt}-${prompt.length}`;
  return { id, prompt, status: raw.status, outcome, createdAt };
}

/**
 * Baut einen Eintrag. `now` ist übergebbar, damit Tests nicht von der Uhr
 * abhängen; im Betrieb bleibt es beim Aufrufzeitpunkt.
 */
export function createHistoryEntry(input: {
  prompt: string;
  status: AiChatHistoryStatus;
  outcome?: AiChatHistoryOutcome;
  now?: number;
}): AiChatHistoryEntry {
  const prompt = normalizePrompt(input.prompt);
  const now = input.now ?? Date.now();
  const id = `${now}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    prompt,
    status: input.status,
    outcome: input.status === 'ok' ? input.outcome : undefined,
    createdAt: now,
  };
}

/**
 * Legt einen Eintrag oben an.
 *
 * - Neueste zuerst (die Anzeige muss nicht sortieren).
 * - Dieselbe Anweisung direkt hintereinander wird **ersetzt** statt doppelt
 *   geführt: Wer denselben Satz zweimal abschickt, will ihn einmal im Verlauf
 *   sehen — und nicht die Liste füllen.
 * - Nach {@link AI_CHAT_HISTORY_LIMIT} Einträgen fällt der älteste heraus.
 */
export function appendHistoryEntry(
  entries: AiChatHistoryEntry[],
  entry: AiChatHistoryEntry,
  limit: number = AI_CHAT_HISTORY_LIMIT,
): AiChatHistoryEntry[] {
  if (!entry.prompt) return entries;
  const rest = entries[0]?.prompt === entry.prompt ? entries.slice(1) : entries;
  return [entry, ...rest].slice(0, Math.max(1, limit));
}

/** Liest den gespeicherten Verlauf. Fehler ergeben eine leere Liste. */
export function loadAiChatHistory(): AiChatHistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(parseEntry)
      .filter((entry): entry is AiChatHistoryEntry => entry !== null)
      .slice(0, AI_CHAT_HISTORY_LIMIT);
  } catch {
    // Kein localStorage, kaputter Inhalt, gesperrter Speicher: Der Verlauf ist
    // eine Bequemlichkeit, kein Datenverlust.
    return [];
  }
}

/** Schreibt den Verlauf. Fehler werden bewusst verschluckt. */
export function saveAiChatHistory(entries: AiChatHistoryEntry[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Speicher voll oder gesperrt — der Verlauf bleibt dann nur für diese Sitzung.
  }
}

/**
 * Zeitbeschriftung für einen Eintrag: heute `14:32`, sonst `27.10.`.
 *
 * Bewusst kurz: Der Verlauf steht in einer schmalen Werkzeugleiste, ein volles
 * Datum würde die Anweisung verdrängen.
 */
export function historyTimeLabel(createdAt: number, now: number = Date.now()): string {
  try {
    const then = new Date(createdAt);
    const today = new Date(now);
    const sameDay = then.getFullYear() === today.getFullYear()
      && then.getMonth() === today.getMonth()
      && then.getDate() === today.getDate();
    if (sameDay) {
      const hours = String(then.getHours()).padStart(2, '0');
      const minutes = String(then.getMinutes()).padStart(2, '0');
      return `${hours}:${minutes}`;
    }
    const day = String(then.getDate()).padStart(2, '0');
    const month = String(then.getMonth() + 1).padStart(2, '0');
    return `${day}.${month}.`;
  } catch {
    return '';
  }
}
