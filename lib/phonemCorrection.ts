/**
 * Finale Phonem-Korrektur für die Offline-Diktatverarbeitung.
 *
 * Der Phonem-Sidecar (siehe docs/PHONEM_SIDECAR.md) ist ein best-effort
 * Kanal: Fehlt er, ist er aus oder antwortet er nicht, bleibt der Text
 * unverändert. Die Logik spiegelt `computeConfusableCorrection` aus
 * `app/api/transcribe/route.ts` (Online-Pfad), ist aber request-/
 * response-frei und damit in der Worker-Pipeline und der Re-Correct-Route
 * wiederverwendbar.
 *
 * Besonderheit Offline: Die Korrektur läuft GANZ AM ENDE – nach dem
 * Double-Precision-Judge und nach der LLM-Korrektur. Es kann nämlich
 * passieren, dass ein STT (WhisperX oder Voxtral) das Wort korrekt erkennt,
 * das Judge-LLM aber trotzdem die falsche Variante wählt. Erst die Akustik
 * am Ende kann das noch korrigieren.
 *
 * Ablauf:
 *   1. `startPhonemPrefetch` früh starten (parallel zu STT/Judge/LLM) –
 *      die Phone-Kette ist textunabhängig.
 *   2. `applyFinalPhonemCorrection` am Ende anwenden: Keyword-Gate über das
 *      Verwechslungswörterbuch, Stufe A (`correctConfusableWords`), optional
 *      Stufe B (`detectGeneralPhonemeDeviations`), gemeinsame Edits über
 *      `applyPhonemeEdits`.
 *   3. Satzpunkt-Rettungsnetz (`lib/spokenPunctuation.ts`): endet die
 *      Phone-Kette hörbar auf „Punkt", im Text steht aber kein Satzzeichen,
 *      wird der Punkt ergänzt. Läuft unabhängig vom Keyword-Gate (Phasen 2
 *      werden dann übersprungen).
 */

import {
  fetchPhonemize,
  phonemSidecarEnabled,
  phonemMode,
  phonemLogPhonesEnabled,
  phonemOfflineTimeoutMs,
  type PhonemResult,
} from './phonemSidecar';
import { normalizeAudioForWhisper } from './audioCompression';
import {
  correctConfusableWords,
  hasActiveConfusableWord,
  type ConfusableEntry,
} from './confusableDictionary';
import {
  detectGeneralPhonemeDeviations,
  applyPhonemeEdits,
  type DeviationSuggestion,
  type PhonemeEdit,
} from './phonemeMatcher';
import {
  rescueSpokenSlashes,
  rescueTrailingSpokenPeriod,
  type SpokenPeriodRescue,
  type SpokenSlashRescue,
} from './spokenPunctuation';
import { rescueSpokenDosages, type SpokenDosageRescue } from './spokenDosage';

/** Ergebnis der finalen Phonem-Korrektur. */
export interface FinalPhonemOutcome {
  /** Korrigierter Text; identisch zum Input, wenn nichts geändert wurde. */
  text: string;
  /** true, wenn sich der Text durch die Korrektur geändert hat. */
  changed: boolean;
  /** true, wenn der Sidecar tatsächlich angefragt wurde. */
  ran: boolean;
  /** Kurztext für Server-Log/Protokoll. */
  debug: string;
  /** Die akustisch erkannten Phone (IPA) – nur für Diagnose. */
  phones?: string[];
  /** Angewandte stille Ersetzungen (Stufe A). */
  corrections: { from: string; to: string }[];
  /** Klammer-Optionen (Stufe A knappem Befund + Stufe B). */
  suggestions: DeviationSuggestion[];
}

/**
 * Konstanten für das WAV-Chunking langer Offline-Diktate (2–15 min).
 * Der Sidecar arbeitet auf 16-kHz-mono-16-bit-PCM-WAV (32 000 Byte/s).
 * Chunks à 30 s halten VRAM-Verbrauch und Einzeltimouts begrenzt;
 * 1 s Überlappung verhindert abgeschnittene Wörter an Chunk-Grenzen
 * (Duplikate in der Überlappungszone werden über `frames`-Zeitstempel
 * sauber dedupliziert).
 */
export const PHONEM_WAV_CHUNK_SECONDS = 30;
export const PHONEM_WAV_OVERLAP_SECONDS = 1;

interface WavChunk {
  wav: Buffer;
  /** Startzeitpunkt dieses Chunks im Gesamtaudio (Sekunden). */
  offsetSec: number;
  /** Nur Phone mit frame >= keepFromSec übernehmen (entfernt Overlap-Duplikate). */
  keepFromSec: number;
  /** Nur Phone mit frame < keepUntilSec übernehmen (unbegrenzt beim letzten Chunk). */
  keepUntilSec: number;
}

/**
 * Erstellt einen 44-Byte-RIFF/WAVE-Header für PCM-Audio und hängt die
 * übergebenen Sample-Bytes an.
 */
function buildPcmWav(
  pcm: Buffer,
  sampleRate: number,
  channels: number,
  bitsPerSample: number,
): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);

  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20);  // AudioFormat = 1 (PCM)
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);

  return Buffer.concat([header, pcm]);
}

/**
 * Liest Header-Parameter und PCM-Nutzdaten einer Standard-PCM-WAV-Datei.
 * Liefert null bei Nicht-PCM-WAV oder beschädigtem Header.
 */
function parsePcmWav(wav: Buffer): {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  pcm: Buffer;
} | null {
  if (wav.length < 44) return null;
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') {
    return null;
  }

  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataStart = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= wav.length) {
    const id = wav.toString('ascii', offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const body = offset + 8;

    if (id === 'fmt ' && size >= 16 && body + 16 <= wav.length) {
      audioFormat = wav.readUInt16LE(body);
      channels = wav.readUInt16LE(body + 2);
      sampleRate = wav.readUInt32LE(body + 4);
      bitsPerSample = wav.readUInt16LE(body + 14);
    } else if (id === 'data') {
      dataStart = body;
      dataSize = Math.min(size, wav.length - body);
      break;
    }

    // RIFF-Chunks sind 2-Byte-aligned.
    offset = body + size + (size % 2);
  }

  if (audioFormat !== 1 || channels <= 0 || sampleRate <= 0 || bitsPerSample <= 0 || dataStart < 0) {
    return null;
  }
  return {
    sampleRate,
    channels,
    bitsPerSample,
    pcm: wav.subarray(dataStart, dataStart + dataSize),
  };
}

/**
 * Zerlegt eine normalisierte PCM-WAV-Datei in überlappende Chunks
 * (Default: 30 s Schritt, 1 s Überlappung). Kurze Dateien (≤ chunkSec)
 * werden als ein einzelner Chunk unverändert zurückgegeben.
 */
export function splitPcmWavIntoChunks(
  wav: Buffer,
  chunkSec: number = PHONEM_WAV_CHUNK_SECONDS,
  overlapSec: number = PHONEM_WAV_OVERLAP_SECONDS,
): WavChunk[] {
  const parsed = parsePcmWav(wav);
  if (!parsed) {
    return [{ wav, offsetSec: 0, keepFromSec: 0, keepUntilSec: Number.POSITIVE_INFINITY }];
  }

  const { sampleRate, channels, bitsPerSample, pcm } = parsed;
  const blockAlign = channels * (bitsPerSample / 8);
  const bytesPerSec = sampleRate * blockAlign;
  if (bytesPerSec <= 0 || pcm.length <= chunkSec * bytesPerSec) {
    return [{ wav, offsetSec: 0, keepFromSec: 0, keepUntilSec: Number.POSITIVE_INFINITY }];
  }

  const totalSec = pcm.length / bytesPerSec;
  const halfOverlap = overlapSec / 2;
  const chunks: WavChunk[] = [];

  for (let coreStart = 0; coreStart < totalSec; coreStart += chunkSec) {
    const coreEnd = Math.min(totalSec, coreStart + chunkSec);
    const sliceStartSec = Math.max(0, coreStart - halfOverlap);
    const sliceEndSec = Math.min(totalSec, coreEnd + halfOverlap);

    const startByte = Math.floor(sliceStartSec * sampleRate) * blockAlign;
    const endByte = Math.min(pcm.length, Math.ceil(sliceEndSec * sampleRate) * blockAlign);
    if (endByte <= startByte) continue;

    const isFirst = coreStart === 0;
    const isLast = coreEnd >= totalSec;

    chunks.push({
      wav: buildPcmWav(pcm.subarray(startByte, endByte), sampleRate, channels, bitsPerSample),
      offsetSec: sliceStartSec,
      keepFromSec: isFirst ? 0 : coreStart,
      keepUntilSec: isLast ? Number.POSITIVE_INFINITY : coreEnd,
    });
  }

  return chunks;
}

/**
 * Führt die Phonem-Ergebnisse mehrerer überlappender Chunks wieder zu einer
 * durchgehenden Phone-Kette mit absoluten Frame-Zeitstempeln zusammen.
 * Liefert null, wenn kein einziger Chunk ein Ergebnis geliefert hat.
 */
export function mergeChunkPhonemResults(
  items: { chunk: Pick<WavChunk, 'offsetSec' | 'keepFromSec' | 'keepUntilSec'>; result: PhonemResult | null }[],
): PhonemResult | null {
  const phones: string[] = [];
  const frames: number[] = [];
  let totalDur = 0;
  let totalInfer = 0;
  let anySuccess = false;

  for (const { chunk, result } of items) {
    if (!result || result.phones.length === 0) continue;
    anySuccess = true;
    totalInfer += result.infer_s || 0;
    const chunkEndAbs = chunk.offsetSec + (result.dur || 0);
    if (chunkEndAbs > totalDur) totalDur = chunkEndAbs;

    const hasFrames = result.frames.length === result.phones.length;
    for (let i = 0; i < result.phones.length; i++) {
      const localSec = hasFrames
        ? result.frames[i]
        : (result.dur > 0 ? (i / result.phones.length) * result.dur : 0);
      const absSec = chunk.offsetSec + localSec;
      if (absSec < chunk.keepFromSec || absSec >= chunk.keepUntilSec) continue;
      phones.push(result.phones[i]);
      frames.push(absSec);
    }
  }

  if (!anySuccess || phones.length === 0) return null;
  return {
    phones,
    frames,
    dur: totalDur,
    infer_s: totalInfer,
    rtf: totalDur > 0 ? totalInfer / totalDur : undefined,
  };
}

/**
 * Startet den Sidecar-Aufruf (Audio-Normalisierung + ggf. Chunking + Phone-Holung)
 * als eigenständiges Versprechen. Liefert NIE ein ablehnendes Promise – jeder
 * Fehler endet bei null. So kann der Aufruf parallel zu STT/Judge/LLM laufen,
 * ohne die Pipeline zu gefährden.
 *
 * Lange Offline-Diktate (2–15 min) werden nach der Normalisierung in
 * überlappende 30-s-WAV-Chunks zerlegt und sequentiell mit Offline-Timeout
 * (Default 30 s/Chunk, `PHONEM_OFFLINE_TIMEOUT_MS`) an den Sidecar gesendet,
 * damit weder VRAM noch Timeout (online: 2 s) zum Abbruch führen.
 */
export function startPhonemPrefetch(
  audio: Buffer | Uint8Array,
  mimeType: string,
  fetchFn: (wav: Buffer, mime: string, timeoutMs: number) => Promise<PhonemResult | null> = fetchPhonemize,
): Promise<PhonemResult | null> {
  return (async () => {
    const raw = Buffer.isBuffer(audio) ? audio : Buffer.from(audio);
    const { data, mimeType: normMime, normalized } = await normalizeAudioForWhisper(
      raw,
      mimeType || 'audio/wav',
    );
    const wavBuf = normalized ? data : raw;
    const wavMime = normalized ? normMime : (mimeType || 'audio/wav');
    const timeoutMs = phonemOfflineTimeoutMs();

    const chunks = splitPcmWavIntoChunks(wavBuf);
    if (chunks.length <= 1) {
      return fetchFn(wavBuf, wavMime, timeoutMs);
    }

    console.log(
      `[Phonem-Final] Langes Audio in ${chunks.length} Chunks à ${PHONEM_WAV_CHUNK_SECONDS}s aufgeteilt (Timeout ${timeoutMs}ms/Chunk)`,
    );
    const results: { chunk: WavChunk; result: PhonemResult | null }[] = [];
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      let res = await fetchFn(chunk.wav, 'audio/wav', timeoutMs);
      // Wenn schon der erste Chunk fehlschlägt (Sidecar down/503), nicht 30 Chunks lang warten.
      if (i === 0 && !res) return null;
      // Ein einzelner fehlgeschlagener Chunk (Timeout/503) würde sonst still
      // 30 s Phone-Kette verschlucken – genau dort kann das Dosierschema
      // liegen. Deshalb einmal wiederholen und den Ausfall immer loggen.
      if (!res) {
        console.warn(`[Phonem-Final] Chunk ${i + 1}/${chunks.length} ohne Phone – Wiederholung`);
        res = await fetchFn(chunk.wav, 'audio/wav', timeoutMs);
      }
      if (!res) {
        console.warn(
          `[Phonem-Final] Chunk ${i + 1}/${chunks.length} endgültig ohne Phone ` +
            `(ab ${chunk.offsetSec.toFixed(1)}s) – Phone-Kette dort unvollständig`,
        );
      }
      results.push({ chunk, result: res });
    }
    return mergeChunkPhonemResults(results);
  })().catch(() => null);
}

/**
 * Diagnose-Hilfe: Wenn Schema-Kandidaten im Text stehen, die Phone-Kette aber
 * kein gesprochenes Schema enthält, ist die Kette meist zu lang für den Log.
 * Dann wenigstens die letzten Phone zeigen – dort steht das Dosierschema
 * (Medikation bei Entlassung) für gewöhnlich.
 */
function logDosagePhoneTail(phones: string[], count = 160): void {
  if (phones.length === 0) return;
  const tail = phones.slice(-count);
  console.log(
    `[Phonem-Final] Dosierschema-Hinweis: letzte ${tail.length} von ${phones.length} Phones: ` +
      tail.join(' '),
  );
}

/**
 * Wendet die Phonem-Korrektur als finalen Schritt auf den Text an.
 *
 * Best-effort und komplett gekapselt: Sidecar aus, Modus `off`, kein Text,
 * kein Schlüsselwort, Sidecar nicht erreichbar oder jeder andere Fehler –
 * in all diesen Fällen bleibt der Text unverändert und `changed` ist false.
 *
 * @param text       Finaler Text (nach Double-Precision-Judge + LLM-Korrektur).
 * @param entries    Verwechslungswörterbuch-Einträge (Stufe A).
 * @param prefetched Promise aus `startPhonemPrefetch`; wird bei Bedarf awaited.
 * @param opts.generalCheck Stufe B aktiv? Kandidatenbasis = aktive Wörterbuchbegriffe.
 */
export async function applyFinalPhonemCorrection(
  text: string,
  entries: ConfusableEntry[],
  prefetched: Promise<PhonemResult | null>,
  opts: { generalCheck?: { enabled: boolean; terms: string[] } } = {},
): Promise<FinalPhonemOutcome> {
  const unchanged: FinalPhonemOutcome = {
    text,
    changed: false,
    ran: false,
    debug: '',
    corrections: [],
    suggestions: [],
  };

  if (!phonemSidecarEnabled()) return { ...unchanged, debug: 'aus (PHONEM_SIDECAR_URL leer oder Modus off)' };
  if (phonemMode() === 'off') return { ...unchanged, debug: 'Modus off' };
  if (!text) return { ...unchanged, debug: 'kein Text' };

  // Performance-Gate: Wörterbuch-Abgleich (Stufe A/B) nur, wenn ein
  // Schlüsselwort im Text steht – oder wenn Diagnose-Mode (PHONEM_LOG_PHONES)
  // bzw. Stufe B (PHONEM_GENERAL_CHECK) aktiv sind. Die Phone-Kette wird im
  // Offline-Pfad ohnehin parallel geholt; sie wird zusätzlich immer für das
  // Satzpunkt-Rettungsnetz ausgewertet (siehe unten).
  const general = opts.generalCheck?.enabled && (opts.generalCheck.terms?.length ?? 0) > 0;
  const diagnose = phonemLogPhonesEnabled();
  const hasKeyWord = hasActiveConfusableWord(text, entries);
  const runStages = hasKeyWord || general || diagnose;
  // Rettungsnetze (gesprochenes „Punkt" und „Schrägstrich") nur im Modus
  // `full` – `detect` ist der Trockenlauf und darf den Text nicht verändern.
  const spokenPunctuationActive = phonemMode() === 'full';
  if (!runStages && !spokenPunctuationActive) {
    return {
      ...unchanged,
      debug: `kein Verwechslungswort im Text (${entries.length} Einträge, Sidecar übersprungen)`,
    };
  }

  try {
    const t0 = Date.now();
    const result = await prefetched;
    const took = Date.now() - t0;
    if (!result) {
      return { ...unchanged, ran: true, debug: `Sidecar nicht erreichbar / kein Ergebnis (${took}ms)` };
    }

    // Rettungsnetze für gesprochene Satzzeichen: Cohere schreibt weder ein
    // diktiertes „Punkt" noch ein diktiertes „Schrägstrich" zuverlässig mit
    // (aus „Schrägstrich" zwischen zwei Wörtern macht es „-"). Akustisch ist
    // beides eindeutig, deshalb entscheidet die Phone-Kette. Läuft unabhängig
    // vom Wörterbuch-Gate – ohne Verwechslungswort endet die Auswertung hier.
    if (!runStages) {
      if (diagnose || result.phones.length <= 200) {
        console.log(
          `[Phonem-Final] Phone (${result.phones.length}, dur=${result.dur?.toFixed(2)}s, rtf=${result.rtf?.toFixed(3) ?? '?'}): ${result.phones.join(' ')}`,
        );
      } else {
        console.log(
          `[Phonem-Final] Phone (${result.phones.length}, dur=${result.dur?.toFixed(2)}s, rtf=${result.rtf?.toFixed(3) ?? '?'})`,
        );
      }

      const slash = spokenPunctuationActive
        ? rescueSpokenSlashes(text, result.phones)
        : ({ text, replaced: 0, occurrences: 0, skipped: 'Modus detect' } as SpokenSlashRescue);
      if (slash.replaced > 0) {
        console.log(
          `[Phonem-Final] Schrägstrich gesetzt (${slash.replaced} von ${slash.occurrences} gesprochen): ` +
            `${JSON.stringify(text)} -> ${JSON.stringify(slash.text)}`,
        );
      }
      const rescue = spokenPunctuationActive
        ? rescueTrailingSpokenPeriod(slash.text, result.phones)
        : ({ text: slash.text, appended: false, match: null, skipped: 'Modus detect' } as SpokenPeriodRescue);
      if (rescue.appended) {
        console.log(
          `[Phonem-Final] Satzpunkt ergänzt (gesprochenes „Punkt", Kosten ${(rescue.match?.cost ?? 0).toFixed(3)}): ` +
            `${JSON.stringify(slash.text)} -> ${JSON.stringify(rescue.text)}`,
        );
      }
      const dosage = spokenPunctuationActive
        ? rescueSpokenDosages(rescue.text, result.phones)
        : ({ text: rescue.text, replaced: 0, occurrences: 0, skipped: 'Modus detect' } as SpokenDosageRescue);
      if (dosage.replaced > 0) {
        console.log(
          `[Phonem-Final] Dosierschema gesetzt (${dosage.replaced} von ${dosage.occurrences} gesprochen): ` +
            `${JSON.stringify(rescue.text)} -> ${JSON.stringify(dosage.text)}`,
        );
      } else if (dosage.skipped) {
        console.log(
          `[Phonem-Final] Dosierschema nicht gesetzt: ${dosage.skipped} ` +
            `(${dosage.occurrences ?? 0} gesprochen, ${dosage.candidates ?? 0} im Text)`,
        );
        if ((dosage.candidates ?? 0) > 0 && (dosage.occurrences ?? 0) === 0) {
          logDosagePhoneTail(result.phones);
        }
      }
      return {
        text: dosage.text,
        changed: dosage.replaced > 0 || rescue.appended || slash.replaced > 0,
        ran: true,
        debug:
          `kein Verwechslungswort im Text (${entries.length} Einträge, Wörterbuch-Abgleich übersprungen); ` +
          (slash.replaced > 0 ? 'Schrägstrich aus Phonem gesetzt; ' : '') +
          `Satzpunkt: ${rescue.appended ? 'ergänzt' : rescue.skipped}` +
          `; Dosierschema: ${
            dosage.replaced > 0
              ? `gesetzt (${dosage.replaced})`
              : `${dosage.skipped} (${dosage.occurrences ?? 0} gesprochen, ${dosage.candidates ?? 0} im Text)`
          }`,
        phones: result.phones,
        corrections: [],
        suggestions: [],
      };
    }

    if (diagnose || result.phones.length <= 200) {
      console.log(
        `[Phonem-Final] Phone (${result.phones.length}, dur=${result.dur?.toFixed(2)}s, rtf=${result.rtf?.toFixed(3) ?? '?'}): ${result.phones.join(' ')}`,
      );
    } else {
      console.log(
        `[Phonem-Final] Phone (${result.phones.length}, dur=${result.dur?.toFixed(2)}s, rtf=${result.rtf?.toFixed(3) ?? '?'})`,
      );
    }

    const { text: stageAText, corrections, decisions, coveredRanges } = correctConfusableWords(
      text,
      result.phones,
      entries,
      // 'off' ist hier bereits ausgeschlossen (early return oben).
      { mode: phonemMode() === 'detect' ? 'detect' : 'full' },
    );
    if (corrections.length > 0) {
      console.log(`[Phonem-Final] Ersetzungen: ${corrections.map((c) => `${c.from}→${c.to}`).join(', ')}`);
    }
    // ALLE Entscheidungen loggen – auch 'keep'. Genau daran lässt sich im
    // Echtbetrieb ablesen, WARUM eine Korrektur ausgeblieben ist.
    for (const d of decisions ?? []) {
      const target = d.alternative || d.written;
      console.log(
        `[Phonem-Final] ${d.action}: "${d.written}"${d.action === 'keep' ? ' vs ' : '→'}"${target}" ` +
          `written=${d.writtenCost.toFixed(3)} candidate=${d.candidateCost.toFixed(3)} margin=${d.margin.toFixed(3)} ` +
          `slice=[${(d.slicePhones ?? []).join(' ')}]`,
      );
    }

    // ── Stufe B: generelle Abweichungsprüfung (nur Klammer-Optionen) ──────
    // Läuft über den UNVERÄNDERTEN Text, damit die Offsets der `coveredRanges`
    // aus Stufe A gültig bleiben.
    let suggestions: DeviationSuggestion[] = [];
    if (general) {
      const stageB = detectGeneralPhonemeDeviations(text, result.phones, {
        terms: opts.generalCheck!.terms,
        coveredRanges,
      });
      suggestions = stageB.suggestions;
      for (const s of suggestions) {
        console.log(
          `[Phonem-Final] Klammer: "${s.written}"→"[${s.written}/${s.candidate}]" ` +
            `written=${s.writtenCost.toFixed(3)} candidate=${s.candidateCost.toFixed(3)} margin=${s.margin.toFixed(3)} ` +
            `slice=[${s.slicePhones.join(' ')}]`,
        );
      }
    }

    // Beide Stufen haben Offsets auf denselben (Original-)Text – deshalb werden
    // ihre Änderungen gemeinsam und überlappungssicher eingesetzt.
    const stageASuggests = (decisions ?? []).filter((d) => d.action === 'suggest').length;
    const edits: PhonemeEdit[] = [
      ...(decisions ?? [])
        .filter((d) => d.action !== 'keep' && d.replacement !== undefined)
        .map((d) => ({ start: d.start, end: d.end, replacement: d.replacement as string })),
      ...suggestions.map((s) => ({ start: s.start, end: s.end, replacement: s.replacement })),
    ];
    let finalText = edits.length > 0 ? applyPhonemeEdits(text, edits) : stageAText;

    // Rettungsnetze (siehe oben): greifen auch hier, weil eine
    // Wörterbuch-Ersetzung den Text verändert haben kann.
    const slashRescue = spokenPunctuationActive ? rescueSpokenSlashes(finalText, result.phones) : null;
    if (slashRescue && slashRescue.replaced > 0) {
      console.log(
        `[Phonem-Final] Schrägstrich gesetzt (${slashRescue.replaced} von ${slashRescue.occurrences} gesprochen): ` +
          `${JSON.stringify(finalText)} -> ${JSON.stringify(slashRescue.text)}`,
      );
      finalText = slashRescue.text;
    }

    const periodRescue = spokenPunctuationActive ? rescueTrailingSpokenPeriod(finalText, result.phones) : null;
    if (periodRescue?.appended) {
      console.log(
        `[Phonem-Final] Satzpunkt ergänzt (gesprochenes „Punkt", Kosten ${(periodRescue.match?.cost ?? 0).toFixed(3)}): ` +
          `${JSON.stringify(finalText)} -> ${JSON.stringify(periodRescue.text)}`,
      );
      finalText = periodRescue.text;
    }

    const dosageRescue = spokenPunctuationActive ? rescueSpokenDosages(finalText, result.phones) : null;
    if (dosageRescue && dosageRescue.replaced > 0) {
      console.log(
        `[Phonem-Final] Dosierschema gesetzt (${dosageRescue.replaced} von ${dosageRescue.occurrences} gesprochen): ` +
          `${JSON.stringify(finalText)} -> ${JSON.stringify(dosageRescue.text)}`,
      );
      finalText = dosageRescue.text;
    } else if (dosageRescue?.skipped) {
      console.log(
        `[Phonem-Final] Dosierschema nicht gesetzt: ${dosageRescue.skipped} ` +
          `(${dosageRescue.occurrences} gesprochen, ${dosageRescue.candidates ?? 0} im Text)`,
      );
      if ((dosageRescue.candidates ?? 0) > 0 && dosageRescue.occurrences === 0) {
        logDosagePhoneTail(result.phones);
      }
    }

    const parts = [
      `${(decisions ?? []).length} Wort/Vorkommen geprüft, ${corrections.length} ersetzt ` +
        `(${stageASuggests + suggestions.length} Klammer) (phones=${result.phones.length}, ${took}ms)`,
    ];
    if (general) parts.push(`Stufe B: ${suggestions.length} Vorschlag/Vorschläge`);
    if (diagnose && !hasKeyWord) parts.push('Diagnose-Mode');
    if (slashRescue && slashRescue.replaced > 0) parts.push('Schrägstrich aus Phonem gesetzt');
    if (periodRescue?.appended) parts.push('Satzpunkt aus Phonem ergänzt');
    if (dosageRescue) {
      parts.push(
        dosageRescue.replaced > 0
          ? `Dosierschema aus Phonem gesetzt (${dosageRescue.replaced})`
          : `Dosierschema: ${dosageRescue.skipped} (${dosageRescue.occurrences} gesprochen, ${dosageRescue.candidates ?? 0} im Text)`,
      );
    }

    return {
      text: finalText,
      changed: finalText !== text,
      ran: true,
      debug: parts.join(', '),
      phones: result.phones,
      corrections,
      suggestions,
    };
  } catch (err: any) {
    console.warn('[Phonem-Final] Fehler (ignoriert):', err?.message || err);
    return { ...unchanged, ran: true, debug: `Fehler: ${err?.message || err}` };
  }
}

/**
 * Online-Pfad (VAD-Chunk): Satzpunkt-Rettungsnetz auf Basis einer bereits
 * parallel zur Transkription gestarteten Sidecar-Anfrage.
 *
 * Best-effort wie der übrige Phonem-Kanal: Feature aus, Modus `detect`,
 * Sidecar nicht erreichbar oder keine Phone → null und der Text bleibt, wie
 * ihn das STT geliefert hat.
 */
export async function rescueTrailingPeriodFromPrefetch(
  text: string,
  prefetched: Promise<PhonemResult | null>,
): Promise<SpokenPeriodRescue | null> {
  if (!text || !text.trim()) return null;
  if (!phonemSidecarEnabled() || phonemMode() !== 'full') return null;
  const result = await prefetched.catch(() => null);
  if (!result || result.phones.length === 0) return null;
  return rescueTrailingSpokenPeriod(text, result.phones);
}

/**
 * Online-Pfad (VAD-Chunk): „Schrägstrich"-Rettungsnetz auf Basis derselben
 * Sidecar-Anfrage wie das Satzpunkt-Rettungsnetz.
 *
 * Cohere macht aus einem diktierten „Schrägstrich" zwischen zwei kurzen
 * Wörtern/Zahlen einen Bindestrich („120-80"). Nur die Phone-Kette verrät,
 * dass „Schrägstrich" und nicht „Bindestrich" gesprochen wurde.
 *
 * Best-effort wie der übrige Phonem-Kanal: Feature aus, Modus `detect`,
 * Sidecar nicht erreichbar oder keine Phone → null und der Text bleibt, wie
 * ihn das STT geliefert hat.
 */
export async function rescueSpokenSlashesFromPrefetch(
  text: string,
  prefetched: Promise<PhonemResult | null>,
): Promise<SpokenSlashRescue | null> {
  if (!text || !text.trim()) return null;
  if (!phonemSidecarEnabled() || phonemMode() !== 'full') return null;
  const result = await prefetched.catch(() => null);
  if (!result || result.phones.length === 0) return null;
  return rescueSpokenSlashes(text, result.phones);
}

/**
 * Online-Pfad (VAD-Chunk): Medikationsschema-Rettungsnetz auf Basis derselben
 * Sidecar-Anfrage wie Satzpunkt/Schrägstrich.
 *
 * Best-effort wie der übrige Phonem-Kanal: Feature aus, Modus `detect`,
 * Sidecar nicht erreichbar oder keine Phone → null und der Text bleibt, wie
 * ihn das STT geliefert hat.
 */
export async function rescueSpokenDosagesFromPrefetch(
  text: string,
  prefetched: Promise<PhonemResult | null>,
): Promise<SpokenDosageRescue | null> {
  if (!text || !text.trim()) return null;
  if (!phonemSidecarEnabled() || phonemMode() !== 'full') return null;
  const result = await prefetched.catch(() => null);
  if (!result || result.phones.length === 0) return null;
  return rescueSpokenDosages(text, result.phones);
}
