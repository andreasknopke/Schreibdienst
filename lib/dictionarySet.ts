// Wörterbuch-Modus: "medical" nutzt die medizinischen Fachwörterbücher,
// "alltag" schaltet sie ab. Die Einstellung gilt global und wird von der
// Diktat-Seite und dem Wörterbuch-Dialog gemeinsam verwendet.
export type DictionarySet = 'alltag' | 'medical';

const STORAGE_KEY = 'schreibdienst:dictionary-set';

export const DICTIONARY_SET_CHANGED_EVENT = 'schreibdienst:dictionary-set-changed';

export function readDictionarySet(): DictionarySet {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'medical' || saved === 'alltag') {
      return saved;
    }
  } catch {
    // localStorage nicht verfügbar
  }
  return 'medical';
}

export function writeDictionarySet(value: DictionarySet): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // localStorage nicht verfügbar
  }
  window.dispatchEvent(new CustomEvent(DICTIONARY_SET_CHANGED_EVENT, { detail: value }));
}
