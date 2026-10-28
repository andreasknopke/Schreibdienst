/**
 * Verlauf der KI-Chat-Anweisungen (Wunsch 28.10.2026).
 *
 * Der Chat merkt sich nichts: Wer dieselbe Formulierung später noch einmal
 * braucht, müsste sie neu tippen oder diktieren. Der Verlauf hält die letzten
 * Anweisungen fest — aufklappbar, damit er die schmale Werkzeugleiste nicht
 * füllt.
 *
 * Getestet wird **durch die Schnittstelle** von `lib/aiChatHistory`: Die Liste
 * ist die Wahrheit, Speicherform und Begrenzung sind Implementierung.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import {
  AI_CHAT_HISTORY_LIMIT,
  appendHistoryEntry,
  createHistoryEntry,
  historyTimeLabel,
  loadAiChatHistory,
  saveAiChatHistory,
  type AiChatHistoryEntry,
} from '@/lib/aiChatHistory';

const component = readFileSync(join(__dirname, '../components/CustomActionButtons.tsx'), 'utf-8');

/** Minimaler localStorage-Ersatz (die Testumgebung ist `node`, ohne DOM). */
function withStorage(initial: Record<string, string> = {}): {
  store: Record<string, string>;
  restore: () => void;
} {
  const store = { ...initial };
  const previous = (global as any).window;
  (global as any).window = {
    localStorage: {
      getItem: (key: string) => (key in store ? store[key] : null),
      setItem: (key: string, value: string) => { store[key] = value; },
      removeItem: (key: string) => { delete store[key]; },
    },
  };
  return {
    store,
    restore: () => {
      if (previous === undefined) delete (global as any).window;
      else (global as any).window = previous;
    },
  };
}

const entry = (prompt: string, now = 1_700_000_000_000): AiChatHistoryEntry =>
  createHistoryEntry({ prompt, status: 'ok', outcome: 'apply', now });

describe('appendHistoryEntry', () => {
  it('legt die neueste Anweisung oben an', () => {
    const list = appendHistoryEntry(appendHistoryEntry([], entry('erste', 1)), entry('zweite', 2));
    expect(list.map((e) => e.prompt)).toEqual(['zweite', 'erste']);
  });

  it('führt dieselbe Anweisung nicht doppelt', () => {
    // Wer denselben Satz zweimal abschickt, will ihn einmal im Verlauf sehen.
    const list = appendHistoryEntry(appendHistoryEntry([], entry('gleich', 1)), entry('gleich', 2));
    expect(list).toHaveLength(1);
    expect(list[0].createdAt).toBe(2);
  });

  it('erlaubt dieselbe Anweisung, wenn etwas dazwischen liegt', () => {
    let list: AiChatHistoryEntry[] = [];
    list = appendHistoryEntry(list, entry('a', 1));
    list = appendHistoryEntry(list, entry('b', 2));
    list = appendHistoryEntry(list, entry('a', 3));
    expect(list.map((e) => e.prompt)).toEqual(['a', 'b', 'a']);
  });

  it('begrenzt die Länge', () => {
    let list: AiChatHistoryEntry[] = [];
    for (let i = 0; i < AI_CHAT_HISTORY_LIMIT + 5; i += 1) {
      list = appendHistoryEntry(list, entry(`anweisung ${i}`, i));
    }
    expect(list).toHaveLength(AI_CHAT_HISTORY_LIMIT);
    // Die ältesten fallen heraus, nicht die neuesten.
    expect(list[0].prompt).toBe(`anweisung ${AI_CHAT_HISTORY_LIMIT + 4}`);
    expect(list.some((e) => e.prompt === 'anweisung 0')).toBe(false);
  });

  it('ignoriert leere Anweisungen', () => {
    const empty = createHistoryEntry({ prompt: '   ', status: 'ok' });
    expect(appendHistoryEntry([], empty)).toEqual([]);
  });
});

describe('createHistoryEntry', () => {
  it('entfernt überflüssigen Leerraum', () => {
    // Diktat liefert Zeilenumbrüche und Mehrfach-Leerzeichen — im Verlauf steht
    // eine Zeile.
    const created = createHistoryEntry({ prompt: '  Formuliere\n\nden   Text kürzer  ', status: 'ok' });
    expect(created.prompt).toBe('Formuliere den Text kürzer');
  });

  it('merkt sich, was mit dem Ergebnis passiert ist', () => {
    expect(createHistoryEntry({ prompt: 'x', status: 'ok', outcome: 'copy' }).outcome).toBe('copy');
  });

  it('lässt das Ergebnis bei einem Fehler weg', () => {
    // Bei einem Fehler gibt es kein Ergebnis — ein „übernommen“ wäre gelogen.
    const failed = createHistoryEntry({ prompt: 'x', status: 'error', outcome: 'apply' });
    expect(failed.outcome).toBeUndefined();
  });

  it('vergibt unterschiedliche Kennungen', () => {
    const a = createHistoryEntry({ prompt: 'a', status: 'ok', now: 1 });
    const b = createHistoryEntry({ prompt: 'b', status: 'ok', now: 1 });
    expect(a.id).not.toBe(b.id);
  });
});

describe('Speicher', () => {
  it('liest zurück, was geschrieben wurde', () => {
    const storage = withStorage();
    try {
      const list = [entry('erste', 1), entry('zweite', 2)];
      saveAiChatHistory(list);
      expect(loadAiChatHistory().map((e) => e.prompt)).toEqual(['erste', 'zweite']);
    } finally {
      storage.restore();
    }
  });

  it('kommt ohne Speicher aus', () => {
    // Die Testumgebung ist `node`; im Browser kann localStorage gesperrt sein.
    // Der Verlauf ist eine Bequemlichkeit, kein Datenverlust.
    expect(loadAiChatHistory()).toEqual([]);
    expect(() => saveAiChatHistory([entry('x')])).not.toThrow();
  });

  it('verwirft kaputten Inhalt, statt zu scheitern', () => {
    const storage = withStorage({ 'schreibdienst:ai-chat-history': 'kein JSON' });
    try {
      expect(loadAiChatHistory()).toEqual([]);
    } finally {
      storage.restore();
    }
  });

  it('behält nur gültige Einträge', () => {
    // Nach einem halben Schreibvorgang darf der Verlauf nicht ganz weg sein.
    const storage = withStorage({
      'schreibdienst:ai-chat-history': JSON.stringify([
        { prompt: 'gut', status: 'ok', createdAt: 5 },
        { prompt: '', status: 'ok', createdAt: 6 },
        { prompt: 'ohne Status', createdAt: 7 },
        { prompt: 'ohne Zeit', status: 'ok' },
        null,
      ]),
    });
    try {
      expect(loadAiChatHistory().map((e) => e.prompt)).toEqual(['gut']);
    } finally {
      storage.restore();
    }
  });

  it('kürzt zu lange gespeicherte Listen', () => {
    const tooMany = Array.from({ length: AI_CHAT_HISTORY_LIMIT + 10 }, (_, i) => ({
      prompt: `p${i}`,
      status: 'ok',
      createdAt: i,
      id: `id-${i}`,
    }));
    const storage = withStorage({ 'schreibdienst:ai-chat-history': JSON.stringify(tooMany) });
    try {
      expect(loadAiChatHistory()).toHaveLength(AI_CHAT_HISTORY_LIMIT);
    } finally {
      storage.restore();
    }
  });
});

describe('historyTimeLabel', () => {
  it('zeigt heute nur die Uhrzeit', () => {
    const now = new Date(2026, 9, 28, 15, 30).getTime();
    const then = new Date(2026, 9, 28, 9, 5).getTime();
    expect(historyTimeLabel(then, now)).toBe('09:05');
  });

  it('zeigt ältere Einträge mit Datum', () => {
    const now = new Date(2026, 9, 28, 15, 30).getTime();
    const then = new Date(2026, 8, 3, 9, 5).getTime();
    expect(historyTimeLabel(then, now)).toBe('03.09.');
  });
});

describe('Chat-Feld', () => {
  it('lädt den Verlauf erst nach dem Mount', () => {
    // Im Server-Render gibt es kein localStorage — ein anderer Stand beim
    // Hydratisieren würde die Seite neu aufbauen.
    expect(component).toContain('useEffect(() => {\n    setHistory(loadAiChatHistory());\n  }, []);');
  });

  it('schreibt jede Anweisung in den Verlauf', () => {
    expect(component).toContain('recordHistory(prompt, \'ok\', outcome);');
    expect(component).toContain("recordHistory(prompt, 'error');");
  });

  it('bietet einen Auf-/Zuklapp-Schalter mit Anzahl', () => {
    expect(component).toContain('🕘 Verlauf ({history.length})');
    expect(component).toContain('aria-expanded={historyOpen}');
    expect(component).toContain('historyOpen ? \'▾\' : \'▸\'');
  });

  it('ist zugeklappt, bis der Arzt ihn öffnet', () => {
    // Die Werkzeugleiste ist schmal — der Verlauf darf sie nicht füllen.
    expect(component).toContain('const [historyOpen, setHistoryOpen] = useState(false);');
  });

  it('holt eine alte Anweisung per Klick ins Feld', () => {
    // Das ist der Nutzen des Verlaufs: noch einmal absenden, ohne neu zu diktieren.
    expect(component).toContain('setAskText(entry.prompt);');
    expect(component).toContain('askTextareaRef.current?.focus();');
  });

  it('lässt sich leeren', () => {
    expect(component).toContain('Verlauf leeren');
    expect(component).toContain('saveAiChatHistory([]);');
  });

  it('zeigt nur im Chat-Feld einen Verlauf', () => {
    // Die kompakte Eingabe im Funktions-Abschnitt hat keinen eigenen Verlauf.
    expect(component).toContain('showAskInput && !isFieldScope && askComposer && history.length > 0');
  });
});
