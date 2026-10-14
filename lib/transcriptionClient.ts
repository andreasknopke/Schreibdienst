// Client-seitiger Zugriff auf /api/transcribe.
//
// Bündelt den Aufbau des FormData-Bodys, den AbortController-Timeout, die
// Retry-Logik mit Backoff und die Kürzung der Server-Fehlermeldung. Die
// React-Komponente (app/page.tsx) ruft nur noch diese Funktionen auf und
// kümmert sich selbst um Fehleranzeige im UI.

import { fetchWithDbToken } from './fetchWithDbToken';

export interface TranscribeRequestOptions {
  /** Benutzername für die Transkriptions-Statistik (optional). */
  username?: string | null;
  /** Aktives Wörterbuch-Set (optional). */
  dictionarySet?: string;
  /** Steuerwort-Kontext für die Utterance (nur VAD-Pfad). */
  promptContext?: string;
  /** Länge des Audios in Sekunden (für Statistik, optional). */
  audioDurationSeconds?: number;
  /** true = Live-Chunk (keine Statistik), false = finaler Durchlauf. */
  statsEvent?: boolean;
  /** Dateiname im FormData-Feld "file". */
  filename?: string;
}

export interface TranscribeClientDeps {
  /** Fetch-Implementierung (Test-Seam); Standard: fetchWithDbToken. */
  fetch?: (url: string | URL | Request, options?: RequestInit) => Promise<Response>;
}

const DEFAULT_TIMEOUT_MS = 45000; // 45s pro Versuch (Utterances können lang sein)
const MAX_ATTEMPTS = 3;
const ERROR_DETAIL_LIMIT = 300;

function buildForm(
  blob: Blob,
  opts: TranscribeRequestOptions,
  filename: string
): FormData {
  const fd = new FormData();
  fd.append('file', blob, filename);
  if (opts.username) {
    fd.append('username', opts.username);
  }
  if (opts.dictionarySet) {
    fd.append('dictionarySet', opts.dictionarySet);
  }
  // Online-Diktat: Turbo-Modus (kein Alignment, schnellere Antwort)
  fd.append('speed_mode', 'turbo');
  if (opts.statsEvent !== undefined) {
    fd.append('stats_event', opts.statsEvent ? 'true' : 'false');
  }
  if (opts.audioDurationSeconds && opts.audioDurationSeconds > 0) {
    fd.append('audio_duration_seconds', String(opts.audioDurationSeconds));
  }
  if (opts.promptContext) {
    fd.append('prompt_context', opts.promptContext);
  }
  return fd;
}

function truncateError(message: string): string {
  return message.length > ERROR_DETAIL_LIMIT
    ? `${message.slice(0, ERROR_DETAIL_LIMIT)}…`
    : message;
}

/**
 * Einzelner Transkriptions-Aufruf ohne Retry. Wirft bei HTTP-Fehlern einen
 * Error mit (gekürzter) Server-Fehlermeldung, damit die Aufruferstelle die
 * tatsächliche Ursache im UI zeigen kann.
 */
export async function transcribeOnce(
  blob: Blob,
  opts: TranscribeRequestOptions = {},
  deps: TranscribeClientDeps = {}
): Promise<{ text: string }> {
  const doFetch = deps.fetch ?? fetchWithDbToken;
  const res = await doFetch('/api/transcribe', {
    method: 'POST',
    body: buildForm(blob, opts, opts.filename ?? 'audio.webm'),
  });
  if (!res.ok) {
    let serverMessage = '';
    try {
      const errorData = await res.json();
      serverMessage = errorData?.message || errorData?.error || '';
    } catch {
      // Antwort war kein JSON – dann reicht der Status.
    }
    const detail =
      serverMessage && typeof serverMessage === 'string'
        ? `: ${truncateError(serverMessage)}`
        : '';
    throw new Error(`Transkription fehlgeschlagen (${res.status})${detail}`);
  }
  const data = await res.json();
  logPhoneticDebug(data);
  return { text: data.text || '' };
}

/**
 * Macht den Phone-Kanal in der Browser-Konsole sichtbar: Status-Debug und die
 * komplette Phone-Kette des Chunks (v. a. im Diagnose-Mode PHONEM_LOG_PHONES,
 * damit die Akustik ohne Server-Log nachvollziehbar ist).
 */
function logPhoneticDebug(data: {
  phoneticDebug?: string;
  phoneticPhones?: unknown;
}): void {
  if (typeof data.phoneticDebug === 'string' && data.phoneticDebug) {
    console.log(`[Confusable] Status: ${data.phoneticDebug}`);
  }
  if (Array.isArray(data.phoneticPhones) && data.phoneticPhones.length > 0) {
    console.log(`[Confusable] Phone (${data.phoneticPhones.length}): ${data.phoneticPhones.join(' ')}`);
  }
}

/**
 * Transkribiert eine Utterance mit Retry-Logik (3 Versuche, exponentielles
 * Backoff 500/2000ms, 45s Timeout pro Versuch). Wirft erst nach allen Versuchen.
 */
export async function transcribeUtteranceWithRetry(
  wavBlob: Blob,
  promptContext: string,
  opts: TranscribeRequestOptions = {},
  deps: TranscribeClientDeps = {}
): Promise<{ text: string }> {
  const doFetch = deps.fetch ?? fetchWithDbToken;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    try {
      const res = await doFetch('/api/transcribe', {
        method: 'POST',
        body: buildForm(wavBlob, { ...opts, promptContext }, 'utterance.wav'),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!res.ok) {
        let serverMessage = '';
        try {
          const errorData = await res.json();
          serverMessage = errorData?.message || errorData?.error || '';
        } catch {
          // Antwort war kein JSON – dann reicht der Status.
        }
        if (serverMessage && typeof serverMessage === 'string') {
          throw new Error(`HTTP ${res.status}: ${truncateError(serverMessage)}`);
        }
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      logPhoneticDebug(data);
      return { text: data.text || '' };
    } catch (err: unknown) {
      clearTimeout(timeout);
      lastError = err;
      const isAbort = (err as { name?: string })?.name === 'AbortError';
      const msg = (err as { message?: string })?.message || String(err);
      console.warn(
        `[VAD] Transkriptions-Versuch ${attempt}/${MAX_ATTEMPTS} fehlgeschlagen${isAbort ? ' (Timeout)' : ''}: ${msg}`
      );
      if (attempt < MAX_ATTEMPTS) {
        // Exponentielles Backoff: 500ms, 2000ms
        await new Promise((r) => setTimeout(r, 500 * attempt * attempt));
      }
    }
  }
  throw lastError ?? new Error('Transkription nach mehreren Versuchen fehlgeschlagen');
}
