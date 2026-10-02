# Phone-Kanal: Kölner Phonetik auf IPA-Phonemen

> Optionaler, additiver Kanal zur akustischen Gegenprüfung seltener Fachwörter.
> Konzept/Messungen: `tickets/phonem-sidecar/`.
> Umsetzung: `lib/phonemeCologne.ts`, `lib/phonemSidecar.ts`,
> `app/api/transcribe/route.ts`, `lib/audioPhoneticMatch.ts`.

## Problem

Voxtral-Mini-3B **interpretiert** seltene Fachwörter statt sie phonetisch zu
schreiben: „Gonalgie" → „Gonarthrose", „Hausarzt" → „Haushalt". Das
textbasierte Kölner-Phonetik-Matching kann das prinzipiell nicht auffangen –
im geschriebenen Text ist die akustische Evidenz bereits verloren.

## Lösung: dieselbe Pipeline, nur auf die Akustik angewandt

Die bestehende Pipeline wandelt jedes Voxtral-Wort über `colognePhonetic()` in
einen Zifferncode um und schlägt im Wörterbuch-Index nach.

Der Phone-Kanal macht **exakt dasselbe**, nur mit der akustischen Phonem-Kette:
Ein CTC-Phonem-Modell (Sidecar) liefert die Phone des Chunks; diese werden über
`cologneFromPhonemes()` in **denselben Kölner-Code** umgerechnet und im
**selben Wörterbuch-Index** nachgeschlagen.

```
Chunk-Audio ──→ Voxtral (:8000)        → Text   ("Gonarthrose")
             └→ Phonem-Sidecar (:8002) → Phone  (ɡ ɔ n aɪ l ɡ iː)
                                            │
                              cologneFromPhonemes()
                                            ▼
                                       Code "4654"
                                            │
                            Wörterbuch-Index (byPhoneticCode)
                                            ▼
                                    Treffer "Gonalgie"
```

**Beispiel:**

| | Code |
|---|---|
| Audio-Phone `ɡ ɔ n aɪ l ɡ iː` | **4654** |
| Wörterbuch „Gonalgie" (`colognePhonetic`) | **4654** ✔ |
| Voxtral „Gonarthrose" | 467278 ✘ |

Der Treffer „Gonalgie" wird dem geschriebenen „Gonarthrose" zugeordnet und als
Klammer-Option `[Gonarthrose/Gonalgie]` ausgegeben (nie still ersetzt).

## Warum kein G2P im Sidecar nötig ist

Der frühere Ansatz schickte Kandidatenwörter per `words` an den Sidecar und
brauchte dort **G2P** (eSpeak) – der Container-Blocker
(`libpcaudio.so.0` fehlt). Da der Code-Vergleich jetzt **lokal in Node**
läuft, wird der Sidecar nur noch für die Phone gebraucht:
`POST /v1/phonemize` **ohne** `words`. Damit entfällt die G2P-Abhängigkeit.

## IPA → Kölner-Ziffern

`phoneToKpDigits()` bildet Phone auf die KP-Klassen ab:

| Klasse | Phone |
|---|---|
| 0 | Vokale/Diphthonge (a, ɔ, aɪ, iː, ə, …) |
| 1 | p, b (auch pf) |
| 2 | t, d |
| 3 | f, v, ʋ |
| 4 | k, ɡ, g, q; ç/x/χ → 4 (wie „ch") |
| 5 | l |
| 6 | m, n, ŋ, ɲ |
| 7 | r, ɾ, ʁ |
| 8 | s, z, ʃ, ʒ; ts/dz, tʃ/dʒ |
| – | h, j (stumm, wie in der KP) |

Danach exakt dieselbe Nachbearbeitung wie `colognePhonetic()`:
aufeinanderfolgende Duplikate entfernen, dann Nullen außer der ersten streichen.

## Ablauf im Request

1. `fetchPhonemize(audio, mime)` – nur Phone (best-effort, kein `words`).
2. `buildKpTermIndex(terms)` – Kölner-Codes aller Wörterbuchterme.
3. `scanPhonemesForTerms(phones, index, {frames})` – gleitendes Fenster
   (3–18 Phone) → Code → Index-Lookup; pro Term der längste Fund.
4. `decisionsFromPhonemeMatches(text, matches, {mode, terms})` – Regeln:
   - Text enthält den Term bereits → nichts.
   - **Regel C** (beide Fachbegriffe) → `mark` (`[W/T]`), **nie** tauschen.
   - **Regel B** (häufiges Alltagswort) → `suggest`.
   - **Regel A**: `replace` nur im Modus `full`, sonst `suggest`.
5. `applyAudioPhoneticHints(text, operations)` – schreibt die Klammer-Option.

## Fallback

Strikt best-effort, niemals Voraussetzung:

- Kein `PHONEM_SIDECAR_URL` → Feature aus, keine Hinweise.
- Sidecar weg / Timeout / 503 → keine Phone, keine Hinweise.
- Jeder Fehler ist gekapselt; der Textpfad bleibt unverändert.

## Modus

- `detect` (Default): nur `mark`/`suggest` – **nie** eine stille Ersetzung.
- `full`: darf Regel A (nicht attestiertes Wort) automatisch ersetzen.

## Sichtbarkeit / Diagnose

- **Server-Log** (`[Phone-Arbiter] …`): läuft immer und zeigt
  - die **Phone-Kette** (was akustisch gehört wurde),
  - die **Kölner-Treffer** (`Term[code]`),
  - die angewendeten Hinweise.
- **Browser-Konsole**: `data.phoneticPhones` / `data.phoneticHints`.

## Sidecar-API (verifiziert)

- `GET /health` → `{"status":"loading"|"ok", "g2p": bool, "vocab_tokens": 388}`
  (`g2p` ist für den Phone-Kanal **nicht** mehr erforderlich).
- `POST /v1/phonemize` (multipart: `file` [nur .wav, 16 kHz mono], optional
  `start`, `dur`, `words`)
  → `{ "phones": [...], "frames": [...], "dur": 3.0, "infer_s": 0.78, "rtf": 0.26 }`
  `frames` sind **absolute** Sekunden (inkl. `start`), Schritt 0,02 s.

## Grenzen

- IPA→KP ist eine Abstraktion: nur der **Code** muss zum Wörterbuch passen,
  nicht die exakte Phone-Folge. Für das Ziel (Fachwort-Verwechslung) reicht das.
- Ohne `words` liefert der Sidecar keine Kandidaten; der Fenster-Scan findet
  Terme nur, wenn ihr Kölner-Code exakt im Phonem-Verlauf auftaucht. Das ist
  gewollt streng – lieber kein Hinweis als Unsinn.
- Pflege der IPA-Zuordnung: neue Phone-Token in `phoneToKpDigits()` ergänzen.
