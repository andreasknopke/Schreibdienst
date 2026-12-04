/**
 * Kleiner Concurrency-Limiter ohne Abhängigkeiten.
 *
 * Zweck: Die Diktat-Verarbeitung soll den KI-Server nicht überlasten. Es dürfen
 * höchstens N Diktate gleichzeitig auf `processing` stehen; alle weiteren
 * warten in einer FIFO-Warteschlange. Wichtig: Die Warteschlange liegt nur im
 * Speicher – die Diktate selbst bleiben in der Datenbank auf `pending`, damit
 * die Anzeige „wartend“ zeigt und ein Neustart sie wieder aufnimmt.
 */

export interface LimiterStats {
  /** Aktuell laufende Aufgaben. */
  active: number;
  /** Aufgaben, die auf einen freien Platz warten. */
  queued: number;
  /** Erlaubte Parallelität. */
  maxConcurrent: number;
}

interface QueueEntry {
  task: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

export interface ConcurrencyLimiter {
  /** Führt `task` aus, sobald ein Platz frei ist (FIFO). */
  run<T>(task: () => Promise<T>): Promise<T>;
  /** Aktueller Zustand für Status-Anzeigen. */
  stats(): LimiterStats;
}

export function createConcurrencyLimiter(maxConcurrent: number): ConcurrencyLimiter {
  const limit = Math.max(1, Math.floor(maxConcurrent) || 1);
  const queue: QueueEntry[] = [];
  let active = 0;

  const pump = () => {
    while (active < limit && queue.length > 0) {
      const entry = queue.shift()!;
      active++;
      // `entry.task()` bewusst in einem neuen Microtask starten, damit die
      // Schleife nicht rekursiv blockiert.
      Promise.resolve()
        .then(entry.task)
        .then(entry.resolve, entry.reject)
        .finally(() => {
          active--;
          pump();
        });
    }
  };

  return {
    run<T>(task: () => Promise<T>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        queue.push({
          task: task as () => Promise<unknown>,
          resolve: resolve as (value: unknown) => void,
          reject,
        });
        pump();
      });
    },
    stats(): LimiterStats {
      return { active, queued: queue.length, maxConcurrent: limit };
    },
  };
}

export const DEFAULT_MAX_CONCURRENT = 1;
export const HARD_MAX_CONCURRENT = 8;

/**
 * Liest die erlaubte Parallelität aus einer Env-Variable. Ungültige oder
 * fehlende Werte fallen auf `DEFAULT_MAX_CONCURRENT` (1) zurück. Der Wert wird
 * auf 1..`HARD_MAX_CONCURRENT` begrenzt, damit ein Tippfehler den Server nicht
 * ungebremst macht.
 */
export function resolveMaxConcurrent(raw: string | number | undefined | null): number {
  const parsed = typeof raw === 'number' ? raw : parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_MAX_CONCURRENT;
  return Math.min(HARD_MAX_CONCURRENT, Math.max(1, Math.floor(parsed)));
}

/**
 * Ablage im globalen Objekt, damit geteilte Limiter auch über mehrere
 * Modul-Instanzen hinweg existieren (siehe unten).
 */
const SHARED_LIMITERS_KEY = Symbol.for('schreibdienst.sharedConcurrencyLimiters');

/**
 * Liefert einen prozessweit geteilten Limiter.
 *
 * Wichtig: Next.js kompiliert Route-Handler und `instrumentation.ts` in
 * getrennte Bundles. Ein auf Modulebene erzeugter Limiter existiert dadurch
 * mehrfach – jedes Bundle hat seine eigene Warteschlange und sein eigenes
 * `active`-Zähler. Das Limit von z. B. 1 wurde so zu 2, 3 oder 4 parallelen
 * Verarbeitungen. Der Zustand muss deshalb in `globalThis` liegen; beim ersten
 * Aufruf wird der Limiter erzeugt, alle weiteren Aufrufe (auch aus anderen
 * Bundles) bekommen dieselbe Instanz.
 */
export function getSharedConcurrencyLimiter(
  name: string,
  maxConcurrent: number
): ConcurrencyLimiter {
  const store = globalThis as unknown as Record<
    symbol,
    Record<string, ConcurrencyLimiter> | undefined
  >;
  const existing = store[SHARED_LIMITERS_KEY]?.[name];
  if (existing) return existing;

  const created = createConcurrencyLimiter(maxConcurrent);
  const limiters = store[SHARED_LIMITERS_KEY] ?? {};
  limiters[name] = created;
  store[SHARED_LIMITERS_KEY] = limiters;
  return created;
}
