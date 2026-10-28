"use client";
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from './AuthProvider';
import Spinner from './Spinner';
import {
  CUSTOM_ACTION_RESULT_MODES,
  normalizeCustomActionResultMode,
  customActionResultModeLabel,
  type CustomActionResultMode,
} from '@/lib/customActionResultMode';

interface CustomAction {
  id: number;
  name: string;
  icon: string;
  prompt: string;
  targetField: 'current' | 'methodik' | 'befund' | 'beurteilung' | 'all';
  resultMode: CustomActionResultMode;
}

// Symbol-Auswahl für Buttons (medizinisch + allgemein)
const EMOJI_OPTIONS = [
  '⚡', '✨', '🎯', '💡', '🔍', '📝', '🔄', '📌',
  '🩺', '🫀', '🧠', '🦴', '🫁', '👁️', '👂', '🦷',
  '💊', '💉', '🧪', '🔬', '🧬', '🩹', '🏥', '🚑',
  '📊', '📈', '📋', '📄', '📁', '🗂️', '🔖', '📎',
  '✅', '⚠️', '❗', '❓', '🕐', '📅', '👤', '👥',
];

/** Eingebettete Symbol-Auswahl: Raster + Feld für ein eigenes Zeichen. */
function EmojiPicker({
  value,
  onChange,
  onClose,
}: {
  value: string;
  onChange: (emoji: string) => void;
  onClose: () => void;
}) {
  return (
    <div className="space-y-2 rounded-lg border border-gray-200 p-2 dark:border-gray-600">
      <div className="flex items-center gap-2">
        <span className="text-xs text-gray-500 dark:text-gray-400">Eigenes Zeichen:</span>
        <input
          type="text"
          value={value}
          onChange={e => onChange(e.target.value.slice(0, 4) || '⚡')}
          className="input input-sm w-16 text-center text-lg"
          aria-label="Eigenes Symbol eingeben"
          maxLength={4}
        />
        <button type="button" onClick={onClose} className="btn btn-sm btn-ghost ml-auto">
          Fertig
        </button>
      </div>
      <div className="grid grid-cols-8 gap-1">
        {EMOJI_OPTIONS.map(emoji => (
          <button
            key={emoji}
            type="button"
            onClick={() => onChange(emoji)}
            aria-label={`Symbol ${emoji} wählen`}
            className={`h-8 w-8 rounded text-lg transition-colors hover:bg-gray-100 dark:hover:bg-gray-700 ${
              value === emoji ? 'bg-blue-50 ring-2 ring-blue-500 dark:bg-blue-900/40' : ''
            }`}
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Ablageort des Knopfes. `current`/`all` = rechte Werkzeugleiste (KI-Assistent),
 * die drei Felder = direkt im Kopf des jeweiligen Diktatfeldes.
 */
const TARGET_FIELD_OPTIONS: { value: CustomAction['targetField']; label: string }[] = [
  { value: 'current', label: 'Werkzeugleiste: aktives Feld' },
  { value: 'all', label: 'Werkzeugleiste: alle Felder' },
  { value: 'methodik', label: 'Im Feld: Methodik' },
  { value: 'befund', label: 'Im Feld: Befund' },
  { value: 'beurteilung', label: 'Im Feld: Zusammenfassung' },
];

interface CustomActionsManagerProps {
  onClose: () => void;
  /**
   * Bereits ausgeführter Prompt (aus „Abschnitt/Brief bearbeiten…“). Ist er gesetzt,
   * öffnet sich der Dialog direkt im Anlege-Formular mit vorbefülltem Prompt –
   * es fehlt nur noch ein Titel.
   */
  initialPrompt?: string;
  /** Feld, auf das der Prompt angewendet wurde – wird als Ablageort vorbelegt. */
  initialTargetField?: CustomAction['targetField'];
  /** Optionaler Vorschlag für den Titel (z. B. der Prompt-Anfang). */
  initialName?: string;
}

export default function CustomActionsManager({
  onClose,
  initialPrompt,
  initialTargetField,
  initialName,
}: CustomActionsManagerProps) {
  const { getAuthHeader, getDbTokenHeader } = useAuth();
  const [actions, setActions] = useState<CustomAction[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  // Edit state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editIcon, setEditIcon] = useState('⚡');
  const [editPrompt, setEditPrompt] = useState('');
  const [editTargetField, setEditTargetField] = useState<CustomAction['targetField']>('current');
  const [editResultMode, setEditResultMode] = useState<CustomActionResultMode>('ask');
  
  // New action state
  const [showNewForm, setShowNewForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newIcon, setNewIcon] = useState('⚡');
  const [newPrompt, setNewPrompt] = useState('');
  const [newTargetField, setNewTargetField] = useState<CustomAction['targetField']>('current');
  const [newResultMode, setNewResultMode] = useState<CustomActionResultMode>('ask');
  
  const [showEmojiPicker, setShowEmojiPicker] = useState<'new' | 'edit' | null>(null);
  const [prefilled, setPrefilled] = useState(false);

  // „Aktion für später speichern?“ → Formular mit dem ausgeführten Prompt öffnen.
  useEffect(() => {
    if (prefilled || !initialPrompt?.trim()) return;
    setShowNewForm(true);
    setNewPrompt(initialPrompt.trim());
    if (initialTargetField) setNewTargetField(initialTargetField);
    if (initialName) setNewName(initialName);
    setPrefilled(true);
  }, [prefilled, initialPrompt, initialTargetField, initialName]);

  const fetchActions = useCallback(async () => {
    try {
      setLoading(true);
      const response = await fetch('/api/custom-actions', {
        headers: {
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        }
      });
      
      if (!response.ok) {
        throw new Error('Fehler beim Laden der Aktionen');
      }
      
      const data = await response.json();
      setActions(data.actions || []);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [getAuthHeader, getDbTokenHeader]);

  useEffect(() => {
    fetchActions();
  }, [fetchActions]);

  const handleAdd = async () => {
    if (!newName.trim() || !newPrompt.trim()) {
      setError('Name und Prompt sind erforderlich');
      return;
    }
    
    setSaving(true);
    setError(null);
    
    try {
      const response = await fetch('/api/custom-actions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        },
        body: JSON.stringify({
          name: newName.trim(),
          icon: newIcon,
          prompt: newPrompt.trim(),
          targetField: newTargetField,
          resultMode: newResultMode
        })
      });
      
      const data = await response.json();
      
      if (!response.ok) {
        throw new Error(data.error || 'Fehler beim Speichern');
      }
      
      setNewName('');
      setNewIcon('⚡');
      setNewPrompt('');
      setNewTargetField('current');
      setNewResultMode('ask');
      setShowNewForm(false);
      await fetchActions();
      
      // Notify other components
      window.dispatchEvent(new CustomEvent('custom-actions-changed'));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleUpdate = async () => {
    if (!editingId || !editName.trim() || !editPrompt.trim()) {
      setError('Name und Prompt sind erforderlich');
      return;
    }
    
    setSaving(true);
    setError(null);
    
    try {
      const response = await fetch('/api/custom-actions', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        },
        body: JSON.stringify({
          id: editingId,
          name: editName.trim(),
          icon: editIcon,
          prompt: editPrompt.trim(),
          targetField: editTargetField,
          resultMode: editResultMode
        })
      });
      
      const data = await response.json();
      
      if (!response.ok) {
        throw new Error(data.error || 'Fehler beim Aktualisieren');
      }
      
      setEditingId(null);
      await fetchActions();
      
      // Notify other components
      window.dispatchEvent(new CustomEvent('custom-actions-changed'));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (!confirm('Diese Aktion wirklich löschen?')) return;
    
    setSaving(true);
    setError(null);
    
    try {
      const response = await fetch(`/api/custom-actions?id=${id}`, {
        method: 'DELETE',
        headers: {
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        }
      });
      
      const data = await response.json();
      
      if (!response.ok) {
        throw new Error(data.error || 'Fehler beim Löschen');
      }
      
      await fetchActions();
      
      // Notify other components
      window.dispatchEvent(new CustomEvent('custom-actions-changed'));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (action: CustomAction) => {
    setEditingId(action.id);
    setEditName(action.name);
    setEditIcon(action.icon);
    setEditPrompt(action.prompt);
    setEditTargetField(action.targetField);
    setEditResultMode(normalizeCustomActionResultMode(action.resultMode));
    setShowNewForm(false);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditName('');
    setEditIcon('⚡');
    setEditPrompt('');
    setEditTargetField('current');
    setEditResultMode('ask');
  };

  const getTargetFieldLabel = (field: CustomAction['targetField']) =>
    TARGET_FIELD_OPTIONS.find(option => option.value === field)?.label ?? field;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl max-w-2xl w-full max-h-[90vh] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b dark:border-gray-700">
          <h2 className="text-lg font-semibold">⚡ Aktions-Buttons verwalten</h2>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 text-xl">
            ✕
          </button>
        </div>
        
        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {error && (
            <div className="bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 p-3 rounded-lg text-sm">
              {error}
            </div>
          )}
          
          {loading ? (
            <div className="flex items-center justify-center py-8">
              <Spinner size={24} />
            </div>
          ) : (
            <>
              {/* Existing Actions */}
              {actions.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-sm font-medium text-gray-600 dark:text-gray-400">Vorhandene Aktionen</h3>
                  {actions.map(action => (
                    <div key={action.id} className="border dark:border-gray-700 rounded-lg p-3">
                      {editingId === action.id ? (
                        // Edit form
                        <div className="space-y-3">
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setShowEmojiPicker(showEmojiPicker === 'edit' ? null : 'edit')}
                              title="Symbol wählen"
                              aria-label="Symbol wählen"
                              aria-expanded={showEmojiPicker === 'edit'}
                              className="flex h-10 w-12 shrink-0 items-center justify-center gap-1 rounded-lg border text-xl hover:bg-gray-100 dark:border-gray-600 dark:hover:bg-gray-800"
                            >
                              <span>{editIcon}</span>
                            </button>
                            <input
                              type="text"
                              value={editName}
                              onChange={e => setEditName(e.target.value)}
                              placeholder="Name"
                              className="flex-1 input input-sm"
                            />
                            <select
                              value={editTargetField}
                              onChange={e => setEditTargetField(e.target.value as CustomAction['targetField'])}
                              title="Wo der Knopf erscheint"
                              className="input input-sm w-56"
                            >
                              {TARGET_FIELD_OPTIONS.map(option => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                              ))}
                            </select>
                          </div>
                          {showEmojiPicker === 'edit' && (
                            <EmojiPicker
                              value={editIcon}
                              onChange={setEditIcon}
                              onClose={() => setShowEmojiPicker(null)}
                            />
                          )}
                          <textarea
                            value={editPrompt}
                            onChange={e => setEditPrompt(e.target.value)}
                            placeholder="Prompt / Anweisung an das LLM..."
                            className="textarea text-sm w-full"
                            rows={3}
                          />
                          {/* Was mit dem Ergebnis passieren soll — je Knopf
                              einstellbar. „Immer fragen“ ist das bisherige
                              Verhalten und bleibt die Voreinstellung. */}
                          <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-400">
                            <span className="shrink-0 font-medium">Ergebnis:</span>
                            <select
                              value={editResultMode}
                              onChange={e => setEditResultMode(normalizeCustomActionResultMode(e.target.value))}
                              title="Was mit dem Ergebnis des Knopfes passiert"
                              className="input input-sm flex-1"
                            >
                              {CUSTOM_ACTION_RESULT_MODES.map(option => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                              ))}
                            </select>
                          </label>
                          <p className="text-xs text-gray-500 dark:text-gray-500">
                            {CUSTOM_ACTION_RESULT_MODES.find(o => o.value === editResultMode)?.hint}
                          </p>
                          <div className="flex justify-end gap-2">
                            <button onClick={cancelEdit} className="btn btn-sm btn-ghost">
                              Abbrechen
                            </button>
                            <button onClick={handleUpdate} disabled={saving} className="btn btn-sm btn-primary">
                              {saving ? <Spinner size={14} /> : 'Speichern'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        // Display
                        <div className="flex items-start gap-3">
                          <span className="text-xl">{action.icon}</span>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-medium">{action.name}</span>
                              <span className="text-xs px-1.5 py-0.5 bg-gray-100 dark:bg-gray-800 rounded">
                                {getTargetFieldLabel(action.targetField)}
                              </span>
                              <span
                                className={`text-xs px-1.5 py-0.5 rounded ${
                                  normalizeCustomActionResultMode(action.resultMode) === 'apply'
                                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                                    : normalizeCustomActionResultMode(action.resultMode) === 'copy'
                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                                      : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
                                }`}
                                title={CUSTOM_ACTION_RESULT_MODES.find(
                                  o => o.value === normalizeCustomActionResultMode(action.resultMode),
                                )?.hint}
                              >
                                {customActionResultModeLabel(action.resultMode)}
                              </span>
                            </div>
                            <p className="text-sm text-gray-500 dark:text-gray-400 truncate mt-0.5">
                              {action.prompt}
                            </p>
                          </div>
                          <div className="flex gap-1">
                            <button
                              onClick={() => startEdit(action)}
                              className="btn btn-sm btn-ghost"
                              title="Bearbeiten"
                            >
                              ✏️
                            </button>
                            <button
                              onClick={() => handleDelete(action.id)}
                              className="btn btn-sm btn-ghost text-red-500"
                              title="Löschen"
                              disabled={saving}
                            >
                              🗑️
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
              
              {/* New Action Form */}
              {showNewForm ? (
                <div className="border-2 border-dashed border-blue-300 dark:border-blue-700 rounded-lg p-4 space-y-3">
                  <h3 className="text-sm font-medium text-blue-600 dark:text-blue-400">
                    {prefilled ? 'Aktion für später speichern' : 'Neue Aktion erstellen'}
                  </h3>
                  {prefilled && (
                    <p className="rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-700 dark:bg-blue-900/30 dark:text-blue-300">
                      Der Prompt ist schon übernommen – es fehlt nur noch ein Titel,
                      unter dem der Knopf später erscheint.
                    </p>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setShowEmojiPicker(showEmojiPicker === 'new' ? null : 'new')}
                      title="Symbol wählen"
                      aria-label="Symbol wählen"
                      aria-expanded={showEmojiPicker === 'new'}
                      className="flex h-10 w-12 shrink-0 items-center justify-center rounded-lg border text-xl hover:bg-gray-100 dark:border-gray-600 dark:hover:bg-gray-800"
                    >
                      {newIcon}
                    </button>
                    <input
                      type="text"
                      value={newName}
                      onChange={e => setNewName(e.target.value)}
                      placeholder="Name (z.B. 'Schizas finden')"
                      className="flex-1 input input-sm"
                    />
                    <select
                      value={newTargetField}
                      onChange={e => setNewTargetField(e.target.value as CustomAction['targetField'])}
                      title="Wo der Knopf erscheint"
                      className="input input-sm w-56"
                    >
                      {TARGET_FIELD_OPTIONS.map(option => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  </div>
                  {showEmojiPicker === 'new' && (
                    <EmojiPicker
                      value={newIcon}
                      onChange={setNewIcon}
                      onClose={() => setShowEmojiPicker(null)}
                    />
                  )}
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    „Werkzeugleiste“ = die Knöpfe stehen im Bereich
                    „Abschnitt/Brief bearbeiten“ rechts. „Im Feld“ = der Knopf
                    steht im Kopf des Feldes (Methodik, Befund oder
                    Zusammenfassung) und wirkt ausschließlich auf dessen Text.
                  </p>
                  <textarea
                    value={newPrompt}
                    onChange={e => setNewPrompt(e.target.value)}
                    placeholder="Prompt / Anweisung an das LLM...&#10;&#10;Beispiele:&#10;- Suche nach Klassifikationen wie Schizas, Modic, Pfirrmann und gib Details dazu aus&#10;- Formuliere den Text kürzer und prägnanter&#10;- Finde und korrigiere medizinische Fachbegriffe"
                    className="textarea text-sm w-full"
                    rows={4}
                  />
                  {/* Ergebnis-Verhalten je Knopf. „Immer fragen“ = bisheriges
                      Verhalten (Dialog mit Kopieren/Schließen/Übernehmen). */}
                  <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-400">
                    <span className="shrink-0 font-medium">Ergebnis:</span>
                    <select
                      value={newResultMode}
                      onChange={e => setNewResultMode(normalizeCustomActionResultMode(e.target.value))}
                      title="Was mit dem Ergebnis des Knopfes passiert"
                      className="input input-sm flex-1"
                    >
                      {CUSTOM_ACTION_RESULT_MODES.map(option => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  </label>
                  <p className="text-xs text-gray-500 dark:text-gray-500">
                    {CUSTOM_ACTION_RESULT_MODES.find(o => o.value === newResultMode)?.hint}
                  </p>
                  <div className="flex justify-end gap-2">
                    <button onClick={() => { setShowNewForm(false); setNewName(''); setNewIcon('⚡'); setNewPrompt(''); setNewResultMode('ask'); }} className="btn btn-sm btn-ghost">
                      Abbrechen
                    </button>
                    <button onClick={handleAdd} disabled={saving || !newName.trim() || !newPrompt.trim()} className="btn btn-sm btn-primary">
                      {saving ? <Spinner size={14} /> : 'Hinzufügen'}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => { setShowNewForm(true); cancelEdit(); }}
                  className="w-full border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg p-4 text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 hover:border-gray-400 dark:hover:border-gray-500 transition-colors"
                >
                  + Neue Aktion erstellen
                </button>
              )}
              
              {/* Info Box */}
              <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-3 text-sm">
                <p className="font-medium text-blue-700 dark:text-blue-300 mb-1">💡 Tipps für Prompts:</p>
                <ul className="text-blue-600 dark:text-blue-400 space-y-1 text-xs">
                  <li>• <strong>Klassifikationen:</strong> "Suche nach Klassifikationen (Schizas, Modic, Pfirrmann) und erkläre sie"</li>
                  <li>• <strong>Kürzen:</strong> "Fasse den Text kürzer zusammen, behalte alle wichtigen Informationen"</li>
                  <li>• <strong>Erweitern:</strong> "Ergänze den Text mit typischen Formulierungen für diesen Befundtyp"</li>
                  <li>• <strong>Analyse:</strong> "Liste alle genannten anatomischen Strukturen auf"</li>
                </ul>
              </div>
            </>
          )}
        </div>
        
        {/* Footer */}
        <div className="border-t dark:border-gray-700 p-4 flex justify-end">
          <button onClick={onClose} className="btn btn-primary">
            Fertig
          </button>
        </div>
      </div>
    </div>
  );
}
