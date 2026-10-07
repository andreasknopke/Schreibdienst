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
    absoluteFloor = 5e-4,
    keepMs = 150,
    minKeepMs = 400,
  } = options;

  const passthrough = (trimmedMs = 0, threshold = 0): TrimTrailingSilenceResult => ({
    audio,
    trimmedMs,
    threshold,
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

  const keepSamples =
    (lastSpeechFrame + 1) * frameSamples + Math.round((sampleRate * keepMs) / 1000);
  const minKeepSamples = Math.round((sampleRate * minKeepMs) / 1000);
  const cut = Math.max(keepSamples, Math.min(minKeepSamples, audio.length));

  if (cut >= audio.length) return passthrough(0, threshold);

  return {
    audio: audio.slice(0, cut),
    trimmedMs: Math.round(((audio.length - cut) / sampleRate) * 1000),
    threshold,
  };
}
