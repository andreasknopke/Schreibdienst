import { NextRequest, NextResponse } from 'next/server';
import { getRuntimeConfigWithRequest, getEffectiveOnlineService } from '@/lib/configDb';
import { getEntriesWithRequest, type DictionaryEntry } from '@/lib/dictionaryDb';
import { normalizeAudioForWhisper } from '@/lib/audioCompression';
import { countWords, logOnlineUsageEventWithRequest } from '@/lib/onlineUsageDb';
import { mergeWithStandardDictionary } from '@/lib/standardDictionary';
import { getStandardDictEntries } from '@/lib/standardDictionaryDb';
import { loadGroupDictionaryForUser } from '@/lib/groupDictionaryDb';
import { getUserSettingsWithRequest } from '@/lib/usersDb';
import { applyFormattingControlWords } from '@/lib/textFormatting';
import { fetchPhonemize, phonemSidecarEnabled, phonemMode, phonemLogPhonesEnabled, type PhonemResult } from '@/lib/phonemSidecar';
import { getConfusableDictEntries } from '@/lib/confusableDictionaryDb';
import { correctConfusableWords, hasActiveConfusableWord, type ConfusableEntry } from '@/lib/confusableDictionary';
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
  // Diagnose-Mode (PHONEM_LOG_PHONES=1) umgeht das Gate – dort wurde der
  // Sidecar-Aufruf bereits parallel zur Transkription gestartet, die Phone-
  // Kette jedes Chunks ist also ohne Extrazeit im Log sichtbar.
  const hasKeyWord = hasActiveConfusableWord(text, entries);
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

    const { text: correctedText, corrections } = correctConfusableWords(text, result.phones, entries);
    if (corrections.length > 0) {
      console.log(`[Confusable] Ersetzungen: ${corrections.map((c) => `${c.from}→${c.to}`).join(', ')}`);
    }
    return {
      correctedText,
      debug: `${corrections.length} Verwechslung(en) geprüft (phones=${result.phones.length}, ${took}ms)${diagnose && !hasKeyWord ? ', Diagnose-Mode' : ''}`,
      ran: true,
      phones: result.phones,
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

    // Diagnose-Mode (PHONEM_LOG_PHONES=1): Sidecar parallel zur Transkription
    // starten – die Phone-Kette ist textunabhängig, der Aufruf läuft damit
    // praktisch nebenher (Sidecar-GPU) und kostet keine Stop-Verzögerung.
    const phonemPrefetch = phonemSidecarEnabled() && phonemLogPhonesEnabled()
      ? startPhonemize(file)
      : undefined;

    // Transkription über die einheitliche Transkriptions-Pipeline.
    // Kein Provider-Fallback: schlägt der Provider fehl, schlägt die Anfrage fehl.
    console.log(`Using ${provider} as primary provider`);
    const result = await transcribe(file, {
      filename,
      provider,
      initialPrompt,
      speedMode,
      whisperModel,
      voxtralUseFinetune: runtimeConfig.voxtralLocalUseFinetune,
    });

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
