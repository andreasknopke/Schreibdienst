# Schritt-für-Schritt-Umsetzungsplan

Jeder Schritt ist nach Fertigstellung **direkt testbar** (Unit-Test, Build oder
`curl`). Kein Schritt setzt einen späteren voraus, außer wo vermerkt.

---

## Schritt 1: Phonem-Sidecar als Dienst auf der Spark

**Ziel**: `:8002` liefert Phone für ein Audio-Chunk, überlebt Reboots, ist nur
im LAN erreichbar.

### Was passiert

1. Dateien von der Spark übernehmen (siehe README, Abschnitt „Referenzen"):
   `sidecar_server.py`, `phonemize_ctc.py`, `g2p_espeak.py`, `match_phones.py`
   → Ablage z. B. `phonem-sidecar/` im Repo (Dienstcode, nicht App-Code).
2. Startbefehl im Container (GPU, Modell aus dem lokalen HF-Cache, offline):

   ```bash
   docker run --rm --gpus all \
     -v /home/owc/.cache/huggingface:/hf \
     -v /home/owc/voxtral-phonemizer:/app \
     -e HF_HOME=/hf -e HF_HUB_OFFLINE=1 \
     -p 0.0.0.0:8002:8002 --entrypoint uvicorn \
     voxtral-vllm-dgx:v25-fixed sidecar_server:app --host 0.0.0.0 --port 8002
   ```

   Alternativ als systemd-Unit analog zu `voxtral-vllm.service`
   (`ExecStartPre=-docker rm -f`, `Restart=always`, Container im Vordergrund —
   **nicht** `docker run -d` in einem `Type=simple`-Unit, sonst Restart-Loop).

### Test

```bash
curl -s localhost:8002/health          # {"status":"ok","model":...,"device":"cuda"}
curl -s -F file=@chunk.wav localhost:8002/v1/phonemize | head -c 200
```

Erwartung: `/health` 200; 3-s-Chunk → 40–50 Phone in < 1 s
(gemessen: 0,45 s bei RTF 0,15).

---

## Schritt 2: Kandidaten-Phone im Wörterbuch-Index

**Ziel**: Zu jedem Dictionary-Eintrag liegen die Phone des korrekten Wortes
vor — ohne sie pro Request berechnen zu müssen.

### Was passiert

1. `PhoneticDictEntry` erweitern:

   ```typescript
   export interface PhoneticDictEntry {
     // ... bestehend ...
     /** IPA-Phone des correct-Wortes, vorbestimmt (G2P). */
     correctPhones?: string[];
   }
   ```

2. Befüllung in `buildPhoneticIndex()` — Phone kommen aus **einer** von zwei
   Quellen:
   - **empfohlen**: ein `/v1/g2p`-Endpunkt im Sidecar
     (`POST {"words": ["Gonalgie", ...]}` → `{"phonemes": {"Gonalgie": "ɡˌoːnalɡˈiː"}}`),
     aufgerufen beim Laden/Refresh des Wörterbuchs und **in der DB gespeichert**;
   - oder ein Node-seitiger G2P (dann muss das IPA-Alphabet zum Modell passen!).

3. Beim Einlesen aus der DB: `correctPhones` direkt mitnehmen, in
   `buildPhoneticIndex()` nur noch tokenisieren.

### Test

Unit-Test: Für `Arthralgie`, `Gonalgie`, `Hausarzt` liegen nicht-leere
Phone-Arrays vor; ein zweiter Aufruf des Index-Builds macht **keine**
Netzwerk-/G2P-Aufrufe mehr (Zähler/Mock).

---

## Schritt 3: Sidecar-Client + paralleler Dispatch

**Ziel**: Das Chunk-Audio geht zusätzlich an `:8002`, best-effort und ohne
Einfluss auf den Textpfad.

### Was passiert

1. Neue Datei `lib/phonemSidecar.ts`:

   ```typescript
   export interface PhonemResult {
     phones: string[];
     frames: number[];      // Startzeit je Phone (s, relativ zum Chunk)
     infer_s: number;
   }

   const URL = process.env.PHONEM_SIDECAR_URL ?? '';   // leer = Feature aus

   export function phonemSidecarEnabled(): boolean {
     return URL.length > 0;
   }

   /**
    * Best-effort: liefert null bei jedem Fehler. Der Aufrufer darf niemals
    * auf dieses Ergebnis warten müssen (Time-out 2 s, Live-Diktat).
    */
   export async function fetchPhonemes(
     audio: Buffer, mimeType: string, timeoutMs = 2000,
   ): Promise<PhonemResult | null> {
     if (!phonemSidecarEnabled()) return null;
     const ctl = new AbortController();
     const t = setTimeout(() => ctl.abort(), timeoutMs);
     try {
       const fd = new FormData();
       fd.append('file', new File([audio], 'chunk.wav', { type: mimeType }));
       const res = await fetch(`${URL}/v1/phonemize`, {
         method: 'POST', body: fd, signal: ctl.signal,
       });
       if (!res.ok) return null;
       const j = await res.json();
       return { phones: j.phones ?? [], frames: j.frames ?? [], infer_s: j.infer_s ?? 0 };
     } catch {
       return null;                     // Timeout, 500, Netz weg → wie heute
     } finally {
       clearTimeout(t);
     }
   }
   ```

2. In `app/api/transcribe/route.ts` (Voxtral-Local-Zweig, bei der heutigen
   `formData`-Erzeugung um Zeile 691): den Sidecar-Promise **vor** dem
   Voxtral-`fetch` starten und nach dem Response einsammeln:

   ```typescript
   const phonemPromise = fetchPhonemes(audioBuffer, mimeType);   // nicht awaiten!
   const res = await fetch(`${baseUrl}/v1/audio/transcriptions`, { method: 'POST', body: formData });
   // ...
   const phonemes = await phonemPromise;      // i. d. R. schon fertig
   ```

   Der Rückgabewert von `transcribeVoxtralLocal()` wird um
   `phonemes?: PhonemResult | null` erweitert.

### Test

1. `PHONEM_SIDECAR_URL` leer → Transkriptionsergebnis **byte-identisch** zu vorher.
2. Sidecar an, aber Port zu → Antwort unverändert, kein 500er, Latenz unverändert.
3. Sidecar an und erreichbar → `phonemes.phones.length > 20` bei 3-s-Chunk.

---

## Schritt 4: Phone-Arbiter

**Ziel**: Die Regeln A–D aus dem README als reine Funktion, ohne I/O.

### Was passiert

Neue Datei `lib/audioPhoneticMatch.ts`:

```typescript
export interface AudioPhoneticOperation {
  originalText: string;
  suggestedText: string;
  matchType: 'audio-phonetic';
  /** 'replace' nur für Nicht-Wörter (Regel A), sonst Option/Markierung. */
  action: 'replace' | 'suggest' | 'mark';
  similarityWritten: number;
  similarityCandidate: number;
  margin: number;
  atSeconds: number;
}

const DELTA = 0.15;                    // Mindestmarge, siehe Schritt 5
```

Kernfunktionen:

1. `collapseVowels(tokens: string[]): string[]` — Vokal-Klassen, Länge
   kollabiert (`u/uː/ʊ → U`, `o/oː/ɔ → O`, `i/iː/ɪ → I`, `a/aː → A`, …).
   **Ohne diesen Schritt bleibt Hämaturie/Hämatorie ein Patt** (0,67/0,67);
   mit Klassen 0,78/0,67.
2. `bestWindow(phones, refTokens, slack = 4)` — Fenster-Levenshtein,
   liefert `{distance, similarity, startIdx, length}`.
3. `decide(writtenWord, candidates, phones, opIndex)` — implementiert A–D:

   ```typescript
   // Regel A: Nicht-Wort → ersetzen
   // Regel B: reales Wort → nur als Option [W|T] (bracketOptionSplit-Konvention)
   // Regel C: beide attestiert → nur markieren
   // Regel D: Marge < DELTA → nichts
   ```

4. Anwendung: **nach** `applyPhoneticCorrectionsDetailed()`. Nur Wörter
   betrachten, die dort **keinen** Treffer hatten und medizinisch aussehen
   (`/^[A-ZÄÖÜ][a-zäöüß-]{5,}$/` oder Endung `-algie|-itis|-ose|-pathie`),
   plus Wörter, deren KP-Treffer nur über Code-Kollision zustande kam.

5. `matchType` in `PhoneticReplacementOperation` um `'audio-phonetic'`
   erweitern, damit `CORRECTION_LOG.md` und die Logs die Quelle zeigen.

### Test

Unit-Tests über das Referenzpaar-Set (acht Paare, Zahlen aus dem README):
- **grün erwartet**: Hausarzt/Haushalt, Hämaturie/Hämatorie, Fachklinik/Fachhimmels, Coxalgie/Coxarthrose;
- **als bekannte Schwäche** (rot, dokumentiert, bis Schritt 5): Arthralgie/Atralin, Vorstellung/Forschung, Dysphagie/Dysphil;
- Regel-Tests: attestiertes Wort wird **nie** durch `replace` verändert;
  Nicht-Wort mit Marge → `replace`.

---

## Schritt 5: Matcher härten (Voraussetzung für Δ)

**Ziel**: Siegquote von 5/8 auf ≥ 7/8.

### Was passiert

1. **Lokale Suche**: das Fenster nicht global suchen, sondern auf die
   geschätzte Position des Wortes im Chunk begrenzen (Wortindex im Text →
   Anteil der Phoneme; Toleranz ±1 s). Behebt die Pathologie, dass ein
   *kürzerer* Falschkandidat die Nennernormierung gewinnt
   (Vorstellung 5/9 vs. Forschung 2/6).
2. **Posterior statt Argmax**: der Sidecar gibt zusätzlich die
   Log-Probabilities aus (`sidecar_server.py`: statt nur `argmax` auch
   `log_softmax(logits).max(-1)` über das Fenster mittleln) → Score unabhängig
   von der harten Symbolkette.
3. **Längenkontrolle**: `slack` an die Referenzlänge koppeln und
   Längenabweichung explizit bestrafen.

### Test

Dieselben acht Paare, jetzt mit lokalem Fenster + Posterior: ≥ 7/8 korrekt.
Erst danach `DELTA = 0.15` als belastbar betrachten.

---

## Schritt 6: Falsch-Positiv-Rate messen

**Ziel**: Freigabekriterium für die sichtbare Option (Regel B).

### Was passiert

- Skript (Jest oder Node-Skript) über den Testkorpus: alle Vorkommen der
  **realen** Wörter (`Haushalt`, `Forschung`, `Vorstellung`, …) durch den
  Arbiter schicken, Vorschläge zählen.
- Ausgabe: Tabelle Wort → Vorkommen → Vorschläge → Rate.

### Test / Kriterium

< 2 % der Vorkommen erzeugen einen Vorschlag. Bis dahin: Option B aus,
nur Regel A live.

---

## Schritt 7: A/B „Sampling vs. Arbiter"

**Ziel**: `temperature 0.7` in `route.ts` fundiert bewerten.

### Was passiert

- Drei Läufe über denselben Korpus: (a) temp 0.7 ohne Arbiter,
  (b) temp 0 ohne Arbiter, (c) temp 0 + Arbiter.
- Metriken: WER, Anzahl korrigierter Fachbegriffe, Anzahl Markierungen,
  Latenz.

### Hintergrund

`temperature 0.7` wurde eingeführt, weil Greedy bei seltenen Fachwörtern auf
gängige Begriffe schnappt. Messung: bei temp 0,5 waren **10 von 10** Läufen
desselben Chunks verschieden; „Hausarzt" erschien in nur **2 von 11** Varianten.
Der Textkanal ist damit stochastisch — der CTC-Kanal ist deterministisch und
als Schiedsrichter stabiler.

### Test

Variante (c) ≥ (a) bei WER **und** bei korrigierten Fachbegriffen → Sampling
kann aus dem Pfad entfernt werden (deterministisches Diktat).

---

## Dateien, die entstehen oder sich ändern

| Datei | Änderung |
|---|---|
| `phonem-sidecar/*` | Dienstcode (aus dem Spark-Artefakt übernommen) |
| `lib/phonemSidecar.ts` | **neu** — Client, best-effort, Feature-Flag |
| `lib/audioPhoneticMatch.ts` | **neu** — Regeln A–D, Vokalklassen, Fenster-Matching |
| `lib/phoneticMatch.ts` | `PhoneticDictEntry.correctPhones`, `matchType 'audio-phonetic'`, Kollisions-Tiebreak per Phone-Score in `findPhoneticMatch` Pass 1 |
| `app/api/transcribe/route.ts` | paralleler Dispatch, `phonemes` im Rückgabewert |
| `app/page.tsx` | Anzeige der Option `[W\|T]` und der Markierung |
| `__tests__/audioPhoneticMatch.test.ts` | **neu** — Paar-Set + Regeln |
| `docs/ENTWICKLERDOKU.md` | Abschnitt zum Phone-Kanal |

## Umgebungsvariablen

| Variable | Bedeutung |
|---|---|
| `PHONEM_SIDECAR_URL` | z. B. `http://192.168.188.185:8002`; leer = Feature aus |
| `PHONEM_SIDECAR_TIMEOUT_MS` | Standard 2000 |
| `PHONEM_DELTA` | Mindestmarge, Standard 0.15 (erst nach Schritt 5 sinnvoll) |
| `PHONEM_MODE` | `off` \| `detect` (nur markieren) \| `full` (Regeln A–D) |
