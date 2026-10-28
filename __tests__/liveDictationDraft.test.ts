import { emptyEditorBlocksByField } from '@/lib/editorBlocks';
import {
  clearLiveDictationDraft,
  readLiveDictationDraft,
  writeLiveDictationDraft,
  type LiveDictationDraft,
} from '@/lib/liveDictationDraft';

function makeDraft(overrides: Partial<LiveDictationDraft> = {}): LiveDictationDraft {
  return {
    transcript: 'Befundtext',
    methodik: 'Methodik',
    beurteilung: 'Beurteilung',
    mode: 'befund',
    richTextFormats: { transcript: [], methodik: [], beurteilung: [] },
    editorBlocksByField: emptyEditorBlocksByField(),
    activeBlockId: null,
    showMultiBausteinMode: false,
    activeField: 'befund',
    ...overrides,
  };
}

describe('liveDictationDraft', () => {
  afterEach(() => clearLiveDictationDraft());

  it('liefert den Entwurf für denselben Benutzer zurück', () => {
    const draft = makeDraft();
    writeLiveDictationDraft('Arzt', draft);

    expect(readLiveDictationDraft('Arzt')).toBe(draft);
  });

  it('vergleicht den Benutzernamen ohne Groß-/Kleinschreibung und Leerzeichen', () => {
    const draft = makeDraft();
    writeLiveDictationDraft(' Arzt ', draft);

    expect(readLiveDictationDraft('arzt')).toBe(draft);
  });

  it('liefert keinen Entwurf für einen anderen Benutzer', () => {
    writeLiveDictationDraft('Arzt', makeDraft());

    expect(readLiveDictationDraft('Sekretariat')).toBeNull();
  });

  it('gibt nach clearLiveDictationDraft nichts mehr zurück', () => {
    writeLiveDictationDraft('Arzt', makeDraft());
    clearLiveDictationDraft();

    expect(readLiveDictationDraft('Arzt')).toBeNull();
  });
});
