"use client";

/**
 * Voice-Isolation: Einschaltknopf, Schwellwert und Einlernphase.
 *
 * Eingeblendet im Mikrofon-Einstellungspopover, genau dort, wo auch der
 * Raumlautstärke-Regler sitzt. Der Nutzer soll an einer Stelle entscheiden
 * koennen, ob das Programm seine Stimme von der der Kollegen trennt.
 *
 * Wichtige Randbedingungen, die den Aufbau erklaeren:
 *
 * - Standardmaessig AUS. Solange nicht eingeschaltet, wird kein Worker
 *   erzeugt, kein Modell geladen und kein Timer gestartet.
 * - Das Einlernen faengt die Aufnahme an. Wurde die Einlernstimme zugaleich
 *   transkribiert, stuende sie im Dokument – der Nutzer wuerde also fuer das
 *   Feature bestraft, das er gerade einrichtet.
 * - Die Aehnlichkeit zu jeder frueheren Einlernaufnahme wird angezeigt. Ohne
 *   diese Rueckmeldung merkt ein Nutzer erst im Buero, dass er beim dritten
 *   Mal zu leise war und das Profil nichts kann.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import MicLevelMeter from '@/components/MicLevelMeter';
import { useAuth } from '@/components/AuthProvider';
import { useMicrophone } from '@/lib/MicrophoneContext';
import {
  averageProfile,
  DEFAULT_SCORE_THRESHOLD,
  embedForEnrollment,
  GATE_SAMPLE_RATE,
  resampleTo16k,
  warmSpeakerModel,
} from '@/lib/speakerGate';
import { cosineSimilarity } from '@/lib/speakerFbank';

/** Wie lange pro Einlernaufnahme aufgenommen wird (ms). */
const RECORDING_MS = 3000;
/** Abstand zwischen den Aufnahmen – Vorlauf fuer "jetzt sprechen". */
const COUNTDOWN_MS = 800;
/** Anzahl der Aufnahmen, die zu einem Profil gemittelt werden. */
const REQUIRED_RECORDINGS = 3;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface VoiceIsolationSettings {
  enabled: boolean;
  threshold: number;
}

interface VoiceIsolationPanelProps {
  settings: VoiceIsolationSettings;
  onChange: (next: Partial<VoiceIsolationSettings>) => void;
  /** Vorhandenes Profil, oder null, wenn noch keins angelegt ist. */
  profile: { samplesUsed: number; updatedAt: string } | null;
  /** Profil loeschen. */
  onDeleteProfile: () => Promise<void>;
  /**
   * Frisch gerendertes Profil an die Seite weitergeben, damit der VAD es
   * sofort benutzen kann. Ohne diesen Pfad bliebe das Profil bis zum
   * naechsten Seiten-Reload unbekannt und der Nutzer diktiert stumm weiter.
   */
  onProfileSaved: (embedding: number[], samplesUsed: number) => void;
  /**
   * Aufnahme anhalten, damit die Einlernstimme nicht im Dokument landet.
   * Gibt zurueck, ob sie vorher aktiv war – die Rueckkehr entscheidet danach.
   */
  onPauseRecording: () => boolean;
  /**
   * War die Aufnahme vor dem Einlernen aktiv, wird sie danach wieder
   * gestartet. Sonst bleibt sie absichtlich aus – der Nutzer entscheidet
   * selbst, wann er weiter diktiert.
   */
  onResumeRecording: (wasActive: boolean) => void;
  /** Zahl der vom Gate verworfenen Passagen, damit der Nutzer sieht, dass es greift. */
  droppedCount?: number;
}

type Phase = 'idle' | 'loading-model' | 'countdown' | 'recording' | 'scoring';

export default function VoiceIsolationPanel({
  settings,
  onChange,
  profile,
  onDeleteProfile,
  onProfileSaved,
  onPauseRecording,
  onResumeRecording,
  droppedCount = 0,
}: VoiceIsolationPanelProps) {
  const { getStream, resumeMicContext } = useMicrophone();
  const { getAuthHeader, getDbTokenHeader } = useAuth();

  const [phase, setPhase] = useState<Phase>('idle');
  const [level, setLevel] = useState(0);
  const [countdown, setCountdown] = useState(0);
  const [recordings, setRecordings] = useState<number[][]>([]);
  const [scores, setScores] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Wird die Aufnahme gerade fuer das Einlernen angehalten? Gemerkt, damit sie
  // hinterher dorthin zurueckfindet, wo sie war.
  const wasRecordingRef = useRef(false);
  const abortRef = useRef(false);

  // Ein ScriptProcessor statt AudioWorklet: die Einlernphase laeuft selten,
  // kurz und nur auf Zuruf. Ein eigener Worklet dafuer waere ein zweiter
  // Satz Code fuer 3 Sekunden Audio alle paar Monate.
  const ctxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const procRef = useRef<ScriptProcessorNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Float32Array[]>([]);
  const collectingRef = useRef(false);

  const teardownCapture = useCallback(() => {
    collectingRef.current = false;
    if (procRef.current) {
      try { procRef.current.disconnect(); } catch { /* egal */ }
      procRef.current = null;
    }
    if (sourceRef.current) {
      try { sourceRef.current.disconnect(); } catch { /* egal */ }
      sourceRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    // Der AudioContext bleibt stehen – der teilt er sich mit dem
    // Mikrofon-Boost, und zerraufen wir wuerden die Boost-Kette zerstoeren.
    chunksRef.current = [];
    setLevel(0);
  }, []);

  useEffect(() => () => {
    abortRef.current = true;
    teardownCapture();
  }, [teardownCapture]);

  /**
   * Holt frischen Ton vom aktuell eingestellten Mikrofon.
   *
   * getStream() liefert bei suspendiertem AudioContext den Roh-Stream – fuer
   * die Einlernphase ist das egal, wir brauchen nur die Rohsamples, und die
   * kommen in beiden Faellen.
   */
  const setupCapture = useCallback(async (): Promise<AudioContext> => {
    const stream = await getStream();
    streamRef.current = stream;
    const Ctor = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctor) throw new Error('Web Audio ist in diesem Browser nicht verfügbar');
    const ctx: AudioContext = ctxRef.current ?? new Ctor();
    ctxRef.current = ctx;
    if (ctx.state === 'suspended') await resumeMicContext();
    const source = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    proc.onaudioprocess = (ev) => {
      if (!collectingRef.current) return;
      const data = ev.inputBuffer.getChannelData(0);
      chunksRef.current.push(new Float32Array(data));
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
      setLevel(Math.min(100, Math.sqrt(sum / data.length) * 320));
    };
    source.connect(proc);
    proc.connect(ctx.destination);
    sourceRef.current = source;
    procRef.current = proc;
    return ctx;
  }, [getStream, resumeMicContext]);

  /**
   * Einmal aufnehmen und die Samples zurueckgeben.
   *
   * Baut den Tonfaenger NICHT mehr auf – der laeuft bereits, seit die
   * Einlernphase angefangen hat. Bei je einem Source-Node pro Aufnahme
   * haette der Nutzer drei Abzweigketten auf demselben Mikrofon.
   */
  const captureOnce = useCallback(async (): Promise<{ samples: Float32Array; rate: number }> => {
    const ctx = ctxRef.current;
    if (!ctx) throw new Error('Der Tonfaenger wurde unerwartet geschlossen.');
    chunksRef.current = [];
    collectingRef.current = true;
    await sleep(RECORDING_MS);
    collectingRef.current = false;
    const total = chunksRef.current.reduce((n, c) => n + c.length, 0);
    const merged = new Float32Array(total);
    let off = 0;
    for (const c of chunksRef.current) { merged.set(c, off); off += c.length; }
    return { samples: merged, rate: ctx.sampleRate };
  }, []);

  /**
   * Abbruch oder Fehlschlag: Einlernphase verlassen und die Aufnahme
   * zurueckbringen, die der Nutzer vorher laufen hatte.
   */
  const returnToIdle = useCallback(() => {
    teardownCapture();
    setPhase('idle');
    onResumeRecording(wasRecordingRef.current);
  }, [teardownCapture, onResumeRecording]);

  /**
   * Profil aus allen Einlern-Aufnahmen bauen und ablegen.
   *
   * Steht in dieser Reihenfolge, damit die Abhaengigkeiten untereinander von
   * oben nach oben zeigen: jeder Callback referenziert nur frueher Definiertes.
   * Umgekehrt wurde ein Callback mit leerer Abhaengliste eingefroren, und der
   * naehmsste Fehler war, dass nach einem Mikrofonwechsel weiter das alte
   * Geraet aufgenommen haette.
   */
  const finishEnrollment = useCallback(
    async (vectors: number[][]) => {
      const embedding = averageProfile(vectors);
      if (embedding.length === 0) {
        setError('Es konnten keine verwertbaren Werte erzeugt werden.');
        returnToIdle();
        return;
      }
      try {
        const res = await fetch('/api/voiceprint', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: getAuthHeader(),
            ...getDbTokenHeader(),
          },
          body: JSON.stringify({ embedding, samplesUsed: vectors.length }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data?.error || `Server antwortete mit ${res.status}`);
        }
        teardownCapture();
        setPhase('idle');
        // Profil steht jetzt. Beides weitergeben: erst das Profil, damit die
        // Seite es dem Gate geben kann, dann der Schalter an.
        onProfileSaved(embedding, vectors.length);
        onChange({ enabled: true });
        onResumeRecording(wasRecordingRef.current);
      } catch (err: any) {
        setError(`Profil konnte nicht gespeichert werden: ${err?.message || err}`);
        returnToIdle();
      }
    },
    [onChange, returnToIdle, getAuthHeader, getDbTokenHeader, onProfileSaved, teardownCapture, onResumeRecording]
  );

  /**
   * Die drei Einlernaufnahmen hintereinander.
   *
   * Laesst den Tonfaenger durchlaufen, bis die Phase vorbei ist. Der fruehere
   * Aufbau brach nach jeder Aufnahme zu `idle` zurueck – der Nutzer haette
   * also dreimal haette klicken muessen, um auf ein Profil zu kommen, und
   * nach der ersten Aufnahme einfach nur zusehen koennen.
   */
  const runEnrollment = useCallback(async () => {
    const vectors: number[][] = [];
    try {
      for (let attempt = 0; attempt < REQUIRED_RECORDINGS; attempt++) {
        if (abortRef.current) return;
        setPhase('countdown');
        for (let c = 3; c > 0; c--) {
          setCountdown(c);
          await sleep(COUNTDOWN_MS);
          if (abortRef.current) return;
        }
        setCountdown(0);
        setPhase('recording');
        const { samples, rate } = await captureOnce();
        if (abortRef.current) return;
        setPhase('scoring');
        const res = await embedForEnrollment(resampleTo16k(samples, rate));
        if (abortRef.current) return;
        if (!res.ok || !res.embedding) {
          setError(res.error || 'Die Aufnahme konnte nicht ausgewertet werden.');
          returnToIdle();
          return;
        }
        vectors.push(res.embedding);
        setRecordings(vectors.map((v) => [...v]));
        // Aehnlichkeit zum bisherigen Mittelwert: ab der zweiten Aufnahme
        // sichtbar, damit ein zu leiser Versuch nicht erst spaeter auffaellt.
        if (vectors.length > 1) {
          const sim = cosineSimilarity(
            new Float32Array(res.embedding),
            new Float32Array(averageProfile(vectors.slice(0, -1)))
          );
          setScores((prev) => [...prev, sim]);
        }
      }
      await finishEnrollment(vectors);
    } catch (err: any) {
      setError(err?.message || 'Aufnahme fehlgeschlagen. Bitte Mikrofon-Zugriff erlauben.');
      returnToIdle();
    }
  }, [captureOnce, returnToIdle, finishEnrollment]);

  const startEnrollment = useCallback(async () => {
    if (phase !== 'idle') return;
    setError(null);
    setConfirmDelete(false);
    abortRef.current = false;
    // Aufnahme anhalten, damit die Einlernprobe nicht im Dokument landet.
    wasRecordingRef.current = onPauseRecording();
    setPhase('loading-model');
    try {
      const ready = await warmSpeakerModel();
      if (abortRef.current) return;
      if (!ready) {
        setError('Das Stimmmodell konnte nicht geladen werden. Bitte Netzwerk prüfen und erneut starten.');
        returnToIdle();
        return;
      }
      // Tonfaenger einmalig, vor der ersten Aufnahme. Haelt bis die Phase
      // vorbei ist – die drei Aufnahmen teilen sich ihn.
      await setupCapture();
      if (abortRef.current) return;
      setRecordings([]);
      setScores([]);
      await runEnrollment();
    } catch (err: any) {
      setError(err?.message || 'Aufnahme fehlgeschlagen. Bitte Mikrofon-Zugriff erlauben.');
      returnToIdle();
    }
  }, [phase, onPauseRecording, returnToIdle, setupCapture, runEnrollment]);

  const cancel = useCallback(() => {
    abortRef.current = true;
    teardownCapture();
    setPhase('idle');
    setRecordings([]);
    setScores([]);
    onResumeRecording(wasRecordingRef.current);
  }, [teardownCapture, onResumeRecording]);

  const handleDelete = useCallback(async () => {
    await onDeleteProfile();
    setConfirmDelete(false);
    onChange({ enabled: false });
  }, [onDeleteProfile, onChange]);

  const running = phase === 'countdown' || phase === 'recording';
  const minScore = scores.length > 0 ? Math.min(...scores) : null;

  return (
    <div className="border-t border-gray-200 pt-3 dark:border-gray-700">
      <div className="mb-1 flex items-center justify-between">
        <span
          className="text-xs text-gray-700 dark:text-gray-300"
          title="Erkennt die eigene Stimme und verwirft Passagen, die nach einer anderen Stimme klingen. Laeuft komplett lokal im Browser."
        >
          🎙️ Voice-Isolation
        </span>
        <button
          type="button"
          // Ohne Profil bringt "An" nichts – das Gate laesst dann alles durch,
          // der Schalter waere eine Attrappe. Stattdessen faengt hier direkt
          // die Einlernphase an, damit "An" nicht erst umstaendlich erklaert
          // werden muss, bevor es etwas tut.
          onClick={() => {
            if (!settings.enabled && !profile) {
              void startEnrollment();
              return;
            }
            onChange({ enabled: !settings.enabled });
          }}
          className={`inline-flex h-6 items-center rounded px-2 text-[10px] font-medium transition-colors ${
            settings.enabled
              ? 'bg-green-600 text-white'
              : 'bg-gray-200 text-gray-600 hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
          }`}
          aria-pressed={settings.enabled}
        >
          {settings.enabled ? 'An' : 'Aus'}
        </button>
      </div>

      <p className="mb-2 text-[10px] leading-snug text-gray-500 dark:text-gray-400">
        {profile
          ? `Profil vorhanden (${profile.samplesUsed} Aufnahmen).`
          : 'Noch kein Stimmprofil. Einmal einlernen, dann filtert das Programm fremde Stimmen.'}
        {settings.enabled && droppedCount > 0 && (
          <span className="text-amber-600 dark:text-amber-400"> {droppedCount} Passage(n) verworfen.</span>
        )}
      </p>

      {settings.enabled && (
        <div className="mb-2">
          <div className="mb-1 flex items-center justify-between text-[10px] text-gray-500 dark:text-gray-400">
            <span title="Hoehere Werte lassen mehr Passagen durch, ueben aber eher fremde Stimmen durch.">
              Empfindlichkeit
            </span>
            <span className="tabular-nums">{settings.threshold.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min="0.25"
            max="0.55"
            step="0.01"
            value={settings.threshold}
            onChange={(e) => onChange({ threshold: parseFloat(e.target.value) })}
            className="h-1 w-full cursor-pointer accent-blue-600"
          />
        </div>
      )}

      {phase === 'idle' && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={startEnrollment}
            disabled={running}
            className="inline-flex h-7 flex-1 items-center justify-center rounded-md bg-blue-600 px-2 text-[11px] font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
          >
            {profile ? 'Erneut einlernen' : 'Stimme einlernen'}
          </button>
          {profile &&
            (confirmDelete ? (
              <button
                type="button"
                onClick={handleDelete}
                className="inline-flex h-7 items-center rounded-md bg-red-600 px-2 text-[10px] font-medium text-white hover:bg-red-700"
              >
                endgültig löschen
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex h-7 items-center rounded-md border border-gray-200 px-2 text-[10px] text-gray-500 hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800"
              >
                löschen
              </button>
            ))}
        </div>
      )}

      {phase === 'loading-model' && (
        <p className="py-1 text-[11px] text-gray-500 dark:text-gray-400">
          Stimmmodell wird geladen…
        </p>
      )}

      {(phase === 'countdown' || phase === 'recording' || phase === 'scoring') && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px] text-gray-600 dark:text-gray-300">
            <span>
              {phase === 'countdown' && `Aufnahme ${recordings.length + 1}/${REQUIRED_RECORDINGS} in ${countdown}…`}
              {phase === 'recording' && `Aufnahme ${recordings.length + 1}/${REQUIRED_RECORDINGS} – normal sprechen`}
              {phase === 'scoring' && 'Wird ausgewertet…'}
            </span>
            <button
              type="button"
              onClick={cancel}
              className="rounded px-1.5 py-0.5 text-[10px] text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              abbrechen
            </button>
          </div>
          <MicLevelMeter level={level} active={phase === 'recording'} segments={12} compact />
          {scores.length > 0 && (
            <p className="text-[10px] text-gray-500 dark:text-gray-400">
              Wiedererkennung bisher:{' '}
              {scores.map((s, i) => (
                <span key={i} className={s < 0.3 ? 'text-amber-600 dark:text-amber-400' : 'text-green-600 dark:text-green-400'}>
                  {s.toFixed(2)}
                  {i < scores.length - 1 ? ' · ' : ''}
                </span>
              ))}
              {minScore !== null && minScore < 0.3 && (
                <span className="block text-amber-600 dark:text-amber-400">
                  Eine Aufnahme weicht deutlich ab – am besten alle drei am selben Ort mit gleicher Lautstärke aufnehmen.
                </span>
              )}
            </p>
          )}
        </div>
      )}

      {error && (
        <p className="mt-2 rounded-md bg-red-50 px-2 py-1 text-[10px] text-red-700 dark:bg-red-900/30 dark:text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

