import { NextRequest } from 'next/server';
import { processAllPending } from '@/lib/dictationProcessor';

// ============================================================
// Background Worker – runs an auto-polling loop inside the
// Node.js process, completely independent of HTTP requests.
// ============================================================

const POLL_INTERVAL_MS = 8_000;   // Check for new work every 8 seconds
// Es werden bis zu BATCH_SIZE wartende Diktate in die Verarbeitungs-
// Warteschlange gestellt. Wie viele davon gleichzeitig laufen, begrenzt der
// Scheduler in lib/dictationProcessor (DICTATION_MAX_CONCURRENCY, Default 1).
// Doppelt eingereihte Diktate werden dort dedupliziert; ein größerer Batch
// füllt die Warteschlange nur vor.
const BATCH_SIZE = 20;

let intervalId: ReturnType<typeof setInterval> | null = null;
let consecutiveErrors = 0;

/**
 * Build a synthetic NextRequest so the existing WithRequest DB helpers
 * route to the default pool (no x-db-token → falls back to env vars).
 */
function makeSyntheticRequest(): NextRequest {
  return new NextRequest('http://localhost/background-worker', {
    method: 'GET',
    headers: {},
  });
}

/**
 * Ein Polling-Zyklus. Der Aufruf blockiert nicht bis zum Ende der
 * Verarbeitung: `processAllPending` reiht die wartenden Diktate ein und der
 * Scheduler arbeitet sie mit begrenzter Parallelität ab.
 */
async function tick(request?: NextRequest) {
  const req = request ?? makeSyntheticRequest();

  try {
    const { processed, errors } = await processAllPending(req, BATCH_SIZE);

    if (processed > 0 || errors > 0) {
      console.log(`[BackgroundWorker] Cycle done: ${processed} processed, ${errors} errors`);
    }
    consecutiveErrors = 0;
  } catch (err: any) {
    consecutiveErrors++;
    console.error(`[BackgroundWorker] Tick error (${consecutiveErrors}):`, err.message);
  }
}

/** Start the background polling loop. Idempotent – calling twice is safe. */
export function startBackgroundWorker() {
  if (intervalId) return;
  console.log(`[BackgroundWorker] Starting auto-polling every ${POLL_INTERVAL_MS / 1000}s`);
  intervalId = setInterval(() => { void tick(); }, POLL_INTERVAL_MS);
  // Run an initial tick after a short delay to let the server finish booting
  setTimeout(() => { void tick(); }, 3_000);
}

/** Stop the background polling loop. */
export function stopBackgroundWorker() {
  if (!intervalId) return;
  clearInterval(intervalId);
  intervalId = null;
  console.log('[BackgroundWorker] Stopped');
}

/**
 * Signal the worker to process immediately (non-blocking).
 *
 * Wird ein Request übergeben, arbeitet der Zyklus auf dessen Datenbank
 * (Mandant per x-db-token). Ohne Request fällt er auf die Standard-DB zurück.
 */
export function nudgeWorker(request?: NextRequest) {
  // Fire off a tick without awaiting – caller gets instant response
  void tick(request);
}
