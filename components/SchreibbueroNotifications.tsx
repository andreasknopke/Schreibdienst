"use client";
import { useState, useEffect, useCallback } from 'react';
import { fetchWithDbToken } from '@/lib/fetchWithDbToken';

interface Notification {
  id: number;
  dictation_id: number;
  order_number?: string;
  patient_name?: string;
  archived_by: string;
  created_at: string;
}

const POLL_INTERVAL_MS = 60_000;

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('de-DE', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

/**
 * Benachrichtigungsleiste für Schreibbüro-Nutzer (canViewAllDictations):
 * zeigt manuell archivierte Diktate von Nicht-Schreibbüro-Nutzern, damit das
 * Schreibbüro die zweite Diktatliste (andere Software) abgleichen kann.
 * Bestätigen entfernt die Benachrichtigung für alle Schreibbüro-Nutzer.
 */
export default function SchreibbueroNotifications({ username }: { username: string }) {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [dismissing, setDismissing] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetchWithDbToken(
        `/api/schreibbuero-notifications?username=${encodeURIComponent(username)}`
      );
      if (!res.ok) return;
      const data = await res.json();
      setNotifications(data.notifications || []);
    } catch {
      // Stillschweigend ignorieren: beim nächsten Poll erneut versuchen
    }
  }, [username]);

  useEffect(() => {
    load();
    const timer = setInterval(load, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [load]);

  const handleAcknowledge = useCallback(async (id: number) => {
    setDismissing(id);
    try {
      const res = await fetchWithDbToken(
        `/api/schreibbuero-notifications?username=${encodeURIComponent(username)}&id=${id}`,
        { method: 'DELETE' }
      );
      if (res.ok) {
        setNotifications(prev => prev.filter(n => n.id !== id));
      }
    } finally {
      setDismissing(null);
    }
  }, [username]);

  if (notifications.length === 0) return null;

  return (
    <div className="card border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-900/20 shrink-0">
      <div className="card-body py-3 space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="font-medium text-sm text-amber-800 dark:text-amber-200">
            🔔 Schreibbüro: {notifications.length} archiviert{notifications.length === 1 ? 'es Diktat' : 'e Diktate'} zu übernehmen
          </h3>
          <button
            className="btn btn-sm btn-outline"
            onClick={load}
            title="Aktualisieren"
          >
            🔄
          </button>
        </div>
        <ul className="divide-y divide-amber-200 dark:divide-amber-800">
          {notifications.map((n) => (
            <li key={n.id} className="flex items-center justify-between gap-3 py-1.5 text-sm">
              <div className="min-w-0">
                <span className="font-mono text-xs">{n.order_number || `#${n.dictation_id}`}</span>
                {n.patient_name && (
                  <span className="ml-2 text-gray-700 dark:text-gray-300">{n.patient_name}</span>
                )}
                <span className="ml-2 text-gray-600 dark:text-gray-400">
                  archiviert von <b>{n.archived_by}</b> am {formatDateTime(n.created_at)}
                </span>
              </div>
              <button
                className="btn btn-sm btn-primary shrink-0"
                onClick={() => handleAcknowledge(n.id)}
                disabled={dismissing === n.id}
                title="Übernommen – Benachrichtigung entfernen"
              >
                {dismissing === n.id ? '…' : '✓ Übernommen'}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
