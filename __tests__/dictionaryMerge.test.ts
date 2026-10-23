import { mergeDictionary, type DictionaryEntryLike } from '@/lib/dictionaryMerge';

type Entry = DictionaryEntryLike & { matchStem?: boolean; useInPrompt?: boolean };

const e = (wrong: string, correct: string, extra: Partial<Entry> = {}): Entry => ({
  wrong,
  correct,
  ...extra,
});

describe('mergeDictionary', () => {
  it('gibt im Modus alltag eine leere Liste zurück', () => {
    const merged = mergeDictionary({
      private: [e('Azetabulum', 'Acetabulum')],
      group: [e('Schole', 'Chole')],
      standard: [e('Duktus', 'Ductus')],
      dictionarySet: 'alltag',
    });
    expect(merged).toEqual([]);
  });

  it('lässt private group und standard schlagen', () => {
    const merged = mergeDictionary({
      private: [e('Azetabulum', 'Acetabulum')],
      group: [e('Azetabulum', 'Acetabulum-Gruppe')],
      standard: [e('Azetabulum', 'Acetabulum-Standard')],
      dictionarySet: 'medical',
    });
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ correct: 'Acetabulum', source: 'private' });
  });

  it('lässt group standard schlagen', () => {
    const merged = mergeDictionary({
      group: [e('Schole', 'Chole')],
      standard: [e('Schole', 'Schole-Standard')],
      dictionarySet: 'medical',
    });
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ correct: 'Chole', source: 'group' });
  });

  it('nimmt standard auf, wenn keine höhere Quelle den Schlüssel hat', () => {
    const merged = mergeDictionary({
      group: [e('Schole', 'Chole')],
      standard: [e('Duktus', 'Ductus')],
      dictionarySet: 'medical',
    });
    expect(merged.map((entry) => entry.source)).toEqual(['group', 'standard']);
    expect(merged.map((entry) => entry.correct)).toEqual(['Chole', 'Ductus']);
  });

  it('behandelt Groß-/Kleinschreibung und Whitespace als denselben Schlüssel', () => {
    const merged = mergeDictionary({
      private: [e('  AZETABULUM ', 'Acetabulum')],
      standard: [e('Azetabulum', 'Acetabulum-Standard')],
      dictionarySet: 'medical',
    });
    expect(merged).toHaveLength(1);
    expect(merged[0].source).toBe('private');
  });

  it('behält innerhalb einer Quelle den ersten Eintrag und warnt', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const merged = mergeDictionary({
      private: [e('Azetabulum', 'Erster'), e('azetabulum', 'Zweiter')],
      dictionarySet: 'medical',
    });
    expect(merged).toHaveLength(1);
    expect(merged[0].correct).toBe('Erster');
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('behält Reihenfolge private → group → standard', () => {
    const merged = mergeDictionary({
      standard: [e('S1', 'S1')],
      group: [e('G1', 'G1')],
      private: [e('P1', 'P1')],
      dictionarySet: 'medical',
    });
    expect(merged.map((entry) => entry.wrong)).toEqual(['P1', 'G1', 'S1']);
  });

  it('reicht alle Felder durch und ergänzt source', () => {
    const merged = mergeDictionary({
      private: [e('Schole', 'Chole', { matchStem: true, useInPrompt: false })],
      dictionarySet: 'medical',
    });
    expect(merged[0]).toMatchObject({
      wrong: 'Schole',
      correct: 'Chole',
      matchStem: true,
      useInPrompt: false,
      source: 'private',
    });
  });

  it('überspringt Einträge ohne wrong', () => {
    const merged = mergeDictionary({
      private: [{ wrong: '', correct: 'X' }],
      dictionarySet: 'medical',
    });
    expect(merged).toEqual([]);
  });
});
