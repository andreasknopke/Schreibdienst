# Sätze kommen ans Ende ihres Abschnitts

Die gewählten **Sätze** eines Abschnitts werden **ans Ende dieses Abschnitts** gesetzt: nach dem
Grundtext und vor dem nächsten Marker, in Listenreihenfolge. Ist einem Satz **kein** Abschnitt
zugeordnet (oder fehlt sein Abschnitt im Text), kommt er wie bisher **ans Ende der Vorlage** —
es wird kein Abschnitt erfunden. Beides wird sichtbar gemeldet.

## Betrachtete Alternativen

- **Weiterhin alles ans Ende der Vorlage.** Abgelehnt bei Briefvorlagen: Bei einem ganzen Brief
  landeten Anamnese-, Befund- und Therapiesätze unterschiedslos unten — der Brief wäre unbrauchbar.
- **Sätze direkt nach einer Überschrift einsetzen** (vor den Grundtext). Abgelehnt: Der Grundtext
  eines Abschnitts ist dessen Rahmen; die Zusätze gehören hinter ihn.
- **Feste Einfügemarken je Abschnitt** (etwa `Anamnese:\n[Sätze]`). Abgelehnt: ein weiteres
  Syntax-Element, das der Autor falsch setzen kann.

## Konsequenzen

- Der bisherige Grund für das Anhängen am Ende — „verschiebt keine Format-Bereiche“ — gilt nicht
  mehr wörtlich. Das Einsetzen **funktioniert** trotzdem, weil die Format-Umsetzung
  inhaltsbasiert arbeitet. Es wird damit aber von der Eindeutigkeit der formatierten Textstücke
  abhängig: `remapRichTextRangesByContent` greift beim **ersten** Vorkommen und verliert die
  Formatierung, wenn das Stück nicht mehr auffindbar ist. Formate sind deshalb beim Testen des
  Briefes ein Prüfpunkt.
- Zwei Stellen waren auf „der Block steht am Ende“ verdrahtet und müssen auf „der Block ist
  **auffindbar**“ umgestellt werden: der Dopplungs-Schutz (`isTemplateBlockAtTail`) und das
  Ersetzen beim An- und Abwählen (`replaceOptionalSentenceBlock`). Sonst schreibt ein Klick den
  Block ein zweites Mal ans Ende, statt ihn zu ersetzen.
