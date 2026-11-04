/**
 * Getrennt gesprochene Satzzeichen-Komposita im Live-Diktat.
 *
 * Regression: „Doppelpunkt“ funktioniert nur, solange die Engine es als EIN
 * Token liefert. Schreibt sie „Doppel Punkt“ (zwei Wörter) oder verteilt sie
 * die beiden Teile auf zwei Chunks, greift im Befehls-Parser nur das Muster
 * `\bpunkt\b` – daraus wurde „Doppel.“ statt „:“. Dasselbe gilt für
 * „Strich Punkt“ (→ „;“) und die Kombinationen mit Frage/Ausrufe.
 *
 * Die Werkzeuge dafür sind die bereits vorhandenen beiden Ebenen:
 * der Anhänge-Schritt (`appendOnlineText`) und die Befehlsausführung
 * (`applyOnlineCommand`). Der zusammengeschriebene Fall („Doppelpunkt“) läuft
 * unverändert über die Steuerwort-Ersetzung.
 */
import { applyOnlineUtteranceToText } from '@/lib/textFormatting';

describe('Kompositum in einer Äußerung', () => {
  it('setzt „Doppel Punkt“ als Doppelpunkt', () => {
    expect(applyOnlineUtteranceToText('Befund', 'Doppel Punkt')).toBe('Befund:');
  });

  it('setzt „Doppel Punkt“ mit folgendem Text als Doppelpunkt', () => {
    expect(
      applyOnlineUtteranceToText('Befund', 'Doppel Punkt Keine Auffälligkeiten'),
    ).toBe('Befund: Keine Auffälligkeiten');
  });

  it('lässt nach dem Doppelpunkt die Schreibung des Modells stehen', () => {
    // Nach einem Doppelpunkt schreibt der Code nicht eigenmächtig groß – das
    // bleibt (wie bisher) dem Modell überlassen.
    expect(
      applyOnlineUtteranceToText('Befund', 'Doppel Punkt keine Auffälligkeiten'),
    ).toBe('Befund: keine Auffälligkeiten');
  });

  it('setzt „Strich Punkt“ als Semikolon', () => {
    expect(applyOnlineUtteranceToText('Befund', 'Strich Punkt')).toBe('Befund;');
  });

  it('setzt „Frage Punkt“ als Fragezeichen', () => {
    expect(applyOnlineUtteranceToText('Seit wann', 'Frage Punkt')).toBe('Seit wann?');
  });

  it('setzt „Ausrufe Punkt“ als Ausrufezeichen', () => {
    expect(applyOnlineUtteranceToText('Sehr gut', 'Ausrufe Punkt')).toBe('Sehr gut!');
  });

  it('setzt das Kompositum auch am Textanfang', () => {
    expect(applyOnlineUtteranceToText('', 'Doppel Punkt')).toBe(':');
  });
});

describe('Kompositum über zwei Äußerungen', () => {
  it('erkennt „Doppel“ aus dem vorherigen Chunk', () => {
    const nachDoppel = applyOnlineUtteranceToText('Befund', 'Doppel');
    expect(nachDoppel).toBe('Befund Doppel');
    expect(applyOnlineUtteranceToText(nachDoppel, 'Punkt')).toBe('Befund:');
  });

  it('erkennt „Strich“ aus dem vorherigen Chunk', () => {
    const nachStrich = applyOnlineUtteranceToText('Befund', 'Strich');
    expect(applyOnlineUtteranceToText(nachStrich, 'Punkt')).toBe('Befund;');
  });
});

describe('Zusammengeschriebene Form bleibt unverändert', () => {
  it('setzt „Doppelpunkt“ als Doppelpunkt', () => {
    expect(applyOnlineUtteranceToText('Befund', 'Doppelpunkt')).toBe('Befund:');
  });

  it('setzt „Strichpunkt“ als Semikolon', () => {
    // „Strichpunkt“ stand in der Befehlsliste, hatte aber kein Muster.
    expect(applyOnlineUtteranceToText('Befund', 'Strichpunkt')).toBe('Befund;');
  });

  it('hängt nach „Doppelpunkt“ keinen automatischen Punkt an', () => {
    // Die Engine beendet den Chunk mit einem Satzpunkt. Nach einem diktierten
    // Satzzeichen ist er redundant – „Befund:.“ war das Fehlerbild.
    expect(applyOnlineUtteranceToText('Befund', 'Doppelpunkt.')).toBe('Befund:');
  });

  it('hängt auch nach „Fragezeichen“ keinen Punkt an', () => {
    expect(applyOnlineUtteranceToText('Seit wann', 'Fragezeichen.')).toBe('Seit wann?');
  });
});

describe('Kein Punkt nach vorhandenem Satzzeichen', () => {
  it('verdoppelt einen diktierten Punkt nicht nach dem Doppelpunkt', () => {
    const mitDoppelpunkt = applyOnlineUtteranceToText('Befund', 'Doppelpunkt');
    expect(mitDoppelpunkt).toBe('Befund:');
    expect(applyOnlineUtteranceToText(mitDoppelpunkt, '.')).toBe('Befund:');
    expect(applyOnlineUtteranceToText(mitDoppelpunkt, 'Punkt')).toBe('Befund:');
  });
});

describe('Unberührte Fälle', () => {
  it('lässt einen gewöhnlichen Punkt weiterhin zu', () => {
    expect(applyOnlineUtteranceToText('Der Patient ist wach', 'Punkt')).toBe(
      'Der Patient ist wach.',
    );
  });

  it('lässt „Punkt“ nach anderem Wort unangetastet', () => {
    expect(applyOnlineUtteranceToText('Der Befund ist', 'gut Punkt')).toBe(
      'Der Befund ist gut.',
    );
  });

  it('setzt nach „Doppel“ am Satzanfang weiterhin das Kompositum', () => {
    expect(applyOnlineUtteranceToText('Befund', 'Doppel')).toBe('Befund Doppel');
  });
});
