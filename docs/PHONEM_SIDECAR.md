# Phone-Kanal (Phonem-Sidecar)

> Optionaler, additiver Kanal zur akustischen Gegenprüfung seltener
> Fachwörter. Konzept und Messungen: `tickets/phonem-sidecar/`.
> Umsetzung: `lib/phonemSidecar.ts`, `lib/audioPhoneticMatch.ts`,
> `app/api/transcribe/route.ts`. Stand: `detect`-Modus live, `full` optional.

## Problem

Voxtral-Mini-3B **interpretiert** seltene Fachwörter statt sie phonetisch zu
schreiben: „Gonalgie" → „Gonarthrose", „Hausarzt" → „Haushalt". Das
textbasierte Kölner-Phonetik-Matching kann das prinzipiell nicht auffangen –
im Text ist die akustische Evidenz bereits verloren.

## Lösung

Ein zweites, kleines CTC-Phonem-Modell läuft **parallel** zum Voxtral-Aufruf und
liefert die Phone direkt aus dem Audio. Damit existieren zwei unabhängige
Kanäle; der Phone-Kanal entscheidet, ob die Akustik das geschriebene Wort
überhaupt stützt.

```
Chunk-Audio ──→ Voxtral (:8000)        → Text
                                       ↓
              Phonem-Sidecar (:8002)   → phones + candidates[word, similarity]
              (mit words=verdächtige Wörter + Kandidaten)
                                       ↓
              Phone-Arbiter (Regeln A–D) → phoneticHints (nur Hinweise)
```

**Reihenfolge/Latenz:** Die `words`-Liste hängt vom Voxtral-Text ab, daher läuft
der Sidecar-Aufruf **nach** Voxtral (nicht parallel). Er kostet einen
CTC-Forward-Pass (gemessen RTF ≈ 0,26, also ~0,8 s für 3 s Audio) plus das
billige G2P der Kandidaten. Ist die Latenz kritisch, kann der Aufruf später
parallelisiert werden (Sidecar-Cache oder lokales G2P).

## Entscheidungsregeln

| Fall | Bedingung | Aktion |
|---|---|---|
| **A** | W ist kein attestiertes Wort, Marge ≥ Δ | `replace` nur im Modus `full`, sonst `mark` |
| **B** | W ist ein häufiges Alltagswort, Marge ≥ Δ | `suggest` (Option `[W\|T]`), **nie** still ersetzen |
| **C** | W und T sind beide attestierte Fachbegriffe | `mark` (`[???]`), **nie** tauschen |
| **D** | Marge < Δ | keine Aktion |

Δ = `PHONEM_DELTA` (Default 0.15). Die Marge ist
`s_phone(Kandidat) − s_phone(geschriebenes Wort)` gegen dasselbe Audio-Fenster.

## Fallback-Verhalten

Der Kanal ist strikt best-effort und **niemals** Voraussetzung:

- Kein `PHONEM_SIDECAR_URL` → Feature aus, kein Sidecar-Aufruf, keine Hinweise.
- Sidecar nicht erreichbar / Timeout / HTTP 503 (model loading) → keine Hinweise.
- `candidates_error` (G2P im Sidecar nicht verfügbar) → keine Hinweise, mit Log.
- Jeder Fehler ist gekapselt (`computePhoneticHints`); der Textpfad bleibt
  unverändert. Der Rückgabewert `phoneticHints` fehlt dann einfach.

## API des Sidecars (verifiziert)

- `GET /health` → `{"status":"loading"|"ok", "g2p": true|false, "vocab_tokens": 388}`
- `POST /v1/phonemize` (multipart: `file` [**nur .wav**, 16 kHz mono],
  `start`, `dur`, `words` optional [kommasepariert])
  → `{"phones": [...], "frames": [...], "dur": 3.0, "infer_s": 0.783, "rtf": 0.261}`
  - `phones`: IPA-Token, **ohne** Wortgrenzen/Satzzeichen/Leerzeichen
  - `frames`: Sekunden je Phone – **absolut, inkl. `start`**, Schritt 0,02 s
  - mit `words=Gonalgie,Gonarthrose` zusätzlich:
    `"candidates": [{"word": "Gonalgie", "similarity": 0.43, "distance": 9, "at": 6.4, "ref_len": 21}, …]`
    – `similarity = 1 − distance/max(ref_len, fensterlänge)`, Fenster =
    Kandidatenlänge ±4, absteigend sortiert, `at` = Fundstelle in Sekunden.
  - Bei nicht verfügbarem G2P statt `candidates`: `{"candidates_error": "..."}`
  - Während des Modell-Ladens: HTTP 503 `{"error": "model loading"}`

**Wichtig:** Es gibt **keinen** G2P-Endpunkt. Der Kandidatenvergleich läuft
ausschließlich über den `words`-Parameter. Der Arbiter schickt deshalb die
**geschriebenen Wörter UND ihre Kandidatenterme** in EINEM Aufruf und vergleicht
nur die zurückgegebenen `similarity`-Werte.

Der Sidecar akzeptiert nur `.wav` – das Audio wird vorher mit
`normalizeAudioForWhisper` auf 16 kHz mono WAV gebracht.


## Modus

- `detect` (Default): erzeugt ausschließlich `mark`/`suggest` – **nie** eine
  stille Ersetzung. Empfohlen, solange der Matcher < 7/8 auf dem
  Referenzpaar-Set liegt.
- `full`: darf zusätzlich Regel A (nicht attestiertes Wort) automatisch
  ersetzen. Erst nach Falsch-Positiv-Messung aktivieren.

## Anzeige

Der Client loggt Hinweise (`[Phone-Arbiter] …`). Zusätzlich werden die Hinweise
als **Klammer-Option** in den Text geschrieben – die bestehende Klammer-UI
(`BracketHighlight` / `bracketOptionSplit`, Trenner `/`) lässt den Nutzer
entscheiden:

- `suggest` / `mark` → `[geschrieben/kandidat]`, z. B. `[Gonarthrose/Gonalgie]`
- `replace` (nur Modus `full`) → direkte Ersetzung

Der Server loggt bei **0 Hinweisen** eine Diagnose über alle verdächtigen
Wörter (Marge vs. `PHONEM_DELTA`), damit nachvollziehbar ist, warum nichts
passiert.

### Warum ggf. nichts passiert (Regel D)

Die Marge ist `s_phone(Kandidat) − s_phone(geschrieben)`. Für den Fall
Gonalgie/Gonarthrose messen die Referenzdaten nur **≈ 0,03** (0,43 vs. 0,40) –
also **unter** der Default-Schwelle `PHONEM_DELTA = 0.15`. Der Fall wird damit
bewusst verworfen („zu dünn zum Auslösen"). Wer ihn zum Testen sehen will, muss
`PHONEM_DELTA` senken (z. B. `0.02`) – steigende Falsch-Positiv-Rate in Kauf
nehmend. Erst nach der im Konzept beschriebenen Matcher-Härtung (lokales
Fenster, CTC-Posteriors) ist eine niedrige Schwelle belastbar.

