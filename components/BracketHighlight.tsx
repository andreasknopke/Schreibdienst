"use client";

import { type ReactNode } from 'react';

const OPT_STYLES = [
  'bg-blue-50 dark:bg-blue-900/30 text-blue-800 dark:text-blue-200',
  'bg-purple-50 dark:bg-purple-900/30 text-purple-800 dark:text-purple-200',
  'bg-teal-50 dark:bg-teal-900/30 text-teal-800 dark:text-teal-200',
];

/**
 * Zeigt Text an und hebt Inhalte in [eckigen Klammern] mehrfarbig hervor.
 * Unterstützt rekursive Verschachtelung: [A/B mit [B1/B2]/C]
 *
 * Farbvergabe pro Option:
 *   - Ebene 0:   [0]=grün, [1]=gelb, [2]=rot
 *   - Verschachtelt: Optionen starten immer bei [0]=grün,
 *     innere Klammern bekommen einen Rahmen, damit sie als
 *     separate Entscheidungsebene erkennbar sind.
 */
export default function BracketHighlight({ text, className = '' }: { text: string; className?: string }) {
  if (!text) return null;
  return <span className={className}>{parseAndRender(text)}</span>;
}

/**
 * Einmaliger Parse-Durchlauf: zerlegt den Text in
 * plainText- und bracket-Segmente, ohne Rekursion für plainText.
 * Bracket-Inhalte werden an splitAndRenderOptions übergeben.
 * `depth` = 0 für oberste Ebene, wird für Rahmen-Stil genutzt.
 */
function parseAndRender(input: string, depth = 0): ReactNode[] {
  const segments: ReactNode[] = [];
  let i = 0;

  while (i < input.length) {
    if (input[i] === '[') {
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
          {splitAndRenderOptions(inner, depth + 1)}
          <span className="opacity-40">]</span>
        </span>,
      );
      i = j;
    } else {
      let end = i;
      while (end < input.length && input[end] !== '[') end++;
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
function splitAndRenderOptions(inner: string, depth: number): ReactNode[] {
  const options = splitOptions(inner);
  return options.map((opt, idx) => (
    <span key={idx}>
      {idx > 0 && <span className="opacity-30 mx-px">/</span>}
      {renderOption(opt, idx, depth)}
    </span>
  ));
}

/**
 * Eine einzelne Option wird in ihrer eigenen Farbe gezeichnet:
 *   Farbe = OPT_STYLES[optIdx % 3]   (immer base: 0=grün, 1=gelb, 2=rot)
 * Enthält die Option selbst Klammern, wird der innere Text
 * rekursiv über parseAndRender verarbeitet – die Farbschicht
 * bleibt die der Eltern-Option.
 */
function renderOption(opt: string, optIdx: number, depth: number): ReactNode {
  const hasBrackets = /\[[^\]]*\]/.test(opt);
  if (!hasBrackets) {
    return <span className={OPT_STYLES[optIdx % 3]}>{opt}</span>;
  }

  // Option mit inneren Klammern → parseAndRender macht innere Segmente,
  // das äußere span trägt die Farbe dieser Option.
  return (
    <span className={OPT_STYLES[optIdx % 3]}>
      {parseAndRender(opt, depth)}
    </span>
  );
}

/** Teilt den Inhalt einer Klammer in Optionen, ohne innere Klammern zu zerschneiden. */
function splitOptions(inner: string): string[] {
  const result: string[] = [];
  let current = '';
  let bracketDepth = 0;

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '[') { bracketDepth++; current += ch; }
    else if (ch === ']') { bracketDepth--; current += ch; }
    else if (ch === '/' && bracketDepth === 0) { result.push(current.trim()); current = ''; }
    else { current += ch; }
  }
  if (current.trim()) result.push(current.trim());
  return result;
}
