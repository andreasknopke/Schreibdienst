import { NextRequest, NextResponse } from 'next/server';
import { getRuntimeConfigWithRequest, getEffectiveOnlineService, getVoxtralLocalModelName } from '@/lib/configDb';
import { getEntriesWithRequest, type DictionaryEntry } from '@/lib/dictionaryDb';
import { normalizeAudioForWhisper } from '@/lib/audioCompression';
import { countWords, logOnlineUsageEventWithRequest } from '@/lib/onlineUsageDb';
import { mergeWithStandardDictionary } from '@/lib/standardDictionary';
import { getStandardDictEntries } from '@/lib/standardDictionaryDb';
import { loadGroupDictionaryForUser } from '@/lib/groupDictionaryDb';
import { getUserSettingsWithRequest } from '@/lib/usersDb';
import { applyFormattingControlWords } from '@/lib/textFormatting';
import { fetchPhonemize, phonemSidecarEnabled, phonemMode, phonemDelta, phonemMinSim, phonemCandidateLimit, phonemCandidateFloor } from '@/lib/phonemSidecar';
import { arbitrate, buildCandidateWords, applyAudioPhoneticHints, diagnoseArbitration, type AudioPhoneticOperation } from '@/lib/audioPhoneticMatch';

export const runtime = 'nodejs';

const WAV_HEADER_BYTES = 44;
const WAV_BYTES_PER_SECOND = 16000 * 2;
type DictionarySet = 'alltag' | 'medical';

function estimateAudioDurationSeconds(file: Blob, filename: string, explicitDuration?: string | null): number {
  const parsedDuration = Number(explicitDuration || 0);
  if (Number.isFinite(parsedDuration) && parsedDuration > 0) {
    return parsedDuration;
  }

  if (file.type.includes('wav') || filename.toLowerCase().endsWith('.wav')) {
    return Math.max(0, (file.size - WAV_HEADER_BYTES) / WAV_BYTES_PER_SECOND);
  }

  return 0;
}

/**
 * Parst eine Gradio SSE-Antwort und extrahiert Daten oder Fehler
 * SSE Format:
 *   event: complete\ndata: [...] - Erfolg
 *   event: error\ndata: {...} - Fehler mit Details
 *   event: error\ndata: null - Fehler ohne Details
 */
function parseGradioSSE(sseText: string): { success: boolean; data?: any; error?: string } {
  // Log the raw SSE response for debugging
  console.log(`[Gradio SSE] Raw response (${sseText.length} chars):\n${sseText.substring(0, 1000)}`);
  
  // Split into lines and parse events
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
  
  // Check for error event
  if (currentEvent === 'error') {
    let errorMessage = 'Unknown Gradio error';
    
    if (currentData && currentData !== 'null') {
      try {
        const errorObj = JSON.parse(currentData);
        // Gradio error format may vary
        errorMessage = errorObj.message || errorObj.error || errorObj.detail || JSON.stringify(errorObj);
      } catch {
        errorMessage = currentData;
      }
    }
    
    console.error(`[Gradio SSE] ✗ Error event received: ${errorMessage}`);
    return { success: false, error: errorMessage };
  }
  
  // Check for complete event with data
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
  
  // Unknown format
  console.error(`[Gradio SSE] ✗ Unexpected response format. Event: "${currentEvent}", Data: "${currentData.substring(0, 100)}"`);
  return { success: false, error: `Unexpected SSE format: event=${currentEvent}, data=${currentData.substring(0, 100)}` };
}

/**
 * Erkennt und entfernt Whisper-Halluzinationen (Wiederholungsmuster)
 * z.B. "Das ist ein Test, das ist ein Test, das ist ein Test" -> "Das ist ein Test"
 * z.B. "keine Mittellinien, keine Mittellinne" -> "keine Mittellinienverschiebung"
 */
function detectAndRemoveRepetition(text: string): string {
  if (!text || text.length < 20) return text;
  
  // Normalisiere Text für Vergleich
  const normalized = text.toLowerCase().trim();
  
  // 1. Erkenne ähnliche aufeinanderfolgende Phrasen (Levenshtein-ähnlich)
  // z.B. "keine Mittellinien, keine Mittellinne" 
  const parts = text.split(/[,،]+/).map(p => p.trim());
  if (parts.length >= 2) {
    const uniqueParts: string[] = [];
    for (const part of parts) {
      if (!part) continue;
      // Prüfe ob dieser Teil sehr ähnlich zu einem bereits gesehenen ist
      const isDuplicate = uniqueParts.some(existing => {
        const existingLower = existing.toLowerCase();
        const partLower = part.toLowerCase();
        // Exakte Übereinstimmung
        if (existingLower === partLower) return true;
        // Eine ist Präfix der anderen (mind. 80% Überlappung)
        const minLen = Math.min(existingLower.length, partLower.length);
        const maxLen = Math.max(existingLower.length, partLower.length);
        if (minLen > 5 && minLen / maxLen > 0.7) {
          // Prüfe ob sie mit denselben Wörtern beginnen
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
    
    // Wenn wir Duplikate entfernt haben, rekonstruiere den Text
    if (uniqueParts.length < parts.length) {
      const cleaned = uniqueParts.join(', ');
      return cleaned;
    }
  }
  
  // 2. Suche nach exakten Wiederholungsmustern unterschiedlicher Längen
  for (let patternLen = 5; patternLen <= Math.floor(normalized.length / 2); patternLen++) {
    // Extrahiere potentielles Muster vom Anfang
    const pattern = normalized.substring(0, patternLen);
    
    // Zähle wie oft das Muster vorkommt
    let count = 0;
    let pos = 0;
    while (pos < normalized.length) {
      const nextOccurrence = normalized.indexOf(pattern, pos);
      if (nextOccurrence === -1) break;
      count++;
      pos = nextOccurrence + 1;
    }
    
    // Wenn das Muster mehr als 2x vorkommt, ist es wahrscheinlich eine Halluzination
    if (count >= 3) {
      // Finde das erste vollständige Vorkommen und gib es zurück
      // Suche nach einem sinnvollen Abschluss (Satzzeichen oder Wortgrenze)
      const originalPattern = text.substring(0, patternLen);
      
      // Erweitere bis zum nächsten Satzzeichen oder Komma
      let endPos = patternLen;
      const punctuation = ['.', ',', '!', '?', ';', ':'];
      for (let i = patternLen; i < text.length; i++) {
        if (punctuation.includes(text[i])) {
          endPos = i + 1;
          break;
        }
        // Prüfe ob wir am Anfang einer Wiederholung sind
        if (text.substring(i).toLowerCase().startsWith(pattern)) {
          break;
        }
        endPos = i + 1;
      }
      
      const cleaned = text.substring(0, endPos).trim();
      // Entferne trailing Komma
      return cleaned.replace(/,\s*$/, '');
    }
  }
  
  return text;
}

// Extrahiere eindeutige korrekte Wörter aus dem Wörterbuch für initial_prompt
// Nur Einträge mit useInPrompt=true werden berücksichtigt
function getUniqueCorrectWords(dictionary: { entries: DictionaryEntry[] }): string {
  if (!dictionary?.entries || dictionary.entries.length === 0) return '';
  
  // Sammle alle korrekten Wörter von Einträgen mit useInPrompt=true
  const uniqueWords = new Set<string>();
  for (const entry of dictionary.entries) {
    // Nur Einträge mit useInPrompt flag verwenden
    if (entry.correct && entry.useInPrompt) {
      // Füge das gesamte korrekte Wort/Phrase hinzu
      uniqueWords.add(entry.correct.trim());
    }
  }
  
  // Verbinde mit Komma für den initial_prompt
  return Array.from(uniqueWords).join(', ');
}

function toPromptDictionaryEntries(entries: Array<{ wrong: string; correct: string; addedAt?: string }>): DictionaryEntry[] {
  const now = new Date().toISOString();
  return entries.map((entry) => ({
    wrong: entry.wrong,
    correct: entry.correct,
    addedAt: entry.addedAt || now,
    useInPrompt: true,
  }));
}

// Transkriptions-Provider auswählen
type TranscriptionProvider = 'whisperx' | 'elevenlabs' | 'mistral' | 'fast_whisper' | 'voxtral_local';

// Session-Cache für Gradio (vermeidet wiederholtes Login)
let gradioSessionCache: {
  cookie: string;
  timestamp: number;
  url: string;
} | null = null;
const SESSION_MAX_AGE = 5 * 60 * 1000; // 5 Minuten

async function transcribeWithWhisperX(file: Blob, filename: string, initialPrompt?: string, whisperModel?: string, speedMode: 'turbo' | 'precision' | 'auto' = 'turbo') {
  const whisperUrl = process.env.WHISPER_SERVICE_URL || 'http://localhost:5000';
  const fileSizeMB = (file.size / 1024 / 1024).toFixed(2);
  // Use provided model or fallback to env/default
  const modelToUse = whisperModel || process.env.WHISPER_MODEL || 'large-v3';
  console.log(`[WhisperX] Starting transcription - File: ${filename}, Size: ${fileSizeMB}MB, URL: ${whisperUrl}, Model: ${modelToUse}, Mode: ${speedMode}${initialPrompt ? `, Initial prompt: ${initialPrompt.length} chars` : ''}`);

  const startTime = Date.now();
  
  // Check if it's a Gradio interface (port 7860 is typical for Gradio)
  const isGradio = whisperUrl.includes(':7860');
  
  if (isGradio) {
    // Prüfe ob wir eine gültige gecachte Session haben
    const now = Date.now();
    let sessionCookie: string;
    
    if (gradioSessionCache && 
        gradioSessionCache.url === whisperUrl && 
        (now - gradioSessionCache.timestamp) < SESSION_MAX_AGE) {
      // Nutze gecachte Session
      sessionCookie = gradioSessionCache.cookie;
      console.log(`[WhisperX] Using cached Gradio session`);
    } else {
      // Neue Session erstellen
      console.log(`[WhisperX] Creating new Gradio session`);
      
      // Get auth credentials (with workaround for env var names with trailing newlines)
      const authUser = process.env.WHISPER_AUTH_USERNAME;
      let authPass = process.env.WHISPER_AUTH_PASSWORD;
      
      // Fallback: find password by iterating env vars (handles malformed var names)
      if (!authPass) {
        const whisperEnvVars = Object.keys(process.env).filter(k => k.includes('WHISPER'));
        for (const key of whisperEnvVars) {
          if (key.includes('PASSWORD')) {
            authPass = process.env[key] || '';
          }
        }
      }
      
      // Log authentication attempt
      console.log(`[Gradio Auth] ===== LOGIN ATTEMPT =====`);
      console.log(`[Gradio Auth] URL: ${whisperUrl}/login`);
      console.log(`[Gradio Auth] Username: "${authUser || '(not set)'}"`);
      console.log(`[Gradio Auth] Password: "${authPass ? authPass.substring(0, 3) + '***' : '(not set)'}"`);
      console.log(`[Gradio Auth] ENV vars with WHISPER: ${Object.keys(process.env).filter(k => k.includes('WHISPER')).join(', ') || 'none'}`);
      
      // Step 1: Login to get session cookie
      const loginBody = `username=${encodeURIComponent(authUser || '')}&password=${encodeURIComponent(authPass || '')}`;
      
      const loginRes = await fetch(`${whisperUrl}/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: loginBody,
      });
      
      console.log(`[Gradio Auth] Login response: ${loginRes.status} ${loginRes.statusText}`);
      
      if (!loginRes.ok) {
        const errorText = await loginRes.text();
        console.error(`[Gradio Auth] ✗ Login failed: ${errorText.substring(0, 200)}`);
        throw new Error(`Gradio login failed (${loginRes.status}): ${errorText}`);
      }
      
      // Get session cookie from response
      const setCookieHeader = loginRes.headers.get('set-cookie');
      sessionCookie = setCookieHeader?.split(';')[0] || '';
      console.log(`[Gradio Auth] ✓ Login successful, cookie: ${sessionCookie.substring(0, 50)}...`);
      console.log(`[Gradio Auth] ================================`);
      
      // Cache die Session
      gradioSessionCache = {
        cookie: sessionCookie,
        timestamp: now,
        url: whisperUrl
      };
    }
    
    // Step 2: Upload file
    const uploadFormData = new FormData();
    uploadFormData.append('files', file, filename);
    
    let uploadRes = await fetch(`${whisperUrl}/gradio_api/upload?upload_id=${Date.now()}`, {
      method: 'POST',
      headers: {
        'Cookie': sessionCookie,
      },
      body: uploadFormData,
    });
    
    // Bei 401/403: Session abgelaufen, Cache invalidieren und neu versuchen
    if (uploadRes.status === 401 || uploadRes.status === 403) {
      console.log(`[WhisperX] Session expired, re-authenticating...`);
      gradioSessionCache = null;
      // Rekursiver Aufruf mit frischer Session
      return transcribeWithWhisperX(file, filename, initialPrompt, whisperModel, speedMode);
    }
    
    if (!uploadRes.ok) {
      const text = await uploadRes.text();
      throw new Error(`Gradio upload failed (${uploadRes.status}): ${text}`);
    }
    
    const uploadData = await uploadRes.json();
    
    // uploadData is array of file info objects
    const uploadedFile = uploadData[0];
    const filePath = uploadedFile.path || uploadedFile;
    
    // Step 3: Call start_process API
    
    // Create FileData object as expected by Gradio
    const fileDataObj = {
      path: filePath,
      orig_name: filename,
      size: file.size,
      mime_type: file.type || 'audio/webm',
      meta: { _type: 'gradio.FileData' }
    };
    
    // Language for WhisperX Gradio - must match dropdown choices, conversion to ISO code happens in transcriber.py
    const languageCode = 'German';

    // Build request body for logging
    const gradioRequestBody = {
      data: [
        fileDataObj,   // file
        languageCode,  // language (ISO code)
        modelToUse,    // model_name (from runtime config)
        "cuda",        // device
        initialPrompt || "", // medical dictionary terms for better recognition
        speedMode === 'turbo' // skip_alignment: true für Online (turbo), false für Offline (precision)
      ]
    };
    
    // Log the complete Gradio API request
    console.log(`[Gradio Request] ===== START PROCESS API CALL =====`);
    console.log(`[Gradio Request] URL: ${whisperUrl}/gradio_api/call/start_process`);
    console.log(`[Gradio Request] Method: POST`);
    console.log(`[Gradio Request] Headers: { 'Content-Type': 'application/json', 'Cookie': '${sessionCookie}' }`);
    console.log(`[Gradio Request] Body: ${JSON.stringify(gradioRequestBody, null, 2)}`);
    console.log(`[Gradio Request] ================================`);
    
    const processRes = await fetch(`${whisperUrl}/gradio_api/call/start_process`, {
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
    
    // Step 4: Poll for result using SSE endpoint
    const resultUrl = `${whisperUrl}/gradio_api/call/start_process/${eventId}`;
    console.log(`[Gradio Request] ===== GET RESULT API CALL =====`);
    console.log(`[Gradio Request] URL: ${resultUrl}`);
    console.log(`[Gradio Request] Method: GET`);
    console.log(`[Gradio Request] Headers: { 'Cookie': '${sessionCookie}' }`);
    console.log(`[Gradio Request] ==============================`);
    
    const resultRes = await fetch(resultUrl, {
      headers: {
        'Cookie': sessionCookie,
      },
    });
    
    if (!resultRes.ok) {
      const text = await resultRes.text();
      throw new Error(`Gradio result fetch failed (${resultRes.status}): ${text}`);
    }
    
    // Parse SSE response with improved error handling
    const resultText = await resultRes.text();
    const sseResult = parseGradioSSE(resultText);
    
    if (!sseResult.success) {
      throw new Error(`Gradio SSE error: ${sseResult.error}`);
    }
    
    const resultData = sseResult.data;
    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    
    let transcriptionText = '';
    // Online-Modus: Keine Segmente extrahieren (Mitlesen nicht benötigt, spart Zeit)
    const segments: any[] = [];
    
    // Extract transcription text from first result
    const firstResult = resultData[0];
    if (typeof firstResult === 'string') {
      transcriptionText = firstResult;
    } else if (firstResult && typeof firstResult === 'object') {
      if (firstResult.value) {
        // Check if it's an error message
        if (firstResult.value.toString().startsWith('Error')) {
          console.error(`[WhisperX Gradio] ✗ Server error: ${firstResult.value}`);
          throw new Error(`WhisperX server error: ${firstResult.value}`);
        }
        transcriptionText = firstResult.value;
      }
    }
    
    const textLength = transcriptionText.length;
    console.log(`[WhisperX Gradio] ✓ Transcription complete - Duration: ${duration}s, Text length: ${textLength} chars`);
    
    if (!transcriptionText || textLength === 0) {
      console.warn(`[WhisperX Gradio] Warning: Empty transcription returned`);
    }
    
    // Halluzinations-Erkennung: Wiederholungsmuster erkennen
    // z.B. "Das ist ein Test, das ist ein Test, das ist ein Test"
    const cleanedText = detectAndRemoveRepetition(transcriptionText);
    if (cleanedText !== transcriptionText) {
      console.warn(`[WhisperX Gradio] ⚠ Repetition detected and cleaned: "${transcriptionText.substring(0, 50)}..." -> "${cleanedText}"`);
    }
    
    return {
      text: cleanedText,
      segments: segments, // Now includes word-level timestamps for frontend highlighting
      language: 'de',
      provider: 'whisperx' as const
    };
  }
  
  // Original FastAPI implementation
  const upstream = new FormData();
  upstream.append('file', file, filename);
  upstream.append('language', 'de');
  upstream.append('align', speedMode === 'precision' ? 'true' : 'false'); // Turbo: kein Alignment für Speed
  upstream.append('speed_mode', speedMode); // turbo, precision, auto
  
  // Füge initial_prompt hinzu wenn Wörterbuch-Wörter vorhanden
  if (initialPrompt) {
    upstream.append('initial_prompt', initialPrompt);
    console.log(`[WhisperX] Using initial_prompt with dictionary words: "${initialPrompt.substring(0, 100)}${initialPrompt.length > 100 ? '...' : ''}"`);
  }

  const res = await fetch(`${whisperUrl}/transcribe`, {
    method: 'POST',
    body: upstream,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`WhisperX API error (${res.status}): ${text}`);
  }

  const data = await res.json();
  const duration = ((Date.now() - startTime) / 1000).toFixed(2);
  const textLength = (data.text ?? '').length;
  const segmentCount = (data.segments || []).length;
  console.log(`[WhisperX] ✓ Transcription complete - Duration: ${duration}s, Text length: ${textLength} chars, Segments: ${segmentCount}`);
  
  return {
    text: data.text ?? '',
    segments: data.segments || [],
    language: data.language || 'de',
    provider: 'whisperx' as const
  };
}

async function transcribeWithElevenLabs(file: Blob, filename: string) {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) {
    throw new Error('ELEVENLABS_API_KEY not configured');
  }

  const fileSizeMB = (file.size / 1024 / 1024).toFixed(2);
  console.log(`[ElevenLabs] Starting transcription - File: ${filename}, Size: ${fileSizeMB}MB, Model: scribe_v1`);
  const startTime = Date.now();

  const upstream = new FormData();
  upstream.append('file', file, filename);
  upstream.append('model_id', 'scribe_v1');
  upstream.append('language_code', 'de');
  upstream.append('tag_audio_events', 'false');
  // Request word-level timestamps for Mitlesen feature
  upstream.append('timestamps_granularity', 'word');

  const res = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
    method: 'POST',
    headers: {
      'xi-api-key': apiKey,
    },
    body: upstream,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`ElevenLabs API error (${res.status}): ${text}`);
  }

  const data = await res.json();
  const duration = ((Date.now() - startTime) / 1000).toFixed(2);
  const textLength = (data.text ?? '').length;
  console.log(`[ElevenLabs] ✓ Transcription complete - Duration: ${duration}s, Text length: ${textLength} chars`);
  
  // Build segments from word timestamps
  let segments: any[] = [];
  if (data.words && Array.isArray(data.words)) {
    const words = data.words
      .filter((w: any) => w.type === 'word' || !w.type)
      .map((w: any) => ({
        word: w.text || w.word,
        start: w.start_time ?? w.start,
        end: w.end_time ?? w.end
      }));
    
    if (words.length > 0) {
      segments = [{
        text: data.text ?? '',
        start: words[0].start,
        end: words[words.length - 1].end,
        words: words
      }];
    }
    console.log(`[ElevenLabs] Received ${words.length} words with timestamps`);
  }
  
  return {
    text: data.text ?? '',
    segments: segments,
    language: 'de',
    provider: 'elevenlabs' as const
  };
}

/**
 * Transkription mit Mistral AI Voxtral
 * Verwendet den dedizierten Audio-Transkriptions-Endpunkt von Mistral
 * API-Dokumentation: https://docs.mistral.ai/capabilities/audio/
 * Blog: https://mistral.ai/news/voxtral-transcribe-2
 *
 * Verfügbare Modelle:
 *   voxtral-mini-latest  – schnell, günstig, für reine Transkription optimiert
 *   voxtral-mini-2602    – Pinned-Version mit Diarize-Support
 *
 * Neue v2-Features:
 *   diarize       – Sprechererkennung
 *   stream        – SSE-Streaming
 */
async function transcribeWithMistral(file: Blob, filename: string) {
  const apiKey = process.env.MISTRAL_API_KEY;
  if (!apiKey) {
    throw new Error('MISTRAL_API_KEY not configured');
  }

  const fileSizeMB = (file.size / 1024 / 1024).toFixed(2);
  console.log(`[Mistral] Starting transcription - File: ${filename}, Size: ${fileSizeMB}MB, Type: ${file.type}`);
  const startTime = Date.now();

  // Convert audio to Buffer first
  const arrayBuffer = await file.arrayBuffer();
  let audioBuffer = Buffer.from(arrayBuffer);
  let mimeType = file.type || 'audio/webm';
  
  // ALWAYS convert to WAV for reliable Mistral API compatibility
  console.log(`[Mistral] Converting ${mimeType} to WAV for reliable Mistral API...`);
  const { data: normalizedData, mimeType: normalizedMime, normalized } = 
    await normalizeAudioForWhisper(audioBuffer, mimeType);
  if (normalized) {
    audioBuffer = normalizedData;
    mimeType = normalizedMime;
    console.log(`[Mistral] Converted to WAV: ${(audioBuffer.length / 1024 / 1024).toFixed(2)}MB`);
  } else {
    console.log(`[Mistral] Warning: Could not convert audio to WAV`);
  }
  
  // Build multipart/form-data request
  const formData = new FormData();
  
  console.log(`[Mistral] Sending file as audio.wav with mime ${mimeType}`);
  
  const audioFile = new File([audioBuffer], 'audio.wav', { type: mimeType });
  formData.append('file', audioFile);
  // voxtral-mini-latest ist für reine Transkription optimiert (nicht voxtral-small-latest!)
  formData.append('model', 'voxtral-mini-latest');
  formData.append('language', 'de');
  // Segment-Timestamps für Mitlesen-Feature
  formData.append('timestamp_granularities[]', 'segment');

  const res = await fetch('https://api.mistral.ai/v1/audio/transcriptions', {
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
  
  // Parse Segmente aus der API-Antwort (mit Timestamps)
  // Format: { type: "transcription_segment", text, start, end, score, speaker_id }
  const segments = Array.isArray(data.segments)
    ? data.segments.map((seg: any) => ({
        text: seg.text || '',
        start: seg.start ?? 0,
        end: seg.end ?? 0,
        score: seg.score ?? null,
      }))
    : [];

  const duration = ((Date.now() - startTime) / 1000).toFixed(2);
  const textLength = transcriptionText.length;
  const audioSeconds = data.usage?.prompt_audio_seconds || 'unknown';
  console.log(`[Mistral] ✓ Transcription complete - Duration: ${duration}s, Text length: ${textLength} chars, Audio: ${audioSeconds}s, Segments: ${segments.length}`);
  
  return {
    text: transcriptionText,
    segments,
    language: data.language || 'de',
    provider: 'mistral' as const
  };
}

/**
 * Transkription mit lokalem Voxtral via vLLM
 * Benötigt vLLM-Server mit Voxtral-Modell (z.B. mistralai/Voxtral-Mini-3B-2507)
 * Server starten: vllm serve mistralai/Voxtral-Mini-3B-2507 --tokenizer-mode mistral --config-format mistral --load-format mistral --dtype half --enforce-eager
 * API ist OpenAI-kompatibel: POST /v1/audio/transcriptions
 */
async function transcribeWithVoxtralLocal(file: Blob, filename: string, promptContext?: string, dictionaryTerms?: string, useFinetune?: boolean) {
  const baseUrl = (process.env.VOXTRAL_LOCAL_URL || 'http://localhost:8000').replace(/\/+$/, '');
  const modelName = getVoxtralLocalModelName(useFinetune);

  const fileSizeMB = (file.size / 1024 / 1024).toFixed(2);
  console.log(`[Voxtral-Local] Starting transcription - File: ${filename}, Size: ${fileSizeMB}MB, Type: ${file.type}`);
  const startTime = Date.now();

  // Convert audio to Buffer
  const arrayBuffer = await file.arrayBuffer();
  let audioBuffer = Buffer.from(arrayBuffer);
  let mimeType = file.type || 'audio/webm';
  
  // Convert to WAV for reliable compatibility
  console.log(`[Voxtral-Local] Converting ${mimeType} to WAV...`);
  const { data: normalizedData, mimeType: normalizedMime, normalized } = 
    await normalizeAudioForWhisper(audioBuffer, mimeType);
  if (normalized) {
    audioBuffer = normalizedData;
    mimeType = normalizedMime;
    console.log(`[Voxtral-Local] Converted to WAV: ${(audioBuffer.length / 1024 / 1024).toFixed(2)}MB`);
  }
  
  // vLLM OpenAI-kompatible API: POST /v1/audio/transcriptions
  const formData = new FormData();
  const audioFile = new File([audioBuffer], 'audio.wav', { type: mimeType });
  formData.append('file', audioFile);
  // Modell muss exakt dem vLLM-Modellnamen entsprechen
  formData.append('model', modelName);
  formData.append('language', 'de');
  // Online-Chunk-Modus: Nur Text benötigt, keine Segmente/Timestamps
  formData.append('response_format', 'json');
  // temperature 0.7: Greedy (0.0) und Server-Default schnappen bei seltenen
  // Fachwoertern auf gaengige Begriffe ('Gonalgie' -> 'Gonarthrose'); ein
  // moderater Wert decodiert weniger hart.
  formData.append('temperature', '0.7');
  
  // Wörterbuch-Begriffe werden bewusst NICHT gesendet: Bei Voxtral Mini 3B
  // verursacht das prompt-Feld Halluzinationen und Kommentare. Das 3B-Modell
  // interpretiert die Wortliste als Gesprächskontext statt als Vokabular-Priming.
  // Für größere Voxtral-Modelle (>7B) könnte man das wieder aktivieren.
  // (dictionaryTerms bleibt hier ungenutzt.)
  void dictionaryTerms;

  const res = await fetch(`${baseUrl}/v1/audio/transcriptions`, {
    method: 'POST',
    body: formData,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Voxtral-Local API error (${res.status}): ${text}`);
  }

  const data = await res.json();
  const transcriptionText = data.text || '';
  
  // Im Chunk-Modus senden wir response_format=json, daher keine Segmente erwartet
  const segments: any[] = [];

  const duration = ((Date.now() - startTime) / 1000).toFixed(2);
  console.log(`[Voxtral-Local] ✓ Transcription complete - Duration: ${duration}s, Text length: ${transcriptionText.length} chars, Segments: ${segments.length}`);
  
  return {
    text: transcriptionText,
    segments,
    language: data.language || 'de',
    provider: 'voxtral_local' as const
  };
}

/**
 * Wendet den Phone-Arbiter auf einen transkribierten Text an.
 *
 * Best-effort und komplett gekapselt: jeder Fehler (keine Phone, kein g2p,
 * Netzproblem) führt dazu, dass OHNE Hinweise weitergemacht wird. Der Textpfad
 * (result.text) wird hier NICHT verändert – es entstehen nur Hinweise
 * (phoneticHints) für Regel-A/B/C-Fälle.
 */
interface PhoneticHintOutcome {
  operations: AudioPhoneticOperation[];
  /** Kurztext, der IMMER im Server-Log und (bei aktivem Feature) an den Client
   *  geht, damit nachvollziehbar ist, ob und warum der Phone-Kanal gelaufen ist. */
  debug: string;
  /** true, wenn der Sidecar tatsächlich angefragt wurde. */
  ran: boolean;
  /** Die akustisch erkannten Phone (IPA), damit im Client sichtbar ist, was der
   *  Sidecar tatsächlich GEHÖRT hat. */
  phones?: string[];
  /** Kandidaten-Rangliste des Sidecars (Wort + Ähnlichkeit), absteigend. */
  candidates?: Array<{ word: string; similarity: number }>;
}

async function computePhoneticHints(
  file: Blob,
  text: string,
  terms: string[],
): Promise<PhoneticHintOutcome> {
  const done = (operations: AudioPhoneticOperation[], debug: string, ran: boolean): PhoneticHintOutcome => {
    console.log(`[Phone-Arbiter] ${debug}`);
    return { operations, debug, ran };
  };

  if (!phonemSidecarEnabled()) return { operations: [], debug: 'aus (PHONEM_SIDECAR_URL leer oder Modus off)', ran: false };
  const mode = phonemMode();
  if (mode === 'off') return { operations: [], debug: 'Modus off', ran: false };
  if (!text) return { operations: [], debug: 'kein Transkript-Text', ran: false };
  if (!terms || terms.length === 0) {
    return done([], 'keine Wörterbuch-Begriffe (dictionaryCorrectWords leer – kein Nutzer/Wörterbuch geladen?)', false);
  }

  try {
    // Kandidatenwörter bestimmen: die verdächtigen geschriebenen Wörter UND
    // ihre vorausgewählten Wörterbuch-Kandidaten. Beide müssen im words-Feld
    // stehen, damit der Sidecar für s(W) UND s(T) einen Ähnlichkeitswert liefert.
    const words = buildCandidateWords(text, terms, { floor: phonemCandidateFloor(), limit: phonemCandidateLimit() });
    if (words.length === 0) {
      return done([], 'keine verdächtigen Wörter im Text (nichts zu prüfen)', false);
    }

    // Der Sidecar akzeptiert nur 16-kHz-mono-WAV.
    const arrayBuffer = await file.arrayBuffer();
    const raw = Buffer.from(arrayBuffer);
    const { data, mimeType, normalized } = await normalizeAudioForWhisper(raw, file.type || 'audio/wav');
    const audio = normalized ? data : raw;
    const mime = normalized ? mimeType : (file.type || 'audio/wav');

    const t0 = Date.now();
    const result = await fetchPhonemize(audio, mime, { words });
    const took = Date.now() - t0;
    if (!result) {
      return done([], `Sidecar nicht erreichbar / kein Ergebnis (${took}ms, words=${words.length})`, true);
    }

    // ── VOLLSTÄNDIGES PHONE-LOGGING ──────────────────────────────────────
    // Zeigt, was das CTC-Modell akustisch erkannt hat – unabhängig von Voxtrals
    // Text. So ist nachvollziehbar, ob die Akustik überhaupt "Gonalgie" enthält.
    const phonesStr = result.phones.join(' ');
    console.log(
      `[Phone-Arbiter] Phone (${result.phones.length}, dur=${result.dur?.toFixed(2)}s, rtf=${result.rtf?.toFixed(3) ?? '?'}): ${phonesStr}`,
    );
    console.log(`[Phone-Arbiter] words gesendet (${words.length}): ${words.join(', ')}`);
    if (result.candidates && result.candidates.length > 0) {
      const sorted = [...result.candidates].sort((a, b) => (b.similarity ?? 0) - (a.similarity ?? 0));
      console.log(
        `[Phone-Arbiter] candidates (${sorted.length}, absteigend): ` +
        sorted.slice(0, 25).map((c) => `${c.word}=${(c.similarity ?? 0).toFixed(3)}`).join(', ') +
        (sorted.length > 25 ? ` … (+${sorted.length - 25})` : ''),
      );
    }

    if (result.candidatesError) {
      return {
        operations: [],
        debug: `candidates_error: ${result.candidatesError} (${took}ms)`,
        ran: true,
        phones: result.phones,
      };
    }
    if (!result.candidates || result.candidates.length === 0) {
      return {
        operations: [],
        debug: `keine candidates (${took}ms, phones=${result.phones.length}, words=${words.length})`,
        ran: true,
        phones: result.phones,
      };
    }

    const delta = phonemDelta();
    const minSim = phonemMinSim();
    const arbiterOpts = {
      text,
      candidateScores: result.candidates,
      terms,
      mode,
      delta,
      minSimilarity: minSim,
      candidateLimit: phonemCandidateLimit(),
      candidateFloor: phonemCandidateFloor(),
    };
    const operations = arbitrate(arbiterOpts);
    const diag = diagnoseArbitration(arbiterOpts);
    const rating = diag.length === 0
      ? 'keine verdächtigen Wörter bewertet'
      : diag.map((d) =>
          d.term === null
            ? `"${d.word}": ${d.simWritten === null ? 'kein akustischer Score' : `kein Kandidat (s=${d.simWritten})`}`
            : `"${d.word}" (s=${d.simWritten}) vs "${d.term}" (s=${d.simBest}) → Marge ${d.margin}${d.passesThreshold ? ' ≥' : ' <'} ${delta}${d.passesThreshold ? '' : ' [Regel D]'}${d.passesMinSim ? '' : ` [s<${minSim}]`}`,
        ).join(' | ');

    const debug = `${operations.length} Hinweis(e) (mode=${mode}, delta=${delta}, minSim=${minSim}, ${took}ms, rtf=${result.rtf?.toFixed(3) ?? '?'}, candidates=${result.candidates.length}). Bewertung: ${rating}`;
    console.log(`[Phone-Arbiter] ${debug}`);
    if (operations.length > 0) {
      console.log(`[Phone-Arbiter] angewendet:`, operations.map((o) => `${o.originalText}→${o.suggestedText}[${o.action}]`).join(', '));
    }
    const sortedCandidates = [...result.candidates]
      .sort((a, b) => (b.similarity ?? 0) - (a.similarity ?? 0))
      .map((c) => ({ word: c.word, similarity: c.similarity }));
    return { operations, debug, ran: true, phones: result.phones, candidates: sortedCandidates };
  } catch (err: any) {
    console.warn('[Phone-Arbiter] Fehler (ignoriert):', err?.message || err);
    return { operations: [], debug: `Fehler: ${err?.message || err}`, ran: false };
  }
}

export async function POST(request: NextRequest) {
  try {
    console.log('\n=== Transcription Request Started ===')
    const requestStart = Date.now();

    // Provider-Auswahl aus Runtime-Konfiguration (unified service)
    const runtimeConfig = await getRuntimeConfigWithRequest(request);
    const onlineService = getEffectiveOnlineService(runtimeConfig);
    const provider = onlineService.provider;
    console.log(`[Config] Provider: ${provider} (from online service: ${runtimeConfig.onlineService || 'legacy fallback'})`);
    
    const form = await request.formData();
    const file = form.get('file');
    const username = form.get('username') as string | null;
    const speedModeParam = form.get('speed_mode') as string | null;
    const promptContext = form.get('prompt_context') as string | null;
    const audioDurationParam = form.get('audio_duration_seconds') as string | null;
    const dictionarySetRaw = (form.get('dictionarySet') || form.get('dictionary_set')) as string | null;
    const shouldLogStats = form.get('stats_event') !== 'false';
    const dictionarySet: DictionarySet = dictionarySetRaw == null
      ? 'medical'
      : (dictionarySetRaw === 'alltag' || dictionarySetRaw === 'medical'
        ? dictionarySetRaw
        : 'medical');

    if (dictionarySetRaw && dictionarySetRaw !== 'alltag' && dictionarySetRaw !== 'medical') {
      return NextResponse.json({ error: 'Invalid dictionarySet' }, { status: 400 });
    }
    
    if (!file || !(file instanceof Blob)) {
      console.error('[Error] Invalid file:', file);
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }

    const filename = (file as File).name || 'audio.webm';
    const fileSizeMB = (file.size / 1024 / 1024).toFixed(2);
    const audioDurationSeconds = estimateAudioDurationSeconds(file, filename, audioDurationParam);
    console.log(`[Input] File: ${filename}, Size: ${fileSizeMB}MB, Type: ${file.type || 'unknown'}, User: ${username || 'unknown'}, Speed: ${speedModeParam || 'default'}`);

    // Lade Wörterbuch abhängig vom gewählten Dictionary-Set für initial_prompt.
    // Begrenzt auf MAX_PROMPT_WORDS wichtigste Begriffe um Halluzinationen zu vermeiden.
    // Modus "medical": alle phonetischen Wörterbücher (Standard, Abteilung, persönlich) sind aktiv.
    // Modus "alltag": keine Wörterbücher.
    const MAX_PROMPT_WORDS = 30;
    let initialPrompt: string | undefined;
    // Attestierte correct-Wörter des aktiven Wörterbuchs – Grundlage für die
    // Phone-Kanal-Attestierung (Regel B/C). Bewusst außerhalb des try-Blocks
    // deklariert, damit sie auch nachher im Phone-Arbiter verfügbar sind.
    let dictionaryCorrectWords: string[] = [];
    if (username && provider !== 'elevenlabs') {
      try {
        let activeEntries: Array<{ wrong: string; correct: string; addedAt?: string }> = [];

        if (dictionarySet === 'medical') {
          // Medical: alle drei Quellen zusammenführen
          const privateDictionaryEntries = await getEntriesWithRequest(request, username);
          const standardDictionaryEntries = await getStandardDictEntries(request);
          const groupDictionary = await loadGroupDictionaryForUser(request, username);

          // Erst Standard + Privat mergen (das beachtet die Override-Semantik)
          const mergedWithStandard = mergeWithStandardDictionary(
            privateDictionaryEntries,
            standardDictionaryEntries
          );

          // Dann die Abteilungs-Einträge zufügen (privat hat Vorrang)
          const unique = new Map<string, { wrong: string; correct: string; addedAt?: string }>();
          for (const entry of mergedWithStandard) {
            unique.set(entry.wrong.toLowerCase(), {
              wrong: entry.wrong,
              correct: entry.correct,
              addedAt: 'addedAt' in entry ? entry.addedAt : undefined,
            });
          }
          for (const entry of groupDictionary.entries) {
            const key = entry.wrong.toLowerCase();
            if (!unique.has(key)) {
              unique.set(key, {
                wrong: entry.wrong,
                correct: entry.correct,
                addedAt: entry.addedAt,
              });
            }
          }
          activeEntries = Array.from(unique.values());

          console.log(
            `[Dictionary] Set=medical loaded: standard=${standardDictionaryEntries.length}, ` +
            `group=${groupDictionary.entries.length}, private=${privateDictionaryEntries.length}, ` +
            `merged=${activeEntries.length} unique entries`
          );
        } else {
          console.log(`[Dictionary] Set=alltag: no dictionary entries used for initial_prompt`);
        }

        const allWords = getUniqueCorrectWords({ entries: toPromptDictionaryEntries(activeEntries) });
        // Alle attestierten correct-Wörter für den Phone-Arbiter merken (nicht
        // auf MAX_PROMPT_WORDS begrenzt – Attestierung braucht die volle Liste).
        dictionaryCorrectWords = Array.from(
          new Set(activeEntries.map((e) => e.correct).filter(Boolean)),
        );
        if (allWords) {
          // Begrenze auf die ersten MAX_PROMPT_WORDS Begriffe
          const wordList = allWords.split(', ');
          const limitedWords = wordList.slice(0, MAX_PROMPT_WORDS);
          initialPrompt = limitedWords.join(', ');
          console.log(`[Dictionary] Set=${dictionarySet} using ${limitedWords.length}/${wordList.length} words for initial_prompt (max ${MAX_PROMPT_WORDS})`);
        } else {
          console.log(`[Dictionary] Set=${dictionarySet} loaded no prompt terms`);
        }
      } catch (err) {
        console.warn('[Dictionary] Failed to load dictionary:', err);
      }
    }

    // Prompt-Kontext aus VAD-Client anhängen (letzte Sätze für Konsistenz)
    if (promptContext) {
      initialPrompt = initialPrompt + '. ' + promptContext;
      console.log(`[PromptContext] Appended VAD context: "${promptContext.substring(0, 80)}..."`);
    }

    // Get whisper model from unified online service (or legacy config)
    // For online mode, use whisperModel directly (full HuggingFace path)
    const whisperModel = onlineService.whisperModel || runtimeConfig.whisperModel || 'guillaumekln/faster-whisper-large-v2';
    console.log(`[Config] WhisperX Online Model: ${whisperModel} (from online service)`);

    // Speed mode: turbo für minimale Latenz (kein Alignment), precision für Wort-Timestamps
    // Online-Diktat sollte immer turbo verwenden
    const speedMode: 'turbo' | 'precision' | 'auto' = 
      (speedModeParam === 'precision' ? 'precision' : 
       speedModeParam === 'auto' ? 'auto' : 'turbo') as 'turbo' | 'precision' | 'auto';
    console.log(`[Config] Speed Mode: ${speedMode} (${speedModeParam ? 'from request' : 'default turbo for online'})`);

    // Transkription mit gewähltem Provider
    let result;
    
    if (provider === 'elevenlabs') {
      console.log('Using ElevenLabs as primary provider');
      result = await transcribeWithElevenLabs(file, filename);
    } else if (provider === 'mistral') {
      console.log('Using Mistral AI Voxtral as primary provider');
      result = await transcribeWithMistral(file, filename);
    } else if (provider === 'voxtral_local') {
      console.log('Using Voxtral Local (vLLM) as primary provider');
      // Wörterbuch als Vokabular-Priming, Prompt-Kontext separat
      result = await transcribeWithVoxtralLocal(file, filename, promptContext || undefined, initialPrompt, runtimeConfig.voxtralLocalUseFinetune);
    } else if (provider === 'fast_whisper') {
      // Fast Whisper ist ein reiner WebSocket-Server (RealtimeSTT)
      // Für Server-seitige Transkription müssen wir auf WhisperX zurückfallen
      // Echtzeit-Streaming funktioniert nur Client-seitig im Browser
      console.log('Fast Whisper (WebSocket) not available server-side, falling back to WhisperX');
      try {
        result = await transcribeWithWhisperX(file, filename, initialPrompt, whisperModel, speedMode);
      } catch (whisperError: any) {
        console.warn('WhisperX failed, trying ElevenLabs fallback:', whisperError.message);
        if (process.env.ELEVENLABS_API_KEY) {
          console.log('Falling back to ElevenLabs...');
          result = await transcribeWithElevenLabs(file, filename);
        } else {
          throw whisperError;
        }
      }
    } else {
      // WhisperX ist Standard, mit Fallback zu ElevenLabs
      console.log('Using WhisperX as primary provider');
      try {
        result = await transcribeWithWhisperX(file, filename, initialPrompt, whisperModel, speedMode);
        
        // Detect if Whisper is hallucinating/repeating the initial_prompt
        // This is a known Whisper bug where it repeats prompt words instead of transcribing
        if (initialPrompt && result.text) {
          const promptWords = initialPrompt.split(',').map(w => w.trim().toLowerCase());
          const transcriptionWords = result.text.toLowerCase().split(/\s+/);
          
          // Check if transcription is just repeating prompt words
          const uniqueTranscriptionWords = [...new Set(transcriptionWords)] as string[];
          const allWordsFromPrompt = uniqueTranscriptionWords.every((word: string) => 
            promptWords.some(promptWord => promptWord.includes(word) || word.includes(promptWord))
          );
          
          // If transcription only contains prompt words and is repetitive, retry without prompt
          if (allWordsFromPrompt && transcriptionWords.length > 2 && uniqueTranscriptionWords.length <= 3) {
            console.warn(`[WhisperX] Detected Whisper hallucination (repeating prompt words). Retrying without initial_prompt...`);
            result = await transcribeWithWhisperX(file, filename, undefined, whisperModel, speedMode);
          }
        }
      } catch (whisperError: any) {
        console.warn('WhisperX failed, trying ElevenLabs fallback:', whisperError.message);
        
        // Fallback zu ElevenLabs wenn konfiguriert
        if (process.env.ELEVENLABS_API_KEY) {
          console.log('Falling back to ElevenLabs...');
          result = await transcribeWithElevenLabs(file, filename);
        } else {
          console.error('No fallback available - ElevenLabs API key not configured');
          throw whisperError;
        }
      }
    }

    const totalDuration = ((Date.now() - requestStart) / 1000).toFixed(2);
    console.log(`[Success] Provider: ${result.provider}, Total duration: ${totalDuration}s, Segments: ${result.segments?.length || 0}`);

    // Apply user's custom formatting rules (e.g. "ist gleich" → "=")
    if (username && result.text) {
      try {
        const settings = await getUserSettingsWithRequest(request, username);
        if (settings?.customFormattings) {
          const controlWords: Record<string, string> = {};
          for (const [id, ov] of Object.entries(settings.customFormattings)) {
            if (ov.replacement) controlWords[id] = ov.replacement;
          }
          if (Object.keys(controlWords).length > 0) {
            const before = result.text;
            result.text = applyFormattingControlWords(result.text, undefined, controlWords);
            console.log(`[Transcribe] Custom formattings applied: ${before !== result.text ? 'geaendert' : 'keine Aenderung'} (${Object.keys(controlWords).length} Regeln)`);
          }
        }
      } catch (e: any) {
        console.warn('[Transcribe] Fehler bei customFormattings:', e?.message);
      }
    }

    if (username && shouldLogStats) {
      logOnlineUsageEventWithRequest(request, {
        username,
        eventType: 'utterance',
        provider: result.provider,
        wordCount: countWords(result.text || ''),
        utteranceCount: result.text?.trim() ? 1 : 0,
        audioDurationSeconds,
      }).catch((logError) => {
        console.warn('[Stats] Failed to log online transcription usage:', logError?.message || logError);
      });
    }
    console.log('=== Transcription Request Complete ===\n');

    // Phone-Arbiter (optional): liefert Hinweise aus dem akustischen Kanal.
    // detect: als Klammer-Option [geschrieben/kandidat] in den Text (der Nutzer
    //         entscheidet, nichts wird still geaendert)
    // full:   Regel A (Nicht-Wort) wird direkt ersetzt.
    const phoneticOutcome = await computePhoneticHints(
      file,
      result.text || '',
      dictionaryCorrectWords,
    );
    const phoneticHints = phoneticOutcome.operations;
    if (phoneticHints.length > 0) {
      const before = result.text || '';
      result.text = applyAudioPhoneticHints(before, phoneticHints);
      console.log(`[Phone-Arbiter] Text angepasst: "${before.slice(0, 120)}" -> "${(result.text || '').slice(0, 120)}"`);
    }

    return NextResponse.json({
      text: result.text,
      segments: result.segments, // Word-level timestamps for frontend highlighting
      language: result.language,
      provider: result.provider,
      duration: parseFloat(totalDuration),
      // Bei aktivem Phone-Kanal IMMER mitschicken (auch bei 0 Hinweisen), damit
      // der Client sichtbar machen kann, ob ein Phonem-Abgleich stattfand.
      phoneticDebug: phonemSidecarEnabled() ? phoneticOutcome.debug : undefined,
      phoneticHints: phoneticHints.length > 0 ? phoneticHints : undefined,
      // Was der Sidecar akustisch gehört hat (IPA) + Kandidaten-Rangliste.
      phoneticPhones: phonemSidecarEnabled() && phoneticOutcome.phones ? phoneticOutcome.phones : undefined,
      phoneticCandidates: phonemSidecarEnabled() ? phoneticOutcome.candidates : undefined,
    });
    
  } catch (err: any) {
    console.error('[Error] Transcription failed:', err.message);
    console.error('[Error] Stack:', err.stack);
    console.log('=== Transcription Request Failed ===\n');
    return NextResponse.json({ 
      error: 'Transcription failed', 
      message: err?.message 
    }, { status: 500 });
  }
}
