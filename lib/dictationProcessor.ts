import { NextRequest } from 'next/server';
import { transcribe, TranscriptionProviderId } from '@/lib/transcriptionPipeline';
import {
  getPendingDictationsWithRequest,
  markDictationProcessingWithRequest,
  completeDictationWithRequest,
  markDictationErrorWithRequest,
  getDictationByIdWithRequest,
  getAudioDataWithRequest,
  initOfflineDictationTableWithRequest,
  updateAudioDataWithRequest,
} from '@/lib/offlineDictationDb';
import {
  initCorrectionLogTableWithRequest,
  logTextFormattingCorrectionWithRequest,
  logLLMCorrectionWithRequest,
  logDoublePrecisionCorrectionWithRequest,
} from '@/lib/correctionLogDb';
import { getRuntimeConfigWithRequest, getWhisperOfflineModelPath, getEffectiveOfflineService, getEffectiveDoublePrecisionService } from '@/lib/configDb';
import { loadDictionaryWithRequest } from '@/lib/dictionaryDb';
import { getUserSettingsWithRequest } from '@/lib/usersDb';
import { formatGroupPromptInsertSection, getPromptInsertsForUserGroupsWithRequest } from '@/lib/groupDictionaryDb';
import { calculateChangeScore } from '@/lib/changeScore';
import { preprocessTranscriptionDetailed, removeMarkdownFormatting } from '@/lib/textFormatting';
import { applyLLMPhoneticGuard, PHONETIC_DEBUG_LOGGING, buildProtectedWordsFromOperations } from '@/lib/phoneticMatch';
import { enforceAbbreviations } from '@/lib/abbreviationGuard';
import { compressAudioForSpeech } from '@/lib/audioCompression';
import { mergeTranscriptionsWithMarkers, createMergePrompt, stripNovelWordsFromMergeOutput, restoreMissingMedicalCodes, TranscriptionResult, MergeContext } from '@/lib/doublePrecision';
import { getStandardDictEntries } from '@/lib/standardDictionaryDb';
import { mergeDictionary, type MergedDictionaryEntry } from '@/lib/dictionaryMerge';
import { DICTATION_PROCESSOR_PROMPT } from '@/prompts/worker/dictation-processor-prompt';
import { DICTATION_PROCESSOR_CHUNK_PROMPT } from '@/prompts/worker/dictation-processor-chunk-prompt';
import { getEffectivePrompt } from '@/lib/promptOverrides';
import { chat, resolveConfig } from '@/lib/llmClient';
import {
  correctInChunks,
  splitTextIntoChunks,
  splitTextIntoChunksByCharLimit,
  CLOUD_LLM_MAX_CHARS,
} from '@/lib/textStructure';

// Worker state - avoid concurrent processing
let isProcessing = false;
let lastProcessTime = 0;

/** Current processing state (read-only for status endpoint) */
export function getWorkerState() {
  return { isProcessing, lastProcessTime };
}

/**
 * Process all pending dictations (up to `limit`).
 * Returns immediately if already processing.
 */
export async function processAllPending(request: NextRequest, limit = 5): Promise<{ processed: number; errors: number }> {
  if (isProcessing) return { processed: 0, errors: 0 };

  isProcessing = true;
  lastProcessTime = Date.now();

  try {
    await initOfflineDictationTableWithRequest(request);
    await initCorrectionLogTableWithRequest(request);
    const pending = await getPendingDictationsWithRequest(request, limit);
    if (pending.length === 0) return { processed: 0, errors: 0 };

    console.log(`[Worker] Found ${pending.length} pending dictations`);
    let processed = 0;
    let errors = 0;

    for (const dictation of pending) {
      try {
        await processDictation(request, dictation.id);
        processed++;
      } catch (error: any) {
        console.error(`[Worker] Failed to process #${dictation.id}:`, error.message);
        errors++;
      }
    }

    console.log(`[Worker] Batch complete: ${processed} processed, ${errors} errors`);
    return { processed, errors };
  } finally {
    isProcessing = false;
  }
}

// Process a single dictation - exported for direct use from other handlers
export async function processDictation(request: NextRequest, dictationId: number): Promise<void> {
  console.log(`[Worker] Processing dictation #${dictationId}`);
  await initCorrectionLogTableWithRequest(request);
  
  // Load metadata (without audio – fetched separately from dictation_audio table)
  const dictation = await getDictationByIdWithRequest(request, dictationId);
  if (!dictation) {
    throw new Error(`Dictation #${dictationId} not found`);
  }
  
  // Load audio from separate table
  const audioResult = await getAudioDataWithRequest(request, dictationId);
  if (!audioResult) {
    throw new Error(`Dictation #${dictationId} has no audio data`);
  }
  
  console.log(`[Worker] Dictation #${dictationId} loaded: audio_data=${audioResult.audio_data.length} bytes, mime=${audioResult.audio_mime_type}`);
  
  // Mark as processing
  await markDictationProcessingWithRequest(request, dictationId);
  
  try {
    // Step 1: Transcribe audio
    console.log(`[Worker] Transcribing dictation #${dictationId}...`);
    // Convert Buffer to Uint8Array for Blob compatibility
    const audioData = new Uint8Array(audioResult.audio_data);
    const audioBlob = new Blob([audioData], { type: audioResult.audio_mime_type });
    console.log(`[Worker] Audio blob created: size=${audioBlob.size}, type=${audioBlob.type}, originalMime=${audioResult.audio_mime_type}`);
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
    const dictionary = dictation.username
      ? await loadDictionaryWithRequest(request, dictation.username)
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
    let customFormattings: { controlWords?: Record<string, string>; abbreviations?: Record<string, string> } | undefined;
    if (dictation.username) {
      try {
        const settings = await getUserSettingsWithRequest(request, dictation.username);
        console.log(`[Worker] Settings fuer ${dictation.username}: customFormattings =`, settings?.customFormattings ? `vorhanden (${Object.keys(settings.customFormattings).length} Eintraege)` : 'KEINE');
        if (settings?.disabledAbbreviations && settings.disabledAbbreviations.length > 0) {
          disabledAbbreviationIds = new Set(settings.disabledAbbreviations);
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
      customFormattings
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
    
    // Berechne Änderungsscore für Ampelsystem (compare with raw transcript)
    const changeScore = calculateChangeScore(rawTranscript, correctedText);
    console.log(`[Worker] Change score for #${dictationId}: ${changeScore}%`);
    
    // DEBUG: Log what we're saving to DB
    console.log(`[Worker] Saving to DB: rawTranscript=${rawTranscript?.length || 0} chars, segments=${segments?.length || 0} items, correctedText=${correctedText?.length || 0} chars`);
    if (segments && segments.length > 0) {
      console.log(`[Worker] Segments JSON preview: ${JSON.stringify(segments).substring(0, 300)}...`);
    }
    
    await completeDictationWithRequest(request, dictationId, {
      rawTranscript: rawTranscript,
      segments: segments, // Word-level timestamps for "Mitlesen" highlighting
      transcript: rawTranscript, // Keep for backwards compatibility
      correctedText: correctedText,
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
    
  } catch (error: any) {
    console.error(`[Worker] ✗ Error processing dictation #${dictationId}:`, error.message);
    console.error(`[Worker] ✗ Full stack trace:`, error.stack);
    await markDictationErrorWithRequest(request, dictationId, error.message);
    throw error;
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
  voxtralUseFinetune?: boolean
): Promise<TranscriptionResult> {
  console.log(`[Worker] Transcribing with ${provider}${whisperModel ? ` (model: ${whisperModel})` : ''}...`);

  const result = await transcribe(audioBlob, {
    filename: audioUploadFilename(audioBlob),
    provider,
    initialPrompt,
    // Offline-Modus immer mit Alignment (Word-Level-Timestamps für die Mitlesefunktion)
    speedMode: 'precision',
    whisperModel,
    voxtralUseFinetune,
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
  
  const mergePrompt = createMergePrompt(merged, mergeContext);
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

  const mergeMessages = [
    { role: 'system', content: mergePrompt },
    { role: 'user', content: 'Erstelle den finalen Text.' },
  ];

  try {
    const { content } = await chat(llmConfig, mergeMessages, { temperature: 0.1 });
    finalText = content || result1.text;
  } catch (mergeError: any) {
    // LM Studio: bei Fehlern auf die erste Transkription zurückfallen.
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
  let initialPrompt: string | undefined;
  let dictionaryEntries: MergedDictionaryEntry[] = [];
  if (username) {
    try {
      const [dictionary, standardEntries] = await Promise.all([
        loadDictionaryWithRequest(request, username),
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
  let customFormattings: { controlWords?: Record<string, string>; abbreviations?: Record<string, string> } | undefined;
  if (username) {
    try {
      const settings = await getUserSettingsWithRequest(request, username);
      if (settings?.customFormattings) {
        console.log(`[Worker correctText] customFormattings fuer ${username}: ${Object.keys(settings.customFormattings).length} Eintraege`);
      }
      if (settings?.disabledAbbreviations && settings.disabledAbbreviations.length > 0) {
        disabledAbbreviationIds = new Set(settings.disabledAbbreviations);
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
        customFormattings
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
    if (mode === 'parallel') {
      const [r1, r2] = await Promise.allSettled([
        transcribeWithProvider(audioBlob, provider, initialPrompt, primaryWhisperModel, provider === 'voxtral_local' ? voxtralFinetune : undefined),
        transcribeWithProvider(audioBlob, secondProvider, initialPrompt, dpWhisperModel, secondProvider === 'voxtral_local' ? voxtralFinetune : undefined),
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
      result1 = await transcribeWithProvider(audioBlob, provider, initialPrompt, primaryWhisperModel, provider === 'voxtral_local' ? voxtralFinetune : undefined);
      
      // Small delay to allow GPU resources to be released
      console.log(`[Worker DoublePrecision] First transcription complete, starting second...`);
      await new Promise(resolve => setTimeout(resolve, 500));

      try {
        result2 = await transcribeWithProvider(audioBlob, secondProvider, initialPrompt, dpWhisperModel, secondProvider === 'voxtral_local' ? voxtralFinetune : undefined);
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
      customFormattings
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
      customFormattings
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
  const result = await transcribe(audioBlob, {
    filename: audioUploadFilename(audioBlob),
    provider: provider,
    initialPrompt,
    speedMode: 'precision',
    whisperModel: defaultModel,
    voxtralUseFinetune: runtimeConfig.voxtralLocalUseFinetune,
  });
  return { text: result.text, segments: result.segments };

}

// Correct text using LLM
// Optimiert für MedGamma-27B (4K quantisiert)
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
  const llmConfig = await getLLMConfig(request);
  
  // Extract doctor name from username (remove trailing numbers)
  const doctorName = extractDoctorName(username);
  
  // Load runtime config to get custom prompt addition
  const runtimeConfig = await getRuntimeConfigWithRequest(request);
  const promptAddition = runtimeConfig.llmPromptAddition?.trim();
  const groupPromptInsertSection = username
    ? formatGroupPromptInsertSection(await getPromptInsertsForUserGroupsWithRequest(request, username))
    : '';
  
  // Wörterbuch wird NIEMALS an das LLM gesendet – phonetisches Matching übernimmt die Korrektur
  // (applyLLMPhoneticGuard am Ende von correctText)
  
  // Build context section for patient and doctor names
  let contextPromptSection = '';
  const contextParts: string[] = [];
  // Ensure patientName and patientDob are strings before calling .trim()
  const patientNameStr = typeof patientName === 'string' ? patientName : '';
  const patientDobStr = typeof patientDob === 'string' ? patientDob : '';
  if (patientNameStr && patientNameStr.trim()) {
    contextParts.push(`Patient: ${patientNameStr}`);
  }
  if (patientDobStr && patientDobStr.trim()) {
    contextParts.push(`Geb.: ${patientDobStr}`);
  }
  if (doctorName) {
    contextParts.push(`Arzt: Dr. ${doctorName}`);
  }
  if (contextParts.length > 0) {
    contextPromptSection = `

DIKTAT-KONTEXT:
${contextParts.join(', ')}
Korrigiere phonetisch ähnliche Namen zu diesen korrekten Schreibweisen.`;
    console.log(`[Worker] Context added to LLM prompt: ${contextParts.join(', ')}`);
  }
  
  // Combine all prompt additions
  // Combine all prompt additions (Wörterbuch wird NIEMALS mitgesendet – phonetisches Matching reicht)
  const promptSuffix = (contextPromptSection + groupPromptInsertSection + (promptAddition ? `\n\n=== OVERRULE - DIESE ANWEISUNGEN HABEN VORRANG ===\n${promptAddition}` : '')).trim();
  
  // Full system prompt for OpenAI or single-chunk processing
  const systemPrompt = `${DICTATION_PROCESSOR_PROMPT}${promptSuffix ? `
${promptSuffix}` : ''}`;

  // Simplified prompt for chunk processing
  const chunkSystemPrompt = `${DICTATION_PROCESSOR_CHUNK_PROMPT}${promptSuffix ? `\n${promptSuffix}` : ''}`;

  let result: string;
  
  // For LM Studio: Use chunked processing for longer texts unless API-Mode is enabled
  const shouldUseChunking = llmConfig.provider === 'lmstudio' && !runtimeConfig.lmStudioUseApiMode;
  
  if (shouldUseChunking) {
    const chunks = splitTextIntoChunks(text, LM_STUDIO_MAX_SENTENCES);
    
    if (chunks.length > 1) {
      console.log(`[Worker] LM Studio: Processing ${chunks.length} chunks of max ${LM_STUDIO_MAX_SENTENCES} sentences`);
      
      result = await correctInChunks(text, {
        maxSentences: LM_STUDIO_MAX_SENTENCES,
        dedupeAdjacentSentences: true,
        correctChunk: async (chunk) => {
          const chunkResult = await callLLM(llmConfig, [
            { role: 'system', content: chunkSystemPrompt },
            { role: 'user', content: `<<<DIKTAT_START>>>${chunk}<<<DIKTAT_ENDE>>>` }
          ]);
          const cleanedChunk = cleanLLMOutput(chunkResult);
          if (!cleanedChunk.trim()) {
            return null;
          }
          return cleanedChunk;
        },
      });
    } else {
      // Single chunk
      result = await callLLM(llmConfig, [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: `<<<DIKTAT_START>>>${text}<<<DIKTAT_ENDE>>>` }
      ]);
    }
  } else {
    // OpenAI or Mistral: Check if text needs chunking to avoid timeouts
    const needsCloudChunking = text.length > CLOUD_LLM_MAX_CHARS;
    
    if (needsCloudChunking) {
      const chunks = splitTextIntoChunksByCharLimit(text, CLOUD_LLM_MAX_CHARS);
      console.log(`[Worker] Cloud LLM (${llmConfig.provider}): Text too long (${text.length} chars), splitting into ${chunks.length} chunks of max ${CLOUD_LLM_MAX_CHARS} chars`);
      
      result = await correctInChunks(text, {
        maxChars: CLOUD_LLM_MAX_CHARS,
        dedupeAdjacentSentences: true,
        correctChunk: async (chunk) => {
          const chunkResult = await callLLM(llmConfig, [
            { role: 'system', content: chunkSystemPrompt },
            { role: 'user', content: `<<<DIKTAT_START>>>${chunk}<<<DIKTAT_ENDE>>>` }
          ]);
          const cleanedChunk = cleanLLMOutput(chunkResult);
          if (!cleanedChunk.trim()) {
            return null;
          }
          return cleanedChunk;
        },
      });
    } else {
      // Text fits in a single request
      result = await callLLM(llmConfig, [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: `<<<DIKTAT_START>>>${text}<<<DIKTAT_ENDE>>>` }
      ]);
    }
  }
  
  // Use robust cleanup function for final result
  let cleaned = cleanLLMOutput(result);
  
  // Remove any Markdown formatting that the LLM may have added despite instructions
  cleaned = removeMarkdownFormatting(cleaned);

  // DEBUG: Log LLM input/output for medication-like words (großgeschrieben, >5 Zeichen)
  // Aktiviert via PHONETIC_DEBUG_LOGGING in lib/phoneticMatch.ts
  const MEDICATION_PATTERN = /\b[A-Z][a-zäöüß]{4,}\b/g;
  const suspiciousOriginal = new Set(text.match(MEDICATION_PATTERN) ?? []);
  const suspiciousCleaned = new Set(cleaned.match(MEDICATION_PATTERN) ?? []);
  const allSuspicious = new Set([...suspiciousOriginal, ...suspiciousCleaned]);
  if (PHONETIC_DEBUG_LOGGING && allSuspicious.size > 0) {
    console.log(`[Worker DEBUG correctText] LLM input (text, ${text.length} chars): ${text.substring(0, 200)}${text.length > 200 ? '...' : ''}`);
    console.log(`[Worker DEBUG correctText] LLM output (cleaned, ${cleaned.length} chars): ${cleaned.substring(0, 200)}${cleaned.length > 200 ? '...' : ''}`);
    for (const w of allSuspicious) {
      const inInput = text.includes(w);
      const inOutput = cleaned.includes(w);
      const status = inInput && inOutput ? 'KEPT' : inInput && !inOutput ? 'DROPPED' : !inInput && inOutput ? 'ADDED' : 'NOT_PRESENT';
      console.log(`[Worker DEBUG correctText] suspicious-word "${w}": ${status} (input contains=${inInput}, output contains=${inOutput})`);
    }
  }

  const phoneticGuardResult = applyLLMPhoneticGuard(text, cleaned, protectedWords);
  if (phoneticGuardResult.rejectedWordReplacements > 0) {
    console.log(
      `[Worker] LLM phonetic guard rejected ${phoneticGuardResult.rejectedWordReplacements} ` +
      `word replacements in ${phoneticGuardResult.revertedChunks} chunks ` +
      `(checked: ${phoneticGuardResult.checkedWordReplacements})`
    );
  }

  // Deterministische, modellunabhängige Durchsetzung der Abkürzungen NACH dem LLM.
  // Verankert am Input (text enthält die bereits angewendeten Abkürzungen).
  const abbreviationGuardResult = enforceAbbreviations(
    text,
    phoneticGuardResult.text,
    disabledAbbreviationIds,
    customAbbreviationReplacements,
  );
  if (abbreviationGuardResult.restoredAbbreviations > 0 || abbreviationGuardResult.restoredSpokenForms > 0) {
    console.log(
      `[Worker] Abbreviation guard: ${abbreviationGuardResult.restoredAbbreviations} Kürzel wiederhergestellt, ` +
      `${abbreviationGuardResult.restoredSpokenForms} gesprochene Form(en) wiederhergestellt (modellunabhängig)`
    );
  }

  // DEBUG: After guard, check which suspicious words are present
  if (PHONETIC_DEBUG_LOGGING && allSuspicious.size > 0) {
    for (const w of allSuspicious) {
      const inFinal = phoneticGuardResult.text.includes(w);
      console.log(`[Worker DEBUG correctText] AFTER-GUARD suspicious-word "${w}": ${inFinal ? 'RESTORED' : 'STILL_MISSING'}`);
    }
  }

  // Note: Dictionary corrections are already applied in preprocessTranscription()
  // No need for cleanupText here anymore
  return abbreviationGuardResult.text;
}

// LLM helper
async function getLLMConfig(request: NextRequest) {
  return resolveConfig(request);
}

// Function to clean LLM output from prompt artifacts
function cleanLLMOutput(text: string): string {
  if (!text) return '';
  
  // Ensure text is a string
  const textStr = typeof text === 'string' ? text : String(text);
  
  let cleaned = textStr
    // Remove marker tags
    .replace(/<<<DIKTAT_START>>>/g, '')
    .replace(/<<<DIKTAT_ENDE>>>/g, '')
    .replace(/<<<DIKTAT>>>/g, '')
    .replace(/<<<BEREITS_KORRIGIERT>>>/g, '')
    .replace(/<<<ENDE_KORRIGIERT>>>/g, '')
    .trim();
  
  // Remove complete LLM meta-sentences that explain what it's doing
  // These are full sentences the LLM adds instead of just returning the corrected text
  cleaned = cleaned
    // Match entire meta-sentences about no errors/no corrections needed
    .replace(/^\s*Der (diktierte )?Text enthält keine Fehler[^.]*\.\s*/gi, '')
    .replace(/^\s*Es wurden keine Fehler gefunden[^.]*\.\s*/gi, '')
    .replace(/^\s*Der Text ist bereits korrekt[^.]*\.\s*/gi, '')
    .replace(/^\s*Keine Korrekturen (sind )?erforderlich[^.]*\.\s*/gi, '')
    .replace(/^\s*Der Text (wurde |wird )?unverändert zurückgegeben[^.]*\.\s*/gi, '')
    .replace(/^\s*Hier ist der unveränderte Text[^.]*\.\s*/gi, '')
    .replace(/^\s*Der Text muss nicht korrigiert werden[^.]*\.\s*/gi, '')
    .replace(/^\s*Es gibt keine Fehler[^.]*\.\s*/gi, '')
    .replace(/^\s*Der Text braucht keine Korrektur[^.]*\.\s*/gi, '');
  
  // Remove prefix patterns followed by colon (with optional content after colon)
  cleaned = cleaned
    .replace(/^\s*Der korrigierte Text lautet:?\s*/i, '')
    .replace(/^\s*Der korrigierte Text:?\s*/i, '')
    .replace(/^\s*Hier ist der korrigierte Text:?\s*/i, '')
    .replace(/^\s*Hier ist die Korrektur:?\s*/i, '')
    .replace(/^\s*Korrigierte[r]? Text:?\s*/i, '')
    .replace(/^\s*Korrektur:?\s*/i, '')
    .replace(/^\s*Korrigiere den folgenden diktierten Text:?\s*/i, '')
    .replace(/^\s*Output:?\s*/i, '')
    .replace(/^\s*Input:?\s*/i, '')
    .replace(/^\s*Ergebnis:?\s*/i, '')
    .replace(/^\s*Antwort:?\s*/i, '')
    .replace(/^\s*\*\*Korrigierter Text:?\*\*\s*/i, '')
    .replace(/^\s*\*\*Korrektur:?\*\*\s*/i, '')
    .replace(/korrigieren Sie bitte den Text entsprechend der vorgegebenen Regeln und geben Sie das Ergebnis zurück\.?\s*/gi, '')
    // Remove example text that might leak from system prompt
    .replace(/Der Patient äh klagt über Kopfschmerzen Punkt Er hat auch Fieber Komma etwa 38 Grad Punkt Neuer Absatz Die Diagnose lautet lösche das letzte Wort ergibt/g, '')
    .replace(/Der Patient klagt über Kopfschmerzen\. Er hat auch Fieber, etwa 38 Grad\.\s*\n?\s*Die Diagnose (ergibt|lautet)/g, '')
    .trim();
  
  // Remove surrounding quotes if the LLM wrapped the text in quotes
  if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || 
      (cleaned.startsWith('„') && cleaned.endsWith('"'))) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  
  return cleaned;
}

// Split text into chunks of sentences for smaller models (LM Studio)
const LM_STUDIO_MAX_SENTENCES = 25;

async function callLLM(
  config: Awaited<ReturnType<typeof resolveConfig>>,
  messages: { role: string; content: string }[],
  options: { jsonMode?: boolean } = {}
): Promise<string> {
  // Timeout: 5 Minuten für sehr lange Texte, 2 Minuten für normale.
  const totalInputChars = messages.reduce((sum, m) => sum + m.content.length, 0);
  const timeoutMs = totalInputChars > 20000 ? 300000 : 120000;
  const { content } = await chat(
    config,
    messages as { role: 'system' | 'user' | 'assistant'; content: string }[],
    { temperature: 0.1, jsonMode: options.jsonMode, timeoutMs },
  );
  return content;
}

