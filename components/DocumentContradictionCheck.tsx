"use client";

import { useCallback, useRef, useState } from 'react';
import Spinner from '@/components/Spinner';
import {
  ContradictionResult,
  DOCUMENT_CONTRADICTION_CATEGORIES,
} from '@/lib/documentContradiction';

type CheckPhase = 'idle' | 'analyzing' | 'checking' | 'done' | 'error';

type CategoryStatus = 'pending' | 'checking' | 'done' | 'empty';

interface CategoryState {
  key: string;
  label: string;
  count: number;
  status: CategoryStatus;
  percent: number;
  contradictions: ContradictionResult[];
}

interface Props {
  text: string;
  username?: string | null;
  getAuthHeader: () => string;
  getDbTokenHeader: () => Record<string, string>;
  disabled?: boolean;
  className?: string;
}

export default function DocumentContradictionCheck({
  text,
  username,
  getAuthHeader,
  getDbTokenHeader,
  disabled,
  className,
}: Props) {
  const [phase, setPhase] = useState<CheckPhase>('idle');
  const [categories, setCategories] = useState<CategoryState[]>([]);
  const [contradictions, setContradictions] = useState<ContradictionResult[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const runningRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const hasText = Boolean(text.trim());

  const handleStreamEvent = useCallback((data: any) => {
    switch (data?.type) {
      case 'phase':
        if (data.phase === 'analyzing') {
          setPhase('analyzing');
        }
        break;
      case 'analysis':
        setPhase('checking');
        setCategories((prev) =>
          prev.map((category) => {
            const info = (data.categories ?? []).find((entry: any) => entry.key === category.key);
            const count = info?.count ?? 0;
            return {
              ...category,
              count,
              status: count > 0 ? 'pending' : 'empty',
            };
          }),
        );
        break;
      case 'check-start':
        setCategories((prev) =>
          prev.map((category) =>
            category.key === data.key
              ? { ...category, status: 'checking', percent: 0 }
              : category,
          ),
        );
        break;
      case 'check-progress':
        setCategories((prev) =>
          prev.map((category) =>
            category.key === data.key
              ? { ...category, percent: data.percent ?? 0 }
              : category,
          ),
        );
        break;
      case 'check-done':
        setCategories((prev) =>
          prev.map((category) =>
            category.key === data.key
              ? {
                  ...category,
                  status: 'done',
                  percent: 100,
                  contradictions: data.contradictions ?? [],
                }
              : category,
          ),
        );
        setContradictions((prev) => [...prev, ...(data.contradictions ?? [])]);
        break;
      case 'done':
        setPhase('done');
        break;
      case 'error':
        setErrorMessage(data.message || 'Unbekannter Fehler');
        setPhase('error');
        break;
      default:
        break;
    }
  }, []);

  const runCheck = useCallback(async () => {
    if (runningRef.current || !hasText) {
      return;
    }

    runningRef.current = true;
    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    setPhase('analyzing');
    setErrorMessage(null);
    setContradictions([]);
    setCategories(
      DOCUMENT_CONTRADICTION_CATEGORIES.map((category) => ({
        key: category.key,
        label: category.label,
        count: 0,
        status: 'pending',
        percent: 0,
        contradictions: [],
      })),
    );

    try {
      const response = await fetch('/api/document-contradiction-check', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader(),
        },
        body: JSON.stringify({ text, username }),
        signal: abortController.signal,
      });

      if (!response.ok || !response.body) {
        throw new Error(`Prüfung fehlgeschlagen (${response.status})`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const processEvent = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) {
          return;
        }
        try {
          handleStreamEvent(JSON.parse(line.slice(5).trim()));
        } catch {
          // Ungültiges Event ignorieren
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';
        for (const event of events) {
          processEvent(event);
        }
      }

      if (buffer.trim()) {
        processEvent(buffer);
      }
    } catch (error: any) {
      if (error?.name === 'AbortError') {
        setPhase('idle');
        setCategories([]);
        setContradictions([]);
      } else {
        setErrorMessage(error?.message || 'Prüfung fehlgeschlagen');
        setPhase('error');
      }
    } finally {
      runningRef.current = false;
      abortControllerRef.current = null;
    }
  }, [text, username, getAuthHeader, getDbTokenHeader, hasText, handleStreamEvent]);

  const cancelCheck = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  const closePanel = useCallback(() => {
    cancelCheck();
    setPhase('idle');
    setCategories([]);
    setContradictions([]);
    setErrorMessage(null);
  }, [cancelCheck]);

  const isRunning = phase === 'analyzing' || phase === 'checking';
  const totalContradictions = contradictions.length;
  const showPanel = phase !== 'idle';

  return (
    <div className={className ?? ''}>
      <button
        type="button"
        className="btn btn-outline text-xs py-2 w-full h-full flex items-center justify-center gap-1.5"
        onClick={() => void runCheck()}
        disabled={disabled || !hasText || isRunning}
        title="Das gesamte Dokument auf textliche Inkonsistenzen prüfen: widersprüchliche Aussagen, unterschiedliche Zahlen-, Maß- und Datumsangaben, Personaldaten sowie unausgefüllte Klammern"
        aria-label="Textliche Inkonsistenzprüfung starten"
      >
        {isRunning ? (
          <Spinner size={13} />
        ) : phase === 'done' ? (
          <span
            className={
              totalContradictions > 0
                ? 'text-blue-600 dark:text-blue-400'
                : 'text-green-600 dark:text-green-400'
            }
          >
            {totalContradictions > 0 ? `${totalContradictions}` : '✓'}
          </span>
        ) : (
          <span aria-hidden="true">🔍</span>
        )}
        <span className="truncate">Widerspruchsprüfung</span>
      </button>

      {showPanel && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-3 pb-3">
          <div className="pointer-events-auto w-full max-w-lg overflow-hidden rounded-xl border border-gray-200 bg-white/95 shadow-2xl backdrop-blur-sm dark:border-gray-700 dark:bg-gray-900/95">
            {/* Kopfzeile */}
            <div className="flex items-center justify-between gap-3 border-b border-gray-200 px-4 py-2.5 dark:border-gray-700">
              <div className="flex items-center gap-2 text-sm font-semibold text-gray-800 dark:text-gray-100">
                <span aria-hidden="true">🔍</span>
                Widerspruchsprüfung
                {phase === 'analyzing' && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-normal text-gray-500 dark:text-gray-400">
                    <Spinner size={12} />
                    Dokument wird analysiert…
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={closePanel}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                title="Prüfung schließen"
                aria-label="Prüfung schließen"
              >
                ✕
              </button>
            </div>

            <div className="max-h-[45vh] overflow-y-auto px-4 py-3">
              {/* Fortschrittsliste */}
              {categories.length > 0 && (
                <div className="space-y-1.5">
                  {categories.map((category) => (
                    <div key={category.key} className="flex items-center gap-2 text-xs">
                      <span className="w-4 text-center text-sm leading-none">
                        {category.status === 'done' ? (
                          <span className="text-green-600 dark:text-green-400" aria-label="fertig">
                            ✓
                          </span>
                        ) : category.status === 'checking' ? (
                          <Spinner size={11} className="text-blue-500" />
                        ) : (
                          <span className="text-gray-300 dark:text-gray-600" aria-hidden="true">
                            •
                          </span>
                        )}
                      </span>
                      <span className="flex-1 truncate text-gray-700 dark:text-gray-200">
                        {category.label}
                        {category.count > 0 && (
                          <span className="ml-1.5 text-gray-400 dark:text-gray-500">
                            ({category.count})
                          </span>
                        )}
                      </span>
                      {category.status === 'checking' && (
                        <span className="flex items-center gap-1.5">
                          <span className="inline-block h-1.5 w-20 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                            <span
                              className="block h-full rounded-full bg-blue-500 transition-all duration-300"
                              style={{ width: `${category.percent}%` }}
                            />
                          </span>
                          <span className="w-9 text-right tabular-nums text-blue-600 dark:text-blue-400">
                            {category.percent}%
                          </span>
                        </span>
                      )}
                      {category.status === 'pending' && (
                        <span className="text-gray-400 dark:text-gray-500">next</span>
                      )}
                      {category.status === 'empty' && (
                        <span className="text-gray-400 dark:text-gray-500">–</span>
                      )}
                      {category.status === 'done' && category.count === 0 && (
                        <span className="text-green-600 dark:text-green-400">ok</span>
                      )}
                      {category.status === 'done' &&
                        category.count > 0 &&
                        category.contradictions.length === 0 && (
                          <span className="text-green-600 dark:text-green-400">ok</span>
                        )}
                      {category.status === 'done' && category.contradictions.length > 0 && (
                        <span className="font-medium text-blue-600 dark:text-blue-400">
                          {category.contradictions.length}{' '}
                          {category.contradictions.length === 1 ? 'Inkonsistenz' : 'Inkonsistenzen'}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Fehler */}
              {phase === 'error' && errorMessage && (
                <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/30 dark:text-red-300">
                  {errorMessage}
                </div>
              )}

              {/* Ergebnisse */}
              {phase === 'done' && (
                <div className="mt-3">
                  {totalContradictions === 0 ? (
                    <div className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-700 dark:border-green-800 dark:bg-green-900/30 dark:text-green-300">
                      Keine textlichen Inkonsistenzen gefunden.
                    </div>
                  ) : (
                    <>
                      <div className="mb-2 text-xs font-semibold text-blue-700 dark:text-blue-300">
                        {totalContradictions}{' '}
                        {totalContradictions === 1
                          ? 'textliche Inkonsistenz gefunden'
                          : 'textliche Inkonsistenzen gefunden'}
                      </div>
                      <div className="space-y-2">
                        {contradictions.map((contradiction, index) => (
                          <div
                            key={index}
                            className="rounded border border-blue-200 bg-blue-50 p-2.5 dark:border-blue-800 dark:bg-blue-900/20"
                          >
                            <p className="text-sm text-gray-900 dark:text-gray-100">
                              {contradiction.passage}
                            </p>
                            <p className="mt-0.5 text-[11px] italic text-blue-700 dark:text-blue-300">
                              {contradiction.description}
                            </p>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
