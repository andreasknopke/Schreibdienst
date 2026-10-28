/**
 * Eine Vorschau, zwei Orte (gemeldet 26.10.2026).
 *
 * Fehlerbild: Im Füll-Modus stand die Vorlagen-Vorschau **blau** in der
 * Werkzeugleiste und ließ sich nicht in die Mitte holen. Sie sah damit wie eine
 * zweite, parallele Anzeige neben der grünen Box aus („Aktiver Baustein“) — es
 * ist aber derselbe Baustein, nur mit der Werte-Liste.
 *
 * Deshalb gilt jetzt: **eine** Entscheidung (`lib/bausteinAnzeige`) über Form
 * **und** Ort, und beide Formen tragen denselben Ortswechsel.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
const card = readFileSync(join(__dirname, '../components/TemplateRecognitionCard.tsx'), 'utf-8');

describe('Die Karte ist dieselbe Anzeige wie die grüne Box', () => {
  it('trägt denselben Grünton statt eines eigenen Blaus', () => {
    // Ein eigener Blauton für den Füll-Modus ließ zwei verschiedene Dinge
    // vermuten. Beide zeigen den aktiven Baustein.
    expect(card).toContain('border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-800 dark:bg-emerald-900/20');
    expect(card).not.toContain('border-blue-300 bg-blue-50');
    expect(card).not.toContain('text-blue-800 dark:text-blue-200');
  });

  it('nennt sich wie die grüne Box', () => {
    expect(card).toContain('🧩 Aktiver Baustein: {name}');
    expect(page).toContain('🧩 Aktiver Baustein: {activeTemplateContext.name}');
  });

  it('hat beide Ortswechsel-Knöpfe', () => {
    expect(card).toContain('onShowCenter');
    expect(card).toContain('onShowSide');
    expect(card).toContain('title="Zentral im Editor anzeigen"');
    expect(card).toContain('title="Seitlich anzeigen (bleibt gespeichert)"');
  });
});

describe('Der Ort kommt aus einer Entscheidung', () => {
  it('liest Form und Ort aus `bausteinAnzeige`', () => {
    expect(page).toContain('const bausteinAnzeigeZiel = bausteinAnzeige({');
    expect(page).toContain("bausteinAnzeigeZiel.kind === 'card'");
    expect(page).toContain("bausteinAnzeigeZiel.place === 'center'");
  });

  it('zeigt die Karte zentral, wenn der Arzt die Mitte gewählt hat', () => {
    // Vorher stand die Karte nur in der Werkzeugleiste — der Füll-Modus war
    // dort festgenagelt.
    const zentral = page.slice(
      page.indexOf("{bausteinAnzeigeZiel.place === 'center'"),
      page.indexOf('{pendingTemplateInsertChoice &&'),
    );
    expect(zentral).toContain('<TemplateRecognitionCard');
    expect(zentral).toContain('onShowSide={showBausteinInSide}');
  });

  it('zeigt die Karte in der Werkzeugleiste nur bei seitlicher Wahl', () => {
    const leiste = page.slice(
      page.indexOf("{bausteinAnzeigeZiel.kind === 'card'"),
      page.indexOf('{FUNCTIONS_PANEL_SECTION_ID}'),
    );
    expect(leiste).toContain("bausteinAnzeigeZiel.place === 'side'");
    expect(leiste).toContain('onShowCenter={showBausteinInCenter}');
  });

  it('lässt den Füll-Modus beim Wechsel in die Mitte bestehen', () => {
    // Sonst ginge die Werte-Liste verloren — sie ist im Füll-Modus die einzige
    // Anzeige der offenen Felder.
    expect(page).toContain('if (!templateRecognitionRef.current?.fillMode) setTemplateRecognition(null);');
  });

  it('baut für den seitlichen Platz die Karte aus dem aktiven Baustein', () => {
    expect(page).toContain('const showBausteinInSide = useCallback(');
    expect(page).toContain('current?.fillMode');
  });

  it('nutzt den Ortswechsel der grünen Box und der Karte gemeinsam', () => {
    // Zwei Knöpfe, eine Wirkung — sonst laufen die Anzeigen wieder auseinander.
    const grueneBox = page.slice(
      page.indexOf('🧩 Aktiver Baustein: {activeTemplateContext.name}'),
      page.indexOf('{pendingTemplateInsertChoice &&'),
    );
    expect(grueneBox).toContain('onClick={showBausteinInSide}');
  });
});

/**
 * „fertig“ bei sichtbarer Vorschau (gemeldet 26.10.2026).
 *
 * Fehlerbild: Innerhalb **einer** Aufnahme wurde „fertig“ ignoriert und landete
 * als Fließtext. Erst Aufnahme-Stopp und neu starten räumte den Baustein auf,
 * weil dort `finalizeTemplateFillSession` unabhängig vom Zustand läuft.
 *
 * Ursache: Der Entscheidungszustand kannte den Baustein nicht (mehr), die
 * Vorschau zeigte ihn aber — `decide` sah deshalb nur gewöhnliches Diktat.
 * Die Anzeige ist ein Versprechen; der Befehl muss es einlösen.
 */
describe('„fertig“ löst ein, was die Anzeige verspricht', () => {
  const drain = page.slice(
    page.indexOf('const drainVadCommitQueue = useCallback'),
    page.indexOf('const utteranceNow = Date.now()'),
  );

  it('prüft den reinen Befehl gegen den sichtbaren Baustein', () => {
    expect(drain).toContain('isOnlyBausteinCloseCommand(entry.text)');
    expect(drain).toContain('const stateKnowsBaustein = Boolean(');
    expect(drain).toContain('const uiShowsBaustein = Boolean(');
    expect(drain).toContain('templateRecognitionRef.current || activeTemplateContextRef.current');
  });

  it('geht dann denselben Weg wie der Knopf „✓ Fertig“', () => {
    // Genau diese Gleichheit fehlte: Der Knopf funktionierte, der Befehl nicht.
    const reparatur = drain.slice(drain.indexOf('Anzeige ohne Zustand'));
    expect(reparatur).toContain('finishBaustein();');
  });

  it('greift nicht, solange der Zustand den Baustein kennt', () => {
    // Sonst umginge die Reparatur `decide` — samt Protokoll, Klammer-Einschüben
    // und `lastClosedTemplate` (nötig, damit der Baustein-Block seine Vorlage
    // behält).
    expect(drain).toContain('!stateKnowsBaustein && uiShowsBaustein');
    expect(drain).toContain('lifecycleRef.current.fillSession || lifecycleRef.current.activeBaustein');
  });

  it('nennt den Grund im Protokoll', () => {
    // Ohne Eintrag wäre im Log nicht zu sehen, welcher Weg gegriffen hat.
    expect(drain).toContain('Baustein geschlossen (Anzeige ohne Zustand)');
  });
});
