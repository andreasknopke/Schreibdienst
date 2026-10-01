export const CONTRADICTION_OPTIONEN = `
Der Textbaustein enthält Wahlmöglichkeiten in [eckigen Klammern], z. B. "[Option A/Option B]".

DIE ZWEI KLAMMER-ARTEN SIND STRENG ZU UNTERSCHEIDEN:

1) EINFACHE Klammern [Option A/Option B] = GENAU EINE Option wird gewählt.
   - Pruefe, ob die diktierte Aenderung EXAKT mit einer der Optionen uebereinstimmt
     (auch synonymisch, z.B. "rechte Seite" = "rechts").
   - Nur bei exakter Uebereinstimmung: Ersetze die gesamte eckige Klammer
     inklusive Inhalt durch diese EINE Option.
   - Stimmt KEINE Option exakt ueberein: Lasse die Klammer UNVERAENDERT.
   - NIE mehrere Optionen aus einer einfachen Klammer uebernehmen.
   - Waehle NICHT die "am naechsten liegende" Option als Kompromiss.

2) DOPPELTE Klammern [[Option A/Option B/Option C]] = MEHRFACHAUSWAHL,
   MEHRERE Optionen koennen gleichzeitig zutreffen.
   - Waehle ALLE Optionen aus, die die diktierte Aenderung nennt, und verbinde
     sie mit " und " bzw. Komma (Klammern entfernen):
     "[[morgens/abends/tagsueber/nachts]]" + Diktat "morgens und abends"
     → "morgens und abends"
   - Nennt das Diktat nur EINE Option → nur diese eine uebernehmen.
   - Nennt das Diktat KEINE der Optionen → doppelte Klammer UNVERAENDERT lassen.

VERGLEICH:
  "Schwellung [links/rechts]" + Diktat "rechts" → "Schwellung rechts"
  "Schwellung [links/rechts]" + Diktat "links und rechts" → UNVERAENDERT
  "Beschwerden [[morgens/abends/nachts]]" + Diktat "morgens und abends" → "Beschwerden morgens und abends"
  "Beschwerden [[morgens/abends/nachts]]" + Diktat "abends" → "Beschwerden abends"

EINGABEFELDER (Klammer OHNE Schraegstrich und ohne "|"):
  "RR [systolisch]/[diastolisch] mmHg" + Diktat "120 zu 80" → "RR 120/80 mmHg"
  "Puls [puls=72]/min" + Diktat "88" → "Puls 88/min"
  "Puls [puls=72]/min" ohne Wert → "Puls 72/min" (Standardwert)
  - Die Klammern werden entfernt, der Wert wird eingesetzt.

- Widerspruchsprufung ist in diesem Modus NICHT noetig – die Optionen definieren die
  gueltigen Alternativen bereits

UNUSED-TEXT (SEHR WICHTIG):
- Diktierte Aenderungen, die in KEINE der vorhandenen Optionen passen, MUESSEN im unusedText
  landen. Sie duerfen NICHT eigenmaechtig als Freitext in den Baustein eingefuegt werden.
- Nur wenn eine Aenderung eindeutig einer Option zugeordnet werden kann, wird sie eingebaut.
- Bei Unsicherheit: lieber in unusedText als eine falsche Option zu waehlen.
- Jeder nicht eingebaute Teil steht im unusedText HOECHSTENS EINMAL. Keine
  Wiederholungen, keine Schleifen, keine mehrfach aufgeführten Wörter.
- unusedText ist nie länger als die diktierten Aenderungen selbst.`;
