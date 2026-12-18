import { NextRequest, NextResponse } from 'next/server';
import {
  getDictationByIdWithRequest,
  getAudioDataWithRequest,
  initOfflineDictationTableWithRequest,
  updateCorrectedTextWithRequest,
} from '@/lib/offlineDictationDb';
import {
  deleteCorrectionLogByDictationIdWithRequest,
  getCorrectionLogByDictationIdWithRequest,
  logDoublePrecisionCorrectionWithRequest,
  logLLMCorrectionWithRequest,
  logPhonemCorrectionWithRequest,
  logTextFormattingCorrectionWithRequest,
  initCorrectionLogTableWithRequest,
} from '@/lib/correctionLogDb';
import { getRuntimeConfigWithRequest } from '@/lib/configDb';
import { loadDictionaryWithRequest } from '@/lib/dictionaryDb';
import { calculateChangeScore } from '@/lib/changeScore';
import { preprocessTranscriptionDetailed, preprocessWithoutDictionary, removeFillerWords, removeMarkdownFormatting } from '@/lib/textFormatting';
import { buildProtectedWordsFromOperations } from '@/lib/phoneticMatch';
import { getStandardDictEntries } from '@/lib/standardDictionaryDb';
import { mergeDictionary, type MergedDictionaryEntry } from '@/lib/dictionaryMerge';
import { getUserSettingsWithRequest, userExistsInDb } from '@/lib/usersDb';
import { mergeTranscriptionsWithMarkers, stripNovelWordsFromMergeOutput, restoreMissingMedicalCodes, TranscriptionResult, MergeContext } from '@/lib/doublePrecision';
import { runDoublePrecisionMerge } from '@/lib/doublePrecisionMerge';
import { RECORRECT_BASE_PROMPT } from '@/prompts/offline/recorrect-system-prompt';
import { resolveConfig, isLlmTokenLimitError } from '@/lib/llmClient';
import { correctDictation } from '@/lib/korrektur';
import { phonemSidecarEnabled, phonemMode, phonemGeneralCheckEnabled } from '@/lib/phonemSidecar';
import { getConfusableDictEntries } from '@/lib/confusableDictionaryDb';
import { startPhonemPrefetch, applyFinalPhonemCorrection } from '@/lib/phonemCorrection';

export const runtime = 'nodejs';
export const maxDuration = 120; // 2 minutes max

interface CorrectionLogMetadata {
  rawInputsLogged?: boolean;
}

/**
 * Parse Double Precision log to extract both transcriptions
 * Format:
 * [DOUBLE PRECISION - UNTERSCHIEDE GEFUNDEN]
 * 
 * Transkription A (provider1):
 * <text1>
 * 
 * Transkription B (provider2):
 * <text2>
 * 
 * Markierte Unterschiede:
 * <mergedTextWithMarkers>
 */
function parseDoublePrecisionLog(logText: string): { text1: string; text2: string; provider1: string; provider2: string } | null {
  console.log(`[ReCorrect] Parsing Double Precision log (${logText.length} chars)`);
  
  // Provider names can contain nested parentheses like "whisperx (cstr/whisper-large-v3-turbo-german-int8_float32)"
  // So we need to match everything up to "):\n" at end of line
  
  // Match Transkription A - find the line, then capture provider and text
  const headerAMatch = logText.match(/Transkription A \((.+)\):\n/);
  if (!headerAMatch) {
    console.log('[ReCorrect] Failed to match Transkription A header');
    console.log('[ReCorrect] Log preview:', logText.substring(0, 500));
    return null;
  }
  
  const provider1 = headerAMatch[1];
  const afterHeaderA = logText.indexOf(headerAMatch[0]) + headerAMatch[0].length;
  
  // Find where Transkription B starts
  const headerBMatch = logText.match(/\n\nTranskription B \((.+)\):\n/);
  if (!headerBMatch) {
    console.log('[ReCorrect] Failed to match Transkription B header');
    return null;
  }
  
  const provider2 = headerBMatch[1];
  const startOfB = logText.indexOf(headerBMatch[0]);
  const afterHeaderB = startOfB + headerBMatch[0].length;
  
  // Text A is between end of header A and start of header B
  const text1 = logText.substring(afterHeaderA, startOfB).trim();
  
  // Find where "Markierte Unterschiede:" starts
  const markierteMatch = logText.indexOf('\n\nMarkierte Unterschiede:');
  if (markierteMatch === -1) {
    console.log('[ReCorrect] Failed to find "Markierte Unterschiede:" section');
    return null;
  }
  
  // Text B is between end of header B and start of Markierte Unterschiede
  const text2 = logText.substring(afterHeaderB, markierteMatch).trim();
  
  console.log(`[ReCorrect] Successfully parsed transcripts:`);
  console.log(`[ReCorrect]   A (${provider1}): ${text1.length} chars`);
  console.log(`[ReCorrect]   B (${provider2}): ${text2.length} chars`);
  
  return { provider1, text1, provider2, text2 };
}

// Helper function to extract doctor surname from username
function extractDoctorName(username: string): string {
  return username.replace(/\d+$/, '');
}

// LLM Config helper
async function getLLMConfig(request: NextRequest): Promise<{ provider: string; model: string }> {
  const runtimeConfig = await getRuntimeConfigWithRequest(request);
  const provider = runtimeConfig.llmProvider;
  
  if (provider === 'lmstudio') {
    return {
      provider: 'lmstudio',
      model: runtimeConfig.lmStudioModelOverride || process.env.LLM_STUDIO_MODEL || 'local-model'
    };
  }
  
  if (provider === 'mistral') {
    return {
      provider: 'mistral',
      model: runtimeConfig.mistralModel || 'mistral-large-latest'
    };
  }
  
  return {
    provider: 'openai',
    model: runtimeConfig.openaiModel || 'gpt-4o-mini'
  };
}

/**
 * Perform Double Precision merge using current LLM settings
 */
async function doublePrecisionMerge(
  request: NextRequest,
  dictationId: number,
  result1: TranscriptionResult,
  result2: TranscriptionResult,
  mergeContext?: MergeContext,
  metadata?: unknown,
  username?: string,
): Promise<string> {
  console.log(`[ReCorrect DoublePrecision] Merging transcriptions from ${result1.provider} and ${result2.provider}`);
  
  const merged = mergeTranscriptionsWithMarkers(result1, result2);
  const runtimeConfig = await getRuntimeConfigWithRequest(request);
  const llmProvider = runtimeConfig.llmProvider;
  
  if (!merged.hasDifferences) {
    const sourceText = merged.mergedTextWithMarkers;
    console.log(
      `[ReCorrect DoublePrecision] No unresolved differences found, using merged transcription ` +
      `(auto-resolved omissions: ${merged.autoResolvedDifferences})`
    );
    
    // Log that Double Precision was performed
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
        0,
        { ...(typeof metadata === 'object' && metadata !== null ? metadata as Record<string, unknown> : {}), rawInputsLogged: true }
      );
    } catch (logError: any) {
      console.warn(`[ReCorrect DoublePrecision] Failed to log: ${logError.message}`);
    }
    
    return sourceText;
  }
  
  console.log('[ReCorrect DoublePrecision] Differences found, sending to LLM for resolution');
  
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
      meta: { endpoint: 'recorrect/double-precision', username: username || 'unknown' },
    });
    finalText = (typeof mergeResult.text === 'string' ? mergeResult.text.trim() : (mergeResult.text ? String(mergeResult.text) : '')) || result1.text;
    if (mergeResult.chunked) {
      console.log(`[ReCorrect DoublePrecision] Chunkweiser Merge: ${mergeResult.calls} Calls`);
    }
  } catch (mergeError: any) {
    // Token-Limit-Fehler nach chunkweisem Merge: nicht mehr still fallen,
    // sondern propagieren (Route gibt dann HTTP 500 zurück).
    if (isLlmTokenLimitError(mergeError)) {
      console.error(`[ReCorrect DoublePrecision] Token-Limit auch nach chunkweisem Merge: ${mergeError.message}`);
      throw mergeError;
    }
    // Andere Fehler: auf die erste Transkription zurückfallen (bisheriges Verhalten).
    console.error(`[ReCorrect DoublePrecision] Merge LLM failed: ${mergeError.message}, falling back to first transcription`);
    finalText = result1.text;
  }

  // Remove any Markdown formatting that the LLM may have added despite instructions
  finalText = removeMarkdownFormatting(finalText);
  finalText = removeFillerWords(finalText);

  const guardedMergeResult = stripNovelWordsFromMergeOutput(merged.text1, merged.text2, finalText);
  if (guardedMergeResult.removedWords.length > 0) {
    console.log(
      `[ReCorrect DoublePrecision] Removed ${guardedMergeResult.removedWords.length} novel merge words: ` +
      `${guardedMergeResult.removedWords.slice(0, 5).join(', ')}`
    );
    finalText = guardedMergeResult.text;
  }

  // Stelle medizinische Codes/IDs wieder her, die das LLM fälschlich entfernt hat
  // WICHTIG: Originaltexte verwenden, da das Preprocessing Codes wie R004998-26
  // fusionieren kann.
  const codesRestored = restoreMissingMedicalCodes(
    result1.originalText ?? merged.text1,
    result2.originalText ?? merged.text2,
    finalText
  );
  if (codesRestored !== finalText) {
    console.log(`[ReCorrect DoublePrecision] ✓ Missing medical codes restored`);
    finalText = codesRestored;
  }
  
  console.log(`[ReCorrect DoublePrecision] ✓ Merged text length: ${finalText.length} chars (after Markdown cleanup)`);
  
  // Log double precision correction
  try {
    const dpChangeScore = calculateChangeScore(result1.text, finalText);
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
    console.log(`[ReCorrect DoublePrecision] ✓ Logged (model: ${modelProvider}/${modelName}, score: ${dpChangeScore}%)`);
  } catch (logError: any) {
    console.warn(`[ReCorrect DoublePrecision] Failed to log: ${logError.message}`);
  }
  
  return finalText;
}

/**
 * Perform final LLM correction — delegiert an das tiefe Korrektur-Modul.
 */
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
    basePrompt: RECORRECT_BASE_PROMPT,
    overrideKey: 'offline/recorrect-system-prompt',
    protectedWords,
    disabledAbbreviationIds,
    customAbbreviationReplacements,
    phoneticNameHint: false,
    logEndpoint: 'recorrect',
  });
}

/**
 * POST: Re-run the complete LLM correction pipeline
 * - If Double Precision logs exist with two transcripts, re-run the merge
 * - Then run the final LLM correction
 */
export async function POST(req: NextRequest) {
  try {
    await initOfflineDictationTableWithRequest(req);
    await initCorrectionLogTableWithRequest(req);
    
    const { dictationId, discardOldProtocols = false } = await req.json();
    
    if (!dictationId) {
      return NextResponse.json({ error: 'dictationId required' }, { status: 400 });
    }
    
    // Get dictation
    const dictation = await getDictationByIdWithRequest(req, dictationId);
    if (!dictation) {
      return NextResponse.json({ error: 'Dictation not found' }, { status: 404 });
    }
    
    if (dictation.status !== 'completed') {
      return NextResponse.json({ error: 'Dictation is not completed yet' }, { status: 400 });
    }
    
    console.log(`[ReCorrect] Starting re-correction for dictation #${dictationId}`);

    // Phonem-Sidecar: Phone-Kette früh parallel starten (textunabhängig).
    // Die finale Korrektur läuft GANZ AM ENDE – nach Double-Precision-Judge
    // und LLM-Korrektur –, damit auch ein vom Judge falsch gewähltes Wort
    // noch akustisch korrigiert werden kann. Best-effort: nur bei aktivem
    // Sidecar überhaupt Audio laden; Fehler/fehlendes Audio → unverändert.
    const phonemAudio = phonemSidecarEnabled()
      ? await getAudioDataWithRequest(req, dictationId).catch(() => null)
      : null;
    const phonemPrefetch = phonemAudio
      ? startPhonemPrefetch(new Uint8Array(phonemAudio.audio_data), phonemAudio.audio_mime_type)
      : undefined;

    if (discardOldProtocols) {
      await deleteCorrectionLogByDictationIdWithRequest(req, dictationId);
      console.log(`[ReCorrect] Old correction logs discarded for dictation #${dictationId}`);
    }
    
    // Convert patient_name and patient_dob to strings (they may come as Date objects or null from DB)
    // Use 'any' cast because the DB may return Date objects even though TypeScript expects strings
    const rawPatientName = dictation.patient_name as any;
    const rawPatientDob = dictation.patient_dob as any;
    const patientName = typeof rawPatientName === 'string' 
      ? rawPatientName 
      : (rawPatientName instanceof Date 
          ? rawPatientName.toISOString().split('T')[0] 
          : (rawPatientName ? String(rawPatientName) : undefined));
    const patientDob = typeof rawPatientDob === 'string' 
      ? rawPatientDob 
      : (rawPatientDob instanceof Date 
          ? rawPatientDob.toISOString().split('T')[0] 
          : (rawPatientDob ? String(rawPatientDob) : undefined));
    
    console.log(`[ReCorrect] Patient context - name: "${patientName || '(none)'}", dob: "${patientDob || '(none)'}", username: "${dictation.username || '(none)'}"`);
    console.log(`[ReCorrect] Raw DB types - patient_name: ${typeof rawPatientName} (${rawPatientName instanceof Date ? 'Date' : 'not Date'}), patient_dob: ${typeof rawPatientDob} (${rawPatientDob instanceof Date ? 'Date' : 'not Date'})`);
    
    // Get correction logs to find the most recent Double Precision entry.
    // Logs are loaded ascending by created_at; using the first match can
    // accidentally resurrect stale merge inputs from an older re-correction run.
    const logs = await getCorrectionLogByDictationIdWithRequest(req, dictationId);
    const doublePrecisionLog = [...logs].reverse().find(l => l.correction_type === 'doublePrecision');
    const doublePrecisionMetadata = (doublePrecisionLog?.metadata ?? {}) as CorrectionLogMetadata;
    
    // Load dictionaries and resolve them through the one precedence rule.
    // If user doesn't exist in DB, fall back to root's dictionary and settings.
    const userExists = dictation.username ? await userExistsInDb(req, dictation.username) : false;
    const effectiveUsername = userExists ? dictation.username : 'root';
    const dictionary = effectiveUsername
      ? await loadDictionaryWithRequest(req, effectiveUsername)
      : { private: [], group: [] };
    const standardEntries = await getStandardDictEntries(req);
    const dictionaryEntries = mergeDictionary({
      private: dictionary.private,
      group: dictionary.group,
      standard: standardEntries,
      dictionarySet: 'medical',
    });
    console.log(
      `[ReCorrect] Dictionary loaded: private=${dictionary.private.length}, ` +
      `group=${dictionary.group.length}, standard=${standardEntries.length}, ` +
      `merged=${dictionaryEntries.length} for user "${effectiveUsername || '(none)'}"`
    );

    // Benutzereinstellungen laden: deaktivierte Abkürzungen + Custom-Overrides.
    // Ohne diese würden bei der Nachkorrektur ALLE Abkürzungen angewendet.
    let disabledAbbreviationIds: Set<string> | undefined;
    let disabledFormattingIds: Set<string> | undefined;
    let customFormattings: { controlWords?: Record<string, string> } | undefined;
    if (effectiveUsername) {
      try {
        const settings = await getUserSettingsWithRequest(req, effectiveUsername);
        if (settings?.disabledAbbreviations && settings.disabledAbbreviations.length > 0) {
          disabledAbbreviationIds = new Set(settings.disabledAbbreviations);
        }
        if (settings?.disabledFormattings && settings.disabledFormattings.length > 0) {
          disabledFormattingIds = new Set(settings.disabledFormattings);
        }
        if (settings?.customFormattings) {
          const replacements: Record<string, string> = {};
          for (const [id, ov] of Object.entries(settings.customFormattings)) {
            if (ov.replacement) replacements[id] = ov.replacement;
          }
          if (Object.keys(replacements).length > 0) customFormattings = { controlWords: replacements };
        }
        console.log(
          `[ReCorrect] Settings: disabledAbbreviations=${disabledAbbreviationIds?.size ?? 0}, ` +
          `customReplacements=${customFormattings?.controlWords ? Object.keys(customFormattings.controlWords).length : 0}`
        );
      } catch (e: any) {
        console.warn('[ReCorrect] Fehler beim Laden der User-Settings:', e?.message);
      }
    }
    
    // Extract doctor name
    const doctorName = dictation.username ? extractDoctorName(dictation.username) : undefined;
    
    let textForCorrection: string;
    
    // Check if we have Double Precision transcripts to re-merge
    if (doublePrecisionLog && doublePrecisionLog.text_before && doublePrecisionMetadata.rawInputsLogged) {
      const parsed = parseDoublePrecisionLog(doublePrecisionLog.text_before);
      
      if (parsed && parsed.text1 && parsed.text2) {
        console.log(`[ReCorrect] Found two transcripts from Double Precision log`);
        console.log(`[ReCorrect] Transcript A (${parsed.provider1}): ${parsed.text1.length} chars`);
        console.log(`[ReCorrect] Transcript B (${parsed.provider2}): ${parsed.text2.length} chars`);
        
        // Re-run Double Precision merge with current LLM settings
        const mergeContext: MergeContext = {
          dictionaryEntries,
          patientName,
          patientDob,
          doctorName,
        };

        const preprocessedResult1 = preprocessTranscriptionDetailed(
          parsed.text1,
          dictionaryEntries,
          { targetUsername: dictation.username },
          disabledAbbreviationIds,
          customFormattings,
          disabledFormattingIds
        );

        // Log preprocessing (inkl. phonetischem Matching) für Transkription A
        if (preprocessedResult1.text !== parsed.text1) {
          try {
            const changeScore1 = calculateChangeScore(parsed.text1, preprocessedResult1.text);
            await logTextFormattingCorrectionWithRequest(
              req,
              dictationId,
              parsed.text1,
              preprocessedResult1.text,
              changeScore1,
              {
                version: 1,
                targetUsername: dictation.username,
                dictionaryOperations: preprocessedResult1.operations,
                phase: 'doublePrecisionPreprocess',
                provider: parsed.provider1
              }
            );
            console.log(`[ReCorrect] ✓ Preprocessing changes for ${parsed.provider1} logged (score: ${changeScore1}%)`);
          } catch (logError: any) {
            console.warn(`[ReCorrect] Failed to log preprocessing for ${parsed.provider1}: ${logError.message}`);
          }
        }

        const preprocessedResult2 = preprocessTranscriptionDetailed(
          parsed.text2,
          dictionaryEntries,
          { targetUsername: dictation.username },
          disabledAbbreviationIds,
          customFormattings,
          disabledFormattingIds
        );

        // Log preprocessing (inkl. phonetischem Matching) für Transkription B
        if (preprocessedResult2.text !== parsed.text2) {
          try {
            const changeScore2 = calculateChangeScore(parsed.text2, preprocessedResult2.text);
            await logTextFormattingCorrectionWithRequest(
              req,
              dictationId,
              parsed.text2,
              preprocessedResult2.text,
              changeScore2,
              {
                version: 1,
                targetUsername: dictation.username,
                dictionaryOperations: preprocessedResult2.operations,
                phase: 'doublePrecisionPreprocess',
                provider: parsed.provider2
              }
            );
            console.log(`[ReCorrect] ✓ Preprocessing changes for ${parsed.provider2} logged (score: ${changeScore2}%)`);
          } catch (logError: any) {
            console.warn(`[ReCorrect] Failed to log preprocessing for ${parsed.provider2}: ${logError.message}`);
          }
        }

        if (preprocessedResult1.text !== parsed.text1 || preprocessedResult2.text !== parsed.text2) {
          console.log(
            `[ReCorrect] Preprocessed Double Precision inputs: ` +
            `${parsed.provider1} ${parsed.text1.length}→${preprocessedResult1.text.length} chars, ` +
            `${parsed.provider2} ${parsed.text2.length}→${preprocessedResult2.text.length} chars`
          );
        }
        
        const preprocessingMetadata = {
          version: 1,
          targetUsername: dictation.username,
          dictionaryOperations: [
            ...preprocessedResult1.operations,
            ...preprocessedResult2.operations,
          ],
        };

        textForCorrection = await doublePrecisionMerge(
          req,
          dictationId,
          { text: preprocessedResult1.text, originalText: parsed.text1, provider: parsed.provider1 },
          { text: preprocessedResult2.text, originalText: parsed.text2, provider: parsed.provider2 },
          mergeContext,
          preprocessingMetadata,
          dictation.username
        );
        
        console.log(`[ReCorrect] Double Precision merge complete: ${textForCorrection.length} chars`);
      } else {
        console.log(`[ReCorrect] Could not parse Double Precision log, using raw_transcript`);
        textForCorrection = dictation.raw_transcript || dictation.transcript || '';
      }
    } else {
      // Older Double Precision logs stored already-preprocessed inputs. Reusing them
      // hides deterministic dictionary changes during re-correction, so only
      // re-run DP when we know raw inputs were logged.
      console.log(`[ReCorrect] No reusable raw-input Double Precision log found, using raw_transcript`);
      textForCorrection = dictation.raw_transcript || dictation.transcript || '';
    }
    
    if (!textForCorrection) {
      return NextResponse.json({ error: 'No transcript available for correction' }, { status: 400 });
    }
    
    // Step 1: Preprocess (formatting + dictionary)
    const textBeforeFormatting = textForCorrection;
    const preprocessingResult = preprocessTranscriptionDetailed(
      textForCorrection,
      dictionaryEntries,
      { targetUsername: dictation.username },
      disabledAbbreviationIds,
      customFormattings,
      disabledFormattingIds
    );
    const preprocessedText = preprocessingResult.text;
    
    // Log text formatting if changed
    if (preprocessedText !== textBeforeFormatting) {
      try {
        const formattingChangeScore = calculateChangeScore(textBeforeFormatting, preprocessedText);
        await logTextFormattingCorrectionWithRequest(
          req,
          dictationId,
          textBeforeFormatting,
          preprocessedText,
          formattingChangeScore,
          { version: 1, targetUsername: dictation.username, dictionaryOperations: preprocessingResult.operations }
        );
        console.log(`[ReCorrect] ✓ Text formatting logged (score: ${formattingChangeScore}%)`);
      } catch (logError: any) {
        console.warn(`[ReCorrect] Failed to log formatting: ${logError.message}`);
      }
    }
    
    // Step 2: Final LLM correction
    const textBeforeLLM = preprocessedText;
    
    // Baue geschützte Wörter aus Preprocessing
    const protectedWords = buildProtectedWordsFromOperations(preprocessingResult.operations);
    if (protectedWords.size > 0) {
      console.log(`[ReCorrect] Protected words from preprocessing: ${protectedWords.size} unique words`);
    }
    
    const correctedText = await correctText(
      req,
      preprocessedText,
      dictation.username,
      patientName,
      patientDob,
      dictionaryEntries,
      protectedWords,
      disabledAbbreviationIds,
      customFormattings?.controlWords
    );
    
    // Log LLM correction if changed
    if (correctedText !== textBeforeLLM) {
      try {
        const llmChangeScore = calculateChangeScore(textBeforeLLM, correctedText);
        const llmConfig = await getLLMConfig(req);
        await logLLMCorrectionWithRequest(
          req,
          dictationId,
          textBeforeLLM,
          correctedText,
          llmConfig.model,
          llmConfig.provider,
          llmChangeScore
        );
        console.log(`[ReCorrect] ✓ LLM correction logged (model: ${llmConfig.provider}/${llmConfig.model}, score: ${llmChangeScore}%)`);
      } catch (logError: any) {
        console.warn(`[ReCorrect] Failed to log LLM correction: ${logError.message}`);
      }
    }
    
    // ── Finale Phonem-Korrektur (letzter Schritt) ─────────────────────────
    // Läuft nach Double-Precision-Judge und LLM-Korrektur: Auch wenn ein STT
    // das Wort korrekt erkannt hat, das Judge-LLM aber die falsche Variante
    // gewählt hat, korrigiert hier noch die Akustik. Best-effort: bei jedem
    // Fehler (Sidecar aus/Timeout/Netz) bleibt der Text unverändert.
    let finalCorrectedText = correctedText;
    if (phonemPrefetch) {
      try {
        const confusableEntries = await getConfusableDictEntries(req).catch((e) => {
          console.warn('[ReCorrect Phonem] Laden fehlgeschlagen:', e?.message || e);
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
          console.log(`[ReCorrect Phonem] ✓ Finale Phonem-Korrektur angewendet: ${phonemOutcome.debug}`);
          finalCorrectedText = phonemOutcome.text;
        } else {
          console.log(`[ReCorrect Phonem] Keine Änderung: ${phonemOutcome.debug}`);
        }
        // Protokoll auch ohne Textänderung schreiben, solange die Akustik
        // tatsächlich analysiert wurde (Diagnose des Phonem-Strings).
        if (phonemOutcome.ran && (phonemOutcome.changed || (phonemOutcome.phones?.length ?? 0) > 0)) {
          try {
            const phonemChangeScore = calculateChangeScore(correctedText, phonemOutcome.text);
            await logPhonemCorrectionWithRequest(
              req,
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
            console.warn(`[ReCorrect Phonem] Failed to log phonem correction: ${logError.message}`);
          }
        }
      } catch (phonemError: any) {
        // Nie die Pipeline gefährden – der Text bleibt, wie er ist.
        console.warn('[ReCorrect Phonem] Fehler (ignoriert):', phonemError?.message || phonemError);
      }
    }

    // Calculate final change score (from raw transcript to final):
    // Steuerwörter/Abkürzungen werden vorab auf die Vergleichsbasis angewendet
    // und zählen nicht als Änderung.
    const rawTranscript = dictation.raw_transcript || dictation.transcript || '';
    const changeScoreBaselineText = preprocessWithoutDictionary(
      rawTranscript,
      dictionaryEntries,
      disabledAbbreviationIds,
      customFormattings,
      disabledFormattingIds
    );
    const finalChangeScore = calculateChangeScore(changeScoreBaselineText, finalCorrectedText);
    
    // Save corrected text to database immediately
    await updateCorrectedTextWithRequest(req, dictationId, finalCorrectedText, finalChangeScore);
    console.log(`[ReCorrect] ✓ Saved to DB - dictation #${dictationId}`);
    
    console.log(`[ReCorrect] ✓ Complete - Final text: ${finalCorrectedText.length} chars, change score: ${finalChangeScore}%`);
    
    return NextResponse.json({
      success: true,
      correctedText: finalCorrectedText,
      changeScore: finalChangeScore,
      hadDoublePrecision: !!doublePrecisionLog,
      doublePrecisionReRan: !!(doublePrecisionLog && doublePrecisionMetadata.rawInputsLogged && parseDoublePrecisionLog(doublePrecisionLog.text_before)),
      llmProvider: (await getLLMConfig(req)).provider,
      llmModel: (await getLLMConfig(req)).model,
      discardedOldProtocols: !!discardOldProtocols,
    });
    
  } catch (error: any) {
    console.error('[ReCorrect] Error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
