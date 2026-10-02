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
Chunk-Audio ──┬─→ Voxtral (:8000)      → Text
              └─→ Phonem-Sidecar (:8002) → Phone   (parallel, best-effort)
                         ↓
              Phone-Arbiter (Regeln A–D) → phoneticHints (nur Hinweise)
```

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

- Kein `PHONEM_SIDECAR_URL` → Feature aus, `phonemes = null`, keine Hinweise.
- Sidecar nicht erreichbar / Timeout / 500 → `phonemes = null`.
- `/v1/g2p` fehlt → Arbiter liefert keine Hinweise (kein Fehler).
- Jeder Fehler ist gekapselt (`computePhoneticHints`); der Textpfad bleibt
  unverändert. Der Rückgabewert `phoneticHints` fehlt dann einfach.

## API des Sidecars (erwartet)

- `GET /health` → `{"status":"ok", ...}`
- `POST /v1/phonemize` (multipart `file`) → `{ "phones": [...], "frames": [...], "dur": 3.0, "infer_s": 0.45 }`
- `POST /v1/g2p` (`{"words": ["Gonalgie", ...]}`) → `{ "phonemes": { "Gonalgie": "ɡ o n a l ɡ i" } }`
  (optional; fehlt der Endpunkt, wird er nicht weiter angefragt)

## Modus

- `detect` (Default): erzeugt ausschließlich `mark`/`suggest` – **nie** eine
  stille Ersetzung. Empfohlen, solange der Matcher < 7/8 auf dem
  Referenzpaar-Set liegt.
- `full`: darf zusätzlich Regel A (nicht attestiertes Wort) automatisch
  ersetzen. Erst nach Falsch-Positiv-Messung aktivieren.

## Anzeige

Der Client loggt Hinweise (`[Phone-Arbiter] …`). Die sichtbare Darstellung
(`[W|T]`-Option, `[???]`-Markierung) folgt als eigener Schritt.
