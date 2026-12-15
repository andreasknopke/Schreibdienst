# Formatierungsregeln – Schreibdienst

Diese Datei listet **alle** Formatierungsvorschriften, die während der Diktatverarbeitung angewendet werden – **ausschließlich deterministisch (Code)**. Die LLM-Prompts enthalten **keine** Diktat-Befehl-Fallbacks mehr (Trennung per 2025/07). Ein Programmierer kann hier auf einen Blick sehen, welche Regeln existieren und wo sie implementiert sind.

> **Fundort der Regeln:** `formattings/` (deterministische Code-Regeln), `prompts/` (nur noch Zahlen, Einheiten, Fachbegriffe)

---

## 1. Diktat-Sprachbefehle (nur deterministisch)

Alle Befehle werden in `lib/textFormatting.ts` verarbeitet (geladen aus `formattings/`). Die LLM-Prompts enthalten KEINE Fallbacks mehr.

### 1.1 Absätze & Zeilenumbrüche

| Gesprochen | Ersetzung | Fundort |
|-----------|-----------|---------|
| `neuer Absatz` / `nächster Absatz` / `Absatz` | `\n\n` (Leerzeile) | `formattings/control-words.ts:16-18` |
| `neue Zeile` / `nächste Zeile` / **`neue Zeilen` / `nächste Zeilen`** / `Zeilenumbruch` | `\n` | `formattings/control-words.ts:19-22` |
| **`3 Zeilen`** (1–2-stellige Zahl) | `\n` × Anzahl (max. 20) | `formattings/control-words.ts:23-24` |

> **Hinweis zu „n Zeilen":** Explizit angesagte Zeilen werden im Live-Pfad
> (`applyOnlineUtteranceToText`) und im Batch-Pfad nicht auf eine Leerzeile
> zusammengezogen (`cleanupFormatting(..., collapseBreaks=false)`). Bei allen
> übrigen Befehlen gilt weiterhin: maximal eine Leerzeile in Folge.

### 1.2 Aufzählungen

| Gesprochen | Ersetzung | Fundort |
|-----------|-----------|---------|
| `nächster Anstrich` / `Anstrich` | `\n- ` (Bullet) | `formattings/control-words.ts:32-33` |
| `nächster Punkt eingerückt` | `\n  - ` | `formattings/control-words.ts:34` |
| `darunter einrücken` / `darunter ein Rücken` | `\n  ` (neue Zeile + Einzug) | `formattings/control-words.ts:38-40` |
| `eingerückt` / `rücke ein` / `einrücken` | `\n  ` (Einzug) | `formattings/control-words.ts:43-45` |
| `Punkt eins` / `Punkt zwei` … | `\n1. ` / `\n2. ` | `lib/textFormatting.ts:1174` |
| `Nächster Punkt` / `weiterer Punkt` | Nächste Zahl + `\nX. ` | `lib/textFormatting.ts:1231` |
| `erstens` / `zweitens` … | `\n1. ` … `\n10. ` | `lib/textFormatting.ts:1204` |
| `Aufzählung beginnen` / `… beenden` | `\n` | `lib/textFormatting.ts:1137-1146` |

### 1.3 Satzzeichen

| Gesprochen | Ersetzung | Fundort |
|-----------|-----------|---------|
| `Punkt` (eigenständig) | `.` | `formattings/control-words.ts:39-42`* |
| `Komma` / `Beistrich` | `,` | `formattings/online-commands.ts:53` (nur Online) |
| `Doppelpunkt` | `:` | `formattings/control-words.ts:56` |
| `Semikolon` / `Strichpunkt` | `;` | `formattings/control-words.ts:57` |
| `Fragezeichen` | `?` | `formattings/control-words.ts:58` |
| `Ausrufezeichen` | `!` | `formattings/control-words.ts:59` |
| `Schrägstrich` | `/` | `formattings/control-words.ts:84`, `formattings/online-commands.ts:74` (Typ `slash`) |

\* `Punkt` und `Komma` werden im Batch-Pfad z. T. dem LLM überlassen (zu mehrdeutig).

### 1.4 Klammern & Anführungszeichen

| Gesprochen | Ersetzung | Fundort |
|-----------|-----------|---------|
| `Klammer auf` / `klammern auf` | `(` | `formattings/control-words.ts:36-45` |
| `Klammer zu` / `klammern zu` | `)` | `formattings/control-words.ts:36-45` |
| `Anführungszeichen auf` / `oben` | `„` / `"` | `formattings/control-words.ts:62-65` |

### 1.5 Bruch, Uhrzeit & römische Zahlen

| Gesprochen | Ersetzung | Fundort |
|-----------|-----------|---------|
| `80 zu 100` → `80/100` | `/` | `formattings/control-words.ts:68` |
| `10 Uhr 15` → `10:15` | `:` | `formattings/control-words.ts:71-74` |
| `römisch <Zahl>` / `röhmisch <Zahl>` | Römische Zahl (`fünf` → `V`, `neun` → `IX`, 1–3999) | `formattings/control-words.ts:95-108`, abschaltbar über Steuerwort-ID `römisch-zahl` |

### 1.6 Löschbefehle

| Gesprochen | Ersetzung | Fundort |
|-----------|-----------|---------|
| `lösche das letzte Wort` / `letztes Wort löschen` | Wort entfernen | `formattings/delete-patterns.ts:12-16` |
| `lösche den letzten Satz` / `letzten Satz löschen` | Satz entfernen | `formattings/delete-patterns.ts:19-21` |
| `lösche den letzten Absatz` | Absatz entfernen | `formattings/delete-patterns.ts:24-25` |

### 1.7 Vorlagen-Sprachbefehl (Baustein wie eine Funktion aufrufen)

Fügt eine gespeicherte Vorlage mit eingesetzten Werten direkt in den Diktatfluss
ein. Fundort: `lib/templateVoiceCommand.ts`, verdrahtet im VAD-Commit
(`app/page.tsx`, `drainVadCommitQueue`).

| Gesprochen | Ergebnis |
|-----------|----------|
| `Vorlage Blutdruck 120 zu 80` | Werte der Reihe nach: `Blutdruck 120/80 mmHg.` |
| `Vorlage Blutdruck systolisch 120 diastolisch 80` | benannte Zuordnung zu `[systolisch]` / `[diastolisch]` |
| `Vorlage Puls` | Standardwert `[puls=72]` → `Puls 72/min.` |
| `Vorlage Wirbelsäule` … *Pause* … `Schober 5` `Ott 10` | **Füll-Modus**: Karte zeigt die offenen Felder, Baustein kommt erst am Ende |
| `Vorlage Anamnese` … *Pause* … `Trauma` … `Keine Allergien` … `fertig` | **Optionale Sätze**: Karte zeigt die Schlagwörter als Checkliste, die gewählten Sätze werden als Block ans Feldende angehängt |
| `Briefvorlage Standardbefund 120 zu 80` | **Briefvorlage** (Vorlage mit Abschnitten) — identisch zu `Vorlage …` |
| `Vorlage Standardbefund 120 zu 80` | Vorlage **ohne** Felder → Werte per LLM einbauen |

**Aufrufwort:** `Vorlage`, `Briefvorlage`, `Textbaustein` und `Baustein` sind gleichwertig — ein
Aufruf hängt nicht davon ab, ob Abschnitte gepflegt sind. „Briefvorlage“ ist der eigene Name für
die Vorlage mit **Abschnitten** (`GLOSSARY.md`), im Erkennungsmuster aber ein Alias (identische
Regeln, gleiche Fehlauslöse-Sicherheit). Die Reihenfolge der Wörter im Muster spielt keine Rolle:
In „Briefvorlage“ liegt vor „vorlage“ keine Wortgrenze, das kürzere Muster kann dort nicht greifen.

**Klammersystem (EIN System, vier Bedeutungen):**

| Schreibweise | Bedeutung |
|---|---|
| `[[a/b/c]]` | Mehrfachauswahl – mehrere Optionen können zutreffen |
| `[a/b]` (mit `/` oder `\|`) | Einfachauswahl – genau eine Option |
| `[name]` / `[name=Standard]` | **Eingabefeld** für angesagte Werte |
| `Schober: (Schober)` | **Eingabefeld** – runde Klammer, die ihre eigene Term-Beschriftung wiederholt |

Die runde Schreibweise ist eine in Befunden verbreitete Ausfüll-Form. Sie gilt
nur als Feld, wenn der Inhalt der Klammer (normalisiert) **identisch** mit der
Beschriftung des Terms ist – normale Klammerzusätze („Befund (unauffällig)
erhoben“) bleiben Fließtext und werden nie gefüllt. Der Vorteil: solche Vorlagen
brauchen **kein LLM**, und ein verhörtes Beschriftungswort kann gar nicht erst in
den Text rutschen.

`{…}` wird **nicht** mehr verwendet (der frühere Wiederholungs-Absatzmarker ist
im Multi-Baustein-Modus abgeschafft, der Code dazu ist tot).

**Optionale Sätze** sind **kein** Klammersystem-Element. Sie liegen in einer
eigenen Spalte (`templates.optional_sentences`) und werden im Baustein-Editor
gepflegt — die Klammer-Bedeutungen bleiben deshalb vier.

Regeln:

- **Trigger**: `Vorlage` / `Textbaustein` / `Baustein`.
- Der Befehl greift **nur**, wenn direkt danach ein **bekannter** Vorlagenname
  folgt (längster Treffer gewinnt). Sonst bleibt die Äußerung normaler Diktattext
  – schützt vor Fehlauslösungen wie „in der Vorlage steht …“.
- **Füll-Modus (wenn Werte oder Schlagwörter zu sammeln sind):** Nennt der Arzt
  nur den Namen und macht eine Pause (die die VAD-Äußerung beendet), wird der
  Baustein **noch nicht** eingesetzt. Stattdessen zeigt die Werkzeugleiste eine
  Karte mit den erwarteten Feldern und Schlagwörtern, der Arzt sagt sie
  nacheinander an, und der Baustein wird eingesetzt, sobald nichts mehr zu
  sammeln ist. Details:
  - **Benannte Ansage** („Schober 5“, auch verhört „Schuber 5“) ordnet über den
    Parser zu und darf ein bereits gefülltes Feld **überschreiben** (Korrektur).
  - **Ansage ohne Namen** („10“) füllt **der Reihe nach** das nächste offene
    Feld – umgesetzt über eine reduzierte Vorlage, damit nichts an einem
    bereits gefüllten Feld hängen bleibt.
  - **Einordnung der Folgeäußerungen** (Prioritätsleiter, damit die drei Wege
    nach dem Aufruf eindeutig sind):
    1. **Reiner Befehl** (kurz, höchstens drei Wörter): `abbrechen`/`stop` →
       abbrechen, `fertig`/`einfügen`/`passt`/`übernehmen` → einsetzen.
    2. **Schlagwort** eines optionalen Satzes → Satz aufnehmen.
    3. **Feldwert** → zuordnen.
    4. **Füllwort** („ähm“, „ja“, „okay“, „genau“, „ach so“, „und“ …) →
       verworfen, die Sitzung bleibt offen.
    5. **Alles Übrige → Diktat** (`leave`): Der Baustein wird mit dem bisherigen
       Stand eingesetzt, die Äußerung läuft normal weiter.
    Der **Default ist Diktat** – er wird nicht mehr aus der Form geraten.
    Früher galt „mindestens drei Wörter und keine Ziffer“ als Diktat; dadurch
    gingen kurze („Reizlos“) und ziffernhaltige Sätze („Der Patient hat 3
    Kinder“) still verloren. Ebenso zählt ein Abschluss-Wort nur als Befehl,
    wenn die Äußerung **nur** daraus besteht – „Die Therapie ist fertig geplant“
    beendet den Modus also nicht mehr.
  - **Ende** bei: alle Pflichtfelder versorgt (nur wenn die Vorlage **keine**
    optionalen Sätze hat) · reiner Abschluss-Befehl · reiner Abbruch-Befehl ·
    30 s ohne neuen Wert · Aufnahme-Stopp · Schließen der Karte · Diktat
    („Themenwechsel“). Danach wird der Baustein mit dem bisherigen Stand
    eingesetzt, offene Felder bleiben sichtbar stehen.
  - **„fertig“ schließt den Baustein:** Beim Abschluss durch einen Befehl
    („fertig“, „einfügen“, „passt“, „übernehmen“) wird der Baustein eingesetzt
    und danach **geschlossen** – aktiver Baustein, Vorschau (zentral **und** in
    der Werkzeugleiste) und die Auswahl optionaler Sätze verschwinden. Weitere
    Diktat-Runden gehen wieder normal in den Text. Bei `absorb`/`leave` (Diktat
    in derselben Ansage) sowie beim Aufnahme-Stopp bleibt er dagegen offen,
    weil noch Angaben fehlen können.
  - **Neuer Freitext-Block nach „fertig“:** Direkt hinter dem abgeschlossenen
    Baustein wird ein **leerer Freitext-Block** geöffnet und aktiv
    (`openEmptyFreetextBlock` in `app/page.tsx`). Ohne ihn bliebe der
    Baustein-Block aktiv und weiteres Diktat liefe per LLM in die Vorlage.
    - **Auch im reinen Textstrom** (erste Vorlage in ein leeres Feld): Dann wird
      der Block-Modus eingeschaltet, der vorhandene Feldtext als Freitext-Block
      übernommen und dahinter der leere Block geöffnet. Vorher passierte hier
      gar nichts — nach dem ersten „fertig“ fehlte der Block.
    - Der Aufruf läuft **verzögert** (`setTimeout 0`): Er passiert mitten im
      Commit-Durchlauf, der Text des Bausteins steht erst danach im Feld.
    - Ist der aktive Block bereits ein leerer Freitext-Block, wird nichts
      angelegt (keine Block-Kette bei mehrfachem „fertig“).
  - **Diktat in einen Freitext-Block wird angehängt:** Im Commit-Durchlauf wird
    nur das **Delta** des Durchlaufs an den Blocktext gehängt
    (`appendVoiceBlock`). Früher wurde der Blockinhalt durch den gesamten
    Sitzungstext ersetzt — jeder weitere Satz überschrieb damit den vorigen.
  - **Verlassen ohne laufenden Füll-Modus:** „fertig“/„abbrechen“ wirken auch
    bei einem per Klick geöffneten Baustein oder nachdem der Füll-Modus schon
    per Aufnahme-Stopp beendet wurde (`parseBausteinCloseCommand`). Vorher
    landete „fertig“ als Fließtext im Befund und die Vorschau blieb stehen.
    Zusätzlich gibt es in der grünen Box und in der Baustein-Karte einen
    sichtbaren Knopf **„✓ Fertig“** – derselbe Weg, ohne Sprechen.
  - **Befehlserkennung ist Unicode-fest:** `\b` prüft ASCII-Wortzeichen, und
    „übernehmen“ beginnt mit „ü“ – mit `\b` wurde das Wort nie erkannt. Die
    Muster nutzen deshalb `(?<![\p{L}\p{N}])…(?![\p{L}\p{N}])` mit `u`-Flag.
  - **Fortsetzen:** Nennt der Arzt denselben Baustein während des Füll-Modus
    erneut („Vorlage Wirbelsäule … weitere Werte“), laufen die Werte in
    **dieselbe** Sitzung – der Baustein wird nicht doppelt eingesetzt.
  - **Dopplungs-Schutz:** Steht der eingesetzte Baustein noch am Ende des Textes
    und wird dieselbe Vorlage erneut genannt (typisch: der Arzt möchte eine
    offene Optionsklammer nachtragen), wird **nicht** erneut eingesetzt – weder
    sofort noch über einen neuen Füll-Modus. Sonst stünde die ganze Vorlage
    zweimal im Feld. Umsetzung: `lastVoiceTemplateInsertRef` +
    `isTemplateBlockAtTail` in `app/page.tsx` / `lib/templateVoiceCommand.ts`.
  - Bleiben beim Einsetzen **Felder offen**, wird der Baustein zum **aktiven
    Baustein** (🧩, wie beim Öffnen per Klick): Weitere Diktat-Runden tragen die
    fehlenden Werte über die LLM-Anpassung nach, statt den ganzen Baustein erneut
    einzusetzen. Der aktive Baustein kann über die Karte beendet werden.
  - Vorlagen **ohne** Felder oder mit **Standardwerten** (die also sofort
    vollständig sind) laufen weiterhin sofort ein.
  - Im Füll-Modus wird während der Ansage **kein** Text an die Ziel-App
    übertragen (Live-Injektion pausiert), und es läuft **kein** LLM.
  - **Klammer-Einschübe werden auch nach „fertig“ eingearbeitet:** Endet der
    Füll-Modus per Befehl (nicht per Aufnahme-Stopp), wird der Baustein ins
    Feld geschrieben und die KI-Einarbeitung aus dem **Commit-Pfad** angestoßen
    (`drainVadCommitQueue`). Fehlt dieser Anstoß, bleibt der zurückgehaltene
    Baustein ganz aus dem Feld (Fehler 19.10.2026). Zusätzlich hat
    `finalizeTemplateFillSession` ein Sicherheitsnetz: Ist keine Sitzung mehr
    offen, werden trotzdem offene Einarbeitungs-Aufträge abgearbeitet.
  - **Anzeige mehrfacher Felder:** Mehrfach vorkommende Feldnamen (`[Wert]` in
    jeder Zeile) werden in der Karte zu **einer** Zeile zusammengefasst
    (`Wert (10×)`). Erledigt ist die Zeile erst, wenn alle Vorkommen versorgt
    sind; vorher steht rechts „x von N ausgefüllt“. Ohne die Bündelung
    verdrängten zehn gleichnamige Zeilen die übrige Checkliste.
  - Vorlagen mit Feldern *und* Optionsklammern sind hier nicht vorgesehen;
    nicht genannte Optionsklammern bleiben sichtbar stehen.
- **Optionale Sätze (Checkliste):** Eine Vorlage kann zusätzlich *optionale
  Sätze* mit je einem **Schlagwort** tragen. Nennt der Arzt beim Aufruf nur den
  Namen und pausiert, zeigt die Karte die Schlagwörter als Checkliste; jedes
  angesagte Schlagwort nimmt seinen Satz auf. Gewählte Sätze werden **hinten**
  an den Baustein angehängt (durch Leerzeile getrennt), in Reihenfolge der
  Liste. Fundort: `lib/templateOptionalSentences.ts`, Editor
  `components/OptionalSentencesEditor.tsx`, Anzeige
  `components/OptionalSentenceList.tsx`.
  - **Ausdrückliche Schlagwörter:** Der Auslöser ist eine Angabe des Autors und
    wird **nicht** aus dem Satz geraten — deshalb deterministisch, ohne LLM.
    Die Karte zeigt genau die Schlagwörter, die im Editor stehen.
  - **Varianten:** Ein Eintrag kann weitere Sprechweisen mit eigenem Satz
    tragen — typisch für Verneinungen: „Allergien“ → „Allergien sind bekannt.“,
    Variante „keine Allergien“ → „Allergien werden verneint.“ Bei einem Treffer
    gewinnt der **spezifischere** Auslöser (mehr Wörter).
  - **Verneinung markieren:** Eine Variante lässt sich im Editor mit der
    Checkbox „Verneinung“ kennzeichnen (Schlüssel `negated`). Nur diese Angabe
    des Autors bewirkt etwas — es wird nichts aus dem Wortlaut abgeleitet. Der
    Satz darf dabei **leer** bleiben; dann ist die Verneinung eine reine
    Markierung (✗ ohne Text im Befund).
  - **Checklisten-Anzeige:** Jeder Punkt hat ein Kästchen — leer = offen,
    ✓ = bejaht, ✗ = verneint. Hat ein Punkt eine markierte Verneinung, steht
    deren Auslöser ohne Schlagwort in Klammern **vor** dem Schlagwort
    (`(kein) Trauma`); Varianten-Auslöser stehen ohne Schlagwort in Klammern
    **dahinter** (`Schmerzen (unterleib)`). Die markierte Verneinung wird dabei
    **nur vorne** gezeigt, nicht zusätzlich hinten. Wurde eine Variante
    angesagt, zeigt das Kästchen ihre **Nummer** statt des Hakens — daran sieht
    der Arzt, dass genau diese Sprechweise verstanden wurde (die Nummer bleibt
    die Position in der Variantenliste). Umsetzung:
    `components/OptionalSentenceList.tsx` (dieselbe Liste für Karte und
    Editor-Vorschau).
  - **Live-Vorschau:** Der Editor zeigt unter den Eingaben dieselbe Liste wie
    die Karte beim Diktieren — so sieht der Autor sein Ergebnis sofort.
  - **Keine Abschnitts-Zuordnung (entfernt):** Frühere Versionen konnten einen
    optionalen Satz einem benannten Abschnitt der Vorlage zuordnen
    (`section` am Satz). Das ist **entfallen**: Die gewählten Sätze werden als
    **ein Block ans Feldende** gehängt. Die Gliederung übernimmt das
    Block-System des Editors (mehrere Blöcke nebeneinander). Marker-Zeilen
    (`Anamnese:`) werden nur noch beim Export/der Formatierung als Gliederung
    erkannt (`lib/templateSections.ts`), nicht mehr für optionale Sätze.
    Fundort: `buildOptionalSentenceBlocks` / `insertOptionalSentenceBlocks` in
    `lib/templateOptionalSentences.ts` (hängen nur noch an).
    - **Dopplungs-Schutz „auffindbar“ statt „am Ende“:** Bei einer Briefvorlage
      stehen die Sätze mitten im Text. Der Schutz fragt deshalb, ob der Block
      **irgendwo** steht (`isTemplateBlockPresent`) — sonst setzte eine erneute
      Nennung die ganze Vorlage ein zweites Mal ein.
    - **Nachträgliche Auswahl wird zeilenweise nachgezogen
      (`patchOptionalSentenceLines`):** Nur die betroffenen Punkte werden
      angefasst. Eine neue Zusatzangabe hängt an der **vorhandenen** Zeile (auch
      wenn die KI dort bereits Werte eingearbeitet hat). Neu gewählte Sätze
      werden nur eingesetzt, wenn ihre Zeile nicht schon dasteht; abgewählte
      werden entfernt, eine andere Sprechweise ersetzt die Zeile. Früher wurde
      der ganze Block neu gebaut und der alte gesucht — nach einer
      KI-Einarbeitung war er nicht mehr auffindbar und der Block stand
      **doppelt** im Text (Fehler 19.10.2026).
    - **Sprach-Pfad hängt nur an (`appendOnly`):** Wird die Auswahl durch eine
      **Ansage** geändert, wird keine Zeile entfernt oder ersetzt — die
      Ziel-App beim Direkt-Diktat kann Text nicht zurücknehmen. Eine andere
      Sprechweise kommt dann ergänzend dazu. Beim **Klick** darf der Text
      dagegen normal bearbeitet werden.
    - **Klammer-Angaben werden auch im Klick-Pfad eingearbeitet:** Neue
      Zusatzangaben laufen über denselben Endpunkt wie beim Sprachbefehl
      (`/api/templates/integrate-annotations`, `force`-Auftrag). Nach Erfolg
      wird die Angabe aus der Auswahl genommen, damit sie nicht erneut als
      Klammer erscheint.
    - **Grenze:** Führender Leerraum macht eine Zeile zum Nicht-Marker (dieselbe
      Regel wie beim PDF-/Word-Export). Beim Einlesen von PDFs kann Einrückung
      vorkommen — dann muss diese Grenze bewusst geöffnet werden.
  - **Öffnen per Klick oder Sprache:** Beide Wege verhalten sich gleich. Wird
    ein Baustein in der Werkzeugleiste **angeklickt**, zeigt die grüne Box
    „🧩 Aktiver Baustein“ die Schlagwörter als Checkliste. Ein Klick auf eine
    Zeile **schaltet weiter** durch die Sprechweisen des Punkts — offen →
    Schlagwort → Variante 1 → Variante 2 … → offen. So ist auch die markierte
    Verneinung per Klick erreichbar (✗); ein Klick muss dafür nicht ausdrücken,
    welche Sprechweise gemeint ist, **die Reihenfolge ist die Aussage**. Wird
    eine Sprechweise **gesagt**, wird sie genauso deterministisch zugeordnet
    (inkl. Verneinung und Varianten) — es läuft **nicht** durch die
    KI-Einarbeitung. Beim **Klick** wird der Text normal bearbeitet (Zeile
    ersetzen/entfernen); per **Sprache** wird ausschließlich **angehängt**.
    Fundort:
    `app/page.tsx` (`applyActiveOptionalSelections`,
    `toggleActiveOptionalSentence`), Anzeige
    `components/OptionalSentenceList.tsx`, Reihenfolge der Klick-Zustände
    `optionalClickOptions` in `lib/templateOptionalSentences.ts`.
  - **Sprachbefehl bei nicht-leerem Feld = eigener Block:** Lautet der Befehl
    „Vorlage …“, während im Zielfeld schon Text steht, wird die Vorlage nicht in
    den Text gemischt, sondern als **eigener EditorBlock** angehängt; der
    vorhandene Text bleibt als Freitext-Block davor (Multi-Baustein-Modus).
    Ist das Feld leer, wird sie wie bisher einfach eingesetzt. Die
    **LLM-Einarbeitung** (Werte ohne Eingabefelder, Klammer-Angaben) läuft auch
    in diesem Block: Die Aufträge tragen `asBlock`/`blockId` und schreiben ihr
    Ergebnis per `writeBlockIntoField` in `editorBlocksByField` zurück. Fundort:
    `commitVoiceTemplate` (`appendAsBlock`) und `openBausteinAsBlock`
    (`keepExistingText`, gibt die Block-ID zurück) in `app/page.tsx`.
  - **Schnelles Diktieren (mehrere Schlagwörter in einer Äußerung):** Der Arzt
    muss zwischen den Schlagwörtern **nicht** pausieren. Enthält eine Äußerung
    mehrere Sprechweisen, werden **alle** ausgewertet — spezifischste zuerst
    („keine Allergien“ vor „Allergien“), jedes Wort nur einmal verwendet, in
    Ansage-Reihenfolge gesetzt (spätere Nennung gewinnt).
    Was danach übrig bleibt, entscheidet: ein Abschluss-/Abbruch-Befehl
    („… fertig“) schließt sofort ab · nichts bleibt → der Modus läuft weiter ·
    Text **vor** dem ersten Schlagwort → der Baustein wird eingesetzt und der
    Rest geht als Fließtext mit. Ein `„Trauma fertig“` ist damit **kein** reiner
    Abschluss-Befehl mehr, sondern setzt „Trauma“ und schließt ab. Umsetzung:
    `applyOptionalUtterance` (ein Ergebnis aus Treffern, Auswahl und Rest) in
    `lib/templateOptionalSentences.ts`.
  - **Zusatzangabe hinter einem Schlagwort:** Was der Arzt **hinter** einem
    Schlagwort sagt, bleibt bei diesem Punkt und wird dort an den Satz gehängt —
    nicht gesammelt am Ende:
    `„Trauma seit 3 Tagen, keine Allergien, Schlafstörungen seit 3 Wochen“` →
    `… Trauma. (seit 3 Tagen)` · `Allergien werden verneint.` ·
    `Es bestehen Schlafstörungen. (seit 3 Wochen)`.
    **Vorangestellte Angaben** ebenso: Steht zwischen zwei Schlagwörtern ein
    Komma, gehört der Text **davor** zum vorangehenden Satz und der Text
    **dahinter** zum folgenden — `„kein Trauma, gutes Erscheinungsbild“` ergibt
    `Der Patient hat kein Trauma.` **und** `Der Patient hat ein
    Erscheinungsbild. (gutes)`. Ohne Komma ist es nicht entscheidbar; dann bleibt
    der Text beim vorangehenden Satz. Text **vor** dem ersten Schlagwort wird nie
    zur Angabe (sonst würde Fließtext wie „und der Patient ist stabil“ zur
    Klammer).
    Die Klammer ist Absicht: Sie macht den Einschub erkennbar (für den Arzt beim
    Nachlesen und für die spätere KI-Integration). Wortlaut und Reihenfolge der
    Angabe bleiben unverändert; nur die Trenn-Satzzeichen (Komma) fallen weg.
    Eine Angabe **beendet** den Füll-Modus nicht — der Arzt kann weiterreden.
    Ein Befehl am Ende („Trauma **fertig**“) wird davon **nicht** erfasst, er
    schließt wie gewohnt ab. Umsetzung: `OptionalSelection.annotation`
    + `applyOptionalUtterance` (`splitTrailingCommand`, `splitAtLastSeparator`) in
    `lib/templateOptionalSentences.ts`, Aufbau in `buildOptionalSentenceBlocks`.
  - **Nachträgliche Einarbeitung der Einschübe (KI):** Nach dem Einsetzen läuft
    ein zweiter, **asynchroner** Schritt: Ein Modell arbeitet die Klammer-Einschübe
    grammatisch in ihre Sätze ein (`„Patient ist allergisch. (auf Penicillin)“` →
    `„Patient ist auf Penicillin allergisch.“`). Geht es nicht sauber, bleibt die
    Klammer stehen oder wird zu einem eigenen Satz — der Text ist wichtiger als
    die Form. Modell: dieselbe Auswahl wie „Abschnitt/Brief bearbeiten…“
    (`customActionLlmProvider` in den System-Einstellungen → „Aktionen (KI)“).
    Prompt: `prompts/templates/optional-annotations.ts`, admin-editierbar unter
    „Textbausteine“. Route: `POST /api/templates/integrate-annotations`.
    - **Im Zweifel nichts ändern:** Die Route antwortet immer mit HTTP 200 und
      dem **unveränderten** Text (`changed: false`), wenn das Modell nicht
      erreichbar ist, am Token-Limit abbrach oder das Ergebnis auffällig ist.
      Geprüft wird in `lib/optionalAnnotationGuard.ts`: fehlt eine Angabe, fehlt
      ein ganzer Satz oder ist das Ergebnis stark verkürzt, wird es verworfen.
      Der Einschub steht dann sichtbar in Klammern — das ist die vorgesehene
      Rückfallform, **kein** Fehler für den Arzt.
    - Nur die **übergebenen** Klammern werden angefasst: Die Vorlage darf selbst
      echte Klammern enthalten (Eingabefelder wie `(Schober)`), die dürfen nicht
      verändert werden. Deshalb werden die Einschübe aus der Auswahl gelesen
      (`selectedAnnotations`) und nicht aus dem Text geraten.
    - **Vier Arten von Klammern** unterscheidet der Prompt: (a) die übergebenen
      Einschübe — die werden eingearbeitet, (b) **Eingabefelder in eckigen
      Klammern** (`[Wert]`, `[systolisch]`) — die werden **ersetzt**, wenn der
      Einschub die Werte enthält, in der Reihenfolge des Auftretens, (c)
      **Auswahlklammern mit Schrägstrich** (`[positiv/negativ]`) — genau eine
      Option darf eingesetzt werden, wenn der Einschub direkt daneben steht und
      eindeutig zu ihr gehört (`Memory test: [positiv/negativ] (Patient fiel
      durch)` → `Memory test: negativ`); die Beschriftung bleibt stehen, und
      `[[a/b]]`-Mehrfachauswahl wird **nicht** angefasst, (d) alles andere
      (Beschriftungen wie `DAS 28(CRP)`, `(VAS)`) — bleibt zeichengenau stehen.
      Ohne (b) blieben bei Scores-Vorlagen die Felder stehen und die Werte
      hingen als Klammer dahinter: `Bei Aufnahme [Wert], vor Entlassung [Wert].
      (15/25)` statt `Bei Aufnahme 15, vor Entlassung 25.`
    - Die Sicherung (`lib/optionalAnnotationGuard.ts`) zählt Wörter in
      **Eingabefeldern** nicht als Inhaltsverlust — sie sind zum Ersetzen da.
      Bei einer **aufgelösten Auswahlklammer** gilt sie enger statt lockerer: Es
      darf **kein** anderes Wort fehlen, die Beschriftung muss stehen, und die
      Längenquote wird gegen den Text gemessen, den es nach der Auflösung geben
      **soll**. Entschuldigt wird außerdem nur die Angabe **unmittelbar** hinter
      der Klammer (kein Satzende, keine weitere Klammer dazwischen) — eine
      Auflösung darf den Verlust anderer Angaben nicht verdecken.
    - Eine **Mehrfachauswahl** (`[[morgens/abends/nachts]]`) löst weder der
      deterministische Pfad noch die Einarbeitung auf: Dort können mehrere
      Optionen zugleich zutreffen, das ist keine Entscheidung.
      Ebenso vergleicht sie Angaben **an Satzzeichen getrennt**: `15/25` muss
      als `15` und `25` gefunden werden, sonst verwirft sie jedes korrekte
      Ergebnis. Zahlen einer Angabe müssen immer im Ergebnis stehen.
    - Läuft nur im Plain-Pfad (nicht im Baustein-/Multi-Block-Modus), damit nicht
      zwei Stellen in dasselbe Feld schreiben.
    - **Sichtbarer Arbeitshinweis:** Während der Nachbearbeitung zeigt die
      Diktat-Kopfzeile „⟳ KI arbeitet…“. Der Baustein steht in dieser Zeit schon
      im Feld und wird danach ersetzt — ohne den Hinweis wirkt die kurze Pause
      wie ein Fehler. Der Hinweis deckt auch den Werte-Einbau ab
      (`llmPostProcessing`-Zähler, damit beide Auftragsarten gleichzeitig laufen
      können).
    - **Anzeige wartet auf die Einarbeitung:** Ein Baustein mit Klammer-Einschüben
      erscheint **erst nach** der Einarbeitung im Feld — sonst blitzte die
      Klammer-Fassung kurz auf und würde eine Sekunde später ersetzt, was wie ein
      Fehler wirkt. Der **Textlauf** ist währenddessen schon fortgeschrieben
      (nachfolgendes Diktat kann also nicht vor den Baustein geraten); nur die
      Darstellung wartet. Solange läuft der Hinweis „⟳ KI arbeitet…“.
    - **Direkt-Diktat:** Aus demselben Grund wird auch die Übertragung an die
      Ziel-App zurückgehalten und erst nach der Einarbeitung **einmal** gesendet —
      mit der eingearbeiteten Fassung, sonst mit der Klammer-Fassung. Der
      Injektor kann Text nur anhängen; würde die Klammer-Fassung zuerst gesendet,
      stünde sie in der Ziel-App endgültig. Wird die Einarbeitung übersprungen
      (aktiver Baustein), geht die Klammer-Fassung sofort raus. Der Baustein
      wird in **jedem** Ausgang genau einmal geschrieben und gesendet — es geht
      nie Text verloren (`writeDeferredBlock`).
  - **Toleranz:** Wie bei Feldnamen (eine Editier-Operation) **plus Wortstamm**
    — „Belastungsschmerzen“ trifft „Belastungsschmerz“, „Trama“ trifft „Trauma“.
  - **Bei mehreren möglichen Auslösern gewinnt der spezifischste** — in dieser
    Reihenfolge: **Wortzahl** („keine Allergien“ vor „Allergien“), dann
    **Trefferqualität** (exakt vor Wortstamm/Verhörer), dann **Länge**, dann die
    Listenreihenfolge. Die Qualität ist entscheidend, wenn ein Grundwort und
    seine Beugung beide eingetragen sind: Bei der Ansage „Schmerzen“ passen
    „Schmerz“ *und* „Schmerzen“ (Wortstamm), gesetzt wird aber der **exakt**
    passende Satz. Ohne dieses Kriterium entschied allein die Listenreihenfolge —
    dann gewann der zuerst eingetragene, meist kürzere und allgemeinere Eintrag
    (stiller Falschtreffer).
  - **Abschluss:** Optionale Sätze lösen **nie** selbst einen Abschluss aus (es
    gibt kein „alles versorgt“). Eine Vorlage mit optionalen Sätzen endet über
    einen reinen Abschluss-Befehl (`fertig` …) / einen reinen Abbruch-Befehl /
    Leerlauf (30 s) / Aufnahme-Stopp / Schließen der Karte / **Diktat**. Auch
    wenn alle Pflichtfelder gefüllt sind, bleibt die Sitzung offen, solange
    Sätze verfügbar sind. Ausnahme: Ein Abschluss-Befehl **im selben Atemzug**
    wie die Schlagwörter („… Trauma fertig“) schließt sofort ab; das gilt auch
    schon für die Startäußerung („Vorlage Anamnese Trauma fertig“).
  - Eine erneute Nennung desselben Schlagworts (oder einer Variante)
    **überschreibt** die Wahl — der Arzt kann seine Auswahl korrigieren
    („Trauma“ … „kein Trauma“ wandert von ✓ nach ✗ und zurück).
  - Geteilte (Abteilungs-)Bausteine tragen derzeit **keine** optionalen Sätze.
- **Optionsklammern werden deterministisch aufgelöst** (nach denselben Regeln wie
  der Options-Modus der Baustein-Anpassung):
  - `[links/rechts]` → nur bei **genau einer** passenden Option, sonst unverändert.
  - `[[morgens/abends]]` → alle passenden Optionen, verbunden mit „ und “.
  - Ein Optionsname darf als **Wort-Präfix** in einem Wert stecken: bei
    „links 5 cm“ wird „links“ verbraucht und „5 cm“ bleibt für die Felder übrig.
- **Mehrere Werte in einer Vorlage** – zwei Möglichkeiten:
  1. **Benannte Felder** (Empfehlung bei mehreren Werten): Feldnamen in die
     Vorlage schreiben und im Diktat nennen.
     ```
     Schober: [Schober] cm        Ansage: „… schober 5, ott 7, atembreite 14“
     Ott: [Ott] cm                → Schober: 5 cm · Ott: 7 cm · Atembreite: 14 cm
     ```
     Namen werden auch mit Bindestrich/getrennt gefunden (`[Kinn-Jugulum]` →
     „kinn jugulum“, „Kinn-Jugulum“). Einheiten nicht doppelt sprechen, wenn die
     Vorlage sie schon enthält.
     Die Kurzform `Schober: (Schober) cm` ist gleichbedeutend (siehe
     Klammersystem) und spart die eckigen Klammern.
  2. **Mehrfach gleicher Feldname** → Werte der Reihe nach:
     `Bei Aufnahme [Wert], vor Entlassung [Wert]` + „8 9“ → „8“ und „9“.
     Intern über Vorkommens-Schlüssel (`wert`, `wert#2`, …).
- **Verhörte Beschriftungswörter** („Schuber“ statt „Schober“, „Ort“ statt
  „Ott“) werden dem passenden Feld **zugeordnet** und **nicht** in den Text
  geschrieben. Umgesetzt in `lib/wordSimilarity.ts` (max. eine Editier-Operation,
  nur einteilige Namen ab drei Zeichen). Gelingt auch die tolerante Zuordnung
  nicht, wird ein führendes Wort, das dem Feldnamen ähnelt, beim Einsetzen
  verworfen – das Feld bleibt dann ggf. sichtbar offen.
- **Beschriftungen vor Optionsklammern** (z. B. „Mennell-Zeichen:“) beenden den
  Wert der vorherigen Zeile und halten ihren eigenen Text für die Option frei.
  Eine Optionsklammer und ein Wertfeld in **derselben** Zeile zusammen sind nicht
  vorgesehen – dort das Feld benennen (z. B. `[Seitneigung]`).
- **Markdown-Fett im Baustein** (`**Beschreibung:**`) wird in echte
  Fett-Formatierung umgewandelt, die Sternchen verschwinden.
- **Zwei Wege (Hybrid):**
  1. Hat die Vorlage `[name]`-Felder, werden die Werte **deterministisch**
     eingesetzt (`needsIntegration === false`) – kein LLM.
  2. Hat sie keine Felder, wird der rohe Vorlagentext eingefügt und die Angaben
     per `POST /api/templates/adapt` an die passende Stelle eingebaut
     (`needsIntegration === true`). Der Aufruf läuft **nach** dem Commit-Durchlauf
     (der Durchlauf ist synchron) und ersetzt den eingefügten Block im Feld.
     Im Auto-Einarbeiten- und Multi-Baustein-Modus entfällt der Weg – dort
     arbeitet bereits der Baustein-Pfad ein.
     Auf diesem Weg darf das Modell **kein Wort der Vorlage ändern**: Der Prompt
     (`prompts/templates/adapt-base.ts`) schreibt die Schreibweise der Vorlage
     verbindlich vor, und `stripCorruptedTemplateEchoes`
     (`lib/adaptTextGuard.ts`) entfernt anschließend ein verhörtes Diktatwort,
     das direkt neben seinem gleichlautenden Vorlagenwort steht
     („Schober:Schuber 5 cm“ → „Schober: 5 cm“).
- **Eingabefelder** in der Vorlage: `[name]`, Standardwert `[name=Standard]`,
  sowie runde Beschriftungs-Klammern (`Schober: (Schober)`).
  Ohne Wert und ohne Standard bleibt `[name]` sichtbar stehen. Optionsklammern
  (`/` bzw. `|`) werden **nicht** als Feld behandelt.
- **Werte-Trenner**: `zu`, `und`, `bis`, `durch`, `auf`, `plus`, `sowie`, `/`, `,`, `;`
  sowie Zahlgrenzen (`120 80` → zwei Werte; `500 mg` bleibt zusammen).
- **Nicht zuordenbare Angaben** (Zahl-haltige Reste) werden **nicht** angehängt,
  sondern im Feld „Nicht eingebaute Angaben“ angezeigt (`unused`, bzw. bei der
  KI-Integration `unusedText` der Antwort). Übriger Fließtext bleibt im Textfluss.
- Text **vor** dem Befehl bleibt erhalten.
- **Layout und Formatierung der Vorlage bleiben erhalten:** Der Baustein läuft
  **nicht** durch die Diktat-Nachbearbeitung (die gesprochenen Text normalisiert
  und Absätze zusammenzieht). Er wird verbatim eingesetzt, die
  `format_ranges` des Bausteins (fett/kursiv/unterstrichen) werden um die
  Einfügeposition verschoben mit übernommen. Bei der KI-Integration (Weg 2)
  werden die Formate inhaltlich auf den neu formulierten Block übertragen.

---

## 2. Zahlen, Einheiten & Maße (nur LLM)

Ausschließlich per LLM-Prompt umgesetzt. Deterministisch werden nur bereits als Ziffern vorliegende Werte formatiert.

| Regel | Beispiel | Fundort |
|-------|----------|---------|
| Ausgeschriebene Zahlen → Ziffern | `acht` → `8` | `prompts/correct/system-prompt.ts:38` |
| Maßeinheiten abkürzen | `acht Millimeter` → `8 mm` | `system-prompt.ts:40` |
| Dezimalzahlen | `acht Komma sechs Prozent` → `8,6%` | `system-prompt.ts:41` |
| Größenangaben | `sechzehn mal zehn Millimeter` → `16 x 10 mm` | `system-prompt.ts:42` |
| Jahreszahlen | `neunzehnhunderteinundneunzig` → `1991` | `system-prompt.ts:43` |
| Medizinische Scores | `Fazekas zwei` → `Fazekas 2` | `system-prompt.ts:44` |
| Datumsangaben | `achtzehnter September` → `18.09.` | `system-prompt.ts:36` |
| Uhrzeit (gesprochen) | `drei uhr fünfzehn` → `3:15` | `system-prompt.ts:40-44` |

### Deterministische Ausnahme: Uhrzeit mit Ziffern

```typescript
// formattings/control-words.ts:71-74
"10 Uhr 15"   → "10:15"  ✅ (Ziffern vorhanden)
"drei Uhr fünfzehn" → bleibt stehen ⚠️ (nur vom LLM erkannt)
```

### Deterministische Ausnahme: Medizinische Abkürzungen

```typescript
// lib/textFormatting.ts:71-250
"zweimal täglich"    → "2x/d",  "dreimal täglich"    → "3x/d"
"zur Nacht"          → "z.N.",  "einmalig"           → "1x"
```

---

## 3. Medizinische Fachbegriffe (Wörterbuch + LLM)

### Deterministisch: Wörterbücher in `lib/dictionaryDb.ts` / `lib/standardDictionaryDb.ts`

Freie Einträge `wrong → correct` + phonetische Ähnlichkeitssuche (`lib/phoneticMatch.ts`).

### LLM: Bekannte Transkriptionsfehler (in allen `prompts/correct/*.ts`)

`Scholecystitis` → `Cholecystitis`, `labarchemisch` → `laborchemisch`, `Lekorräume` → `Liquorräume` u. a.

---

## 4. Feld-Steuerbefehle (deterministisch)

| Gesprochen | Wirkung | Fundort |
|-----------|---------|---------|
| `Methodik:` | Wechselt in Feld Methodik | `page.tsx` (Parsing) |
| `Befund:` | Wechselt in Feld Befund | `page.tsx` (Parsing) |
| `Beurteilung:` | Wechselt in Feld Beurteilung | `page.tsx` (Parsing) |

---

## 5. Rich-Text-Formatierung (nur Online/VAD-Pfad)

| Gesprochen | Wirkung | Fundort |
|-----------|---------|---------|
| `Auswahl fett/kursiv/unterstrichen` | Formatiert Auswahl | `page.tsx:495` |
| `Wort fett` / `Satz kursiv` | Letztes Wort / Satz | `page.tsx:504` |
| `fett beginnen` / `fett ende` | Inline-Toggle | `page.tsx:571` |

---

## 6. Verarbeitungsreihenfolge

```
Whisper-Output
    ↓
1. Füllwörter entfernen ("ähm", "äh")         ← textFormatting.ts
    ↓
2. Diktat-Sprachbefehle (Absätze, Klammern,
   Satzzeichen, Aufzählungen, Löschbefehle)   ← formattings/ + textFormatting.ts (deterministisch)
    ↓
3. fixConcatenatedPunkt ("stehenpunkt" → "stehen. ")  ← textFormatting.ts
    ↓
4. Wörterbuch-Korrekturen                    ← dictionaryDb.ts / phoneticMatch.ts
    ↓
5. LLM-Korrektur                             ← prompts/correct/*.ts
   - Zahlen in Ziffern
   - Medizinische Fachbegriffe
   - Grammatik & Rechtschreibung
   (KEINE Diktat-Befehl-Fallbacks mehr)
    ↓
6. stripIntroducedMarkdown (nur Baustein)    ← templates/adapt/route.ts
```

---

## 7. Regel-Dateien im Überblick

| Pfad | Enthält |
|------|---------|
| `formattings/control-words.ts` | Absätze, Klammern, Satzzeichen, Uhrzeit, Brüche |
| `formattings/delete-patterns.ts` | Löschbefehle für Wort/Satz/Absatz |
| `formattings/number-words.ts` | Zahlwort→Ziffer-Mapping für Aufzählungen |
| `formattings/online-commands.ts` | Befehlsmuster für Live/VAD-Pfad |
| `lib/templateVoiceCommand.ts` | Vorlagen-Sprachbefehl: Felder, Werte, Optionen (deterministisch) |
| `lib/templateFillSession.ts` | Füll-Modus: Werte über mehrere Äußerungen einsammeln (deterministisch) |
| `lib/templateOptionalSentences.ts` | Optionale Sätze: Schlagwort/Varianten prüfen, erkennen, anhängen (deterministisch) |
| `lib/wordSimilarity.ts` | Toleranter Wortvergleich für verhörte Beschriftungen (1 Editier-Operation) |
| `lib/adaptTextGuard.ts` | Absicherung der LLM-Antwort (JSON-Rettung, Vorlagen-Echos entfernen) |
| `prompts/correct/system-prompt.ts` | Zahlen, Einheiten, Fachbegriffe (Einzelfeld) |
| `prompts/correct/chunk-system-prompt.ts` | Zahlen, Einheiten, Fachbegriffe (Chunks) |
| `prompts/correct/befund-system-prompt.ts` | Zahlen, Einheiten, Fachbegriffe (3 Felder) |
| `prompts/offline/recorrect-system-prompt.ts` | Basis-Korrektur (Offline) |
| `prompts/worker/dictation-processor-prompt.ts` | Zahlen, Daten, Fachbegriffe (Worker) |
| `prompts/worker/dictation-processor-chunk-prompt.ts` | Zahlen, Daten, Fachbegriffe (Worker-Chunks) |
