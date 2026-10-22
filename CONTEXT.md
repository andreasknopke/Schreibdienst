# CONTEXT

Kurzer Einstieg in die Fachbegriffe und die wichtigsten Nahtstellen dieses Projekts.
Das Projekt ist ein medizinischer Diktatschreibdienst (Deutsch): gesprochener Text
wird transkribiert, per LLM korrigiert und zu Arztbriefen/Befunden formatiert.

## Fachbegriffe

- **Diktat**: der diktierte Roh-Text (bzw. dessen Transkription), der korrigiert wird.
- **Transkription**: das Ergebnis der Spracherkennung (Whisper / Voxtral / Double Precision).
- **Double Precision**: zwei Transkriptionen werden verglichen; unresolved Unterschiede
  gehen zur Auflösung an ein LLM (Merge).
- **Korrektur (correct)**: LLM-gestützte Textkorrektur mit Wörterbuch-/Gruppen-Prompt-Inserts.
- **Befund / Beurteilung / Methodik**: die drei Felder eines Befundtexts; werden einzeln
  oder gemeinsam korrigiert.
- **Abkürzung**: medizinische Kurzform, die aufgelöst bzw. erhalten bleibt.
- **Widerspruchsprüfung (contradiction-check)**: prüft einen Dokumenttext auf innere
  Widersprüche (Bestandteile zerlegen, dann kategorienweise prüfen).
- **Wörterbuch / Dictionary**: Fachbegriff-Listen (Alltag/Medical, Gruppen-, Standard-),
  die als Prompt-Inserts in die Korrektur einfließen.
- **Wörterbuch-Vorrang**: die eine Regel, die entscheidet, welcher Eintrag gilt, wenn
  dieselbe Fehlschreibung in mehreren Quellen steht — `private > group > standard`.
  Sie gehört dem Modul `lib/dictionaryMerge.ts`, nicht den Aufrufern.
- **Provider**: der LLM-Anbieter — `openai`, `lmstudio` (lokal) oder `mistral`.

## LLM-Zugriff (Nahtstelle)

Der LLM-Call-Kern liegt zentral in [`lib/llmClient.ts`](lib/llmClient.ts):

- `resolveConfig(req)` — löst die LLM-Konfiguration aus Runtime-Config (DB) + env-Fallbacks auf.
- `chat(config, messages, opts, deps)` — führt den Chat-Completion-Call aus und versteckt
  die Provider-Eigenheiten:
  - `Authorization`-Header nur bei `openai`/`mistral`.
  - `max_tokens`: nur bei `lmstudio`, außer `opts.maxTokens` ist explizit gesetzt.
  - `response_format: json_object` nur bei `openai` + `opts.jsonMode`.
  - `opts.timeoutMs` → AbortController-Timeout.
  - `opts.transform` → Nachbearbeitung des Antwort-Texts (z. B. `trimHorizontalWhitespace`).
  - `opts.meta` → Prompt-Logging (Opt-in) über `lib/llmPromptLog.ts`.
  - `deps.fetch` → fetch-Injektion für Tests.

Alle vier ehemaligen Duplikate (correct, dictationProcessor, contradiction-check,
Double-Precision-Merge) rufen jetzt `chat`/`resolveConfig` auf. Tests:
[`__tests__/llmClient.test.ts`](__tests__/llmClient.test.ts) (`npm test`, Jest via `next/jest`).

## Text-Einfügung & Cursor (Nahtstelle)

Die Cursor-/Einfüge-Logik lag verteilt über `page.tsx`, den Rich-Text-Editor und
`richTextFormatting.ts`. Sie ist jetzt in zwei tiefen Modulen gebündelt:

- [`lib/textInsertion.ts`](lib/textInsertion.ts):
  - `insertTextAtSelection(existing, incoming, selection?)` — fügt Text an einer Position ein
    und liefert `{ text, selection, insertedStart, insertedEnd }` (reine Funktion, keine React-Abhängigkeit).
  - `isInsertionSelectionStale(storedLength, currentText)` — die Invariante „gespeicherte
    Einfügeposition gehört nur dann zum Text, wenn sich die Länge nicht geändert hat"
    (Stale-Check), vorher vom Caller selbst geprüft.
- [`lib/richTextFormatting.ts`](lib/richTextFormatting.ts):
  - `remapRichTextRangesFast(...)` — performante Präfix/Suffix-Variante neben der
    diff-basierten `remapRichTextRanges`; beide sind Adapter auf dieselbe Invariante
    (vor Edit unverändert, ersetzter Bereich kollabiert, dahinter verschiebt sich).
- [`lib/domTextOffsets.ts`](lib/domTextOffsets.ts):
  - `getLogicalNodeLength`, `getNodeOffset`, `findTextPosition` — die DOM-Offset-Invariante
    (logische Textoffsets ↔ DOM-(node, offset), `<br>` = Länge 1), vorher dupliziert in
    Editor und `richTextFormatting`.

Tests: `__tests__/textInsertion.test.ts`, `__tests__/remapRichTextRanges.test.ts`,
`__tests__/domTextOffsets.test.ts` (letztere mit jsdom-Testumgebung).

## Chunking & Absatz-Erhaltung (Nahtstelle)

Das Chunking (langer Text → LLM-taugliche Chunks → korrigiert → mit erhaltener
Absatzstruktur wieder zusammenfügen) lag dreimal kopiert und divergent in
`correct`-Route, `dictationProcessor` und `recorrect`-Route (u. a. fehlte die
Absatz-Rekonstruktion in zweien, `recorrect` zerstörte `\n\n` per `.trim()`).
Es ist jetzt in einem tiefen Modul gebündelt:

- [`lib/textStructure.ts`](lib/textStructure.ts):
  - `correctInChunks(text, { maxSentences?, maxChars?, correctChunk, dedupeAdjacentSentences? })`
    — der einzige Aufruf. Der LLM-Schritt wird als Callback `correctChunk: (chunk) => Promise<string | null>`
    injiziert; bei `null` **oder** Wurf ersetzt das Modul den Chunk durch dessen Original-Ausschnitt
    („ein Chunk fällt aus, Rest wird trotzdem korrigiert"). Strategie aus Parametern abgeleitet:
    `maxSentences` → satz-basiert (kleine Modelle), `maxChars` → Zeichen-Limit (Cloud).
  - Interne Seams: kanonischer Satz-Splitter (Char-Scan mit Datum-/Abkürzungs-Guards),
    `restoreLineBreaks` (Absatz-Rekonstruktion pro Chunk), `joinCorrectedChunks`
    (fugen-getreues Zusammenfügen), `trimHorizontalWhitespace` (erhält `\n`),
    `removeAdjacentDuplicateSentences` (Chunk-Grenz-Duplikate, via `dedupeAdjacentSentences`).
  - Die `maxSentences`-Divergenz bleibt als Caller-Parameter erhalten: `correct` = 8,
    `dictationProcessor` = 25.

Tests: `__tests__/textStructure.test.ts` (table-driven mit Fake-`correctChunk`:
`\n\n`-Positionen bleiben über Chunk-Fugen erhalten; Fehlerpfad `null`/Wurf → Original-Chunk).

## Wörterbuch-Zusammenführung (Nahtstelle)

Die Vorrang-Regel lag viermal kopiert und divergent vor (`correct`-Route, `transcribe`-Route,
`loadDictionaryWithRequest`, `applyDictionaryCorrectionsDetailed`), mit zwei unterschiedlichen
Ergebnissen für Gruppe vs. Standard. Sie ist jetzt in einem tiefen Modul gebündelt:

- [`lib/dictionaryMerge.ts`](lib/dictionaryMerge.ts):
  - `mergeDictionary({ private, group, standard, dictionarySet })` — der einzige Aufruf.
    Liefert `MergedDictionaryEntry[]` in der Reihenfolge private → group → standard; jeder
    Eintrag trägt seine echte Herkunft in `source`. Schlüssel ist `wrong.trim().toLowerCase()`;
    innerhalb einer Quelle gewinnt der erste Eintrag (mit `console.warn`), über Quellen
    hinweg die höhere Priorität. `dictionarySet: 'alltag'` liefert `[]`.
  - `loadDictionaryWithRequest` lädt nur noch (`{ private, group }`) und entscheidet nichts.
  - `preprocessTranscriptionDetailed` / `applyDictionaryCorrectionsDetailed` bekommen fertig
    gemergte Einträge und wenden die Regel nicht erneut an.

Tests: [`__tests__/dictionaryMerge.test.ts`](__tests__/dictionaryMerge.test.ts).

## Korrektur-Pipeline (Nahtstelle)

Die Diktat-Korrektur (`correctText`) lag zweimal kopiert vor: im Worker
(`dictationProcessor`) und in der `recorrect`-Route — near-identisch bei Kontext,
Prompt, Chunking, Bereinigung und Guards. Die `recorrect`-Kopie umging zudem den
`llmClient`-Seam mit drei rohen `fetch`-Blöcken (openai/mistral/lmstudio) und
implementierte Timeout, `max_tokens` und Prompt-Logging selbst. `cleanLLMOutput`
existierte divergent (Worker: `string`; `correct`-Route: `string | null` mit
`safeReplace` + Prompt-Leak-Erkennung). Jetzt in einem tiefen Modul gebündelt:

- [`lib/korrektur.ts`](lib/korrektur.ts):
  - `correctDictation(request, text, opts)` — der einzige Aufruf. Das Modul besitzt
    die ganze Kette: Prompt-Aufbau (DIKTAT-KONTEXT, Gruppen-Inserts, OVERRULE) →
    Chunking → LLM-Call → `cleanLLMOutput` → `removeMarkdownFormatting` →
    `applyLLMPhoneticGuard` → `enforceAbbreviations`.
  - Alle LLM-Calls laufen über `llmClient.chat` (Timeout, `max_tokens`, Prompt-
    Logging via `opts.meta` sind dort versteckt). `opts.deps.fetch` injiziert ein
    Fake-fetch für Tests — das interface ist die Testfläche.
  - Politik bleibt Caller-Parameter: `basePrompt`/`chunkPrompt`/`overrideKey`
    (recorrect löst per `getEffectivePrompt` auf), `maxSentences`/
    `dedupeAdjacentSentences` (Worker chunkt LM Studio satzweise + dedupe,
    recorrect nicht), `phoneticNameHint` (Worker ja, recorrect nein).
  - `cleanLLMOutput` (kanonisch, robust) und `extractDoctorName` sind hier exportiert.
  - Die `recorrect`-Double-Precision-Merge ruft das LLM jetzt ebenfalls über `chat`
    auf (statt roher fetch); die Merge-Logik bleibt in der Route.

Nicht enthalten: die `correct`-Route (Mehrfeld: Methodik/Befund/Beurteilung, ohne
phonetischen Guard) bleibt ein eigener Kandidat.

Tests: [`__tests__/korrektur.test.ts`](__tests__/korrektur.test.ts) (Fake-`deps.fetch`
über die öffentliche Schnittstelle: Kontext-Aufbau, Chunking, Chunk-Fallback bei
Prompt-Leak, `safeReplace`).

## Hinweise

- API-Keys kommen ausschließlich aus Umgebungsvariablen (`OPENAI_API_KEY`,
  `MISTRAL_API_KEY`); `lmstudio` braucht keinen echten Key.
- Die OpenAI-Base-URL ist über `OPENAI_BASE_URL` konfigurierbar (Default
  `https://api.openai.com`); Modellname über `OPENAI_MODEL`.
- `useApiMode` (in `LLMConfig`) steuert nur das Chunking in `correct`/`dictationProcessor`
  und wird von `chat` ignoriert.
