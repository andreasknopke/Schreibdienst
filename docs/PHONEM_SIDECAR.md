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

Der Treffer „Gonalgie" wird dem geschriebenen „Gonarthrose" zugeordnet und
**direkt ersetzt** – das Phonem gewinnt (siehe unten).

## Grundregel: das Phonem gewinnt

Wichtig: **beide** Begriffe stehen im phonetischen Wörterbuch (Gonalgie *und*
Gonarthrose). Voxtral schreibt „Gonarthrose"; die Akustik ergibt „Gonalgie";
als **letzter Schritt wird nicht ausgewählt, sondern das Phonem vorgezogen** –
Ergebnis ist „Gonalgie".

```
Wörterbuch: Gonalgie (4654), Gonarthrose (467278)
Voxtral:    "Gonarthrose"
Phone:      ɡ ɔ n aɪ l ɡ iː  → Code 4654 → Gonalgie
Ergebnis:   Gonalgie          ← Phonem gewinnt, keine Nutzerauswahl
```

- Findet der Phone-Kanal einen Term, der sich vom geschriebenen Wort
  unterscheidet, wird er **ersetzt** (`action: 'replace'`).
- Steht das richtige Wort schon im Text (Akustik und Text stimmen überein),
  passiert nichts.
- **Voraussetzung:** der *korrekte* Begriff muss im Wörterbuch stehen
  (hier „Gonalgie"); der falsche kann ebenfalls drin sein, muss aber nicht.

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
   (4–18 Phone) → Code → Index-Lookup; pro Term der längste Fund.
   Akronym-/Kurzterme (< 5 Buchstaben) werden übersprungen.
4. `decisionsFromPhonemeMatches(text, matches, {mode})` – **das Phonem gewinnt**:
   - Text enthält den Term bereits (Akustik = Text) → nichts.
   - Sonst: Term ersetzt das geschriebene Wort (`replace`).
   - Mehrere Terme für dasselbe Wort → der mit dem längsten gemeinsamen
     Wortanfang (dann längstes Phonem-Fenster).
5. `applyAudioPhoneticHints(text, operations)` – schreibt das Ergebnis.

## Fallback

Strikt best-effort, niemals Voraussetzung:

- Kein `PHONEM_SIDECAR_URL` → Feature aus, keine Hinweise.
- Sidecar weg / Timeout / 503 → keine Phone, keine Hinweise.
- Jeder Fehler ist gekapselt; der Textpfad bleibt unverändert.

## Modus

- `full` (**Default**): das Phonem gewinnt – der akustisch gefundene Term
  ersetzt das geschriebene Wort.
- `detect`: Trockenlauf – gleiche Erkennung, aber nur markieren (`mark`),
  keine Ersetzung. Zum Prüfen/Vergleichen.
- `off`: Kanal aus.

## Sichtbarkeit / Diagnose

- **Server-Log** (`[Confusable] …`): zeigt bei aktivem Sidecar-Aufruf
  - die **Phone-Kette** (was akustisch gehört wurde),
  - die angewendeten Ersetzungen.
- **Standard:** Der Sidecar wird nur gefragt, wenn ein Schlüsselwort aus dem
  Verwechslungswörterbuch im Text steht (Performance-Gate). Steht keins drin,
  erscheint keine Phone-Zeile im Log.
- **Diagnose-Mode `PHONEM_LOG_PHONES=1`:** umgeht das Gate – der Sidecar wird
  bei jedem Chunk gefragt und die **vollständige Phone-Kette** erscheint immer
  im Server-Log (`[Confusable] Phone (…): ɡ ɔ n aɪ l …`). Der Aufruf wird dabei
  **parallel zur Transkription** gestartet (Phone-Kette ist textunabhängig),
  kostet also praktisch keine zusätzliche Stop-Verzögerung.

## Sidecar-API (verifiziert)

- `GET /health` → `{"status":"loading"|"ok", "g2p": bool, "vocab_tokens": 388}`
  (`g2p` ist für den Phone-Kanal **nicht** erforderlich).
- `POST /v1/phonemize` (multipart: `file` [nur .wav, 16 kHz mono])
  → `{ "phones": [...], "frames": [...], "dur": 3.0, "infer_s": 0.78, "rtf": 0.26 }`
  `frames` sind **absolute** Sekunden (inkl. `start`), Schritt 0,02 s.

Es wird **nur** `file` gesendet – kein `words`, keine Kandidaten, keine
Wortliste (siehe „Warum kein G2P im Sidecar nötig ist").

## Grenzen

- IPA→KP ist eine Abstraktion: nur der **Code** muss zum Wörterbuch passen,
  nicht die exakte Phone-Folge. Für das Ziel (Fachwort-Verwechslung) reicht das.
- Der Fenster-Scan findet Terme nur, wenn ihr Kölner-Code exakt im
  Phonem-Verlauf auftaucht. Das ist gewollt streng – lieber kein Hinweis als
  Unsinn.
- Pflege der IPA-Zuordnung: neue Phone-Token in `phoneToKpDigits()` ergänzen.
