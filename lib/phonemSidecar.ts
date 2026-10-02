/**
 * Client für den Phonem-Sidecar (CTC-Phonem-Modell, z. B. auf :8002).
 *
 * Der Sidecar ist ein ADDITIVER, best-effort Kanal: Fehlt er, ist er aus oder
 * antwortet er nicht, verhält sich die Pipeline exakt wie zuvor.
 *
 * Endpunkte des Sidecars:
 *   GET  /health        → {"status":"loading"|"ok", "g2p":bool, "vocab_tokens":N}
 *   POST /v1/phonemize  (multipart: file [.wav], start?, dur?, words? [kommasepariert])
 *        → {phones, frames, dur, infer_s, rtf, candidates?}
 *        candidates: [{word, similarity, distance, at, ref_len}]  (nur bei words)
 *        Bei nicht verfügbarem G2P: {"candidates_error": "..."} statt candidates.
 *        Während des Modell-Ladens: HTTP 503 {"error":"model loading"}.
 *
 * Steuerung ausschließlich über Umgebungsvariablen:
 *   PHONEM_SIDECAR_URL        z. B. http://192.168.188.185:8002  (leer = aus)
 *   PHONEM_MODE               off | detect | full   (Default: detect)
 *   PHONEM_SIDECAR_TIMEOUT_MS Default 2000
 *   PHONEM_DELTA              Mindestmarge, Default 0.15
 *
 * Siehe tickets/phonem-sidecar/README.md und docs/PHONEM_SIDECAR.md.
 */

export type PhonemMode = 'off' | 'detect' | 'full';

/** Ein Kandidat aus der `words`-Rangliste des Sidecars. */
export interface PhonemCandidate {
  word: string;
  /** 1 − distanz/max(ref_len, fensterlänge). Höher = akustisch näher. */
  similarity: number;
  distance?: number;
  /** Fundstelle (Sekunden, absolut inkl. start). */
  at?: number;
  ref_len?: number;
}

export interface PhonemResult {
  /** IPA-Token, ohne Wortgrenzen/Leerzeichen. */
  phones: string[];
  /** Sekunden je Phone (absolut, inkl. start). */
  frames: number[];
  /** Tatsächlich verarbeitete Audiosekunden. */
  dur: number;
  /** GPU-Zeit in Sekunden. */
  infer_s: number;
  /** infer_s / dur. */
  rtf?: number;
  /** Nur vorhanden, wenn `words` mitgeschickt wurde. */
  candidates?: PhonemCandidate[];
  /** Gesetzt, wenn `words` angefragt wurde, die G2P aber nicht verfügbar war. */
  candidatesError?: string;
}

export interface PhonemRequestOptions {
  /** Startsekunde im Audio (für Ausschnitte). */
  start?: number;
  /** Dauer in Sekunden. */
  dur?: number;
  /** Kandidatenwörter für eine akustische Rangliste (→ candidates). */
  words?: string[];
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

/**
 * Absolute Mindest-Ähnlichkeit des Kandidaten zur Akustik. Verhindert, dass
 * Vorschläge aus dem Rauschband (alle Kandidaten ~0.4–0.6) entstehen. Nur
 * akustisch klar gestützte Kandidaten (z. B. ein sauber gesprochenes Wort mit
 * > 0.6) lösen einen Hinweis aus. Default 0.6, per Env abschaltbar (0).
 */
export function phonemMinSim(): number {
  const n = Number(process.env.PHONEM_MIN_SIM);
  return Number.isFinite(n) ? n : 0.6;
}

/**
 * Obergrenze der Kandidatenwörter, die je geschriebenem Wort an den Sidecar
 * geschickt werden. Muss GROSS genug sein: die Vorauswahl läuft textbasiert
 * gegen das (möglicherweise FALSCHE) geschriebene Wort – bei einem großen
 * Wörterbuch verdrängen viele textähnliche Varianten (z. B. „Gonarthrosen",
 * „Gonarthritis") den eigentlich gemeinten Begriff (z. B. „Gonalgie") aus einem
 * kleinen Top-N. Die akustische Rangliste des Sidecars korrigiert das danach.
 * Default 300.
 */
export function phonemCandidateLimit(): number {
  const n = Number(process.env.PHONEM_CANDIDATE_LIMIT);
  return Number.isFinite(n) && n > 0 ? n : 300;
}

/** Untergrenze der Textähnlichkeit für die Kandidatenvorauswahl. Default 0.25. */
export function phonemCandidateFloor(): number {
  const n = Number(process.env.PHONEM_CANDIDATE_FLOOR);
  return Number.isFinite(n) && n >= 0 ? n : 0.25;
}

function sidecarTimeoutMs(): number {
  const n = Number(process.env.PHONEM_SIDECAR_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 2000;
}

/**
 * Health-Check. Liefert das rohe Objekt oder null. Nur für Diagnose/Startup –
 * der normale Pfad ruft ihn nicht auf.
 */
export async function fetchPhonemHealth(
  ms: number = sidecarTimeoutMs(),
): Promise<{ status?: string; g2p?: boolean; vocab_tokens?: number } | null> {
  const url = phonemSidecarUrl();
  if (!url) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(`${url}/health`, { signal: ctl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Holt die Phone (und optional die Kandidaten-Rangliste) für einen Audio-Chunk.
 *
 * Best-effort: liefert null bei jedem Fehler (Timeout, 503 „model loading",
 * Netz weg, Feature aus). Der Aufrufer darf dieses Ergebnis niemals als
 * Voraussetzung behandeln.
 *
 * Hinweis: Der Sidecar akzeptiert nur .wav – der Aufrufer muss das Audio
 * vorher nach 16 kHz mono WAV normalisieren (siehe normalizeAudioForWhisper).
 */
export async function fetchPhonemize(
  audio: Buffer | Uint8Array,
  mimeType: string,
  opts: PhonemRequestOptions = {},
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
    if (typeof opts.start === 'number') formData.append('start', String(opts.start));
    if (typeof opts.dur === 'number') formData.append('dur', String(opts.dur));
    if (opts.words && opts.words.length > 0) formData.append('words', opts.words.join(','));

    const res = await fetch(`${url}/v1/phonemize`, {
      method: 'POST',
      body: formData,
      signal: ctl.signal,
    });
    if (!res.ok) {
      if (res.status === 503) {
        console.warn('[Phonem-Sidecar] noch nicht bereit (503 model loading)');
      }
      return null;
    }
    const j = (await res.json()) as Partial<PhonemResult> & { candidates_error?: string };
    const phones = Array.isArray(j.phones) ? j.phones : [];
    if (phones.length === 0) return null;
    return {
      phones,
      frames: Array.isArray(j.frames) ? j.frames : [],
      dur: typeof j.dur === 'number' ? j.dur : 0,
      infer_s: typeof j.infer_s === 'number' ? j.infer_s : 0,
      rtf: typeof j.rtf === 'number' ? j.rtf : undefined,
      candidates: Array.isArray(j.candidates) ? j.candidates : undefined,
      candidatesError: typeof j.candidates_error === 'string' ? j.candidates_error : undefined,
    };
  } catch {
    return null; // Timeout, Netz weg → wie bisher
  } finally {
    clearTimeout(timer);
  }
}
