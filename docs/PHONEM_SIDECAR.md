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

## G2P im Container (bekannter Blocker)

Der Sidecar lädt eSpeak NG per `ctypes` gegen `libespeak-ng.so.1`. Fehlt im
Container eine **Laufzeit-Abhängigkeit**, schlägt bereits das Laden fehl:

```
[Phone-Arbiter] keine Kandidaten: G2P nicht verfügbar:
libespeak-ng nicht ladbar — libpcaudio.so.0: cannot open shared object file ...
```

`libespeak-ng.so.1` hat eine harte `DT_NEEDED`-Abhängigkeit auf
**`libpcaudio.so.0`** (Teil des Pakets `libpcaudio0`), auch wenn gar kein Audio
ausgegeben wird. Fix – eines von beiden:

- **A) Paket im Container nachinstallieren:** `apt-get install -y libpcaudio0`
  (Debian/Ubuntu; auf ARM analog `libpcaudio`), danach Container neu starten.
- **B) Host-G2P** auf einem eigenen Port (`:8003`) betreiben und im Sidecar
  statt des ctypes-Aufrufs dorthin delegieren.

Erst danach liefert `/v1/phonemize` mit `words=…` das Feld `candidates`, und der
Arbiter kann überhaupt arbeiten. Vorher ist der Kanal **still** (kein Fehler in
der App, nur ein Log `[Phone-Arbiter] keine Kandidaten: …`).

## Sichtbarkeit / Diagnose

- **Server-Log** (`[Phone-Arbiter] …`): läuft bei aktivem Kanal **immer**, auch
  bei 0 Hinweisen, und nennt den Grund (aus / keine Begriffe / Sidecar weg /
  `candidates_error` / Regel D mit Marge vs. Schwelle).
- **Browser-Konsole**: `data.phoneticDebug` und `data.phoneticHints` aus der
  Antwort, geloggt als `[Phone-Arbiter] Status: …` bzw. `Hinweise: …`.
- Im Text sichtbar wird ein Hinweis als Klammer-Option `[geschrieben/kandidat]`.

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

### Falsch-Positive aus dem Rauschband (`PHONEM_MIN_SIM`)

Sind die akustischen Ähnlichkeiten aller Kandidaten niedrig (Noise-Band,
grob 0,35–0,65), gewinnt faktisch ein Zufallswort – im Test z. B.
`Gonarthrose → Anthrone`. Zwei Gründe:

1. **Teilstring-Artefakt:** „Anthrone" ist textuell NÄHER an „Gonarthrose"
   (Zeichen-Ähnlichkeit 0,545) als „Gonalgie" (0,455) – beide Textmaße
   (Levenshtein und Kölner-Code) bevorzugen es, weil „…narthro…se" überlappt.
2. **Längennormierung:** der kürzere Kandidat gewinnt im Sidecar-Score
   (bekannte Pathologie, siehe Konzept Schritt 5).

Gegenmittel: **`PHONEM_MIN_SIM`** (Default `0.6`) verlangt, dass der Kandidat
**absolut** eine Mindestähnlichkeit erreicht. Nur akustisch klar gestützte
Kandidaten lösen dann einen Hinweis aus; Rauschband-Treffer entfallen.
`PHONEM_MIN_SIM=0` schaltet die Prüfung ab.

### Der gemeinte Begriff fehlte in der Kandidatenliste (wichtigste Ursache)

Die Kandidatenvorauswahl (`prefilterCandidates`) läuft **textbasiert gegen das
geschriebene Wort** – und das ist ja gerade das *falsche*. Bei einem großen
Wörterbuch (10 000+ Terme) gibt es viele Textvarianten, die näher am falschen
Wort liegen als der gemeinte Begriff:

```
Gonarthrose (geschrieben) → Top-24-Kandidaten:
  Gonarthrosen, Gonarthroseart, Gonarthroskopie, Gonarthritis, …
  ← "Gonalgie" (Textähnlichkeit 0.455) fällt aus dem Top-24 heraus!
```

Ergebnis: Der akustisch perfekt passende Kandidat wird nie geprüft – obwohl die
Phone-Kette klar `ɡ ɔ n aɪ l ɡ iː` enthält.

**Fix:**

1. **`PHONEM_CANDIDATE_LIMIT`** (Default `300`) – großer Top-N, damit der
   gemeinte Begriff nicht abgeschnitten wird.
2. **Gemeinsamer Wortanfang** (≥ 3 Zeichen) ist ab jetzt ein *Aufnahmekriterium*:
   Terme wie „Gon…" werden immer mitgeschickt, auch wenn andere textuell näher
   liegen.
3. **`PHONEM_CANDIDATE_FLOOR`** (Default `0.25`).

Danach liefert der Sidecar für „Gonalgie" einen hohen akustischen Score
(z. B. 0.714) gegen das schwach passende Geschriebene (0.30) → Marge 0.41 →
Regel C (beide Fachbegriffe) → `[Gonarthrose/Gonalgie]`.

**Kosten:** mehr Wörter im `words`-Feld (G2P + Fenster-Matching im Sidecar).
Bei 300 Kandidaten ist die Sidecar-Zeit spürbar höher, bleibt aber deutlich
unter der Voxtral-Zeit.

**Grundsätzliche Grenze:** Textähnlichkeit gegen ein falsches Wort ist
prinzipiell unzuverlässig. Die saubere Lösung ist die Matcher-Härtung
(lokales Fenster + CTC-Posteriors, Konzept Schritt 5) – dann kann die
Vorauswahl entfallen.

**Ehrliche Grenze:** Ob „Gonalgie" oder „Anthrone" stimmt, entscheiden bei
diesem Wortpaar weder Textmaße (beide mögen Anthrone) noch die rohe
Sidecar-Ähnlichkeit zuverlässig. Die eigentliche Lösung ist die
**Matcher-Härtung** (lokales Fenster + CTC-Posteriors, Konzept Schritt 5).
Bis dahin gilt: Modus `detect` erzeugt nur einen **Vorschlag**, nie eine stille
Ersetzung – die Sicherheit ist also gewahrt, nur die Nützlichkeit noch begrenzt.

