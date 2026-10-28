"use client";
import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from './AuthProvider';
import Spinner from './Spinner';
import {
  normalizeCustomActionResultMode,
  type CustomActionResultMode,
} from '@/lib/customActionResultMode';
import {
  appendHistoryEntry,
  createHistoryEntry,
  historyTimeLabel,
  loadAiChatHistory,
  saveAiChatHistory,
  type AiChatHistoryEntry,
  type AiChatHistoryOutcome,
} from '@/lib/aiChatHistory';

interface CustomAction {
  id: number;
  name: string;
  icon: string;
  prompt: string;
  targetField: 'current' | 'methodik' | 'befund' | 'beurteilung' | 'all';
  /** Was mit dem Ergebnis passiert (fragen / übernehmen / kopieren). */
  resultMode?: CustomActionResultMode;
}

interface CustomActionButtonsProps {
  currentField: 'methodik' | 'befund' | 'beurteilung' | 'transcript';
  getText: () => string;
  getAllTexts?: () => { methodik: string; befund: string; beurteilung: string };
  onResult: (result: string, isAppend?: boolean) => void;
  disabled?: boolean;
  onManageClick: () => void;
  layout?: 'vertical' | 'horizontal';
  /**
   * Wo die Knöpfe stehen — und damit, welche Aktionen hier erscheinen:
   * - `panel`: rechte Werkzeugleiste. Nur Aktionen für „Aktives Feld“ und
   *   „Alle Felder“; Aktionen für ein bestimmtes Feld gehören in das Feld.
   * - `field`: Kopf eines Diktatfeldes. Nur die Aktionen, die genau für dieses
   *   Feld definiert wurden — sie wirken ausschließlich auf diesen Text.
   */
  scope?: 'panel' | 'field';
  /**
   * Wird aufgerufen, wenn der Nutzer nach einer freien Anfrage „Aktion für
   * später speichern?“ mit Ja beantwortet. Der Aufrufer öffnet damit den
   * Verwalten-Dialog mit vorbelegtem Prompt.
   */
  onSavePrompt?: (draft: { prompt: string; targetField: CustomAction['targetField'] }) => void;
  /**
   * Gespeicherte Aktions-Buttons anzeigen (Default `true`). Im Bereich
   * „Abschnitt/Brief bearbeiten“ der Werkzeugleiste stehen nur die freie Eingabe und die
   * gespeicherten Aktionen im Bereich „Funktion“ – dort `false` setzen.
   */
  showActions?: boolean;
  /**
   * Freie Anfrage („Abschnitt/Brief bearbeiten…“) anzeigen (Default `true`).
   * Der Bereich „Funktion“ zeigt nur die gespeicherten Aktionen.
   */
  showAskInput?: boolean;
  /**
   * Freie Anfrage als mehrzeiliges Chat-Feld darstellen (WhatsApp-artig,
   * Enter sendet, Shift+Enter macht einen Umbruch). Statt der einzeiligen
   * Eingabe mit Pfeil-Knopf.
   */
  askComposer?: boolean;
  /**
   * Text des Chat-Feldes, von außen geführt (optional).
   *
   * Gebraucht für **Diktat ins Chat-Feld**: Die Sprachpipeline läuft in der
   * Seite, nicht in dieser Komponente. Führt der Aufrufer den Text, kann er das
   * Diktat hineinschreiben. Ohne diese Props bleibt der Text lokal.
   */
  askText?: string;
  /** Wird bei jeder Änderung des Chat-Feldes gerufen (Tippen **und** Diktat). */
  onAskTextChange?: (value: string) => void;
  /**
   * Der Arzt hat ins Chat-Feld geklickt. Die Seite merkt sich das, weil das
   * nächste Diktat dann **dorthin** gehört statt in den Brief.
   */
  onAskFocus?: () => void;
  /**
   * Zähler: Bei jeder Erhöhung wird die aktuelle Anweisung **abgeschickt**.
   *
   * Gebraucht für den Sprachbefehl „fertig“ beim Diktat ins Chat-Feld — das
   * Senden liegt hier, die Sprachpipeline kennt nur den Text.
   */
  submitToken?: number;
  /**
   * Ergebnis **sofort übernehmen**, ohne Ergebnis-Dialog (Default `false`).
   *
   * Im KI-Chat „Abschnitt/Brief bearbeiten“ ist der Ablauf eindeutig: Die
   * Anweisung soll den gewählten Text ersetzen. Die Rückfrage „Kopieren /
   * Schließen / Übernehmen“ wäre dort nur ein zusätzlicher Klick (Wunsch
   * 28.10.2026). Bei gespeicherten Aktionen bleibt sie: Dort ist das Ergebnis
   * oft ein Vorschlag, den man erst lesen will.
   */
  autoApplyResult?: boolean;
}

export default function CustomActionButtons({
  currentField,
  getText,
  getAllTexts,
  onResult,
  disabled,
  onManageClick,
  layout = 'vertical',
  scope = 'panel',
  onSavePrompt,
  showActions = true,
  showAskInput = true,
  askComposer = false,
  askText: controlledAskText,
  onAskTextChange,
  onAskFocus,
  submitToken = 0,
  autoApplyResult = false
}: CustomActionButtonsProps) {
  const { getAuthHeader, getDbTokenHeader, username } = useAuth();
  const [actions, setActions] = useState<CustomAction[]>([]);
  const [loading, setLoading] = useState(true);
  const [executing, setExecuting] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Kurze Rückmeldung (z. B. „In die Zwischenablage kopiert“). */
  const [notice, setNotice] = useState<string | null>(null);
  const [resultModal, setResultModal] = useState<{ action: CustomAction; result: string } | null>(null);
  // Freie Anfrage („Abschnitt/Brief bearbeiten…“) – wird nicht gespeichert.
  // `internalAskText` ist nur der Rückfall, wenn der Aufrufer den Text nicht
  // führt; `askText`/`setAskText` unten sind die eine Sicht auf beides.
  const [internalAskText, setInternalAskText] = useState('');
  const askText = controlledAskText ?? internalAskText;
  const setAskText = (value: string) => {
    setInternalAskText(value);
    onAskTextChange?.(value);
  };
  const [asking, setAsking] = useState(false);
  /** Prompt der letzten freien Anfrage – Basis für „Aktion für später speichern?“ */
  const [saveOffer, setSaveOffer] = useState<string | null>(null);
  const askTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  /**
   * Verlauf der Chat-Anweisungen. Wird erst nach dem Mount geladen — der
   * Speicher ist im Server-Render nicht da, und ein anderes Ergebnis beim
   * Hydratisieren würde die Seite neu aufbauen.
   */
  const [history, setHistory] = useState<AiChatHistoryEntry[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    setHistory(loadAiChatHistory());
  }, []);

  /**
   * Hält eine Anweisung im Verlauf fest — im Speicher **und** im State.
   *
   * Die Liste wird funktional fortgeschrieben: Zwei schnell hintereinander
   * abgeschickte Anweisungen dürfen sich nicht gegenseitig überschreiben.
   */
  const recordHistory = useCallback((
    prompt: string,
    status: 'ok' | 'error',
    outcome?: AiChatHistoryOutcome,
  ) => {
    if (!prompt.trim()) return;
    setHistory((current) => {
      const next = appendHistoryEntry(current, createHistoryEntry({ prompt, status, outcome }));
      saveAiChatHistory(next);
      return next;
    });
  }, []);

  // Chatfeld wächst mit dem Inhalt mit (bis zu einer Obergrenze), damit auch
  // längere Anweisungen Platz haben, ohne die Werkzeugleiste zu sprengen.
  useEffect(() => {
    if (!askComposer) return;
    const element = askTextareaRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
  }, [askText, askComposer]);

  const fetchActions = useCallback(async () => {
    if (!username) return;
    
    try {
      setLoading(true);
      const response = await fetch('/api/custom-actions', {
        headers: {
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        }
      });
      
      if (!response.ok) return;
      
      const data = await response.json();
      setActions(data.actions || []);
    } catch (err) {
      console.error('[CustomActionButtons] Fetch error:', err);
    } finally {
      setLoading(false);
    }
  }, [username, getAuthHeader, getDbTokenHeader]);

  useEffect(() => {
    fetchActions();
  }, [fetchActions]);

  // Listen for changes from the manager
  useEffect(() => {
    const handleChange = () => fetchActions();
    window.addEventListener('custom-actions-changed', handleChange);
    return () => window.removeEventListener('custom-actions-changed', handleChange);
  }, [fetchActions]);

  const isFieldScope = scope === 'field';
  // Im Arztbrief-Modus heißt das Hauptfeld intern 'transcript', die Aktionen
  // sind aber unter 'befund' definiert.
  const mappedCurrentField = currentField === 'transcript' ? 'befund' : currentField;

  /**
   * Was passiert mit einem Ergebnis? Maßgeblich ist der **je Knopf** gespeicherte
   * Modus (`resultMode`): fragen, übernehmen oder kopieren.
   *
   * Der freie KI-Chat kennt keinen gespeicherten Modus — er läuft über
   * `autoApplyResult` und übernimmt immer, weil die Anweisung dort eindeutig
   * den gewählten Text ersetzen soll.
   */
  const deliverResult = useCallback(async (action: CustomAction, result: string): Promise<'ask' | 'apply' | 'copy'> => {
    const mode = autoApplyResult ? 'apply' : normalizeCustomActionResultMode(action.resultMode);
    if (mode === 'apply') {
      onResult(result);
      return 'apply';
    }
    if (mode === 'copy') {
      try {
        await navigator.clipboard.writeText(result);
        setNotice(`${action.icon ? action.icon + ' ' : ''}Ergebnis in die Zwischenablage kopiert`);
      } catch {
        // Ohne Clipboard-Recht bleibt nur der Dialog — lieber zeigen als verlieren.
        setResultModal({ action, result });
        return 'ask';
      }
      return 'copy';
    }
    setResultModal({ action, result });
    return 'ask';
  }, [autoApplyResult, onResult]);

  const executeAction = async (action: CustomAction) => {
    setExecuting(action.id);
    setError(null);
    setNotice(null);
    
    try {
      let text = '';
      let fieldName = currentField;

      if (isFieldScope) {
        // Feld-Knopf: wirkt immer genau auf das Feld, in dem er steht.
        text = getText();
        fieldName = mappedCurrentField;
      } else if (action.targetField === 'all' && getAllTexts) {
        const texts = getAllTexts();
        text = `Methodik:\n${texts.methodik}\n\nBefund:\n${texts.befund}\n\nBeurteilung:\n${texts.beurteilung}`;
        fieldName = 'all' as any;
      } else if (action.targetField !== 'current' && getAllTexts) {
        const texts = getAllTexts();
        text = texts[action.targetField as keyof typeof texts] || '';
        fieldName = action.targetField as any;
      } else {
        text = getText();
      }
      
      if (!text.trim()) {
        setError('Kein Text zum Verarbeiten vorhanden');
        return;
      }
      
      const response = await fetch('/api/custom-actions/execute', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        },
        body: JSON.stringify({
          prompt: action.prompt,
          text,
          fieldName
        })
      });
      
      const data = await response.json();
      
      if (!response.ok) {
        throw new Error(data.error || 'Fehler bei der Ausführung');
      }
      
      // Show result in modal
      await deliverResult(action, data.result);
      
    } catch (err: any) {
      setError(err.message);
    } finally {
      setExecuting(null);
    }
  };

  const handleApplyResult = () => {
    if (resultModal) {
      onResult(resultModal.result);
      setResultModal(null);
    }
  };
  const handleCopyResult = () => {
    if (resultModal) {
      navigator.clipboard.writeText(resultModal.result);
    }
  };

  /**
   * Führt eine frei eingetippte Anweisung auf dem gerade aktiven Feld aus.
   * Das Ergebnis wird wie bei den gespeicherten Aktionen in einem Dialog
   * gezeigt und erst per „Übernehmen“ in den Text geschrieben.
   */
  const askAi = async () => {
    const prompt = askText.trim();
    if (!prompt) return;

    const text = getText();
    if (!text.trim()) {
      setError('Kein Text zum Verarbeiten vorhanden');
      return;
    }

    setAsking(true);
    setError(null);
    setSaveOffer(null);
    setNotice(null);

    try {
      const response = await fetch('/api/custom-actions/execute', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        },
        body: JSON.stringify({ prompt, text, fieldName: mappedCurrentField })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Fehler bei der Ausführung');
      }

      const pseudAction: CustomAction = {
        id: -1,
        name: 'Abschnitt/Brief bearbeiten',
        icon: '✨',
        prompt,
        targetField: 'current',
      };
      // Im KI-Chat immer übernehmen (`autoApplyResult`); sonst gilt der Modus
      // des Pseudo-Eintrags, also „fragen“.
      const outcome = await deliverResult(pseudAction, data.result);
      recordHistory(prompt, 'ok', outcome);
      // Nach der Ausführung anbieten, die Anweisung dauerhaft zu speichern.
      setSaveOffer(prompt);
      setAskText('');
    } catch (err: any) {
      setError(err.message);
      // Fehlversuche gehören in den Verlauf: Der Arzt sieht, dass die Anweisung
      // rausgegangen ist — und kann sie nach dem Beheben erneut starten.
      recordHistory(prompt, 'error');
    } finally {
      setAsking(false);
    }
  };

  const handleSaveOffer = (accept: boolean) => {
    const prompt = saveOffer;
    setSaveOffer(null);
    if (accept && prompt && onSavePrompt) {
      onSavePrompt({ prompt, targetField: 'current' });
    }
  };

  /**
   * Sprachbefehl „fertig“: Die Seite erhöht `submitToken`, hier wird gesendet.
   *
   * Der Effekt läuft **nach** dem Render, sieht also den frisch diktierten Text.
   * Über die Ref wird immer die aktuelle `askAi` aufgerufen (sie schließt über
   * `askText` und die Auth-Header und wird bei jedem Render neu erzeugt).
   */
  const askAiRef = useRef(askAi);
  askAiRef.current = askAi;
  const lastSubmitTokenRef = useRef(submitToken);
  useEffect(() => {
    if (submitToken === lastSubmitTokenRef.current) return;
    lastSubmitTokenRef.current = submitToken;
    void askAiRef.current();
  }, [submitToken]);

  // Nur die Aktionen anzeigen, die an diesen Ort gehören (siehe `scope`).
  const relevantActions = actions.filter(action => {
    if (isFieldScope) return action.targetField === mappedCurrentField;
    if (action.targetField === 'current' || action.targetField === 'all') return true;
    // Arztbrief-Modus: Es gibt nur EIN Textfeld und damit keine Feldkarten –
    // dort würde eine Feld-Aktion sonst nirgends mehr auftauchen.
    return currentField === 'transcript' && action.targetField === mappedCurrentField;
  });

  if (!username) return null;

  // Im Feldkopf nichts rendern, solange nichts zu zeigen ist – sonst
  // entstünden leere Lücken und ein unnötiger Platzhalter-Spinner.
  if (isFieldScope && (loading || relevantActions.length === 0)) return null;

  const isHorizontal = layout === 'horizontal';

  return (
    <>
      <div className={isHorizontal ? 'flex items-center gap-1 flex-wrap' : 'flex flex-col gap-1'}>
        {/* Action buttons */}
        {showActions && !loading && relevantActions.map(action => (
          <button
            key={action.id}
            onClick={() => executeAction(action)}
            disabled={disabled || executing !== null}
            className={`
              flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs rounded-lg
              text-center
              border border-gray-200 dark:border-gray-700
              bg-white dark:bg-gray-800
              hover:bg-gray-50 dark:hover:bg-gray-700
              disabled:opacity-50 disabled:cursor-not-allowed
              transition-colors whitespace-nowrap
              ${executing === action.id ? 'ring-2 ring-blue-500' : ''}
            `}
            title={action.prompt}
          >
            {executing === action.id ? (
              <Spinner size={12} />
            ) : (
              <span aria-hidden="true">{action.icon}</span>
            )}
            <span className="min-w-0 truncate">{action.name}</span>
          </button>
        ))}
        
        {/* Loading state */}
        {showActions && loading && !isFieldScope && (
          <div className={`flex items-center justify-center ${isHorizontal ? '' : 'py-2'}`}>
            <Spinner size={14} />
          </div>
        )}

        {/* Verlauf der Chat-Anweisungen — aufklappbar, damit er die schmale
            Werkzeugleiste nicht füllt. Nur beim Chat-Feld: Die kompakte
            Eingabe im Funktions-Abschnitt hat keinen eigenen Verlauf. */}
        {showAskInput && !isFieldScope && askComposer && history.length > 0 && (
          <div className="rounded-lg border border-gray-200 dark:border-gray-700">
            <button
              type="button"
              onClick={() => setHistoryOpen((open) => !open)}
              aria-expanded={historyOpen}
              className="flex w-full items-center gap-1.5 px-2 py-1 text-[11px] font-medium text-gray-600 transition-colors hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
              title={historyOpen ? 'Verlauf zuklappen' : 'Verlauf aufklappen'}
            >
              <span aria-hidden="true">{historyOpen ? '▾' : '▸'}</span>
              <span>🕘 Verlauf ({history.length})</span>
            </button>
            {historyOpen && (
              <div className="max-h-40 overflow-y-auto border-t border-gray-200 dark:border-gray-700">
                <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                  {history.map((entry) => (
                    <li key={entry.id}>
                      {/* Klick holt die Anweisung zurück ins Feld — der Grund,
                          warum der Verlauf überhaupt nützlich ist. */}
                      <button
                        type="button"
                        onClick={() => {
                          setAskText(entry.prompt);
                          askTextareaRef.current?.focus();
                        }}
                        disabled={disabled || asking}
                        className="flex w-full items-start gap-1.5 px-2 py-1 text-left transition-colors hover:bg-gray-50 disabled:opacity-50 dark:hover:bg-gray-800"
                        title={`„${entry.prompt}“ ins Feld übernehmen`}
                      >
                        <span
                          className={`shrink-0 text-[11px] leading-4 ${
                            entry.status === 'error'
                              ? 'text-red-500'
                              : entry.outcome === 'copy'
                                ? 'text-amber-500'
                                : 'text-emerald-500'
                          }`}
                          aria-hidden="true"
                        >
                          {entry.status === 'error' ? '✗' : entry.outcome === 'copy' ? '📋' : '✓'}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[11px] leading-4 text-gray-700 dark:text-gray-300">
                            {entry.prompt}
                          </span>
                          <span className="text-[10px] text-gray-400 dark:text-gray-500">
                            {historyTimeLabel(entry.createdAt)}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="border-t border-gray-100 px-2 py-1 text-right dark:border-gray-800">
                  <button
                    type="button"
                    onClick={() => {
                      setHistory([]);
                      saveAiChatHistory([]);
                    }}
                    className="text-[10px] text-gray-400 transition-colors hover:text-red-500 dark:text-gray-500"
                    title="Verlauf leeren"
                  >
                    Verlauf leeren
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Freie Anfrage an die KI – wird nicht gespeichert und bearbeitet den
            Bereich, den der Umschalter darüber wählt. `onAskFocus` meldet der
            Seite, dass das nächste **Diktat** hierher gehört. */}
        {showAskInput && !isFieldScope && (
          <form
            className={
              askComposer
                ? 'flex items-end gap-1.5 rounded-2xl border border-gray-200 bg-gray-50 p-1.5 transition-colors dark:border-gray-700 dark:bg-gray-800'
                : 'flex items-center gap-1.5'
            }
            onSubmit={(event) => {
              event.preventDefault();
              void askAi();
            }}
          >
            {askComposer ? (
              <textarea
                ref={askTextareaRef}
                rows={1}
                value={askText}
                onChange={(event) => setAskText(event.target.value)}
                onFocus={onAskFocus}
                onKeyDown={(event) => {
                  // Wie im Chat: Enter sendet, Shift+Enter erzeugt einen Umbruch.
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    void askAi();
                  }
                }}
                placeholder="Abschnitt/Brief bearbeiten…"
                aria-label="Anweisung zum Bearbeiten von Abschnitt oder Brief"
                className="max-h-40 min-h-[36px] min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-2 py-1.5 text-sm leading-relaxed outline-none placeholder:text-gray-400 dark:placeholder:text-gray-500"
                disabled={disabled || asking}
              />
            ) : (
              <input
                type="text"
                value={askText}
                onChange={(event) => setAskText(event.target.value)}
                onFocus={onAskFocus}
                placeholder="Abschnitt/Brief bearbeiten…"
                aria-label="Anweisung zum Bearbeiten von Abschnitt oder Brief"
                className="input min-w-0 flex-1 px-2 py-1 text-xs"
                disabled={disabled || asking}
              />
            )}
            <button
              type="submit"
              disabled={disabled || asking || !askText.trim()}
              className={
                askComposer
                  ? 'flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[rgb(var(--primary-600))] text-white shadow-sm transition-colors hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40'
                  : 'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-500 transition-colors hover:bg-gray-50 hover:text-gray-700 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-200'
              }
              title={askComposer ? 'Anweisung ausführen (Enter)' : 'Anweisung ausführen'}
              aria-label="Anweisung ausführen"
            >
              {asking ? (
                <Spinner size={13} />
              ) : (
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  {askComposer ? (
                    <path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z" />
                  ) : (
                    <>
                      <line x1="5" y1="12" x2="19" y2="12" />
                      <polyline points="12 5 19 12 12 19" />
                    </>
                  )}
                </svg>
              )}
            </button>
            {showActions && !askComposer && (
              <button
                type="button"
                onClick={onManageClick}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-500 transition-colors hover:bg-gray-50 hover:text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-200"
                title="Aktionen verwalten"
                aria-label="Aktionen verwalten"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="3" />
                  <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
                </svg>
              </button>
            )}
          </form>
        )}

        {/* Nach einer freien Anfrage: anbieten, sie dauerhaft zu speichern. */}
        {!isFieldScope && saveOffer && (
          <div className="flex items-center gap-2 rounded-lg bg-blue-50 px-2 py-1.5 text-xs text-blue-800 dark:bg-blue-900/30 dark:text-blue-200">
            <span className="min-w-0 flex-1">Aktion für später speichern?</span>
            <button
              type="button"
              onClick={() => handleSaveOffer(true)}
              className="shrink-0 rounded-md px-2 py-0.5 font-medium text-blue-700 hover:bg-blue-100 dark:text-blue-300 dark:hover:bg-blue-900/60"
            >
              Ja
            </button>
            <button
              type="button"
              onClick={() => handleSaveOffer(false)}
              className="shrink-0 rounded-md px-2 py-0.5 text-blue-700/80 hover:bg-blue-100 dark:text-blue-300/80 dark:hover:bg-blue-900/60"
            >
              Nein
            </button>
          </div>
        )}

        {/* Error display */}
        {error && (
          <div className={`text-xs text-red-500 px-1 ${isHorizontal ? '' : 'mt-1'}`}>
            {error}
          </div>
        )}

        {/* Kurze Rückmeldung — z. B. nach „In Zwischenablage kopieren“. */}
        {notice && (
          <div
            className={`text-xs text-emerald-600 dark:text-emerald-400 px-1 ${isHorizontal ? '' : 'mt-1'}`}
            role="status"
          >
            {notice}
          </div>
        )}
      </div>
      
      {/* Result Modal */}
      {resultModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl max-w-2xl w-full max-h-[80vh] overflow-hidden flex flex-col">
            <div className="flex items-center justify-between p-4 border-b dark:border-gray-700">
              <h3 className="font-semibold flex items-center gap-2">
                <span>{resultModal.action.icon}</span>
                <span>{resultModal.action.name}</span>
              </h3>
              <button
                onClick={() => setResultModal(null)}
                className="text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 text-xl"
              >
                ✕
              </button>
            </div>
            
            <div className="flex-1 overflow-y-auto p-4">
              <pre className="whitespace-pre-wrap text-sm font-mono bg-gray-50 dark:bg-gray-800 p-4 rounded-lg">
                {resultModal.result}
              </pre>
            </div>
            
            <div className="border-t dark:border-gray-700 p-4 flex justify-end gap-2">
              <button onClick={handleCopyResult} className="btn btn-ghost">
                📋 Kopieren
              </button>
              <button onClick={() => setResultModal(null)} className="btn btn-ghost">
                Schließen
              </button>
              <button onClick={handleApplyResult} className="btn btn-primary">
                ✓ Übernehmen
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
