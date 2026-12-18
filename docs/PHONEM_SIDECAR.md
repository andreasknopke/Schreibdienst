# Phone-Kanal: IPA-Alignment auf akustischen Phonemen

> Optionaler, additiver Kanal zur akustischen Gegenprüfung seltener Fachwörter.
> Konzept/Plan: `.scratch/phonem-ipa-matching/spec.md`.
> Umsetzung: `lib/phonemSidecar.ts` (Client), `lib/germanG2p.ts` (Graphem→IPA),
> `lib/ipaAlignment.ts` (artikulatorische Distanz + Alignment),
> `lib/phonemeMatcher.ts` (Entscheidungslogik, Stufe A + B),
> `lib/confusableDictionary.ts` (API-Fassade), `app/api/transcribe/route.ts`.

## Problem

Voxtral-Mini-3B **interpretiert** seltene Fachwörter statt sie phonetisch zu
schreiben: „Gonalgie" → „Gonarthrose", „Arteria" → „Atria", „Hausarzt" →
„Haushalt". Das textbasierte Matching kann das prinzipiell nicht auffangen – im
geschriebenen Text ist die akustische Evidenz bereits verloren.

Der frühere Ansatz (Kölner Phonetik auf IPA, `lib/phonemeCologne.ts`) war zu
grob: die KP wirft genau die Merkmale weg, die „Arteria" von „Atria"
unterscheiden (Länge, Vokalzahl, Koda-r), und liefert gleichzeitig
`code → Term`-Treffer über ein gleitendes Fenster, was zu vielen
Falsch-Positiven führte. Der aktuelle Weg vergleicht deshalb **Phone gegen
Phone** statt `Code gegen Code`.

## Idee: beide Seiten in IPA, dann artikulatorisch vergleichen

```
Chunk-Audio ──→ Voxtral (:8000)        → Text   ("Atria")
             └→ Phonem-Sidecar (:8002) → Phone  (ʃ t eː n oː z ə d ɛ ɐ a ɐ t eː ʁ i a …)
Text ──germanG2p──→ IPA-Kandidaten ("Atria" → a t ʁ ɪ a)
                                        │
                          ipaAlignment: globales Alignment der Phone-Kette
                          mit Wortgrenzen → Wortspanne für "Atria"
                                        ▼
                          phonemeMatcher: Distanz geschrieben vs. Alternativen
                                        ▼
                     ersetzt  |  Klammer-Option  |  unverändert
```

Zwei Bausteine machen das robust:

1. **`lib/germanG2p.ts`** – regelbasierte deutsche G2P, speziell für
   Fachwörter. Liefert pro Wort mehrere **Aussprachevarianten** (z. B.
   Koda-`r` als `ʁ` *oder* `ɐ`, Diphthong-Splits wie `aɪ` → `a ɪ`,
   `-tion` → `ts i oː n`). Genau diese Varianten erklären, warum ein
   CTC-Modell „Arteria" manchmal als `a ɐ t eː ʁ i a` und manchmal als
   `a r t eː ʁ i a` hört.
2. **`lib/ipaAlignment.ts`** – artikulatorische Kostendistanz zwischen Phonemen
   (Vokalhöhe/-länge/-rundung, Artikulationsort und -art, Koda-r-Familie) plus
   ein Needleman-Wunsch-Alignment der **kompletten** Phone-Kette gegen den
   Text. Das Alignment ist satzverankert: die Nachbarwörter liefern die
   Referenz, in der das kritische Wort liegt.

## Grundregel: abgestuft nach Sicherheit

Es gibt keine „alles oder nichts"-Ersetzung mehr, sondern drei Stufen:

| Situation | Aktion | Text |
|---|---|---|
| Akustik belegt klar die Alternative | `replace` | Wort wird still ersetzt |
| Akustik spricht leicht für die Alternative | `suggest` | Klammer-Option `[Atria/Arteria]` |
| Akustik stützt das geschriebene Wort / unklar | `keep` | unverändert |

Schwellen (`lib/phonemeMatcher.ts`):

| Konstante | Wert | Bedeutung |
|---|---|---|
| `CONFUSABLE_REPLACE_MAX_COST` | 0.32 | Kandidat muss so nah an der Akustik liegen |
| `CONFUSABLE_REPLACE_MIN_MARGIN` | 0.12 | … und so viel besser als das geschriebene Wort |
| `CONFUSABLE_SUGGEST_MAX_COST` | 0.45 | Obergrenze für eine Klammer-Option |
| `CONFUSABLE_SUGGEST_MIN_MARGIN` | 0.06 | Mindestvorsprung für eine Klammer-Option |

Wichtig: **beide** Begriffe (geschrieben *und* Alternative) werden auf
demselben Phone-Fenster bewertet. Nur der Vorsprung (`margin`) entscheidet –
nicht die absolute Distanz. Dadurch schlägt „Arteria" bei `a t ʁ ɪ a`-Akustik
nicht an (das ist Atria), bei `a ɐ t eː ʁ i a` aber deutlich.

## Stufe A – Verwechslungswörterbuch

`correctConfusableWords(text, phones, entries, { mode })`:

1. Wörter des Textes tokenisieren (`tokenizeTranscriptWithG2p`). Bindestrich-Komposita wie „Influenza-Infektion“ werden in Einzelwörter zerlegt, damit auch das enthaltene Schlüsselwort erkannt und geprüft wird.
2. Nur Wörter prüfen, die als Schlüsselwort im Wörterbuch stehen
   (`hasActiveConfusableWord` gated bereits den Sidecar-Aufruf).
3. Für jedes Vorkommen: Wortspanne bestimmen (Alignment, sonst proportionale
   Schätzung), geschriebene IPA-Varianten und die der Alternativen auf dem
   Fenster scoren, Entscheidung nach obiger Tabelle.
4. Ergebnis: `{ text, corrections, decisions, suggestions, coveredRanges }` –
   `coveredRanges` markiert die behandelten Textbereiche für Stufe B.

## Stufe B – generelle Abweichungsprüfung (optional)

`detectGeneralPhonemeDeviations(text, phones, { terms, coveredRanges })`
prüft **jedes** Wort – nicht nur die Schlüsselwörter – gegen die Akustik und
ergänzt ausschließlich Klammer-Optionen. Bewusst konservativ, weil hier kein
kuratiertes Schlüsselwort als Sicherheitsnetz existiert:

- bricht ab bei weniger als 3 Wörtern oder Alignment-Qualität < 0.5,
- ignoriert Wörter < 5 Zeichen, Funktionswörter (`COMMON_WORDS`) und alle
  Bereiche, die Stufe A schon behandelt hat (`coveredRanges`),
- verlangt **beide** sicheren Nachbaranker (`cost ≤ 0.30`); nur am Satzrand
  (ein Nachbar fehlt) genügt der vorhandene – das ist die zentrale
  False-Positive-Bremse,
- verlangt, dass das geschriebene Wort lokal auffällig ist
  (`writtenCost ≥ 0.16`), und bewertet Kandidaten **auf exakt demselben
  Fenster** (aus dem satzverankerten Alignment, nicht nachträglich gesucht),
- Kandidaten-Vorfilter: ähnliche Wortlänge (±4 Zeichen) und genügend gemeinsame
  Laute der Primäraussprache. Bewusst **kein** Anfangsbuchstabe – dorthin fallen
  die interessanten Verwechslungen (`Ödem`/`Atem`, `Zerebral`/`Cerebral`),
- maximal 3 Vorschläge pro Chunk, nie eine stille Ersetzung.

**Kandidatenbasis** sind die Begriffe des tatsächlich aktiven Wörterbuchs
(Standard, Abteilung, persönlich) – nicht das Verwechslungswörterbuch. Sonst
könnte Stufe B nichts finden, was Stufe A nicht ohnehin schon abdeckt. Deshalb
läuft sie nur im Set `medical` (im Alltags-Modus gibt es kein Fachwörterbuch).

Aktivierung: `PHONEM_GENERAL_CHECK=1` (Default: aus).

## Satzpunkt-Rettungsnetz (gesprochenes „Punkt")

Ein diktiertes Steuerwort darf nicht davon abhängen, welches STT-Modell auf
der Lane läuft: Voxtral setzt für „… Satz Punkt" korrekt „… Satz.", Cohere
(Cohere-Transcribe auf derselben vLLM-Lane) liefert dagegen „… Satz" – ohne
Wort und ohne Punkt. Akustisch ist die Äußerung identisch, deshalb entscheidet
hier die Phone-Kette (`lib/spokenPunctuation.ts`):

1. Der Schluss der Phone-Kette wird gegen die IPA-Varianten von „Punkt"
   (`p ʊ ŋ k t`) aligniert (artikulatorische Kosten aus
   `ipaAlignment`, maximal `SPOKEN_PERIOD_MAX_COST` = 0,25 pro Phone).
   Allophonische Abweichungen (ŋ→n, t→d) und ein akustisch verschmolzenes
   „Satzpunkt" (ein Phone mehr am Wortende) werden toleriert; ein anderes Wort
   („bunt", „spuckt") nicht.
2. Endet der Text nicht bereits mit `.`/`?`/`!`/`…`, wird ein Punkt ergänzt
   (`ensureTrailingPeriod`); ein nachlaufendes Komma/Semikolon wird ersetzt.
3. Endet der Text bereits auf „…punkt", wird **nichts** ergänzt – das
   entscheidet die Textseite: „Satz Punkt" übersetzt
   `applyOnlineDictationControlWords()` in einen Punkt, und echte Komposita
   (Schwerpunkt, Mittelpunkt, Doppelpunkt, Ausgangspunkt …) dürfen keinen
   Satzpunkt bekommen. Ergänzt wird also nur, wenn das Wort akustisch da ist,
   im Text aber komplett fehlt – genau der Cohere-Fall.

Das Rettungsnetz läuft online (Route nach der Verwechslungskorrektur) und
offline (`applyFinalPhonemCorrection`, auch wenn kein Verwechslungswort im
Text steht) – aber nur im Modus `full`; `detect` bleibt ein Trockenlauf ohne
Textänderung. Log: `[Transcribe] Satzpunkt aus Phonem ergänzt` bzw.
`[Phonem-Final] Satzpunkt ergänzt`.

## Schrägstrich-Rettungsnetz (gesprochenes „Schrägstrich")

Dasselbe Problem in einer zweiten Form: „Schrägstrich" schreibt Cohere nur mit,
wenn das Wort allein zwischen zwei Pausen steht. Zwischen zwei kurzen
Wörtern/Zahlen zieht das Modell die Äußerung zu einem Bindestrich zusammen:

| Diktiert | Cohere | Erwartet |
|---|---|---|
| `Der Wert ist 120 Schrägstrich 80` | `Der Wert ist 120-80.` | `… 120/80.` |
| `Männer Schrägstrich Frauen` | `Männer-Frauen` | `Männer/Frauen` |
| `Kinn Bindestrich Jugulum` | `Kinn-Jugulum` | `Kinn-Jugulum` (unverändert) |

Aus dem Text allein ist das nicht mehr auflösbar – beide Fälle ergeben `-`.
Akustisch sind sie klar verschieden (`ʃ ʁ ɛː k ʃ t ʁ ɪ ç` gegen
`b ɪ n d ə ʃ t ʁ ɪ ç`), deshalb entscheidet wieder die Phone-Kette:

1. `findSpokenWordOccurrences()` zählt die „Schrägstrich"-Vorkommen in der
   Kette (Alignment wie beim Satzpunkt, `SPOKEN_SLASH_MAX_COST` = 0,25,
   ein Phone mehr am Wortende erlaubt, nie weniger). Ein billiger
   Start-Phone-Vorfilter hält das auch bei 15-Minuten-Diktaten schnell.
2. Bereits abgebildete Schrägstriche im Text (Wort „Schrägstrich" **oder**
   `/`) werden gegengerechnet. Bleibt ein Überschuss, wurde mindestens einer
   akustisch diktiert, im Text aber als `-` geschrieben.
3. Von den Bindestrichen zwischen zwei Wortzeichen (`120-80`, `120 - 80`,
   `Männer-Frauen`) wird der umgewandelt, dessen relative Textposition am
   besten zur relativen Position des gesprochenen Wortes in der Phone-Kette
   passt – so bleibt ein echtes Kompositum (`Kinn-Jugulum`) stehen, wenn
   daneben ein Schrägstrich diktiert wurde.

Greift online (Route) und offline (`applyFinalPhonemCorrection`), nur im Modus
`full`. Log: `[Transcribe] Schrägstrich aus Phonem gesetzt` bzw.
`[Phonem-Final] Schrägstrich gesetzt`.

Steht das Wort doch im Transkript, übernimmt die Textseite: `Schrägstrich` →
`/` in `formattings/control-words.ts`, `formattings/online-commands.ts`
(Typ `slash`) und `applyOnlineDictationControlWords()`; `cleanupFormatting()`
zieht die Leerzeichen um den Schrägstrich zusammen
(`Morgens / abends` → `Morgens/abends`).

## Dosierschema-Rettungsnetz („eins null null")

Medikationen werden ziffernweise diktiert: „eins null null", „einhalb null
null", „eins eins eins". Das STT macht daraus „1,00"/„100", „,500"/„1,500"
oder „111". Aus dem Text allein ist das nicht von Dezimalzahlen zu
unterscheiden – in der Phone-Kette fehlt das gesprochene „komma".

`lib/spokenDosage.ts` sucht drei aufeinanderfolgende Slot-Wörter (0–9 bzw.
`einhalb`/`halb`) und formatiert sie als `1-0-0`, `1/2-0-0`, `1-1-1`. Die
Zuordnung passiert nur, wenn die Anzahl gesprochener 3-Slot-Schemata der
Anzahl der Schema-Kandidaten im Text entspricht (`x-y-z` bzw. die typischen
STT-Verfälschungen). Im Abschnitt „Medikation" (Überschrift auch mitten in
einer Zeile oder mit Kontrollwort „Doppelpunkt", bis zur nächsten Überschrift)
gilt jedes solche Token als Kandidat; außerhalb des Abschnitts nur direkt nach
einer Dosis-Einheit (`mg`, `IE`, `Tropfen` …). Die Einheiten-Regel trägt den
Online-Pfad, wo der Abschnittstitel oft in einem früheren VAD-Chunk steckt.
Einzelne Medikamenteneinträge ohne Titel funktionieren so ebenfalls.

Die Phone-Kette wird für dieses Rettungsnetz eigenständig aufbereitet, weil
das CTC-Modell bei seltenen Vokalen unbekannte Tokens ausgibt (`null` →
`n ?? l`). Jedes Token, das unser IPA-Vokabular nicht kennt (`??`, aber auch
z. B. X-SAMPA-artige `U`/`aI` oder `ɵ`), bleibt als Joker erhalten und passt
auf jedes Phone zu Kosten 0; ohne ihn schrumpfte „null" auf `n l` und die
Kosten überschritten die Schwelle. Pausen-/Grenztokens (`<…>`, `|`, `sp`,
`sil`) werden verworfen. Pro Slot werden alle passenden Längen behalten (nicht
nur die günstigste), damit „eins" (`aɪ n s`, bei CTC auch `aɪ n ts`) neben
„ein" (`aɪ n`) bestehen kann und „eins eins null" als `1-1-0` statt `1-1-2`
aufgelöst wird. Die Schwellen sind eng (`SPOKEN_DOSAGE_MAX_COST` = 0,10),
weil kurze Zahlwörter sonst in längeren Wörtern wie „Olmesartan" oder
„dreißig" zufällig treffen. Phonem-Kosten werden zwischengespeichert, damit
auch lange Offline-Ketten (mehrere Tausend Phone) schnell bleiben.

Joker-Slots werden zusätzlich gegen die **erkannte Zahl im Text** abgeglichen:
Weil `?` auf jedes Phone zu Kosten 0 passt, könnte `aɪ n s aɪ n s ? ? ?`
sonst als `1-1-0` („null" auf drei Joker) gelesen werden, obwohl im Text
`111` steht. Bei einer wildcard-basierten Abweichung wird der Treffer mit dem
Hinweis aus der Textzahl (`111` → `1-1-1`, `100`/`1,00` → `1-0-0`) neu
aufgelöst. Scheitert das, bleibt der Text unverändert
(`erkannte Zahl widerspricht Joker-Slot im gesprochenen Schema`), statt
falsch umzuschreiben. Mehrdeutige Kandidaten (`1,500`, `,500`, `12.000`)
liefern keinen Hinweis; ohne Joker bleibt die Akustik maßgeblich.

Greift online (Route) und offline (`applyFinalPhonemCorrection`), nur im Modus
`full`. Log: `[Transcribe] Dosierschema aus Phonem gesetzt` bzw.
`[Phonem-Final] Dosierschema gesetzt`. Bleibt es aus, nennt die Zeile
`[Phonem-Final] Dosierschema nicht gesetzt: … (X gesprochen, Y im Text)`. Stehen
Kandidaten im Text, aber die Kette liefert kein Schema, folgt
`[Phonem-Final] Dosierschema-Hinweis: letzte 160 von N Phones: …` mit dem
Kettenende (dort steht „Medikation bei Entlassung").

## Ablauf im Request (`app/api/transcribe/route.ts`)

1. Bei aktivem Sidecar im Modus `full` (oder `PHONEM_LOG_PHONES` bzw.
   `PHONEM_GENERAL_CHECK` im Set `medical` mit gefülltem Wörterbuch) wird
   `startPhonemize(file)` **parallel** zur Transkription gestartet
   (Phone-Kette ist textunabhängig → keine zusätzliche Stop-Verzögerung).
   Die Kette wird auch für das Satzpunkt-Rettungsnetz gebraucht.
2. Nach Voxtral: Stufe A über `correctConfusableWords(..., { mode: phonemMode() })`.
3. Danach (wenn aktiv) Stufe B – **auf dem unveränderten Transkript**, damit die
   Zeichen-Offsets der `coveredRanges` aus Stufe A gültig bleiben.
4. **Beide Stufen editieren denselben Originaltext.** Die Änderungen werden
   gemeinsam über `applyPhonemeEdits()` eingesetzt; überlappende Edits werden
   übersprungen. Würde Stufe B auf dem bereits von Stufe A geschriebenen Text
   laufen, stimmten ihre Offsets nicht mehr – Folge wären doppelte oder
   verschachtelte Klammern wie `[Atria/[Atria/Arteria]]`.
5. Antwort enthält zusätzlich `phoneticDebug` (Kurzstatistik) und – falls
   vorhanden – `phoneticPhones` / `phoneticSuggestions` für die Diagnose. Die
   Phone-Kette wird auch dann mitgeschickt, wenn der Wörterbuch-Abgleich wegen
   fehlendem Schlüsselwort übersprungen wurde, der Sidecar aber für die
   Rettungsnetze lief. Ein nicht gestarteter Prefetch (z. B. `PHONEM_MODE=detect`)
   steht als Grund in `phoneticDebug`.
6. Zum Schluss die Rettungsnetze (siehe oben) auf dem
   verwechslungskorrigierten Text: erst „Schrägstrich", dann „Punkt", dann
   Dosierschema.

Das Performance-Gate betrifft nur den **Wörterbuch-Abgleich**: Der läuft
weiterhin nur, wenn ein Schlüsselwort im Text steht (oder Diagnose-Mode/Stufe B
aktiv sind). Die Phone-Kette selbst wird im Modus `full` immer geholt – sie
läuft parallel zur Transkription und kostet keine Stop-Verzögerung.

## Offline-Modus (Double-Precision + Re-Correct)

Dieselben `PHONEM_*`-Variablen und dieselbe Engine gelten für die
Offline-Diktatverarbeitung – mit einem entscheidenden Unterschied im
Zeitpunkt: Die Phonem-Korrektur läuft dort als **allerletzter Schritt** –
nach dem Double-Precision-Judge (Merge zweier STTs durch das LLM) und nach
der finalen LLM-Korrektur.

Warum? Im Double-Precision-Modus (WhisperX + Voxtral) kann ein STT das Wort
korrekt erkannt haben, das Judge-LLM beim Merge aber trotzdem die falsche
Variante wählen. Im Text ist die akustische Evidenz dann schon verloren –
erst der Abgleich gegen die Phone-Kette am Ende kann den Fehler noch
korrigieren.

Umsetzung:

- `lib/phonemCorrection.ts` – `startPhonemPrefetch()` startet die
  Phone-Kette früh parallel zur Transkription (textunabhängig);
  `applyFinalPhonemCorrection()` wendet Stufe A (+ optional Stufe B) auf den
  finalen Text an. Best-effort wie online: jeder Fehler → Text unverändert.
  Hier hängen auch die Rettungsnetze für „Schrägstrich" und „Punkt" (siehe
  oben), die ohne Verwechslungswort als einzige Phonem-Auswertung laufen.
- Lange Diktate (2–15 min):
  - Nach der FFmpeg-Normalisierung zerlegt `splitPcmWavIntoChunks()` die
    PCM-WAV-Datei in überlappende 30-s-Chunks (1 s Überlappung) und ruft den
    Sidecar mit eigenem Offline-Timeout (`PHONEM_OFFLINE_TIMEOUT_MS`, Default
    30 000 ms je Chunk) ab; `mergeChunkPhonemResults()` fügt die Phone über
    `frames`-Zeitstempel überlappungsfrei wieder zusammen. Fällt ein Chunk
    aus (Timeout/503), wird er einmal wiederholt und der Ausfall geloggt
    (`[Phonem-Final] Chunk i/n ohne Phone …`) – sonst verschwänden still 30 s
    Phone-Kette, z. B. genau die Medikationsliste.
  - Ab 500 000 DP-Zellen schaltet `alignTranscriptToPhones()` automatisch in
    ein gebandetes Needleman-Wunsch-Alignment (`alignBanded`) mit
    vorberechneter Kosten-Tabelle – skaliert linear bis >15 min Diktatlänge.
- `lib/dictationProcessor.ts` – Prefetch direkt nach dem Audio-Load, finale
  Korrektur nach `correctText`, ChangeScore wird erst danach berechnet.
- `app/api/offline-dictations/recorrect/route.ts` – gleiche Logik in der
  Nachkorrektur, damit ein Re-Correct die Phonem-Ersetzungen nicht zurücksetzt.
- Protokoll: neuer `correction_type 'phonem'` in `correction_log`
  (geschrieben, sobald der Sidecar Phone geliefert hat – auch ohne
  Textänderung, `metadata.unchanged`), sichtbar im Korrekturprotokoll-Viewer
  inkl. Ersetzungen, Klammer-Vorschlägen, Debug-Kurztext und Phone-Kette.

## Fallback

Strikt best-effort, niemals Voraussetzung:

- Kein `PHONEM_SIDECAR_URL` oder `PHONEM_MODE=off` → Feature aus.
- Sidecar weg / Timeout / 503 → keine Phone, keine Hinweise.
- Jeder Fehler ist gekapselt; der Textpfad bleibt unverändert.

## Modus

- `full` (**Default**): akustisch belegte Alternativen ersetzen das Wort.
- `detect`: Trockenlauf – gleiche Erkennung, aber nur Klammer-Option
  (`[Atria/Arteria]`) statt stiller Ersetzung. Zum Prüfen/Vergleichen.
- `off`: Kanal aus.

## Sichtbarkeit / Diagnose

- **Server-Log** (`[Confusable] …`): Phone-Kette sowie **jede** Entscheidung –
  auch `keep` – mit `written`, `candidate`, `margin` und dem bewerteten
  Phone-Ausschnitt (`slice=[…]`). Genau daran lässt sich im Echtbetrieb
  ablesen, *warum* eine Korrektur ausgeblieben ist, und die Schwellen lassen
  sich datenbasiert nachjustieren.
- **`[General] …`**: Klammer-Optionen aus Stufe B mit denselben Kennzahlen.
- **Diagnose-Mode `PHONEM_LOG_PHONES=1`:** umgeht das Gate – die vollständige
  Phone-Kette erscheint bei jedem Chunk im Server-Log.
- **Offline-Korrekturprotokoll:** Für jedes Diktat, bei dem der Sidecar
  tatsächlich geantwortet hat, wird ein `phonem`-Eintrag geschrieben – auch
  ohne Textänderung (`metadata.unchanged = true`). Er enthält die Phone-Kette,
  den Debug-Befund (inkl. Dosierschema-Status) und die Entscheidungen. Beim
  erneuten Transkribieren (`retranscribe`) werden die alten Protokolle
  gelöscht und der neue Eintrag neu angelegt; `recorrect` schreibt ihn
  ebenfalls.
- **Client:** `phoneticDebug`, `phoneticPhones`, `phoneticSuggestions` in der
  Antwort (Browser-Konsole).

## Sidecar-API (verifiziert)

- `GET /health` → `{"status":"loading"|"ok", "g2p": bool, "vocab_tokens": 388}`
  (`g2p` ist nicht erforderlich).
- `POST /v1/phonemize` (multipart: `file` [nur .wav, 16 kHz mono])
  → `{ "phones": [...], "frames": [...], "dur": 3.0, "infer_s": 0.78, "rtf": 0.26 }`
  `frames` sind **absolute** Sekunden (inkl. `start`), Schritt 0,02 s.

Es wird **nur** `file` gesendet – kein `words`, keine Kandidaten, keine
Wortliste. Die Sidecar-API bleibt damit unverändert; die gesamte Logik liegt
im Repo (TypeScript).

## Grenzen

- Die G2P ist regelbasiert, kein Lexikon: exotische Terme können eine falsche
  Variante erzeugen. Deshalb wird immer gegen **mehrere** Varianten gescort
  und nur der Vorsprung gegenüber dem geschriebenen Wort bewertet.
- Das Alignment braucht Kontext. Ein einzelnes Wort ohne Nachbarn hat keine
  Anker – dann greift die proportionale Schätzung (Stufe A) bzw. Stufe B
  schaltet sich ab.
- Stufe B ist ein weicher Kanal: Sie kann nur Vorschläge machen, nie
  entscheiden. Vor dem Feldeinsatz kalibrieren.
- Die Rettungsnetze setzen voraus, dass der Sidecar das Wort („Punkt",
  „Schrägstrich") überhaupt hört. Ein am Chunk-Rand abgeschnittenes /t/ kann
  den Treffer verhindern – dann bleibt es beim bisherigen Verhalten (kein
  Punkt bzw. weiterhin `-`).
- Das Schrägstrich-Rettungsnetz braucht einen Bindestrich zwischen zwei
  Wortzeichen. Steht im Transkript stattdessen das Wort „Schrägstrich",
  erledigt das die Textseite; steht dort ein Bindestrich ohne jede
  Schrägstrich-Akustik, bleibt er stehen.
- Pflege: neue Phone-Token in `lib/ipaAlignment.ts` (`CONSONANTS` / `VOWELS`)
  und Buchstabenregeln in `lib/germanG2p.ts` ergänzen.
- `lib/phonemeCologne.ts` und `lib/audioPhoneticMatch.ts` (Kölner Phonetik)
  werden vom Verwechslungs-Pfad **nicht mehr** verwendet; sie bleiben für die
  bestehenden Tests/Referenzen im Repo.
