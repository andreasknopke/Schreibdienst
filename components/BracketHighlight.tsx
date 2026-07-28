"use client";

import { type ReactNode } from 'react';

const OPT_STYLES = [
  'bg-green-100 dark:bg-green-900/40 text-green-800 dark:text-green-200',
  'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200',
  'bg-red-100 dark:bg-red-900/40 text-red-800 dark:text-red-200',
];

/**
 * Zeigt Text an und hebt Inhalte in [eckigen Klammern] mehrfarbig hervor.
 * Unterstützt rekursive Verschachtelung: [A/B mit [B1/B2]/C]
 *
 * Farbvergabe pro Option:
 *   - Ebene 0:   [0]=grün, [1]=gelb, [2]=rot
 *   - Verschachtelt: Optionen starten immer bei [0]=grün,
 *     das umgebende span in der Elternfarbe sorgt für optische Abschattung.
 */
export default function BracketHighlight({ text, className = '' }: { text: string; className?: string }) {
  if (!text) return null;
  return <span className={className}>{parseAndRender(text)}</span>;
}

/**
 * Einmaliger Parse-Durchlauf: zerlegt den Text in
 * plainText- und bracket-Segmente, ohne Rekursion für plainText.
 * Bracket-Inhalte werden an splitAndRenderOptions übergeben.
 */
function parseAndRender(input: string): ReactNode[] {
  const segments: ReactNode[] = [];
  let i = 0;

  while (i < input.length) {
    if (input[i] === '[') {
      // Ausbalancierte schließende Klammer finden
      const start = i;
      let depth = 1;
      let j = i + 1;
      while (j < input.length && depth > 0) {
        if (input[j] === '[') depth++;
        else if (input[j] === ']') depth--;
        j++;
      }
      const inner = input.slice(start + 1, j - 1);

      segments.push(
        <span key={`b-${start}`} className="rounded px-0.5 font-medium whitespace-nowrap">
          <span className="opacity-40">[</span>
          {splitAndRenderOptions(inner)}
          <span className="opacity-40">]</span>
        </span>,
      );
      i = j;
    } else {
      let end = i;
      while (end < input.length && input[end] !== '[') end++;
      segments.push(<span key={`t-${i}`}>{input.slice(i, end)}</span>);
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
function splitAndRenderOptions(inner: string): ReactNode[] {
  const options = splitOptions(inner);
  return options.map((opt, idx) => (
    <span key={idx}>
      {idx > 0 && <span className="opacity-30 mx-px">/</span>}
      {renderOption(opt, idx)}
    </span>
  ));
}

/**
 * Eine einzelne Option wird in ihrer eigenen Farbe gezeichnet:
 *   Farbe = OPT_STYLES[optIdx % 3]   (immer base: 0=grün, 1=gelb, 2=rot)
 * Enthält die Option selbst Klammern, wird der innere Text
 * rekursiv über parseAndRender verarbeitet – die Farbschicht
 * bleibt aber die der Eltern-Option.
 */
function renderOption(opt: string, optIdx: number): ReactNode {
  const hasBrackets = /\[[^\]]*\]/.test(opt);
  if (!hasBrackets) {
    return <span className={OPT_STYLES[optIdx % 3]}>{opt}</span>;
  }

  // Option mit inneren Klammern → parseAndRender macht innere Segmente,
  // das äußere span trägt die Farbe dieser Option.
  return (
    <span className={OPT_STYLES[optIdx % 3]}>
      {parseAndRender(opt)}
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
