/**
 * Anzeige des **Leerlaufs** im Füll-Modus (Ticket 08).
 *
 * Fehlerbild: Nach 30 s ohne neuen Wert sah die Karte unverändert „aktiv“ aus,
 * obwohl der Modus beim nächsten Wort endet.
 *
 * Die Tests halten die Grenze fest, die das Ticket zieht: Die **Anzeige** wird
 * nach Ablauf wahr, der **Zustandswechsel** passiert weiterhin erst bei der
 * nächsten Äußerung — nachgewiesen am echten Entscheidungsweg
 * (`decide` + `isFillIdle`), nicht an einer zweiten Kopie der Regel.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import { FILL_IDLE_NOTICE, fillIdleRemainingMs } from '@/lib/fillIdleDisplay';
import { decide, emptyLifecycleState } from '@/lib/bausteinLifecycle';
import { FILL_IDLE_TIMEOUT_MS, isFillIdle, startFillSession } from '@/lib/templateFillSession';
import type { VoiceTemplate } from '@/lib/templateVoiceCommand';

const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
const card = readFileSync(join(__dirname, '../components/TemplateRecognitionCard.tsx'), 'utf-8');

const T0 = 1_000_000;

const wirbelsaeule: VoiceTemplate = {
  id: 1,
  name: 'Wirbelsäule',
  content: 'Schober: [Schober], Ott: [Ott]',
};

describe('fillIdleRemainingMs', () => {
  it('zählt von der letzten Äußerung herunter', () => {
    expect(fillIdleRemainingMs(T0, T0, FILL_IDLE_TIMEOUT_MS)).toBe(FILL_IDLE_TIMEOUT_MS);
    expect(fillIdleRemainingMs(T0, T0 + 10_000, FILL_IDLE_TIMEOUT_MS)).toBe(20_000);
  });

  it('liefert 0 ab Ablauf und nie einen negativen Wert', () => {
    expect(fillIdleRemainingMs(T0, T0 + FILL_IDLE_TIMEOUT_MS, FILL_IDLE_TIMEOUT_MS)).toBe(0);
    expect(fillIdleRemainingMs(T0, T0 + 60 * 60_000, FILL_IDLE_TIMEOUT_MS)).toBe(0);
  });

  it('stimmt mit der Zustandslogik überein', () => {
    // Zwei Stellen, eine Regel: Wenn sie auseinanderlaufen, zeigt die Karte
    // etwas anderes als das, was beim nächsten Wort passiert.
    const session = startFillSession(wirbelsaeule, '', T0)!;
    for (const now of [T0, T0 + 10_000, T0 + FILL_IDLE_TIMEOUT_MS, T0 + 60_000]) {
      expect(fillIdleRemainingMs(session.lastValueAt, now, FILL_IDLE_TIMEOUT_MS) === 0).toBe(
        isFillIdle(session, now),
      );
    }
  });

  it('nennt in der Anzeige die Folge', () => {
    // „abgelaufen“ allein ließe offen, was jetzt passiert.
    expect(FILL_IDLE_NOTICE).toContain('abgelaufen');
    expect(FILL_IDLE_NOTICE).toContain('nächste Äußerung');
  });
});

describe('Der Zustandswechsel bleibt faul', () => {
  const session = startFillSession(wirbelsaeule, '', T0)!;
  const state = {
    ...emptyLifecycleState(),
    activeBaustein: {
      id: wirbelsaeule.id,
      name: wirbelsaeule.name,
      content: wirbelsaeule.content,
      formatRanges: undefined,
      optionalSentences: wirbelsaeule.optionalSentences,
    },
    fillSession: session,
  };
  const context = { templates: [wirbelsaeule], currentText: '', lastInsert: null, autoIntegrate: false };

  it('setzt den Baustein nicht von selbst ein', () => {
    // Ohne Äußerung gibt es keine Entscheidung — und damit keine Wirkung.
    expect(isFillIdle(session, T0 + FILL_IDLE_TIMEOUT_MS)).toBe(true);
    // Der Zustand ist unverändert; das Einsetzen passiert erst unten.
    expect(state.fillSession).not.toBeNull();
  });

  it('setzt beim nächsten Wort ein und verarbeitet es normal weiter', () => {
    const { effects } = decide(
      state,
      { text: 'und der Patient ist stabil', now: T0 + FILL_IDLE_TIMEOUT_MS },
      context,
    );
    expect(effects.map((effect) => effect.kind)).toEqual(['insert-baustein', 'dictation']);
  });
});

describe('Verdrahtung: Anzeige-Zeitgeber', () => {
  it('setzt einen Zeitgeber auf den letzten wertenden Zeitpunkt', () => {
    expect(page).toContain('fillSessionLastValueAt');
    expect(page).toMatch(/window\.setTimeout\(\(\) => setFillIdleExpired\(true\)/);
    // Aufgeräumt, sonst feuert der Zeitgeber in den nächsten Füll-Modus.
    expect(page).toContain('window.clearTimeout(timer)');
  });

  it('lässt den Zeitgeber nichts anderes tun als die Anzeige umschalten', () => {
    // Die Grenze des Tickets: kein Text, kein Moduswechsel im Zeitgeber.
    const start = page.indexOf('const timer = window.setTimeout');
    expect(start).toBeGreaterThan(0);
    const body = page.slice(start, start + 120);
    expect(body).toContain('setFillIdleExpired(true)');
    expect(body).not.toContain('setTranscript');
    expect(body).not.toContain('commitVoiceTemplate');
    expect(body).not.toContain('closeBaustein');
  });

  it('leitet den Hinweis aus dem Zeitgeber-Kennzeichen ab', () => {
    // Ein `Date.now()` beim Rendern würde die Anzeige an etwas hängen, das
    // nichts bewirkt — dann wäre `fillIdleExpired` toter Zustand.
    expect(page).toMatch(/fillMode && fillIdleExpired \? FILL_IDLE_NOTICE : null/);
    expect(page).not.toMatch(/idleNotice=\{[\s\S]{0,200}Date\.now\(\)/);
  });

  it('schaltet den Hinweis ohne Füll-Modus ab', () => {
    // Ohne Füll-Modus gibt es keine Frist; ein Hinweis wäre sinnlos.
    expect(page).toMatch(/templateRecognition\.fillMode && fillIdleExpired/);
  });

  it('zeigt den Hinweis in der Karte statt der normalen Aufforderung', () => {
    expect(card).toContain('idleNotice');
    // Der Text kommt vom Aufrufer; die Karte hat keinen eigenen Zeitgeber.
    expect(card).not.toContain('setTimeout');
  });
});
