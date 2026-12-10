/**
 * Client für den Phonem-Sidecar (CTC-Phonem-Modell, z. B. auf :8002).
 *
 * Der Sidecar ist ein ADDITIVER, best-effort Kanal: Fehlt er, ist er aus oder
 * antwortet er nicht, verhält sich die Pipeline exakt wie zuvor.
 *
 * Endpunkte des Sidecars:
 *   GET  /health        → {"status":"loading"|"ok", "g2p":bool, "vocab_tokens":N}
 *   POST /v1/phonemize  (multipart: file [.wav])
 *        → {phones, frames, dur, infer_s, rtf}
 *        Während des Modell-Ladens: HTTP 503 {"error":"model loading"}.
 *
 * Es werden NUR die Phone abgefragt. Der Abgleich läuft komplett lokal
 * (siehe docs/PHONEM_SIDECAR.md):
 *   Stufe A – lib/phonemeMatcher.ts: Verwechslungswörterbuch, IPA-Abgleich
 *             (germanG2p + ipaAlignment) mit abgestufter Aktion
 *             (ersetzt / Klammer-Option / unverändert).
 *   Stufe B – detectGeneralPhonemeDeviations(): prüft zusätzlich alle Wörter
 *             des Transkripts gegen das Wörterbuch (nur Klammer-Optionen).
 * Der optionale `words`-Parameter des Sidecars (Kandidaten-Rangliste/G2P) wird
 * nicht verwendet.
 *
 * Steuerung ausschließlich über Umgebungsvariablen:
 *   PHONEM_SIDECAR_URL        z. B. http://192.168.188.185:8002  (leer = aus)
 *   PHONEM_MODE               off | detect | full   (Default: full)
 *   PHONEM_SIDECAR_TIMEOUT_MS Default 2000 (Online-Chunks)
 *   PHONEM_OFFLINE_TIMEOUT_MS Default 30000 (pro Offline-Chunk, 30 s Audio)
 *   PHONEM_LOG_PHONES         1/true/on = Diagnose: Sidecar bei JEDER Chunk-Zeile
 *                             fragen und die vollständige Phone-Kette loggen
 *                             (auch ohne Schlüsselwort aus dem Verwechslungswörterbuch)
 *   PHONEM_GENERAL_CHECK      1/true/on = Stufe B: generelle Phonem-Abweichungs-
 *                             erkennung über das gesamte Transkript (nur Klammer-
 *                             Vorschläge, nie automatische Ersetzung).
 *                             Default: aus.
 *
 * Siehe tickets/phonem-sidecar/README.md und docs/PHONEM_SIDECAR.md.
 */

export type PhonemMode = 'off' | 'detect' | 'full';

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
}

export function phonemSidecarUrl(): string {
  return (process.env.PHONEM_SIDECAR_URL || '').trim().replace(/\/+$/, '');
}

export function phonemMode(): PhonemMode {
  const raw = (process.env.PHONEM_MODE || '').trim().toLowerCase();
  if (raw === 'off' || raw === 'detect' || raw === 'full') return raw;
  // Default 'full': das Phonem gewinnt (Term wird vor Voxtrals Wort gezogen).
  // 'detect' ist der Trockenlauf (nur markieren).
  return 'full';
}

/** Feature aktiv? URL gesetzt UND Modus nicht 'off'. */
export function phonemSidecarEnabled(): boolean {
  return phonemSidecarUrl().length > 0 && phonemMode() !== 'off';
}

/**
 * Diagnose-Mode: den Sidecar bei jedem Chunk fragen und die komplette
 * Phone-Kette im Server-Log ausgeben – auch dann, wenn gar kein
 * Schlüsselwort aus dem Verwechslungswörterbuch im Text steht.
 *
 * Der Aufruf wird parallel zur Transkription gestartet (die Phone-Kette ist
 * textunabhängig), kostet also praktisch keine Stop-Verzögerung. Im Normal-
 * Mode bleibt der Sidecar dagegen an den Wörterbuch-Filter gekoppelt und wird
 * nur bei Schlüsselwort-Treffer sequentiell nach der Transkription gefragt.
 */
export function phonemLogPhonesEnabled(): boolean {
  const raw = (process.env.PHONEM_LOG_PHONES || '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'on' || raw === 'yes';
}

/**
 * Stufe B: generelle Phonem-Abweichungserkennung.
 *
 * Prüft – zusätzlich zum Verwechslungswörterbuch (Stufe A) – JEDES Wort des
 * Transkripts gegen die akustische Phone-Kette und schlägt bei Auffälligkeiten
 * die fachlich passende Alternative als Klammer vor (`[Atria/Arteria]`).
 *
 * Bewusst standardmäßig AUS: Stufe B ist ein weicher Kanal, der nur Vorschläge
 * erzeugt, aber die Latenz erhöht (die Phone-Kette muss auch ohne Schlüsselwort
 * geholt werden). Vor dem Aktivieren im Feld kalibrieren.
 */
export function phonemGeneralCheckEnabled(): boolean {
  const raw = (process.env.PHONEM_GENERAL_CHECK || '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'on' || raw === 'yes';
}

function sidecarTimeoutMs(): number {
  const n = Number(process.env.PHONEM_SIDECAR_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 2000;
}

/**
 * Timeout je Sidecar-Aufruf im Offline-Modus (pro Audio-Chunk, z. B. 30 s).
 * Online braucht harte 2 s Latenzgrenze; offline verarbeiten wir längere
 * Diktate (2–15 min) in Chunks und dürfen pro Chunk deutlich mehr Zeit geben.
 * Default: 30000 ms (überschreibbar via PHONEM_OFFLINE_TIMEOUT_MS).
 */
export function phonemOfflineTimeoutMs(): number {
  const n = Number(process.env.PHONEM_OFFLINE_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 30000;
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
 * Holt die Phone für einen Audio-Chunk.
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
    if (!res.ok) {
      if (res.status === 503) {
        console.warn('[Phonem-Sidecar] noch nicht bereit (503 model loading)');
      }
      return null;
    }
    const j = (await res.json()) as Partial<PhonemResult>;
    const phones = Array.isArray(j.phones) ? j.phones : [];
    if (phones.length === 0) return null;
    return {
      phones,
      frames: Array.isArray(j.frames) ? j.frames : [],
      dur: typeof j.dur === 'number' ? j.dur : 0,
      infer_s: typeof j.infer_s === 'number' ? j.infer_s : 0,
      rtf: typeof j.rtf === 'number' ? j.rtf : undefined,
    };
  } catch {
    return null; // Timeout, Netz weg → wie bisher
  } finally {
    clearTimeout(timer);
  }
}
