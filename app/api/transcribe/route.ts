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
import { detectGeneralPhonemeDeviations, applyPhonemeEdits, type DeviationSuggestion, type PhonemeEdit } from '@/lib/phonemeMatcher';
import { rescueSpokenDosagesFromPrefetch, rescueSpokenSlashesFromPrefetch, rescueTrailingPeriodFromPrefetch } from '@/lib/phonemCorrection';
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
 * Konfiguration der generellen Abweichungsprüfung (Stufe B).
 *
 * `terms` sind die Kandidaten aus dem tatsächlich aktiven Wörterbuch (Standard,
 * Abteilung, persönlich) – NICHT aus dem Verwechslungswörterbuch. Sonst könnte
 * Stufe B nichts finden, was Stufe A nicht ohnehin schon abdeckt.
 */
interface GeneralCheckConfig {
  /** true, wenn PHONEM_GENERAL_CHECK aktiv ist UND ein Fachwörterbuch geladen wurde. */
  enabled: boolean;
  /** Kandidatenterme des aktiven Wörterbuchs. */
  terms: string[];
}

/**
 * Startet den Sidecar-Aufruf (Audio-Normalisierung + Phone-Holung) als
 * eigenständiges Versprechen. Liefert NIE ein ablehnendes Promise – Fehler
 * enden wie beim Client üblich bei null. Der Aufruf läuft parallel zur
 * Transkription (die Phone-Kette ist textunabhängig) und kostet damit
 * praktisch keine Stop-Verzögerung.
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
  /** Stufe B (generelle Abweichungsprüfung). */
  generalCheck: GeneralCheckConfig = { enabled: false, terms: [] },
): Promise<ConfusableOutcome> {
  if (!phonemSidecarEnabled()) return { debug: 'aus (PHONEM_SIDECAR_URL leer oder Modus off)', ran: false };
  if (phonemMode() === 'off') return { debug: 'Modus off', ran: false };
  if (!text) return { debug: 'kein Transkript-Text', ran: false };

  // Performance-Gate: Wörterbuch-Abgleich nur bei tatsächlich vorhandenem
  // Verwechslungswort. Diagnose-Mode (PHONEM_LOG_PHONES=1) und Stufe B
  // (PHONEM_GENERAL_CHECK=1) umgehen das Gate – dort wurde der Sidecar-Aufruf
  // bereits parallel zur Transkription gestartet. Die Rettungsnetze für
  // gesprochene Satzzeichen laufen separat im Request
  // (rescueSpokenSlashesFromPrefetch / rescueTrailingPeriodFromPrefetch).
  const hasKeyWord = hasActiveConfusableWord(text, entries);
  const general = generalCheck.enabled && generalCheck.terms.length > 0;
  const diagnose = phonemLogPhonesEnabled();
  if (!hasKeyWord && !general && !diagnose) {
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

    const { text: stageAText, corrections, decisions, coveredRanges } = correctConfusableWords(
      text,
      result.phones,
      entries,
      // 'off' ist hier bereits ausgeschlossen (early return oben).
      { mode: phonemMode() === 'detect' ? 'detect' : 'full' },
    );
    if (corrections.length > 0) {
      console.log(`[Confusable] Ersetzungen: ${corrections.map((c) => `${c.from}→${c.to}`).join(', ')}`);
    }
    const suggested = (decisions ?? []).filter((d) => d.action === 'suggest');
    // ALLE Entscheidungen loggen – auch 'keep'. Genau daran lässt sich im
    // Echtbetrieb ablesen, WARUM eine Korrektur ausgeblieben ist, und damit
    // lassen sich die Schwellen datenbasiert nachjustieren.
    for (const d of decisions ?? []) {
      const target = d.alternative || d.written;
      console.log(
        `[Confusable] ${d.action}: "${d.written}"${d.action === 'keep' ? ' vs ' : '→'}"${target}" ` +
          `written=${d.writtenCost.toFixed(3)} candidate=${d.candidateCost.toFixed(3)} margin=${d.margin.toFixed(3)} ` +
          `slice=[${(d.slicePhones ?? []).join(' ')}]`,
      );
    }

    // ── Stufe B: generelle Abweichungsprüfung ─────────────────────────────
    // Prüft zusätzlich JEDES Wort (nicht nur die Schlüsselwörter) gegen die
    // Akustik und schlägt bei Auffälligkeiten einen Wörterbuchterm als
    // Klammer-Option vor – nie eine stille Ersetzung.
    //
    // Wichtig: Stufe B läuft über den UNVERÄNDERTEN Text. Sonst stimmen die
    // Offsets der von Stufe A gemeldeten `coveredRanges` nicht mehr (jede
    // Ersetzung/Klammer verschiebt sie) und dasselbe Wort kann zweimal
    // bearbeitet werden – bis hin zu verschachtelten Klammern.
    let suggestions: DeviationSuggestion[] = [];
    if (general) {
      const stageB = detectGeneralPhonemeDeviations(text, result.phones, {
        terms: generalCheck.terms,
        coveredRanges,
      });
      suggestions = stageB.suggestions;
      for (const s of suggestions) {
        console.log(
          `[General] Klammer: "${s.written}"→"[${s.written}/${s.candidate}]" ` +
            `written=${s.writtenCost.toFixed(3)} candidate=${s.candidateCost.toFixed(3)} margin=${s.margin.toFixed(3)} ` +
            `slice=[${s.slicePhones.join(' ')}]`,
        );
      }
    }

    // Beide Stufen haben Offsets auf denselben (Original-)Text – deshalb werden
    // ihre Änderungen gemeinsam und überlappungssicher eingesetzt.
    const edits: PhonemeEdit[] = [
      ...(decisions ?? [])
        .filter((d) => d.action !== 'keep' && d.replacement !== undefined)
        .map((d) => ({ start: d.start, end: d.end, replacement: d.replacement as string })),
      ...suggestions.map((s) => ({ start: s.start, end: s.end, replacement: s.replacement })),
    ];
    const finalText = edits.length > 0 ? applyPhonemeEdits(text, edits) : stageAText;

    const parts = [
      `${(decisions ?? []).length} Wort/Vorkommen geprüft, ${corrections.length} ersetzt ` +
        `(${suggested.length} Klammer) (phones=${result.phones.length}, ${took}ms)`,
    ];
    if (general) parts.push(`Stufe B: ${suggestions.length} Vorschlag/Vorschläge`);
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
    // Kandidaten für die generelle Abweichungsprüfung (Stufe B): alle Begriffe
    // des tatsächlich aktiven Wörterbuchs (Standard/Abteilung/persönlich).
    let dictionaryTerms: string[] = [];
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

        dictionaryTerms = Array.from(
          new Set(activeEntries.map((e) => (e.correct || '').trim()).filter(Boolean)),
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

    // Der Phonem-Sidecar wird – sofern aktiv – bei JEDEM Chunk parallel zur
    // Transkription gestartet: die Phone-Kette wird sowohl für die
    // Verwechslungskorrektur (Diagnose-Mode/Stufe B) als auch für die
    // Rettungsnetze gesprochener Satzzeichen („Punkt", „Schrägstrich")
    // gebraucht. Parallel kostet das keine Extrazeit.
    const generalCheckActive = phonemGeneralCheckEnabled() && dictionarySet === 'medical' && dictionaryTerms.length > 0;
    const phonemPrefetch = phonemSidecarEnabled()
      && (phonemMode() === 'full' || phonemLogPhonesEnabled() || generalCheckActive)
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

    // Diagnose Satzzeichen: Rohtext des Modells, bevor die App Bereinigungen
    // anwendet. JSON.stringify zeigt insbesondere ein Satzzeichen am Ende.
    // Abschaltbar über TRANSCRIBE_LOG_RAW=0 (Rohtexte sind personenbezogen).
    if (process.env.TRANSCRIBE_LOG_RAW !== '0') {
      console.log(`[Transcribe] Roh-Transkription (${result.provider}): ${JSON.stringify(result.text)}`);
    }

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
        const disabledFormattingIds = Array.isArray(settings?.disabledFormattings) && settings.disabledFormattings.length > 0
          ? new Set(settings.disabledFormattings)
          : undefined;
        if (settings?.customFormattings) {
          const controlWords: Record<string, string> = {};
          for (const [id, ov] of Object.entries(settings.customFormattings)) {
            if (ov.replacement) controlWords[id] = ov.replacement;
          }
          if (Object.keys(controlWords).length > 0) {
            const before = result.text;
            result.text = applyFormattingControlWords(result.text, disabledFormattingIds, controlWords);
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
      {
        // Stufe B braucht ein gefülltes Fachwörterbuch als Kandidatenbasis – im
        // Alltags-Modus gibt es das nicht, dort bleibt sie deshalb aus.
        enabled: generalCheckActive,
        terms: dictionaryTerms,
      },
    );
    if (confusableOutcome.correctedText !== undefined) {
      result.text = confusableOutcome.correctedText;
    }

    // ── Rettungsnetze für gesprochene Satzzeichen ─────────────────────────
    // Cohere (vLLM-Lane) schreibt diktierte Satzzeichen-Wörter nicht immer
    // mit: „Punkt" fehlt am Ende, und „Schrägstrich" zwischen zwei kurzen
    // Wörtern/Zahlen wird zu „-" („120-80"). Voxtral macht beides korrekt.
    // Akustisch sind die Äußerungen identisch – deshalb entscheidet die
    // Phone-Kette des Phonem-Sidecars.
    let phoneticDebug = confusableOutcome.debug;
    if (phonemPrefetch && result.text) {
      const slashRescue = await rescueSpokenSlashesFromPrefetch(result.text, phonemPrefetch);
      if (slashRescue && slashRescue.replaced > 0) {
        console.log(
          `[Transcribe] Schrägstrich aus Phonem gesetzt (${slashRescue.replaced} von ${slashRescue.occurrences} gesprochen): ` +
            `${JSON.stringify(result.text)} -> ${JSON.stringify(slashRescue.text)}`,
        );
        result.text = slashRescue.text;
        phoneticDebug += ', Schrägstrich aus Phonem gesetzt';
      } else if (slashRescue && slashRescue.occurrences > 0 && slashRescue.skipped) {
        console.log(`[Transcribe] Gesprochenes „Schrägstrich" erkannt, aber nicht gesetzt: ${slashRescue.skipped}`);
        phoneticDebug += `, gesprochenes „Schrägstrich" nicht gesetzt (${slashRescue.skipped})`;
      }

      const periodRescue = await rescueTrailingPeriodFromPrefetch(result.text, phonemPrefetch);
      if (periodRescue?.appended) {
        console.log(
          `[Transcribe] Satzpunkt aus Phonem ergänzt (Kosten ${(periodRescue.match?.cost ?? 0).toFixed(3)}): ` +
            `${JSON.stringify(result.text)} -> ${JSON.stringify(periodRescue.text)}`,
        );
        result.text = periodRescue.text;
        phoneticDebug += ', Satzpunkt aus Phonem ergänzt';
      } else if (periodRescue?.match) {
        console.log(`[Transcribe] Gesprochenes „Punkt" erkannt, aber nicht ergänzt: ${periodRescue.skipped}`);
        phoneticDebug += `, gesprochenes „Punkt" nicht ergänzt (${periodRescue.skipped})`;
      }

      const dosageRescue = await rescueSpokenDosagesFromPrefetch(result.text, phonemPrefetch);
      if (!dosageRescue) {
        console.log('[Transcribe] Dosierschema: kein Phonem-Ergebnis (Sidecar nicht erreichbar oder keine Phone)');
        phoneticDebug += ', Dosierschema: kein Phonem-Ergebnis';
      } else if (dosageRescue.replaced > 0) {
        console.log(
          `[Transcribe] Dosierschema aus Phonem gesetzt (${dosageRescue.replaced} von ${dosageRescue.occurrences} gesprochen): ` +
            `${JSON.stringify(result.text)} -> ${JSON.stringify(dosageRescue.text)}`,
        );
        result.text = dosageRescue.text;
        phoneticDebug += ', Dosierschema aus Phonem gesetzt';
      } else if (dosageRescue.skipped) {
        const detected = dosageRescue.formatted?.length
          ? `, erkannt: ${dosageRescue.formatted.join(', ')}`
          : '';
        console.log(
          `[Transcribe] Dosierschema nicht gesetzt: ${dosageRescue.skipped} ` +
            `(${dosageRescue.occurrences} gesprochen, ${dosageRescue.candidates ?? 0} im Text${detected})`,
        );
        phoneticDebug +=
          `, Dosierschema nicht gesetzt (${dosageRescue.skipped}: ` +
          `${dosageRescue.occurrences} gesprochen, ${dosageRescue.candidates ?? 0} im Text${detected})`;
      }
    } else if (phonemSidecarEnabled() && !phonemPrefetch) {
      console.log('[Transcribe] Phonem-Prefetch nicht gestartet – Rettungsnetze übersprungen');
      phoneticDebug += `, Phonem-Prefetch nicht gestartet (Modus ${phonemMode()})`;
    }

    // Gegenstück zum Roh-Log oben: So geht der Text an den Browser.
    if (process.env.TRANSCRIBE_LOG_RAW !== '0') {
      console.log(`[Transcribe] Antworttext (${result.provider}): ${JSON.stringify(result.text)}`);
    }

    // Auch wenn der Wörterbuch-Abgleich übersprungen wurde, kann der Sidecar
    // für die Rettungsnetze gelaufen sein. Die Phone-Kette dann trotzdem für
    // die Browser-Diagnose mitschicken (das Promise ist bereits aufgelöst).
    const resolvedPhonem = phonemPrefetch ? await phonemPrefetch.catch(() => null) : null;
    const diagnosticPhones = confusableOutcome.phones ?? resolvedPhonem?.phones;

    return NextResponse.json({
      text: result.text,
      segments: result.segments, // Word-level timestamps for frontend highlighting
      language: result.language,
      provider: result.provider,
      duration: parseFloat(totalDuration),
      // Bei aktivem Phone-Kanal IMMER mitschicken (auch ohne Ersetzung), damit
      // nachvollziehbar ist, ob ein Phonem-Abgleich stattfand.
      phoneticDebug: phonemSidecarEnabled() ? phoneticDebug : undefined,
      // Die komplette Phone-Kette des Chunks – damit sie (v. a. im
      // Diagnose-Mode PHONEM_LOG_PHONES) auch in der Browser-Konsole sichtbar ist.
      phoneticPhones: phonemSidecarEnabled() ? diagnosticPhones : undefined,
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
