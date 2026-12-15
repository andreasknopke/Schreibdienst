/**
 * Transkriptions-Pipeline (deep module).
 *
 * EIN Interface für alle Transkriptions-Pfade (Live-Route, Worker, Re-Correct):
 *
 *   transcribe(audio, options) -> { text, segments, language, provider }
 *
 * Die Pipeline kapselt alles, was die Provider-Adapter brauchen:
 * - WhisperX (Gradio-Variante bei :7860, sonst FastAPI)
 * - Mistral Cloud (voxtral-mini-latest)
 * - Voxtral Lokal (vLLM, HTTP /v1/audio/transcriptions)
 *
 * Enthalten (vorher dupliziert in app/api/transcribe/route.ts und
 * lib/dictationProcessor.ts):
 * - parseGradioSSE: SSE-Antworten der Gradio-API parsen
 * - Gradio-Session-Cache (5 min TTL, Re-Auth bei 401/403)
 * - detectAndRemoveRepetition: Halluzinations-Bereinigung (Wiederholungsmuster)
 * - collapseRepeatedWordLoops: bereinigt STT-Wortschleifen (z. B. „Verlaufsverlaufs…“)
 * - Prompt-Halluzinations-Retry: wenn die Transkription nur Wörter aus dem
 *   initial_prompt wiederholt, wird einmal ohne Prompt transkribiert
 *
 * Es gibt bewusst KEIN Provider-Fallback: schlägt ein Provider fehl, schlägt
 * der Aufruf fehl. (Das alte ElevenLabs-/Mistral-Fallback ist entfernt.)
 *
 * deps.fetch ist als Test-Naht injizierbar (Vorbild: lib/llmClient.ts).
 */

import { normalizeAudioForWhisper } from '@/lib/audioCompression';
import { collapseRepeatedWordLoops } from '@/lib/repetitionCleanup';
import { getVoxtralLocalBaseUrl, getVoxtralLocalModelName } from '@/lib/configDb';

export type TranscriptionProviderId = 'whisperx' | 'mistral' | 'voxtral_local';

export interface SegmentWord {
  word: string;
  start: number;
  end: number;
}

export interface Segment {
  text: string;
  start: number;
  end: number;
  words?: SegmentWord[];
  score?: number | null;
}

export interface TranscriptionPipelineResult {
  text: string;
  segments: Segment[];
  language: string;
  provider: TranscriptionProviderId;
}

export interface TranscribeOptions {
  /** Dateiname für den Upload (z.B. "audio.webm" oder "utterance.wav"). */
  filename: string;
  /** Provider-Auswahl. */
  provider: TranscriptionProviderId;
  /** Wörterbuch-Begriffe + VAD-Kontext als initial_prompt (nur WhisperX). */
  initialPrompt?: string;
  /** WhisperX: 'turbo' ohne Alignment, 'precision'/'auto' mit Alignment. */
  speedMode?: 'turbo' | 'precision' | 'auto';
  /** WhisperX: Modell-Override (z.B. für Double Precision). */
  whisperModel?: string;
  /** Voxtral Lokal: feinabgestimmtes Modell verwenden. */
  voxtralUseFinetune?: boolean;
  /** Voxtral Lokal: zweiten Endpoint (VOXTRAL_LOCAL_URL2) verwenden. */
  useVoxtralUrl2?: boolean;
  /** Für Tests: fetch-Implementation ersetzen. */
  fetch?: typeof globalThis.fetch;
}

// ============================================================
// Hilfsfunktionen (intern)
// ============================================================

/**
 * Parst eine Gradio SSE-Antwort und extrahiert Daten oder Fehler.
 * SSE Format:
 *   event: complete\ndata: [...] - Erfolg
 *   event: error\ndata: {...} - Fehler mit Details
 *   event: error\ndata: null - Fehler ohne Details
 */
export function parseGradioSSE(sseText: string): { success: boolean; data?: any; error?: string } {
  console.log(`[Gradio SSE] Raw response (${sseText.length} chars):\n${sseText.substring(0, 1000)}`);

  const lines = sseText.split('\n');
  let currentEvent = '';
  let currentData = '';

  for (const line of lines) {
    if (line.startsWith('event:')) {
      currentEvent = line.substring(6).trim();
    } else if (line.startsWith('data:')) {
      currentData = line.substring(5).trim();
    }
  }

  console.log(`[Gradio SSE] Parsed - Event: "${currentEvent}", Data preview: ${currentData.substring(0, 200)}`);

  if (currentEvent === 'error') {
    let errorMessage = 'Unknown Gradio error';

    if (currentData && currentData !== 'null') {
      try {
        const errorObj = JSON.parse(currentData);
        errorMessage = errorObj.message || errorObj.error || errorObj.detail || JSON.stringify(errorObj);
      } catch {
        errorMessage = currentData;
      }
    }

    console.error(`[Gradio SSE] ✗ Error event received: ${errorMessage}`);
    return { success: false, error: errorMessage };
  }

  if (currentEvent === 'complete' || currentData.startsWith('[')) {
    const dataMatch = sseText.match(/data:\s*(\[.*\])/s);
    if (dataMatch) {
      try {
        const data = JSON.parse(dataMatch[1]);
        return { success: true, data };
      } catch (e) {
        console.error(`[Gradio SSE] ✗ Failed to parse data JSON: ${e}`);
        return { success: false, error: `JSON parse error: ${e}` };
      }
    }
  }

  console.error(`[Gradio SSE] ✗ Unexpected response format. Event: "${currentEvent}", Data: "${currentData.substring(0, 100)}"`);
  return { success: false, error: `Unexpected SSE format: event=${currentEvent}, data=${currentData.substring(0, 100)}` };
}

/**
 * Erkennt und entfernt Whisper-Halluzinationen (Wiederholungsmuster)
 * z.B. "Das ist ein Test, das ist ein Test, das ist ein Test" -> "Das ist ein Test"
 * z.B. "keine Mittellinien, keine Mittellinne" -> "keine Mittellinienverschiebung"
 */
export function detectAndRemoveRepetition(text: string): string {
  if (!text || text.length < 20) return text;

  const normalized = text.toLowerCase().trim();

  // 1. Erkenne ähnliche aufeinanderfolgende Phrasen
  const parts = text.split(/[,،]+/).map(p => p.trim());
  if (parts.length >= 2) {
    const uniqueParts: string[] = [];
    for (const part of parts) {
      if (!part) continue;
      const isDuplicate = uniqueParts.some(existing => {
        const existingLower = existing.toLowerCase();
        const partLower = part.toLowerCase();
        if (existingLower === partLower) return true;
        const minLen = Math.min(existingLower.length, partLower.length);
        const maxLen = Math.max(existingLower.length, partLower.length);
        if (minLen > 5 && minLen / maxLen > 0.7) {
          const existingWords = existingLower.split(/\s+/);
          const partWords = partLower.split(/\s+/);
          const commonWords = existingWords.filter((w, i) => partWords[i] === w);
          if (commonWords.length >= Math.min(existingWords.length, partWords.length) * 0.6) {
            return true;
          }
        }
        return false;
      });

      if (!isDuplicate) {
        uniqueParts.push(part);
      }
    }

    if (uniqueParts.length < parts.length) {
      return uniqueParts.join(', ');
    }
  }

  // 2. Suche nach exakten Wiederholungsmustern unterschiedlicher Längen
  for (let patternLen = 5; patternLen <= Math.floor(normalized.length / 2); patternLen++) {
    const pattern = normalized.substring(0, patternLen);

    let count = 0;
    let pos = 0;
    while (pos < normalized.length) {
      const nextOccurrence = normalized.indexOf(pattern, pos);
      if (nextOccurrence === -1) break;
      count++;
      pos = nextOccurrence + 1;
    }

    if (count >= 3) {
      let endPos = patternLen;
      const punctuation = ['.', ',', '!', '?', ';', ':'];
      for (let i = patternLen; i < text.length; i++) {
        if (punctuation.includes(text[i])) {
          endPos = i + 1;
          break;
        }
        if (text.substring(i).toLowerCase().startsWith(pattern)) {
          break;
        }
        endPos = i + 1;
      }

      const cleaned = text.substring(0, endPos).trim();
      return cleaned.replace(/,\s*$/, '');
    }
  }

  return text;
}

/**
 * Prüft, ob die Transkription nur aus Wörtern des initial_prompt besteht
 * (Whisper-Halluzination). In dem Fall lohnt ein Versuch ohne Prompt.
 */
export function looksLikePromptParrot(text: string, initialPrompt: string): boolean {
  const promptWords = initialPrompt.split(',').map(w => w.trim().toLowerCase());
  const transcriptionWords = text.toLowerCase().split(/\s+/);

  const uniqueTranscriptionWords = [...new Set(transcriptionWords)] as string[];
  const allWordsFromPrompt = uniqueTranscriptionWords.every((word: string) =>
    promptWords.some(promptWord => promptWord.includes(word) || word.includes(promptWord))
  );

  return allWordsFromPrompt && transcriptionWords.length > 2 && uniqueTranscriptionWords.length <= 3;
}

// ============================================================
// Gradio-Session-Cache
// ============================================================

let gradioSessionCache: {
  cookie: string;
  timestamp: number;
  url: string;
} | null = null;
const SESSION_MAX_AGE = 5 * 60 * 1000; // 5 Minuten

function getGradioAuthEnv(): { authUser: string; authPass: string } {
  const authUser = process.env.WHISPER_AUTH_USERNAME || '';
  let authPass = process.env.WHISPER_AUTH_PASSWORD || '';

  // Fallback: Passwort über env-Variablen-Namen finden (umgeht fehlerhafte Namen)
  if (!authPass) {
    const whisperEnvVars = Object.keys(process.env).filter(k => k.includes('WHISPER'));
    for (const key of whisperEnvVars) {
      if (key.includes('PASSWORD')) {
        authPass = process.env[key] || '';
      }
    }
  }

  return { authUser, authPass };
}

async function loginGradio(
  fetchImpl: typeof globalThis.fetch,
  whisperUrl: string,
): Promise<string> {
  const { authUser, authPass } = getGradioAuthEnv();

  console.log(`[Gradio Auth] ===== LOGIN ATTEMPT =====`);
  console.log(`[Gradio Auth] URL: ${whisperUrl}/login`);
  console.log(`[Gradio Auth] Username: "${authUser || '(not set)'}"`);
  console.log(`[Gradio Auth] Password: "${authPass ? authPass.substring(0, 3) + '***' : '(not set)'}"`);

  const loginRes = await fetchImpl(`${whisperUrl}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `username=${encodeURIComponent(authUser)}&password=${encodeURIComponent(authPass || '')}`,
  });

  if (!loginRes.ok) {
    const errorText = await loginRes.text();
    throw new Error(`Gradio login failed (${loginRes.status}): ${errorText.substring(0, 100)}`);
  }

  const sessionCookie = loginRes.headers.get('set-cookie')?.split(';')[0] || '';
  console.log(`[Gradio Auth] ✓ Login successful, cookie: ${sessionCookie.substring(0, 50)}...`);
  return sessionCookie;
}

/** Liefert eine (möglicherweise gecachte) gültige Gradio-Session-Cookie. */
async function getGradioSession(
  fetchImpl: typeof globalThis.fetch,
  whisperUrl: string,
  forceFresh = false,
): Promise<string> {
  const now = Date.now();
  if (
    !forceFresh &&
    gradioSessionCache &&
    gradioSessionCache.url === whisperUrl &&
    (now - gradioSessionCache.timestamp) < SESSION_MAX_AGE
  ) {
    console.log(`[WhisperX] Using cached Gradio session`);
    return gradioSessionCache.cookie;
  }

  console.log(`[WhisperX] Creating new Gradio session`);
  const sessionCookie = await loginGradio(fetchImpl, whisperUrl);
  gradioSessionCache = { cookie: sessionCookie, timestamp: now, url: whisperUrl };
  return sessionCookie;
}

// ============================================================
// Provider-Adapter: WhisperX
// ============================================================

const MIME_TO_EXT: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/wav': 'wav',
  'audio/wave': 'wav',
  'audio/x-wav': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/aiff': 'aiff',
  'audio/x-aiff': 'aiff',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
};

/**
 * Verteilt Segment-Text auf Wörter mit gleichmäßig verteilten Timestamps
 * (Fallback wenn der Provider keine Wort-Timestamps liefert).
 */
function synthesizeWords(
  segText: string,
  segStart: number,
  segEnd: number,
): SegmentWord[] {
  const segWords = segText.trim().split(/\s+/);
  const segDuration = segEnd - segStart;
  const wordDuration = segDuration / segWords.length;
  return segWords.map((w: string, i: number) => ({
    word: w,
    start: segStart + i * wordDuration,
    end: segStart + (i + 1) * wordDuration,
  }));
}

/** Segmentlänge/Pausen, an denen eine Wortliste in Segmente zerlegt wird. */
const SEGMENT_MAX_DURATION_S = 30;
const SEGMENT_PAUSE_S = 1.0;

/** Roh-Wort einer OpenAI-kompatiblen Antwort (je nach Backend `word` oder `text`). */
interface RawWord {
  word?: string;
  text?: string;
  start?: number;
  end?: number;
}

function toSegmentWords(raw: unknown): SegmentWord[] {
  if (!Array.isArray(raw)) return [];
  const words: SegmentWord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const w = item as RawWord;
    const word = (w.word ?? w.text ?? '').trim();
    const start = Number(w.start);
    const end = Number(w.end);
    if (!word || !Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
    words.push({ word, start, end });
  }
  return words;
}

/**
 * Zerlegt eine reine Wortliste in Segmente (Satzende, Pause > 1 s oder
 * Segmentlänge > 30 s). Nötig für Backends, die nur `words[]` liefern
 * (z. B. Cohere Transcribe), weil die App Segmente mit `words[]` erwartet.
 */
function groupWordsIntoSegments(words: SegmentWord[]): Segment[] {
  const segments: Segment[] = [];
  let current: SegmentWord[] = [];

  const flush = () => {
    if (current.length === 0) return;
    segments.push({
      text: current.map((w) => w.word).join(' '),
      start: current[0].start,
      end: current[current.length - 1].end,
      words: current,
      score: null,
    });
    current = [];
  };

  for (let i = 0; i < words.length; i++) {
    current.push(words[i]);
    const next = words[i + 1];
    const sentenceEnd = /[.!?…]["'»“)\]]*$/.test(words[i].word);
    const longPause = next ? next.start - words[i].end >= SEGMENT_PAUSE_S : false;
    const tooLong = words[i].end - current[0].start >= SEGMENT_MAX_DURATION_S;
    if (!next || sentenceEnd || longPause || tooLong) flush();
  }

  return segments;
}

/**
 * Normalisiert die Zeitstempel einer OpenAI-kompatiblen Transkriptionsantwort
 * (`verbose_json`) auf das `Segment[]`-Format der Pipeline.
 *
 * Backends unterscheiden sich:
 *  - WhisperX/Voxtral: `segments[]` (mit oder ohne `words[]`)
 *  - Cohere Transcribe: nur `words[]` auf oberster Ebene, `segments` ist leer
 *
 * Fehlen Zeitstempel komplett, ist das Ergebnis `[]` (Mitlesen nicht möglich).
 */
export function normalizeTranscriptSegments(data: any): Segment[] {
  const rawSegments = Array.isArray(data?.segments) ? data.segments : [];

  if (rawSegments.length > 0) {
    const segments: Segment[] = [];
    for (const seg of rawSegments) {
      const text = typeof seg?.text === 'string' ? seg.text : '';
      let words = toSegmentWords(seg?.words);
      const start = Number(seg?.start);
      const end = Number(seg?.end);
      const hasRange = Number.isFinite(start) && Number.isFinite(end) && end > start;
      if (words.length === 0 && text.trim() && hasRange) {
        words = synthesizeWords(text, start, end);
      }
      const finalText = text.trim() || words.map((w) => w.word).join(' ');
      if (!finalText) continue;
      segments.push({
        text: finalText,
        start: hasRange ? start : (words[0]?.start ?? 0),
        end: hasRange ? end : (words[words.length - 1]?.end ?? 0),
        score: typeof seg?.score === 'number' ? seg.score : null,
        words,
      });
    }
    if (segments.length > 0) return segments;
  }

  return groupWordsIntoSegments(toSegmentWords(data?.words));
}

interface WhisperXOptions extends TranscribeOptions {
  provider: 'whisperx';
}

async function transcribeWithWhisperX(
  file: Blob,
  options: WhisperXOptions,
): Promise<TranscriptionPipelineResult> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const whisperUrl = process.env.WHISPER_SERVICE_URL || 'http://localhost:5000';
  const isGradio = whisperUrl.includes(':7860');
  const speedMode = options.speedMode || 'turbo';
  const modelToUse = options.whisperModel || process.env.WHISPER_MODEL || 'large-v3';
  const initialPrompt = options.initialPrompt;
  const filename = options.filename;

  const startTime = Date.now();
  console.log(`[WhisperX] Starting transcription - File: ${filename}, Size: ${(file.size / 1024 / 1024).toFixed(2)}MB, URL: ${whisperUrl}, Model: ${modelToUse}, Mode: ${speedMode}`);

  if (isGradio) {
    const result = await transcribeViaGradio(file, options, fetchImpl, whisperUrl, modelToUse, speedMode, initialPrompt);
    // Halluzinations-Bereinigung: Wiederholungsmuster entfernen
    const cleanedText = detectAndRemoveRepetition(result.text);
    if (cleanedText !== result.text) {
      console.warn(`[WhisperX Gradio] ⚠ Repetition detected and cleaned: "${result.text.substring(0, 50)}..." -> "${cleanedText}"`);
      return { ...result, text: cleanedText };
    }
    return result;
  }

  // FastAPI-Variante
  const upstream = new FormData();
  upstream.append('file', file, filename);
  upstream.append('language', 'de');
  upstream.append('align', speedMode === 'precision' ? 'true' : 'false');
  upstream.append('speed_mode', speedMode);

  if (initialPrompt) {
    upstream.append('initial_prompt', initialPrompt);
    console.log(`[WhisperX] Using initial_prompt with dictionary words: "${initialPrompt.substring(0, 100)}${initialPrompt.length > 100 ? '...' : ''}"`);
  }

  const res = await fetchImpl(`${whisperUrl}/transcribe`, {
    method: 'POST',
    body: upstream,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`WhisperX API error (${res.status}): ${text}`);
  }

  const data = await res.json();
  const duration = ((Date.now() - startTime) / 1000).toFixed(2);
  console.log(`[WhisperX] ✓ Transcription complete - Duration: ${duration}s, Text length: ${(data.text ?? '').length} chars, Segments: ${(data.segments || []).length}`);

  return {
    text: data.text ?? '',
    segments: data.segments || [],
    language: data.language || 'de',
    provider: 'whisperx',
  };
}

async function transcribeViaGradio(
  file: Blob,
  options: WhisperXOptions,
  fetchImpl: typeof globalThis.fetch,
  whisperUrl: string,
  modelToUse: string,
  speedMode: 'turbo' | 'precision' | 'auto',
  initialPrompt?: string,
  allowReauth = true,
): Promise<TranscriptionPipelineResult> {
  const startTime = Date.now();
  const mimeType = file.type || 'audio/webm';
  const fileExt = MIME_TO_EXT[mimeType] || 'webm';
  const filename = options.filename;

  let sessionCookie = await getGradioSession(fetchImpl, whisperUrl);

  // Step 2: Upload
  const uploadFormData = new FormData();
  uploadFormData.append('files', file, filename);

  let uploadRes = await fetchImpl(`${whisperUrl}/gradio_api/upload?upload_id=${Date.now()}`, {
    method: 'POST',
    headers: { 'Cookie': sessionCookie },
    body: uploadFormData,
  });

  // Bei 401/403: Session abgelaufen, Cache invalidieren und mit frischer Session wiederholen
  if (uploadRes.status === 401 || uploadRes.status === 403) {
    if (!allowReauth) {
      throw new Error(`Gradio upload failed (${uploadRes.status}): Session re-auth failed`);
    }
    console.log(`[WhisperX] Session expired, re-authenticating...`);
    gradioSessionCache = null;
    return transcribeViaGradio(file, options, fetchImpl, whisperUrl, modelToUse, speedMode, initialPrompt, false);
  }

  if (!uploadRes.ok) {
    const text = await uploadRes.text();
    throw new Error(`Gradio upload failed (${uploadRes.status}): ${text}`);
  }

  const uploadData = await uploadRes.json();
  const uploadedFile = uploadData[0];
  const filePath = uploadedFile?.path || uploadedFile;

  // Step 3: start_process aufrufen
  const gradioRequestBody = {
    data: [
      { path: filePath, orig_name: filename, size: file.size, mime_type: mimeType, meta: { _type: 'gradio.FileData' } },
      'German', // muss den Dropdown-Optionen entsprechen (kein ISO-Code)
      modelToUse,
      'cuda',
      initialPrompt || '',
      speedMode === 'turbo', // skip_alignment: true für Online (turbo)
    ],
  };

  const processRes = await fetchImpl(`${whisperUrl}/gradio_api/call/start_process`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Cookie': sessionCookie,
    },
    body: JSON.stringify(gradioRequestBody),
  });

  if (!processRes.ok) {
    const text = await processRes.text();
    throw new Error(`Gradio process start failed (${processRes.status}): ${text}`);
  }

  const processData = await processRes.json();
  const eventId = processData.event_id;

  // Step 4: Ergebnis über SSE-Endpoint abholen
  const resultUrl = `${whisperUrl}/gradio_api/call/start_process/${eventId}`;
  const resultRes = await fetchImpl(resultUrl, {
    headers: { 'Cookie': sessionCookie },
  });

  if (!resultRes.ok) {
    const text = await resultRes.text();
    throw new Error(`Gradio result fetch failed (${resultRes.status}): ${text}`);
  }

  const sseResult = parseGradioSSE(await resultRes.text());
  if (!sseResult.success) {
    throw new Error(`Gradio SSE error: ${sseResult.error}`);
  }

  const resultData = sseResult.data;
  let transcriptionText = '';

  const firstResult = resultData[0];
  if (typeof firstResult === 'string') {
    transcriptionText = firstResult;
  } else if (firstResult && typeof firstResult === 'object') {
    if (firstResult.value) {
      if (firstResult.value.toString().startsWith('Error')) {
        throw new Error(`WhisperX server error: ${firstResult.value}`);
      }
      transcriptionText = firstResult.value;
    }
  }

  // Segmente aus den Gradio-Ergebnissen extrahieren (für die Mitlese-Funktion).
  // Die Struktur variiert: direkter JSON-String, object.value oder Datei-Referenz.
  let segments: Segment[] = [];
  if (Array.isArray(resultData)) {
    for (let i = 0; i < resultData.length && segments.length === 0; i++) {
      const item = resultData[i];

      // Fall 1: direkter JSON-String mit Segmenten
      if (typeof item === 'string' && item.startsWith('[') && item.includes('"start"')) {
        try {
          const parsed = JSON.parse(item);
          if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].start !== undefined) {
            segments = parsed;
          }
        } catch { /* kein gültiges JSON */ }
      }

      // Fall 2: Objekt mit 'value'-Eigenschaft
      if (segments.length === 0 && item && typeof item === 'object' && item.value) {
        const val = item.value;
        if (typeof val === 'string' && val.startsWith('[')) {
          try {
            const parsed = JSON.parse(val);
            if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].start !== undefined) {
              segments = parsed;
            }
          } catch { /* kein gültiges JSON */ }
        }
      }

      // Fall 3: Datei-Referenz (JSON mit Segmenten herunterladen)
      if (segments.length === 0 && item && typeof item === 'object' && (item.path || item.url)) {
        const fileUrl = item.url || '';
        const filePathRef = item.path || '';
        if (fileUrl && (filePathRef.endsWith('.json') || filePathRef.includes('segment') || filePathRef.includes('output.json'))) {
          try {
            const fileRes = await fetchImpl(fileUrl, { headers: { 'Cookie': sessionCookie } });
            if (fileRes.ok) {
              const parsed = JSON.parse(await fileRes.text());
              if (Array.isArray(parsed) && parsed.length > 0) {
                segments = parsed;
              }
            }
          } catch (e) {
            console.warn(`[WhisperX Gradio] Failed to download segments file: ${e}`);
          }
        }
      }
    }
  }

  const duration = ((Date.now() - startTime) / 1000).toFixed(2);
  console.log(`[WhisperX Gradio] ✓ Transcription complete - Duration: ${duration}s, Text length: ${transcriptionText.length} chars`);

  return {
    text: transcriptionText,
    segments,
    language: 'de',
    provider: 'whisperx',
  };
}

// ============================================================
// Provider-Adapter: Mistral Cloud
// ============================================================

async function transcribeWithMistral(
  file: Blob,
  options: TranscribeOptions,
): Promise<TranscriptionPipelineResult> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const apiKey = process.env.MISTRAL_API_KEY;
  if (!apiKey) {
    throw new Error('MISTRAL_API_KEY not configured');
  }

  const startTime = Date.now();

  // Für Mistral immer nach WAV normalisieren (zuverlässigste Kompatibilität)
  const arrayBuffer = await file.arrayBuffer();
  let audioBuffer = Buffer.from(arrayBuffer);
  let mimeType = file.type || 'audio/webm';

  const { data: normalizedData, mimeType: normalizedMime, normalized } =
    await normalizeAudioForWhisper(audioBuffer, mimeType);
  if (normalized) {
    audioBuffer = Buffer.from(normalizedData);
    mimeType = normalizedMime;
  }

  const formData = new FormData();
  const audioFile = new File([audioBuffer], 'audio.wav', { type: mimeType });
  formData.append('file', audioFile);
  // voxtral-mini-latest ist für reine Transkription optimiert (nicht voxtral-small-latest!)
  formData.append('model', 'voxtral-mini-latest');
  formData.append('language', 'de');
  // Segment-Timestamps für Mitlesen-Feature
  formData.append('timestamp_granularities[]', 'segment');

  const res = await fetchImpl('https://api.mistral.ai/v1/audio/transcriptions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
    },
    body: formData,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Mistral API error (${res.status}): ${text}`);
  }

  const data = await res.json();
  const transcriptionText = data.text || '';

  // Segmente mit Timestamps übernehmen; fehlende Wort-Timestamps gleichmäßig verteilen
  let segments: Segment[] = [];
  if (Array.isArray(data.segments)) {
    segments = data.segments.map((seg: any) => {
      let words = seg.words;
      if (!words || words.length === 0) {
        words = synthesizeWords(seg.text.trim(), seg.start, seg.end);
      }
      return {
        text: seg.text,
        start: seg.start ?? 0,
        end: seg.end ?? 0,
        score: seg.score ?? null,
        words,
      };
    });
  }

  const duration = ((Date.now() - startTime) / 1000).toFixed(2);
  console.log(`[Mistral] ✓ Transcription complete - Duration: ${duration}s, Text length: ${transcriptionText.length} chars, Segments: ${segments.length}`);

  return {
    text: transcriptionText,
    segments,
    language: data.language || 'de',
    provider: 'mistral',
  };
}

// ============================================================
// Provider-Adapter: Voxtral Lokal (vLLM, HTTP chunk)
// ============================================================

async function transcribeWithVoxtralLocal(
  file: Blob,
  options: TranscribeOptions,
): Promise<TranscriptionPipelineResult> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const baseUrl = getVoxtralLocalBaseUrl(options.useVoxtralUrl2);
  const modelName = getVoxtralLocalModelName(options.voxtralUseFinetune);

  const startTime = Date.now();

  const arrayBuffer = await file.arrayBuffer();
  let audioBuffer = Buffer.from(arrayBuffer);
  let mimeType = file.type || 'audio/webm';

  // Voxtral/vLLM unterstützt WAV, Ogg/Opus und MP4 nativ – WebM und unbekannte
  // Container führen sonst zu "unsupported audio stream". Diese Formate werden
  // vorab per FFmpeg nach WAV normalisiert.
  const voxtralSupportedMimeTypes = new Set([
    'audio/wav',
    'audio/wave',
    'audio/x-wav',
    'audio/ogg',
    'audio/opus',
    'audio/mp4',
    'audio/x-m4a',
    'audio/mpeg',
    'audio/mp3',
  ]);
  if (!voxtralSupportedMimeTypes.has(mimeType)) {
    console.log(`[Voxtral-Local] ${mimeType} not supported by vLLM, normalizing to WAV...`);
    const { data: normalizedData, mimeType: normalizedMime, normalized } =
      await normalizeAudioForWhisper(audioBuffer, mimeType);
    if (normalized) {
      audioBuffer = Buffer.from(normalizedData);
      mimeType = normalizedMime;
    }
    console.log(`[Voxtral-Local] Normalization ${normalized ? 'succeeded' : 'skipped (FFmpeg unavailable or failed)'} - now ${mimeType}`);
  }

  // vLLM OpenAI-kompatible API: POST /v1/audio/transcriptions
  //
  // Zeitstempel (Mitlesen) gibt es nur mit response_format=verbose_json.
  // Je nach Backend kommen sie als segments[] (Voxtral/Whisper) oder nur als
  // words[] (Cohere Transcribe) zurück – normalizeTranscriptSegments()
  // vereinheitlicht beides.
  const buildForm = (responseFormat: 'json' | 'verbose_json') => {
    const form = new FormData();
    const audioFile = new File([audioBuffer], 'audio.wav', { type: mimeType });
    form.append('file', audioFile);
    // Modell muss exakt dem vLLM-Modellnamen entsprechen
    form.append('model', modelName);
    form.append('language', 'de');
    form.append('response_format', responseFormat);
    if (responseFormat === 'verbose_json') {
      form.append('timestamp_granularities[]', 'segment');
      form.append('timestamp_granularities[]', 'word');
    }
    // temperature 0.0: Greedy-Decoding (deterministisch, keine Sampling-Varianz)
    form.append('temperature', '0.0');
    return form;
  };

  // Wörterbuch-Begriffe werden bewusst NICHT gesendet: Bei Voxtral Mini 3B
  // verursacht das prompt-Feld Halluzinationen und Kommentare.

  let responseFormat: 'json' | 'verbose_json' = 'verbose_json';
  let res = await fetchImpl(`${baseUrl}/v1/audio/transcriptions`, {
    method: 'POST',
    body: buildForm(responseFormat),
  });

  if (!res.ok && (res.status === 400 || res.status === 422)) {
    // Ältere vLLM-Builds ohne verbose_json/Zeitstempel: Text ohne Timestamps retten.
    const errText = await res.text();
    console.warn(
      `[Voxtral-Local] verbose_json abgelehnt (${res.status}): ${errText.slice(0, 200)} – Fallback auf response_format=json`,
    );
    responseFormat = 'json';
    res = await fetchImpl(`${baseUrl}/v1/audio/transcriptions`, {
      method: 'POST',
      body: buildForm(responseFormat),
    });
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Voxtral-Local API error (${res.status}): ${text}`);
  }

  const data = await res.json();
  const transcriptionText = data.text || '';

  // Diagnose Satzzeichen: exakt das, was das Modell liefert – vor jeder
  // Bereinigung durch die App. JSON.stringify macht Leerzeichen und ein
  // fehlendes/gesetztes Satzzeichen am Ende eindeutig sichtbar.
  if (process.env.TRANSCRIBE_LOG_RAW !== '0') {
    const rawWords = Array.isArray(data.words) ? data.words : [];
    const rawSegments = Array.isArray(data.segments) ? data.segments : [];
    const tail = rawWords.slice(-3).map((w: any) => w?.word ?? w?.text ?? '?');
    console.log(
      `[Voxtral-Local] Rohtranskription (${responseFormat}, Modell=${modelName}): ${JSON.stringify(transcriptionText)}` +
        ` | segments=${rawSegments.length}, words=${rawWords.length}` +
        (tail.length ? `, letzte Wörter=${JSON.stringify(tail)}` : ''),
    );
  }

  const segments = normalizeTranscriptSegments(data);

  const duration = ((Date.now() - startTime) / 1000).toFixed(2);
  console.log(`[Voxtral-Local] ✓ Transcription complete - Duration: ${duration}s, Text length: ${transcriptionText.length} chars, Segments: ${segments.length}`);

  return {
    text: transcriptionText,
    segments,
    language: data.language || 'de',
    provider: 'voxtral_local',
  };
}

// ============================================================
// Das Interface: transcribe()
// ============================================================

/**
 * Transkribiert ein Audio-Blob mit dem gewählten Provider.
 *
 * Whispers Prompt-Halluzinations-Schutz ist integriert: Wiederholt die
 * Transkription nur Wörter aus options.initialPrompt, wird einmal ohne
 * Prompt transkribiert.
 *
 * Ein Provider-Fehler wird als Fehler geworfen (kein stiller Provider-Wechsel).
 */
export async function transcribe(
  audio: Blob,
  options: TranscribeOptions,
): Promise<TranscriptionPipelineResult> {
  let result = await transcribeOnce(audio, options);

  // Prompt-Halluzination: Die Transkription besteht nur aus Prompt-Wörtern
  // -> bekannter Whisper-Bug, ein Versuch ohne initial_prompt lohnt.
  if (
    options.provider === 'whisperx' &&
    options.initialPrompt &&
    result.text &&
    looksLikePromptParrot(result.text, options.initialPrompt)
  ) {
    console.warn(`[TranscriptionPipeline] Detected Whisper hallucination (repeating prompt words). Retrying without initial_prompt...`);
    result = await transcribeOnce(audio, { ...options, initialPrompt: undefined });
  }

  // Endlosschleifen des STT-Modells (z. B. „Verlaufsverlaufsverlaufs…“)
  // bereinigen – gilt für alle Provider.
  if (result.text) {
    const cleaned = collapseRepeatedWordLoops(result.text);
    if (cleaned !== result.text) {
      console.warn(`[TranscriptionPipeline] ⚠ Wortschleife erkannt und bereinigt: "${result.text.slice(0, 80)}..." -> "${cleaned.slice(0, 80)}..."`);
      result = { ...result, text: cleaned };
    }
  }

  return result;
}

async function transcribeOnce(
  audio: Blob,
  options: TranscribeOptions,
): Promise<TranscriptionPipelineResult> {
  switch (options.provider) {
    case 'mistral':
      return transcribeWithMistral(audio, options);
    case 'voxtral_local':
      return transcribeWithVoxtralLocal(audio, options);
    case 'whisperx':
    default:
      return transcribeWithWhisperX(audio, { ...options, provider: 'whisperx' });
  }
}
