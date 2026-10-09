/**
 * Regressionstest für die farbliche Hervorhebung optionaler Sätze ({{ … }})
 * in der Vorlagen-Vorschau (`components/BracketHighlight.tsx`).
 *
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOMServer from 'react-dom/server';
import BracketHighlight from '@/components/BracketHighlight';

function render(text: string): string {
  return ReactDOMServer.renderToString(React.createElement(BracketHighlight, { text }));
}

describe('BracketHighlight: optionale Sätze {{ … }}', () => {
  it('hebt einen optionalen Satz amber hervor', () => {
    const html = render('Befund: unauffällig.{{ Der Patient ist mobil. }}');
    expect(html).toContain('bg-amber-100');
    expect(html).toContain('Optionaler Satz');
    expect(html).toContain('Der Patient ist mobil.');
    // Die {{ }}-Marker werden sichtbar dargestellt.
    expect(html).toContain('{{');
    expect(html).toContain('}}');
  });

  it('lässt normalen Text ohne optionale Sätze unverändert', () => {
    const html = render('Nur ein normaler Befund.');
    expect(html).not.toContain('bg-amber-100');
    expect(html).toContain('Nur ein normaler Befund.');
  });

  it('färbt Optionen innerhalb eines optionalen Satzes weiter ein', () => {
    const html = render('{{ Schwellung [links/rechts] }}');
    // Die Option „links“ behält ihre eigene Farbklasse (nicht nur amber).
    expect(html).toContain('bg-amber-100');
    expect(html).toContain('links');
    expect(html).toContain('rechts');
  });

  it('behandelt ein einzelnes { als normalen Text (keine Endlosschleife)', () => {
    const html = render('Geschweifte { Klammer einzeln } im Text.');
    expect(html).toContain('Klammer einzeln');
    expect(html).not.toContain('bg-amber-100');
  });
});
