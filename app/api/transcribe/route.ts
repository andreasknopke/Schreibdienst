import { NextRequest, NextResponse } from 'next/server';
import { getRuntimeConfigWithRequest, getEffectiveOnlineService } from '@/lib/configDb';
import { getEntriesWithRequest } from '@/lib/dictionaryDb';
import { normalizeAudioForWhisper } from '@/lib/audioCompression';
import { countWords, logOnlineUsageEventWithRequest } from '@/lib/onlineUsageDb';
import { mergeDictionary, type MergedDictionaryEntry } from '@/lib/dictionaryMerge';
import { getStandardDictEntries } from '@/lib/standardDictionaryDb';
import { loadGroupDictionaryForUser } from '@/lib/groupDictionaryDb';
import { getUserSettingsWithRequest, getUserUseVoxtralUrl2WithRequest } from '@/lib/usersDb';
import { applyFormattingControlWords, stripAutoTrailingPeriod } from '@/lib/textFormatting';
import { fetchPhonemize, phonemSidecarEnabled, phonemMode, phonemLogPhonesEnabled, phonemGeneralCheckEnabled, type PhonemResult } from '@/lib/phonemSidecar';
import { getConfusableDictEntries } from '@/lib/confusableDictionaryDb';
import { correctConfusableWords, hasActiveConfusableWord, type ConfusableEntry } from '@/lib/confusableDictionary';
import { detectGeneralPhonemeDeviations, type DeviationSuggestion } from '@/lib/phonemeMatcher';
import { transcribe } from '@/lib/transcriptionPipeline';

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

// Extrahiere eindeutige korrekte Wörter aus dem Wörterbuch für initial_prompt.
// Nur Einträge mit useInPrompt=true werden berücksichtigt.
function getUniqueCorrectWords(entries: MergedDictionaryEntry[]): string {
  const uniqueWords = new Set<string>();
  for (const entry of entries) {
    if (entry.correct && entry.useInPrompt) {
      uniqueWords.add(entry.correct.trim());
    }
  }
  return Array.from(uniqueWords).join(', ');
}


/**
 * Gezielte akustische Korrektur bekannter Verwechslungen (Verwechslungs-Wörterbuch).
 *
 * Best-effort und komplett gekapselt: jeder Fehler (Sidecar aus/Timeout/Netz)
 * führt dazu, dass der Text UNVERÄNDERT weiterverwendet wird.
 *
 * Performance: Der Sidecar wird NUR angefragt, wenn überhaupt ein Schlüsselwort
 * des Wörterbuchs im Text steht. Die eigentliche Prüfung vergleicht dann nur
 * diese wenigen Kandidaten mit der Phone-Kette (keine Ausrichtung aller Wörter).
 */
interface ConfusableOutcome {
  /** Korrigierter Text; undefined = unverändert. */
  correctedText?: string;
  /** Kurztext für Server-Log/Client-Diagnose. */
  debug: string;
  /** true, wenn der Sidecar tatsächlich angefragt wurde. */
  ran: boolean;
  /** Die akustisch erkannten Phone (IPA) – nur für Diagnose. */
  phones?: string[];
  /** Stufe B: gesetzte Klammer-Optionen (nur Diagnose). */
  suggestions?: DeviationSuggestion[];
}

/**
 * Startet den Sidecar-Aufruf (Audio-Normalisierung + Phone-Holung) als
 * eigenständiges Versprechen. Liefert NIE ein ablehnendes Promise – Fehler
 * enden wie beim Client üblich bei null. Wird im Diagnose-Mode parallel zur
 * Transkription gestartet, damit der Sidecar nicht zusätzlich läuft.
 */
function startPhonemize(file: Blob): Promise<PhonemResult | null> {
  return (async () => {
    const arrayBuffer = await file.arrayBuffer();
    const raw = Buffer.from(arrayBuffer);
    const { data, mimeType, normalized } = await normalizeAudioForWhisper(raw, file.type || 'audio/wav');
    const audio = normalized ? data : raw;
    const mime = normalized ? mimeType : (file.type || 'audio/wav');
    return fetchPhonemize(audio, mime);
  })().catch(() => null);
}

async function computeConfusableCorrection(
  file: Blob,
  text: string,
  entries: ConfusableEntry[],
  /** Im Diagnose-Mode parallel zur Transkription gestartet; sonst undefined. */
  prefetched?: Promise<PhonemResult | null>,
): Promise<ConfusableOutcome> {
  if (!phonemSidecarEnabled()) return { debug: 'aus (PHONEM_SIDECAR_URL leer oder Modus off)', ran: false };
  if (phonemMode() === 'off') return { debug: 'Modus off', ran: false };
  if (!text) return { debug: 'kein Transkript-Text', ran: false };

  // Performance-Gate: Sidecar nur bei tatsächlich vorhandenem Verwechslungswort.
  // Diagnose-Mode (PHONEM_LOG_PHONES=1) und Stufe B (PHONEM_GENERAL_CHECK=1)
  // umgehen das Gate – dort wurde der Sidecar-Aufruf bereits parallel zur
  // Transkription gestartet, die Phone-Kette kostet also keine Extrazeit.
  const hasKeyWord = hasActiveConfusableWord(text, entries);
  const generalCheck = phonemGeneralCheckEnabled();
  const diagnose = !!prefetched;
  if (!hasKeyWord && !diagnose) {
    return { debug: `kein Verwechslungswort im Text (${entries.length} Einträge, Sidecar übersprungen)`, ran: false };
  }

  try {
    let result: PhonemResult | null;
    let took: number;
    if (prefetched) {
      const t0 = Date.now();
      result = await prefetched;
      took = Date.now() - t0;
    } else {
      // Der Sidecar akzeptiert nur 16-kHz-mono-WAV.
      const arrayBuffer = await file.arrayBuffer();
      const raw = Buffer.from(arrayBuffer);
      const { data, mimeType, normalized } = await normalizeAudioForWhisper(raw, file.type || 'audio/wav');
      const audio = normalized ? data : raw;
      const mime = normalized ? mimeType : (file.type || 'audio/wav');

      const t0 = Date.now();
      result = await fetchPhonemize(audio, mime);
      took = Date.now() - t0;
    }
    if (!result) {
      return { debug: `Sidecar nicht erreichbar / kein Ergebnis (${took}ms)`, ran: true };
    }

    console.log(
      `[Confusable] Phone (${result.phones.length}, dur=${result.dur?.toFixed(2)}s, rtf=${result.rtf?.toFixed(3) ?? '?'}): ${result.phones.join(' ')}`,
    );

    const { text: correctedText, corrections, decisions, coveredRanges } = correctConfusableWords(
      text,
      result.phones,
      entries,
      // 'off' ist hier bereits ausgeschlossen (early return oben).
      { mode: phonemMode() === 'detect' ? 'detect' : 'full' },
    );
    if (corrections.length > 0) {
      console.log(`[Confusable] Ersetzungen: ${corrections.map((c) => `${c.from}→${c.to}`).join(', ')}`);
    }
    const replaced = (decisions ?? []).filter((d) => d.action === 'replace');
    const suggested = (decisions ?? []).filter((d) => d.action === 'suggest');
    for (const d of decisions ?? []) {
      if (d.action === 'keep') continue;
      console.log(
        `[Confusable] ${d.action}: "${d.written}"→"${d.alternative}" ` +
          `written=${d.writtenCost.toFixed(3)} candidate=${d.candidateCost.toFixed(3)} margin=${d.margin.toFixed(3)} ` +
          `slice=[${(d.slicePhones ?? []).join(' ')}]`,
      );
    }

    // ── Stufe B: generelle Abweichungsprüfung ─────────────────────────────
    // Prüft zusätzlich JEDES Wort (nicht nur die Schlüsselwörter) gegen die
    // Akustik und schlägt bei Auffälligkeiten einen Wörterbuchterm als
    // Klammer-Option vor – nie eine stille Ersetzung.
    let finalText = correctedText;
    let suggestions: DeviationSuggestion[] = [];
    if (generalCheck) {
      const terms = Array.from(
        new Set(entries.flatMap((e) => [e.word, ...(e.alternatives ?? [])]).filter(Boolean)),
      );
      const general = detectGeneralPhonemeDeviations(correctedText, result.phones, {
        terms,
        coveredRanges,
      });
      suggestions = general.suggestions;
      if (suggestions.length > 0) {
        finalText = general.text;
        for (const s of suggestions) {
          console.log(
            `[General] Klammer: "${s.written}"→"[${s.written}/${s.candidate}]" ` +
              `written=${s.writtenCost.toFixed(3)} candidate=${s.candidateCost.toFixed(3)} margin=${s.margin.toFixed(3)} ` +
              `slice=[${s.slicePhones.join(' ')}]`,
          );
        }
      }
    }

    const parts = [`${corrections.length} Verwechslung(en) geprüft (phones=${result.phones.length}, ${took}ms)`];
    if (replaced.length > 0) parts.push(`${replaced.length} ersetzt`);
    if (suggested.length > 0) parts.push(`${suggested.length} Klammer-Vorschlag`);
    if (generalCheck) parts.push(`Stufe B: ${suggestions.length} Vorschlag/Vorschläge`);
    if (diagnose && !hasKeyWord) parts.push('Diagnose-Mode');

    return {
      correctedText: finalText,
      debug: parts.join(', '),
      ran: true,
      phones: result.phones,
      suggestions,
    };
  } catch (err: any) {
    console.warn('[Confusable] Fehler (ignoriert):', err?.message || err);
    return { debug: `Fehler: ${err?.message || err}`, ran: false };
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
    if (username) {
      try {
        const [privateDictionaryEntries, standardDictionaryEntries, groupDictionary] = await Promise.all([
          getEntriesWithRequest(request, username),
          getStandardDictEntries(request),
          loadGroupDictionaryForUser(request, username),
        ]);

        const activeEntries = mergeDictionary({
          private: privateDictionaryEntries,
          group: groupDictionary.entries,
          standard: standardDictionaryEntries,
          dictionarySet,
        });

        console.log(
          `[Dictionary] Set=${dictionarySet} loaded: standard=${standardDictionaryEntries.length}, ` +
          `group=${groupDictionary.entries.length}, private=${privateDictionaryEntries.length}, ` +
          `merged=${activeEntries.length} unique entries`
        );

        const allWords = getUniqueCorrectWords(activeEntries);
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

    // Diagnose-Mode (PHONEM_LOG_PHONES=1) bzw. Stufe B (PHONEM_GENERAL_CHECK=1):
    // Sidecar parallel zur Transkription starten – die Phone-Kette ist
    // textunabhängig, der Aufruf läuft damit praktisch nebenher (Sidecar-GPU)
    // und kostet keine Stop-Verzögerung.
    const phonemPrefetch = phonemSidecarEnabled() && (phonemLogPhonesEnabled() || phonemGeneralCheckEnabled())
      ? startPhonemize(file)
      : undefined;

    // Transkription über die einheitliche Transkriptions-Pipeline.
    // Kein Provider-Fallback: schlägt der Provider fehl, schlägt die Anfrage fehl.
    console.log(`Using ${provider} as primary provider`);
    // Per-Nutzer-Zuweisung: Nutzer mit use_voxtral_url2 werden auf den
    // zweiten Voxtral-Endpoint (VOXTRAL_LOCAL_URL2) routed.
    const useVoxtralUrl2 = await getUserUseVoxtralUrl2WithRequest(request, username);
    if (useVoxtralUrl2) {
      console.log(`[Config] User ${username} useVoxtralUrl2=true -> VOXTRAL_LOCAL_URL2`);
    }
    const result = await transcribe(file, {
      filename,
      provider,
      initialPrompt,
      speedMode,
      whisperModel,
      voxtralUseFinetune: runtimeConfig.voxtralLocalUseFinetune,
      useVoxtralUrl2,
    });

    const totalDuration = ((Date.now() - requestStart) / 1000).toFixed(2);
    console.log(`[Success] Provider: ${result.provider}, Total duration: ${totalDuration}s, Segments: ${result.segments?.length || 0}`);

    // Engine #2 (VOXTRAL_LOCAL_URL2) beendet jeden Chunk mit einem Satzpunkt,
    // obwohl mitten im Satz weitergesprochen wird. Der Punkt wird hier – am
    // einzigen Ort, an dem die genutzte Engine autoritativ bekannt ist – vor
    // aller weiteren Verarbeitung entfernt. Explizit diktierte Satzzeichen und
    // "Punkt"/"Satzende" bleiben erhalten.
    if (useVoxtralUrl2 && result.text) {
      const withoutPeriod = stripAutoTrailingPeriod(result.text);
      if (withoutPeriod !== result.text) {
        console.log(`[Transcribe] Automatischer Satzpunkt entfernt (VOXTRAL_LOCAL_URL2): "${result.text}" -> "${withoutPeriod}"`);
        result.text = withoutPeriod;
      }
    }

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

    // Verwechslungs-Wörterbuch: nur bei tatsächlich vorhandenem Schlüsselwort
    // wird der Phonem-Sidecar gefragt und anschließend NUR diese Kandidaten
    // gegen die Phone-Kette geprüft (schnell, kein Alignment der ganzen Kette).
    const confusableEntries = await getConfusableDictEntries(request).catch((e) => {
      console.warn('[Confusable] Laden fehlgeschlagen:', e?.message || e);
      return [] as ConfusableEntry[];
    });
    const confusableOutcome = await computeConfusableCorrection(
      file,
      result.text || '',
      confusableEntries,
      phonemPrefetch,
    );
    if (confusableOutcome.correctedText !== undefined) {
      result.text = confusableOutcome.correctedText;
    }

    return NextResponse.json({
      text: result.text,
      segments: result.segments, // Word-level timestamps for frontend highlighting
      language: result.language,
      provider: result.provider,
      duration: parseFloat(totalDuration),
      // Bei aktivem Phone-Kanal IMMER mitschicken (auch ohne Ersetzung), damit
      // nachvollziehbar ist, ob ein Phonem-Abgleich stattfand.
      phoneticDebug: phonemSidecarEnabled() ? confusableOutcome.debug : undefined,
      // Die komplette Phone-Kette des Chunks – damit sie (v. a. im
      // Diagnose-Mode PHONEM_LOG_PHONES) auch in der Browser-Konsole sichtbar ist.
      phoneticPhones: phonemSidecarEnabled() ? confusableOutcome.phones : undefined,
      // Stufe B: gesetzte Klammer-Optionen (Diagnose/Transparenz).
      phoneticSuggestions: confusableOutcome.suggestions?.length ? confusableOutcome.suggestions : undefined,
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
