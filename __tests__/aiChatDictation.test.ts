/**
 * Diktat ins KI-Chat-Feld (gemeldet 28.10.2026).
 *
 * Fehlerbild: Der Arzt klickt in das Chat-Feld „Abschnitt/Brief bearbeiten“ und
 * diktiert — der Text erschien aber im Arztbrief. Ursache: Die Sprachpipeline
 * schrieb immer in das aktive Feld; das Chat-Feld hatte keinen eigenen Weg.
 *
 * Deshalb gilt jetzt: Ein Klick ins Chat-Feld macht es zum Ziel des nächsten
 * Diktats. Ein Klick in ein Diktatfeld setzt das Ziel zurück.
 *
 * Bewusst **kein** `document.activeElement`-Test: Der Aufnahme-Knopf stiehlt den
 * Fokus, danach wäre die Prüfung schon falsch. Das Ziel wird beim Start der
 * Aufnahme festgehalten und gilt für die ganze Aufnahme.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
const buttons = readFileSync(join(__dirname, '../components/CustomActionButtons.tsx'), 'utf-8');

const start = page.slice(
  page.indexOf('async function startRecordingImpl()'),
  page.indexOf('async function stopRecording()'),
);
const drain = page.slice(
  page.indexOf('const drainVadCommitQueue = useCallback'),
  page.indexOf('const handleVadUtterance = useCallback'),
);

describe('Ziel des Diktats', () => {
  it('merkt sich den Klick ins Chat-Feld', () => {
    expect(page).toContain("const [dictationSink, setDictationSinkState] = useState<'editor' | 'aiChat'>('editor')");
    expect(page).toContain('const setDictationSink = useCallback(');
    expect(page).toContain("onAskFocus={() => setDictationSink('aiChat')}");
  });

  it('setzt das Ziel beim Klick in ein Diktatfeld zurück', () => {
    // Sonst bliebe das Mikrofon für immer am Chat-Feld hängen.
    expect(page).toContain('const markDictationSinkEditor = useCallback(');
    expect(page).toContain('markDictationSinkEditor()');
    // Der Arztbrief-Editor hat einen eigenen onFocus (kein handleFieldActivation).
    expect(page).toContain("onFocus={(editor) => { markDictationSinkEditor();");
  });

  it('hält das Ziel für die ganze Aufnahme fest', () => {
    // Ein Fokuswechsel mitten im Diktat darf den Text nicht auf zwei Ziele
    // verteilen.
    expect(start).toContain("const chatDictation = dictationSinkRef.current === 'aiChat'");
    expect(start).toContain('dictatingIntoChatRef.current = chatDictation');
  });

  it('gibt ein geleertes Chat-Feld wieder frei', () => {
    // Nach dem Absenden räumt der Chat seinen Text — danach gehört das Mikrofon
    // wieder dem Brief.
    const updater = page.slice(
      page.indexOf('const updateAiChatText = useCallback'),
      page.indexOf('const dictatingIntoChatRef = useRef(false)'),
    );
    expect(updater).toContain('if (!next.trim()) {');
    expect(updater).toContain("setDictationSink('editor')");
  });
});

describe('Textlauf im Chat-Modus', () => {
  it('startet aus dem Chat-Text, nicht aus dem Brief', () => {
    // Sonst würde der Brieftext mitgeschleppt und ans Chat-Feld angehängt.
    expect(start).toContain('const startingFieldText = chatDictation');
    expect(start).toContain('? aiChatTextRef.current');
  });

  it('schreibt den Textlauf ins Chat-Feld', () => {
    expect(drain).toContain('if (chatDictation) {');
    expect(drain).toContain('updateAiChatText(combinedCommittedText);');
  });

  it('überspringt den Baustein-Lebenszyklus', () => {
    // Im Chat gibt es keine Bausteine, keine Klammern und keine Vorlagen.
    expect(drain).toContain('if (!chatDictation) {');
    expect(drain).toContain('const stateKnowsBaustein = Boolean(');
    // Der Baustein-Auftrag darf nicht zusätzlich in den Block schreiben.
    expect(drain).toContain('if (!chatDictation) {\n        void flushVoiceTemplateJobs();');
  });

  it('arbeitet beim Stoppen nichts ein', () => {
    expect(drain).toContain('if (chatDictation) {\n        pendingTemplateIntegrationRef.current = false;');
    expect(page).toContain('if (dictatingIntoChatRef.current) {\n        pendingTemplateIntegrationRef.current = false;');
  });

  it('zeigt keine zweite Textvorschau', () => {
    // Der Text steht schon im Chat-Feld.
    expect(drain).toContain('if (chatDictation) {\n        // Die Vorschau gehört zum Diktatfeld');
  });
});

describe('Chat-Feld ist steuerbar', () => {
  it('lässt den Text von außen führen', () => {
    expect(buttons).toContain('askText?: string;');
    expect(buttons).toContain('onAskTextChange?: (value: string) => void;');
    expect(buttons).toContain('onAskFocus?: () => void;');
    expect(buttons).toContain('const askText = controlledAskText ?? internalAskText;');
  });

  it('meldet den Fokus aus dem Chat-Feld', () => {
    expect(buttons).toContain('onFocus={onAskFocus}');
  });

  it('wird von der Seite mit dem diktierten Text versorgt', () => {
    expect(page).toContain('askText={aiChatText}');
    expect(page).toContain('onAskTextChange={updateAiChatText}');
  });
});
