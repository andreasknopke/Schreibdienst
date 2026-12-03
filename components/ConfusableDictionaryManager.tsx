"use client";
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from './AuthProvider';
import { parseAlternatives } from '../lib/confusableDictionary';

interface ConfusableEntry {
  word: string;
  alternatives: string[];
}

const CONFUSABLE_CHANGED_EVENT = 'schreibdienst:confusable-dictionary-changed';

function notifyConfusableChanged() {
  window.dispatchEvent(new CustomEvent(CONFUSABLE_CHANGED_EVENT, { detail: { scope: 'confusable' } }));
}

export default function ConfusableDictionaryManager() {
  const { getAuthHeader, getDbTokenHeader } = useAuth();
  const [entries, setEntries] = useState<ConfusableEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [word, setWord] = useState('');
  const [alternatives, setAlternatives] = useState('');
  const [adding, setAdding] = useState(false);

  const fetchEntries = useCallback(async () => {
    try {
      const response = await fetch('/api/confusable-dictionary', {
        headers: { 'Authorization': getAuthHeader(), ...getDbTokenHeader() },
      });
      const data = await response.json();
      if (data.entries) setEntries(data.entries);
    } catch {
      setError('Fehler beim Laden');
    } finally {
      setLoading(false);
    }
  }, [getAuthHeader, getDbTokenHeader]);

  useEffect(() => { fetchEntries(); }, [fetchEntries]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!word.trim()) return;
    const alts = parseAlternatives(alternatives);
    if (alts.length === 0) {
      setError('Bitte mindestens eine Alternative angeben.');
      setSuccess('');
      return;
    }
    setError('');
    setSuccess('');
    setAdding(true);
    try {
      const response = await fetch('/api/confusable-dictionary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': getAuthHeader(), ...getDbTokenHeader() },
        body: JSON.stringify({ word: word.trim(), alternatives: alts }),
      });
      const data = await response.json();
      if (response.ok && data.success) {
        const trimmedWord = word.trim();
        setSuccess(`"${trimmedWord}" → ${alts.join(', ')} gespeichert`);
        setWord('');
        setAlternatives('');
        setEntries((prev) => {
          const filtered = prev.filter((en) => en.word !== trimmedWord);
          return [...filtered, { word: trimmedWord, alternatives: alts }];
        });
        notifyConfusableChanged();
      } else {
        setError(data.error || 'Fehler');
      }
    } catch {
      setError('Verbindungsfehler');
    } finally {
      setAdding(false);
    }
  };

  const handleDelete = async (wordToDelete: string) => {
    setError('');
    setSuccess('');
    try {
      const response = await fetch('/api/confusable-dictionary', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', 'Authorization': getAuthHeader(), ...getDbTokenHeader() },
        body: JSON.stringify({ word: wordToDelete }),
      });
      const data = await response.json();
      if (data.success) {
        setEntries((prev) => prev.filter((en) => en.word !== wordToDelete));
        setSuccess(`"${wordToDelete}" gelöscht`);
        notifyConfusableChanged();
      } else {
        setError(data.error || 'Fehler');
      }
    } catch {
      setError('Verbindungsfehler');
    }
  };

  const handleReset = async () => {
    if (!confirm('Verwechslungs-Wörterbuch auf Werkseinstellungen zurücksetzen? Alle manuellen Änderungen gehen verloren.')) return;
    setError('');
    setSuccess('');
    try {
      const response = await fetch('/api/confusable-dictionary', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'Authorization': getAuthHeader(), ...getDbTokenHeader() },
        body: JSON.stringify({ action: 'reset' }),
      });
      const data = await response.json();
      if (data.success) {
        setSuccess(`Zurückgesetzt auf ${data.count} Standard-Einträge`);
        await fetchEntries();
        notifyConfusableChanged();
      } else {
        setError(data.error || 'Fehler');
      }
    } catch {
      setError('Verbindungsfehler');
    }
  };

  return (
    <div className="space-y-4">
      {error && (
        <div className="text-sm text-red-600 bg-red-50 dark:bg-red-900/20 px-3 py-2 rounded-lg">{error}</div>
      )}
      {success && (
        <div className="text-sm text-green-600 bg-green-50 dark:bg-green-900/20 px-3 py-2 rounded-lg">{success}</div>
      )}

      <div className="text-sm text-gray-600 dark:text-gray-400 bg-blue-50 dark:bg-blue-900/20 px-3 py-2 rounded-lg">
        Für Wörter, die das Live-Transkript regelmäßig mit einem ähnlichen Begriff verwechselt
        (z.B. gesprochen „Gonalgie", geschrieben „Gonarthrose"). Die Phone-Kette wird nur abgefragt,
        wenn eines dieser Wörter im Text steht – danach wird geprüft, ob akustisch das geschriebene
        Wort oder eine der Alternativen gesprochen wurde.
      </div>

      <div className="text-xs text-gray-600 dark:text-gray-400 bg-gray-50 dark:bg-gray-800 px-3 py-2 rounded-lg space-y-1">
        <p className="font-medium text-gray-700 dark:text-gray-300">Wie geprüft wird (IPA-Abgleich)</p>
        <p>
          Beide Seiten werden in IPA-Lautschrift übersetzt und artikulatorisch verglichen (Länge,
          Betonung, Vokalhöhe, Koda-r, Auslautvereinfachungen). Dadurch zählen „Arteria" und „Atria"
          als klar verschieden, während z.&nbsp;B. „Gonarthrose"/„Gonalgie" sauber auseinanderfallen.
        </p>
        <p className="pt-1 font-medium text-gray-700 dark:text-gray-300">Was daraus folgt</p>
        <ul className="list-disc list-inside space-y-0.5">
          <li>
            <span className="text-green-600 dark:text-green-400 font-medium">Sicher</span> (klarer
            akustischer Beleg) → Wort wird still ersetzt.
          </li>
          <li>
            <span className="text-orange-600 dark:text-orange-400 font-medium">Mittelmäßig</span> (nur
            leichter Vorsprung) → Klammer-Option im Text, z.&nbsp;B.{' '}
            <span className="font-mono">[Atria/Arteria]</span>. Sie entscheiden beim Lesen.
          </li>
          <li>
            <span className="text-gray-500 font-medium">Unklar</span> → Text bleibt unverändert.
          </li>
        </ul>
        <p className="pt-1">
          Optional prüft Stufe B (<span className="font-mono">PHONEM_GENERAL_CHECK=1</span>) zusätzlich
          alle Wörter des Transkripts gegen dieses Wörterbuch und ergänzt nur Klammer-Optionen – nie
          stille Ersetzungen.
        </p>
      </div>

      <form onSubmit={handleAdd} className="space-y-3 p-3 bg-gray-50 dark:bg-gray-800 rounded-lg">
        <h4 className="font-medium text-sm">Eintrag hinzufügen</h4>
        <div>
          <label className="text-xs text-gray-500 block mb-1">Geschriebenes Wort (Schlüssel)</label>
          <input
            type="text"
            className="input text-sm w-full"
            placeholder="z.B. Gonarthrose"
            value={word}
            onChange={(e) => setWord(e.target.value)}
            required
          />
        </div>
        <div>
          <label className="text-xs text-gray-500 block mb-1">Alternativen (Komma-getrennt, mehrere möglich)</label>
          <input
            type="text"
            className="input text-sm w-full"
            placeholder="z.B. Gonalgie, Gonarthritis"
            value={alternatives}
            onChange={(e) => setAlternatives(e.target.value)}
            required
          />
        </div>
        <div className="flex justify-between items-center">
          <button
            type="button"
            onClick={handleReset}
            className="text-xs text-orange-600 hover:text-orange-800 dark:text-orange-400"
          >
            Werkseinstellungen
          </button>
          <button type="submit" className="btn btn-primary text-sm" disabled={adding}>
            {adding ? 'Speichere...' : 'Hinzufügen'}
          </button>
        </div>
      </form>

      <div className="space-y-2">
        <h4 className="font-medium text-sm flex items-center justify-between">
          <span>Verwechslungs-Wörterbuch</span>
          <span className="text-xs text-gray-500 font-normal">{entries.length} Einträge</span>
        </h4>

        {loading ? (
          <div className="text-sm text-gray-500">Lade...</div>
        ) : entries.length === 0 ? (
          <div className="text-sm text-gray-500 p-3 bg-gray-50 dark:bg-gray-800 rounded-lg">
            Keine Einträge vorhanden.
          </div>
        ) : (
          <div className="max-h-96 overflow-y-auto space-y-1">
            {entries.map((entry) => (
              <div key={entry.word} className="flex items-center justify-between p-2 bg-gray-50 dark:bg-gray-800 rounded-lg text-sm gap-2">
                <div className="flex items-center gap-2 overflow-hidden flex-1 min-w-0">
                  <span className="text-red-600 dark:text-red-400 truncate">{entry.word}</span>
                  <span className="text-gray-400 flex-shrink-0">→</span>
                  <span className="text-green-600 dark:text-green-400 font-medium truncate">
                    {entry.alternatives.join(', ')}
                  </span>
                </div>
                <button
                  onClick={() => handleDelete(entry.word)}
                  className="text-gray-400 hover:text-red-600 p-1 flex-shrink-0"
                  title="Löschen"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M18 6L6 18"/><path d="M6 6l12 12"/>
                  </svg>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <p className="text-xs text-gray-500">
        Gilt für alle Benutzer. Es wird nur geprüft, was der Phonem-Sidecar akustisch gehört hat.
        Vorschläge in eckigen Klammern sind keine Fehler, sondern Optionen – Sie entscheiden.
      </p>
    </div>
  );
}
