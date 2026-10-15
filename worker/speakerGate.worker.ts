/**
 * Worker für das Speaker-Gate.
 *
 * Auslagerung in einen Worker ist zwingend, kein Komfort: die Inferenz braucht
 * bei 2 s Fenster rund 400 ms CPU. Laeuft das im Hauptthread, faehrt waehrend
 * davon der VAD-Frame-Callback ueber die Wette, und genau die Frames, die ueber
 * den Sprachstart entscheiden, gehen verloren.
 *
 * Das Modell wird NIE eingebunden, sondern zur Laufzeit geholt und in der
 * Cache API abgelegt. 6,7 MB im Repo waeren ein Dauerballast, und der Download
 * betrifft nur die wenigen Nutzer, die das Gate ueberhaupt einschalten.
 *
 * WICHTIG – Fail-open: Alle Fehlerwege muenden in `{ ok: true }`. Ein
 * verschlucktes echtes Diktat ist fuer den Nutzer schlechter als ein
 * transkribierter Kollege. Ein Gate, das bei Netzwerkproblemen die Aufnahme
 * lahmlegt, ist kein Gate, sondern eine Ausfallquelle.
 */

/// <reference lib="webworker" />
import { computeFbank, buildMelFilterBank, buildHammingWindow, l2Normalize } from '../lib/speakerFbank';

const SAMPLE_RATE = 16000;
const FRAME_LENGTH_SAMPLES = 400;
const CACHE_NAME = 'schreibdienst-speaker-model-v1';
const CACHE_KEY = 'model_int8.onnx';

/**
 * Threads auf 1 beschraenken.
 *
 * Ohne COOP/COEP steht crossOriginIsolated nicht zur Verfuegung, und ort faellt
 * dann ohnehin auf 1 Thread. Explizit zu setzen verhindert, dass sich das
 * Verhalten je nach Header-Konfiguration des Servers unbemerkt aendert.
 */
const NUM_THREADS = 1;

const melFilterBank = buildMelFilterBank();
const window = buildHammingWindow(FRAME_LENGTH_SAMPLES);

let ortPromise: Promise<any> | null = null;
let sessionPromise: Promise<any> | null = null;
let inputName: string | null = null;

async function loadOrt(): Promise<any> {
  if (!ortPromise) {
    // 'onnxruntime-web/wasm' statt 'onnxruntime-web': der Haupt-Export ist
    // ein Bundle, das neben dem Silero-Weg auch den Node-Pfad und den
    // jsep-Loader mit sich zieht. Letzterer landet als .mjs im Media-Ordner
    // und scheitert dort am Terser, weil er import/export in einer Datei mit
    // .mjs-Endung, aber ohne Module-Kontext erwartet. Der /wasm-Zweig enthaelt
    // genau den Loader, den wir fuer CPU-Inferenz brauchen.
    ortPromise = import('onnxruntime-web/wasm').then((ort) => {
      const wasm = (ort as any).env?.wasm;
      if (wasm) {
        // dieselben Assets, die vad-web schon fuer Silero nutzt
        wasm.wasmPaths = (self as any).location?.origin ? '/' : wasm.wasmPaths;
        wasm.numThreads = NUM_THREADS;
      }
      return ort;
    });
  }
  return ortPromise;
}

/**
 * Holt das Modell, moeglichst aus dem Cache.
 *
 * Bewusst NICHT `fetch(url, {cache:'force-cache'})`: der Browser-Cache ist an
 * die HTTP-Header von huggingface.co gebunden und kann bei einer anderen Seite
 * leer sein. Die Cache API ist domänengebunden und damit zuverlaessig.
 */
async function fetchModel(): Promise<ArrayBuffer> {
  const url = (self as any).SPEAKER_MODEL_URL ||
    'https://huggingface.co/onnx-community/wespeaker-voxceleb-resnet34-LM/resolve/main/onnx/model_int8.onnx';
  try {
    const cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(new Request(CACHE_KEY));
    if (hit) return hit.arrayBuffer();
  } catch {
    // Cache API nicht verfuegbar (z.B. nicht sicherer Kontext) – direkt laden.
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Modell-Download fehlgeschlagen: HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(new Request(CACHE_KEY), new Response(buf));
  } catch {
    // Cache-Voll oder kein Zugriff: egal, das Modell ist ja schon da.
  }
  return buf;
}

async function getSession(): Promise<any> {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const ort = await loadOrt();
      const bytes = await fetchModel();
      const session = await ort.InferenceSession.create(bytes, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
      inputName = session.inputNames[0];
      return session;
    })().catch((err) => {
      // Session kappt dauerhaft, wenn der Fehler stehen bleibt. Zuruecksetzen,
      // damit der naechste Versuch neu anfangen kann.
      sessionPromise = null;
      throw err;
    });
  }
  return sessionPromise;
}

/**
 * Einbettung eines Audioausschnitts.
 *
 * Das Modell erwartet vorgeformte Log-Mel-Koeffizienten, keine Rohsamples. Wer
 * hier Rohsamples reinschickt, bekommt keine Fehlermeldung, sondern nur
 * unbrauchbare Vektoren.
 */
async function embed(samples: Float32Array): Promise<Float32Array> {
  const session = await getSession();
  const ort = await loadOrt();
  const fbank = computeFbank(samples, melFilterBank, window);
  const nFrames = Math.floor(fbank.length / 80);
  const data = new Float32Array(fbank.length);
  data.set(fbank);
  const tensor = new ort.Tensor('float32', data, [1, nFrames, 80]);
  const out = await session.run({ [inputName!]: tensor });
  const result = out[session.outputNames[0]];
  const flat = result.data as Float32Array;
  // [B, T, 256] oder [B, 256]; beides sauber auflosen
  const dim = flat.length >= 256 ? 256 : flat.length;
  const vec = new Float32Array(dim);
  for (let i = 0; i < dim; i++) vec[i] = flat[flat.length - dim + i];
  return l2Normalize(vec);
}

self.onmessage = async (ev: MessageEvent) => {
  const msg = ev.data as {
    type?: string;
    id?: number;
    samples?: Float32Array;
    profile?: number[];
  };
  if (msg.type === 'enroll') {
    // Einlernpfad: hier WILL der Nutzer einen echten Fehler sehen, wenn das
    // Modell nicht laedt – ein verschleierter Fehler fuehrt zu einem Profil,
    // das nur so tut, als sei es eins.
    try {
      const vec = await embed(msg.samples || new Float32Array(0));
      (self as any).postMessage({ id: msg.id, ok: true, embedding: Array.from(vec) });
    } catch (err: any) {
      (self as any).postMessage({ id: msg.id, ok: false, error: String(err?.message || err) });
    }
    return;
  }
  if (msg.type !== 'score') return;
  try {
    if (!msg.samples || msg.samples.length === 0) {
      (self as any).postMessage({ id: msg.id, ok: true, score: 1 });
      return;
    }
    const vec = await embed(msg.samples);
    const profile = msg.profile && msg.profile.length > 0
      ? Float32Array.from(msg.profile)
      : null;
    if (!profile || profile.length !== vec.length) {
      (self as any).postMessage({ id: msg.id, ok: true, score: 1 });
      return;
    }
    let dot = 0;
    for (let i = 0; i < vec.length; i++) dot += vec[i] * profile[i];
    (self as any).postMessage({ id: msg.id, ok: true, score: dot });
  } catch (err: any) {
    // Fail-open, s. Dateikopf.
    console.warn('[SpeakerGate] Fehler, Passage wird durchgelassen:', err?.message || err);
    (self as any).postMessage({ id: msg.id, ok: true, score: 1, error: String(err?.message || err) });
  }
};
