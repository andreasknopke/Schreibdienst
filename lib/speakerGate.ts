"use client";
/**
 * Clientseitiger Zugang zum Speaker-Gate.
 *
 * Kapselt Worker-Lebenszyklus, Modell-Download und Profil. Wichtigste Zusage:
 * Solange das Gate AUS ist, passiert hier nichts – kein Worker, kein Download,
 * kein Timer. Die Anforderung war ausdruecklich, im Produktivbetrieb keine
 * Performance-Aenderung zu sehen, und ein Worker, der nur "aus" ausruft, ist
 * eine Performance-Aenderung.
 */

/** Einbettungsdimension des Modells (ResNet34-LM). */
export const EMBEDDING_DIM = 256;

/**
 * Schwellwert fuer die Aehnlichkeit.
 *
 * Kalibriert an echtem Mehrsprecher-Material (VoxCeleb test, 3 Sprecher,
 * je 3 Einlern-Aufnahmen, 2 s Fenster): eigene Passagen mittl. 0.59,
 * fremde mittl. 0.09, groester fremder Wert 0.32. 0.33 liegt knapp oberhalb
 * aller beobachteten Fremdlaute und unterhalb aller eigenen.
 *
 * Der Wert haelt die eigene Stimme NICHT an einem Massstab fest, den sie im
 * Buero nicht einhalten kann – er ist so gesetzt, dass ein echter Fehler
 * (Diktat verschluckt) moeglichst selten ist.
 */
export const DEFAULT_SCORE_THRESHOLD = 0.33;

/** Wie viel Audio fuer die Entscheidung ausgewertet wird. */
export const GATE_WINDOW_SECONDS = 2.0;

/** Zielabspielrate des Modells. */
export const GATE_SAMPLE_RATE = 16000;

let workerPromise: Promise<Worker> | null = null;
let pendingId = 0;
const pending = new Map<number, { resolve: (r: GateResult) => void }>();

export interface GateResult {
  ok: boolean;
  score: number;
  error?: string;
}

function getWorker(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = new Promise<Worker>((resolve, reject) => {
      try {
        const w = new Worker(new URL('../worker/speakerGate.worker', import.meta.url), {
          type: 'module',
        });
        w.onerror = (ev) => {
          // Ein kaputter Worker darf nicht dauerhaft als "verfuegbar" gelten.
          workerPromise = null;
          console.warn('[SpeakerGate] Worker-Fehler:', ev?.message);
        };
        w.onmessage = (ev: MessageEvent) => {
          const msg = ev.data as { id?: number };
          const p = pending.get(msg.id ?? -1);
          if (p) {
            pending.delete(msg.id!);
            p.resolve(msg as GateResult);
          }
        };
        resolve(w);
      } catch (err) {
        reject(err);
      }
    });
  }
  return workerPromise;
}

/** Beendet den Worker. Bei Deaktivierung des Features aufrufbar. */
export async function disposeSpeakerGate(): Promise<void> {
  const p = workerPromise;
  workerPromise = null;
  if (!p) return;
  try {
    const w = await p;
    w.terminate();
  } catch {
    /* bereits weg */
  }
  pending.forEach((v) => v.resolve({ ok: true, score: 1 }));
  pending.clear();
}

/**
 * Laedt das Modell einmalig vor.
 *
 * Wird beim Einschalten des Gates aufgerufen, damit der erste Satz nicht
 * 6,7 MB ziehen muss.
 */
export async function warmSpeakerModel(): Promise<boolean> {
  try {
    const w = await getWorker();
    return await new Promise<boolean>((resolve) => {
      const id = ++pendingId;
      pending.set(id, { resolve: (r) => resolve(!!r.ok) });
      // Leeres Profil, echtes 1-s-Fenster: fuehrt zur Session und zum Download.
      w.postMessage({ type: 'score', id, samples: new Float32Array(GATE_SAMPLE_RATE), profile: [] });
    });
  } catch {
    return false;
  }
}

/**
 * Bewertet einen Ausschnitt gegen das Profil.
 *
 * Fehler und leere Eingaben liefern `score: 1` – das Gate laesst durch, es
 * blockiert nie.
 */
export async function scoreUtterance(
  samples: Float32Array,
  profile: number[]
): Promise<GateResult> {
  try {
    const w = await getWorker();
    const id = ++pendingId;
    return await new Promise<GateResult>((resolve) => {
      const timer = setTimeout(() => {
        if (pending.delete(id)) {
          resolve({ ok: true, score: 1, error: 'timeout' });
        }
      }, 8000);
      pending.set(id, {
        resolve: (r) => {
          clearTimeout(timer);
          // Fail-open ein letztes Mal nachgezogen, und zwar am Uebergabepunkt.
          // Der Worker meldet Fehler bereits als score:1, aber verlaessen darf
          // sich der Aufrufer darauf nicht: ein `ok:false` mit score:0 wuerde
          // das Diktat blockieren, also genau das Gegenteil dessen tun, was
          // dieses Feature je durfte.
          if (!r || r.ok !== true) resolve({ ok: true, score: 1, error: r?.error });
          else resolve(r);
        },
      });
      // Transfer Kopie, damit der uebergebene Puffer nicht verwaist.
      const copy = new Float32Array(samples);
      w.postMessage({ type: 'score', id, samples: copy, profile }, [copy.buffer]);
    });
  } catch (err: any) {
    return { ok: true, score: 1, error: String(err?.message || err) };
  }
}

/**
 * Erzeugt ein Einbett aus einer Einlern-Aufnahme.
 *
 * Anders als scoreUtterance zeigt dieser Pfad echte Fehler – beim Einlernen
 * muss der Nutzer merken, wenn das Modell fehlt, sonst hat er spaeter ein
 * Profil, das nur so tut, eines zu sein.
 */
export async function embedForEnrollment(
  samples: Float32Array
): Promise<{ ok: boolean; embedding?: number[]; error?: string }> {
  try {
    const w = await getWorker();
    const id = ++pendingId;
    return await new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (pending.delete(id)) {
          resolve({ ok: false, error: 'Zeitueberschreitung beim Modell-Laden' });
        }
      }, 30000);
      pending.set(id, {
        resolve: (r) => {
          clearTimeout(timer);
          resolve(r as any);
        },
      });
      const copy = new Float32Array(samples);
      w.postMessage({ type: 'enroll', id, samples: copy }, [copy.buffer]);
    });
  } catch (err: any) {
    return { ok: false, error: String(err?.message || err) };
  }
}

/**
 * Mittelwert mehrerer Einbettungen, erneut normiert.
 *
 * Identische Logik wie im Worker, damit die Einlern-Vorschau im UI dasselbe
 * Ergebnis anzeigt, spaeter im Gate.
 */
export function averageProfile(vectors: number[][]): number[] {
  const valid = vectors.filter((v) => v && v.length === EMBEDDING_DIM);
  if (valid.length === 0) return [];
  const acc = new Float64Array(EMBEDDING_DIM);
  for (const v of valid) {
    let n = 0;
    for (let i = 0; i < EMBEDDING_DIM; i++) n += v[i] * v[i];
    n = Math.sqrt(n) || 1;
    for (let i = 0; i < EMBEDDING_DIM; i++) acc[i] += v[i] / n;
  }
  let norm = 0;
  for (let i = 0; i < EMBEDDING_DIM; i++) norm += acc[i] * acc[i];
  norm = Math.sqrt(norm) || 1;
  return Array.from(acc, (x) => x / norm);
}

/**
 * Wandelt Audio von einer Beliebig-beliebigen Sampling-Rate auf 16 kHz.
 *
 * Lineare Interpolation, kein Filter. Genau genug: das Modell ohnehin nur die
 * 25-ms-Fenster sieht, und ein Tiefpass waere hier ein weiterer Satz von
 * Abstimmungsaufwand, dessen Nutzen unterhalb der Modellgenauigkeit liegt.
 */
export function resampleTo16k(
  input: Float32Array,
  inputSampleRate: number
): Float32Array {
  if (inputSampleRate === GATE_SAMPLE_RATE || input.length === 0) return input;
  const ratio = inputSampleRate / GATE_SAMPLE_RATE;
  const outLen = Math.floor(input.length / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const a = input[i0] || 0;
    const b = input[i0 + 1] || 0;
    out[i] = a + (b - a) * frac;
  }
  return out;
}
