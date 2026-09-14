/**
 * Regressionstest für das Layout der Steuerleiste im Live-Modus.
 *
 * Nach dem Hinzufügen des Mikrofonpegels sind die Buttons in der schmalen
 * Ansicht über den Kartenrand hinausgelaufen. Dieser Test stellt sicher,
 * dass das Pegel-Meter im kompakten Modus kleiner rendert und keine
 * feste Status-Textbreite mehr einnimmt.
 *
 * @jest-environment jsdom
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import React from 'react';
import ReactDOMServer from 'react-dom/server';
import MicLevelMeter from '@/components/MicLevelMeter';

describe('MicLevelMeter compact mode', () => {
  it('renders fewer segments in compact mode', () => {
    const full = ReactDOMServer.renderToString(
      React.createElement(MicLevelMeter, { level: 50, active: true })
    );
    const compact = ReactDOMServer.renderToString(
      React.createElement(MicLevelMeter, { level: 50, active: true, compact: true })
    );

    const countSegments = (html: string) =>
      (html.match(/aria-label="Mikrofonpegel"/g) || []).length === 1
        ? (html.match(/bg-gray-200 dark:bg-gray-700/g) || []).length +
          (html.match(/bg-green-500/g) || []).length +
          (html.match(/bg-yellow-400/g) || []).length +
          (html.match(/bg-red-500/g) || []).length
        : 0;

    const fullSegments = countSegments(full);
    const compactSegments = countSegments(compact);

    expect(fullSegments).toBe(16);
    expect(compactSegments).toBe(8);
    expect(compactSegments).toBeLessThan(fullSegments);
  });

  it('hides the fixed-width status text in compact mode', () => {
    const compact = ReactDOMServer.renderToString(
      React.createElement(MicLevelMeter, { level: 50, active: true, compact: true })
    );

    expect(compact).not.toContain('w-[5.5rem]');
    expect(compact).not.toContain('Übersteuert');
    expect(compact).not.toContain('Zu leise');
  });

  it('keeps the status text visible in full mode', () => {
    const full = ReactDOMServer.renderToString(
      React.createElement(MicLevelMeter, { level: 50, active: true })
    );

    expect(full).toContain('w-[5.5rem]');
  });
});

describe('toolbar-row responsive guard', () => {
  it('defines flex-wrap and min-w-0 rules in globals.css', () => {
    // Wir lesen das Stylesheet direkt ein, weil jsdom @apply nicht auflöst.
    // So stellen wir sicher, dass das Pattern existiert und bei neuen Buttons
    // nicht vergessen werden kann.
    const css = readFileSync(join(__dirname, '../app/globals.css'), 'utf-8');

    expect(css).toMatch(/\.toolbar-row\s*\{[^}]*@apply[^}]*flex-wrap/s);
    expect(css).toMatch(/\.toolbar-row\s*>\s*\*\s*\{[^}]*@apply[^}]*min-w-0/s);
  });
});
