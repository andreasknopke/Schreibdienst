"use client";
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { useMicrophone } from '@/lib/MicrophoneContext';
import { resumeVadAudioContext } from '@/lib/vadAudioContext';
import { trimTrailingSilence } from '@/lib/trimTrailingSilence';
import {
  DEFAULT_SCORE_THRESHOLD,
  GATE_SAMPLE_RATE,
  GATE_WINDOW_SECONDS,
  resampleTo16k,
  scoreUtterance,
} from '@/lib/speakerGate';

// ── [REC-DBG] Temporäre Diagnose für Aufnahme-Initialisierung ───────────
// Prefix [REC-DBG] -> mit grep wieder entfernbar. Zaehlt empfangene
// VAD-Frames und loggt Meilensteine mit Zeitstempel, um zu unterscheiden:
// "VAD laeuft, aber es kommen keine Frames" (AudioContext suspendiert /
// Stream liefert nichts) vs. "Frames kommen, aber VAD triggert nicht".
let recDbgFrameCount = 0;
let recDbgLastFrameLog = 0;
function recDbg(msg: string, extra?: Record<string, unknown>) {
  if (typeof console === 'undefined') return;
  const t = new Date().toISOString().slice(11, 23);
  console.log(`[REC-DBG ${t}] [VAD] ${msg}`, extra || {});
}

/**
 * VAD-basiertes Utterance-Chunking für Online-Diktat.
 * 
 * Nutzt @ricky0123/vad-web (Silero ONNX) um Sprachpausen zu erkennen.
 * Jede Utterance (Sprachsegment zwischen Pausen) wird einmal an /api/transcribe
 * geschickt und danach als "committed" gelockt – sie ändert sich nie mehr.
 * 
 * Während gesprochen wird, zeigt "tentative" den noch nicht abgeschlossenen
 * Audio-Abschnitt an (wird bei jeder Pause finalisiert).
 *
 * Hinweis Auto-Chunk: Ein zeitbasierter Auto-Chunk (z. B. alle 8s) wurde
 * bewusst NICHT aktiviert. vad-web liefert bei onSpeechEnd stets den
 * kompletten internen Audio-Buffer; ein vorzeitiges Finalisieren würde den
 * bereits transkribierten Teil beim echten Satzende erneut senden
 * (Duplikate). Zudem erzeugt ein Auto-Chunk zusätzliche Schnitte/Punkte –
 * genau das Verhalten, das bei langen Sätzen stört. Segmentiert wird daher
 * ausschließlich über echte Sprachpausen (redemptionMs). Wie lang diese Pause
 * sein muss, steuert `utterancePauseMs`: Standard 1200 ms. Für Voxtral über
 * VOXTRAL_LOCAL_URL2 sind es 1500 ms – die Engine setzt an jedes Chunk-Ende
 * einen Satzpunkt, und zu kurze Pausen (250 ms) schnitten schon beim Zögern ab,
 * wodurch der Text mit Punkten durchsetzt war.
 */

const PRE_SPEECH_PAD_FRAMES = 30; // ~900ms (30ms/Frame) – schützt das erste Wort
const WAV_HEADER_BYTES = 44;
const WAV_BYTES_PER_SECOND = 16000 * 2;
const TRAILING_PAD_MS = 450;

/**
 * Baut aus dem von vad-web gelieferten Buffer den WAV-Blob einer Utterance.
 *
 * WICHTIG – nachlaufende Stille kappen: vad-web gibt in onSpeechEnd den
 * kompletten internen audioBuffer zurueck, also inkl. redemptionMs (Standard
 * 1200 ms) und fuehrendem preSpeechPad (900 ms). Ohne Weiteres besteht ein kurzer
 * Satz dadurch zu ~86 % aus Stille, und genau das bringt kleine ASR-Modelle
 * wie Voxtral Mini 3B zum Halluzinieren – sie erzeugen aus langem Rauschen
 * Text. Deshalb wird der Chunk ZUERST am letzten Rahmen ueber der
 * RMS-Schwelle abgeschnitten, bevor das feste Padding angehaengt wird.
 * Der fuehrende Pad bleibt dabei bewusst unangetastet (schuetzt Wortanfaenge).
 */
function buildUtteranceBlob(
  audio: Float32Array,
  encodeWAV: (audio: Float32Array) => ArrayBuffer,
): Blob {
  const trimmed = trimTrailingSilence(audio, { sampleRate: 16000 });
  if (trimmed.trimmedMs > 0) {
    console.log(
      `[VAD] Nachlaufende Stille gekappt: -${trimmed.trimmedMs}ms ` +
        `(Schwelle RMS ${trimmed.threshold.toExponential(1)}` +
        (trimmed.tailExtendedMs > 0 ? `, Schlusslaut-Schutz +${trimmed.tailExtendedMs}ms` : '') +
        ')',
    );
  }
  const padSamples = Math.round((TRAILING_PAD_MS / 1000) * 16000);
  const padded = new Float32Array(trimmed.audio.length + padSamples);
  padded.set(trimmed.audio, 0);
  return new Blob([encodeWAV(padded)], { type: 'audio/wav' });
}

function estimateWavDurationSeconds(blobSize: number): number {
  return Math.max(0, (blobSize - WAV_HEADER_BYTES) / WAV_BYTES_PER_SECOND);
}

/**
 * fuehrt die Frames von vad-web zu einem zusammenhaengenden Float32-Array.
 *
 * vad-web liefert pro Frame 1536 Samples bei Kontext-Abtastrate, also meist
 * 32 ms. Fur's Gate muss das Ergebnis auf 16 kHz gebracht werden, was hier
 * gleich mit passiert, damit spaeter nichts mehr kopiert wird.
 */
function concatFrames(
  frames: Float32Array[],
  targetSampleRate: number,
  sourceSampleRate: number
): Float32Array {
  const total = frames.reduce((n, f) => n + f.length, 0);
  if (total === 0) return new Float32Array(0);
  const merged = new Float32Array(total);
  let off = 0;
  for (const f of frames) {
    merged.set(f, off);
    off += f.length;
  }
  if (sourceSampleRate === targetSampleRate) return merged;
  return resampleTo16k(merged, sourceSampleRate);
}

const DEFAULT_UTTERANCE_PAUSE_MS = 1200;
const MIN_SPEECH_MS = 400;
const MIN_SPEECH_MS_SHORT_PAUSE = 120;
const PRE_SPEECH_PAD_MS = 900;

/**
 * Timing-Parameter für vad-web. `utterancePauseMs` erlaubt es, die
 * Abschluss-Pause pro Endpoint zu setzen. Skaliert sie unter ~700 ms herunter,
 * dürfen auch Einzelwörter als gültige Utterance durchgehen, deshalb skaliert
 * `minSpeechMs` mit (nach oben bei `MIN_SPEECH_MS` gedeckelt).
 */
function getChunkTiming(utterancePauseMs?: number): {
  redemptionMs: number;
  minSpeechMs: number;
  preSpeechPadMs: number;
} {
  const redemptionMs = Math.max(120, Math.round(utterancePauseMs ?? DEFAULT_UTTERANCE_PAUSE_MS));
  const minSpeechMs = Math.min(
    MIN_SPEECH_MS,
    Math.max(MIN_SPEECH_MS_SHORT_PAUSE, Math.round(redemptionMs * 0.6)),
  );
  return { redemptionMs, minSpeechMs, preSpeechPadMs: PRE_SPEECH_PAD_MS };
}

// Dynamischer Import damit SSR nicht crasht
let MicVADImport: any = null;
let utilsImport: any = null;
async function loadVad() {
  if (!MicVADImport) {
    const mod = await import('@ricky0123/vad-web');
    MicVADImport = mod.MicVAD;
    utilsImport = mod.utils;
  }
  return { MicVAD: MicVADImport, utils: utilsImport };
}

export interface UseVadChunkingOptions {
  /** Aufgerufen wenn eine Utterance finalisiert ist (nach Pause). Audio als WAV-Blob.
   *  isContinuation=true bedeutet: Diese Utterance setzt den vorherigen (per
   *  Stop-Flush beendetem) Satz nahtlos fort – sie sollte ohne neuen Satzbeginn
   *  (kein Großbuchstabe/Punkt) an den bestehenden Text angehängt werden. */
  onUtterance: (wavBlob: Blob, isContinuation: boolean) => void;
  /** Aufgerufen wenn Sprache beginnt (für tentative-Anzeige) */
  onSpeechStart?: () => void;
  /** Audio-Level Callback (0-100) */
  onAudioLevel?: (level: number) => void;
  /** VAD-Erkennungsschwelle (0.30 = empfindlich, 0.75 = unempfindlich). Default: 0.42.
   *  Höhere Werte filtern leise Hintergrundgeräusche und Nebengespräche besser aus. */
  vadThreshold?: number;
  /**
   * Pause in ms, die eine Utterance abschließt (vad-web `redemptionMs`).
   * Default: 1200. Sehr schnelle Endpoints (z. B. Voxtral über
   * VOXTRAL_LOCAL_URL2, ~100x Realtime) vertragen deutlich kürzere Pausen und
   * liefern dann fast wortweise Text. `minSpeechMs` wird mitskaliert, damit
   * kurze Einzelwörter nicht als Misfire verworfen werden.
   */
  utterancePauseMs?: number;
  /**
   * Speaker-Gate gegen fremde Stimmen im Raum. Optional und standardmaessig
   * deaktiviert – ist `enabled` nicht true, wird NIE ein Worker angelegt und
   * NIE ein Modell geladen.
   */
  speakerGate?: SpeakerGateOptions;
}

export interface SpeakerGateOptions {
  enabled: boolean;
  /** L2-normiertes Stimmprofil des Nutzers. Leer = Gate wirkungslos. */
  profile: number[];
  /** Aehnlichkeitsschwelle. Unterhalb davon gilt eine Passage als fremd. */
  threshold: number;
}

export interface UseVadChunkingReturn {
  isListening: boolean;
  isSpeaking: boolean;
  /**
   * Zahl der Utterances, die das Speaker-Gate als fremd aussortiert hat.
   * Ref, kein State: ein Zaehler, der bei jeder Abweisung re-rendert, ist
   * genau die Performance-Aenderung, die das Feature nicht einfuehren soll.
   */
  gateDropped: MutableRefObject<number>;
  /** true, solange das Hintergrund-Warmup (Prewarm: Modell + MicVAD + Stream +
   *  Pre-Roll) noch laeuft. Fuer die zentrierte Startup-Anzeige, die erst
   *  verschwindet, wenn die Aufnahme sofort bereit ist. */
  isWarmingUp: boolean;
  /** Aufnahme starten (erster Aufruf: Stream+Prewarm+MicVAD+Pre-Roll; danach: nur Resume) */
  start: () => Promise<void>;
  /** Aufnahme pausieren (Stream läuft weiter, kein destroy – schnelles Wieder-Anschalten) */
  stop: () => Promise<void>;
  /**
   * Hintergrund-Prewarm: Startet MicVAD+Stream+Pre-Roll einmalig, dann
   * sofort Pause. Wird beim ersten Mikrofon-Connect aufgerufen, damit
   * der erste Record-Drück ohne 3s Wartezeit reagiert.
   */
  prewarm: () => Promise<void>;
  /** Kompletter Cleanup: MicVAD.destroy(), Stream stoppen. Nur bei Unmount / Seitenwechsel. */
  destroy: () => Promise<void>;
}

export function useVadChunking(options: UseVadChunkingOptions): UseVadChunkingReturn {
  const { onUtterance, onSpeechStart, onAudioLevel, vadThreshold = 0.42, speakerGate, utterancePauseMs } = options;
  const { getStream: getMicStream, resumeMicContext } = useMicrophone();
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  // Startet bei true (mount), damit die Startup-Anzeige sofort sichtbar ist –
  // auch in der kurzen Luecke vor dem eigentlichen prewarm()-Aufruf. Faellt auf
  // false, sobald das Warmup abgeschlossen (oder fehlgeschlagen) ist.
  const [isWarmingUp, setIsWarmingUp] = useState(true);
  const vadRef = useRef<any>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const sessionIdRef = useRef(0);
  const stopPromiseRef = useRef<Promise<void> | null>(null);
  const firstStartDoneRef = useRef(false);
  // isPausedRef steuert die VAD-Frame-Callbacks: wenn true, werden alle
  // Frames verworfen (Stream läuft im Hintergrund, aber keine Utterances).
  // Löst das Closure-Problem: die Callbacks werden einmal beim ersten
  // MicVAD.new registriert und vergleichen gegen diese Ref statt gegen
  // eine eingefrorene sessionId-Closure.
  const isPausedRef = useRef(true);
  // Verhindert, dass der Frame-Watchdog (s.u.) mehr als einmal pro start()
  // einen Pipeline-Rebuild versucht (sonst Endlosschleife bei defektem Mikro).
  const watchdogRebuildAttemptedRef = useRef(false);
  // Hoechster RMS-Wert seit dem letzten Arm des Watchdogs. Ein suspendierter
  // Verstaerker-Context bzw. ein toter Stream liefert ausschliesslich exakt 0.0;
  // echtes Mikrofonrauschen (mit AutoGainControl) liegt immer darueber. Damit
  // laesst sich "Frames, aber nur Stille" zuverlaessig von Nutzerstille trennen.
  const signalPeakRef = useRef(0);

  const vadThresholdRef = useRef(vadThreshold);
  vadThresholdRef.current = vadThreshold;

  const utterancePauseMsRef = useRef(utterancePauseMs);
  utterancePauseMsRef.current = utterancePauseMs;

  // ── Speaker-Gate ───────────────────────────────────────────────
  // Alle drei Groessen liegen in Refs, weil die VAD-Callbacks einmal beim
  // ersten MicVAD.new geschlossen werden und sonst auf einem eingefrorenen
  // Stand von vor 20 Minuten entscheiden wuerden.
  const gateEnabledRef = useRef(!!speakerGate?.enabled);
  gateEnabledRef.current = !!speakerGate?.enabled;
  const gateProfileRef = useRef<number[]>(speakerGate?.profile ?? []);
  const gateThresholdRef = useRef(speakerGate?.threshold ?? DEFAULT_SCORE_THRESHOLD);
  // Fuer die Dauer einer Utterance: null = noch keine Entscheidung,
  // true = durchlassen, false = als fremd verworfen.
  const gateVerdictRef = useRef<boolean | null>(null);
  // Laeuft die Bewertung gerade, wird sie am Satzende nur noch abgewartet.
  const gatePromiseRef = useRef<Promise<boolean> | null>(null);
  const gateFramesRef = useRef<Float32Array[]>([]);
  const gateEvaluatedRef = useRef(false);
  // Zahl der Gate-Zurueckweisungen. Fuer die Anzeige im Tooltip, damit ein
  // Nutzer sieht, dass das Gate ueberhaupt greift.
  const gateDroppedRef = useRef(0);
  // Sampling-Rate der gelieferten Frames. Kommt vom AudioContext und ist
  // ueblicherweise 48 kHz, das Modell braucht aber 16 kHz.
  const frameSampleRateRef = useRef(48000);

  /**
   * Startet die Gate-Bewertung ueber die bisher gesammelten Frames.
   *
   * Bewusst NICHT auf die Entscheidung warten: die Inferenz laeuft im Worker
   * und waehrend des Sprechens, damit am Satzende keine Zusatzlatenz haengen
   * bleibt. Ein Nutzer, der nach jedem Satz 400 ms laenger auf Text wartet,
   * merkt das bei 20 Saetzen pro Minute deutlich.
   */
  const evaluateGate = useCallback((): Promise<boolean> => {
    if (gateEvaluatedRef.current) return gatePromiseRef.current ?? Promise.resolve(true);
    gateEvaluatedRef.current = true;
    const frames = gateFramesRef.current;
    if (frames.length === 0) {
      gateVerdictRef.current = true;
      gatePromiseRef.current = Promise.resolve(true);
      return gatePromiseRef.current;
    }
    const samples = concatFrames(
      frames,
      GATE_SAMPLE_RATE,
      frameSampleRateRef.current
    );
    const profile = gateProfileRef.current;
    if (profile.length === 0) {
      // Gate ist eingeschaltet, aber es gibt kein Profil. Das ist kein Grund,
      // das Diktat zu blockieren – durchlassen, statt zu raten.
      gateVerdictRef.current = true;
      gatePromiseRef.current = Promise.resolve(true);
      return gatePromiseRef.current;
    }
    const p = scoreUtterance(samples, profile).then((res) => {
      const pass = res.score >= gateThresholdRef.current;
      gateVerdictRef.current = pass;
      if (!pass) {
        console.log(
          `[SpeakerGate] Passage verworfen: Aehnlichkeit ${res.score.toFixed(3)} < ${gateThresholdRef.current.toFixed(2)}`
        );
      }
      return pass;
    });
    gatePromiseRef.current = p;
    return p;
  }, []);

  /**
   * Setzt die Gate-Bewertung fuer eine neue Utterance auf Null.
   *
   * Muss bei jedem Sprachstart, damit nicht die Entscheidung des vorherigen
   * Satzes auf dem naechsten weiterhaelt.
   */
  const resetGateState = useCallback(() => {
    gateVerdictRef.current = null;
    gatePromiseRef.current = null;
    gateEvaluatedRef.current = false;
    gateFramesRef.current = [];
  }, []);

  /**
   * Wartet hoechstens `timeoutMs` auf die Gate-Entscheidung.
   *
   * Ein Timeout laesst durch, nie blockiert. Der Grund steht im Dateikopf von
   * lib/speakerGate.ts: ein verschlucktes echtes Diktat ist teurer als ein
   * transkribierter Kollege.
   */
  const awaitGate = useCallback(async (timeoutMs: number): Promise<boolean> => {
    const p = gatePromiseRef.current;
    if (!p) return true;
    return await Promise.race([
      p,
      new Promise<boolean>((resolve) => setTimeout(() => resolve(true), timeoutMs)),
    ]);
  }, []);

  useEffect(() => {
    if (vadRef.current?.frameProcessor?.setOptions) {
      const pos = vadThresholdRef.current;
      const neg = Math.max(0.1, pos - 0.07);
      vadRef.current.frameProcessor.setOptions({
        positiveSpeechThreshold: pos,
        negativeSpeechThreshold: neg,
      });
    }
  }, [vadThreshold]);

  const speechFramesRef = useRef<Float32Array[]>([]);
  const preSpeechFramesRef = useRef<Float32Array[]>([]);
  const speechStartTimeRef = useRef<number>(0);
  const isSpeechActiveRef = useRef(false);
  // Zeitpunkt des letzten Stop-Flush und offenes Fortsetzungs-Fenster. Spricht der
  // Nutzer kurz nach dem Stop nahtlos weiter, zaehlt die naechste Utterance als
  // Fortsetzung des vorherigen (geflusheten) Satzes.
  const CONTINUATION_WINDOW_MS = 2000;
  const stopFlushAtRef = useRef(0);
  const pendingContinuationRef = useRef(false);
  const activeContinuationRef = useRef(false);
  const utilsRef = useRef<any>(null);
  const samplesAlreadySentRef = useRef<number>(0);
  // Hält das von prewarm() erstellte MicVAD während der Pause (vor dem
  // ersten Record-Drück). Sobald start() das erste Mal aufgerufen wird,
  // geht das Eigentum an vadRef.current über.
  const prewarmedVadRef = useRef<any>(null);

  // Pausen-Timing live nachziehen: die Pro-Nutzer-Zuweisung (Voxtral-Endpoint)
  // trifft oft erst nach dem MicVAD-Aufbau ein (Settings-Fetch, Prewarm).
  // Nach dem Prewarm liegt die Instanz in prewarmedVadRef, nicht in vadRef.
  useEffect(() => {
    const frameProcessor =
      vadRef.current?.frameProcessor ?? prewarmedVadRef.current?.frameProcessor;
    if (frameProcessor?.setOptions) {
      frameProcessor.setOptions(getChunkTiming(utterancePauseMs));
    }
  }, [utterancePauseMs]);
  // Der laufende (oder bereits abgeschlossene) prewarm()-Durchlauf. start()
  // haengt sich an dieses Promise, statt an einem noch laufenden Prewarm
  // vorbeizulaufen. Ohne diese Sperre startet ein frueher Record-Druck (waehrend
  // der Prewarm noch Modell/MicVAD/Pre-Roll aufbaut) ein ZWEITES doFirstStart
  // parallel -> zwei MicVAD.new/vad.start() gleichzeitig -> die erste Aufnahme
  // bleibt stumm (kein Pegel, kein VAD). Genau das beobachtete "frueh druecken
  // geht nicht, spaet druecken geht".
  const prewarmPromiseRef = useRef<Promise<void> | null>(null);

  // Persistenter Mikrofon-Stream, der WAHREND der gesamten Sitzung warm
  // gehalten wird. vad-web wirft seinen Stream beim pause() standardmaessig
  // weg (pauseStream -> track.stop()) und holt beim naechsten start() per
  // resumeStream -> getUserMedia einen KOMPLETT NEUEN. Genau dieser frische
  // getUserMedia-Handshake (kalter Browser-Audio-Stack + USB-Einschwingzeit)
  // ist die Ursache der ~2s beim ERSTEN Record-Druck – spaetere Resumes sind
  // schnell, weil der Audio-Stack dann schon warm ist.
  //
  // Loesung: Wir halten EINEN Stream dauerhaft am Leben und geben ihn bei
  // getStream/resumeStream immer zurueck (ensureWarmStream); pauseStream ist
  // ein No-Op. Der erste Druck nutzt damit denselben warmen Stream wie jeder
  // spaetere -> erste Aufnahme genauso schnell wie die folgenden.
  const warmStreamRef = useRef<MediaStream | null>(null);
  // Merkt sich, ob warmStreamRef der geboostete dest.stream ist (true) oder der
  // ungeboostete Roh-Stream (false), weil der Verstaerker-AudioContext beim
  // Anlegen noch nicht lief. Sobald er laeuft, baut ensureWarmStream einmalig
  // auf den geboosteten Stream um.
  const warmStreamBoostedRef = useRef(false);

  // Liefert den persistenten Warm-Stream, legt ihn bei Bedarf (erstes Mal,
  // oder nachdem er gestorben ist) neu an. Da getMicStream die Gain-/Limiter-
  // Kette aufhaengt, bleibt der Software-Boost erhalten.
  const ensureWarmStream = useCallback(async (): Promise<MediaStream> => {
    // Der aufgenommene Stream ist im Optimalfall der dest.stream der
    // Verstaerker-Kette. Ist deren AudioContext suspendiert, liefert er STILLE
    // (VAD-Frames kommen an, Pegel bleibt 0, keine Erkennung). Deshalb zuerst
    // aufwecken und den Zustand erfragen; MicrophoneContext.getStream liefert
    // bei suspendiertem Context den Roh-Stream statt eines stummen dest.stream.
    const boostRunning = await resumeMicContext();
    const existing = warmStreamRef.current;
    const live = !!existing && existing.getAudioTracks().some(t => t.readyState === 'live');

    // WICHTIG: Einen lebenden Warm-Stream IMMER wiederverwenden, niemals nur
    // "zur Sicherheit" neu oeffnen. Ein Neuaufbau stoesst das Mikrofon-/USB-
    // Geraet an; danach liefert es ~2s lang Stille – genau der beobachtete
    // verlorene Aufnahmebeginn. Der Stream bleibt ab dem Prewarm durchgehend
    // offen und ist beim ersten Record-Druck bereits warm.
    if (live) {
      // Sonderfall Boost: Der Context laeuft inzwischen (Nutzergeste), wir
      // haben aber noch den ungeboosteten Roh-Stream aus dem Prewarm. Einmalig
      // umbauen – neuen Stream ZUERST oeffnen, dann den alten stoppen, damit
      // keine Geräte-Lücke entsteht.
      if (boostRunning && !warmStreamBoostedRef.current) {
        const upgraded = await getMicStream({ channelCount: 1, echoCancellation: true, autoGainControl: true, noiseSuppression: true });
        existing.getTracks().forEach(t => t.stop());
        warmStreamRef.current = upgraded;
        warmStreamBoostedRef.current = await resumeMicContext();
        recDbg('ensureWarmStream: Boost-Upgrade', { boosted: warmStreamBoostedRef.current });
        return upgraded;
      }
      return existing;
    }

    const fresh = await getMicStream({ channelCount: 1, echoCancellation: true, autoGainControl: true, noiseSuppression: true });
    warmStreamRef.current = fresh;
    // Nach dem Neuaufbau erneut aufwecken: getMicStream hat ggf. einen frischen
    // Context erzeugt, der ausserhalb einer Geste suspendiert starten kann. Der
    // Rueckgabewert sagt, ob dabei der geboostete Stream entstanden ist.
    warmStreamBoostedRef.current = await resumeMicContext();
    recDbg('ensureWarmStream: neuer Stream', { boostRunning, boosted: warmStreamBoostedRef.current });
    return fresh;
  }, [getMicStream, resumeMicContext]);

  // Wechselt das Mikrofon (getMicStream-Identitaet aendert sich), muss der
  // Warm-Stream verworfen werden, damit ensureWarmStream einen fuer das neue
  // Geraet anlegt. Beim App-Start ist das ein No-Op: Der Prewarm laeuft erst
  // nach der Geraete-Aufloesung (deviceReady), zu diesem Zeitpunkt ist noch
  // kein Warm-Stream vorhanden.
  useEffect(() => {
    const s = warmStreamRef.current;
    if (s) {
      recDbg('Geraetewechsel: Warm-Stream wird verworfen');
      s.getTracks().forEach(t => t.stop());
      warmStreamRef.current = null;
    }
    warmStreamBoostedRef.current = false;
  }, [getMicStream]);

  // ── Erster Start: MicVAD + Stream + Pre-Roll ──────────────────
  // Gemeinsame Routine für prewarm() und start(). onReady wird nach dem
  // Pre-Roll aufgerufen – prewarm() pausiert, start() schaltet live.
  const doFirstStart = useCallback(async (onReady: () => Promise<void>) => {
    if (firstStartDoneRef.current) return;
    firstStartDoneRef.current = true;
    recDbg('doFirstStart: beginn (warm-stream, MicVAD.new, start, pre-roll)');

    // Warm-Stream anlegen (bleibt am Leben, wird NICHT gestoppt).
    try { await ensureWarmStream(); } catch { /* optional */ }
    // Verstaerker-Ketten-Context aufwecken, damit der aufgenommene Stream nicht
    // zu Stille wird (s. ensureWarmStream).
    await resumeMicContext();

    const sessionId = sessionIdRef.current + 1;
    sessionIdRef.current = sessionId;

    const { MicVAD, utils } = await loadVad();
    utilsRef.current = utils;

    const vad = await MicVAD.new({
      baseAssetPath: '/', onnxWASMBasePath: '/', model: 'v5',
      // Alle drei Stream-Callbacks nutzen denselben persistenten Warm-Stream
      // (ensureWarmStream). vad-web ruft getStream nur beim allerersten start()
      // und resumeStream bei jedem spaeteren Resume auf – beide bekommen jetzt
      // denselben, bereits warmen Stream zurueck, statt per getUserMedia einen
      // neuen zu holen. pauseStream ist ein bewusstes No-Op: wir stoppen die
      // Tracks NICHT, damit der Stream zwischen Aufnahmen warm bleibt. Das
      // eigentliche "nicht aufnehmen" steuert isPausedRef (Frame-Callbacks
      // werden verworfen), nicht das Beenden des Streams.
      getStream: () => ensureWarmStream(),
      resumeStream: async () => ensureWarmStream(),
      pauseStream: async () => { /* No-Op: Stream warm halten – s. oben */ },
      startOnLoad: false,
      positiveSpeechThreshold: vadThresholdRef.current,
      negativeSpeechThreshold: Math.max(0.1, vadThresholdRef.current - 0.07),
      // WICHTIG: vad-web v0.0.30 liest ausschliesslich die Millisekunden-Keys
      // (redemptionMs/minSpeechMs/preSpeechPadMs). Die framenbasierten Keys
      // (redemptionFrames etc.) werden ignoriert und waren frueher wirkungslos.
      // redemptionMs bewusst hoch: eine echte Pause muss lange genug anhalten,
      // bevor ein Satz abgeschlossen wird – das verhindert voreiliges Setzen
      // von Punkten waehrend eines fluessig gesprochenen langen Satzes.
      // Für sehr schnelle Endpoints (VOXTRAL_LOCAL_URL2) kommt ein kürzerer
      // Wert über utterancePauseMs, s. getChunkTiming().
      ...getChunkTiming(utterancePauseMsRef.current),

      onSpeechStart: () => { if (isPausedRef.current) return; const isCont = pendingContinuationRef.current && (Date.now() - stopFlushAtRef.current <= CONTINUATION_WINDOW_MS); pendingContinuationRef.current = false; activeContinuationRef.current = isCont; if (isCont) console.log('[VAD] Speech start treated as continuation of flushed sentence'); setIsSpeaking(true); isSpeechActiveRef.current = true; speechFramesRef.current = preSpeechFramesRef.current.map(f => new Float32Array(f)); speechStartTimeRef.current = Date.now(); samplesAlreadySentRef.current = 0; resetGateState(); if (gateEnabledRef.current) gateFramesRef.current = speechFramesRef.current.map(f => new Float32Array(f)); onSpeechStart?.(); },
      onSpeechEnd: async (audio: Float32Array) => { if (isPausedRef.current) return; setIsSpeaking(false); isSpeechActiveRef.current = false; speechFramesRef.current = []; preSpeechFramesRef.current = []; speechStartTimeRef.current = 0;
        // Speaker-Gate: die Entscheidung steht langst, sie wird hier nur
        // abgeholt. Warten wir bis jetzt, ware die Latenz am Satzende – und die
        // war gerade nicht gewollt.
        if (gateEnabledRef.current) {
          // Kurze Saetze unter dem Gate-Fenster werden sonst nie bewertet –
          // genau der Fall, in dem ein Kollege am leisen Ende eines Raums
          // durchrutscht. Hier nachziehen, was bis jetzt zusammenkam.
          if (!gateEvaluatedRef.current) evaluateGate();
          const pass = await awaitGate(1500);
          // Kein Abbruch, wenn der Nutzer inzwischen schon weitergesprochen
          // hat. Die Entscheidung gehoert zu dem Audio, das wir gleich senden,
          // und das ist unabhaengig davon, was seitdem angefangen hat. Ein
          // frueheres Abbrechen wirde echten Text schlucken.
          if (!pass) {
            gateDroppedRef.current += 1;
            console.log('[VAD] Utterance vom Speaker-Gate verworfen');
            return;
          }
        }
        const blob = buildUtteranceBlob(audio, utils.encodeWAV); const cont = activeContinuationRef.current; activeContinuationRef.current = false; console.log(`[VAD] Speech end -> utterance ${estimateWavDurationSeconds(blob.size).toFixed(2)}s, ${blob.size} bytes${cont ? ' (continuation)' : ''}`); onUtterance(blob, cont); },
      onVADMisfire: () => { if (isPausedRef.current) return; setIsSpeaking(false); isSpeechActiveRef.current = false; speechFramesRef.current = []; preSpeechFramesRef.current = []; speechStartTimeRef.current = 0; samplesAlreadySentRef.current = 0; resetGateState(); console.warn('[VAD] Misfire - discarded'); },
      onFrameProcessed: (_probs: any, frame: Float32Array) => { if (isPausedRef.current) return; recDbgFrameCount++; { const now = Date.now(); if (now - recDbgLastFrameLog > 2000) { recDbgLastFrameLog = now; recDbg(`frames laufen, gesamt=${recDbgFrameCount}`); } } const frameCopy = new Float32Array(frame); preSpeechFramesRef.current.push(frameCopy); if (preSpeechFramesRef.current.length > PRE_SPEECH_PAD_FRAMES) { preSpeechFramesRef.current.shift(); } if (isSpeechActiveRef.current && speechStartTimeRef.current > 0) { speechFramesRef.current.push(frameCopy); } if (gateEnabledRef.current && isSpeechActiveRef.current && !gateEvaluatedRef.current) { gateFramesRef.current.push(frameCopy); if (gateFramesRef.current.length * frameCopy.length >= Math.round(GATE_WINDOW_SECONDS * frameSampleRateRef.current)) evaluateGate(); } let sumSquares = 0; for (let i = 0; i < frame.length; i++) { sumSquares += frame[i] * frame[i]; } const rms = Math.sqrt(sumSquares / frame.length); if (rms > signalPeakRef.current) signalPeakRef.current = rms; if (onAudioLevel) { onAudioLevel(Math.min(100, rms * 320)); } },
    });

    vadRef.current = vad;
    if (sessionIdRef.current !== sessionId) { await vad.destroy(); vadRef.current = null; return; }

    try {
      const audioCtx = (vad as any)._audioContext as AudioContext | undefined;
      const source = (vad as any)._mediaStreamAudioSourceNode as MediaStreamAudioSourceNode | undefined;
      if (audioCtx && source) { const analyser = audioCtx.createAnalyser(); analyser.fftSize = 256; source.connect(analyser); analyserRef.current = analyser; }
    } catch { /* non-critical */ }

    let startAttempts = 0;
    while (startAttempts < 3) { try { await vad.start(); break; } catch (err) { startAttempts++; if (startAttempts >= 3) throw err; await new Promise(r => setTimeout(r, 400)); } }
    if (sessionIdRef.current !== sessionId) { await vad.destroy(); vadRef.current = null; return; }

    // vad-web erzeugt seinen AudioContext erst in vad.start() (oben) und ruft
    // NIE resume() auf. Ausserhalb einer Nutzer-Geste (prewarm laeuft im
    // setTimeout) startet der Context suspendiert – dann fliessen keine Frames,
    // der Pegel bleibt auf 0 und der Pre-Roll laeuft in den Timeout. Innerhalb
    // einer Geste (Record-Klick/F9) weckt resume() ihn zuverlaessig auf.
    await resumeVadAudioContext(vad);
    // Die Frames kommen mit der Sample-Rate des AudioContexts an (ueblich
    // 48 kHz), das Modell erwartet 16 kHz. Rate hier abgreifen, statt zu
    // raten – ein Nutzer mit 44.1-kHz-Interface haette sonst ein Gate, das
    // systematisch falsch spaekt.
    { const ctxRate = (vad as any)?._audioContext?.sampleRate;
      if (typeof ctxRate === 'number' && ctxRate > 0) frameSampleRateRef.current = ctxRate; }
    recDbg('doFirstStart: nach vad.start()+resume', {
      ctxState: (vad as any)?._audioContext?.state ?? 'kein ctx',
      processorType: (vad as any)?._audioProcessorAdapterType ?? '?',
      listening: (vad as any)?.listening,
      init: (vad as any)?.initializationState,
    });

    // Pre-Roll (wartet bis Buffer mit echtem Audio gefüllt)
    isPausedRef.current = false;
    { const deadline = Date.now() + 3000; while (preSpeechFramesRef.current.length < PRE_SPEECH_PAD_FRAMES) { if (Date.now() > deadline) { console.warn(`[VAD] Pre-roll timeout – ${preSpeechFramesRef.current.length}/${PRE_SPEECH_PAD_FRAMES} frames`); break; } await new Promise(r => setTimeout(r, 50)); } console.log(`[VAD] First-start pre-roll done: ${preSpeechFramesRef.current.length} frames`); }

    await onReady();
  }, [getMicStream, ensureWarmStream, onSpeechStart, onAudioLevel]);

  // ── Frame-Watchdog: erkennt einen haengengebliebenen AudioContext ──────
  // Manche Browser resumen den AudioContext nur zuverlaessig, wenn resume()
  // synchron im Call-Stack der Nutzer-Geste laeuft (Firefox/Safari sind hier
  // strenger als Chrome). Da start() mehrere awaits durchlaeuft, bevor
  // resumeVadAudioContext() greift, kann der Context in seltenen Faellen
  // suspendiert bleiben: der Record-Knopf zeigt "aktiv", aber onFrameProcessed
  // feuert nie (Stille, Pegel bleibt 0, keine Erkennung) – genau das Symptom
  // "Record an, Mikro empfaengt nichts" nach einem Reload.
  //
  // WICHTIG: Es gibt zwei Auspraegungen. Entweder kommen GAR KEINE Frames
  // (Context suspendiert) ODER es kommen Frames, die aber ausschliesslich
  // Stille enthalten (Peak exakt 0). Letzteres war bisher unentdeckt: der
  // Watchdog stieg beim ersten Frame-Zaehler-Sprung aus ("Frames kommen an"),
  // obwohl der erfasste Stream stumm war – genau das gemeldete Verhalten
  // "Record aktiv, aber kein Pegel und keine Erkennung". Reine Nutzerstille
  // ist dagegen NICHT Peak 0, weil AutoGainControl ein Grundrauschen anhebt.
  // Dieser Watchdog prueft daher Frames UND Signal, versucht einen erneuten
  // Resume und baut die Pipeline im Notfall einmalig komplett neu auf, statt
  // den Nutzer stumm ins Leere diktieren zu lassen.
  const WATCHDOG_DELAY_MS = 1600;
  const WATCHDOG_RETRY_DELAY_MS = 500;
  const armFrameWatchdog = useCallback(() => {
    const sessionId = sessionIdRef.current;
    const framesAtArm = recDbgFrameCount;
    signalPeakRef.current = 0;
    const audioOk = () => recDbgFrameCount > framesAtArm && signalPeakRef.current > 1e-6;
    setTimeout(async () => {
      if (sessionIdRef.current !== sessionId || isPausedRef.current) return;
      if (audioOk()) return; // Frames MIT Signal kommen an – alles gut

      const framesArrived = recDbgFrameCount > framesAtArm;
      console.warn(`[VAD] Watchdog: ${framesArrived ? 'nur Stille (kein Signal) seit Start' : 'keine Audio-Frames seit Start'} – versuche erneuten Resume`);
      recDbg(framesArrived ? 'watchdog: nur Stille, Resume-Versuch' : 'watchdog: keine Frames, Resume-Versuch');
      try { await resumeMicContext(); } catch { /* ignore */ }
      try { await resumeVadAudioContext(vadRef.current); } catch { /* ignore */ }

      await new Promise(r => setTimeout(r, WATCHDOG_RETRY_DELAY_MS));
      if (sessionIdRef.current !== sessionId || isPausedRef.current) return;
      if (audioOk()) return;

      if (watchdogRebuildAttemptedRef.current) {
        console.warn('[VAD] Watchdog: weiterhin kein Signal, Rebuild bereits versucht – gebe auf');
        return;
      }
      watchdogRebuildAttemptedRef.current = true;

      console.warn('[VAD] Watchdog: Resume ohne Wirkung – baue Aufnahme-Pipeline neu auf');
      recDbg('watchdog: Rebuild');
      isPausedRef.current = true;
      const stale = vadRef.current;
      vadRef.current = null;
      firstStartDoneRef.current = false;
      if (stale) {
        await Promise.race([stale.destroy(), new Promise<void>(r => setTimeout(r, 2000))]).catch(() => { /* ignore */ });
      }
      const staleStream = warmStreamRef.current;
      if (staleStream) { staleStream.getTracks().forEach(t => t.stop()); warmStreamRef.current = null; }
      warmStreamBoostedRef.current = false;
      signalPeakRef.current = 0;
      if (sessionIdRef.current !== sessionId) return; // waehrenddessen gestoppt

      try {
        await doFirstStart(async () => {
          isPausedRef.current = false;
          setIsListening(true);
          armFrameWatchdog();
        });
      } catch (err: any) {
        console.error('[VAD] Watchdog-Rebuild fehlgeschlagen:', err?.message || err);
      }
    }, WATCHDOG_DELAY_MS);
  }, [doFirstStart, resumeMicContext]);

  // ── prewarm: Hintergrund-Setup, dann sofort pausieren ─────────
  const prewarm = useCallback(async () => {
    if (firstStartDoneRef.current) return;
    // Bereits ein Prewarm am Laufen (oder fertig)? Dann nicht doppelt aufbauen.
    if (prewarmPromiseRef.current) { await prewarmPromiseRef.current; return; }
    console.log('[VAD] prewarm starting (background)...');
    const run = doFirstStart(async () => {
      const v = vadRef.current;
      if (v) {
        prewarmedVadRef.current = v;
        isPausedRef.current = true;
        await Promise.race([v.pause(), new Promise<void>((_, reject) => setTimeout(() => reject(new Error('prewarm pause timeout')), 3000))]).catch(err => { console.warn('[VAD] prewarm pause error:', err?.message || err); });
        vadRef.current = null;
        console.log('[VAD] prewarm complete – paused, ready for first start()');
      }
    });
    prewarmPromiseRef.current = run;
    await run;
    setIsWarmingUp(false);
  }, [doFirstStart]);

  // ── start() ────────────────────────────────────────────────────
  const start = useCallback(async () => {
    watchdogRebuildAttemptedRef.current = false;
    if (stopPromiseRef.current) {
      await Promise.race([stopPromiseRef.current, new Promise<void>((_, reject) => setTimeout(() => reject(new Error('Destroy-Timeout')), 5000))]).catch(() => { stopPromiseRef.current = null; });
    }

    // Laeuft gerade der Hintergrund-Prewarm? Dann darauf warten, statt an ihm
    // vorbeizulaufen. Ein frueher Record-Druck (Klick/F9, waehrend prewarm noch
    // Modell/MicVAD/Pre-Roll aufbaut) wuerde sonst ein zweites doFirstStart
    // anstossen -> zwei parallele MicVAD-Pipelines -> die erste Aufnahme bleibt
    // stumm. Nach dem Abwarten ist prewarmedVadRef gesetzt und der Resume-Pfad
    // unten uebernimmt.
    if (prewarmPromiseRef.current) {
      await prewarmPromiseRef.current.catch(() => { /* Prewarm-Fehler: start() faellt unten auf den kompletten Aufbau zurueck */ });
    }

    // prewarm hat schon aufgebaut → nur Resume
    if (prewarmedVadRef.current) {
      recDbg('start(): Resume-Pfad (prewarmed)');
      vadRef.current = prewarmedVadRef.current;
      prewarmedVadRef.current = null;
      isPausedRef.current = false;
      // Der prewarm lief ohne Nutzer-Geste → der vad-web AudioContext kann
      // noch suspendiert sein. Hier (innerhalb Klick/F9) zuverlaessig aufwecken,
      // bevor Frames durch die Kette muessen.
      await resumeVadAudioContext(vadRef.current);
      try { await vadRef.current!.start(); } catch (err: any) { console.error('[VAD] resume (prewarmed) failed:', err?.message || err); firstStartDoneRef.current = false; vadRef.current = null; return start(); }
      await resumeVadAudioContext(vadRef.current);
      await new Promise(r => setTimeout(r, 50));
      recDbg('start(): Resume (prewarmed) fertig', {
        ctxState: (vadRef.current as any)?._audioContext?.state ?? 'kein ctx',
        listening: (vadRef.current as any)?.listening,
        init: (vadRef.current as any)?.initializationState,
      });
      setIsListening(true);
      armFrameWatchdog();
      return;
    }

    // Erster Start ohne prewarm → kompletter Durchlauf
    if (!firstStartDoneRef.current) { recDbg('start(): kompletter Aufbau (kein Prewarm vorhanden)'); await doFirstStart(async () => { setIsListening(true); armFrameWatchdog(); }); return; }

    // Folge-Aufruf (nach stop) → Resume
    const currentVad = vadRef.current;
    if (!currentVad) { firstStartDoneRef.current = false; return start(); }
    isPausedRef.current = false;
    try { await currentVad.start(); } catch (err: any) { console.error('[VAD] resume failed:', err?.message || err); firstStartDoneRef.current = false; vadRef.current = null; return start(); }
    await resumeVadAudioContext(currentVad);
    await new Promise(r => setTimeout(r, 50));
    recDbg('start(): Resume (Folge) fertig', {
      ctxState: (currentVad as any)?._audioContext?.state ?? 'kein ctx',
      listening: (currentVad as any)?.listening,
      init: (currentVad as any)?.initializationState,
    });
    setIsListening(true);
    armFrameWatchdog();
  }, [doFirstStart, getMicStream, armFrameWatchdog]);

  // ── stop() ─────────────────────────────────────────────────────
  const stop = useCallback(() => {
    recDbg('stop(): aufgerufen', { framesGesamt: recDbgFrameCount });
    // VAD-Callbacks sofort stummschalten, damit keine neuen Frames mehr
    // gesammelt werden. Die bereits gesammelten werden im Stop-Flush unten
    // noch als Utterance gesendet.
    isPausedRef.current = true;
    sessionIdRef.current += 1;

    // Letzte gesammelte Frames als Utterance senden
    // Stop-Flush am Ende eines Diktats. Steht das Gate auf "fremd",
    // faellt der Nachlauf weg. Noch steht keine Entscheidung an (zu kurzes
    // Stueck), wird durchgelassen – ein verschluckter Anhang ist teurer als
    // ein Kollege im Nachsatz.
    const gateBlocksStopFlush = gateEnabledRef.current && gateVerdictRef.current === false;
    if (isSpeechActiveRef.current && speechFramesRef.current.length > 0 && utilsRef.current && !gateBlocksStopFlush) {
      const frames = speechFramesRef.current;
      const totalLength = frames.reduce((sum, f) => sum + f.length, 0);
      if (totalLength > 1600) {
        const combined = new Float32Array(totalLength);
        let offset = 0;
        for (const frame of frames) { combined.set(frame, offset); offset += frame.length; }
        const blob = buildUtteranceBlob(combined, utilsRef.current.encodeWAV);
        console.log(`[VAD] Stop flush -> utterance ${estimateWavDurationSeconds(blob.size).toFixed(2)}s, ${blob.size} bytes`);
        onUtterance(blob, false);
        // Der Flush hat den Satz mitten im Sprechen beendet. Merken, damit ein
        // nahtlos fortgesetzter Satz beim naechsten Start als Fortsetzung (ohne
        // neuen Punkt / Großbuchstaben) behandelt wird.
        stopFlushAtRef.current = Date.now();
        pendingContinuationRef.current = true;
      }
    }
    speechFramesRef.current = [];
    preSpeechFramesRef.current = [];
    speechStartTimeRef.current = 0;
    isSpeechActiveRef.current = false;
    setIsListening(false);
    setIsSpeaking(false);
    samplesAlreadySentRef.current = 0;
    resetGateState();

    // Nur pausieren – Stream + MicVAD bleiben am Leben für schnelles Resume
    const currentVad = vadRef.current;
    const pausePromise = (async () => {
      if (currentVad) {
        await Promise.race([
          currentVad.pause(),
          new Promise<void>((_, reject) => setTimeout(() => reject(new Error('VAD pause timeout')), 3000)),
        ]).catch(err => { console.warn('[VAD] pause error:', err?.message || err); });
      }
    })().finally(() => { stopPromiseRef.current = null; });

    stopPromiseRef.current = pausePromise;
    return pausePromise;
  }, [onUtterance]);

  const destroy = useCallback(async () => {
    sessionIdRef.current += 1;
    const currentVad = vadRef.current || prewarmedVadRef.current;
    vadRef.current = null;
    prewarmedVadRef.current = null;
    firstStartDoneRef.current = false;
    // Prewarm-Zustand zuruecksetzen, damit ein spaeteres prewarm()/start()
    // (nach Reset) nicht an einem bereits erledigten alten Promise haengt.
    prewarmPromiseRef.current = null;
    if (currentVad) {
      await Promise.race([
        currentVad.destroy(),
        new Promise<void>((_, reject) => setTimeout(() => reject(new Error('VAD destroy timeout')), 3000)),
      ]).catch(err => { console.warn('[VAD] destroy error:', err?.message || err); });
    }
    analyserRef.current = null;
    speechFramesRef.current = [];
    preSpeechFramesRef.current = [];
    // Persistenten Warm-Stream endgueltig freigeben (nur bei echtem Cleanup,
    // nicht beim blosen stop()/pause – dort bleibt er bewusst am Leben).
    if (warmStreamRef.current) {
      warmStreamRef.current.getTracks().forEach(t => t.stop());
      warmStreamRef.current = null;
    }
    warmStreamBoostedRef.current = false;
    setIsListening(false);
    setIsSpeaking(false);
    setIsWarmingUp(false);
  }, []);

  // Cleanup bei Unmount
  useEffect(() => {
    return () => { destroy(); };
  }, [destroy]);

  return { isListening, isSpeaking, isWarmingUp, start, stop, prewarm, destroy, gateDropped: gateDroppedRef };
}
