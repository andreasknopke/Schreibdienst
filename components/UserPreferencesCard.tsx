"use client";
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from './AuthProvider';

/** Signalisiert der Seite, dass sich die Gruppen-Zugehörigkeit geändert hat. */
export const GROUPS_CHANGED_EVENT = 'schreibdienst:groups-changed';

interface GroupOption {
  id: number;
  name: string;
}

/**
 * Persönliche Einstellungen in der Einstellungen-Ansicht: Darstellung
 * (Arztbrief/Befund) und eigene Gruppe. Gruppen können nur Admins anlegen.
 */
export default function UserPreferencesCard() {
  const { defaultMode, setDefaultMode, isAdmin, getAuthHeader, getDbTokenHeader } = useAuth();
  const [groups, setGroups] = useState<GroupOption[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [creating, setCreating] = useState(false);

  const headers = useCallback(() => ({
    'Authorization': getAuthHeader(),
    ...getDbTokenHeader(),
  }), [getAuthHeader, getDbTokenHeader]);

  const loadGroups = useCallback(async () => {
    try {
      const response = await fetch('/api/users/groups', { headers: headers() });
      const data = await response.json();
      if (!response.ok || !data.success) {
        setError(data.error || 'Gruppen konnten nicht geladen werden');
        return;
      }
      setGroups(data.groups || []);
      setSelectedGroupId(data.selectedGroupId ? String(data.selectedGroupId) : '');
    } catch {
      setError('Gruppen konnten nicht geladen werden');
    } finally {
      setLoading(false);
    }
  }, [headers]);

  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);

  const handleModeChange = async (value: 'befund' | 'arztbrief') => {
    setError('');
    setSuccess('');
    setSaving(true);
    try {
      const saved = await setDefaultMode(value);
      if (saved) {
        setSuccess(`Darstellung auf „${value === 'befund' ? 'Befund' : 'Arztbrief'}“ gesetzt`);
      } else {
        setError('Darstellung konnte nicht gespeichert werden');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleGroupChange = async (value: string) => {
    const previous = selectedGroupId;
    setSelectedGroupId(value);
    setError('');
    setSuccess('');
    setSaving(true);
    try {
      const response = await fetch('/api/users/groups', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...headers() },
        body: JSON.stringify({ groupId: value === '' ? null : Number(value) }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        setSelectedGroupId(previous);
        setError(data.error || 'Gruppe konnte nicht gespeichert werden');
        return;
      }
      const name = groups.find((group) => String(group.id) === value)?.name;
      setSuccess(name ? `Gruppe „${name}“ gespeichert` : 'Gruppe entfernt');
      window.dispatchEvent(new Event(GROUPS_CHANGED_EVENT));
    } catch {
      setSelectedGroupId(previous);
      setError('Verbindungsfehler');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateGroup = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setSuccess('');
    setCreating(true);
    try {
      const response = await fetch('/api/users/groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers() },
        body: JSON.stringify({ name: newGroupName }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        setError(data.error || 'Gruppe konnte nicht angelegt werden');
        return;
      }
      setSuccess(`Gruppe „${data.name}“ angelegt`);
      setNewGroupName('');
      setShowNewGroup(false);
      await loadGroups();
      if (data.id) {
        await handleGroupChange(String(data.id));
      }
    } catch {
      setError('Verbindungsfehler');
    } finally {
      setCreating(false);
    }
  };

  const selectClass = 'w-full rounded-lg border border-[rgb(var(--border))] bg-white px-3 py-2 text-sm text-gray-900 disabled:opacity-60 dark:bg-gray-800 dark:text-gray-100 sm:w-56';

  return (
    <>
      {(error || success) && (
        <div className={`rounded-xl px-4 py-2 text-sm ${error
          ? 'bg-red-50 text-red-600 dark:bg-red-900/20 dark:text-red-400'
          : 'bg-green-50 text-green-600 dark:bg-green-900/20 dark:text-green-400'}`}>
          {error || success}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[rgb(var(--border))] p-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-gray-900 dark:text-gray-100">Darstellung</p>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Bestimmt, wie das Diktat aufgebaut ist – als Arztbrief (ein Text) oder als Befund (Methodik, Befund, Beurteilung).
          </p>
        </div>
        <select
          value={defaultMode}
          onChange={(event) => void handleModeChange(event.target.value as 'befund' | 'arztbrief')}
          disabled={saving}
          className={selectClass}
          aria-label="Darstellung wählen"
        >
          <option value="arztbrief">Arztbrief</option>
          <option value="befund">Befund</option>
        </select>
      </div>

      <div className="rounded-xl border border-[rgb(var(--border))] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-gray-900 dark:text-gray-100">Meine Gruppe</p>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Gruppenzugehörigkeit für geteilte Wörterbücher und Vorlagen.
            </p>
          </div>
          <select
            value={selectedGroupId}
            onChange={(event) => void handleGroupChange(event.target.value)}
            disabled={loading || saving}
            className={selectClass}
            aria-label="Gruppe wählen"
          >
            <option value="">Keine Gruppe</option>
            {groups.map((group) => (
              <option key={group.id} value={String(group.id)}>{group.name}</option>
            ))}
          </select>
        </div>

        {isAdmin && (
          <div className="mt-3 border-t border-[rgb(var(--border))] pt-3">
            {showNewGroup ? (
              <form onSubmit={handleCreateGroup} className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={newGroupName}
                  onChange={(event) => setNewGroupName(event.target.value)}
                  placeholder="Name der neuen Gruppe"
                  className="min-w-0 flex-1 rounded-lg border border-[rgb(var(--border))] bg-white px-3 py-2 text-sm dark:bg-gray-800"
                  autoFocus
                  required
                />
                <button type="submit" className="btn btn-primary text-xs py-2 px-3" disabled={creating || !newGroupName.trim()}>
                  {creating ? 'Lege an…' : 'Anlegen'}
                </button>
                <button
                  type="button"
                  onClick={() => { setShowNewGroup(false); setNewGroupName(''); }}
                  className="btn btn-outline text-xs py-2 px-3"
                >
                  Abbrechen
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setShowNewGroup(true)}
                className="text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400"
              >
                ➕ Neue Gruppe anlegen (nur Admins)
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}
