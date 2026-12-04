/**
 * Tests für den Concurrency-Limiter und die Env-Auswertung.
 *
 * Ziel: Es dürfen nie mehr als N Verarbeitungen gleichzeitig laufen, weitere
 * Aufgaben warten in FIFO-Reihenfolge. Genau das hält die Zahl der Diktate
 * auf „in Bearbeitung“ klein.
 */
import {
  createConcurrencyLimiter,
  DEFAULT_MAX_CONCURRENT,
  HARD_MAX_CONCURRENT,
  resolveMaxConcurrent,
} from '@/lib/concurrencyLimiter';

/** Lässt anstehende Microtasks/Macrotasks laufen. */
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

describe('resolveMaxConcurrent', () => {
  it('nutzt standardmäßig 2', () => {
    expect(resolveMaxConcurrent(undefined)).toBe(DEFAULT_MAX_CONCURRENT);
    expect(resolveMaxConcurrent(null)).toBe(2);
    expect(resolveMaxConcurrent('')).toBe(2);
  });

  it('liest gültige Zahlen aus Strings', () => {
    expect(resolveMaxConcurrent('1')).toBe(1);
    expect(resolveMaxConcurrent('3')).toBe(3);
    expect(resolveMaxConcurrent(4)).toBe(4);
  });

  it('fällt bei ungültigen oder negativen Werten auf 2 zurück', () => {
    expect(resolveMaxConcurrent('abc')).toBe(2);
    expect(resolveMaxConcurrent('0')).toBe(2);
    expect(resolveMaxConcurrent('-5')).toBe(2);
  });

  it('begrenzt auf 1..HARD_MAX_CONCURRENT', () => {
    expect(resolveMaxConcurrent(999)).toBe(HARD_MAX_CONCURRENT);
    expect(resolveMaxConcurrent('2.9')).toBe(2);
  });
});

describe('createConcurrencyLimiter', () => {
  function deferredTask(id: number, started: number[], resolvers: Map<number, () => void>) {
    return () => {
      started.push(id);
      return new Promise<void>(resolve => {
        resolvers.set(id, resolve);
      });
    };
  }

  it('startet höchstens maxConcurrent Aufgaben gleichzeitig', async () => {
    const limiter = createConcurrencyLimiter(2);
    const started: number[] = [];
    const resolvers = new Map<number, () => void>();

    void limiter.run(deferredTask(1, started, resolvers));
    void limiter.run(deferredTask(2, started, resolvers));
    void limiter.run(deferredTask(3, started, resolvers));
    void limiter.run(deferredTask(4, started, resolvers));

    await flush();
    expect(started).toEqual([1, 2]);
    expect(limiter.stats()).toEqual({ active: 2, queued: 2, maxConcurrent: 2 });

    resolvers.get(1)!();
    await flush();
    expect(started).toEqual([1, 2, 3]);
    expect(limiter.stats()).toEqual({ active: 2, queued: 1, maxConcurrent: 2 });

    resolvers.get(2)!();
    await flush();
    expect(started).toEqual([1, 2, 3, 4]);
    expect(limiter.stats()).toEqual({ active: 2, queued: 0, maxConcurrent: 2 });

    resolvers.get(3)!();
    resolvers.get(4)!();
    await flush();
    expect(limiter.stats()).toEqual({ active: 0, queued: 0, maxConcurrent: 2 });
  });

  it('gibt Ergebnisse in Auftragsreihenfolge zurück', async () => {
    const limiter = createConcurrencyLimiter(1);
    const order: number[] = [];

    const first = limiter.run(async () => {
      await flush();
      order.push(1);
      return 'one';
    });
    const second = limiter.run(async () => {
      order.push(2);
      return 'two';
    });

    await expect(first).resolves.toBe('one');
    await expect(second).resolves.toBe('two');
    expect(order).toEqual([1, 2]);
  });

  it('gibt Fehler weiter und gibt den Platz wieder frei', async () => {
    const limiter = createConcurrencyLimiter(1);
    const started: number[] = [];
    const resolvers = new Map<number, () => void>();

    const failing = limiter.run(async () => {
      throw new Error('kaputt');
    });
    const next = limiter.run(deferredTask(2, started, resolvers));

    await expect(failing).rejects.toThrow('kaputt');
    await flush();
    expect(started).toEqual([2]);
    expect(limiter.stats().active).toBe(1);

    resolvers.get(2)!();
    await flush();
    expect(limiter.stats().active).toBe(0);
    await next;
  });

  it('behandelt maxConcurrent < 1 als 1', () => {
    const limiter = createConcurrencyLimiter(0);
    expect(limiter.stats().maxConcurrent).toBe(1);
  });
});
