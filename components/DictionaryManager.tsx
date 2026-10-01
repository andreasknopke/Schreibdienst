"use client";
import { useState, useEffect } from 'react';
import { useAuth } from './AuthProvider';
import { areWordsPhoneticallySimilar } from '../lib/phoneticMatch';
import { addDictionaryEntry } from '@/lib/dictionaryApi';
import { type DictionarySet, readDictionarySet, writeDictionarySet, DICTIONARY_SET_CHANGED_EVENT } from '@/lib/dictionarySet';

interface DictionaryEntry {
  wrong: string;
  correct: string;
  addedAt: string;
}

interface DictionaryManagerProps {
  initialWrong?: string;
}

const DICTIONARY_CHANGED_EVENT = 'schreibdienst:dictionary-changed';

function notifyDictionaryChanged(detail?: { scope?: string; wrong?: string; correct?: string }) {
  window.dispatchEvent(new CustomEvent(DICTIONARY_CHANGED_EVENT, {
    detail: { scope: 'private', ...detail }
  }));
}

export default function DictionaryManager({ initialWrong = '' }: DictionaryManagerProps) {
  const { getAuthHeader, getDbTokenHeader } = useAuth();
  const [entries, setEntries] = useState<DictionaryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [warning, setWarning] = useState('');
  const [needsPhoneticConfirmation, setNeedsPhoneticConfirmation] = useState(false);
  // Form state
  const [wrong, setWrong] = useState(initialWrong);
  const [correct, setCorrect] = useState('');
  const [addToGroup, setAddToGroup] = useState(false);
  const [adding, setAdding] = useState(false);
  const [dictionarySet, setDictionarySet] = useState<DictionarySet>('medical');

  useEffect(() => {
    setDictionarySet(readDictionarySet());
    const handleChange = () => setDictionarySet(readDictionarySet());
    window.addEventListener(DICTIONARY_SET_CHANGED_EVENT, handleChange);
    return () => window.removeEventListener(DICTIONARY_SET_CHANGED_EVENT, handleChange);
  }, []);

  const handleToggleDictionarySet = () => {
    const next: DictionarySet = dictionarySet === 'medical' ? 'alltag' : 'medical';
    writeDictionarySet(next);
    setDictionarySet(next);
  };

  const fetchEntries = async () => {
    try {
      const response = await fetch('/api/dictionary?scope=private', {
        headers: { 
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        }
      });
      const data = await response.json();
      if (data.entries) {
        setEntries(data.entries);
      }
    } catch {
      setError('Fehler beim Laden des Wörterbuchs');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchEntries();
  }, []);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    // Phonetische Vorab-Prüfung: Wenn die Wörter zu verschieden sind,
    // muss der Benutzer explizit bestätigen.
    if (!needsPhoneticConfirmation && !areWordsPhoneticallySimilar(wrong, correct)) {
      setNeedsPhoneticConfirmation(true);
      setWarning(
        `„${wrong}“ und „${correct}“ sind phonetisch sehr verschieden. ` +
        `Dieser Eintrag könnte zu unerwünschten Ersetzungen führen.\n` +
        `✅ Gut: „Schole“ → „Chole“ (klingt ähnlich)  —  ❌ Schlecht: „Patient“ → „Befund“ (klingt verschieden)`
      );
      return;
    }

    setAdding(true);
    setNeedsPhoneticConfirmation(false);

    try {
      const result = await addDictionaryEntry(
        { wrong, correct, addToGroup },
        { 'Authorization': getAuthHeader(), ...getDbTokenHeader() },
      );

      if (!result.success) {
        setError(result.error || 'Fehler beim Hinzufügen');
        return;
      }

      notifyDictionaryChanged({ scope: 'private', wrong, correct });
      const successMsg = `"${wrong}" → "${correct}" hinzugefügt`;
      setSuccess(successMsg);
      if (result.warning) {
        setWarning(result.warning);
      } else {
        setWarning('');
      }
      setWrong('');
      setCorrect('');
      setAddToGroup(false);
      await fetchEntries();
    } catch (err) {
      console.error('[DictionaryManager] Add error:', err);
      setError('Verbindungsfehler');
    } finally {
      setAdding(false);
    }
  };

  const handleDelete = async (wrongWord: string) => {
    setError('');
    setSuccess('');

    try {
      const response = await fetch('/api/dictionary', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        },
        body: JSON.stringify({ wrong: wrongWord })
      });

      const data = await response.json();

      if (response.status === 401) {
        setError('Sitzung abgelaufen - bitte erneut anmelden');
        return;
      }

      if (data.success) {
        setSuccess(`"${wrongWord}" gelöscht`);
        await fetchEntries();
        notifyDictionaryChanged();
      } else {
        setError(data.error || 'Fehler beim Löschen');
      }
    } catch {
      setError('Verbindungsfehler');
    }
  };

  // Quick add from text selection
  const handleQuickAdd = (wrongText: string) => {
    setWrong(wrongText);
    setCorrect('');
    // Focus on correct field
    document.getElementById('correct-input')?.focus();
  };

  return (
    <div className="space-y-4">
      {error && (
        <div className="text-sm text-red-600 bg-red-50 dark:bg-red-900/20 px-3 py-2 rounded-lg">
          {error}
        </div>
      )}

      {success && (
        <div className="text-sm text-green-600 bg-green-50 dark:bg-green-900/20 px-3 py-2 rounded-lg">
          {success}
        </div>
      )}

      {warning && (
        <div className="text-sm text-amber-700 bg-amber-50 dark:bg-amber-900/20 px-3 py-2 rounded-lg border border-amber-200 dark:border-amber-800">
          <span className="font-medium">⚠️ Hinweis zum phonetischen Matching: </span>
          {warning}
        </div>
      )}

      {/* Fachwörter-Modus: steuert, ob die medizinischen Wörterbücher angewendet werden */}
      <div className="flex items-start justify-between gap-3 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
        <div className="min-w-0">
          <div className="text-sm font-medium">Medizinische Fachwörter</div>
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            {dictionarySet === 'medical'
              ? 'Aktiv: alle phonetischen Wörterbücher (Standard, Abteilung, persönlich) werden angewendet.'
              : 'Aus: Diktat läuft in Alltagssprache, ohne die medizinischen Wörterbücher.'}
          </p>
        </div>
        <button
          type="button"
          onClick={handleToggleDictionarySet}
          className={`shrink-0 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
            dictionarySet === 'medical'
              ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
              : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'
          }`}
          aria-pressed={dictionarySet === 'medical'}
          title={
            dictionarySet === 'medical'
              ? 'Medizinische Fachwörter sind aktiv. Klicken zum Umschalten auf Alltagssprache.'
              : 'Alltagssprache ist aktiv. Klicken zum Umschalten auf Medizinische Fachwörter.'
          }
        >
          {dictionarySet === 'medical' ? 'Medizinisch' : 'Alltagssprache'}
        </button>
      </div>

      {/* Add Entry Form */}
      <form onSubmit={handleAdd} className="space-y-3 p-3 bg-gray-50 dark:bg-gray-800 rounded-lg">
        <h4 className="font-medium text-sm">Neuen Eintrag hinzufügen</h4>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-xs text-gray-500 block mb-1">Falsch erkannt</label>
            <input
              type="text"
              className="input text-sm"
              placeholder="z.B. Osteosynth ese"
              value={wrong}
              onChange={(e) => { setWrong(e.target.value); setNeedsPhoneticConfirmation(false); setWarning(''); }}
              required
            />
          </div>
          <div>
            <label className="text-xs text-gray-500 block mb-1">Korrekt</label>
            <input
              id="correct-input"
              type="text"
              className="input text-sm"
              placeholder="z.B. Osteosynthese"
              value={correct}
              onChange={(e) => { setCorrect(e.target.value); setNeedsPhoneticConfirmation(false); setWarning(''); }}
              required
            />
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-400 cursor-pointer">
          <input
            type="checkbox"
            checked={addToGroup}
            onChange={(e) => setAddToGroup(e.target.checked)}
            className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
          />
          <span>ins Abteilungswörterbuch übernehmen</span>
        </label>

        <div className="flex justify-end">
          <button type="submit" className="btn btn-primary text-sm" disabled={adding}>
            {adding ? 'Füge hinzu...' : needsPhoneticConfirmation ? 'Trotzdem speichern' : 'Hinzufügen'}
          </button>
        </div>
      </form>

      {/* Entries List */}
      <div className="space-y-2">
        <h4 className="font-medium text-sm flex items-center justify-between">
          <span>Mein Wörterbuch</span>
          <span className="text-xs text-gray-500 font-normal">{entries.length} Einträge</span>
        </h4>
        
        {loading ? (
          <div className="text-sm text-gray-500">Lade...</div>
        ) : entries.length === 0 ? (
          <div className="text-sm text-gray-500 p-3 bg-gray-50 dark:bg-gray-800 rounded-lg">
            Noch keine Einträge. Fügen Sie Wörter hinzu, die häufig falsch erkannt werden.
          </div>
        ) : (
          <div className="max-h-80 overflow-y-auto space-y-1">
            {entries.map((entry) => (
              <div key={entry.wrong} className="flex items-center justify-between p-2 bg-gray-50 dark:bg-gray-800 rounded-lg text-sm gap-2">
                <div className="flex items-center gap-2 overflow-hidden flex-1 min-w-0">
                  <span className="text-red-600 dark:text-red-400 line-through truncate">{entry.wrong}</span>
                  <span className="text-gray-400 flex-shrink-0">→</span>
                  <span className="text-green-600 dark:text-green-400 font-medium truncate">{entry.correct}</span>
                </div>

                <div className="flex items-center gap-1 flex-shrink-0">
                  <button
                    onClick={() => handleDelete(entry.wrong)}
                    className="text-gray-400 hover:text-red-600 p-1"
                    title="Löschen"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M18 6L6 18"/>
                      <path d="M6 6l12 12"/>
                    </svg>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export { DictionaryManager };
