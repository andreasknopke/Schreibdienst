/**
 * Client für den optionalen Phonem-Sidecar (CTC-Phonem-Modell, z. B. auf :8002).
 *
 * Der Sidecar liefert zu einem Audio-Chunk die akustischen Phone (IPA). Er ist
 * ein ADDITIVER, best-effort Kanal: Fehlt er, ist er aus oder antwortet er
 * nicht, verhält sich die Pipeline exakt wie zuvor (kein Phone-Kanal).
 *
 * Steuerung ausschließlich über Umgebungsvariablen:
 *   PHONEM_SIDECAR_URL        z. B. http://192.168.188.185:8002  (leer = aus)
 *   PHONEM_MODE               off | detect | full   (Default: detect, wenn URL gesetzt)
 *   PHONEM_SIDECAR_TIMEOUT_MS Default 2000
 *   PHONEM_DELTA              Mindestmarge, Default 0.15
 *
 * Siehe tickets/phonem-sidecar/README.md für den Architektur-Hintergrund.
 */

export type PhonemMode = 'off' | 'detect' | 'full';

/** Ergebnis der Phonem-Inferenz für einen Chunk. */
export interface PhonemResult {
  /** IPA-Phone in zeitlicher Reihenfolge. */
  phones: string[];
  /** Startzeit (Sekunden, relativ zum Chunk) je Phone. */
  frames: number[];
  /** Chunk-Dauer in Sekunden. */
  dur: number;
  /** Inferenzzeit in Sekunden. */
  infer_s: number;
}

export function phonemSidecarUrl(): string {
  return (process.env.PHONEM_SIDECAR_URL || '').trim().replace(/\/+$/, '');
}

export function phonemMode(): PhonemMode {
  const raw = (process.env.PHONEM_MODE || '').trim().toLowerCase();
  if (raw === 'off' || raw === 'detect' || raw === 'full') return raw;
  return 'detect';
}

/** Feature aktiv? URL gesetzt UND Modus nicht 'off'. */
export function phonemSidecarEnabled(): boolean {
  return phonemSidecarUrl().length > 0 && phonemMode() !== 'off';
}

export function phonemDelta(): number {
  const n = Number(process.env.PHONEM_DELTA);
  return Number.isFinite(n) ? n : 0.15;
}

function sidecarTimeoutMs(): number {
  const n = Number(process.env.PHONEM_SIDECAR_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 2000;
}

/**
 * Holt die Phone für einen Audio-Chunk. Best-effort: liefert null bei jedem
 * Fehler (Timeout, 500, Netz weg, Feature aus). Der Aufrufer darf dieses
 * Ergebnis niemals als Voraussetzung behandeln.
 */
export async function fetchPhonemes(
  audio: Buffer | Uint8Array,
  mimeType: string,
  ms: number = sidecarTimeoutMs(),
): Promise<PhonemResult | null> {
  const url = phonemSidecarUrl();
  if (!url) return null;

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const formData = new FormData();
    const bytes = audio instanceof Buffer ? new Uint8Array(audio) : audio;
    formData.append('file', new File([bytes as BlobPart], 'chunk.wav', { type: mimeType || 'audio/wav' }));
    const res = await fetch(`${url}/v1/phonemize`, {
      method: 'POST',
      body: formData,
      signal: ctl.signal,
    });
    if (!res.ok) return null;
    const j = (await res.json()) as Partial<PhonemResult>;
    const phones = Array.isArray(j.phones) ? j.phones : [];
    if (phones.length === 0) return null;
    return {
      phones,
      frames: Array.isArray(j.frames) ? j.frames : [],
      dur: typeof j.dur === 'number' ? j.dur : 0,
      infer_s: typeof j.infer_s === 'number' ? j.infer_s : 0,
    };
  } catch {
    return null; // Timeout, 500, Netz weg → wie bisher
  } finally {
    clearTimeout(timer);
  }
}

// ── G2P (Graphem→Phonem) für Kandidatenwörter ────────────────────────────
// Wird benötigt, um die Phone der Wörterbuchwörter zu erhalten, mit denen die
// akustische Evidenz verglichen wird. Ergebnisse werden modulweit gecacht.
// Fehlt der /v1/g2p-Endpunkt, degradiert der Arbiter sauber (keine Vorschläge).

const g2pRawCache = new Map<string, string>();
const g2pTokenCache = new Map<string, string[] | null>();
// Nach dem ersten Fehlschlag (404/Netz) nicht bei jedem Wort erneut anfragen.
let g2pEndpointUnavailable = false;

/** Liefert eine Map Wort → IPA-String (leer bei Fehler/kein Endpunkt). */
export async function fetchG2P(
  words: string[],
  ms: number = sidecarTimeoutMs(),
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const url = phonemSidecarUrl();
  if (!url || words.length === 0) return out;

  const unique = Array.from(new Set(words.map((w) => w.trim()).filter(Boolean)));
  const missing: string[] = [];
  for (const w of unique) {
    if (g2pRawCache.has(w)) {
      out[w] = g2pRawCache.get(w)!;
    } else if (!g2pEndpointUnavailable) {
      missing.push(w);
    }
  }
  if (missing.length === 0 || g2pEndpointUnavailable) return out;

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(`${url}/v1/g2p`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ words: missing }),
      signal: ctl.signal,
    });
    if (res.status === 404 || res.status >= 500) {
      g2pEndpointUnavailable = true;
      return out;
    }
    if (!res.ok) return out;
    const j = (await res.json()) as { phonemes?: Record<string, string> };
    const phonemes = j.phonemes || {};
    for (const [k, v] of Object.entries(phonemes)) {
      if (typeof v === 'string') {
        g2pRawCache.set(k, v);
        out[k] = v;
      }
    }
    return out;
  } catch {
    return out;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * G2P für ein einzelnes Wort mit Cache. Liefert die Phone als Token-Array
 * (auf Leerraum getrennt) oder null, wenn keine Phone verfügbar sind.
 */
export async function g2pWord(word: string): Promise<string[] | null> {
  const key = word.trim();
  if (!key) return null;
  if (g2pTokenCache.has(key)) return g2pTokenCache.get(key)!;

  const map = await fetchG2P([key]);
  const raw = map[key];
  const tokens = raw ? raw.trim().split(/\s+/).filter(Boolean) : null;
  g2pTokenCache.set(key, tokens && tokens.length > 0 ? tokens : null);
  return g2pTokenCache.get(key) ?? null;
}

/** Für Tests: setzt die Cache-/Fehlerzustände zurück. */
export function __resetPhonemSidecarStateForTests(): void {
  g2pRawCache.clear();
  g2pTokenCache.clear();
  g2pEndpointUnavailable = false;
}
