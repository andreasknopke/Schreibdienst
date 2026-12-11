/**
 * Regression-Tests fuer lib/trimTrailingSilence.ts.
 *
 * Ausgangspunkt: vad-web liefert in onSpeechEnd den kompletten internen
 * audioBuffer inkl. redemptionMs- und Padding-Stille. Ein kurzer Satz
 * besteht dadurch zu ~86 % aus Stille, was Voxtral Mini 3B zu
 * Halluzinationen bringt. Diese Tests fixieren, dass die nachlaufende
 * Stille zuverlaessig entfernt wird – ohne die Wortanfaenge anzutasten.
 */
import { trimTrailingSilence } from '@/lib/trimTrailingSilence';

const SR = 16000;

/** Rauschen mit angegebener Amplitude (Pseudo-Zufall, deterministisch). */
function noise(samples: number, amplitude: number): Float32Array {
  const out = new Float32Array(samples);
  let seed = 12345;
  for (let i = 0; i < samples; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    out[i] = ((seed / 0x7fffffff) * 2 - 1) * amplitude;
  }
  return out;
}

/** Sinus mit angegebener Amplitude – simuliert "Sprache" mit klarem RMS. */
function tone(samples: number, amplitude: number): Float32Array {
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    out[i] = amplitude * Math.sin((2 * Math.PI * 220 * i) / SR);
  }
  return out;
}

function concat(parts: Float32Array[]): Float32Array {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

const ms = (n: number) => Math.round((SR * n) / 1000);

describe('trimTrailingSilence', () => {
  it('entfernt die nachlaufende Stille eines VAD-Chunks', () => {
    // 900 ms fuehrender Pad + 600 ms Sprache + 1200 ms Redemption + 450 ms Padding
    const audio = concat([
      noise(ms(900), 0.0002),
      tone(ms(600), 0.2),
      noise(ms(1200), 0.0002),
      noise(ms(450), 0.0002),
    ]);

    const res = trimTrailingSilence(audio, { sampleRate: SR });

    expect(res.trimmedMs).toBeGreaterThan(1000);
    expect(res.audio.length).toBeLessThan(audio.length);
    // Der fuehrende Pad bleibt erhalten – Wortanfaenge duerfen nicht absaufen.
    expect(res.audio.length).toBeGreaterThanOrEqual(ms(900 + 600));
    // Der Sprachanteil ist unveraendert enthalten.
    expect(Array.from(res.audio.slice(0, ms(900) + ms(600)))).toEqual(
      Array.from(audio.slice(0, ms(900) + ms(600))),
    );
  });

  it('laesst fuehrende Stille unveraendert', () => {
    const leading = noise(ms(900), 0.0002);
    const audio = concat([leading, tone(ms(800), 0.2)]);

    const res = trimTrailingSilence(audio, { sampleRate: SR });

    expect(Array.from(res.audio.slice(0, ms(900)))).toEqual(Array.from(leading));
  });

  it('gibt einen Buffer ohne Stille am Ende unveraendert zurueck', () => {
    const audio = concat([noise(ms(300), 0.0002), tone(ms(1000), 0.2)]);

    const res = trimTrailingSilence(audio, { sampleRate: SR });

    expect(res.trimmedMs).toBe(0);
    expect(res.audio).toBe(audio);
  });

  it('respektiert die Mindestlaenge von 400 ms', () => {
    // Sehr kurzer Impuls ganz am Anfang, danach nur Stille.
    const audio = concat([tone(ms(120), 0.3), noise(ms(2500), 0.0002)]);

    const res = trimTrailingSilence(audio, { sampleRate: SR });

    expect(res.audio.length).toBeGreaterThanOrEqual(ms(400));
  });

  it('gibt reines Rauschen unveraendert durch (kein Schnitt auf nichts)', () => {
    const audio = noise(ms(2000), 0.0002);

    const res = trimTrailingSilence(audio, { sampleRate: SR });

    expect(res.trimmedMs).toBe(0);
    expect(res.audio).toBe(audio);
  });

  it('funktioniert unabhaengig von der Lautstaerke (AutoGainControl)', () => {
    // Gleicher Inhalt, einmal leise und einmal laut aufgenommen.
    const quiet = concat([noise(ms(900), 0.00005), tone(ms(600), 0.01), noise(ms(1650), 0.00005)]);
    const loud = concat([noise(ms(900), 0.004), tone(ms(600), 0.6), noise(ms(1650), 0.004)]);

    const resQuiet = trimTrailingSilence(quiet, { sampleRate: SR });
    const resLoud = trimTrailingSilence(loud, { sampleRate: SR });

    // Beide haben ~1650 ms Stille am Ende -> beide müssen deutlich kappen.
    expect(resQuiet.trimmedMs).toBeGreaterThan(1000);
    expect(resLoud.trimmedMs).toBeGreaterThan(1000);
  });

  it('kuerzt einen sehr kurzen Chunk nicht unter die Sprachlaenge', () => {
    // minSpeechMs-Fall: 400 ms Sprache, danach Redemption + Padding.
    const audio = concat([noise(ms(900), 0.0002), tone(ms(400), 0.2), noise(ms(1650), 0.0002)]);

    const res = trimTrailingSilence(audio, { sampleRate: SR });

    expect(res.audio.length).toBeGreaterThanOrEqual(ms(900 + 400));
    expect(res.trimmedMs).toBeGreaterThan(1000);
  });

  it('kuerzt zu kurze Buffer nicht und crasht nicht', () => {
    const tiny = new Float32Array(100);

    const res = trimTrailingSilence(tiny, { sampleRate: SR });

    expect(res.audio).toBe(tiny);
    expect(res.trimmedMs).toBe(0);
  });

  it('akzeptiert einen leeren Buffer', () => {
    const res = trimTrailingSilence(new Float32Array(0), { sampleRate: SR });

    expect(res.trimmedMs).toBe(0);
    expect(res.audio.length).toBe(0);
  });

  it('rettet einen leisen Schlussplosiv am Wortende („Punkt")', () => {
    // Gemessenes Muster von „… Satz Punkt": Der Vokal ist der Peak, der
    // Release von /k/ und /t/ liegt nur bei ~4-8 % davon und damit deutlich
    // unter der Hauptschwelle. Ohne Schlusslaut-Schutz endet der Chunk
    // mitten im Wort – das Modell hoert „Punk".
    const releaseStart = ms(900 + 400 + 120);
    const release = tone(ms(60), 0.012); // RMS ~8,5 % des Vokal-Peaks
    const audio = concat([
      noise(ms(900), 0.0002),
      tone(ms(400), 0.2),
      noise(ms(120), 0.0002),
      release,
      noise(ms(1200), 0.0002),
    ]);

    const res = trimTrailingSilence(audio, { sampleRate: SR });

    // Der Release steckt vollstaendig im Ergebnis …
    expect(res.audio.length).toBeGreaterThanOrEqual(releaseStart + release.length);
    expect(res.tailExtendedMs).toBeGreaterThan(0);
    // … und die lange Stille dahinter ist trotzdem weg.
    expect(res.trimmedMs).toBeGreaterThan(900);
  });

  it('begrenzt den Schlusslaut-Schutz, damit Stille nicht zurueckkommt', () => {
    // Nachhall/Rauschen direkt nach dem Wort: der Schutz greift, darf aber nur
    // ein kurzes Stueck hinter dem letzten lauten Rahmen retten.
    const audio = concat([
      noise(ms(900), 0.0002),
      tone(ms(400), 0.2),
      noise(ms(1200), 0.01), // dauerhaft ueber der Schlusslaut-Schwelle
    ]);

    const res = trimTrailingSilence(audio, { sampleRate: SR });

    expect(res.tailExtendedMs).toBeLessThanOrEqual(400);
    expect(res.trimmedMs).toBeGreaterThan(500);
  });

  it('meldet die verwendete Schwelle fuer die Diagnose', () => {
    const audio = concat([tone(ms(600), 0.2), noise(ms(1000), 0.0002)]);

    const res = trimTrailingSilence(audio, { sampleRate: SR });

    expect(res.threshold).toBeGreaterThan(0);
    // Relative Schwelle: 15 % vom Peak-RMS eines vollen Sinus mit 0.2 Amplitude.
    expect(res.threshold).toBeCloseTo(0.2 * Math.SQRT1_2 * 0.15, 3);
  });
});
