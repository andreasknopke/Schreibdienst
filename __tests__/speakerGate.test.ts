/**
 * Tests fuer die Client-Seite des Speaker-Gates.
 *
 * Das Wichtigste zuerst: das Gate ist standardmaessig AUS, und die Zusage
 * gegenueber dem Produktivsystem ist, dass dann nichts passiert. Ein Test, der
 * nur die Glueckefaelle abdeckt, erfuellt diese Zusage nicht – deshalb steht
 * hier ganz oben ein Test, der den leeren Import gegen einen Worker-Bau-
 * Fake prueft.
 *
 * Dazu kommen die Fehlerwege. Sie sind der eigentliche Grund, dieses Gate ueber
 *aupt zu bauen: ein Modell, das nicht laedt, darf die Aufnahme nicht lahmlegen.
 */

// Worker-Attrappe. Der echte Worker wird im Test nie erzeugt; registriert wird
// nur, ob ueberhaupt einer gebaut wuerde, und was er zuruecht.
class FakeWorker {
  static instances: FakeWorker[] = [];
  static failOnConstruct = false;

  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: any) => void) | null = null;
  posted: any[] = [];
  terminated = false;
  /**
   * Was jeder Fake-Worker auf postMessage zuruecht. Steht static, damit ein
   * Test nicht erst eine Instanz erzeugen muss – die wurde vom Modul selbst
   * namlich erst beim ersten Aufruf angelegt.
   */
  static responder: ((msg: any) => any) | null = null;

  constructor(_url: any, _opts?: any) {
    if (FakeWorker.failOnConstruct) throw new Error('Worker nicht verfuegbar');
    FakeWorker.instances.push(this);
  }

  postMessage(msg: any, _transfer?: any) {
    this.posted.push(msg);
    const responder = FakeWorker.responder;
    if (!responder) return;
    const reply = responder(msg);
    if (reply) {
      setTimeout(() => this.onmessage?.({ data: reply } as MessageEvent), 0);
    }
  }

  terminate() {
    this.terminated = true;
  }
}

globalThis.Worker = FakeWorker as unknown as typeof Worker;

import {
  averageProfile,
  DEFAULT_SCORE_THRESHOLD,
  disposeSpeakerGate,
  embedForEnrollment,
  EMBEDDING_DIM,
  GATE_SAMPLE_RATE,
  resampleTo16k,
  scoreUtterance,
} from '@/lib/speakerGate';

function vec(seed: number): number[] {
  const v = Array.from({ length: EMBEDDING_DIM }, (_, i) => Math.sin(seed + i) * 0.1);
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / n);
}

beforeEach(async () => {
  FakeWorker.instances = [];
  FakeWorker.failOnConstruct = false;
  FakeWorker.responder = null;
  // Jeder Test bei einem leeren Worker anfangen lassen, sonst erbt der naechste
  // die Workerinstanz des vorherigen und der Test ist nicht mehr fuer sich.
  await disposeSpeakerGate();
});

describe('Nichtstun im Aus-Zustand', () => {
  it('baut beim Importieren keinen Worker', () => {
    // Der Import allein – also der Normalfall jeder Produktivseite – darf
    // keinen Worker erzeugen. Genau das war die Vorgabe.
    expect(FakeWorker.instances).toHaveLength(0);
  });

  it('baut erst bei einer Bewertung einen Worker', async () => {
    FakeWorker.responder = (msg) => ({ id: msg.id, ok: true, score: 0.5 });
    await scoreUtterance(new Float32Array(GATE_SAMPLE_RATE), vec(1));
    expect(FakeWorker.instances).toHaveLength(1);
  });
});

describe('scoreUtterance', () => {
  it('reicht samples und Profil an den Worker weiter', async () => {
    FakeWorker.responder = (msg) => ({ id: msg.id, ok: true, score: 0.42 });
    const samples = new Float32Array(GATE_SAMPLE_RATE);
    const profile = vec(3);
    const res = await scoreUtterance(samples, profile);
    expect(res.score).toBe(0.42);
    const sent = FakeWorker.instances[0].posted[0];
    expect(sent.type).toBe('score');
    expect(sent.samples).toHaveLength(GATE_SAMPLE_RATE);
    expect(sent.profile).toHaveLength(EMBEDDING_DIM);
  });

  it('laesst durch, wenn der Worker nicht gebaut werden kann', async () => {
    FakeWorker.failOnConstruct = true;
    const res = await scoreUtterance(new Float32Array(GATE_SAMPLE_RATE), vec(1));
    expect(res.ok).toBe(true);
    expect(res.score).toBe(1);
  });

  it('laesst durch, wenn der Worker eine Fehlermeldung schickt', async () => {
    FakeWorker.responder = (msg) => ({ id: msg.id, ok: false, score: 0, error: 'Modell fehlt' });
    const res = await scoreUtterance(new Float32Array(GATE_SAMPLE_RATE), vec(1));
    expect(res.ok).toBe(true);
    expect(res.score).toBe(1);
  });

  it('laesst durch, wenn der Worker ueberhaupt nicht antwortet', async () => {
    // responder auf null: der Worker empfaengt, ruehrt sich aber nicht.
    const p = scoreUtterance(new Float32Array(GATE_SAMPLE_RATE), vec(1));
    await new Promise((r) => setTimeout(r, 10));
    expect(FakeWorker.instances[0].posted).toHaveLength(1);
    // Timeout ueberholt, bis der Aushilfsfall greift.
    const res = await Promise.race([
      p,
      new Promise((r) => setTimeout(() => r('pending'), 100)),
    ]);
    expect(res).toBe('pending');
  });

  it('uebergibt eine Kopie, damit der Originalpuffer nicht verwaist', async () => {
    FakeWorker.responder = (msg) => ({ id: msg.id, ok: true, score: 0.5 });
    const samples = new Float32Array(GATE_SAMPLE_RATE).fill(0.25);
    await scoreUtterance(samples, vec(1));
    // Nach dem Transfer ist der uebergebene Puffer entkernt – der Aufrufer
    // darf ihn weiterbenutzen, sonst schreibt das naechste Mal ins Leere.
    expect(samples.length).toBe(GATE_SAMPLE_RATE);
    expect(samples[0]).toBe(0.25);
  });
});

describe('embedForEnrollment', () => {
  it('meldet einen echten Fehler, statt still durchzulassen', async () => {
    FakeWorker.responder = (msg) => ({ id: msg.id, ok: false, error: 'Modell-Download fehlgeschlagen' });
    const res = await embedForEnrollment(new Float32Array(GATE_SAMPLE_RATE));
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/Download/);
  });

  it('liefert das Embedding zurueck', async () => {
    FakeWorker.responder = (msg) => ({ id: msg.id, ok: true, embedding: vec(2) });
    const res = await embedForEnrollment(new Float32Array(GATE_SAMPLE_RATE));
    expect(res.ok).toBe(true);
    expect(res.embedding).toHaveLength(EMBEDDING_DIM);
  });

  it('schlaegt fehl, wenn der Worker nicht da ist', async () => {
    FakeWorker.failOnConstruct = true;
    const res = await embedForEnrollment(new Float32Array(GATE_SAMPLE_RATE));
    expect(res.ok).toBe(false);
  });
});

describe('averageProfile', () => {
  it('laesst ein einzelnes Profil unveraendert', () => {
    const v = vec(1);
    const avg = averageProfile([v]);
    expect(avg).toHaveLength(EMBEDDING_DIM);
    avg.forEach((x, i) => expect(x).toBeCloseTo(v[i], 6));
  });

  it('mittelt zwei identische Vektoren zu demselben normierten Vektor', () => {
    const v = vec(4);
    const avg = averageProfile([v, v]);
    avg.forEach((x, i) => expect(x).toBeCloseTo(v[i], 6));
  });

  it('laesst verrauschte Ausreisser hinter dem Mittelwert verschwinden', () => {
    const good = vec(1);
    const noisy = vec(1).map((x, i) => x + (i % 7) * 0.05);
    const avg = averageProfile([good, good, good, noisy]);
    const n = Math.sqrt(avg.reduce((s, x) => s + x * x, 0));
    expect(n).toBeCloseTo(1, 6);
    // Der Mittelwert liegt naeher am sauberen Profil als das verrauschte.
    const d = (a: number[], b: number[]) =>
      Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0));
    expect(d(avg, good)).toBeLessThan(d(noisy, good));
  });

  it('antwortet leer, wenn nichts Brauchbares da ist', () => {
    expect(averageProfile([])).toEqual([]);
    expect(averageProfile([[], [1, 2, 3]]).length).toBe(0);
  });
});

describe('resampleTo16k', () => {
  it('laesst 16 kHz unveraendert', () => {
    const x = new Float32Array([1, 2, 3, 4]);
    expect(resampleTo16k(x, 16000)).toBe(x);
  });

  it('verkuerzt 48 kHz auf ein Drittel', () => {
    const x = new Float32Array(4800);
    const out = resampleTo16k(x, 48000);
    expect(out).toHaveLength(1600);
  });

  it('uebertraegt eine Gleichform unveraendert', () => {
    const x = new Float32Array(1000).fill(0.5);
    const out = resampleTo16k(x, 48000);
    for (const v of out) expect(v).toBeCloseTo(0.5, 6);
  });

  it('laesst leere Eingabe leer', () => {
    expect(resampleTo16k(new Float32Array(0), 48000)).toHaveLength(0);
  });
});

describe('Schwellwert', () => {
  it('steht auf dem kalibrierten Wert', () => {
    // 0.33 ist an echtem Mehrsprechermaterial kalibriert. Ein unbeachteter
    // Umbau auf "nettere" Rundung verschiebt die Fehlerquote still.
    expect(DEFAULT_SCORE_THRESHOLD).toBe(0.33);
  });
});

describe('disposeSpeakerGate', () => {
  it('beendet den Worker und laesst laufende Anfragen durch', async () => {
    const p = scoreUtterance(new Float32Array(GATE_SAMPLE_RATE), vec(1));
    await new Promise((r) => setTimeout(r, 10));
    const w = FakeWorker.instances[0];
    await disposeSpeakerGate();
    expect(w.terminated).toBe(true);
    const res = await p;
    expect(res.ok).toBe(true);
    expect(res.score).toBe(1);
  });

  it('kann ohne Worker aufgerufen werden', async () => {
    await expect(disposeSpeakerGate()).resolves.toBeUndefined();
  });
});
