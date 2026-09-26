"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from './AuthProvider';

/**
 * Admin-Konsole: Pipeline-Ereignisse und LLM-Prompt-Logs.
 *
 * Liegt bewusst in der Layout-Spalte zwischen Inhalt und Footer (siehe
 * ClientLayout), damit sie auf jeder Seite und in jeder zentralen Ansicht
 * sichtbar ist – vorher war sie ein fest am unteren Rand klebendes Overlay
 * auf der Diktat-Seite.
 */

export type AdminConsoleEntrySource = 'keyboard' | 'injector-hotkey' | 'hid' | 'pipeline' | 'selection';

export interface AdminConsoleEntry {
  id: number;
  timestamp: string;
  source: AdminConsoleEntrySource;
  message: string;
  details: string;
}

/** Detail-Nutzlast, die per Event in die Konsole geschrieben wird. */
export interface AdminConsoleEntryDetail {
  source: AdminConsoleEntrySource;
  message: string;
  details: string;
}

export const ADMIN_CONSOLE_ENTRY_EVENT = 'schreibdienst:admin-console-entry';

const ADMIN_CONSOLE_LIMIT = 600;

function formatTimestamp(): string {
  return new Date().toLocaleTimeString('de-DE', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export default function AdminConsole() {
  const { isAdmin } = useAuth();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'pipeline' | 'prompt-logs'>('pipeline');
  const [entries, setEntries] = useState<AdminConsoleEntry[]>([]);
  const [promptLogs, setPromptLogs] = useState<any[]>([]);
  const [promptLogsLoading, setPromptLogsLoading] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const entryIdRef = useRef(0);
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  // Höhe als CSS-Variable veröffentlichen, damit viewport-basierte Höhen
  // (z. B. die Mindesthöhe der Diktat-Felder) die Konsole berücksichtigen
  // können. Ohne das würde der Inhalt unter ihr durchrutschen.
  useEffect(() => {
    if (!isAdmin) return;
    const el = wrapperRef.current;
    if (!el) return;
    const apply = () => {
      document.documentElement.style.setProperty('--admin-console-h', `${Math.round(el.getBoundingClientRect().height)}px`);
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty('--admin-console-h');
    };
  }, [isAdmin]);

  // Pipeline-Einträge kommen als Event aus der Diktat-Seite an.
  useEffect(() => {
    if (!isAdmin) return;
    const handle = (event: Event) => {
      const detail = (event as CustomEvent<AdminConsoleEntryDetail>).detail;
      if (!detail) return;
      const entry: AdminConsoleEntry = {
        id: (entryIdRef.current += 1),
        timestamp: formatTimestamp(),
        source: detail.source,
        message: detail.message,
        details: detail.details,
      };
      setEntries((current) => [entry, ...current].slice(0, ADMIN_CONSOLE_LIMIT));
    };
    window.addEventListener(ADMIN_CONSOLE_ENTRY_EVENT, handle);
    return () => window.removeEventListener(ADMIN_CONSOLE_ENTRY_EVENT, handle);
  }, [isAdmin]);

  // Prompt-Logs nur laden, wenn die Konsole offen ist.
  const fetchPromptLogs = useCallback(async () => {
    if (!isAdmin || !open) return;
    setPromptLogsLoading(true);
    try {
      const resp = await fetch('/api/admin/prompt-logs');
      if (resp.ok) {
        const data = await resp.json();
        setPromptLogs(data.entries || []);
      }
    } catch {
      // silent
    } finally {
      setPromptLogsLoading(false);
    }
  }, [isAdmin, open]);

  useEffect(() => {
    fetchPromptLogs();
    const interval = setInterval(fetchPromptLogs, 5000);
    return () => clearInterval(interval);
  }, [fetchPromptLogs]);

  const clearPromptLogs = useCallback(async () => {
    await fetch('/api/admin/prompt-logs', { method: 'DELETE' });
    setPromptLogs([]);
  }, []);

  if (!isAdmin) return null;

  return (
    <div ref={wrapperRef} className="shrink-0 px-3 pb-3">
      <div className="mx-auto w-full max-w-6xl overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900">
        <div className="flex items-center justify-between gap-3 border-b border-gray-200 px-4 py-2 dark:border-gray-700">
          <div>
            <div className="text-sm font-semibold text-gray-900 dark:text-gray-100">Admin-Konsole</div>
            <div className="text-xs text-gray-500 dark:text-gray-400">
              {tab === 'pipeline'
                ? 'Pipeline-Ereignisse, Tastatur-Hotkeys, HID-Befehle'
                : 'LLM-Prompt-Logs (letzte 100)'}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {/* Tab-Umschalter */}
            <div className="flex rounded border border-gray-300 dark:border-gray-600 overflow-hidden">
              <button
                type="button"
                className={`px-2 py-1 text-xs ${tab === 'pipeline' ? 'bg-blue-600 text-white' : 'text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800'}`}
                onClick={() => setTab('pipeline')}
              >
                Pipeline
              </button>
              <button
                type="button"
                className={`px-2 py-1 text-xs ${tab === 'prompt-logs' ? 'bg-blue-600 text-white' : 'text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800'}`}
                onClick={() => setTab('prompt-logs')}
              >
                Prompt-Logs
              </button>
            </div>
            {tab === 'pipeline' && (
              <>
                <span className="text-xs text-gray-500 dark:text-gray-400">{entries.length} Einträge</span>
                <button
                  type="button"
                  className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800"
                  onClick={() => setEntries([])}
                >
                  Leeren
                </button>
              </>
            )}
            {tab === 'prompt-logs' && (
              <>
                <span className="text-xs text-gray-500 dark:text-gray-400">{promptLogs.length} Einträge</span>
                <button
                  type="button"
                  className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800"
                  onClick={() => { void clearPromptLogs(); }}
                >
                  Leeren
                </button>
              </>
            )}
            <button
              type="button"
              className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800"
              onClick={() => setOpen((current) => !current)}
              aria-expanded={open}
            >
              {open ? 'Einklappen' : 'Ausklappen'}
            </button>
          </div>
        </div>

        {open && tab === 'pipeline' && (
          <div className="max-h-64 overflow-y-auto bg-gray-950 px-4 py-3 font-mono text-xs text-gray-100">
            {entries.length === 0 ? (
              <div className="text-gray-400">Noch keine registrierten Tastatur- oder HID-Ereignisse.</div>
            ) : (
              <div className="space-y-2">
                {entries.map((entry) => (
                  <div key={entry.id} className="rounded border border-gray-800 bg-gray-900/80 px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2 text-gray-300">
                      <span className="text-cyan-300">[{entry.timestamp}]</span>
                      <span className="uppercase tracking-wide text-amber-300">{entry.source}</span>
                      <span>{entry.message}</span>
                    </div>
                    <div className="mt-1 break-all text-gray-400">{entry.details}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {open && tab === 'prompt-logs' && (
          <div className="max-h-96 overflow-y-auto bg-gray-950 px-4 py-3 font-mono text-xs text-gray-100">
            {promptLogs.length === 0 ? (
              <div className="text-gray-400">
                {promptLogsLoading ? 'Lade Prompt-Logs...' : 'Noch keine LLM-Prompts geloggt. Starte eine Korrektur oder Diktat.'}
              </div>
            ) : (
              <div className="space-y-3">
                {promptLogs.map((entry: any) => {
                  const isExpanded = expandedIds.has(entry.id);
                  const createdAt = entry.timestamp
                    ? new Date(entry.timestamp).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
                    : '--';
                  return (
                    <div
                      key={entry.id}
                      className="rounded border border-gray-800 bg-gray-900/80 px-3 py-2 cursor-pointer"
                      onClick={() => {
                        setExpandedIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(entry.id)) next.delete(entry.id);
                          else next.add(entry.id);
                          return next;
                        });
                      }}
                    >
                      {/* Kopfzeile */}
                      <div className="flex flex-wrap items-center gap-2 text-gray-300">
                        <span className="text-cyan-300">[{createdAt}]</span>
                        <span className={`px-1 py-0.5 rounded text-[10px] font-semibold uppercase ${
                          entry.status === 'success' ? 'bg-green-900/60 text-green-300'
                            : entry.status === 'error' ? 'bg-red-900/60 text-red-300'
                            : 'bg-yellow-900/60 text-yellow-300'
                        }`}>
                          {entry.status || 'pending'}
                        </span>
                        <span className="text-fuchsia-300">{entry.endpoint}</span>
                        <span className="text-amber-300">{entry.provider}</span>
                        <span className="text-gray-400">/</span>
                        <span className="text-gray-400">{entry.model}</span>
                        {entry.durationMs > 0 && (
                          <span className="text-gray-400">({(entry.durationMs / 1000).toFixed(1)}s)</span>
                        )}
                        <span className="text-gray-500 ml-auto">{entry.username}</span>
                      </div>

                      {/* Detail-Infos (aufgeklappt) */}
                      {isExpanded && (
                        <div className="mt-2 space-y-2 border-t border-gray-800 pt-2">
                          {entry.errorMessage && (
                            <div className="rounded bg-red-900/30 px-2 py-1 text-red-300">
                              ⚠ {entry.errorMessage}
                            </div>
                          )}

                          <div>
                            <div className="text-[10px] uppercase tracking-wide text-gray-500 mb-0.5">System Prompt ({entry.systemPrompt?.length || 0} Zeichen)</div>
                            <div className="rounded bg-gray-800/60 px-2 py-1 text-gray-300 whitespace-pre-wrap break-all max-h-48 overflow-y-auto text-[11px]"
                              onClick={(e) => e.stopPropagation()}>
                              {entry.systemPrompt || '(leer)'}
                            </div>
                          </div>

                          <div>
                            <div className="text-[10px] uppercase tracking-wide text-gray-500 mb-0.5">User Message ({entry.userMessage?.length || 0} Zeichen)</div>
                            <div className="rounded bg-gray-800/60 px-2 py-1 text-gray-300 whitespace-pre-wrap break-all max-h-48 overflow-y-auto text-[11px]"
                              onClick={(e) => e.stopPropagation()}>
                              {entry.userMessage || '(leer)'}
                            </div>
                          </div>

                          {entry.responsePreview && (
                            <div>
                              <div className="text-[10px] uppercase tracking-wide text-gray-500 mb-0.5">Antwort (Auszug, {entry.responsePreview.length} Zeichen)</div>
                              <div className="rounded bg-gray-800/60 px-2 py-1 text-emerald-300 whitespace-pre-wrap break-all max-h-32 overflow-y-auto text-[11px]"
                                onClick={(e) => e.stopPropagation()}>
                                {entry.responsePreview}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Nicht aufgeklappt: Zeige Preview */}
                      {!isExpanded && (entry.userMessage || entry.systemPrompt) && (
                        <div className="mt-1 text-gray-500 truncate text-[11px]">
                          {entry.userMessage
                            ? entry.userMessage.substring(0, 150).replace(/\n/g, ' ')
                            : entry.systemPrompt.substring(0, 150).replace(/\n/g, ' ')}
                          {(entry.userMessage?.length > 150 || entry.systemPrompt?.length > 150) && '…'}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
