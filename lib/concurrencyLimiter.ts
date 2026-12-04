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

export const DEFAULT_MAX_CONCURRENT = 2;
export const HARD_MAX_CONCURRENT = 8;

/**
 * Liest die erlaubte Parallelität aus einer Env-Variable. Ungültige oder
 * fehlende Werte fallen auf `DEFAULT_MAX_CONCURRENT` (2) zurück. Der Wert wird
 * auf 1..`HARD_MAX_CONCURRENT` begrenzt, damit ein Tippfehler den Server nicht
 * ungebremst macht.
 */
export function resolveMaxConcurrent(raw: string | number | undefined | null): number {
  const parsed = typeof raw === 'number' ? raw : parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_MAX_CONCURRENT;
  return Math.min(HARD_MAX_CONCURRENT, Math.max(1, Math.floor(parsed)));
}
