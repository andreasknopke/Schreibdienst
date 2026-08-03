export const CONTRADICTION_OPTIONEN = `
Der Textbaustein enthält Wahlmöglichkeiten in [eckigen Klammern], z. B. "[Option A/Option B]".

DEINE AUFGABE FUER [ECKIGE KLAMMERN] (STRENG NACH PRIORITAET):
1. Pruefe, ob die diktierte Aenderung EXAKT mit einer der Optionen uebereinstimmt
   (auch synonymisch, z.B. "rechte Seite" = "rechts").
2. Nur bei exakter Uebereinstimmung: Ersetze die gesamte eckige Klammer
   inklusive Inhalt durch diese Option.
3. Stimmt KEINE Option exakt ueberein: Lasse die Klammer UNVERAENDERT.
   Waehle NICHT die "am naechsten liegende" Option als Kompromiss.

MEHRFACHAUSWAHL [[...]]:
Doppelte eckige Klammern [[Option A/Option B/Option C]] bedeuten, dass MEHRERE
Optionen gleichzeitig zutreffen koennen. Waehle ALLE Optionen aus, die die
diktierte Aenderung nennt, und verbinde sie mit " und " bzw. Komma:
  "[[morgens/abends/tagsueber/nachts]]" + Diktat "morgens und abends"
  → "morgens und abends" (Klammern entfernt)
Dasselbe Prinzip wie oben: Nur EXAKT genannte Optionen uebernehmen; wenn keine
der Optionen genannt wird, lasse die doppelte Klammer UNVERAENDERT.

- Widerspruchsprufung ist in diesem Modus NICHT noetig – die Optionen definieren die
  gueltigen Alternativen bereits

UNUSED-TEXT (SEHR WICHTIG):
- Diktierte Aenderungen, die in KEINE der vorhandenen Optionen passen, MUESSEN im unusedText
  landen. Sie duerfen NICHT eigenmaechtig als Freitext in den Baustein eingefuegt werden.
- Nur wenn eine Aenderung eindeutig einer Option zugeordnet werden kann, wird sie eingebaut.
- Bei Unsicherheit: lieber in unusedText als eine falsche Option zu waehlen.`;
