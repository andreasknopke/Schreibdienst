import { NextRequest } from 'next/server';
import { transcribe, TranscriptionProviderId } from '@/lib/transcriptionPipeline';
import {
  getPendingDictationsWithRequest,
  markDictationProcessingWithRequest,
  completeDictationWithRequest,
  markDictationErrorIfProcessingWithRequest,
  getDictationByIdWithRequest,
  getAudioDataWithRequest,
  initOfflineDictationTableWithRequest,
  updateAudioDataWithRequest,
  getDbPoolKey,
  resetStaleProcessingDictationsWithRequest,
} from '@/lib/offlineDictationDb';
import {
  initCorrectionLogTableWithRequest,
  logTextFormattingCorrectionWithRequest,
  logLLMCorrectionWithRequest,
  logDoublePrecisionCorrectionWithRequest,
  logPhonemCorrectionWithRequest,
} from '@/lib/correctionLogDb';
import { getRuntimeConfigWithRequest, getWhisperOfflineModelPath, getEffectiveOfflineService, getEffectiveDoublePrecisionService } from '@/lib/configDb';
import { loadDictionaryWithRequest } from '@/lib/dictionaryDb';
import { getUserSettingsWithRequest, getUserUseVoxtralUrl2WithRequest, userExistsInDb } from '@/lib/usersDb';
import { formatGroupPromptInsertSection, getPromptInsertsForUserGroupsWithRequest } from '@/lib/groupDictionaryDb';
import { calculateChangeScore } from '@/lib/changeScore';
import { preprocessTranscriptionDetailed, preprocessWithoutDictionary, removeFillerWords, removeMarkdownFormatting } from '@/lib/textFormatting';
import { buildProtectedWordsFromOperations } from '@/lib/phoneticMatch';
import { compressAudioForSpeech } from '@/lib/audioCompression';
import { mergeTranscriptionsWithMarkers, stripNovelWordsFromMergeOutput, restoreMissingMedicalCodes, TranscriptionResult, MergeContext } from '@/lib/doublePrecision';
import { runDoublePrecisionMerge } from '@/lib/doublePrecisionMerge';
import { getStandardDictEntries } from '@/lib/standardDictionaryDb';
import { mergeDictionary, type MergedDictionaryEntry } from '@/lib/dictionaryMerge';
import { DICTATION_PROCESSOR_PROMPT } from '@/prompts/worker/dictation-processor-prompt';
import { DICTATION_PROCESSOR_CHUNK_PROMPT } from '@/prompts/worker/dictation-processor-chunk-prompt';
import { getEffectivePrompt } from '@/lib/promptOverrides';
import { resolveConfig, isLlmTokenLimitError } from '@/lib/llmClient';
import { correctDictation } from '@/lib/korrektur';
import { getSharedConcurrencyLimiter, resolveMaxConcurrent } from '@/lib/concurrencyLimiter';
import { phonemSidecarEnabled, phonemMode, phonemGeneralCheckEnabled } from '@/lib/phonemSidecar';
import { getConfusableDictEntries } from '@/lib/confusableDictionaryDb';
import { startPhonemPrefetch, applyFinalPhonemCorrection } from '@/lib/phonemCorrection';

// ============================================================
// Verarbeitungs-Scheduler
// ============================================================
//
// Es dürfen höchstens DICTATION_MAX_CONCURRENCY Diktate gleichzeitig den
// Status 'processing' haben (Default: 1). Weitere Diktate bleiben in der
// Datenbank auf 'pending' und warten in einer Warteschlange. So zeigt die
// Warteschlange ehrlich „wartend“ vs. „in Bearbeitung“ und der KI-Server wird
// nicht durch parallele Uploads überlastet.
//
// WICHTIG: Der Zustand (Limiter, In-Flight-Map, Zeitstempel) liegt in
// `globalThis`. Next.js kompiliert Route-Handler und instrumentation.ts in
// getrennte Bundles – Modul-Level-Variablen würden dadurch mehrfach existieren
// und das Limit vervielfachen (Limit 2 → 4 parallele Diktate).

const maxConcurrentDictations = resolveMaxConcurrent(process.env.DICTATION_MAX_CONCURRENCY);
const processingLimiter = getSharedConcurrencyLimiter('dictation-processing', maxConcurrentDictations);

/** Drosselung für das Aufräumen verwaister 'processing'-Zeilen. */
const STALE_CLEANUP_INTERVAL_MS = 10 * 60 * 1000;
const STALE_PROCESSING_AFTER_MINUTES = 60;

interface SchedulerRuntimeState {
  /** Noch nicht abgeschlossene Aufträge, um Doppelverarbeitung zu vermeiden. */
  inFlight: Map<string, Promise<void>>;
  lastStaleCleanup: number;
  lastProcessTime: number;
  announced: boolean;
}

const RUNTIME_STATE_KEY = Symbol.for('schreibdienst.dictationSchedulerState');

function getRuntimeState(): SchedulerRuntimeState {
  const store = globalThis as unknown as Record<symbol, SchedulerRuntimeState | undefined>;
  const existing = store[RUNTIME_STATE_KEY];
  if (existing) return existing;

  const created: SchedulerRuntimeState = {
    inFlight: new Map<string, Promise<void>>(),
    lastStaleCleanup: 0,
    lastProcessTime: 0,
    announced: true,
  };
  store[RUNTIME_STATE_KEY] = created;
  console.log(
    `[Worker] Scheduler aktiv: maximal ${processingLimiter.stats().maxConcurrent} Diktat(e) parallel`
  );
  return created;
}

/** Erlaubte Parallelität (für Status-Anzeigen und Tests). */
export function getMaxConcurrentDictations(): number {
  return processingLimiter.stats().maxConcurrent;
}

/** Current processing state (read-only for status endpoint) */
export function getWorkerState() {
  const stats = processingLimiter.stats();
  return {
    isProcessing: stats.active > 0 || stats.queued > 0,
    active: stats.active,
    queued: stats.queued,
    maxConcurrent: stats.maxConcurrent,
    lastProcessTime: getRuntimeState().lastProcessTime,
  };
}

/**
 * Maximale Verarbeitungszeit pro Diktat (ms). Nach Ablauf markiert der
 * Watchdog das Diktat als 'error' und gibt den Limiter-Slot frei.
 * Default: 30 Minuten. Per Env `DICTATION_MAX_PROCESSING_MS` überschreibbar.
 */
const MAX_PROCESSING_MS = parseInt(process.env.DICTATION_MAX_PROCESSING_MS || '', 10) || 30 * 60 * 1000;

/**
 * Stellt ein Diktat in die Verarbeitungs-Warteschlange. Mehrfache Aufrufe für
 * dasselbe Diktat (z. B. Import-Nudge + Worker-Poll) liefern dieselbe Promise
 * und verarbeiten es nur einmal.
 *
 * Der Aufruf blockiert nicht: Ist die Parallelität erreicht, bleibt das Diktat
 * in der Datenbank auf 'pending', bis ein Platz frei wird.
 *
 * Watchdog: Nach `MAX_PROCESSING_MS` wird das Diktat als 'error' markiert und
 * der Limiter-Slot freigegeben, damit es nicht dauerhaft auf 'processing' hängt.
 */
export function enqueueDictationProcessing(
  request: NextRequest,
  dictationId: number
): Promise<void> {
  const runtime = getRuntimeState();
  const key = `${getDbPoolKey(request)}#${dictationId}`;
  const existing = runtime.inFlight.get(key);
  if (existing) return existing;

  const job = processingLimiter.run(async () => {
    runtime.lastProcessTime = Date.now();

    // Watchdog INNERHALB des Limiter-Slots: Läuft die Verarbeitung zu lange,
    // wird der Slot freigegeben (die Promise rejected) und das Diktat als
    // 'error' markiert. Ein laufender processDictation-Aufruf kann das
    // Ergebnis danach nicht mehr überschreiben (DB-Guard auf status='processing').
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watchdog = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(
          new Error(
            `Watchdog-Timeout: Verarbeitung dauert länger als ${MAX_PROCESSING_MS / 1000}s`
          )
        );
      }, MAX_PROCESSING_MS);
      // Timer soll den Prozess nicht am Leben halten (Node/Server/Tests).
      (timer as { unref?: () => void }).unref?.();
    });

    try {
      await Promise.race([processDictation(request, dictationId), watchdog]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  });

  const tracked = job
    .catch(async (error) => {
      // Watchdog-Timeout oder Fehler: Diktat als error markieren (idempotent,
      // überschreibt nie einen bereits abgeschlossenen Lauf).
      try {
        await markDictationErrorIfProcessingWithRequest(
          request,
          dictationId,
          error instanceof Error ? error.message : String(error)
        );
      } catch (dbError: any) {
        console.error(`[Worker] Watchdog: Fehler beim Markieren von #${dictationId}:`, dbError.message);
      }
      // Fehler weiterreichen, damit `processAllPending` ihn als Fehler zählt.
      throw error;
    })
    .finally(() => {
      runtime.inFlight.delete(key);
    });
  runtime.inFlight.set(key, tracked);

  const stats = processingLimiter.stats();
  if (stats.queued > 0) {
    console.log(
      `[Worker] Dictation #${dictationId} queued (active ${stats.active}/${stats.maxConcurrent}, waiting ${stats.queued})`
    );
  }
  return tracked;
}

/**
 * Verarbeitet wartende Diktate eines Mandanten. Es werden bis zu `limit`
 * wartende Diktate in die Warteschlange gestellt und deren Abschluss
 * abgewartet – die Parallelität begrenzt der Scheduler auf
 * `DICTATION_MAX_CONCURRENCY`.
 */
export async function processAllPending(request: NextRequest, limit = 5): Promise<{ processed: number; errors: number }> {
  await initOfflineDictationTableWithRequest(request);
  await initCorrectionLogTableWithRequest(request);

  // Verwaiste 'processing'-Zeilen (Absturz/Neustart) gelegentlich aufräumen,
  // damit sie nicht dauerhaft als „in Bearbeitung“ hängen bleiben.
  const runtime = getRuntimeState();
  if (Date.now() - runtime.lastStaleCleanup > STALE_CLEANUP_INTERVAL_MS) {
    runtime.lastStaleCleanup = Date.now();
    try {
      const cleaned = await resetStaleProcessingDictationsWithRequest(
        request,
        STALE_PROCESSING_AFTER_MINUTES
      );
      if (cleaned > 0) {
        console.warn(`[Worker] ${cleaned} verwaiste 'processing'-Diktat(e) auf 'error' gesetzt`);
      }
    } catch (err: any) {
      console.warn('[Worker] Aufräumen verwaister Verarbeitungen fehlgeschlagen:', err?.message);
    }
  }

  const pending = await getPendingDictationsWithRequest(request, limit);
  if (pending.length === 0) return { processed: 0, errors: 0 };

  console.log(`[Worker] Found ${pending.length} pending dictations`);

  const results = await Promise.allSettled(
    pending.map(dictation => enqueueDictationProcessing(request, dictation.id))
  );

  let processed = 0;
  let errors = 0;
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      processed++;
    } else {
      errors++;
      const reason = result.reason;
      console.error(
        `[Worker] Failed to process #${pending[index].id}:`,
        reason instanceof Error ? reason.message : reason
      );
    }
  });

  console.log(
    `[Worker] Batch complete: ${processed} processed, ${errors} errors ` +
    `(max ${getMaxConcurrentDictations()} parallel)`
  );
  return { processed, errors };
}

// Verarbeitet ein einzelnes Diktat sofort. Wird über
// `enqueueDictationProcessing` aufgerufen und sollte nicht direkt aus Routen
// verwendet werden, damit die Parallelitätsgrenze eingehalten wird.
export async function processDictation(request: NextRequest, dictationId: number): Promise<void> {
  console.log(`[Worker] Processing dictation #${dictationId}`);
  await initCorrectionLogTableWithRequest(request);
  
  // Flag für den finally-Block: wurde der Abschluss erfolgreich erreicht?
  let completed = false;
  
  // Load metadata (without audio – fetched separately from dictation_audio table)
  const dictation = await getDictationByIdWithRequest(request, dictationId);
  if (!dictation) {
    throw new Error(`Dictation #${dictationId} not found`);
  }

  // Nur wartende Diktate verarbeiten – schützt vor Doppelverarbeitung, wenn
  // zwei Worker-Zyklen dasselbe Diktat gleichzeitig einreihen.
  if (dictation.status !== 'pending') {
    console.log(`[Worker] Skipping #${dictationId} – status is '${dictation.status}', not 'pending'`);
    return;
  }

  // Atomar beanspruchen: Der UPDATE greift nur, wenn die Zeile noch auf
  // 'pending' steht. Dadurch kann dasselbe Diktat auch bei mehreren Prozessen
  // oder mehreren Modul-Instanzen (Next.js-Bundles) nie doppelt laufen.
  const claimed = await markDictationProcessingWithRequest(request, dictationId);
  if (!claimed) {
    console.log(`[Worker] Skipping #${dictationId} – bereits von einem anderen Worker beansprucht`);
    return;
  }

  try {
    // Load audio from separate table
    const audioResult = await getAudioDataWithRequest(request, dictationId);
    if (!audioResult) {
      throw new Error(`Dictation #${dictationId} has no audio data`);
    }

    console.log(`[Worker] Dictation #${dictationId} loaded: audio_data=${audioResult.audio_data.length} bytes, mime=${audioResult.audio_mime_type}`);

    // Step 1: Transcribe audio
    console.log(`[Worker] Transcribing dictation #${dictationId}...`);
    // Convert Buffer to Uint8Array for Blob compatibility
    const audioData = new Uint8Array(audioResult.audio_data);
    const audioBlob = new Blob([audioData], { type: audioResult.audio_mime_type });
    console.log(`[Worker] Audio blob created: size=${audioBlob.size}, type=${audioBlob.type}, originalMime=${audioResult.audio_mime_type}`);

    // Phonem-Sidecar: Phone-Kette früh parallel starten (textunabhängig).
    // Die finale Korrektur läuft GANZ AM ENDE – nach Double-Precision-Judge
    // und LLM-Korrektur –, damit auch ein vom Judge falsch gewähltes Wort
    // noch akustisch korrigiert werden kann.
    const phonemPrefetch = phonemSidecarEnabled()
      ? startPhonemPrefetch(audioData, audioResult.audio_mime_type)
      : undefined;

    // Offline-Diktate haben keinen UI-Toggle für das Wörterbuch-Set –
    // wir verwenden immer den Medical-Modus mit allen Wörterbüchern.
    // Kein DB-Lookup, um veraltete/stale Werte zu vermeiden (session-lokal wie im Frontend).
    const dictionarySet: 'medical' = 'medical';
    const transcriptionResult = await transcribeAudio(
      request, 
      audioBlob, 
      dictationId, 
      dictation.username,
      dictation.patient_name,
      dictation.patient_dob,
      dictionarySet
    );
    
    if (!transcriptionResult.text) {
      throw new Error('Transcription returned empty text');
    }
    
    console.log(`[Worker] Transcription complete for #${dictationId}: ${transcriptionResult.text.length} chars, ${transcriptionResult.segments?.length || 0} segments`);
    
    // DEBUG: Log segment details
    if (transcriptionResult.segments && transcriptionResult.segments.length > 0) {
      console.log(`[Worker] First segment sample:`, JSON.stringify(transcriptionResult.segments[0]).substring(0, 200));
    } else {
      console.warn(`[Worker] WARNING: No segments returned from transcription!`);
    }
    
    // Step 2: Correct with LLM - ALWAYS use Arztbrief mode (no Methodik/Beurteilung sections)
    console.log(`[Worker] Correcting dictation #${dictationId} as Arztbrief...`);
    
    // Store raw transcription before any processing
    const rawTranscript = transcriptionResult.text;
    // Store segments for word-level highlighting during audio playback
    const segments = transcriptionResult.segments;
    
    // Load dictionaries for deterministic preprocessing before the LLM step.
    // If user doesn't exist in DB, fall back to root's dictionary and settings.
    const userExists = dictation.username ? await userExistsInDb(request, dictation.username) : false;
    const effectiveUsername = userExists ? dictation.username : 'root';
    const dictionary = effectiveUsername
      ? await loadDictionaryWithRequest(request, effectiveUsername)
      : { private: [], group: [] };
    const standardDictionaryEntries = await getStandardDictEntries(request);
    const dictionaryEntries = mergeDictionary({
      private: dictionary.private,
      group: dictionary.group,
      standard: standardDictionaryEntries,
      dictionarySet,
    });
    
    // Load user's disabled abbreviation and custom formatting preferences
    let disabledAbbreviationIds: Set<string> | undefined;
    let disabledFormattingIds: Set<string> | undefined;
    let customFormattings: { controlWords?: Record<string, string>; abbreviations?: Record<string, string> } | undefined;
    if (effectiveUsername) {
      try {
        const settings = await getUserSettingsWithRequest(request, effectiveUsername);
        console.log(`[Worker] Settings fuer ${effectiveUsername}: customFormattings =`, settings?.customFormattings ? `vorhanden (${Object.keys(settings.customFormattings).length} Eintraege)` : 'KEINE');
        if (settings?.disabledAbbreviations && settings.disabledAbbreviations.length > 0) {
          disabledAbbreviationIds = new Set(settings.disabledAbbreviations);
        }
        if (settings?.disabledFormattings && settings.disabledFormattings.length > 0) {
          disabledFormattingIds = new Set(settings.disabledFormattings);
        }
        // Build custom formattings from user overrides — all go as controlWords
        if (settings?.customFormattings) {
          const controlWords: Record<string, string> = {};
          for (const [id, ov] of Object.entries(settings.customFormattings)) {
            if (ov.replacement) {
              controlWords[id] = ov.replacement;
            }
          }
          if (Object.keys(controlWords).length > 0) {
            customFormattings = { controlWords };
            console.log(`[Worker] ${Object.keys(controlWords).length} custom overrides fuer Worker:`, JSON.stringify(controlWords));
          }
        }
      } catch (e: any) { console.warn('[Worker] Fehler customFormattings:', e?.message); }
    }
    
    const preprocessingResult = preprocessTranscriptionDetailed(
      rawTranscript,
      dictionaryEntries,
      { targetUsername: dictation.username },
      disabledAbbreviationIds,
      customFormattings,
      disabledFormattingIds
    );
    const preprocessedText = preprocessingResult.text;
    console.log(
      `[Worker] Preprocessed text: ${rawTranscript.length} → ${preprocessedText.length} chars ` +
      `(user dictionary: ${dictionaryEntries.length}, standard dictionary: ${standardDictionaryEntries.length}, dictionarySet: ${dictionarySet})`
    );

    if (preprocessedText !== rawTranscript) {
      try {
        const formattingChangeScore = calculateChangeScore(rawTranscript, preprocessedText);
        await logTextFormattingCorrectionWithRequest(
          request,
          dictationId,
          rawTranscript,
          preprocessedText,
          formattingChangeScore,
          { version: 1, targetUsername: dictation.username, dictionaryOperations: preprocessingResult.operations }
        );
        console.log(`[Worker] ✓ Text formatting correction logged (score: ${formattingChangeScore}%)`);
      } catch (logError: any) {
        console.warn(`[Worker] Failed to log text formatting correction: ${logError.message}`);
      }
    }
    
    // Get runtime config to determine LLM provider
    const runtimeConfig = await getRuntimeConfigWithRequest(request);
    
    // Always use Arztbrief mode - no field parsing
    const textBeforeLLM = preprocessedText;
    
    // Baue ein Set geschützter Wörter aus den Preprocessing-Operationen.
    // Diese Wörter wurden durch TextFormatting/Wörterbuch/Abkürzungen erzeugt
    // und dürfen vom LLM nicht gelöscht werden (z.B. "Antikoagulation" → "AK").
    const protectedWords = buildProtectedWordsFromOperations(preprocessingResult.operations);
    if (protectedWords.size > 0) {
      console.log(`[Worker] Protected words from preprocessing: ${protectedWords.size} unique words`);
    }
    
    const correctedText = await correctText(
      request, 
      preprocessedText, 
      dictation.username, 
      dictation.patient_name, 
      dictation.patient_dob,
      dictionaryEntries,
      protectedWords,
      disabledAbbreviationIds,
      customFormattings?.controlWords
    );
    
    // Log LLM correction
    if (correctedText !== textBeforeLLM) {
      try {
        const llmChangeScore = calculateChangeScore(textBeforeLLM, correctedText);
        const llmConfig = await getLLMConfig(request);
        await logLLMCorrectionWithRequest(
          request,
          dictationId,
          textBeforeLLM,
          correctedText,
          llmConfig.model,
          llmConfig.provider,
          llmChangeScore
        );
        console.log(`[Worker] ✓ LLM correction logged (model: ${llmConfig.provider}/${llmConfig.model}, score: ${llmChangeScore}%)`);
      } catch (logError: any) {
        console.warn(`[Worker] Failed to log LLM correction: ${logError.message}`);
      }
    }
    
    // ── Finale Phonem-Korrektur (letzter Schritt) ─────────────────────────
    // Läuft nach Double-Precision-Judge und LLM-Korrektur: Auch wenn ein STT
    // das Wort korrekt erkannt hat, das Judge-LLM aber die falsche Variante
    // gewählt hat, korrigiert hier noch die Akustik. Best-effort: bei jedem
    // Fehler (Sidecar aus/Timeout/Netz) bleibt der Text unverändert.
    let finalText = correctedText;
    if (phonemPrefetch) {
      try {
        const confusableEntries = await getConfusableDictEntries(request).catch((e) => {
          console.warn('[Worker Phonem] Laden fehlgeschlagen:', e?.message || e);
          return [];
        });
        const generalCheckActive = phonemGeneralCheckEnabled() && dictionaryEntries.length > 0;
        const generalTerms = generalCheckActive
          ? Array.from(new Set(dictionaryEntries.map((e) => (e.correct || '').trim()).filter(Boolean)))
          : [];
        const phonemOutcome = await applyFinalPhonemCorrection(
          correctedText,
          confusableEntries,
          phonemPrefetch,
          { generalCheck: { enabled: generalCheckActive, terms: generalTerms } },
        );
        if (phonemOutcome.changed) {
          console.log(`[Worker Phonem] ✓ Finale Phonem-Korrektur angewendet: ${phonemOutcome.debug}`);
          finalText = phonemOutcome.text;
        } else {
          console.log(`[Worker Phonem] Keine Änderung: ${phonemOutcome.debug}`);
        }
        // Protokoll auch ohne Textänderung schreiben, solange die Akustik
        // tatsächlich analysiert wurde: Der Phonem-String und der Befund im
        // Korrekturprotokoll sind die einzige Möglichkeit, eine ausbleibende
        // Korrektur (z. B. Dosierschema) im Nachhinein zu diagnostizieren.
        if (phonemOutcome.ran && (phonemOutcome.changed || (phonemOutcome.phones?.length ?? 0) > 0)) {
          try {
            const phonemChangeScore = calculateChangeScore(correctedText, phonemOutcome.text);
            await logPhonemCorrectionWithRequest(
              request,
              dictationId,
              correctedText,
              phonemOutcome.text,
              phonemChangeScore,
              {
                version: 1,
                unchanged: !phonemOutcome.changed,
                debug: phonemOutcome.debug,
                corrections: phonemOutcome.corrections,
                suggestions: phonemOutcome.suggestions,
                mode: phonemMode(),
                // Akustisch erkannte Phone (IPA) mitprotokollieren, damit der
                // Phonem-String im Protokoll nachvollziehbar ist.
                phones: phonemOutcome.phones,
              }
            );
          } catch (logError: any) {
            console.warn(`[Worker Phonem] Failed to log phonem correction: ${logError.message}`);
          }
        }
      } catch (phonemError: any) {
        // Nie die Pipeline gefährden – der Text bleibt, wie er ist.
        console.warn('[Worker Phonem] Fehler (ignoriert):', phonemError?.message || phonemError);
      }
    }

    // Berechne Änderungsscore für Ampelsystem: Steuerwörter/Abkürzungen werden
    // vorab auf die Vergleichsbasis angewendet und zählen nicht als Änderung.
    const changeScoreBaselineText = preprocessWithoutDictionary(
      rawTranscript,
      dictionaryEntries,
      disabledAbbreviationIds,
      customFormattings,
      disabledFormattingIds
    );
    const changeScore = calculateChangeScore(changeScoreBaselineText, finalText);
    console.log(`[Worker] Change score for #${dictationId}: ${changeScore}%`);
    
    // DEBUG: Log what we're saving to DB
    console.log(`[Worker] Saving to DB: rawTranscript=${rawTranscript?.length || 0} chars, segments=${segments?.length || 0} items, correctedText=${finalText?.length || 0} chars`);
    if (segments && segments.length > 0) {
      console.log(`[Worker] Segments JSON preview: ${JSON.stringify(segments).substring(0, 300)}...`);
    }
    
    await completeDictationWithRequest(request, dictationId, {
      rawTranscript: rawTranscript,
      segments: segments, // Word-level timestamps for "Mitlesen" highlighting
      transcript: rawTranscript, // Keep for backwards compatibility
      correctedText: finalText,
      changeScore: changeScore,
    });
    
    // Step 3: Compress audio for storage efficiency (after successful transcription)
    // Uses Opus codec which is highly efficient for speech
    console.log(`[Worker] Compressing audio for #${dictationId}...`);
    try {
      const compressionResult = await compressAudioForSpeech(
        Buffer.from(audioResult.audio_data),
        audioResult.audio_mime_type
      );
      
      if (compressionResult.compressed) {
        await updateAudioDataWithRequest(request, dictationId, compressionResult.data, compressionResult.mimeType);
        console.log(`[Worker] Audio compressed for #${dictationId}`);
      } else {
        console.log(`[Worker] Audio compression skipped for #${dictationId} (not available or not beneficial)`);
      }
    } catch (compressionError: any) {
      // Don't fail the whole process if compression fails - audio is still usable
      console.warn(`[Worker] Audio compression failed for #${dictationId}:`, compressionError.message);
    }
    
    console.log(`[Worker] ✓ Dictation #${dictationId} completed successfully`);
    completed = true;
    
  } catch (error: any) {
    console.error(`[Worker] ✗ Error processing dictation #${dictationId}:`, error.message);
    console.error(`[Worker] ✗ Full stack trace:`, error.stack);
    
    // Token-Limit-Fehler in eine verständliche deutsche Meldung mappen.
    let errorMessage = error.message;
    if (isLlmTokenLimitError(error)) {
      errorMessage = `LLM-Token-Limit überschritten: ${error.message}. ` +
        `Die Abschnitte wurden automatisch verkleinert, aber das Limit wurde weiterhin überschritten. ` +
        `Bitte die LLM-Konfiguration prüfen (max_tokens / Kontextlänge).`;
    }
    
    try {
      // Guarded: nur markieren, wenn die Zeile noch auf 'processing' steht –
      // ein bereits neu gestarteter Lauf wird nicht überschrieben.
      await markDictationErrorIfProcessingWithRequest(request, dictationId, errorMessage);
    } catch (dbError: any) {
      console.error(`[Worker] Fehler beim Markieren von #${dictationId} als error:`, dbError.message);
    }
    throw error;
  } finally {
    // Idempotente Fehlermarkierung, falls der Abschluss nicht erfolgreich war
    // (z. B. Watchdog-Timeout, abrupter Abbruch). Verhindert, dass das Diktat
    // dauerhaft auf 'processing' hängen bleibt.
    if (!completed) {
      try {
        await markDictationErrorIfProcessingWithRequest(
          request,
          dictationId,
          'Verarbeitung wurde unterbrochen (z. B. Watchdog-Timeout oder Server-Neustart). Bitte erneut versuchen.'
        );
      } catch (dbError: any) {
        console.error(`[Worker] Fehler beim idempotenten Markieren von #${dictationId}:`, dbError.message);
      }
    }
  }
}

// Dateiname für den Provider-Upload aus dem MIME-Typ ableiten
function audioUploadFilename(blob: Blob): string {
  const mimeToExt: Record<string, string> = {
    'audio/webm': 'webm', 'audio/wav': 'wav', 'audio/wave': 'wav', 'audio/x-wav': 'wav',
    'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/ogg': 'ogg', 'audio/opus': 'opus',
    'audio/aiff': 'aiff', 'audio/x-aiff': 'aiff', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a',
  };
  return `audio.${mimeToExt[blob.type] || 'webm'}`;
}

// Transcribe with a specific provider (delegates to the unified transcription pipeline)
async function transcribeWithProvider(
  audioBlob: Blob,
  provider: TranscriptionProviderId,
  initialPrompt?: string,
  whisperModel?: string,
  voxtralUseFinetune?: boolean,
  useVoxtralUrl2?: boolean
): Promise<TranscriptionResult> {
  console.log(`[Worker] Transcribing with ${provider}${whisperModel ? ` (model: ${whisperModel})` : ''}${useVoxtralUrl2 ? ' (VOXTRAL_LOCAL_URL2)' : ''}...`);

  const result = await transcribe(audioBlob, {
    filename: audioUploadFilename(audioBlob),
    provider,
    initialPrompt,
    // Offline-Modus immer mit Alignment (Word-Level-Timestamps für die Mitlesefunktion)
    speedMode: 'precision',
    whisperModel,
    voxtralUseFinetune,
    useVoxtralUrl2,
  });

  return {
    text: result.text,
    segments: result.segments,
    provider: result.provider,
  };
}

// Double Precision Pipeline - merge two transcriptions using LLM
async function doublePrecisionMerge(
  request: NextRequest,
  dictationId: number,
  result1: TranscriptionResult,
  result2: TranscriptionResult,
  mergeContext?: MergeContext,
  metadata?: unknown
): Promise<{ text: string; segments?: any[] }> {
  console.log(`[Worker DoublePrecision] Merging transcriptions from ${result1.provider} and ${result2.provider}`);
  
  const merged = mergeTranscriptionsWithMarkers(result1, result2);
  
  // Always log Double Precision step, even when no differences found
  if (!merged.hasDifferences) {
    const sourceText = merged.mergedTextWithMarkers;
    console.log(
      `[Worker DoublePrecision] No unresolved differences found, using merged transcription ` +
      `(auto-resolved omissions: ${merged.autoResolvedDifferences})`
    );
    
    // Log that Double Precision was performed without unresolved conflicts
    try {
      const dpLogText = `[DOUBLE PRECISION - KEINE UNAUFLÖSBAREN UNTERSCHIEDE]\n\n` +
        `Transkription A (${result1.provider}):\n${result1.originalText ?? result1.text}\n\n` +
        `Transkription B (${result2.provider}):\n${result2.originalText ?? result2.text}\n\n` +
        `Ergebnis: Einseitig fehlende Wörter wurden automatisch aus der vollständigeren Transkription übernommen.`;
      
      await logDoublePrecisionCorrectionWithRequest(
        request,
        dictationId,
        dpLogText,
        sourceText,
        'keine unresolved Unterschiede',
        'double-precision',
        0, // No changes = 0%
        { ...(typeof metadata === 'object' && metadata !== null ? metadata as Record<string, unknown> : {}), rawInputsLogged: true }
      );
      console.log(`[Worker DoublePrecision] ✓ No differences log recorded`);
    } catch (logError: any) {
      console.warn(`[Worker DoublePrecision] Failed to log no-differences: ${logError.message}`);
    }
    
    return { text: sourceText, segments: result1.segments };
  }
  
  console.log('[Worker DoublePrecision] Differences found, sending to LLM for resolution');
  
  if (mergeContext?.dictionaryEntries && mergeContext.dictionaryEntries.length > 0) {
    const promptEntries = mergeContext.dictionaryEntries.filter(e => e.useInPrompt).length;
    console.log(`[Worker DoublePrecision] Dictionary included in merge prompt: ${promptEntries} entries with useInPrompt`);
  }
  if (mergeContext?.patientName || mergeContext?.doctorName) {
    console.log(`[Worker DoublePrecision] Context: Patient=${mergeContext.patientName || 'n/a'}, DOB=${mergeContext.patientDob || 'n/a'}, Doctor=${mergeContext.doctorName || 'n/a'}`);
  }
  
  let finalText: string;
  let modelName: string;
  let modelProvider: string;
  
  const llmConfig = await resolveConfig(request);
  modelName = llmConfig.model;
  modelProvider = llmConfig.provider;

  try {
    // Neuer Helper: voller Versuch → bei Token-Limit chunkweiser Merge.
    const mergeResult = await runDoublePrecisionMerge({
      request,
      merged,
      context: mergeContext,
    });
    finalText = mergeResult.text || result1.text;
    if (mergeResult.chunked) {
      console.log(`[Worker DoublePrecision] Chunkweiser Merge: ${mergeResult.calls} Calls`);
    }
  } catch (mergeError: any) {
    // Token-Limit-Fehler nach chunkweisem Merge: nicht mehr still fallen,
    // sondern propagieren (Worker markiert das Diktat dann als error).
    if (isLlmTokenLimitError(mergeError)) {
      console.error(`[Worker DoublePrecision] Token-Limit auch nach chunkweisem Merge: ${mergeError.message}`);
      throw mergeError;
    }
    // LM Studio: bei anderen Fehlern auf die erste Transkription zurückfallen.
    // Cloud-Provider (openai/mistral): Fehler wie zuvor weiterreichen.
    if (llmConfig.provider === 'lmstudio') {
      console.error(`[Worker DoublePrecision] LM Studio merge failed: ${mergeError.message}, falling back to first transcription`);
      finalText = result1.text;
    } else {
      throw mergeError;
    }
  }
  
  // Remove any Markdown formatting that the LLM may have added despite instructions
  finalText = removeMarkdownFormatting(finalText);
  finalText = removeFillerWords(finalText);

  const guardedMergeResult = stripNovelWordsFromMergeOutput(merged.text1, merged.text2, finalText);
  if (guardedMergeResult.removedWords.length > 0) {
    console.log(
      `[Worker DoublePrecision] Removed ${guardedMergeResult.removedWords.length} novel merge words: ` +
      `${guardedMergeResult.removedWords.slice(0, 5).join(', ')}`
    );
    finalText = guardedMergeResult.text;
  }

  // Stelle medizinische Codes/IDs wieder her, die das LLM fälschlich entfernt hat
  // (z. B. Histologie-Nummern wie R004998-26, die in beiden Quell-Transkriptionen sicher erkannt wurden)
  // WICHTIG: Originaltexte verwenden, da das Preprocessing Codes wie R004998-26
  // fusionieren kann (z. B. "Histologie" + "R004998-26" → "Histologier-26").
  const codesRestored = restoreMissingMedicalCodes(
    result1.originalText ?? merged.text1,
    result2.originalText ?? merged.text2,
    finalText
  );
  if (codesRestored !== finalText) {
    console.log(`[Worker DoublePrecision] ✓ Missing medical codes restored in merge output`);
    finalText = codesRestored;
  }
  
  console.log(`[Worker DoublePrecision] ✓ Merged text length: ${finalText.length} chars (after Markdown cleanup)`);
  
  // Log double precision correction with detailed diff information
  try {
    const dpChangeScore = calculateChangeScore(result1.text, finalText);
    
    // Create detailed log showing both versions and the marked differences
    const dpLogText = `[DOUBLE PRECISION - UNTERSCHIEDE GEFUNDEN]\n\n` +
      `Transkription A (${merged.provider1}):\n${result1.originalText ?? merged.text1}\n\n` +
      `Transkription B (${merged.provider2}):\n${result2.originalText ?? merged.text2}\n\n` +
      `Markierte Unterschiede:\n${merged.mergedTextWithMarkers}`;
    
    await logDoublePrecisionCorrectionWithRequest(
      request,
      dictationId,
      dpLogText,
      finalText,
      modelName,
      modelProvider,
      dpChangeScore,
      { ...(typeof metadata === 'object' && metadata !== null ? metadata as Record<string, unknown> : {}), rawInputsLogged: true }
    );
    console.log(`[Worker DoublePrecision] ✓ Double precision correction logged (model: ${modelProvider}/${modelName}, score: ${dpChangeScore}%)`);
  } catch (logError: any) {
    console.warn(`[Worker DoublePrecision] Failed to log double precision correction: ${logError.message}`);
  }
  
  // Use segments from the first transcription (or could interpolate)
  return { text: finalText, segments: result1.segments };
}

// Helper function to extract doctor surname from username (remove trailing numbers)
function extractDoctorName(username: string): string {
  // Remove trailing numbers (e.g., "Mueller2" -> "Mueller")
  return username.replace(/\d+$/, '');
}

// Transcribe audio using the same logic as the transcribe API
async function transcribeAudio(
  request: NextRequest, 
  audioBlob: Blob, 
  dictationId: number, 
  username?: string,
  patientName?: string,
  patientDob?: string,
  dictionarySet: 'alltag' | 'medical' = 'medical'
): Promise<{ text: string; segments?: any[] }> {
  const runtimeConfig = await getRuntimeConfigWithRequest(request);
  
  // Use unified offline service (new) or legacy provider
  const offlineService = getEffectiveOfflineService(runtimeConfig);
  const provider = offlineService.provider;
  
  const dpService = getEffectiveDoublePrecisionService(runtimeConfig);
  
  // Extract doctor name from username
  const doctorName = username ? extractDoctorName(username) : undefined;
  
  // Lade Wörterbuch für initial_prompt bei WhisperX und für Double Precision Merge
  // Nur Einträge mit useInPrompt=true werden verwendet
  // If user doesn't exist in DB, fall back to root's dictionary and settings.
  let initialPrompt: string | undefined;
  let dictionaryEntries: MergedDictionaryEntry[] = [];
  const userExists = username ? await userExistsInDb(request, username) : false;
  const effectiveUsername = userExists ? username : 'root';
  if (effectiveUsername) {
    try {
      const [dictionary, standardEntries] = await Promise.all([
        loadDictionaryWithRequest(request, effectiveUsername),
        getStandardDictEntries(request),
      ]);
      dictionaryEntries = mergeDictionary({
        private: dictionary.private,
        group: dictionary.group,
        standard: standardEntries,
        dictionarySet,
      });
      // Extrahiere einzigartige korrekte Wörter nur von Einträgen mit useInPrompt=true
      const correctWords = new Set<string>();
      for (const entry of dictionaryEntries) {
        if (entry.correct && entry.useInPrompt) {
          correctWords.add(entry.correct);
        }
      }
      if (correctWords.size > 0) {
        initialPrompt = Array.from(correctWords).join(', ');
        console.log(`[Worker] Using ${correctWords.size} dictionary words (with useInPrompt) as initial_prompt`);
      }
    } catch (err) {
      console.warn('[Worker] Failed to load dictionary:', err);
    }
  }
  
  // Load user's disabled abbreviation and custom formatting preferences
  let disabledAbbreviationIds: Set<string> | undefined;
  let disabledFormattingIds: Set<string> | undefined;
  let customFormattings: { controlWords?: Record<string, string>; abbreviations?: Record<string, string> } | undefined;
  if (effectiveUsername) {
    try {
      const settings = await getUserSettingsWithRequest(request, effectiveUsername);
      if (settings?.customFormattings) {
        console.log(`[Worker correctText] customFormattings fuer ${effectiveUsername}: ${Object.keys(settings.customFormattings).length} Eintraege`);
      }
      if (settings?.disabledAbbreviations && settings.disabledAbbreviations.length > 0) {
        disabledAbbreviationIds = new Set(settings.disabledAbbreviations);
      }
      if (settings?.disabledFormattings && settings.disabledFormattings.length > 0) {
        disabledFormattingIds = new Set(settings.disabledFormattings);
      }
      // Build custom formattings from user overrides — all go as controlWords
      if (settings?.customFormattings) {
        const controlWords: Record<string, string> = {};
        for (const [id, ov] of Object.entries(settings.customFormattings)) {
          if (ov.replacement) {
            controlWords[id] = ov.replacement;
          }
        }
        if (Object.keys(controlWords).length > 0) {
          customFormattings = { controlWords };
        }
      }
    } catch (e) { /* ignore */ }
  }
  
  // Double Precision Pipeline
  if (runtimeConfig.doublePrecisionEnabled) {
    const secondProvider = dpService.provider;
    const mode = runtimeConfig.doublePrecisionMode || 'parallel';
    // Use specific whisper model for double precision if configured and second provider is whisperx
    const dpWhisperModel = dpService.whisperModel;
    // Primary whisper model (used when primary provider is whisperx) - use OFFLINE service model
    const primaryWhisperModel = offlineService.whisperModel;
    
    // Detect if we're comparing two different WhisperX models
    const isTwoWhisperModels = provider === 'whisperx' && secondProvider === 'whisperx';
    
    console.log(`[Worker DoublePrecision] Enabled - Primary: ${provider}${primaryWhisperModel ? ` (${primaryWhisperModel})` : ''}, Secondary: ${secondProvider}${dpWhisperModel ? ` (${dpWhisperModel})` : ''}, Mode: ${mode}`);
    
    let result1: TranscriptionResult;
    let result2: TranscriptionResult;
    const getPrimaryProviderLabel = (currentProvider: string) => {
      if (provider === 'whisperx' && primaryWhisperModel) {
        return `whisperx (${primaryWhisperModel})`;
      }
      return currentProvider;
    };
    const getSecondaryProviderLabel = (currentProvider: string) => {
      if (provider === 'whisperx' && secondProvider === 'whisperx' && dpWhisperModel) {
        return `whisperx (${dpWhisperModel})`;
      }
      return currentProvider;
    };
    const fallbackToPrimaryTranscription = async (primaryResult: TranscriptionResult, secondaryError: unknown) => {
      const primaryProviderLabel = getPrimaryProviderLabel(primaryResult.provider);
      const secondaryProviderLabel = getSecondaryProviderLabel(secondProvider);
      const errorMessage = secondaryError instanceof Error ? secondaryError.message : String(secondaryError);
      const preprocessedPrimary = preprocessTranscriptionDetailed(
        primaryResult.text,
        dictionaryEntries,
        { targetUsername: username },
        disabledAbbreviationIds,
        customFormattings,
        disabledFormattingIds
      );
      const fallbackText = preprocessedPrimary.text;
      const fallbackMetadata = {
        version: 1,
        targetUsername: username,
        dictionaryOperations: [...preprocessedPrimary.operations],
      };

      try {
        const dpLogText = `[DOUBLE PRECISION - FALLBACK AUF PRIMAERTRANSKRIPTION]\n\n` +
          `Primäre Transkription (${primaryProviderLabel}):\n${primaryResult.text}\n\n` +
          `Sekundäre Transkription (${secondaryProviderLabel}) fehlgeschlagen:\n${errorMessage}\n\n` +
          `Ergebnis: Double Precision wurde verlassen. Die erfolgreiche Primärtranskription wurde weiterverwendet.`;

        await logDoublePrecisionCorrectionWithRequest(
          request,
          dictationId,
          dpLogText,
          fallbackText,
          'secondary transcription failed',
          'double-precision-fallback',
          0,
          fallbackMetadata
        );
        console.log(`[Worker DoublePrecision] ✓ Fallback to primary transcription logged (${primaryProviderLabel})`);
      } catch (logError: any) {
        console.warn(`[Worker DoublePrecision] Failed to log fallback: ${logError.message}`);
      }

      return { text: fallbackText, segments: primaryResult.segments };
    };
    
    const voxtralFinetune = runtimeConfig.voxtralLocalUseFinetune;
    const useVoxtralUrl2 = await getUserUseVoxtralUrl2WithRequest(request, username);
    if (mode === 'parallel') {
      const [r1, r2] = await Promise.allSettled([
        transcribeWithProvider(audioBlob, provider, initialPrompt, primaryWhisperModel, provider === 'voxtral_local' ? voxtralFinetune : undefined, useVoxtralUrl2),
        transcribeWithProvider(audioBlob, secondProvider, initialPrompt, dpWhisperModel, secondProvider === 'voxtral_local' ? voxtralFinetune : undefined, useVoxtralUrl2),
      ]);

      if (r1.status === 'fulfilled' && r2.status === 'fulfilled') {
        result1 = r1.value;
        result2 = r2.value;
      } else if (r1.status === 'fulfilled' && r2.status === 'rejected') {
        console.warn(`[Worker DoublePrecision] Secondary transcription failed, falling back to primary: ${r2.reason instanceof Error ? r2.reason.message : String(r2.reason)}`);
        return fallbackToPrimaryTranscription(r1.value, r2.reason);
      } else if (r1.status === 'rejected') {
        throw (r1.reason instanceof Error ? r1.reason : new Error(String(r1.reason)));
      } else {
        throw new Error('Double precision transcription failed unexpectedly');
      }
    } else {
      // Sequential execution
      result1 = await transcribeWithProvider(audioBlob, provider, initialPrompt, primaryWhisperModel, provider === 'voxtral_local' ? voxtralFinetune : undefined, useVoxtralUrl2);
      
      // Small delay to allow GPU resources to be released
      console.log(`[Worker DoublePrecision] First transcription complete, starting second...`);
      await new Promise(resolve => setTimeout(resolve, 500));

      try {
        result2 = await transcribeWithProvider(audioBlob, secondProvider, initialPrompt, dpWhisperModel, secondProvider === 'voxtral_local' ? voxtralFinetune : undefined, useVoxtralUrl2);
      } catch (error) {
        console.warn(`[Worker DoublePrecision] Secondary transcription failed, falling back to primary: ${error instanceof Error ? error.message : String(error)}`);
        return fallbackToPrimaryTranscription(result1, error);
      }
    }
    
    // If both providers are whisperx with different models, update provider names for clarity
    if (isTwoWhisperModels && primaryWhisperModel && dpWhisperModel) {
      result1.provider = `whisperx (${primaryWhisperModel})`;
      result2.provider = `whisperx (${dpWhisperModel})`;
    }

    const preprocessedResult1 = preprocessTranscriptionDetailed(
      result1.text,
      dictionaryEntries,
      { targetUsername: username },
      disabledAbbreviationIds,
      customFormattings,
      disabledFormattingIds
    );

    // Log preprocessing (inkl. phonetischem Matching) für Transkription A
    if (preprocessedResult1.text !== result1.text) {
      try {
        const changeScore1 = calculateChangeScore(result1.text, preprocessedResult1.text);
        await logTextFormattingCorrectionWithRequest(
          request,
          dictationId,
          result1.text,
          preprocessedResult1.text,
          changeScore1,
          {
            version: 1,
            targetUsername: username,
            dictionaryOperations: preprocessedResult1.operations,
            phase: 'doublePrecisionPreprocess',
            provider: result1.provider
          }
        );
        console.log(`[Worker DoublePrecision] ✓ Preprocessing changes for ${result1.provider} logged (score: ${changeScore1}%)`);
      } catch (logError: any) {
        console.warn(`[Worker DoublePrecision] Failed to log preprocessing for ${result1.provider}: ${logError.message}`);
      }
    }

    const preprocessedResult2 = preprocessTranscriptionDetailed(
      result2.text,
      dictionaryEntries,
      { targetUsername: username },
      disabledAbbreviationIds,
      customFormattings,
      disabledFormattingIds
    );

    // Log preprocessing (inkl. phonetischem Matching) für Transkription B
    if (preprocessedResult2.text !== result2.text) {
      try {
        const changeScore2 = calculateChangeScore(result2.text, preprocessedResult2.text);
        await logTextFormattingCorrectionWithRequest(
          request,
          dictationId,
          result2.text,
          preprocessedResult2.text,
          changeScore2,
          {
            version: 1,
            targetUsername: username,
            dictionaryOperations: preprocessedResult2.operations,
            phase: 'doublePrecisionPreprocess',
            provider: result2.provider
          }
        );
        console.log(`[Worker DoublePrecision] ✓ Preprocessing changes for ${result2.provider} logged (score: ${changeScore2}%)`);
      } catch (logError: any) {
        console.warn(`[Worker DoublePrecision] Failed to log preprocessing for ${result2.provider}: ${logError.message}`);
      }
    }

    if (preprocessedResult1.text !== result1.text || preprocessedResult2.text !== result2.text) {
      console.log(
        `[Worker DoublePrecision] Preprocessed merge inputs: ` +
        `${result1.provider} ${result1.text.length}→${preprocessedResult1.text.length} chars, ` +
        `${result2.provider} ${result2.text.length}→${preprocessedResult2.text.length} chars`
      );
    }

    const preprocessingMetadata = {
      version: 1,
      targetUsername: username,
      dictionaryOperations: [
        ...preprocessedResult1.operations,
        ...preprocessedResult2.operations,
      ],
    };

    result1 = { ...result1, originalText: result1.text, text: preprocessedResult1.text };
    result2 = { ...result2, originalText: result2.text, text: preprocessedResult2.text };
    
    console.log(`[Worker DoublePrecision] Got transcriptions: ${result1.provider}=${result1.text.length} chars, ${result2.provider}=${result2.text.length} chars`);
    
    // Merge the transcriptions with full context for LLM
    const mergeContext: MergeContext = {
      dictionaryEntries,
      patientName,
      patientDob,
      doctorName,
    };
    return doublePrecisionMerge(request, dictationId, result1, result2, mergeContext, preprocessingMetadata);
  }
  
  // Transkription über die einheitliche Transkriptions-Pipeline.
  // Kein Provider-Fallback: schlägt der Provider fehl, schlägt die Verarbeitung fehl.
  const defaultModel = getWhisperOfflineModelPath(runtimeConfig.whisperOfflineModel);
  const useVoxtralUrl2 = await getUserUseVoxtralUrl2WithRequest(request, username);
  const result = await transcribe(audioBlob, {
    filename: audioUploadFilename(audioBlob),
    provider: provider,
    initialPrompt,
    speedMode: 'precision',
    whisperModel: defaultModel,
    voxtralUseFinetune: runtimeConfig.voxtralLocalUseFinetune,
    useVoxtralUrl2,
  });
  return { text: result.text, segments: result.segments };

}

// Correct text using LLM — delegiert an das tiefe Korrektur-Modul.
async function correctText(
  request: NextRequest,
  text: string,
  username: string,
  patientName?: string,
  patientDob?: string,
  dictionaryEntries?: MergedDictionaryEntry[],
  protectedWords?: Set<string>,
  disabledAbbreviationIds?: Set<string>,
  customAbbreviationReplacements?: Record<string, string>
): Promise<string> {
  return correctDictation(request, text, {
    username,
    patientName,
    patientDob,
    basePrompt: DICTATION_PROCESSOR_PROMPT,
    chunkPrompt: DICTATION_PROCESSOR_CHUNK_PROMPT,
    maxSentences: LM_STUDIO_MAX_SENTENCES,
    dedupeAdjacentSentences: true,
    protectedWords,
    disabledAbbreviationIds,
    customAbbreviationReplacements,
    phoneticNameHint: true,
  });
}

// LLM helper
async function getLLMConfig(request: NextRequest) {
  return resolveConfig(request);
}

// Split text into chunks of sentences for smaller models (LM Studio)
const LM_STUDIO_MAX_SENTENCES = 25;
