export interface BracketColorSet {
  name: string;
  colors: [string, string, string];
  editor: {
    light: {
      bg: [string, string, string];
      text: [string, string, string];
    };
    dark: {
      bg: [string, string, string];
      text: [string, string, string];
    };
  };
}

export const BRACKET_COLOR_SETS: Record<string, BracketColorSet> = {
  neutral: {
    name: 'Neutral (Blau/Lila/Petrol)',
    colors: [
      'bg-blue-50 dark:bg-blue-900/30 text-blue-800 dark:text-blue-200',
      'bg-purple-50 dark:bg-purple-900/30 text-purple-800 dark:text-purple-200',
      'bg-teal-50 dark:bg-teal-900/30 text-teal-800 dark:text-teal-200',
    ],
    editor: {
      light: {
        bg: ['#eff6ff', '#faf5ff', '#f0fdfa'],
        text: ['#1e40af', '#6b21a8', '#0f766e'],
      },
      dark: {
        bg: ['rgba(59, 130, 246, 0.25)', 'rgba(168, 85, 247, 0.25)', 'rgba(20, 184, 166, 0.25)'],
        text: ['#bfdbfe', '#e9d5ff', '#99f6e4'],
      },
    },
  },
  warm: {
    name: 'Warm (Orange/Rosa/Oliv)',
    colors: [
      'bg-orange-50 dark:bg-orange-900/30 text-orange-800 dark:text-orange-200',
      'bg-rose-50 dark:bg-rose-900/30 text-rose-800 dark:text-rose-200',
      'bg-lime-50 dark:bg-lime-900/30 text-lime-800 dark:text-lime-200',
    ],
    editor: {
      light: {
        bg: ['#fff7ed', '#fff1f2', '#f7fee7'],
        text: ['#9a3412', '#9f1239', '#3f6212'],
      },
      dark: {
        bg: ['rgba(249, 115, 22, 0.25)', 'rgba(244, 63, 94, 0.25)', 'rgba(132, 204, 22, 0.25)'],
        text: ['#fed7aa', '#fecdd3', '#d9f99d'],
      },
    },
  },
  cool: {
    name: 'Kalt (Indigo/Fuchsia/Cyan)',
    colors: [
      'bg-indigo-50 dark:bg-indigo-900/30 text-indigo-800 dark:text-indigo-200',
      'bg-fuchsia-50 dark:bg-fuchsia-900/30 text-fuchsia-800 dark:text-fuchsia-200',
      'bg-cyan-50 dark:bg-cyan-900/30 text-cyan-800 dark:text-cyan-200',
    ],
    editor: {
      light: {
        bg: ['#eef2ff', '#fdf4ff', '#ecfeff'],
        text: ['#3730a3', '#86198f', '#155e75'],
      },
      dark: {
        bg: ['rgba(99, 102, 241, 0.25)', 'rgba(217, 70, 239, 0.25)', 'rgba(6, 182, 212, 0.25)'],
        text: ['#c7d2fe', '#f5d0fe', '#a5f3fc'],
      },
    },
  },
};

export const BRACKET_COLOR_STORAGE_KEY = 'bracketColorSet';
export const BRACKET_CUSTOM_COLORS_KEY = 'bracketCustomColors';

export function getActiveBracketSetId(): string {
  if (typeof window === 'undefined') return 'neutral';
  return localStorage.getItem(BRACKET_COLOR_STORAGE_KEY) || 'neutral';
}

export function getActiveBracketColors(): [string, string, string] {
  return getActiveBracketSet().colors;
}

export function setActiveBracketSetId(id: string): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(BRACKET_COLOR_STORAGE_KEY, id);
  applyBracketColorsToDocument();
  dispatchBracketColorChange();
}

export function setCustomBracketColors(colors: [string, string, string]): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(BRACKET_CUSTOM_COLORS_KEY, JSON.stringify(colors));
  setActiveBracketSetId('custom');
}

function dispatchBracketColorChange(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('bracketcolorschange'));
}

/**
 * Wendet die aktuellen Editor-Farben als CSS-Variablen auf :root an,
 * damit ::highlight() im Lexical-Editor das Schema übernimmt.
 */
export function applyBracketColorsToDocument(): void {
  if (typeof document === 'undefined') return;
  const set = getActiveBracketSet();
  const root = document.documentElement;
  for (let i = 0; i < 3; i++) {
    root.style.setProperty(`--bracket-opt-${i}-bg`, set.editor.light.bg[i]);
    root.style.setProperty(`--bracket-opt-${i}-text`, set.editor.light.text[i]);
    root.style.setProperty(`--bracket-opt-${i}-bg-dark`, set.editor.dark.bg[i]);
    root.style.setProperty(`--bracket-opt-${i}-text-dark`, set.editor.dark.text[i]);
  }
}

export function getActiveBracketSet(): BracketColorSet {
  const id = getActiveBracketSetId();
  if (id === 'custom') {
    if (typeof window === 'undefined') return BRACKET_COLOR_SETS.neutral;
    try {
      const customClasses = JSON.parse(localStorage.getItem(BRACKET_CUSTOM_COLORS_KEY) || 'null');
      if (Array.isArray(customClasses) && customClasses.length === 3 && customClasses.every((c) => typeof c === 'string')) {
        // Für Custom setzen wir dieselben Farbwerte wie Neutral als Fallback,
        // bis ein Picker echte RGB-Werte liefert.
        return { ...BRACKET_COLOR_SETS.neutral, colors: customClasses as [string, string, string] };
      }
    } catch {
      // ignore
    }
    return BRACKET_COLOR_SETS.neutral;
  }
  return BRACKET_COLOR_SETS[id] ?? BRACKET_COLOR_SETS.neutral;
}
