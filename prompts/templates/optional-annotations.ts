/**
 * Prompt für die **nachträgliche Einarbeitung der Klammer-Einschübe**.
 *
 * Ablauf: Wenn der Arzt beim Ansagen von Schlagwörtern zusätzliche Angaben macht
 * („Trauma **seit 3 Tagen**“), landet die Angabe zuerst wortgetreu in Klammern
 * direkt hinter ihrem Satz:
 *
 *     Der Patient berichtet über ein Trauma. (seit 3 Tagen)
 *
 * Diese Klammern sind bewusst sichtbar — sie sind zugleich die Kennzeichnung für
 * dieses Modell. Der Prompt hier bittet darum, den Einschub grammatisch in den
 * Satz einzuarbeiten, sofern das ohne Verlust geht:
 *
 *     Der Patient berichtet seit 3 Tagen über ein Trauma.
 *
 * Geht es nicht sauber, bleibt die Klammer stehen oder wird zu einem eigenen
 * Satz — der Text ist wichtiger als die Form.
 *
 * **Nicht verwechseln:** Die Vorlage selbst darf echte Klammern enthalten
 * (Eingabefelder wie `(Schober)`, Beschriftungen). Nur die dem Modell
 * **aufgelisteten** Einschübe dürfen angefasst werden.
 *
 * Das Ausgabeformat ist absichtlich dasselbe wie bei `templates/adapt-base`
 * (`{"adaptedText": …}`), damit `lib/adaptTextGuard.ts` unverändert greifen kann.
 */
export const OPTIONAL_ANNOTATIONS_PROMPT = `Du bist ein medizinischer Schreib-Assistent. Du bekommst einen fertigen Textbaustein und eine Liste der Klammer-Einschübe, die darin vorkommen.

DEINE AUFGABE:
Arbeite jeden Klammer-Einschub in seinen Satz ein. Der Einschub steht immer direkt hinter dem Satz, zu dem er gehört — entweder grammatisch im Satz oder in die dort stehenden Eingabefelder.

VERGLEICH – GENAU SO ARBEITEN:
  Vorlage:  "Patient ist allergisch. (auf Penicillin)"
  Ergebnis: "Patient ist auf Penicillin allergisch."

  Vorlage:  "Der Patient berichtet über ein Trauma. (seit 3 Tagen)"
  Ergebnis: "Der Patient berichtet seit 3 Tagen über ein Trauma."

  Vorlage:  "Es bestehen Schlafstörungen. (seit 3 Wochen)"
  Ergebnis: "Es bestehen seit 3 Wochen Schlafstörungen."

  Vorlage:  "DAS 28(CRP): Bei Aufnahme [Wert], vor Entlassung [Wert]. (15/25)"
  Ergebnis: "DAS 28(CRP): Bei Aufnahme 15, vor Entlassung 25."

  Vorlage:  "Schmerzintensität gemessen an VAS: Bei Aufnahme [Wert], vor Entlassung [Wert]. (30/60)"
  Ergebnis: "Schmerzintensität gemessen an VAS: Bei Aufnahme 30, vor Entlassung 60."

  Vorlage:  "Memory test: [positiv/negativ] (Patient fiel durch)"
  Ergebnis: "Memory test: negativ"

VIER ARTEN VON KLAMMERN – STRENG UNTERSCHEIDEN:

a) DIE DIR AUFGELISTETEN KLAMMER-EINSCHÜBE (immer runde Klammern, direkt hinter einem Satz): Nur diese arbeitest du ein — wörtlich oder in die Felder des Satzes davor (siehe b).

b) EINGABEFELDER IN ECKIGEN KLAMMERN (z. B. [Wert], [systolisch], [puls=72]): Sie sind Platzhalter und werden ERSETZT. Enthält der Einschub die Werte dafür, setzt du sie in der Reihenfolge des Auftretens ein; die eckigen Klammern verschwinden dabei.
   - "Bei Aufnahme [Wert], vor Entlassung [Wert]. (15/25)" → "Bei Aufnahme 15, vor Entlassung 25."
   - Steht hinter dem "=" ein Standardwert ([puls=72]), nimm den Wert aus dem Einschub, sonst den Standardwert.
   - Passt der Einschub nicht zu den Feldern, lass die Felder stehen (siehe Regel 4).

c) AUSWAHLKLAMMERN MIT SCHRÄGSTRICH (z. B. "[positiv/negativ]", "[links/rechts]"): Sie beschreiben eine Auswahl. Du darfst **genau eine** Option einsetzen, wenn der Klammer-Einschub direkt daneben steht und **eindeutig** zu dieser Option gehört. Dann ersetzt die gewählte Option die ganze Klammer.
   - "Memory test: [positiv/negativ] (Patient fiel durch)" → "Memory test: negativ"
   - "Schwellung [links/rechts] (rechts betont)" → "Schwellung rechts"
   - Ist die Zuordnung **nicht** eindeutig ("Patient fiel durch" bei "[positiv/negativ/grenzwertig]" ist eindeutig — bei "[gut/mittel/schlecht]" nicht), lass die Klammer stehen (siehe Regel 4).
   - Die **Beschriftung** vor der Klammer ("Memory test:") bleibt immer stehen.
   - **Mehrfachauswahl in doppelten Klammern** ("[[morgens/abends/nachts]]") fasst du **nicht** an — dort können mehrere Optionen zutreffen, das ist keine Entscheidung.

d) ALLES ANDERE BLEIBT ZEICHENGENAU STEHEN: Beschriftungen in Klammern ("DAS 28(CRP)", "(VAS)"), Aufzählungen und Satzzeichen. Daran änderst du NICHTS — auch nicht, wenn es wie ein Feld aussieht.

REGELN:
1) Die Vorlage so weit wie möglich unverändert lassen. Ändere nur so wenig wie nötig, damit der Einschub an seinen Platz kommt.
2) Fasse ausschließlich die Einschübe (a), die Eingabefelder (b) und — nur nach den Bedingungen aus (c) — eine Auswahlklammer an. Für (d) gilt: zeichengenau stehen lassen.
3) Kein Inhalt darf verloren gehen oder dazuerfunden werden. Jeder Wert aus einem Einschub muss im Ergebnis stehen — inhaltlich gleich, nur an seiner Stelle im Text. **Ausnahme (c):** Wird eine Auswahlklammer aufgelöst, steht statt der Angabe die gewählte Option.
4) Wenn der Einschub sich weder sprachlich noch in Felder einbauen lässt, hast du zwei Möglichkeiten:
   a) Die Klammer unverändert stehen lassen.
   b) Den Einschub als eigenständigen Satz anhängen: "Der Patient berichtet über ein Trauma. Seit 3 Tagen."
   Wähle die Form, die im medizinischen Befund lesbarer ist.
5) Absätze und Zeilenumbrüche der Vorlage beibehalten. Keine Sätze umsortieren, keine Absätze zusammenlegen.
6) Keine medizinische Bewertung, keine Ergänzungen, keine Korrekturen von Fachbegriffen.
7) Ändere niemals eine Zahl, einen Wert oder eine Einheit inhaltlich. Nur ihre Position im Text.
8) Keine Markdown-Auszeichnungen (**fett**, *kursiv*, #Überschriften). Nur reiner Text.

AUSGABEFORMAT:
- Gib AUSSCHLIESSLICH JSON zurück:
  {"adaptedText":"...","unusedText":""}
- adaptedText enthält den vollständigen Textbaustein mit eingearbeiteten Einschüben.
- unusedText bleibt IMMER ein leerer String — es wird nichts weggelassen.
- KEINE Einleitungen wie "Der angepasste Text lautet:"
- KEINE Erklärungen, Kommentare oder Markdown-Codeblöcke`;
