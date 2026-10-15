/**
 * WeSpeaker-FBank-Extraktor fuer das Speaker-Gate.
 *
 * Das Modell (onnx-community/wespeaker-voxceleb-resnet34-LM) erwartet keine
 * Rohsamples, sondern fertige Log-Mel-Koeffizienten. Massgebliche Referenz ist
 * der offizielle `WeSpeakerFeatureExtractor` aus transformers.js – er wird von
 * HF genau dann verwendet, wenn dieses Modell ueber `pipeline()` laeuft. Diese
 * Implementierung bildet ihn 1:1 ab, weil jede Abweichung das Embedding
 * stillschweigend unbrauchbar macht: das Modell liefert dann weiterhin
 * end-to-end-faehige Vektoren, deren Aehnlichkeit aber nur noch Rauschen ist.
 *
 * Die uebernommenen Details (alle der Referenz entnommen, nicht geschaetzt):
 *  - Scaling auf int16-Dimension: waveform * 32768
 *  - remove_dc_offset jedem Frame vorangestellt
 *  - Preemphasis 0.97 im HTK-Flavour ( Rueckwaertsschleife, erster Sample *0.03)
 *  - Hamming SYMMETRISCH (Nenner M-1), weil periodic:false
 *  - Mel-Scale KALDI (1127, nicht 1125) und triangularize_in_mel_space
 *  - mel_floor 1.192092955078125e-7 (2**-23), clamp-Modus
 *  - center:false, also snip_edges; min_num_frames 9
 *  - CMN: pro Feature-Achse den Mittelwert ueber Frames abziehen
 *
 * Reine Funktion ohne AudioContext, damit Worker und Node-Unit-Test identische
 * Ergebnisse liefern.
 */

/** 25 ms Fenster bei 16 kHz. */
export const FBANK_FRAME_LENGTH_SAMPLES = 400;
/** 10 ms Shift bei 16 kHz. */
export const FBANK_HOP_SAMPLES = 160;
/** Groesse des FFT-Fensters. */
export const FBANK_N_FFT = 512;
/** Anzahl der Mel-Baender. */
export const FBANK_NUM_MEL = 80;
/** Ziel-Sampling-Rate des Modells. */
export const SPEAKER_SAMPLE_RATE = 16000;
/**
 * Kurze Signale werden auf 9 Frames aufgeblaeht; die uebrigen Frames bestehen
 * dann ausschliesslich aus mel_floor. Das Gate muss solche Signale als
 * unentscheidbar verwerfen, statt zu raten.
 */
export const FBANK_MIN_NUM_FRAMES = 9;

/** Kaldi-Mel-Scale, wie von transformers.js fuer WeSpeaker gesetzt. */
function hertzToMel(freq: number): number {
  return 1127.0 * Math.log(1.0 + freq / 700.0);
}

/**
 * Symmetrisches Hamming-Fenster der Groesse m.
 *
 * `periodic: false` in der Referenz heisst: Nenner ist m-1, nicht m. Das laesst
 * sich spaeter nicht herausrechnen.
 */
export function buildHammingWindow(m: number): Float64Array {
  const win = new Float64Array(m);
  if (m < 1) return win;
  if (m === 1) {
    win[0] = 1;
    return win;
  }
  const factor = (2 * Math.PI) / (m - 1);
  for (let i = 0; i < m; i++) {
    win[i] = 0.54 - 0.46 * Math.cos(i * factor);
  }
  return win;
}

/**
 * Dreieckfoermige Mel-Filter, im MEL-Raum konstruiert
 * (`triangularize_in_mel_space: true`).
 *
 * Der Teil, der am leichtesten falsch aussieht und trotzdem laeuft: wird
 * stattdessen im Frequenzraum dreieckisiert, verschieben sich die Filterkanten
 * bei 80 Baendern und 512 FFT-Bins messbar.
 *
 * @returns flache Matrix (numMel x numFrequencyBins), row-major.
 */
export function buildMelFilterBank(
  numFrequencyBins: number = FBANK_N_FFT / 2 + 1,
  numMel: number = FBANK_NUM_MEL,
  sampleRate: number = SPEAKER_SAMPLE_RATE
): Float64Array {
  const melMin = hertzToMel(20.0);
  const melMax = hertzToMel(Math.floor(sampleRate / 2));
  const melFreqs = new Float64Array(numMel + 2);
  for (let i = 0; i <= numMel + 1; i++) {
    melFreqs[i] = melMin + ((melMax - melMin) * i) / (numMel + 1);
  }
  // Im Mel-Raum dreieckisiert: auch die FFT-Bin-Frequenzen wandern auf die
  // Mel-Achse, damit Dreieck und Bin uebereinander verglichen werden.
  const fftBinWidth = sampleRate / ((numFrequencyBins - 1) * 2);
  const fftFreqs = new Float64Array(numFrequencyBins);
  for (let j = 0; j < numFrequencyBins; j++) {
    fftFreqs[j] = hertzToMel(j * fftBinWidth);
  }

  const out = new Float64Array(numMel * numFrequencyBins);
  const filterDiff = new Float64Array(numMel + 1);
  for (let i = 0; i <= numMel; i++) {
    filterDiff[i] = melFreqs[i + 1] - melFreqs[i];
  }
  for (let j = 0; j < numFrequencyBins; j++) {
    const f = fftFreqs[j];
    for (let i = 0; i < numMel; i++) {
      const down = (f - melFreqs[i]) / filterDiff[i];
      const up = (melFreqs[i + 2] - f) / filterDiff[i + 1];
      out[i * numFrequencyBins + j] = Math.max(0, Math.min(down, up));
    }
  }
  return out;
}

/**
 * Frames, die der Extraktor fuer nSamples erzeugen WUERDE, einschliesslich
 * Aufblaehung auf FBANK_MIN_NUM_FRAMES.
 */
export function fbankFrameCount(
  nSamples: number,
  frameLength: number = FBANK_FRAME_LENGTH_SAMPLES,
  hop: number = FBANK_HOP_SAMPLES
): number {
  if (nSamples < frameLength) return FBANK_MIN_NUM_FRAMES;
  const n = Math.floor(1 + Math.floor((nSamples - frameLength) / hop));
  return Math.max(n, FBANK_MIN_NUM_FRAMES);
}

/**
 * Extrahiert Log-Mel-Koeffizienten inklusive CMN.
 *
 * @param wav Mono-Samples bei SPEAKER_SAMPLE_RATE, Wertebereich -1..1
 * @returns flache Matrix (nFrames * FBANK_NUM_MEL), row-major.
 */
export function computeFbank(
  wav: Float32Array,
  melFilterBank: Float64Array,
  window: Float64Array,
  nFft: number = FBANK_N_FFT,
  hop: number = FBANK_HOP_SAMPLES
): Float32Array {
  const raw = computeFbankRaw(wav, melFilterBank, window, nFft, hop);
  return applyCmn(raw, Math.floor(raw.length / FBANK_NUM_MEL));
}

/**
 * Wie computeFbank, aber OHNE CMN.
 *
 * Nur fuer Vergleichszwecke: Kaldi selbst macht an dieser Stelle keine
 * Mittelwertkorrektur, die Referenz-Implementierung tut es doch. Ein Test, der
 * gegen Kaldi prueft, muss diese Variante benutzen, sonst gleicht er exakt so
 * viel ab, wie er vergleichen will.
 */
export function computeFbankRaw(
  wav: Float32Array,
  melFilterBank: Float64Array,
  window: Float64Array,
  nFft: number = FBANK_N_FFT,
  hop: number = FBANK_HOP_SAMPLES
): Float32Array {
  const frameLength = window.length;
  const numFrequencyBins = nFft / 2 + 1;
  const numFrames = fbankFrameCount(wav.length, frameLength, hop);
  const out = new Float32Array(numFrames * FBANK_NUM_MEL);

  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  const frame = new Float64Array(nFft);

  for (let f = 0; f < numFrames; f++) {
    const offset = f * hop;
    // Wie die Referenz: nur der noch verfuegbare Teil zaehlt, Rest bleibt
    // Null. Bei Aufblaehung entstehen reine mel_floor-Frames, keine Phantasie.
    const bufferSize = Math.min(wav.length - offset, frameLength);
    for (let k = 0; k < nFft; k++) {
      frame[k] = 0;
      re[k] = 0;
      im[k] = 0;
    }
    for (let k = 0; k < bufferSize; k++) frame[k] = wav[offset + k] * 32768;

    if (bufferSize > 0) {
      // DC-Offset entfernen, VOR der Preemphasis.
      let sum = 0;
      for (let k = 0; k < bufferSize; k++) sum += frame[k];
      const mean = sum / bufferSize;
      for (let k = 0; k < bufferSize; k++) frame[k] -= mean;

      // Preemphasis im HTK-Flavour: rueckwaerts, damit der Vorgaenger
      // unveraendert bleibt. Vorwaerts zu rechenen waere ein anderer Filter.
      for (let k = bufferSize - 1; k >= 1; k--) {
        frame[k] -= 0.97 * frame[k - 1];
      }
      frame[0] *= 1 - 0.97;
    }

    for (let k = 0; k < frameLength; k++) frame[k] *= window[k];

    fftInPlace(frame, re, im, nFft);

    for (let m = 0; m < FBANK_NUM_MEL; m++) {
      let acc = 0.0;
      const row = m * numFrequencyBins;
      for (let k = 0; k < numFrequencyBins; k++) {
        const w = melFilterBank[row + k];
        if (w !== 0) acc += (re[k] * re[k] + im[k] * im[k]) * w;
      }
      out[f * FBANK_NUM_MEL + m] = Math.log(Math.max(1.192092955078125e-7, acc));
    }
  }

  return out;
}

/**
 * Cepstral Mean Normalization: pro Feature-Achse den Mittelwert ueber alle
 * Frames abziehen.
 *
 * Steht in der Referenz unter `fbank_centering_span === null`. Ohne CMN haengt
 * das Embedding an der mittleren Lautstaerke des Ausschnitts – der Kollege wird
 * dann schon mal fuer dich gehalten, obwohl beide gleich laut sind.
 */
export function applyCmn(data: Float32Array, numFrames: number): Float32Array {
  if (numFrames <= 0 || data.length === 0) return data;
  // Dimension ableiten statt nachzuschlagen: dieselbe Funktion soll auch mit
  // anders dimensionierten Feature-Matrizen zurechtkommen, und ein hartcodierter
  // Wert macht bei einer nicht aufgehenden Division still NaN statt einen Fehler.
  const numMel = Math.floor(data.length / numFrames);
  if (numMel <= 0) return data;
  const mean = new Float64Array(numMel);
  for (let f = 0; f < numFrames; f++) {
    const base = f * numMel;
    for (let m = 0; m < numMel; m++) mean[m] += data[base + m];
  }
  for (let m = 0; m < numMel; m++) mean[m] /= numFrames;
  const out = new Float32Array(data.length);
  for (let f = 0; f < numFrames; f++) {
    const base = f * numMel;
    for (let m = 0; m < numMel; m++) out[base + m] = data[base + m] - mean[m];
  }
  return out;
}

/**
 * Radix-2-FFT. Ergebnis liegt in `re`/`im`; die Puffer muessen die VOLLE
 * FFT-Groesse haben, nicht die halbe Binanzahl.
 *
 * Reihenfolge zwingend: erst alle Samples laden, dann Bit-Reversal. Ein
 * verzahnter Reversal tauscht gegen unbeschriebene Eintraege und liefert NaN,
 * das erst spaeter auffaellt.
 */
function fftInPlace(data: Float64Array, re: Float64Array, im: Float64Array, n: number): void {
  for (let i = 0; i < n; i++) {
    re[i] = data[i];
    im[i] = 0;
  }
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  // Twiddle-Faktoren je k direkt aus cos/sin, nicht rekursiv nachgefuehrt,
  // damit sich ueber lange Signale kein Rundungsfehler aufbaut.
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const angle = (2 * Math.PI) / size;
    for (let i = 0; i < n; i += size) {
      for (let k = 0; k < half; k++) {
        const wRe = Math.cos(angle * k);
        const wIm = Math.sin(angle * k);
        const a = i + k;
        const b = a + half;
        const tRe = re[b] * wRe - im[b] * wIm;
        const tIm = re[b] * wIm + im[b] * wRe;
        re[b] = re[a] - tRe;
        im[b] = im[a] - tIm;
        re[a] += tRe;
        im[a] += tIm;
      }
    }
  }
}

/** L2-Normierung. Leere Vektoren bleiben unveraendert. */
export function l2Normalize(vec: Float32Array): Float32Array {
  let sum = 0;
  for (let i = 0; i < vec.length; i++) sum += vec[i] * vec[i];
  const norm = Math.sqrt(sum);
  if (norm === 0) return vec;
  const out = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = vec[i] / norm;
  return out;
}

/**
 * Kosinus-Aehnlichkeit. Abweichende Dimensionen gelten als "weiss nicht", nicht
 * als "falscher Sprecher" – das Gate muss bei Uneinheitlichkeit durchlassen.
 */
export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

/**
 * Mittelwert mehrerer Embeddings, erneut L2-normiert.
 *
 * Mehrere kurze Aufnahmen zu mitteln ist robuster als eine einzelne, weil ein
 * verrauschter Versuch nicht das ganze Profil dominiert.
 */
export function averageEmbeddings(vectors: Float32Array[]): Float32Array {
  const valid = vectors.filter(v => v.length > 0);
  if (valid.length === 0) return new Float32Array(0);
  const dim = valid[0].length;
  const acc = new Float32Array(dim);
  for (const v of valid) {
    const n = l2Normalize(v);
    for (let i = 0; i < dim; i++) acc[i] += n[i];
  }
  return l2Normalize(acc);
}
