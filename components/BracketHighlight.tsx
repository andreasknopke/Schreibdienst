"use client";

import { useState, useEffect, type ReactNode } from 'react';
import {
  getActiveBracketColors,
  getActiveBracketSetId,
  getCustomBracketHexColors,
} from '@/lib/bracketColors';
import { splitBracketOptions, findBracketAt } from '@/lib/bracketOptionSplit';

/**
 * Zeigt Text an und hebt Inhalte in [eckigen Klammern] mehrfarbig hervor.
 * Unterstützt rekursive Verschachtelung: [A/B mit [B1/B2]/C]
 *
 * Farbvergabe pro Option:
 *   - Ebene 0:   [0], [1], [2] aus dem gewählten Farbset
 *   - Verschachtelt: Optionen starten immer bei [0],
 *     innere Klammern bekommen einen Rahmen, damit sie als
 *     separate Entscheidungsebene erkennbar sind.
 */
export default function BracketHighlight({ text, className = '' }: { text: string; className?: string }) {
  const [styles, setStyles] = useState<[string, string, string]>(() => getActiveBracketColors());
  const [customHex, setCustomHex] = useState<[string, string, string] | null>(() =>
    getActiveBracketSetId() === 'custom' ? getCustomBracketHexColors() : null,
  );

  useEffect(() => {
    setStyles(getActiveBracketColors());
    setCustomHex(getActiveBracketSetId() === 'custom' ? getCustomBracketHexColors() : null);
    const handler = () => {
      setStyles(getActiveBracketColors());
      setCustomHex(getActiveBracketSetId() === 'custom' ? getCustomBracketHexColors() : null);
    };
    window.addEventListener('bracketcolorschange', handler);
    return () => window.removeEventListener('bracketcolorschange', handler);
  }, []);

  if (!text) return null;
  return <span className={className}>{parseAndRender(text, 0, styles, customHex)}</span>;
}

/**
 * Einmaliger Parse-Durchlauf: zerlegt den Text in
 * plainText- und bracket-Segmente, ohne Rekursion für plainText.
 * Bracket-Inhalte werden an splitAndRenderOptions übergeben.
 * `depth` = 0 für oberste Ebene, wird für Rahmen-Stil genutzt.
 */
function parseAndRender(input: string, depth = 0, styles: [string, string, string], customHex?: [string, string, string] | null): ReactNode[] {
  const segments: ReactNode[] = [];
  let i = 0;

  while (i < input.length) {
    // Optionale Sätze {{ … }}: amber hervorgehoben und immer sichtbar (der
    // Editor markiert denselben Bereich; hier in der Vorschau als Block).
    if (input[i] === '{' && input[i + 1] === '{') {
      const close = input.indexOf('}}', i + 2);
      if (close !== -1) {
        const inner = input.slice(i + 2, close);
        segments.push(
          <span
            key={`opt-${i}-${depth}`}
            className="rounded bg-amber-100 px-0.5 font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200 whitespace-nowrap border border-dashed border-amber-400 dark:border-amber-600"
            title="Optionaler Satz – wird nur eingesetzt, wenn ein markantes Wort daraus gesagt wird"
          >
            <span className="opacity-40">{'{{ '}</span>
            {parseAndRender(inner, depth + 1, styles, customHex)}
            <span className="opacity-40">{' }}'}</span>
          </span>,
        );
        i = close + 2;
        continue;
      }
    }

    if (input[i] === '[') {
      // Doppelte Klammer [[...]] = Mehrfachauswahl: mehrere Optionen können
      // gleichzeitig zutreffen. Wird mit ☑-Marker und gestricheltem Rahmen
      // dargestellt, damit sie sich visuell von der Einzelauswahl unterscheidet.
      if (input[i + 1] === '[') {
        const bracket = findBracketAt(input, i);
        if (bracket && bracket.isMulti) {
          const inner = input.slice(bracket.innerStart, bracket.innerEnd);
          segments.push(
            <span key={`b-${i}-${depth}`} className="rounded px-0.5 font-medium whitespace-nowrap border border-dashed border-current">
              <span className="opacity-40">[[</span>
              <span className="mr-0.5" title="Mehrfachauswahl – mehrere Optionen können zutreffen">☑</span>
              {splitAndRenderOptions(inner, depth + 1, styles, customHex)}
              <span className="opacity-40">]]</span>
            </span>,
          );
          i = bracket.closeEnd;
          continue;
        }
        // Keine gültige doppelte Klammer → normal weiterlaufen lassen
      }

      // Ausbalancierte schließende Klammer finden
      const start = i;
      let bracketDepth = 1;
      let j = i + 1;
      while (j < input.length && bracketDepth > 0) {
        if (input[j] === '[') bracketDepth++;
        else if (input[j] === ']') bracketDepth--;
        j++;
      }
      const inner = input.slice(start + 1, j - 1);

      // Ab Ebene 1 (verschachtelt) bekommen die Klammern einen Rahmen,
      // damit der User sie als eigene Entscheidungsebene erkennt.
      const isNested = depth > 0;
      const bracketClass = isNested
        ? 'border border-current rounded px-0.5 font-medium whitespace-nowrap'
        : 'rounded px-0.5 font-medium whitespace-nowrap';

      segments.push(
        <span key={`b-${start}-${depth}`} className={bracketClass}>
          <span className="opacity-40">[</span>
          {splitAndRenderOptions(inner, depth + 1, styles, customHex)}
          <span className="opacity-40">]</span>
        </span>,
      );
      i = j;
    } else {
      // Mindestens ein Zeichen vorrücken, damit ein einzelnes `{` keine
      // Endlos-Schleife erzeugt; nur ein echtes `{{` beendet den Textabschnitt.
      let end = i + 1;
      while (end < input.length && input[end] !== '[' && !(input[end] === '{' && input[end + 1] === '{')) end++;
      segments.push(<span key={`t-${i}-${depth}`}>{input.slice(i, end)}</span>);
      i = end;
    }
  }
  return segments;
}

/**
 * Zerlegt den Inhalt einer Klammer an '/' (nicht innerhalb
 * verschachtelter Klammern) und färbt jede Option ein.
 * Optionen mit verschachtelten Klammern werden rekursiv aufgerufen.
 */
function splitAndRenderOptions(inner: string, depth: number, styles: [string, string, string], customHex?: [string, string, string] | null): ReactNode[] {
  const options = splitBracketOptions(inner).map((o) => o.text);
  return options.map((opt, idx) => (
    <span key={idx}>
      {idx > 0 && <span className="opacity-30 mx-px">/</span>}
      {renderOption(opt, idx, depth, styles, customHex)}
    </span>
  ));
}

/**
 * Eine einzelne Option wird in ihrer eigenen Farbe gezeichnet:
 *   Farbe = styles[optIdx % 3]   (immer base: 0, 1, 2)
 * Enthält die Option selbst Klammern, wird der innere Text
 * rekursiv über parseAndRender verarbeitet – die Farbschicht
 * bleibt die der Eltern-Option.
 */
function renderOption(opt: string, optIdx: number, depth: number, styles: [string, string, string], customHex?: [string, string, string] | null): ReactNode {
  const hasBrackets = /\[[^\]]*\]/.test(opt);
  const colorIdx = optIdx % 3;

  if (!hasBrackets) {
    if (customHex) {
      const hex = customHex[colorIdx];
      return <span style={{ backgroundColor: hex + '18', color: hex, borderRadius: '0.125rem', padding: '0 0.125rem' }}>{opt}</span>;
    }
    return <span className={styles[colorIdx]}>{opt}</span>;
  }

  // Option mit inneren Klammern → parseAndRender macht innere Segmente,
  // das äußere span trägt die Farbe dieser Option.
  if (customHex) {
    const hex = customHex[colorIdx];
    return (
      <span style={{ backgroundColor: hex + '18', color: hex, borderRadius: '0.125rem', padding: '0 0.125rem' }}>
        {parseAndRender(opt, depth, styles, customHex)}
      </span>
    );
  }
  return (
    <span className={styles[colorIdx]}>
      {parseAndRender(opt, depth, styles, customHex)}
    </span>
  );
}
