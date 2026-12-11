/**
 * Kappat die NACHLAUFENDE Stille eines VAD-Chunks.
 *
 * Hintergrund: vad-web (@ricky0123/vad-web) liefert in onSpeechEnd den
 * kompletten internen audioBuffer zurueck, und der enthaelt deutlich mehr
 * Stille als Sprache:
 *   - preSpeechPadMs (bei uns 900 ms) Stille VOR dem Sprachbeginn
 *   - die redemptionMs-Frames (bei uns 1200 ms) Stille NACH dem Sprachende,
 *     die erst gepusht und dann verschoben werden, bevor der Schnitt erfolgt
 *   - zusaetzlich haengt useVadChunking noch ein festes Padding von 450 ms an
 * Ein minimaler Chunk (minSpeechMs 400) besteht damit zu ~86 % aus Stille.
 * Kleine ASR-Modelle wie Voxtral Mini 3B reagieren genau darauf mit
 * Halluzinationen: aus langem Rauschen erzeugen sie Text, den nie jemand
 * gesprochen hat.
 *
 * Diese Funktion entfernt zuverlaessig nur den NACHLAUFENDEN Teil. Der
 * fuehrende Pad bleibt absichtlich unangetastet, weil er die Wortanfaenge
 * schuetzt – ein zu aggressiver Schnitt vorne kostet mehr als er bringt.
 *
 * WICHTIG – Schlusslaut-Schutz: Ein Verschlusslaut am Wortende (/t/, /k/, /p/)
 * ist akustisch ein kurzer, leiser Sprung. Gemessen an „Ich diktiere jetzt
 * einen Satz Punkt" liegt der Release des /t/ nur bei 4–7 % des Vokal-Peaks
 * und damit MEILENWEIT unter der Hauptschwelle (15 %). Ein Schnitt nur nach
 * der Hauptschwelle entfernt deshalb genau den Wortauslaut: Im Chunk steht
 * „Pun…", das Modell transkribiert „Punk" oder „Pun", und weder der
 * Satzpunkt noch das Erkennungsergebnis stimmen noch. Deshalb wird hinter dem
 * letzten lauten Rahmen zusätzlich nach einem leisen Schlusslaut gesucht –
 * begrenzt auf `maxTailExtendMs`, damit lange Stille weiter zuverlaessig
 * verschwindet.
 *
 * Die Schwelle wird RELATIV zum Peak des Chunks gebildet: ein fester
 * Absolutwert funktioniert nicht, weil die Aufnahmepipeline AutoGainControl
 * nutzt und die Lautstaerke dadurch von Sitzung zu Sitzung stark schwankt.
 *
 * Bewusst als reine Funktion ohne React/vad-web-Abhaengigkeit implementiert,
 * damit sie isoliert testbar ist (der Hook haengt an getUserMedia/Worklet).
 */

export interface TrimTrailingSilenceOptions {
  /** Abtastrate des Buffers in Hz. Default: 16000 (vad-web liefert 16 kHz). */
  sampleRate?: number;
  /** Breite einer Analyse-Rahmen in ms. Default: 20 ms. */
  frameMs?: number;
  /**
   * Schwelle als Anteil des Peak-RMS dieses Chunks. Default: 0.15.
   * Niedriger = es bleibt mehr Audio erhalten (sicherer, aber mehr Stille).
   */
  relativeThreshold?: number;
  /**
   * Schwelle für den Schlusslaut-Schutz als Anteil des Peak-RMS.
   * Default: 0.02. Ein Verschlusslaut am Wortende (/t/, /k/, /p/) ist ein
   * kurzer, leiser Sprung: gemessen liegt der Release von „Punkt" bei 4–7 %
   * des Vokal-Peaks, der Ausklang darunter – also deutlich unter
   * `relativeThreshold`. Ohne diesen zweiten, niedrigeren Schwellwert fällt
   * genau das /t/ weg und das Modell transkribiert „Punk".
   */
  tailRelativeThreshold?: number;
  /**
   * Wie weit hinter dem letzten lauten Rahmen nach einem Schlusslaut gesucht
   * wird. Default: 400 ms. Begrenzt den Zusatz an Stille, der durch den
   * Schlusslaut-Schutz höchstens stehen bleibt.
   */
  maxTailExtendMs?: number;
  /**
   * Absolute Untergrenze fuer die RMS-Schwelle. Default: 5e-4.
   * Verhindert, dass ein Chunk aus reinem Grundrauschen als "Sprache"
   * durchgeht und gar nichts gekappt wird.
   */
  absoluteFloor?: number;
  /**
   * Sicherheits-Nachlauf, der immer stehen bleibt. Default: 150 ms.
   * Schuetzt Auslaute und leise Endungen, die unter der Schwelle liegen.
   */
  keepMs?: number;
  /**
   * Mindestlaenge, die nie unterschritten wird. Default: 400 ms.
   * Ein Chunk unter dieser Laenge wird ohnehin als Misfire behandelt.
   */
  minKeepMs?: number;
}

export interface TrimTrailingSilenceResult {
  /** Der ggf. gekuerzte Buffer – bei "kein Schnitt" identisch mit dem Input. */
  audio: Float32Array;
  /** Wie viele ms am Ende entfernt wurden (0 wenn nichts gekappt wurde). */
  trimmedMs: number;
  /** Verwendete RMS-Schwelle (fuer Diagnose-Logging). */
  threshold: number;
  /**
   * Wie viele ms der Schlusslaut-Schutz hinter dem letzten lauten Rahmen
   * gerettet hat (0 = kein leiser Schlusslaut gefunden).
   */
  tailExtendedMs: number;
}

function rmsOf(frame: Float32Array, start: number, end: number): number {
  let sumSquares = 0;
  let count = 0;
  for (let i = start; i < end; i++) {
    sumSquares += frame[i] * frame[i];
    count++;
  }
  return count > 0 ? Math.sqrt(sumSquares / count) : 0;
}

export function trimTrailingSilence(
  audio: Float32Array,
  options: TrimTrailingSilenceOptions = {},
): TrimTrailingSilenceResult {
  const {
    sampleRate = 16000,
    frameMs = 20,
    relativeThreshold = 0.15,
    tailRelativeThreshold = 0.02,
    maxTailExtendMs = 400,
    absoluteFloor = 5e-4,
    keepMs = 150,
    minKeepMs = 400,
  } = options;

  const passthrough = (trimmedMs = 0, threshold = 0, tailExtendedMs = 0): TrimTrailingSilenceResult => ({
    audio,
    trimmedMs,
    threshold,
    tailExtendedMs,
  });

  const frameSamples = Math.max(1, Math.round((sampleRate * frameMs) / 1000));
  const frameCount = Math.floor(audio.length / frameSamples);
  // Zu kurz fuer eine sinnvolle Rahmenanalyse: nichts tun.
  if (frameCount < 2) return passthrough();

  // 1. Peak-RMS ermitteln: die relative Schwelle braucht ihn als Bezug.
  let peak = 0;
  for (let f = 0; f < frameCount; f++) {
    const rms = rmsOf(audio, f * frameSamples, (f + 1) * frameSamples);
    if (rms > peak) peak = rms;
  }
  const threshold = Math.max(absoluteFloor, peak * relativeThreshold);

  // 2. Letzten Rahmen finden, der ueber der Schwelle liegt.
  let lastSpeechFrame = -1;
  for (let f = frameCount - 1; f >= 0; f--) {
    const rms = rmsOf(audio, f * frameSamples, (f + 1) * frameSamples);
    if (rms >= threshold) {
      lastSpeechFrame = f;
      break;
    }
  }
  // Kein Rahmen ueber der Schwelle -> reines Rauschen. Lieber unveraendert
  // durchreichen: die Misfire-Behandlung entscheidet, ob der Chunk gesendet
  // wird. Ein Schnitt auf fast nichts waere die schlechtere Alternative.
  if (lastSpeechFrame < 0) return passthrough(0, threshold);

  // 3. Schlusslaut-Schutz: Verschlusslaute (/t/, /k/, /p/) sind kurze, leise
  //    Spruenge weit unter der Hauptschwelle. Ohne diesen Schritt endet der
  //    Chunk mitten im letzten Konsonanten – „Punkt" wird zu „Punk", „Pun".
  //    Gesucht wird nur ein begrenztes Stueck hinter dem letzten lauten
  //    Rahmen, damit der Halluzinations-Schutz (lange Stille wegschneiden)
  //    erhalten bleibt.
  const tailThreshold = Math.max(absoluteFloor, peak * tailRelativeThreshold);
  let lastKeptFrame = lastSpeechFrame;
  if (tailThreshold < threshold) {
    const maxFrame = Math.min(
      frameCount - 1,
      lastSpeechFrame + Math.max(1, Math.round(maxTailExtendMs / frameMs)),
    );
    for (let f = lastSpeechFrame + 1; f <= maxFrame; f++) {
      const rms = rmsOf(audio, f * frameSamples, (f + 1) * frameSamples);
      if (rms >= tailThreshold) lastKeptFrame = f;
    }
  }
  const tailExtendedMs = (lastKeptFrame - lastSpeechFrame) * frameMs;

  const keepSamples =
    (lastKeptFrame + 1) * frameSamples + Math.round((sampleRate * keepMs) / 1000);
  const minKeepSamples = Math.round((sampleRate * minKeepMs) / 1000);
  const cut = Math.max(keepSamples, Math.min(minKeepSamples, audio.length));

  if (cut >= audio.length) return passthrough(0, threshold, tailExtendedMs);

  return {
    audio: audio.slice(0, cut),
    trimmedMs: Math.round(((audio.length - cut) / sampleRate) * 1000),
    threshold,
    tailExtendedMs,
  };
}
