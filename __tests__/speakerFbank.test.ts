/**
 * Unit-Tests fuer den WeSpeaker-FBank-Extraktor.
 *
 * Die Zahlenwerte unten stammen NICHT aus dieser Implementierung, sondern aus
 * einer eigenstaendig in Python nachgebauten Referenz, die zuvor gegen
 * kaldi-native-fbank verifiziert wurde (max. Abweichung 3.5e-4). Ein Test, der
 * seine Expected-Values aus dem Code unter Test zieht, waere wertlos – bei
 * Feature-Extraktion besteht genau die Gefahr, dass beide Seiten denselben
 * Denkfehler teilen.
 *
 * Pruefsignal ist ein absichtlich nicht-stimmhafter, deterministischer Ton:
 * harmonische Obertonen mit je eigenem Phasenversatz. Stimme nachzubilden
 * waere ein Fehler, weil ein Extraktor, der eine Unordnung nur zuhaelt, mit
 * echten Sprachproben besser abschneidet als mit einem sauberen Sinus.
 */

import {
  applyCmn,
  averageEmbeddings,
  buildHammingWindow,
  buildMelFilterBank,
  computeFbank,
  computeFbankRaw,
  cosineSimilarity,
  fbankFrameCount,
  FBANK_FRAME_LENGTH_SAMPLES,
  FBANK_HOP_SAMPLES,
  FBANK_MIN_NUM_FRAMES,
  FBANK_N_FFT,
  FBANK_NUM_MEL,
  l2Normalize,
  SPEAKER_SAMPLE_RATE,
} from '../lib/speakerFbank';

const SAMPLE_RATE = 16000;
const N_SAMPLES = 48000; // 3 s

/** Deterministisches Pruefsignal, identisch zur Python-Referenz. */
function testSignal(n: number = N_SAMPLES): Float32Array {
  const wav = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    let v = 0;
    for (let h = 1; h <= 15; h++) {
      v += (1 / h) * Math.sin(2 * Math.PI * 110 * h * t + h * 0.7);
    }
    wav[i] = v;
  }
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(wav[i]));
  // int16-Quantisierung: die Referenz rechnet in der int16-Dimension. Ohne
  // diesen Schritt waere der Vergleich gegen Kaldi hohl.
  for (let i = 0; i < n; i++) wav[i] = Math.round((0.3 * wav[i]) / peak * 32768) / 32768;
  return wav;
}

const melBank = buildMelFilterBank();
const window = buildHammingWindow(FBANK_FRAME_LENGTH_SAMPLES);

function meanOf(data: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i];
  return sum / data.length;
}

describe('buildHammingWindow', () => {
  it('hat die richtige Groesse', () => {
    expect(buildHammingWindow(400)).toHaveLength(400);
  });

  it('ist symmetrisch, nicht periodisch', () => {
    const win = buildHammingWindow(5);
    // Symmetrisch: win[i] == win[M-1-i]. Bei periodischer Bauart waere das
    // falsch, weil das letzte Element dem ersten gleichkommt.
    expect(win[0]).toBeCloseTo(win[4], 12);
    expect(win[1]).toBeCloseTo(win[3], 12);
    expect(win[0]).toBeCloseTo(0.08, 12); // 0.54 - 0.46*cos(0)
  });

  it('hat Endpunkte nahe 0.08, nicht nahe 1', () => {
    // Ein periodisches Fenster faellt am Ende auf ~0.99775 statt auf 0.08.
    const win = buildHammingWindow(400);
    expect(win[0]).toBeCloseTo(0.08, 6);
    expect(win[399]).toBeCloseTo(0.08, 6);
  });

  it('laesst sich auf Sondergroessen nicht kaputt machen', () => {
    expect(buildHammingWindow(1)[0]).toBe(1);
    expect(buildHammingWindow(0).length).toBe(0);
  });
});

describe('buildMelFilterBank', () => {
  it('hat die richtige Form', () => {
    expect(buildMelFilterBank()).toHaveLength(FBANK_NUM_MEL * (FBANK_N_FFT / 2 + 1));
  });

  it('jedes Dreieck enthaelt eine positive Kante', () => {
    const bank = buildMelFilterBank();
    const bins = FBANK_N_FFT / 2 + 1;
    for (let m = 0; m < FBANK_NUM_MEL; m++) {
      let sum = 0;
      for (let k = 0; k < bins; k++) sum += bank[m * bins + k];
      // Ein Dreieck ohne positive Kante macht den Bandinhalt zu 0, und der
      // Logarithmus davon zu -Infinity.
      expect(sum).toBeGreaterThan(0);
    }
  });

  it('ist nirgends negativ', () => {
    const bank = buildMelFilterBank();
    for (let i = 0; i < bank.length; i++) expect(bank[i]).toBeGreaterThanOrEqual(0);
  });

  it('haelt die Kanten im Mel-Raum gleichmaessig', () => {
    // Bei 82 Stuetzstellen im Mel-Raum muss Band 0 frueher einsetzen als Band
    // 79. Ein im Frequenzraum konstruiertes Bank haette die Kanten anders.
    const bank = buildMelFilterBank();
    const bins = FBANK_N_FFT / 2 + 1;
    const firstSupport = (row: number) => {
      for (let k = 0; k < bins; k++) if (bank[row * bins + k] > 0) return k;
      return -1;
    };
    expect(firstSupport(0)).toBeLessThan(firstSupport(79));
  });
});

describe('fbankFrameCount', () => {
  it('zaehlt Frames nach snip_edges', () => {
    // 1 + floor((48000 - 400) / 160) = 298
    expect(fbankFrameCount(48000)).toBe(298);
  });

  it('blaeht zu kurze Signale auf min_num_frames auf', () => {
    expect(fbankFrameCount(1)).toBe(FBANK_MIN_NUM_FRAMES);
    expect(fbankFrameCount(399)).toBe(FBANK_MIN_NUM_FRAMES);
    expect(fbankFrameCount(0)).toBe(FBANK_MIN_NUM_FRAMES);
  });

  it('ueberschreitet min_num_frames erst spaeter', () => {
    // 1 + floor((1760 - 400) / 160) = 9, also genau die Untergrenze.
    expect(fbankFrameCount(1760)).toBe(9);
    // 1 + floor((1840 - 400) / 160) = 10, also der erste Schritt darueber.
    expect(fbankFrameCount(1839)).toBe(9);
    expect(fbankFrameCount(1840)).toBe(10);
  });
});

describe('computeFbankRaw', () => {
  const raw = computeFbankRaw(testSignal(), melBank, window);
  const nFrames = Math.floor(raw.length / FBANK_NUM_MEL);

  it('liefert die erwartete Frame-Anzahl', () => {
    expect(nFrames).toBe(298);
  });

  it('hat den aus der Referenz bekannten Mittelwert', () => {
    expect(meanOf(raw)).toBeCloseTo(14.049623, 4);
  });

  it('hat die aus der Referenz bekannten Einzelwerte', () => {
    const expected0 = [16.28947, 18.140526, 20.256316, 20.193357, 19.708207, 18.296101];
    Array.from(raw.slice(0, 6)).forEach((v, i) => expect(v).toBeCloseTo(expected0[i], 3));

    const expected1 = [16.4289, 18.092517, 20.280961, 20.16733, 19.690191, 18.454591];
    Array.from(raw.slice(FBANK_NUM_MEL, FBANK_NUM_MEL + 6)).forEach((v, i) =>
      expect(v).toBeCloseTo(expected1[i], 3)
    );
  });

  it('enthalt keine NaN oder Unendlich', () => {
    for (let i = 0; i < raw.length; i++) expect(Number.isFinite(raw[i])).toBe(true);
  });

  it('bleibt oberhalb des mel_floor', () => {
    const floor = Math.log(1.192092955078125e-7);
    for (let i = 0; i < raw.length; i++) expect(raw[i]).toBeGreaterThanOrEqual(floor - 1e-6);
  });
});

describe('computeFbank', () => {
  const fb = computeFbank(testSignal(), melBank, window);

  it('wendet CMN an, der Mittelwert ist also praktisch Null', () => {
    expect(Math.abs(meanOf(fb))).toBeLessThan(1e-5);
  });

  it('zieht pro Feature-Achse den Mittelwert ab', () => {
    const nFrames = Math.floor(fb.length / FBANK_NUM_MEL);
    for (const m of [0, 17, 79]) {
      let sum = 0;
      for (let f = 0; f < nFrames; f++) sum += fb[f * FBANK_NUM_MEL + m];
      expect(Math.abs(sum / nFrames)).toBeLessThan(1e-5);
    }
  });

  it('hat die aus der Referenz bekannten CMN-Werte', () => {
    const expected = [-0.02082795194350595, 0.06581111383441751, -0.005383108635420797,
      0.008357142960505826, -0.029332135533259418, -0.24377134263692213];
    Array.from(fb.slice(0, 6)).forEach((v, i) => expect(v).toBeCloseTo(expected[i], 3));
  });

  it('verschiebt die Werte gegenueber raw um ungefaehr den Bandpegel', () => {
    // CMN ist kein blosser Offset: raw liegt bei ~14, nachher um 0. Wer das
    // vergisst, bekommt Embeddings, die an der absoluten Lautstaerke kleben.
    const raw = computeFbankRaw(testSignal(), melBank, window);
    expect(meanOf(raw)).toBeGreaterThan(10);
    expect(Math.abs(meanOf(fb))).toBeLessThan(1e-5);
  });
});

describe('computeFbank bei kurzen Signalen', () => {
  it('blaeht auf, ohne zu stuerzen', () => {
    const short = new Float32Array(100).fill(0.1);
    const fb = computeFbank(short, melBank, window);
    expect(Math.floor(fb.length / FBANK_NUM_MEL)).toBe(FBANK_MIN_NUM_FRAMES);
    for (let i = 0; i < fb.length; i++) expect(Number.isFinite(fb[i])).toBe(true);
  });

  it('liefert bei exakt leerem Eingang keine NaN', () => {
    const fb = computeFbank(new Float32Array(0), melBank, window);
    expect(fb.length).toBe(FBANK_MIN_NUM_FRAMES * FBANK_NUM_MEL);
    for (let i = 0; i < fb.length; i++) expect(Number.isFinite(fb[i])).toBe(true);
  });
});

describe('applyCmn', () => {
  it('laesst jede Feature-Achse mittellos', () => {
    const out = applyCmn(new Float32Array([1, 2, 3, 10, 20, 30]), 2);
    expect(out[0]).toBeCloseTo(1 - 5.5, 6);
    expect(out[3]).toBeCloseTo(10 - 5.5, 6);
  });

  it('laesst leere Eingaben unveraendert', () => {
    expect(applyCmn(new Float32Array(0), 0).length).toBe(0);
  });
});

describe('l2Normalize', () => {
  it('erzeugt einen Vektor der Länge 1', () => {
    const v = l2Normalize(new Float32Array([3, 4]));
    expect(Math.hypot(v[0], v[1])).toBeCloseTo(1, 6);
    expect(v[0]).toBeCloseTo(0.6, 6);
  });

  it('laesst den Nullvektor unveraendert, statt NaN zu bauen', () => {
    const v = l2Normalize(new Float32Array([0, 0, 0]));
    expect(v[0]).toBe(0);
    expect(Number.isNaN(v[0])).toBe(false);
  });
});

describe('cosineSimilarity', () => {
  it('liefert 1 fuers identische und 0 fuers orthogonale Profil', () => {
    const a = l2Normalize(new Float32Array([1, 2, 3]));
    expect(cosineSimilarity(a, a)).toBeCloseTo(1, 6);
    expect(cosineSimilarity(new Float32Array([1, 0]), new Float32Array([0, 1]))).toBeCloseTo(0, 12);
  });

  it('laeuft bei abweichender Dimension nicht los', () => {
    expect(cosineSimilarity(new Float32Array([1]), new Float32Array([1, 2]))).toBe(0);
    expect(cosineSimilarity(new Float32Array(0), new Float32Array(0))).toBe(0);
  });
});

describe('averageEmbeddings', () => {
  it('mittelt und normiert erneut', () => {
    const avg = averageEmbeddings([
      l2Normalize(new Float32Array([1, 0])),
      l2Normalize(new Float32Array([0, 1])),
    ]);
    expect(Math.hypot(avg[0], avg[1])).toBeCloseTo(1, 6);
    expect(avg[0]).toBeCloseTo(avg[1], 6);
  });

  it('verwirft leere Vektoren, statt das Mittel zu verwässern', () => {
    const avg = averageEmbeddings([l2Normalize(new Float32Array([1, 0])), new Float32Array(0)]);
    expect(avg[0]).toBeCloseTo(1, 6);
  });

  it('liefert einen leeren Vektor, wenn nichts uebrig bleibt', () => {
    expect(averageEmbeddings([]).length).toBe(0);
  });
});

describe('Konstanten', () => {
  it('entsprechen dem Modell-Config', () => {
    expect(SPEAKER_SAMPLE_RATE).toBe(16000);
    expect(FBANK_FRAME_LENGTH_SAMPLES).toBe(400); // 25 ms
    expect(FBANK_HOP_SAMPLES).toBe(160); // 10 ms
    expect(FBANK_N_FFT).toBe(512);
    expect(FBANK_NUM_MEL).toBe(80);
  });
});
