# Feature: Phonem-Sidecar — akustische Evidenz parallel zu Voxtral

> Implementierungsvorschlag. Beschreibt das Problem, die verifizierten Grenzen
> der aktuellen Kette, die Architektur und den schrittweisen Umsetzungsplan.
> Basis: Messungen auf der Spark vom 01.10.2026 (Details in jedem Abschnitt).

## Kurzbeschreibung

Voxtral-Mini-3B **interpretiert** seltene Fachwörter, statt sie phonetisch zu
schreiben: „Gonalgie" → „Gonarthrose", „Hausarzt" → „Haushalt",
„Vorstellung" → „Forschung", „Hämaturie" → „Hämatorie". Im medizinischen
Kontext ist das eine **Diagnoseänderung**, nicht bloß ein Tippfehler.

Das phonetische Matching (Kölner Phonetik) kann das prinzipiell nicht
auffangen: es arbeitet auf dem **Text**, und genau dort ist die akustische
Evidenz bereits verloren. Es gibt nur einen Ort, an dem sie noch existiert —
im Audio.

Dieses Feature hängt ein zweites, sehr kleines Modell **parallel** an dieselbe
Chunk-Verarbeitung: ein CTC-Phonem-Modell, das aus demselben Audio die
**Phone** liefert. Damit existieren zwei unabhängige Kanäle, und der
Phone-Kanal kann entscheiden, ob die Akustik das von Voxtral geschriebene Wort
überhaupt stützt.

## Abgrenzung

- **Voxtral bleibt Quelle für allen Text.** Der Phone-Kanal schreibt niemals
  Fließtext um, er liefert nur Evidenz zu *einzelnen Wörtern*.
- **Kein neues Cloud-Ziel, keine neuen Ports nach außen.** Das Modell läuft
  lokal auf der Spark, im selben LAN wie der bestehende Voxtral-Endpunkt.
  Das Audio verlässt den Trust-Boundary der heutigen Transkription nicht.
- **Keine harte Abhängigkeit.** Fällt der Sidecar aus, verhält sich die
  Pipeline exakt wie heute (der Phone-Pass entfällt still).
- **Nicht Teil dieses Features:** Fine-Tuning, Änderung der Kölner Phonetik,
  Änderung der LLM-Korrektur-Prompts.

## Motivation in Zahlen (gemessen, nicht geschätzt)

### Warum Kölner Phonetik hier an die Grenze kommt

Die vorhandene Implementierung (`lib/phoneticMatch.ts`, Funktion
`colognePhonetic`) entfernt — wie die Standard-KP — alle Nullen außer der
ersten, also **alle Vokale außer im Anlaut**:

| Paar | KP-Code links | KP-Code rechts | Text-Ähnlichkeit | KP-Ähnlichkeit |
|---|---|---|---|---|
| Hämaturie / Hämatorie | `0627` | `0627` | 0,90 | **1,00 (Kollision)** |
| Rektumkoprostase / „Rectum Koprostaze" | `7426417828` | `7426417828` | 0,88 | **1,00 (Kollision, gewollt)** |
| Gonalgie / Gonarthrose | `4654` | `467278` | 0,45 | **0,33** |
| Hausarzt / Haushalt | `0878` | `0858` | 0,63 | 0,75 |
| Vorstellung / Forschung | `3782564` | `37864` | 0,55 | 0,71 |

Zwei verschiedene Aussagen stecken darin:

1. **Die Kollision bei Hämaturie/Hämatorie** entsteht durch die
   Vokaltilgung. Der einzige phonetische Unterschied (u vs. o) ist im Code
   nicht mehr vorhanden; die Text-Ähnlichkeit (0,90) liegt über allen
   Schwellwerten in `getSimilarityThreshold`. Diese Klasse ist mit
   textbasiertem Matching **prinzipiell** nicht entscheidbar.
2. **Gonalgie/Gonarthrose liegt mit 0,33 unter dem eigenen Warn-Schwellwert
   0,35** (`PHONETIC_ENTRY_WARNING_THRESHOLD`). Das System sagt also selbst,
   dass dieser Eintrag phonetisch nicht erreichbar ist — genau der Fall, in
   dem die Substitution passiert.

### Was der Phone-Kanal bereits leistet

Clipe `000074_000.wav` (Facharztbrief, 27,7 s), CTC-Phoneme gegen G2P-Referenzen,
Ähnlichkeit auf Phonem-Ebene (`1 − Levenshtein/max(Länge)`):

| Paar | exakt | mit Vokalklassen | Urteil |
|---|---|---|---|
| Hausarzt / Haushalt | 0,71 / 0,57 | 0,71 / 0,57 | **korrekt gewinnt** |
| Hämaturie / Hämatorie | 0,67 / 0,67 | **0,78 / 0,67** | **korrekt gewinnt** (KP: Patt) |
| Fachklinik / Fachhimmels | 0,44 / 0,38 | 0,44 / 0,38 | korrekt, dünner Abstand |
| Coxalgie / Coxarthrose | 0,38 / 0,36 | 0,38 / 0,36 | korrekt, sehr dünn |
| Gonalgie / Gonarthrose | 0,43 / 0,40 | 0,43 / 0,40 | korrekt, zu dünn zum Auslösen |
| Arthralgie / Atralin | 0,50 / 0,71 | 0,50 / 0,71 | **falsch** |
| Vorstellung / Forschung | 0,44 / 0,67 | 0,44 / 0,67 | **falsch** |
| Dysphagie / Dysphil | 0,43 / 0,67 | 0,43 / 0,67 | **falsch** |

**5 von 8 korrekt** mit dem aktuellen, bewusst einfachen Matcher. Die drei
Niederlagen haben ein gemeinsames Muster: der *kürzere* Falschkandidat gewinnt
durch die Längennormierung im Nenner (`Forschung` 2 Fehler / 6 Phone vs.
`Vorstellung` 5 / 9). Ohne Behebung dieses Musters (Abschnitt „Matcher")
darf nichts automatisch ersetzt werden.

### Kosten

Gemessen im Container auf der GB10 (Voxtral lief parallel):

| Kanal | 2 s | 3 s | 6 s | 12 s | 27,7 s |
|---|---|---|---|---|---|
| Voxtral (temp 0) | 0,81 s | 1,16 s | 2,17 s | 4,11 s | 7,0 s |
| Phonem-CTC | — | **0,45 s** | — | — | **0,46 s** (RTF 0,016) |

CTC ist nicht-autoregressiv: ein Forward-Pass, kein Sampling. 4 Chunks à 3 s
parallel: 1,55 s Wanduhr (≈7,7× Echtzeit aggregat). Speicher: ~2 GB VRAM für
300 M Parameter in fp16.

## Verifizierte Grenzen der vLLM-Schnittstelle (Grundlage der Architektur)

Alle Punkte am laufenden Dienst geprüft (Image `voxtral-vllm-dgx:v25-fixed`,
vLLM 0.25.1, Modell `mistralai/Voxtral-Mini-3B-2507`):

- **`prompt` und `hotwords` sind wirkungslos.** `TranscriptionRequest` kennt
  beide Felder, die Voxtral-Implementierung wertet sie aber nicht aus:
  Ausgabe mit Wortliste ist **byte-identisch** zur Baseline. Der Kommentar in
  `app/api/transcribe/route.ts` („verursacht Halluzinationen") beschreibt eine
  ältere Beobachtung — heute ist der Effekt messbar *null*.
- **`n` liefert keine Alternativen** (HTTP 200, genau ein `text`).
- **Kein `logprobs`/Token-Feld** im Transkriptions-Protokoll; `verbose_json`-
  `segments`/`words` bleiben bei Voxtral leer.
- **`temperature` wirkt korrekt** (nicht überschrieben): temp 0 → zwei Läufe
  byte-identisch; temp 1.0 → deutlich anders. Der `temperature=0.0,
  max_tokens=1`-Aufruf in `vllm/entrypoints/speech_to_text/base/serving.py:220`
  betrifft nur die interne Sprachtenerkennung.
- **Topologie:** vLLM lauscht auf `127.0.0.1:8001` *innerhalb* des Containers;
  nach außen veröffentlicht ist nur der Proxy auf `:8000`
  (`voxtral_vllm_proxy.py`). Der Proxy reicht derzeit nur
  `file/model/language/response_format/temperature` weiter. Direkte Aufrufe
  gegen `:8001` von außen laufen in HTTP 000.

**Konsequenz:** Es gibt keinen Weg, Phone über die vLLM-Schnittstelle zu
bekommen (`TranscriptionResponse` = `{text, usage}`). Der Phone-Kanal muss ein
**zweites Modell** sein — und die Weiterleitung zusätzlicher Felder im Proxy ist
für dieses Feature nicht nötig, aber als separater kleiner Fix sinnvoll.

## Architektur

```
                      ┌─────────────────────────────┐
   Chunk-Audio  ──────┤  Next.js: /api/transcribe   │
   (client)           │  (bestehender Pfad)         │
                      └───────┬─────────────┬───────┘
                              │             │  parallel, best-effort
                              ▼             ▼
                   ┌──────────────┐   ┌──────────────────────┐
                   │ Voxtral :8000│   │ Phonem-Sidecar :8002 │
                   │ (vLLM/Proxy) │   │ CTC, IPC, kein LLM   │
                   └──────┬───────┘   └──────────┬───────────┘
                          │ Text                 │ Phone + Frames
                          ▼                      ▼
                   ┌────────────────────────────────────────┐
                   │  Wörterbuch → KP-Matching (wie heute)  │
                   │  + NEU: Phone-Arbiter (Regeln unten)   │
                   └────────────────────────────────────────┘
```

### Bausteine

1. **Phonem-Sidecar** (`:8002`) — CTC-Modell
   `facebook/wav2vec2-lv-60-espeak-cv-ft` (300 M, multilingual, **IPA**-Vokabular).
   API: `GET /health`, `POST /v1/phonemize` (multipart: `file`, optional
   `start`, `dur`, optional `words`-Liste für eine Rangliste).
   Antwort: `{phones, frames, dur, infer_s, rtf, candidates?}`.
   Vorhandene Referenzimplementierung: `~/voxtral-phonemizer/sidecar_server.py`
   auf der Spark (läuft im voxtral-vllm-dgx-Image, GPU).
2. **G2P** für Kandidatenwörter — in der Referenzimplementierung per
   `ctypes` gegen `libespeak-ng.so.1` (Datenverzeichnis
   `/usr/lib/aarch64-linux-gnu/espeak-ng-data`). Auf der Spark vorhanden, kein
   pip-Paket nötig. Für den Node-Dienst: entweder Kandidaten-Phone
   **vorbestimmen und in der DB cachen** (empfohlen, siehe Schritt 4) oder den
   Sidecar um einen `/v1/g2p`-Endpunkt erweitern.
3. **Phone-Arbiter** in `lib/` — neue Datei `lib/audioPhoneticMatch.ts`,
   die aus `(text, phoneChain, dictionaryIndex)` die Vorschläge berechnet.

## Entscheidungsregeln (Kern des Features)

Für jeden Span, in dem ein verdächtiges Wort W steht, mit Kandidatenterm T aus
dem Wörterbuch:

| Fall | Bedingung | Aktion |
|---|---|---|
| **A — Unsinnswort** | W ist kein attestiertes Wort *und* `s_phone(T) − s_phone(W) ≥ Δ` | **ersetzen** (`matchType: 'audio-phonetic'`), wie bisher beim KP-Matching |
| **B — reales Wort** | W ist ein echtes Wort, `s_phone(T) − s_phone(W) ≥ Δ` | **nicht ersetzen**, sondern Option anbieten: `[W\|T]` (bestehende Bracket-Konvention, `bracketOptionSplit.ts`) |
| **C — zwei Fachbegriffe** | W und T sind beide attestierte medizinische Begriffe | **nur markieren** (`[???]`), niemals automatisch tauschen — Diagnosesicherheit |
| **D — Marge zu klein** | `|s_phone(T) − s_phone(W)| < Δ` (Startwert Δ = 0,15) | keine Aktion |

**Warum Fall B keine stille Ersetzung ist:** „Haushalt" ist ein legitimes
deutsches Wort. Eine Wort-Ebene-Regel („Haushalt → Hausarzt" als
Wörterbucheintrag) würde jeden echten Haushalt umschreiben. Der Phone-Kanal
entscheidet dagegen **pro Vorkommen**, weil jedes Chunk seine eigene akustische
Evidenz hat. Der Kanal feuert deshalb nur, wenn Akustik und Text sich
widersprechen — ein echter „Haushalt" erzeugt eine Phone-Kette `h aʊ s h a l t`
und damit keinen Vorschlag.

## Umsetzungsplan

### Schritt 1: Sidecar betriebsbereit machen (kein App-Code)
**Ziel**: `:8002` ist im LAN erreichbar und überlebt Reboots.
- Referenzdateien von der Spark übernehmen (`sidecar_server.py`,
  `phonemize_ctc.py`, `g2p_espeak.py`, `match_phones.py`) — siehe
  „Referenzen" unten.
- Als Dienst betreiben (Container + systemd-Unit, analog zu
  `voxtral-vllm.service`), mit `HF_HUB_OFFLINE=1` auf den vorhandenen
  Modell-Cache, `--gpus all`, Healthcheck auf `/health`.
- **Test**: `curl :8002/health` → `{"status":"ok"}`; ein 3-s-Chunk liefert
  ~40–50 Phone in < 1 s.

### Schritt 2: Kandidaten-Liste verfügbar machen
**Ziel**: Für ein gegebenes Wort ist die Liste möglicher Terme *mit Phone*
abrufbar.
- `PhoneticDictEntry` um `correctPhones?: string[]` erweitern.
- Phone einmalig berechnen und **in der DB speichern** (nicht pro Request).
  Entweder per Node-G2P oder über einen `/v1/g2p`-Endpunkt des Sidecars.
- **Test**: Ein Dictionary-Refresh füllt `correctPhones` für alle Einträge;
  ein Unit-Test vergleicht die Phone-Strings für bekannte Wörter
  (`Arthralgie` → `a ɾ t ɾ a l ɡ iː`-Familie).

### Schritt 3: Parallel-Dispatch im Transcribe-Pfad
**Ziel**: Chunk-Audio geht zusätzlich an `:8002`, ohne den Textpfad zu
verlangsamen oder zu gefährden.
- In `app/api/transcribe/route.ts` (Voxtral-Local-Zweig) **vor** dem
  Voxtral-`fetch` einen `Promise` für den Sidecar starten und **nach** dem
  Voxtral-Response mit `Promise.allSettled` einsammeln — der Sidecar darf nie
  einen 500er im Textpfad erzeugen.
- Request-Timeout ~2 s, Fehler → `phones = null` (Pipeline läuft wie heute).
- Feature-Flag `PHONEM_SIDECAR_URL` (leer = aus).
- **Test**: Mit abgeschaltetem Sidecar ist die Antwort byte-identisch zu heute;
  mit laufendem Sidecar steigt die Latenz um < 0,5 s bei 3-s-Chunks.

### Schritt 4: Phone-Arbiter (`lib/audioPhoneticMatch.ts`)
**Ziel**: Die Regeln A–D als reine, testbare Funktion.
- Eingabe: `{ text, phones, frames, chunkStartS, index }`; Ausgabe:
  `{ operations: AudioPhoneticOperation[] }`.
- Kandidaten aus Schritt 2, Kandidaten-Phone aus der DB.
- Ähnlichkeit über `collapseVowels` (Vokalklassen, Länge kollabiert) —
  ohne diesen Schritt bleibt Hämaturie/Hämatorie ein Patt.
- **Test**: Unit-Tests über die acht Paare aus der Tabelle oben; erwartete
  Siege: Hausarzt, Hämaturie, Fachklinik, Coxalgie. Die drei Niederlagen
  müssen **als bekannte Schwäche** als Test dokumentiert sein (siehe
  „Matcher" — sie sind erst nach Schritt 5 auflösbar).

### Schritt 5: Matcher härten (Voraussetzung für Δ)
**Ziel**: Die drei Niederlagen beseitigen, damit die Marge belastbar wird.
1. **Lokal statt global suchen**: Wortposition aus Voxtrals Text schätzen und
   nur im Zeitfenster ±1 s suchen (behebt die Längennormierungs-Pathologie).
2. **CTC-Posteriors** statt Argmax-Ketten: Mittelwert der Log-Probabilities
   über die Phone des besten Fensters als Score.
3. **Längenkontrolle**: Fensterlänge an Referenzlänge koppeln, Abweichung
   bestrafen.
- **Test**: Siegquote über die acht Paare muss von 5/8 auf ≥ 7/8 steigen,
  sonst bleibt das Feature auf „nur melden" (Fall A ohne Ersetzung).

### Schritt 6: Falsch-Positiv-Rate messen (Freigabe-Kriterium)
**Ziel**: Bevor irgendetwas sichtbar wird, muss die Rate belegt sein.
- Über **alle Vorkommen der realen Wörter** aus dem Testkorpus (Haushalt,
  Forschung, Vorstellung, Hausarzt …) den Arbiter laufen lassen und zählen,
  wie oft er fälschlich einen Vorschlag macht.
- **Kriterium**: < 2 % der Vorkommen erzeugen einen Vorschlag, und kein
  Vorschlag widerspricht dem offensichtlichen Kontext.
- Erst danach Option B aktivieren; Fall A (Unsinnswörter) darf früher live.

### Schritt 7: A/B „Sampling vs. Arbiter"
**Ziel**: `temperature 0.7` in `route.ts` überprüfbar machen.
- Der Wert wurde eingeführt, weil Greedy auf gängige Begriffe „schnappt".
  Mit Arbiter könnte Greedy (deterministisch!) wieder sinnvoll sein.
- Vergleich auf dem Testkorpus: (a) temp 0.7 ohne Arbiter, (b) temp 0 ohne
  Arbiter, (c) temp 0 + Arbiter. Metrik: WER + Anzahl korrigierter
  Fachbegriffe + Anteil markierter Stellen.
- **Nebenbefund der Messung**: bei temp 0,5 waren 10 von 10 Läufen desselben
  Chunks verschieden; „Hausarzt" kam nur in 2 von 11 Varianten vor. Der heutige
  Workaround macht den Textkanal also stochastisch — der CTC-Kanal ist
  deterministisch und damit als Schiedsrichter stabiler.

## Akzeptanzkriterien

- [ ] `:8002` läuft als Dienst, überlebt Reboot, `/health` = 200, LAN-only.
- [ ] Abschaltung des Sidecars verändert die Transkription **nicht** (Bit-Vergleich).
- [ ] Latenzzuwachs < 0,5 s pro 3-s-Chunk im Live-Diktat.
- [ ] Regel A ersetzt nur Nicht-Wörter; Regel B/C erzeugen Optionen/Markierungen,
      niemals stille Ersetzungen attestierter Wörter.
- [ ] Falsch-Positiv-Rate < 2 % über alle Vorkommen realer Wörter.
- [ ] Siegquote des Matchers ≥ 7/8 auf dem Referenzpaar-Set (nach Schritt 5).
- [ ] Audio verlässt das LAN nicht; keine neuen externen Endpunkte.

## Risiken und offene Punkte

- **Matcher-Reife**: aktuell 5/8. Ohne Schritt 5 ist Δ nicht belastbar — bis
  dahin nur melden, nicht ersetzen.
- **Near-Homophone** (G2P-Ähnlichkeit > 0,85, z. B. Hämaturie/Hämatorie):
  Phone allein reicht nicht überall; dort entscheidet die **Termliste**,
  welches Wort überhaupt existiert. Die Termliste muss also das *korrekte*
  Wort enthalten — bei unsicherer Rechtschreibung ggf. beide Schreibweisen
  als Eintrag mit explizitem `phoneticMinSimilarity`.
- **Domain-Shift**: das Phonem-Modell ist auf CommonVoice-Lesesprache
  trainiert. Diktat ist ein anderer Stil. Für phonetische *Ähnlichkeits*-
  vergleiche reicht es, für eine wörtliche Transkription nicht.
- **Alphabet-Mapping**: Modell- und G2P-Ausgabe müssen dieselbe IPA-Familie
  sein (hier: eSpeak-IPA). Beim Wechsel des Phonem-Modells prüfen.
- **Voraussetzung klären**: Steht „Gonalgie" überhaupt in der Termliste
  (MySQL, `DATABASE_URL`)? Fehlt der Begriff, kann ihn kein Kanal vorschlagen.
- **Testkorpus**: Für den kontrollierten Beleg fehlt eine Aufnahme mit
  bekanntem Inhalt, die „Gonalgie" enthält. Wünschenswert: 5 s, gesprochen
  „Der Patient hat eine Gonalgie des rechten Knies."
- **Synthetische Tests**: eSpeak-ng-TTS ist auf der Spark nicht nutzbar
  (Callback-Modus liefert keine Samples, `espeak_ng_InitializeOutput` schreibt
  nichts). Tests brauchen echte Aufnahmen.
- **Provider-Konfiguration**: `PROVIDER_CONFIG.md` beschreibt mehrere
  Provider. Der Sidecar gehört ausschließlich in den Voxtral-**Local**-Pfad;
  bei Cloud-Providern gibt es kein lokales Audio in dieser Form.

## Referenzen (Messgrundlage, außerhalb des Repos)

Auf der Spark (`owc@192.168.188.185`, `~/voxtral-phonemizer/`):

| Datei | Zweck |
|---|---|
| `g2p_espeak.py` | G2P per ctypes gegen `libespeak-ng.so.1` (IPA + Mnemonics) |
| `phonemize_ctc.py` | CTC-Inferenz, liest WAV mit `wave`+numpy |
| `phonemize.sh` | Container-Wrapper (GPU, HF-Cache gemountet) |
| `match_phones.py` | Fenster-Levenshtein Audio-Phone ↔ G2P; `--selfcheck` |
| `sidecar_server.py` | FastAPI-Service `:8002` (`/health`, `/v1/phonemize`) |
| `tts_espeak.py` | TTS-Versuch (funktioniert in diesem Build **nicht**) |

Weitere Artefakte: Messprotokolle und Rohausgaben der Chunk-/Sampling-Tests
im Verzeichnis `~/voxtral_lora_test/` (Testclips), Skill
`mlops/voxtral-oov-phonemes` (Hermes) mit den verifizierten
vLLM-Grenzen und Fallstricken.

**Fallstrick bei der Übernahme** (kostet sonst eine Stunde): `AutoProcessor`
scheitert mit „Wav2Vec2PhonemeCTCTokenizer requires the phonemizer library".
Lösung: `AutoFeatureExtractor` + `AutoModelForCTC` laden und die
id→Token-Zuordnung aus `vocab.json` (`hf_hub_download(model, "vocab.json")`)
selbst aufbauen; `pad`-id ist das CTC-Blank.
