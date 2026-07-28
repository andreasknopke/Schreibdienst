"use client";

import { type ReactNode } from 'react';

const OPT_STYLES = [
  'bg-green-100 dark:bg-green-900/40 text-green-800 dark:text-green-200',
  'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200',
  'bg-red-100 dark:bg-red-900/40 text-red-800 dark:text-red-200',
];

/**
 * Parst einen Text in Segmente und wendet die Farbe rekursiv an.
 * Jede Verschachtelungsebene verschiebt den Farbindex um +1,
 * sodass Unter-Optionen einen Ton der Elternfarbe annehmen.
 */
export default function BracketHighlight({ text, className = '' }: { text: string; className?: string }) {
  if (!text) return null;
  return <span className={className}>{renderSegments(text, 0)}</span>;
}

/** Rekursive Darstellung: `depth` = aktuelle Schachtelungstiefe (0=oberste Ebene) */
function renderSegments(input: string, depth: number): ReactNode[] {
  const segments: ReactNode[] = [];
  let i = 0;

  while (i < input.length) {
    if (input[i] === '[') {
      // Äußerste Klammer finden (ausbalanciert)
      const bracketStart = i;
      let bracketDepth = 1;
      let j = i + 1;
      while (j < input.length && bracketDepth > 0) {
        if (input[j] === '[') bracketDepth++;
        else if (input[j] === ']') bracketDepth--;
        j++;
      }
      const inner = input.slice(bracketStart + 1, j - 1);
      const options = splitOptions(inner);

      segments.push(
        <span key={`b-${bracketStart}`} className="rounded px-0.5 font-medium whitespace-nowrap">
          <span className="opacity-50">[</span>
          {options.map((opt, optIdx) => (
            <span key={optIdx}>
              {optIdx > 0 && <span className="opacity-40 mx-px">/</span>}
              {renderOption(opt, depth, optIdx)}
            </span>
          ))}
          <span className="opacity-50">]</span>
        </span>,
      );

      i = j;
    } else {
      // Text sammeln bis zur nächsten Klammer
      let end = i;
      while (end < input.length && input[end] !== '[') end++;
      segments.push(<span key={`t-${i}`}>{input.slice(i, end)}</span>);
      i = end;
    }
  }

  return segments;
}

/** Teilt den Inhalt einer Klammer in Optionen, ohne innere Klammern zu zerschneiden. */
function splitOptions(inner: string): string[] {
  const result: string[] = [];
  let current = '';
  let bracketDepth = 0;

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '[') {
      bracketDepth++;
      current += ch;
    } else if (ch === ']') {
      bracketDepth--;
      current += ch;
    } else if (ch === '/' && bracketDepth === 0) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) result.push(current.trim());
  return result;
}

/** Rendert eine einzelne Option – rekursiv, wenn sie Klammern enthält. */
function renderOption(opt: string, parentDepth: number, optIndex: number): ReactNode {
  const hasNestedBrackets = /\[[^\]]*\]/.test(opt);
  if (hasNestedBrackets) {
    // Verschachtelt: Kinder bekommen verschobene Farbe (parentDepth + 1)
    return (
      <span className={OPT_STYLES[(parentDepth + optIndex) % 3]}>
        {renderSegments(opt, parentDepth + 1)}
      </span>
    );
  }
  // Einfache Option ohne Verschachtelung
  return <span className={OPT_STYLES[(parentDepth + optIndex) % 3]}>{opt}</span>;
}
