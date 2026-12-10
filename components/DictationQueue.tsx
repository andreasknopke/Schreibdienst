"use client";
import { useState, useEffect, useCallback, useRef, useMemo, type ReactNode } from 'react';
import Spinner from './Spinner';
import { fetchWithDbToken } from '@/lib/fetchWithDbToken';
import { useAuth } from './AuthProvider';
import { ChangeIndicator, ChangeIndicatorDot, ChangeWarningBanner } from './ChangeIndicator';
import { preprocessTranscription } from '@/lib/textFormatting';
import CustomActionButtons from './CustomActionButtons';
import CustomActionsManager from './CustomActionsManager';
import DiffHighlight, { DiffStats } from './DiffHighlight';
import CorrectionLogViewer from './CorrectionLogViewer';
import ArchiveView from './ArchiveView';
import DateRangeFilter, { computeDateBounds, type DateRangePreset } from './DateRangeFilter';
import EditableTextWithMitlesen from './EditableTextWithMitlesen';
import ColumnSearchRow, { matchesSearch, type ColumnSearchDef } from './ColumnSearchRow';
import {
  useColumnConfig,
  ConfigurableTh,
  ColumnSettingsMenu,
} from './ConfigurableTableHeader';
import {
  type TableColumnDef,
  type SortAccessor,
  makeComparator,
} from '@/lib/tableColumnConfig';
import {
  HID_MEDIA_CONTROL_EVENT,
  type HidMediaControlAction,
  type HidMediaControlEventDetail,
} from '@/lib/hidMediaControls';

interface Dictation {
  id: number;
  username: string;
  audio_duration_seconds: number;
  order_number: string;
  patient_name?: string;
  patient_dob?: string;
  priority: 'normal' | 'urgent' | 'stat';
  status: 'pending' | 'processing' | 'completed' | 'error';
  mode: 'befund' | 'arztbrief';
  // Neue Felder
  bemerkung?: string;
  termin?: string;
  fachabteilung?: string;
  berechtigte?: string; // JSON array of usernames
  raw_transcript?: string; // Pure Transkription vor LLM-Korrektur
  segments?: string; // JSON with word-level timestamps for highlighting
  transcript?: string;
  methodik?: string;
  befund?: string;
  beurteilung?: string;
  corrected_text?: string;
  change_score?: number; // Änderungsscore für Ampelsystem
  error_message?: string;
  archived?: boolean;
  archived_at?: string;
  auto_archived?: boolean;
  manually_edited?: boolean;
  editing_by?: string; // User, der das Diktat gerade bearbeitet (Bearbeitungssperre)
  editing_at?: string; // Zeitpunkt des letzten Heartbeats der Bearbeitungssperre
  created_at: string;
  completed_at?: string;
}

// Segment interface for word-level highlighting
interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
  words?: {
    word: string;
    start: number;
    end: number;
  }[];
}

/** Antwort von GET /api/offline-dictations/duplicates */
interface DuplicateGroup {
  orderNumber: string;
  count: number;
  keeper: Dictation;
  duplicates: Dictation[];
}

interface DictationQueueProps {
  username: string;
  canViewAll?: boolean;
  isSecretariat?: boolean;
  onRefreshNeeded?: () => void;
}

// Word with timestamp for corrected text mapping
interface TimestampedWord {
  word: string;
  start: number;
  end: number;
  isInterpolated?: boolean; // True if timestamp was estimated
}

const LAST_OPENED_DICTATION_STORAGE_KEY = 'offline-last-opened-dictation-id';

// Konfigurierbare Spalten der Warteschlangen-Tabelle (verschiebbar,
// ausblendbar, Klick sortiert – wie in Excel). Checkbox- und Aktions-Spalte
// sind fest und bewusst nicht konfigurierbar. Die IDs sind zugleich die
// Sortierfelder.
const QUEUE_COLUMN_DEFS: TableColumnDef[] = [
  { id: 'order_number', label: 'Auftrag', sortable: true },
  { id: 'username', label: 'Benutzer', sortable: true },
  { id: 'status', label: 'Status', sortable: true },
  { id: 'priority', label: 'Priorität', sortable: true },
  { id: 'fachabteilung', label: 'Abteilung', sortable: true },
  { id: 'termin', label: 'Termin', sortable: true },
  { id: 'patient_name', label: 'Patient', sortable: true },
  { id: 'created_at', label: 'Erstellt', sortable: true },
  { id: 'audio_duration_seconds', label: 'Dauer', sortable: true },
  { id: 'bemerkung', label: 'Bemerkung', sortable: true },
];

type QueueColumnId =
  | 'order_number'
  | 'username'
  | 'status'
  | 'priority'
  | 'fachabteilung'
  | 'termin'
  | 'patient_name'
  | 'created_at'
  | 'audio_duration_seconds'
  | 'bemerkung';

type QueueSortField = QueueColumnId;

// Sortierwerte pro Feld. Bestehendes Verhalten bleibt erhalten: fehlende
// Termine zählen als 0, fehlende Fachabteilungen als leerer String.
const QUEUE_SORT_ACCESSORS: Record<QueueSortField, SortAccessor<Dictation>> = {
  order_number: d => d.order_number,
  username: d => d.username,
  status: d => d.status,
  priority: d => ({ stat: 0, urgent: 1, normal: 2 })[d.priority],
  fachabteilung: d => d.fachabteilung || '',
  termin: d => (d.termin ? new Date(d.termin).getTime() : 0),
  patient_name: d => d.patient_name,
  created_at: d => new Date(d.created_at).getTime(),
  audio_duration_seconds: d => d.audio_duration_seconds,
  bemerkung: d => d.bemerkung,
};

// Suchwerte pro Spalte für die pro Spaltensuche (ColumnSearchRow).
// Termine/Daten werden als lokal formatierter String durchsucht, damit die
// Suche dem sichtbaren Zelltext entspricht.
const QUEUE_SEARCH_DEFS: Record<string, ColumnSearchDef> = {
  order_number: { id: 'order_number', label: 'Auftrag', matches: d => d.order_number },
  username: { id: 'username', label: 'Benutzer', matches: d => d.username },
  status: {
    id: 'status',
    label: 'Status',
    matches: d => (({ pending: 'Wartend', processing: 'In Bearbeitung', completed: 'Fertig', error: 'Fehler' } as Record<string, string>)[d.status]) ?? d.status,
  },
  priority: {
    id: 'priority',
    label: 'Priorität',
    matches: d => (({ stat: 'STAT', urgent: 'Dringend', normal: 'Normal' } as Record<string, string>)[d.priority]) ?? d.priority,
  },
  fachabteilung: { id: 'fachabteilung', label: 'Abteilung', matches: d => d.fachabteilung ?? '' },
  termin: {
    id: 'termin',
    label: 'Termin',
    matches: d => (d.termin ? new Date(d.termin).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''),
  },
  patient_name: { id: 'patient_name', label: 'Patient', matches: d => d.patient_name ?? '' },
  created_at: {
    id: 'created_at',
    label: 'Erstellt',
    matches: d => new Date(d.created_at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
  },
  audio_duration_seconds: {
    id: 'audio_duration_seconds',
    label: 'Dauer',
    matches: d => {
      const mins = Math.floor(d.audio_duration_seconds / 60);
      const secs = Math.floor(d.audio_duration_seconds % 60);
      return `${mins}:${secs.toString().padStart(2, '0')}`;
    },
  },
  bemerkung: { id: 'bemerkung', label: 'Bemerkung', matches: d => d.bemerkung ?? '' },
};

/**
 * Maps timestamps from original transcription to corrected text using word matching.
 * Unchanged words get their exact timestamps, changed words get interpolated timestamps.
 */
function mapTimestampsToCorrectedText(
  originalSegments: TranscriptSegment[],
  correctedText: string
): TimestampedWord[] {
  // Extract all words with timestamps from original segments
  const originalWords: { word: string; start: number; end: number }[] = [];
  for (const segment of originalSegments) {
    if (segment.words) {
      for (const word of segment.words) {
        if (word.start !== undefined && word.end !== undefined) {
          originalWords.push({
            word: word.word.toLowerCase().replace(/[.,!?;:"""„'']/g, ''),
            start: word.start,
            end: word.end
          });
        }
      }
    }
  }
  
  if (originalWords.length === 0) {
    return [];
  }
  
  // Split corrected text into words
  const correctedWords = correctedText.split(/\s+/).filter(w => w.length > 0);
  const result: TimestampedWord[] = [];
  
  // Use a greedy matching algorithm with lookahead
  let origIdx = 0;
  const audioDuration = originalWords.length > 0 
    ? originalWords[originalWords.length - 1].end 
    : 0;
  
  for (let corrIdx = 0; corrIdx < correctedWords.length; corrIdx++) {
    const corrWord = correctedWords[corrIdx];
    const corrWordNorm = corrWord.toLowerCase().replace(/[.,!?;:"""„'']/g, '');
    
    // Look for matching word in original (with some lookahead tolerance)
    let foundMatch = false;
    const maxLookahead = Math.min(5, originalWords.length - origIdx);
    
    for (let lookahead = 0; lookahead < maxLookahead; lookahead++) {
      const checkIdx = origIdx + lookahead;
      if (checkIdx < originalWords.length) {
        const origWord = originalWords[checkIdx];
        
        // Check for exact or fuzzy match
        if (origWord.word === corrWordNorm || 
            origWord.word.includes(corrWordNorm) || 
            corrWordNorm.includes(origWord.word)) {
          // Found a match - use exact timestamp
          result.push({
            word: corrWord,
            start: origWord.start,
            end: origWord.end,
            isInterpolated: false
          });
          origIdx = checkIdx + 1;
          foundMatch = true;
          break;
        }
      }
    }
    
    if (!foundMatch) {
      // No match found - interpolate timestamp
      // Use position between previous and next known timestamps
      const prevEnd = result.length > 0 ? result[result.length - 1].end : 0;
      const nextStart = origIdx < originalWords.length 
        ? originalWords[origIdx].start 
        : audioDuration;
      
      // Estimate duration based on word length
      const wordDuration = Math.min(0.3, (nextStart - prevEnd) * 0.5);
      
      result.push({
        word: corrWord,
        start: prevEnd,
        end: prevEnd + wordDuration,
        isInterpolated: true
      });
    }
  }
  
  return result;
}

/**
 * CorrectedTextMitlesen - Smart highlighting of corrected text during audio playback
 * Uses timestamp mapping from original transcription for precise word highlighting.
 */
function CorrectedTextMitlesen({ 
  correctedText, 
  originalSegments,
  audioCurrentTime, 
  audioDuration,
  audioRef
}: { 
  correctedText: string; 
  originalSegments: TranscriptSegment[];
  audioCurrentTime: number; 
  audioDuration: number;
  audioRef: React.RefObject<HTMLAudioElement | null>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  
  // Map timestamps from original to corrected text
  const timestampedWords = useMemo(() => {
    return mapTimestampsToCorrectedText(originalSegments, correctedText);
  }, [originalSegments, correctedText]);
  
  // Find current word based on audio time
  const currentWordIndex = useMemo(() => {
    for (let i = 0; i < timestampedWords.length; i++) {
      const word = timestampedWords[i];
      if (audioCurrentTime >= word.start && audioCurrentTime < word.end) {
        return i;
      }
    }
    // If not in any word, find closest upcoming word
    for (let i = 0; i < timestampedWords.length; i++) {
      if (timestampedWords[i].start > audioCurrentTime) {
        return i - 1;
      }
    }
    return timestampedWords.length - 1;
  }, [timestampedWords, audioCurrentTime]);
  
  // Auto-scroll to current position
  useEffect(() => {
    if (!containerRef.current) return;
    const currentEl = containerRef.current.querySelector('.bg-green-300, .dark\\:bg-green-600');
    if (currentEl) {
      currentEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [currentWordIndex]);
  
  // Calculate match quality for display
  const matchQuality = useMemo(() => {
    if (timestampedWords.length === 0) return 0;
    const matched = timestampedWords.filter(w => !w.isInterpolated).length;
    return Math.round((matched / timestampedWords.length) * 100);
  }, [timestampedWords]);
  
  if (timestampedWords.length === 0) {
    // Fallback to proportional if no timestamps available
    const progress = audioDuration > 0 ? audioCurrentTime / audioDuration : 0;
    const words = correctedText.split(/(\s+)/);
    const actualWords = words.filter(w => w.trim().length > 0);
    const propCurrentIdx = Math.floor(progress * actualWords.length);
    let wordCounter = 0;
    
    return (
      <div 
        ref={containerRef}
        className="bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-lg p-4 max-h-40 overflow-y-auto"
      >
        <div className="text-xs text-green-600 dark:text-green-400 mb-2 font-medium flex items-center justify-between">
          <span>✨ Korrigierter Text (proportional)</span>
          <span className="text-green-500">{Math.round(progress * 100)}%</span>
        </div>
        <div className="text-sm leading-relaxed">
          {words.map((word, idx) => {
            if (word.trim().length === 0) return <span key={idx}>{word}</span>;
            const wIdx = wordCounter++;
            return (
              <span
                key={idx}
                className={`transition-colors duration-100 ${
                  wIdx === propCurrentIdx 
                    ? 'bg-green-300 dark:bg-green-600 font-semibold rounded px-0.5' 
                    : wIdx < propCurrentIdx ? 'text-gray-500' : ''
                }`}
              >
                {word}{' '}
              </span>
            );
          })}
        </div>
      </div>
    );
  }
  
  return (
    <div 
      ref={containerRef}
      className="bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-lg p-4 max-h-40 overflow-y-auto"
    >
      <div className="text-xs text-green-600 dark:text-green-400 mb-2 font-medium flex items-center justify-between">
        <span>✨ Korrigierter Text (Timestamp-Mapping: {matchQuality}% exakt)</span>
        <span className="text-green-500">{audioCurrentTime.toFixed(1)}s</span>
      </div>
      <div className="text-sm leading-relaxed">
        {timestampedWords.map((tw, idx) => {
          const isCurrent = idx === currentWordIndex;
          const isPast = audioCurrentTime > tw.end;
          
          return (
            <span
              key={idx}
              className={`transition-colors duration-100 ${
                isCurrent 
                  ? 'bg-green-300 dark:bg-green-600 font-semibold rounded px-0.5' 
                  : isPast 
                    ? 'text-gray-500 dark:text-gray-500' 
                    : ''
              } ${tw.isInterpolated ? 'italic' : ''}`}
              onClick={() => {
                if (audioRef.current) {
                  audioRef.current.currentTime = tw.start;
                }
              }}
              style={{ cursor: 'pointer' }}
              title={`${tw.start.toFixed(1)}s - ${tw.end.toFixed(1)}s${tw.isInterpolated ? ' (geschätzt)' : ''}`}
            >
              {tw.word}{' '}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export default function DictationQueue({ username, canViewAll = false, isSecretariat = false, onRefreshNeeded }: DictationQueueProps) {
  const { getAuthHeader } = useAuth();
  const isRootUser = username.toLowerCase() === 'root';
  const [dictations, setDictations] = useState<Dictation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [lastOpenedDictationId, setLastOpenedDictationId] = useState<number | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<number | null>(null);
  const [workerStatus, setWorkerStatus] = useState<{
    isProcessing: boolean;
    active?: number;
    queued?: number;
    maxConcurrent?: number;
  } | null>(null);
  // Users with canViewAll start with 'all', regular users start with 'mine'
  const [viewMode, setViewMode] = useState<'mine' | 'all'>(canViewAll ? 'all' : 'mine');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [userFilter, setUserFilter] = useState<string>('');
  const [fachabteilungFilter, setFachabteilungFilter] = useState<string>('');
  // Pro Spaltensuche: Suchbegriffe je Spalten-ID (leer = keine Suche)
  const [columnSearches, setColumnSearches] = useState<Record<string, string>>({});
  // Datumsfilter (Standard: letzte zwei Wochen)
  const [dateRangePreset, setDateRangePreset] = useState<DateRangePreset>('2wochen');
  const [dateRangeFrom, setDateRangeFrom] = useState<string>('');
  const [dateRangeTo, setDateRangeTo] = useState<string>('');
  const dateBounds = useMemo(
    () => computeDateBounds(dateRangePreset, dateRangeFrom, dateRangeTo),
    [dateRangePreset, dateRangeFrom, dateRangeTo]
  );
  const [availableUsers, setAvailableUsers] = useState<string[]>([]);
  const [availableFachabteilungen, setAvailableFachabteilungen] = useState<string[]>([]);
  
  // Sortierung (Klick im Header oder Dropdown in der Filterleiste)
  const [sortField, setSortField] = useState<QueueSortField>('created_at');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');

  // Konfigurierbare Spalten: Reihenfolge + Sichtbarkeit, persistent
  // Spaltenkonfiguration des angemeldeten Nutzers (pro Nutzer auf diesem Geraet);
  // der fruehere browserweite Schluessel dient nur als Migrationsquelle.
  const columnConfig = useColumnConfig(
    `schreibdienst:offline-queue-columns:${username}`,
    QUEUE_COLUMN_DEFS,
    'schreibdienst:offline-queue-columns'
  );

  /** Excel-Verhalten: Klick auf einen inaktiven Header sortiert aufsteigend,
      ein zweiter Klick auf denselben Header dreht die Richtung. */
  const handleHeaderSort = useCallback((id: string) => {
    const field = id as QueueSortField;
    if (sortField === field) {
      setSortDirection(d => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  }, [sortField]);
  
  // View toggle: queue or archive
  const [currentView, setCurrentView] = useState<'queue' | 'archive'>('queue');
  
  // Dictionary entry form state (for secretariat)
  const [showDictForm, setShowDictForm] = useState(false);
  const [dictWrong, setDictWrong] = useState('');
  const [dictCorrect, setDictCorrect] = useState('');
  const [dictFeedback, setDictFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [dictWarning, setDictWarning] = useState<string | null>(null);
  
  // Revert/Re-Correct state
  const [isReverted, setIsReverted] = useState(false);
  const [isReCorrecting, setIsReCorrecting] = useState(false);
  const [isReTranscribing, setIsReTranscribing] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [applyFormatting, setApplyFormatting] = useState(false); // Formatierung auf unkorrigierten Text anwenden

  // Bearbeitungssperre (Editing-Lock): wer bearbeitet, wer hat gesperrt, Claim aktiv?
  const [editingLockedBy, setEditingLockedBy] = useState<string | null>(null);
  const [editingLockLost, setEditingLockLost] = useState(false);
  const editingClaimedRef = useRef(false);
  const heartbeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  
  // Diff view state - show differences between formatted raw and LLM corrected
  const [showDiffView, setShowDiffView] = useState(false);
  const [formattedRawText, setFormattedRawText] = useState<string>(''); // raw_transcript after textFormatting
  
  // Editable text state for completed dictations
  const [editedTexts, setEditedTexts] = useState<{
    methodik: string;
    befund: string;
    beurteilung: string;
    corrected_text: string;
  }>({ methodik: '', befund: '', beurteilung: '', corrected_text: '' });
  
  // Track last saved text to detect manual changes
  const [savedText, setSavedText] = useState<string>('');
  
  // Fullscreen mode for better readability of long texts
  const [isFullscreen, setIsFullscreen] = useState(false);
  
  // Custom Actions Manager modal
  const [showCustomActionsManager, setShowCustomActionsManager] = useState(false);
  
  // Correction Log Viewer modal
  const [showCorrectionLog, setShowCorrectionLog] = useState(false);

  // Mehrfachauswahl für Sammelaktionen (Löschen / Erneut versuchen / Archivieren)
  const [bulkSelectedIds, setBulkSelectedIds] = useState<Set<number>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);

  // Duplikat-Ansicht: Auftragsnummern mit mehreren Diktaten
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [duplicateGroups, setDuplicateGroups] = useState<DuplicateGroup[]>([]);
  const [duplicateSelection, setDuplicateSelection] = useState<Set<number>>(new Set());
  const [duplicateLoading, setDuplicateLoading] = useState(false);
  const [duplicateBusy, setDuplicateBusy] = useState(false);
  const [duplicateError, setDuplicateError] = useState<string | null>(null);

  // Text selection for dictionary feature
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  
  // Audio player state for fullscreen mode
  const audioRef = useRef<HTMLAudioElement>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const pendingHidActionRef = useRef<HidMediaControlAction | null>(null);
  
  // "Mitlesen" mode - show original transcript with word highlighting
  const [showMitlesen, setShowMitlesen] = useState(false);
  const [autoScrollMitlesen, setAutoScrollMitlesen] = useState(false); // User controls auto-scroll
  const [parsedSegments, setParsedSegments] = useState<TranscriptSegment[]>([]);
  const mitlesenRef = useRef<HTMLDivElement>(null);
  const [rawTranscriptCollapsed, setRawTranscriptCollapsed] = useState(false); // Collapse raw transcript panel
  const [anchorRawTranscript, setAnchorRawTranscript] = useState(false);
  
  // Selected dictation details - loaded on demand to avoid fetching large TEXT fields in list
  const [selectedDictationDetails, setSelectedDictationDetails] = useState<Dictation | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  
  // Playback speed control
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0);
  const SPEED_OPTIONS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];

  const rememberLastOpenedDictation = useCallback((dictationId: number) => {
    setLastOpenedDictationId(dictationId);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(LAST_OPENED_DICTATION_STORAGE_KEY, String(dictationId));
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const storedValue = window.localStorage.getItem(LAST_OPENED_DICTATION_STORAGE_KEY);
    if (!storedValue) return;
    const parsed = Number(storedValue);
    if (Number.isInteger(parsed) && parsed > 0) {
      setLastOpenedDictationId(parsed);
    }
  }, []);

  // Load available users for filter
  const loadUsers = useCallback(async () => {
    // Only load user list if user can view all dictations
    if (!canViewAll) return;
    try {
      const res = await fetchWithDbToken('/api/offline-dictations?listUsers=true');
      if (res.ok) {
        const users = await res.json();
        setAvailableUsers(users);
      }
    } catch {
      // Ignore errors
    }
  }, [canViewAll]);

  // Load dictations
  const loadDictations = useCallback(async () => {
    try {
      let url = `/api/offline-dictations`;
      
      // canViewAll determines if user can see all dictations
      // isSecretariat only affects UI (table view), not data filtering
      if (viewMode === 'all' && canViewAll) {
        url += `?all=true`;
        if (statusFilter) {
          url += `&status=${statusFilter}`;
        }
        if (userFilter) {
          url += `&user=${encodeURIComponent(userFilter)}`;
        }
      } else {
        // Filter to own dictations only
        url += `?username=${encodeURIComponent(username)}`;
        if (statusFilter) {
          url += `&status=${statusFilter}`;
        }
      }
      if (dateBounds.fromDate) {
        url += `&fromDate=${dateBounds.fromDate}`;
      }
      if (dateBounds.toDate) {
        url += `&toDate=${dateBounds.toDate}`;
      }
      
      const res = await fetchWithDbToken(url);
      if (!res.ok) throw new Error('Laden fehlgeschlagen');
      const data = await res.json();
      setDictations(data);
      
      // Extrahiere verfügbare Fachabteilungen aus den geladenen Daten
      const fachabteilungen = new Set<string>();
      data.forEach((d: Dictation) => {
        if (d.fachabteilung) fachabteilungen.add(d.fachabteilung);
      });
      setAvailableFachabteilungen(Array.from(fachabteilungen).sort());
      
      setError(null);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [username, viewMode, canViewAll, statusFilter, userFilter, dateBounds]);
  
  // Gefilterte und sortierte Diktate
  const filteredAndSortedDictations = useMemo(() => {
    let result = [...dictations];
    
    // Filter nach Fachabteilung
    if (fachabteilungFilter) {
      result = result.filter(d => d.fachabteilung === fachabteilungFilter);
    }
    
    // Pro Spaltensuche: nur Zeilen behalten, in jeder aktiven Suchspalte
    // der Suchbegriff (case-insensitive, Umlaut-tolerant) vorkommt.
    const activeSearches = Object.entries(columnSearches).filter(([, term]) => term.trim() !== '');
    if (activeSearches.length > 0) {
      result = result.filter(d =>
        activeSearches.every(([colId, term]) =>
          matchesSearch(QUEUE_SEARCH_DEFS[colId]?.matches(d), term)
        )
      );
    }
    
    // Sortierung – Accessors siehe QUEUE_SORT_ACCESSORS (verhalten wie zuvor)
    result.sort(makeComparator(QUEUE_SORT_ACCESSORS[sortField], sortDirection));
    
    return result;
  }, [dictations, fachabteilungFilter, columnSearches, sortField, sortDirection]);

  // Check worker status
  const checkWorkerStatus = useCallback(async () => {
    try {
      const res = await fetchWithDbToken('/api/offline-dictations/worker');
      if (res.ok) {
        const data = await res.json();
        setWorkerStatus(data);
      }
    } catch {
      // Ignore errors
    }
  }, []);

  // Trigger worker to process pending dictations
  const triggerWorker = async () => {
    try {
      await fetchWithDbToken('/api/offline-dictations/worker', { method: 'POST' });
      await checkWorkerStatus();
      setTimeout(loadDictations, 2000);
    } catch {
      // Ignore errors
    }
  };

  // Initial load and polling
  useEffect(() => {
    loadDictations();
    checkWorkerStatus();
    loadUsers();
    
    // Poll every 5 seconds for updates
    const interval = setInterval(() => {
      loadDictations();
      checkWorkerStatus();
    }, 5000);
    
    return () => clearInterval(interval);
  }, [loadDictations, checkWorkerStatus, loadUsers]);

  // Load audio for fullscreen playback
  const loadAudio = useCallback(async (id: number) => {
    setAudioLoading(true);
    setAudioError(null);
    
    // Clean up previous audio URL
    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
      setAudioUrl(null);
    }
    
    try {
      const res = await fetchWithDbToken(`/api/offline-dictations?id=${id}&audio=true`);
      if (!res.ok) {
        if (res.status === 404) {
          setAudioError('Audio nicht mehr verfügbar');
        } else {
          setAudioError('Fehler beim Laden');
        }
        return;
      }
      
      // Get Content-Type from response header to ensure correct MIME type
      const contentType = res.headers.get('Content-Type') || 'audio/webm';
      const arrayBuffer = await res.arrayBuffer();
      
      if (arrayBuffer.byteLength === 0) {
        setAudioError('Audio wurde gelöscht');
        return;
      }
      
      // Create blob with explicit MIME type from server response
      const blob = new Blob([arrayBuffer], { type: contentType });
      console.log(`[Audio] Loaded blob: size=${blob.size}, type=${blob.type}`);
      
      const url = URL.createObjectURL(blob);
      setAudioUrl(url);
    } catch (err) {
      console.error('[Audio] Load error:', err);
      setAudioError('Fehler beim Laden');
    } finally {
      setAudioLoading(false);
    }
  }, [audioUrl]);

  // Load full dictation details on demand (TEXT fields not included in list query for performance)
  const loadDictationDetails = useCallback(async (id: number) => {
    setDetailsLoading(true);
    try {
      const res = await fetchWithDbToken(`/api/offline-dictations?id=${id}`);
      if (res.ok) {
        const details = await res.json();
        setSelectedDictationDetails(details);
      } else {
        console.error('Failed to load dictation details');
        setSelectedDictationDetails(null);
      }
    } catch (err) {
      console.error('Error loading dictation details:', err);
      setSelectedDictationDetails(null);
    } finally {
      setDetailsLoading(false);
    }
  }, []);

  // ── Bearbeitungssperre: Claim / Heartbeat / Release ──
  const HEARTBEAT_INTERVAL_MS = 30000;

  const stopHeartbeat = useCallback(() => {
    if (heartbeatTimerRef.current) {
      clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = null;
    }
  }, []);

  // Secretariat: fremde Bearbeitungssperre aufheben und selbst übernehmen.
  const forceReleaseAndClaim = useCallback(async (id: number) => {
    try {
      const rel = await fetchWithDbToken(
        `/api/offline-dictations?username=${encodeURIComponent(username)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, action: 'release', force: true }),
        },
      );
      if (!rel.ok) {
        setError('Sperre konnte nicht aufgehoben werden.');
        return;
      }
      const claim = await fetchWithDbToken(
        `/api/offline-dictations?username=${encodeURIComponent(username)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, action: 'claim' }),
        },
      );
      if (claim.ok) {
        editingClaimedRef.current = true;
        setEditingLockedBy(null);
        setEditingLockLost(false);
        loadDictationDetails(id);
      }
    } catch {
      setError('Fehler beim Aufheben der Sperre.');
    }
  }, [username, loadDictationDetails]);

  // Claim + Heartbeat, sobald ein bearbeitbares Diktat geladen ist.
  useEffect(() => {
    const details = selectedDictationDetails;
    if (!details || details.id !== selectedId) return;

    const canEdit = details.status === 'completed' && (isSecretariat || details.username === username);

    // Fremde, aktive Sperre aus den geladenen Details erkennen (Anzeige/Lese-Modus).
    const lockFresh = details.editing_at &&
      (Date.now() - new Date(details.editing_at).getTime()) < 120000;
    const foreignLock = details.editing_by && details.editing_by !== username && lockFresh
      ? details.editing_by : null;

    if (!canEdit) {
      setEditingLockedBy(foreignLock);
      setEditingLockLost(false);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await fetchWithDbToken(
          `/api/offline-dictations?username=${encodeURIComponent(username)}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: details.id, action: 'claim' }),
          },
        );
        if (cancelled) return;
        if (res.status === 409) {
          const data = await res.json().catch(() => ({}));
          setEditingLockedBy(data.lockedBy || foreignLock);
          editingClaimedRef.current = false;
          return;
        }
        if (res.ok) {
          editingClaimedRef.current = true;
          setEditingLockedBy(null);
          setEditingLockLost(false);
          stopHeartbeat();
          heartbeatTimerRef.current = setInterval(async () => {
            try {
              const beat = await fetchWithDbToken(
                `/api/offline-dictations?username=${encodeURIComponent(username)}`,
                {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ id: details.id, action: 'heartbeat' }),
                },
              );
              if (!beat.ok) {
                // Sperre verloren (z.B. Secretariat hat aufgehoben) → Read-only
                stopHeartbeat();
                editingClaimedRef.current = false;
                setEditingLockLost(true);
                const data = await beat.json().catch(() => ({}));
                setEditingLockedBy(data.lockedBy || null);
              }
            } catch {
              /* Netzwerkfehler: Heartbeat beim nächsten Intervall erneut versuchen */
            }
          }, HEARTBEAT_INTERVAL_MS);
        }
      } catch {
        /* Claim fehlgeschlagen: Bearbeiten bleibt erlaubt, Save wird serverseitig geprüft */
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedId, selectedDictationDetails, username, isSecretariat, stopHeartbeat]);

  // Sperre freigeben, wenn die Auswahl wechselt oder die Komponente entmountet.
  useEffect(() => {
    return () => {
      if (editingClaimedRef.current && selectedId) {
        const id = selectedId;
        editingClaimedRef.current = false;
        if (heartbeatTimerRef.current) clearInterval(heartbeatTimerRef.current);
        // keepalive, damit die Anfrage auch beim Schließen rausgeht
        fetchWithDbToken(
          `/api/offline-dictations?username=${encodeURIComponent(username)}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id, action: 'release' }),
          },
        ).catch(() => {});
      }
    };
  }, [selectedId, username]);

  // Sperre beim Schließen des Tabs/Fensters freigeben.
  useEffect(() => {
    const handler = () => {
      if (editingClaimedRef.current && selectedId) {
        const id = selectedId;
        editingClaimedRef.current = false;
        fetchWithDbToken(
          `/api/offline-dictations?username=${encodeURIComponent(username)}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id, action: 'release' }),
          },
        ).catch(() => {});
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [selectedId, username]);

  // Audio control functions
  const togglePlayPause = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
    } else {
      audioRef.current.play();
    }
    setIsPlaying(!isPlaying);
  };
  
  const seekToStart = () => {
    if (!audioRef.current) return;
    audioRef.current.currentTime = 0;
  };
  
  const seekRelative = (seconds: number) => {
    if (!audioRef.current) return;
    audioRef.current.currentTime = Math.max(0, Math.min(audioDuration, audioRef.current.currentTime + seconds));
  };
  
  // Seek to a specific time (for word-clicking in Mitlesen)
  const seekToWord = (time: number) => {
    if (!audioRef.current) return;
    audioRef.current.currentTime = time;
  };
  
  // Change playback speed (preservesPitch is default true in modern browsers)
  const changePlaybackSpeed = (speed: number) => {
    setPlaybackSpeed(speed);
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  };

  const executeOfflineMediaControl = useCallback((action: HidMediaControlAction) => {
    switch (action) {
      case 'play':
        togglePlayPause();
        break;
      case 'pause':
        if (audioRef.current) {
          audioRef.current.pause();
        }
        setIsPlaying(false);
        break;
      case 'fast-forward':
        seekRelative(5);
        break;
      case 'rewind':
        seekRelative(-5);
        break;
      case 'stop':
        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current.currentTime = 0;
        }
        setAudioCurrentTime(0);
        setIsPlaying(false);
        break;
      case 'record':
        break;
    }
  }, [seekRelative, togglePlayPause]);

  useEffect(() => {
    if (!audioUrl || audioLoading) {
      return;
    }

    const pendingAction = pendingHidActionRef.current;
    if (!pendingAction) {
      return;
    }

    pendingHidActionRef.current = null;
    executeOfflineMediaControl(pendingAction);
  }, [audioUrl, audioLoading, executeOfflineMediaControl]);

  useEffect(() => {
    const handleHidMediaControl = (event: Event) => {
      const detail = (event as CustomEvent<HidMediaControlEventDetail>).detail;
      if (!detail || detail.phase !== 'keydown' || currentView !== 'queue') {
        return;
      }

      if (!['play', 'pause', 'fast-forward', 'rewind', 'stop'].includes(detail.action)) {
        return;
      }

      const selected = selectedDictationDetails || dictations.find((dictation) => dictation.id === selectedId);
      if (!selected || selected.status !== 'completed') {
        return;
      }

      if (!audioUrl) {
        pendingHidActionRef.current = detail.action;
        void loadAudio(selected.id);
        return;
      }

      executeOfflineMediaControl(detail.action);
    };

    window.addEventListener(HID_MEDIA_CONTROL_EVENT, handleHidMediaControl as EventListener);
    return () => window.removeEventListener(HID_MEDIA_CONTROL_EVENT, handleHidMediaControl as EventListener);
  }, [currentView, selectedDictationDetails, dictations, selectedId, audioUrl, loadAudio, executeOfflineMediaControl]);
  
  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };
  
  // Download audio file
  const downloadAudio = () => {
    if (!audioUrl || !selectedDictation) return;
    const link = document.createElement('a');
    link.href = audioUrl;
    // Use dictation ID and timestamp for filename
    const date = new Date(selectedDictation.created_at).toISOString().split('T')[0];
    link.download = `diktat_${selectedDictation.id}_${date}.webm`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const renderOriginalTranscriptPanel = useCallback((variant: 'compact' | 'default') => {
    if (!showMitlesen || parsedSegments.length === 0) return null;

    const isCompact = variant === 'compact';

    return (
      <div
        ref={mitlesenRef}
        className={isCompact
          ? 'bg-yellow-50 dark:bg-yellow-900/20 rounded-lg p-3 border border-yellow-200 dark:border-yellow-800'
          : 'bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-4'}
      >
        <div
          className={isCompact
            ? 'text-sm font-medium flex items-center justify-between cursor-pointer select-none'
            : 'text-sm font-medium flex items-center justify-between cursor-pointer select-none text-blue-600 dark:text-blue-400'}
          onClick={() => setRawTranscriptCollapsed(!rawTranscriptCollapsed)}
        >
          <div className="flex items-center gap-2">
            <span className={`transform transition-transform ${rawTranscriptCollapsed ? '' : 'rotate-90'}`}>▶</span>
            <span>{isCompact ? '📖 Originaltranskript (Mitlesen)' : '📖 Original Whisper-Transkription'}</span>
            <span className="text-xs text-gray-500">- Klicke auf ein Wort zum Springen</span>
          </div>
          <span className="text-xs text-gray-400">
            {rawTranscriptCollapsed ? '(eingeklappt)' : '(einklappen)'}
          </span>
        </div>
        {!rawTranscriptCollapsed && (
          <div className={`text-sm leading-relaxed mt-2 overflow-auto ${isCompact ? 'max-h-48' : 'max-h-40'}`}>
            {parsedSegments.map((segment, segIdx) => (
              <span key={segIdx}>
                {segment.words ? (
                  segment.words.map((word, wordIdx) => {
                    if (word.start === undefined || word.end === undefined) {
                      return <span key={`${segIdx}-${wordIdx}`}>{word.word}{' '}</span>;
                    }

                    const isCurrentWord = audioCurrentTime >= word.start && audioCurrentTime < word.end;
                    return (
                      <span
                        key={`${segIdx}-${wordIdx}`}
                        className={`cursor-pointer rounded px-0.5 transition-colors duration-100 ${
                          isCurrentWord
                            ? 'bg-yellow-300 dark:bg-yellow-600 font-medium'
                            : audioCurrentTime > word.end
                              ? 'text-gray-500 dark:text-gray-500'
                              : 'hover:bg-yellow-200 dark:hover:bg-yellow-700'
                        }`}
                        onClick={() => seekToWord(word.start)}
                        title={`${word.start.toFixed(1)}s - ${word.end.toFixed(1)}s`}
                      >
                        {word.word}{' '}
                      </span>
                    );
                  })
                ) : (
                  <span
                    className={`cursor-pointer rounded px-0.5 transition-colors duration-100 ${
                      audioCurrentTime >= segment.start && audioCurrentTime < segment.end
                        ? 'bg-yellow-300 dark:bg-yellow-600 font-medium'
                        : audioCurrentTime > segment.end
                          ? 'text-gray-500 dark:text-gray-500'
                          : 'hover:bg-yellow-200 dark:hover:bg-yellow-700'
                    }`}
                    onClick={() => seekToWord(segment.start)}
                  >
                    {segment.text}{' '}
                  </span>
                )}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  }, [audioCurrentTime, parsedSegments, rawTranscriptCollapsed, showMitlesen]);
  
  // Auto-scroll to current word in Mitlesen panel (only if enabled by user)
  useEffect(() => {
    if (!autoScrollMitlesen || !showMitlesen || !mitlesenRef.current || !isPlaying) return;
    
    const currentWordEl = mitlesenRef.current.querySelector('.bg-yellow-300, .dark\\:bg-yellow-600');
    if (currentWordEl) {
      currentWordEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [audioCurrentTime, showMitlesen, isPlaying, autoScrollMitlesen]);
  
  // Load audio when entering fullscreen
  useEffect(() => {
    if (isFullscreen && selectedId) {
      loadAudio(selectedId);
    } else {
      // Clean up audio when leaving fullscreen
      if (audioUrl) {
        URL.revokeObjectURL(audioUrl);
        setAudioUrl(null);
      }
      setIsPlaying(false);
      setAudioCurrentTime(0);
      setAudioError(null);
    }
  }, [isFullscreen, selectedId]);
  
  // Handle Escape key to exit fullscreen
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreen) {
        setIsFullscreen(false);
      }
    };
    
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFullscreen]);
  
  // Clean up audio URL on unmount
  useEffect(() => {
    return () => {
      if (audioUrl) {
        URL.revokeObjectURL(audioUrl);
      }
    };
  }, [audioUrl]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const storedValue = window.localStorage.getItem('offline-raw-transcript-anchored');
    if (storedValue === 'true') {
      setAnchorRawTranscript(true);
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem('offline-raw-transcript-anchored', anchorRawTranscript ? 'true' : 'false');
  }, [anchorRawTranscript]);

  // Delete dictation
  const handleDelete = async (id: number, audioOnly: boolean = false) => {
    if (!confirm(audioOnly ? 'Audio-Daten löschen?' : 'Diktat vollständig löschen?')) return;
    
    try {
      await fetchWithDbToken(`/api/offline-dictations?id=${id}&audioOnly=${audioOnly}`, { method: 'DELETE' });
      loadDictations();
      if (selectedId === id && !audioOnly) setSelectedId(null);
    } catch (err: any) {
      setError(err.message);
    }
  };

  // Archive dictation
  const handleArchive = async (id: number) => {
    if (!confirm('Diktat archivieren? Es wird aus der Warteschlange entfernt und ist dann nur noch im Archiv sichtbar.')) return;
    
    try {
      await fetchWithDbToken('/api/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, archivedBy: username })
      });
      loadDictations();
      if (selectedId === id) setSelectedId(null);
    } catch (err: any) {
      setError(err.message);
    }
  };

  // Retry failed dictation
  const handleRetry = async (id: number) => {
    try {
      await fetchWithDbToken('/api/offline-dictations', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action: 'retry' })
      });
      loadDictations();
      triggerWorker();
    } catch (err: any) {
      setError(err.message);
    }
  };

  // ---- Sammelaktionen (Mehrfachauswahl) ----
  const toggleBulkSelection = useCallback((id: number) => {
    setBulkSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const clearBulkSelection = useCallback(() => {
    setBulkSelectedIds(new Set());
  }, []);

  // Auswahl bereinigen, wenn Diktate die Liste verlassen (gelöscht/archiviert/gefiltert)
  useEffect(() => {
    setBulkSelectedIds(prev => {
      if (prev.size === 0) return prev;
      const available = new Set(dictations.map(d => d.id));
      const next = new Set<number>();
      let changed = false;
      prev.forEach(id => {
        if (available.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [dictations]);

  type BulkResult = { failed: number; total: number };

  const runBulkAction = useCallback(async (
    ids: number[],
    run: (id: number) => Promise<Response>,
    failureText: (failed: number, total: number) => string
  ): Promise<BulkResult> => {
    setBulkBusy(true);
    try {
      const results = await Promise.allSettled(ids.map(run));
      const failed = results.filter(r => r.status === 'rejected' || !r.value.ok).length;
      setSelectedId(current => (current !== null && ids.includes(current) ? null : current));
      setBulkSelectedIds(new Set());
      await loadDictations();
      if (failed > 0) setError(failureText(failed, ids.length));
      return { failed, total: ids.length };
    } finally {
      setBulkBusy(false);
    }
  }, [loadDictations]);

  const handleBulkRetry = async () => {
    const ids = dictations.filter(d => bulkSelectedIds.has(d.id) && d.status === 'error').map(d => d.id);
    if (ids.length === 0) return;
    if (!confirm(`${ids.length} fehlgeschlagene(s) Diktat(e) erneut verarbeiten?`)) return;

    const { failed, total } = await runBulkAction(
      ids,
      (id) => fetchWithDbToken('/api/offline-dictations', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action: 'retry' })
      }),
      (f, t) => `${f} von ${t} Diktat(en) konnten nicht erneut gestartet werden.`
    );

    if (failed < total) triggerWorker();
  };

  const handleBulkArchive = async () => {
    const ids = dictations.filter(d => bulkSelectedIds.has(d.id) && d.status === 'completed').map(d => d.id);
    if (ids.length === 0) return;
    if (!confirm(`${ids.length} Diktat(e) archivieren? Sie werden aus der Warteschlange entfernt und sind dann nur noch im Archiv sichtbar.`)) return;

    await runBulkAction(
      ids,
      (id) => fetchWithDbToken('/api/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, archivedBy: username })
      }),
      (f, t) => `${f} von ${t} Diktat(en) konnten nicht archiviert werden.`
    );
  };

  const handleBulkDelete = async () => {
    const ids = [...bulkSelectedIds];
    if (ids.length === 0) return;
    if (!confirm(`${ids.length} Diktat(e) vollständig löschen? Audio und Text werden unwiderruflich entfernt.`)) return;

    await runBulkAction(
      ids,
      (id) => fetchWithDbToken(`/api/offline-dictations?id=${id}`, { method: 'DELETE' }),
      (f, t) => `${f} von ${t} Diktat(en) konnten nicht gelöscht werden.`
    );
  };

  // ---- Duplikat-Ansicht ----
  // Ohne canViewAll nur die eigenen Diktate prüfen (Datenschutz), sonst alle.
  const duplicatesUrl = canViewAll
    ? '/api/offline-dictations/duplicates'
    : `/api/offline-dictations/duplicates?username=${encodeURIComponent(username)}`;

  const loadDuplicates = useCallback(async () => {
    setDuplicateLoading(true);
    setDuplicateError(null);
    try {
      const res = await fetchWithDbToken(duplicatesUrl);
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || 'Duplikate konnten nicht geladen werden');
      }
      const data = await res.json();
      const groups: DuplicateGroup[] = Array.isArray(data.groups) ? data.groups : [];
      setDuplicateGroups(groups);
      // Standardmäßig alle Duplikate auswählen (Keeper sind nie enthalten).
      setDuplicateSelection(new Set(groups.flatMap(group => group.duplicates.map(d => d.id))));
    } catch (err: any) {
      setDuplicateGroups([]);
      setDuplicateSelection(new Set());
      setDuplicateError(err.message);
    } finally {
      setDuplicateLoading(false);
    }
  }, [duplicatesUrl]);

  const openDuplicates = useCallback(() => {
    setShowDuplicates(true);
    void loadDuplicates();
  }, [loadDuplicates]);

  const closeDuplicates = useCallback(() => {
    if (duplicateBusy) return;
    setShowDuplicates(false);
  }, [duplicateBusy]);

  const toggleDuplicateSelection = useCallback((id: number) => {
    setDuplicateSelection(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const postDuplicateDeletion = useCallback(async (body: Record<string, unknown>) => {
    setDuplicateBusy(true);
    setDuplicateError(null);
    try {
      const res = await fetchWithDbToken(duplicatesUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || 'Duplikate konnten nicht gelöscht werden');
      }
      const result = await res.json();
      await loadDuplicates();
      await loadDictations();
      return result as { deletedCount?: number };
    } catch (err: any) {
      setDuplicateError(err.message);
      return null;
    } finally {
      setDuplicateBusy(false);
    }
  }, [duplicatesUrl, loadDuplicates, loadDictations]);

  const handleDeleteSelectedDuplicates = async () => {
    const ids = [...duplicateSelection];
    if (ids.length === 0) return;
    if (!confirm(`${ids.length} Duplikat(e) endgültig löschen? Audio und Text werden unwiderruflich entfernt.`)) return;
    await postDuplicateDeletion({ ids });
  };

  const handleDeleteAllDuplicates = async () => {
    const total = duplicateGroups.reduce((sum, group) => sum + group.duplicates.length, 0);
    if (total === 0) return;
    if (!confirm(
      `Alle ${total} Duplikat(e) endgültig löschen?\n\nPro Auftragsnummer bleibt jeweils der fortgeschrittenste Datensatz erhalten.`
    )) return;
    await postDuplicateDeletion({ deleteAll: true });
  };

  // Copy text to clipboard
  const handleCopy = async (text: string, id: number) => {
    await navigator.clipboard.writeText(text);
    setCopyFeedback(id);
    setTimeout(() => setCopyFeedback(null), 1500);
  };

  const getTextForDictation = async (d: Dictation) => {
    let text = getCombinedText(d);

    if (!text && selectedDictationDetails?.id === d.id) {
      text = getCombinedText(selectedDictationDetails);
    }

    if (!text) {
      const res = await fetchWithDbToken(`/api/offline-dictations?id=${d.id}`);
      if (!res.ok) throw new Error('Text konnte nicht geladen werden');
      const details: Dictation = await res.json();
      text = getCombinedText(details);
    }

    return text;
  };

  const handleCopyFromList = async (d: Dictation) => {
    try {
      const text = await getTextForDictation(d);
      await handleCopy(text, d.id);
    } catch (err: any) {
      setError(err.message || 'Fehler beim Kopieren');
    }
  };

  // Open dictionary form and pre-fill with selected text if any
  const handleOpenDictForm = () => {
    // Get selected text from textarea
    const textarea = textareaRef.current;
    if (textarea) {
      const selectedText = textarea.value.substring(textarea.selectionStart, textarea.selectionEnd).trim();
      if (selectedText) {
        setDictWrong(selectedText);
      }
    }
    setShowDictForm(true);
  };

  // Add word to user's dictionary (for secretariat or own dictations)
  const handleAddToDictionary = async (targetUsername: string) => {
    if (!dictWrong.trim() || !dictCorrect.trim()) {
      setDictFeedback({ type: 'error', message: 'Beide Felder müssen ausgefüllt sein' });
      return;
    }
    
    try {
      const res = await fetchWithDbToken('/api/dictionary', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': getAuthHeader(),
        },
        body: JSON.stringify({
          username: targetUsername,
          wrong: dictWrong.trim(),
          correct: dictCorrect.trim(),
        }),
      });
      
      const data = await res.json();
      
      if (res.ok) {
        setDictFeedback({ type: 'success', message: `"${dictWrong}" → "${dictCorrect}" hinzugefügt` });
        setDictWarning(data.warning || null);
        setDictWrong('');
        setDictCorrect('');
        setTimeout(() => {
          setDictFeedback(null);
          setDictWarning(null);
          setShowDictForm(false);
        }, 2000);
      } else {
        setDictFeedback({ type: 'error', message: data.error || 'Fehler beim Speichern' });
      }
    } catch (err: any) {
      setDictFeedback({ type: 'error', message: err.message });
    }
  };

  // Revert to raw transcription (before LLM correction)
  const handleRevert = useCallback(() => {
    if (!selectedDictationDetails?.raw_transcript) return;
    
    setEditedTexts(prev => ({
      ...prev,
      corrected_text: selectedDictationDetails.raw_transcript || ''
    }));
    setIsReverted(true);
    setApplyFormatting(false); // Reset Formatierungs-Toggle
  }, [selectedDictationDetails]);

  // Formatierung auf den unkorrigierten Text anwenden/entfernen
  const handleApplyFormattingToggle = useCallback((apply: boolean) => {
    if (!selectedDictationDetails?.raw_transcript) return;
    
    setApplyFormatting(apply);
    
    if (apply) {
      // Formatierung anwenden
      setEditedTexts(prev => ({
        ...prev,
        corrected_text: preprocessTranscription(selectedDictationDetails.raw_transcript || '')
      }));
    } else {
      // Zurück zum Original (ohne Formatierung)
      setEditedTexts(prev => ({
        ...prev,
        corrected_text: selectedDictationDetails.raw_transcript || ''
      }));
    }
  }, [selectedDictationDetails]);

  // Re-correct with complete LLM pipeline (Double Precision + final correction)
  const handleReCorrect = useCallback(async () => {
    const selected = dictations.find(d => d.id === selectedId);
    if (!selected) return;

    let discardOldProtocols = false;
    if (isRootUser) {
      discardOldProtocols = window.confirm(
        'Sollen alle alten Korrekturprotokolle fuer dieses Diktat verworfen werden?\n\nOK = Alte Protokolle verwerfen\nAbbrechen = Alte Protokolle behalten'
      );
    }
    
    setIsReCorrecting(true);
    setError(null);
    try {
      // Use the new recorrect endpoint which runs the complete pipeline:
      // 1. Re-runs Double Precision merge if two transcripts exist in logs
      // 2. Applies text formatting + dictionary
      // 3. Runs final LLM correction
      const res = await fetchWithDbToken('/api/offline-dictations/recorrect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          dictationId: selected.id,
          discardOldProtocols,
        }),
      });
      
      if (res.ok) {
        const data = await res.json();
        setEditedTexts(prev => ({
          ...prev,
          corrected_text: data.correctedText || selectedDictationDetails?.raw_transcript || ''
        }));
        setSavedText(data.correctedText || selectedDictationDetails?.raw_transcript || '');
        setIsReverted(false);
        setHasUnsavedChanges(false);
        
        // Reload dictation details from DB to stay in sync
        loadDictationDetails(selected.id);
        
        // Show detailed info about what was done
        const dpInfo = data.doublePrecisionReRan 
          ? `✓ Double Precision neu durchgeführt` 
          : (data.hadDoublePrecision ? `⚠️ Double Precision Log vorhanden aber nicht geparsed` : `ℹ️ Keine Double Precision`);
        console.log(`[DictationQueue] Re-correction complete:`);
        console.log(`  - ${dpInfo}`);
        console.log(`  - LLM: ${data.llmProvider}/${data.llmModel}`);
        console.log(`  - Change Score: ${data.changeScore}%`);
        if (data.discardedOldProtocols) {
          console.log('  - Alte Protokolle wurden verworfen');
        }
        
        // Show success message with details
        alert(`Korrektur abgeschlossen!\n\n${dpInfo}\nLLM: ${data.llmProvider}/${data.llmModel}\nÄnderungsscore: ${data.changeScore}%${data.discardedOldProtocols ? '\nAlte Protokolle: verworfen' : ''}`);
      } else {
        const errorData = await res.json();
        throw new Error(errorData.error || 'Korrektur fehlgeschlagen');
      }
    } catch (err: any) {
      setError(err.message || 'Fehler bei erneuter Korrektur');
    } finally {
      setIsReCorrecting(false);
    }
  }, [selectedId, dictations, loadDictationDetails, isRootUser, selectedDictationDetails?.raw_transcript]);

  // Re-transcribe: delete all logs and re-run the full pipeline (transcription + correction)
  const handleReTranscribe = useCallback(async () => {
    const selected = dictations.find(d => d.id === selectedId);
    if (!selected) return;

    const confirmed = window.confirm(
      `Diktat #${selected.id} (${selected.order_number}) erneut transkribieren?\n\n` +
      'Alle Korrekturprotokolle werden gelöscht und das Audio wird erneut durch die gesamte Pipeline (Transkription + Korrektur) verarbeitet.'
    );
    if (!confirmed) return;

    setIsReTranscribing(true);
    setError(null);
    try {
      const res = await fetchWithDbToken('/api/offline-dictations/retranscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dictationId: selected.id }),
      });

      if (res.ok) {
        const data = await res.json();
        console.log(`[DictationQueue] Re-transcribe triggered:`, data);

        // Close detail view and refresh list
        setIsFullscreen(false);
        setSelectedId(null);
        loadDictations();

        // Show success message
        alert(`✅ Diktat #${selected.id} wird erneut transkribiert.\n\nDas Audio wird neu verarbeitet. Bitte aktualisieren Sie die Ansicht in Kürze.`);
      } else {
        const errorData = await res.json();
        throw new Error(errorData.error || 'Transkription fehlgeschlagen');
      }
    } catch (err: any) {
      setError(err.message || 'Fehler bei erneuter Transkription');
    } finally {
      setIsReTranscribing(false);
    }
  }, [selectedId, dictations, loadDictations]);

  // Save corrected text to database
  const handleSave = useCallback(async () => {
    const selected = dictations.find(d => d.id === selectedId);
    if (!selected) return;
    
    try {
      const res = await fetchWithDbToken(`/api/offline-dictations?username=${encodeURIComponent(username)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          id: selected.id,
          action: 'save',
          correctedText: editedTexts.corrected_text,
        }),
      });
      
      if (res.status === 409) {
        const data = await res.json().catch(() => ({}));
        setEditingLockLost(true);
        setEditingLockedBy(data.lockedBy || null);
        setError(data.error || 'Das Diktat wird gerade von einer anderen Person bearbeitet.');
        return;
      }

      if (res.ok) {
        setHasUnsavedChanges(false);
        setSavedText(editedTexts.corrected_text); // Update saved state after successful save
        // Speichern hat die Sperre serverseitig aufgehoben. Der aktive Editor
        // übernimmt sie sofort wieder, indem die Details neu geladen werden
        // (der Claim-Effekt claimt dann erneut).
        stopHeartbeat();
        editingClaimedRef.current = false;
        loadDictations();
        loadDictationDetails(selected.id);
      } else {
        throw new Error('Speichern fehlgeschlagen');
      }
    } catch (err: any) {
      setError(err.message || 'Fehler beim Speichern');
    }
  }, [selectedId, dictations, editedTexts.corrected_text, loadDictations, loadDictationDetails, username, stopHeartbeat]);

  // Get combined text for a dictation - always Arztbrief mode now
  const getCombinedText = (d: Dictation): string => {
    return d.corrected_text || d.transcript || '';
  };

  // Extrahiert die caseid aus der order_number (Format: "caseid/uid" oder nur "uid")
  // für die Header-Anzeige. Der volle String bleibt in der Tabelle sichtbar.
  const getCaseIdFromOrderNumber = (orderNumber: string): string => {
    const parts = orderNumber.split('/');
    return parts.length > 1 ? parts[0] : orderNumber;
  };

  // Format date
  const formatDate = (dateStr: string) => {
    const date = new Date(dateStr);
    return date.toLocaleString('de-DE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  // Format duration
  const formatDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  // Priority badge
  const PriorityBadge = ({ priority }: { priority: string }) => {
    const colors = {
      stat: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200',
      urgent: 'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200',
      normal: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200'
    };
    const labels = { stat: 'STAT', urgent: 'Dringend', normal: 'Normal' };
    
    return (
      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${colors[priority as keyof typeof colors] || colors.normal}`}>
        {labels[priority as keyof typeof labels] || priority}
      </span>
    );
  };

  // Status badge
  // Prüft, ob ein Diktat aktiv (Claim innerhalb des Timeouts) von jemandem bearbeitet wird.
  const isActivelyEdited = (d: Dictation): boolean => {
    if (!d.editing_by || !d.editing_at) return false;
    return (Date.now() - new Date(d.editing_at).getTime()) < 120000;
  };

  const StatusBadge = ({ status }: { status: string }) => {
    const colors = {
      pending: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200',
      processing: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200',
      completed: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200',
      error: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200'
    };
    const labels = { pending: '⏳ Wartend', processing: '⚙️ Verarbeitung', completed: '✓ Fertig', error: '✗ Fehler' };
    
    return (
      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${colors[status as keyof typeof colors]}`}>
        {labels[status as keyof typeof labels] || status}
      </span>
    );
  };

  // Zellinhalte pro Spalten-ID. Die konfigurierbare Kopfzeile liefert
  // (siehe columnConfig.columns) dieselben IDs in konfigurierter Reihenfolge –
  // so bleiben Header und Zellen beim Verschieben/Ausblenden immer synchron.
  // Checkbox- und Aktions-Spalte sind fest und stehen nicht in dieser Map.
  const queueCellRenderers: Record<string, (d: Dictation) => ReactNode> = {
    order_number: d => <td className="px-3 py-2 font-medium">{d.order_number}</td>,
    username: d => (
      <td className="px-3 py-2">
        <span className="px-2 py-0.5 rounded-full text-xs bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200">
          {d.username}
        </span>
      </td>
    ),
    status: d => (
      <td className="px-3 py-2">
        <div className="flex items-center gap-1">
          <StatusBadge status={d.status} />
          {isActivelyEdited(d) && (
            <span
              className="px-2 py-0.5 rounded-full text-xs bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200"
              title={`In Bearbeitung von ${d.editing_by}`}
            >
              ✏️ {d.editing_by}
            </span>
          )}
        </div>
      </td>
    ),
    priority: d => <td className="px-3 py-2"><PriorityBadge priority={d.priority} /></td>,
    fachabteilung: d => <td className="px-3 py-2">{d.fachabteilung || '-'}</td>,
    termin: d => (
      <td className="px-3 py-2">
        {d.termin ? new Date(d.termin).toLocaleString('de-DE', {
          day: '2-digit',
          month: '2-digit',
          year: '2-digit',
          hour: '2-digit',
          minute: '2-digit'
        }) : '-'}
      </td>
    ),
    patient_name: d => <td className="px-3 py-2 max-w-32 truncate" title={d.patient_name}>{d.patient_name || '-'}</td>,
    created_at: d => <td className="px-3 py-2 whitespace-nowrap">{formatDate(d.created_at)}</td>,
    audio_duration_seconds: d => <td className="px-3 py-2">{formatDuration(d.audio_duration_seconds)}</td>,
    bemerkung: d => <td className="px-3 py-2 max-w-40 truncate" title={d.bemerkung}>{d.bemerkung || '-'}</td>,
  };

  // Initialize edited texts when selected dictation changes
  // Use ref to track previous selectedId to avoid resetting on polling updates
  const prevSelectedIdRef = useRef<number | null>(null);
  
  // Load dictation details when selection changes
  useEffect(() => {
    // Only load when selectedId actually changes
    if (selectedId === prevSelectedIdRef.current) return;
    prevSelectedIdRef.current = selectedId;
    
    // Reset states on selection change
    setIsReverted(false);
    setApplyFormatting(false);
    setHasUnsavedChanges(false);
    setShowMitlesen(false);
    setShowDiffView(false);
    setFormattedRawText('');
    setParsedSegments([]);
    setEditedTexts({ methodik: '', befund: '', beurteilung: '', corrected_text: '' });
    setSavedText('');
    
    if (selectedId) {
      // Clear previous details while loading
      setSelectedDictationDetails(null);
      loadDictationDetails(selectedId);
    } else {
      setSelectedDictationDetails(null);
    }
  }, [selectedId, loadDictationDetails]);
  
  // Initialize edited texts when dictation details are loaded
  useEffect(() => {
    if (!selectedDictationDetails) return;
    
    if (selectedDictationDetails.status === 'completed') {
      const initialText = selectedDictationDetails.corrected_text || selectedDictationDetails.transcript || '';
      setEditedTexts({
        methodik: selectedDictationDetails.methodik || '',
        befund: selectedDictationDetails.befund || '',
        beurteilung: selectedDictationDetails.beurteilung || '',
        corrected_text: initialText
      });
      setSavedText(initialText);
      
      // Calculate formatted raw text for diff comparison
      if (selectedDictationDetails.raw_transcript) {
        const formatted = preprocessTranscription(selectedDictationDetails.raw_transcript);
        setFormattedRawText(formatted);
      }
      
      // Parse segments for word-level highlighting
      if (selectedDictationDetails.segments) {
        try {
          const segments = JSON.parse(selectedDictationDetails.segments);
          if (Array.isArray(segments)) {
            setParsedSegments(segments);
          }
        } catch (e) {
          console.warn('Could not parse segments:', e);
        }
      }
    }
  }, [selectedDictationDetails]);

  // Get combined text for copy (uses edited values) - always Arztbrief mode
  const getCombinedTextEdited = useCallback((): string => {
    return editedTexts.corrected_text;
  }, [editedTexts]);

  if (loading) {
    return (
      <div className="card">
        <div className="card-body flex items-center justify-center py-8">
          <Spinner size={24} />
          <span className="ml-2">Lade Diktate...</span>
        </div>
      </div>
    );
  }

  const selectedDictationFromList = dictations.find(d => d.id === selectedId);
  // Use details (with TEXT fields) when loaded, fallback to list data for basic info
  const selectedDictation = selectedDictationDetails || selectedDictationFromList;
  // Fremde, aktive Bearbeitungssperre → Editor nur lesbar.
  const isLockedByOther = !!editingLockedBy && editingLockedBy !== username;
  const pendingCount = dictations.filter(d => d.status === 'pending').length;
  const processingCount = dictations.filter(d => d.status === 'processing').length;

  // Mehrfachauswahl: Kennzahlen für Sammelaktionen
  const bulkSelectedDictations = dictations.filter(d => bulkSelectedIds.has(d.id));
  const bulkRetryableCount = bulkSelectedDictations.filter(d => d.status === 'error').length;
  const bulkArchiveableCount = bulkSelectedDictations.filter(d => d.status === 'completed').length;
  const allVisibleSelected = filteredAndSortedDictations.length > 0 &&
    filteredAndSortedDictations.every(d => bulkSelectedIds.has(d.id));

  // Kein useCallback: liegt hinter dem early return und würde die Hook-Reihenfolge brechen.
  const toggleSelectVisible = () => {
    setBulkSelectedIds(prev => {
      const next = new Set(prev);
      const allSelected = filteredAndSortedDictations.length > 0 &&
        filteredAndSortedDictations.every(d => next.has(d.id));
      filteredAndSortedDictations.forEach(d => {
        if (allSelected) next.delete(d.id);
        else next.add(d.id);
      });
      return next;
    });
  };

  return (
    <div className="flex flex-1 flex-col h-full min-h-0 space-y-4">
      {/* View Toggle Tabs */}
      <div className="card">
        <div className="card-body py-2">
          <div className="flex gap-2">
            <button
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                currentView === 'queue'
                  ? 'bg-blue-500 text-white'
                  : 'bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700'
              }`}
              onClick={() => setCurrentView('queue')}
            >
              📋 Warteschlange
            </button>
            <button
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                currentView === 'archive'
                  ? 'bg-blue-500 text-white'
                  : 'bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700'
              }`}
              onClick={() => setCurrentView('archive')}
            >
              📦 Archiv
            </button>
          </div>
        </div>
      </div>
      
      {/* Conditional View Rendering */}
      {currentView === 'archive' ? (
        <ArchiveView username={username} canViewAll={canViewAll} />
      ) : (
        <>
      {/* Header with stats */}
      <div className="card">
        <div className="card-body py-3 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <h3 className="font-medium">Diktat-Warteschlange</h3>
              <div className="flex gap-2 text-sm">{pendingCount > 0 && (
                  <span className="text-yellow-600 dark:text-yellow-400">
                    {pendingCount} wartend
                  </span>
                )}
                {processingCount > 0 && (
                  <span className="text-blue-600 dark:text-blue-400 flex items-center gap-1">
                    <Spinner size={12} />
                    {processingCount} in Bearbeitung
                    {workerStatus?.maxConcurrent ? ` (max ${workerStatus.maxConcurrent})` : ''}
                  </span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <DateRangeFilter
                value={dateRangePreset}
                customFrom={dateRangeFrom}
                customTo={dateRangeTo}
                onChange={setDateRangePreset}
                onCustomFromChange={setDateRangeFrom}
                onCustomToChange={setDateRangeTo}
              />
              {pendingCount > 0 && (
                <button
                  className="btn btn-outline btn-sm"
                  onClick={triggerWorker}
                  disabled={workerStatus?.isProcessing}
                >
                  {workerStatus?.isProcessing ? (
                    <>
                      <Spinner size={12} className="mr-1" />
                      Verarbeitet...
                    </>
                  ) : (
                    '▶️ Verarbeiten'
                  )}
                </button>
              )}
              <button
                className="btn btn-outline btn-sm"
                onClick={loadDictations}
              >
                🔄
              </button>
              <button
                className="btn btn-outline btn-sm"
                onClick={openDuplicates}
                title="Diktate mit identischer Auftragsnummer anzeigen und bereinigen"
              >
                🧹 Duplikate
              </button>
            </div>
          </div>
          
          {/* View mode toggle and filters */}
          {(canViewAll || isSecretariat) && (
            <div className="flex items-center gap-4 flex-wrap pt-2 border-t border-gray-200 dark:border-gray-700">
              {/* Only show Meine/Alle toggle for non-secretariat users with canViewAll */}
              {canViewAll && !isSecretariat && (
                <div className="flex items-center gap-2">
                  <span className="text-sm text-gray-600 dark:text-gray-400">Ansicht:</span>
                  <div className="flex rounded-lg overflow-hidden border border-gray-300 dark:border-gray-600">
                    <button
                      className={`px-3 py-1 text-sm transition-colors ${
                        viewMode === 'mine'
                          ? 'bg-blue-500 text-white'
                          : 'bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700'
                      }`}
                      onClick={() => setViewMode('mine')}
                    >
                      Meine
                    </button>
                    <button
                      className={`px-3 py-1 text-sm transition-colors ${
                        viewMode === 'all'
                          ? 'bg-blue-500 text-white'
                          : 'bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700'
                      }`}
                      onClick={() => setViewMode('all')}
                    >
                      Alle
                    </button>
                  </div>
                </div>
              )}
              
              {/* Filters - show for secretariat always, for others only in 'all' mode */}
              {(isSecretariat || viewMode === 'all') && (
                <>
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-gray-600 dark:text-gray-400">Benutzer:</span>
                    <select
                      className="input py-1 text-sm"
                      value={userFilter}
                      onChange={(e) => setUserFilter(e.target.value)}
                    >
                      <option value="">Alle</option>
                      {availableUsers.map(user => (
                        <option key={user} value={user}>{user}</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-gray-600 dark:text-gray-400">Status:</span>
                    <select
                      className="input py-1 text-sm"
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value)}
                    >
                      <option value="">Alle</option>
                      <option value="completed">Fertig</option>
                      <option value="pending">Wartend</option>
                      <option value="processing">In Bearbeitung</option>
                      <option value="error">Fehler</option>
                    </select>
                  </div>
                  {availableFachabteilungen.length > 0 && (
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-gray-600 dark:text-gray-400">Abteilung:</span>
                      <select
                        className="input py-1 text-sm"
                        value={fachabteilungFilter}
                        onChange={(e) => setFachabteilungFilter(e.target.value)}
                      >
                        <option value="">Alle</option>
                        {availableFachabteilungen.map(fa => (
                          <option key={fa} value={fa}>{fa}</option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-gray-600 dark:text-gray-400">Sortieren:</span>
                    <select
                      className="input py-1 text-sm"
                      value={sortField}
                      onChange={(e) => setSortField(e.target.value as QueueSortField)}
                    >
                      {QUEUE_COLUMN_DEFS.map(col => (
                        <option key={col.id} value={col.id}>{col.label}</option>
                      ))}
                    </select>
                    <button
                      className="btn btn-sm btn-outline"
                      onClick={() => setSortDirection(d => d === 'asc' ? 'desc' : 'asc')}
                      title={sortDirection === 'asc' ? 'Aufsteigend' : 'Absteigend'}
                    >
                      {sortDirection === 'asc' ? '↑' : '↓'}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {/* Sammelaktionen für Mehrfachauswahl */}
      {bulkSelectedIds.size > 0 && (
        <div className="card border-blue-300 bg-blue-50 dark:border-blue-800 dark:bg-blue-900/20 flex-shrink-0">
          <div className="card-body py-3 flex items-center gap-3 flex-wrap">
            <span className="text-sm font-medium text-blue-800 dark:text-blue-200">
              ☑️ {bulkSelectedIds.size} Diktat(e) ausgewählt
            </span>
            <button
              className="btn btn-sm btn-outline"
              onClick={handleBulkRetry}
              disabled={bulkBusy || bulkRetryableCount === 0}
              title={bulkRetryableCount === 0
                ? 'Keine fehlgeschlagenen Diktate in der Auswahl'
                : 'Ausgewählte fehlgeschlagene Diktate erneut verarbeiten'}
            >
              🔄 Erneut versuchen{bulkRetryableCount > 0 ? ` (${bulkRetryableCount})` : ''}
            </button>
            <button
              className="btn btn-sm btn-outline"
              onClick={handleBulkArchive}
              disabled={bulkBusy || bulkArchiveableCount === 0}
              title={bulkArchiveableCount === 0
                ? 'Nur fertige Diktate können archiviert werden'
                : 'Ausgewählte Diktate archivieren'}
            >
              📦 Archivieren{bulkArchiveableCount > 0 ? ` (${bulkArchiveableCount})` : ''}
            </button>
            <button
              className="btn btn-sm btn-outline text-red-600"
              onClick={handleBulkDelete}
              disabled={bulkBusy}
              title="Ausgewählte Diktate vollständig löschen"
            >
              🗑️ Löschen ({bulkSelectedIds.size})
            </button>
            <button
              className="btn btn-sm btn-outline"
              onClick={clearBulkSelection}
              disabled={bulkBusy}
              title="Auswahl aufheben"
            >
              ✕ Auswahl aufheben
            </button>
            {bulkBusy && (
              <span className="flex items-center gap-2 text-sm text-blue-800 dark:text-blue-200">
                <Spinner size={14} /> Verarbeite...
              </span>
            )}
          </div>
        </div>
      )}

      {/* Dictation List */}
      {isSecretariat ? (
        /* Sekretariat: Tabellenansicht */
        <>
        <div className="card overflow-hidden flex-1 flex flex-col min-h-0">
          {/* Spalten-Konfiguration: ausblenden/verschieben; Klick sortiert im Header */}
          <div className="flex items-center justify-between gap-2 border-b border-gray-200 dark:border-gray-700 px-3 py-1.5">
            <span className="text-xs text-gray-500 dark:text-gray-400">
              Klick in einen Spaltennamen sortiert · Ziehen verschiebt die Spalte
            </span>
            <ColumnSettingsMenu
              columns={columnConfig.allColumns}
              state={columnConfig.state}
              onToggle={columnConfig.toggleHidden}
              onMove={columnConfig.moveBy}
              onReset={columnConfig.reset}
            />
          </div>
          <div className="flex-1 overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-gray-50 dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700">
                <tr>
                  <th className="w-10 px-2 py-2 text-center font-medium text-gray-600 dark:text-gray-400">
                    <input
                      type="checkbox"
                      className="h-4 w-4 cursor-pointer accent-blue-600"
                      checked={allVisibleSelected}
                      onChange={toggleSelectVisible}
                      title="Alle sichtbaren auswählen"
                      aria-label="Alle sichtbaren Diktate auswählen"
                    />
                  </th>
                  {columnConfig.columns.map(col => (
                    <ConfigurableTh
                      key={col.id}
                      column={col}
                      sortField={sortField}
                      sortDirection={sortDirection}
                      onSort={handleHeaderSort}
                      dragProps={columnConfig.dragHandlers.getProps(col.id)}
                      isDragging={columnConfig.dragHandlers.draggingId === col.id}
                      isOver={columnConfig.dragHandlers.overId === col.id}
                    />
                  ))}
                  <th className="px-3 py-2 text-center font-medium text-gray-600 dark:text-gray-400">Aktion</th>
                </tr>
                {/* Pro Spaltensuche: Suchfeld je Spalte unter der Kopfzeile */}
                <ColumnSearchRow<Dictation>
                  columnIds={columnConfig.columns.map(col => col.id)}
                  searchDefs={QUEUE_SEARCH_DEFS}
                  values={columnSearches}
                  onChange={(colId, value) =>
                    setColumnSearches(prev => ({ ...prev, [colId]: value }))
                  }
                  leadingCells={
                    <td className="px-2 py-1.5">
                      {Object.values(columnSearches).some(v => v.trim() !== '') && (
                        <button
                          className="btn btn-xs btn-ghost text-gray-500"
                          onClick={() => setColumnSearches({})}
                          title="Alle Suchbegriffe löschen"
                        >
                          ✕
                        </button>
                      )}
                    </td>
                  }
                  trailingCells={<td className="px-3 py-1.5" />}
                  ariaLabel="Diktat-Warteschlange durchsuchen"
                />
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {filteredAndSortedDictations.length === 0 && (
                  <tr>
                    <td
                      colSpan={columnConfig.columns.length + 2}
                      className="px-3 py-8 text-center text-gray-500"
                    >
                      Keine Diktate in der Warteschlange
                    </td>
                  </tr>
                )}
                {filteredAndSortedDictations.map((d) => (
                  (() => {
                    const isSelected = selectedId === d.id;
                    const isLastOpened = !isSelected && lastOpenedDictationId === d.id;
                    return (
                  <tr 
                    key={d.id}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-blue-50 dark:bg-blue-900/20'
                        : isLastOpened
                          ? 'bg-amber-50 dark:bg-amber-900/20 ring-1 ring-inset ring-amber-200 dark:ring-amber-800'
                          : 'hover:bg-gray-50 dark:hover:bg-gray-800/50'
                    }`}
                    onClick={() => {
                      rememberLastOpenedDictation(d.id);
                      setSelectedId(d.id);
                      if (d.status === 'completed') {
                        setIsFullscreen(true);
                      }
                    }}
                  >
                    <td className="px-2 py-2 text-center" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        className="h-4 w-4 cursor-pointer accent-blue-600"
                        checked={bulkSelectedIds.has(d.id)}
                        onChange={() => toggleBulkSelection(d.id)}
                        aria-label={`Diktat ${d.order_number} auswählen`}
                      />
                    </td>
                    {columnConfig.columns.map(col => queueCellRenderers[col.id]?.(d))}
                    <td className="px-3 py-2 text-center" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-center gap-1">
                        {d.status === 'completed' && (
                          <button
                            className={`btn btn-xs ${copyFeedback === d.id ? 'btn-success' : 'btn-outline'}`}
                            onClick={() => handleCopyFromList(d)}
                            title="Text kopieren"
                          >
                            {copyFeedback === d.id ? '✓' : '📋'}
                          </button>
                        )}
                        {d.status === 'completed' && (
                          <button
                            className="btn btn-xs btn-outline"
                            onClick={async () => {
                              const confirmed = window.confirm(
                                `Diktat #${d.id} (${d.order_number}) erneut transkribieren?\n\nAlle Korrekturprotokolle werden gelöscht und das Audio wird erneut verarbeitet.`
                              );
                              if (!confirmed) return;
                              try {
                                const res = await fetchWithDbToken('/api/offline-dictations/retranscribe', {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ dictationId: d.id }),
                                });
                                if (res.ok) {
                                  loadDictations();
                                } else {
                                  const err = await res.json();
                                  alert(err.error || 'Fehler');
                                }
                              } catch (err: any) {
                                alert(err.message);
                              }
                            }}
                            title="Erneut transkribieren (löscht alle Protokolle und verarbeitet Audio neu)"
                          >
                            🔄🎤
                          </button>
                        )}
                        {d.status === 'completed' && d.change_score !== undefined && (
                          <ChangeIndicatorDot score={d.change_score} />
                        )}
                        {d.status === 'error' && (
                          <button
                            className="btn btn-xs btn-outline"
                            onClick={() => handleRetry(d.id)}
                            title="Erneut versuchen"
                          >
                            🔄
                          </button>
                        )}
                        {d.status === 'error' && (
                          <button
                            className="btn btn-xs btn-outline text-red-600"
                            onClick={() => handleDelete(d.id)}
                            title="Fehlgeschlagenes Diktat löschen"
                          >
                            🗑️
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                    );
                  })()
                ))}
              </tbody>
            </table>
          </div>
          
          {/* Anzahl angezeigt */}
          <div className="px-4 py-2 bg-gray-50 dark:bg-gray-800 border-t border-gray-200 dark:border-gray-700 text-sm text-gray-600 dark:text-gray-400">
            {filteredAndSortedDictations.length} von {dictations.length} Diktat(en)
          </div>
        </div>

        {/* Detail View für Sekretariat - Vollständige Ansicht wie normale User */}
        {selectedDictation && isFullscreen && (
          <div className="fixed inset-4 z-50 card overflow-hidden">
            {/* Fullscreen backdrop */}
            <div 
              className="fixed inset-0 bg-black/50 -z-10" 
              onClick={() => { setIsFullscreen(false); }}
            />
            <div className="card-body flex h-full min-h-0 flex-col gap-4">
              {/* Sticky Header-Bereich: Patienteninfo, caseid, Audio-Player */}
              <div className="sticky top-0 z-20 bg-white dark:bg-gray-900 pb-4 -mx-6 px-6">
              {selectedDictation.status === 'completed' && (
                <div className="shrink-0 bg-gray-100 dark:bg-gray-800 rounded-lg p-3">
                  <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400 mb-2">
                    <span>🎵 Audio-Wiedergabe</span>
                    {audioLoading && <Spinner size={14} />}
                    {audioError && <span className="text-orange-500">{audioError}</span>}
                  </div>
                  
                  {audioUrl && (
                    <>
                      <audio
                        ref={audioRef}
                        src={audioUrl}
                        onTimeUpdate={(e) => setAudioCurrentTime(e.currentTarget.currentTime)}
                        onLoadedMetadata={(e) => {
                          setAudioDuration(e.currentTarget.duration);
                          e.currentTarget.playbackRate = playbackSpeed;
                        }}
                        onEnded={() => setIsPlaying(false)}
                        onPlay={() => setIsPlaying(true)}
                        onPause={() => setIsPlaying(false)}
                      />
                      
                      <div className="flex items-center gap-2 flex-wrap">
                        <button className="btn btn-sm btn-outline" onClick={seekToStart} title="Zum Anfang">⏮️</button>
                        <button className="btn btn-sm btn-outline" onClick={() => seekRelative(-10)} title="10s zurück">⏪ 10</button>
                        <button className="btn btn-sm btn-primary" onClick={togglePlayPause} title={isPlaying ? 'Pause' : 'Abspielen'}>
                          {isPlaying ? '⏸️' : '▶️'}
                        </button>
                        <button className="btn btn-sm btn-outline" onClick={() => seekRelative(10)} title="10s vorwärts">10 ⏩</button>
                        <span className="text-sm font-mono text-gray-600 dark:text-gray-400 ml-2">
                          {formatTime(audioCurrentTime)} / {formatTime(audioDuration)}
                        </span>
                        
                        <input
                          type="range"
                          min="0"
                          max={audioDuration || 100}
                          value={audioCurrentTime}
                          onChange={(e) => {
                            if (audioRef.current) {
                              audioRef.current.currentTime = parseFloat(e.target.value);
                            }
                          }}
                          className="flex-1 h-2 rounded-lg appearance-none cursor-pointer bg-gray-300 dark:bg-gray-600"
                        />
                        
                        <button className="btn btn-sm btn-outline ml-2" onClick={downloadAudio} title="Audio herunterladen">⬇️</button>
                        
                        <select
                          value={playbackSpeed}
                          onChange={(e) => changePlaybackSpeed(parseFloat(e.target.value))}
                          className="select select-sm select-bordered text-xs w-20"
                          title="Wiedergabegeschwindigkeit"
                        >
                          {SPEED_OPTIONS.map(speed => (
                            <option key={speed} value={speed}>{speed === 1 ? '1x' : `${speed}x`}</option>
                          ))}
                        </select>
                      </div>
                    </>
                  )}
                  
                  {!audioUrl && !audioLoading && !audioError && (
                    <button className="btn btn-sm btn-outline" onClick={() => loadAudio(selectedDictation.id)}>
                      🔄 Audio laden
                    </button>
                  )}
                  
                  {audioUrl && (
                    <div className="mt-2 pt-2 border-t border-gray-200 dark:border-gray-700 flex items-center gap-2 flex-wrap">
                      {parsedSegments.length > 0 ? (
                        <>
                          <button
                            className={`btn btn-sm ${showMitlesen ? 'btn-primary' : 'btn-outline'}`}
                            onClick={() => setShowMitlesen(!showMitlesen)}
                            title="Originaltext mit Wortmarkierung beim Abspielen"
                          >
                            {showMitlesen ? '📖 Mitlesen aus' : '📖 Mitlesen an'}
                          </button>
                          {showMitlesen && (
                            <>
                              <button
                                className={`btn btn-sm ${autoScrollMitlesen ? 'btn-secondary' : 'btn-outline'}`}
                                onClick={() => setAutoScrollMitlesen(!autoScrollMitlesen)}
                                title="Automatisch zum aktuellen Wort scrollen"
                              >
                                {autoScrollMitlesen ? '📍 Auto-Scroll aus' : '📍 Auto-Scroll an'}
                              </button>
                              <button
                                className={`btn btn-sm ${anchorRawTranscript ? 'btn-secondary' : 'btn-outline'}`}
                                onClick={() => setAnchorRawTranscript(!anchorRawTranscript)}
                                title="Verankert das Originaltranskript direkt unter der Audioleiste"
                              >
                                {anchorRawTranscript ? '📌 Verankerung aus' : '📌 Verankern'}
                              </button>
                            </>
                          )}
                        </>
                      ) : (
                        <span className="text-xs text-gray-400">
                          ℹ️ Mitlesen nicht verfügbar (keine Wort-Zeitstempel)
                        </span>
                      )}
                    </div>
                  )}
                  {audioUrl && showMitlesen && anchorRawTranscript && parsedSegments.length > 0 && (
                    <div className="mt-3 border-t border-gray-200 pt-3 dark:border-gray-700">
                      {renderOriginalTranscriptPanel('compact')}
                    </div>
                  )}
                </div>
              )}
              {/* Patienteninfo + Schließen-Button (sticky) */}
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="font-medium text-lg">{getCaseIdFromOrderNumber(selectedDictation.order_number)}</h3>
                  <div className="flex items-center gap-2 mt-1">
                    <PriorityBadge priority={selectedDictation.priority} />
                    <StatusBadge status={selectedDictation.status} />
                    <span className="px-2 py-0.5 rounded-full text-xs bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200">
                      👤 {selectedDictation.username}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    className="text-gray-400 hover:text-gray-600 text-xl"
                    onClick={() => { setSelectedId(null); setIsFullscreen(false); }}
                  >
                    ✕
                  </button>
                </div>
              </div>
              </div>
              {/* Ende sticky Header-Bereich */}
              
              {/* Scrollbarer Inhalt: Details, Text, etc. */}
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
              {/* Loading indicator for details */}
              {detailsLoading && (
                <div className="flex items-center justify-center py-4">
                  <Spinner size={20} />
                  <span className="ml-2 text-sm text-gray-500">Lade Details...</span>
                </div>
              )}

              {/* Metadata */}
              <div className="text-sm text-gray-600 dark:text-gray-400 grid grid-cols-2 gap-x-4 gap-y-1">
                <p><strong>Erstellt:</strong> {formatDate(selectedDictation.created_at)}</p>
                {selectedDictation.completed_at && (
                  <p><strong>Fertig:</strong> {formatDate(selectedDictation.completed_at)}</p>
                )}
                <p><strong>Dauer:</strong> {formatDuration(selectedDictation.audio_duration_seconds)}</p>
                <p><strong>Typ:</strong> {selectedDictation.mode === 'befund' ? 'Befund' : 'Arztbrief'}</p>
                {selectedDictation.patient_name && (
                  <p><strong>Patient:</strong> {selectedDictation.patient_name}</p>
                )}
                {selectedDictation.patient_dob && (
                  <p><strong>Geb.:</strong> {new Date(selectedDictation.patient_dob).toLocaleDateString('de-DE')}</p>
                )}
                {selectedDictation.fachabteilung && (
                  <p><strong>Fachabteilung:</strong> {selectedDictation.fachabteilung}</p>
                )}
                {selectedDictation.termin && (
                  <p><strong>Termin:</strong> {new Date(selectedDictation.termin).toLocaleString('de-DE')}</p>
                )}
                {selectedDictation.berechtigte && (
                  <p><strong>Berechtigte:</strong> {(() => {
                    try {
                      const list = JSON.parse(selectedDictation.berechtigte);
                      return Array.isArray(list) ? list.join(', ') : selectedDictation.berechtigte;
                    } catch {
                      return selectedDictation.berechtigte;
                    }
                  })()}</p>
                )}
                {selectedDictation.bemerkung && (
                  <p className="col-span-2"><strong>Bemerkung:</strong> {selectedDictation.bemerkung}</p>
                )}
              </div>

              {/* Error message */}
              {selectedDictation.status === 'error' && selectedDictation.error_message && (
                <div className="alert alert-error text-sm">
                  {selectedDictation.error_message}
                </div>
              )}

              {/* Processing indicator */}
              {selectedDictation.status === 'processing' && (
                <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400">
                  <Spinner size={16} />
                  <span>Wird verarbeitet...</span>
                </div>
              )}

              {/* Completed content with full editing capabilities */}
              {selectedDictation.status === 'completed' && (
                <div className="space-y-2">
                  {selectedDictation.change_score !== undefined && (
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-gray-600 dark:text-gray-400">Änderungsscore:</span>
                      <ChangeIndicatorDot score={selectedDictation.change_score} />
                    </div>
                  )}
                  
                  {/* Mitlesen Panel - einklappbar */}
                  {showMitlesen && parsedSegments.length > 0 && !anchorRawTranscript && renderOriginalTranscriptPanel('compact')}
                  
                  {/* View Toggle - nur Diff-Button als Toggle */}
                  <div className="flex items-center gap-2">
                    <button
                      className={`btn btn-xs ${showDiffView ? 'btn-primary' : 'btn-outline'}`}
                      onClick={() => setShowDiffView(!showDiffView)}
                      title="Zeigt Unterschiede zwischen Original und KI-Korrektur"
                    >
                      🔍 {showDiffView ? 'Diff aus' : 'Diff-Ansicht'}
                    </button>
                  </div>
                  
                  {/* Text Content - using same EditableTextWithMitlesen as normal user view */}
                  {isLockedByOther && (
                    <div className="mb-2 rounded-lg border border-orange-300 bg-orange-50 px-3 py-2 text-sm text-orange-800 dark:border-orange-700 dark:bg-orange-900/30 dark:text-orange-200">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span>✏️ Wird gerade von <strong>{editingLockedBy}</strong> bearbeitet – schreibgeschützt.</span>
                        {isSecretariat && (
                          <button
                            className="btn btn-sm btn-outline"
                            onClick={() => forceReleaseAndClaim(selectedDictation.id)}
                            title="Fremde Sperre aufheben und selbst bearbeiten"
                          >
                            Sperre aufheben
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  {editingLockLost && !isLockedByOther && (
                    <div className="mb-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-700 dark:bg-red-900/30 dark:text-red-200">
                      ⚠️ Deine Bearbeitungssperre wurde aufgehoben. Änderungen können nicht mehr gespeichert werden.
                    </div>
                  )}
                  <EditableTextWithMitlesen
                    key={selectedDictation.id}
                    text={editedTexts.corrected_text}
                    originalText={formattedRawText}
                    savedText={savedText}
                    dictionaryTargetUsername={selectedDictation.username}
                    originalSegments={parsedSegments}
                    audioCurrentTime={audioCurrentTime}
                    audioRef={audioRef}
                    showMitlesen={showMitlesen}
                    showDiff={showDiffView}
                    onChange={(newText) => {
                      setEditedTexts(prev => ({ ...prev, corrected_text: newText }));
                      setHasUnsavedChanges(true);
                    }}
                    disabled={isLockedByOther}
                    className="min-h-[60vh]"
                  />
                </div>
              )}

              {/* Revert/Re-Correct Buttons - Sekretariat Fullscreen */}
              {selectedDictation.status === 'completed' && (
                <div className="flex gap-2 flex-wrap">
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={handleReCorrect}
                    disabled={isReCorrecting}
                    title="Komplette LLM-Korrektur erneut durchführen (Double Precision + finale Korrektur)"
                  >
                    {isReCorrecting ? (
                      <>
                        <Spinner size={12} className="mr-1" />
                        Korrigiere...
                      </>
                    ) : (
                      '🔄 Komplett neu korrigieren'
                    )}
                  </button>
                  <button
                    className="btn btn-sm btn-warning"
                    onClick={handleReTranscribe}
                    disabled={isReTranscribing}
                    title="Erneut transkribieren – löscht alle Protokolle und verarbeitet das Audio neu (Transkription + Korrektur)"
                  >
                    {isReTranscribing ? (
                      <>
                        <Spinner size={12} className="mr-1" />
                        Transkribiere...
                      </>
                    ) : (
                      '🔄🎤 Erneut transkribieren'
                    )}
                  </button>
                </div>
              )}

              </div>

              {/* Actions */}
              <div className="flex gap-2 pt-2 border-t flex-wrap">
                {selectedDictation.status === 'completed' && (
                  <>
                    <button
                      className={`btn btn-sm flex-1 ${copyFeedback === selectedDictation.id ? 'btn-success' : 'btn-primary'}`}
                      onClick={() => handleCopy(getCombinedTextEdited(), selectedDictation.id)}
                    >
                      {copyFeedback === selectedDictation.id ? '✓ Kopiert!' : '📋 In Zwischenablage'}
                    </button>
                    {hasUnsavedChanges && !isLockedByOther && (
                      <button className="btn btn-sm btn-warning" onClick={handleSave} title="Änderungen speichern">
                        💾 Speichern
                      </button>
                    )}
                    <button className="btn btn-sm btn-outline" onClick={() => setShowCorrectionLog(true)} title="Korrekturprotokoll anzeigen">
                      📋 Protokoll
                    </button>
                    <button className="btn btn-sm btn-outline" onClick={() => handleArchive(selectedDictation.id)} title="Diktat archivieren">
                      📦 Archivieren
                    </button>
                    <button className="btn btn-sm btn-outline" onClick={() => handleDelete(selectedDictation.id, true)} title="Audio löschen, Text behalten">
                      🎵✕
                    </button>
                    <button
                      className="btn btn-sm btn-outline"
                      onClick={() => showDictForm ? setShowDictForm(false) : handleOpenDictForm()}
                      title={`Wort zu ${selectedDictation.username}s Wörterbuch hinzufügen (Text markieren!)`}
                    >
                      📖+
                    </button>
                  </>
                )}
                {selectedDictation.status === 'error' && (
                  <button className="btn btn-sm btn-outline" onClick={() => handleRetry(selectedDictation.id)}>
                    🔄 Erneut versuchen
                  </button>
                )}
                <button className="btn btn-sm btn-outline text-red-600" onClick={() => handleDelete(selectedDictation.id)}>
                  🗑️ Löschen
                </button>
              </div>
              
              {/* Dictionary Entry Form */}
              {showDictForm && selectedDictation.status === 'completed' && (
                <div className="mt-3 p-3 bg-purple-50 dark:bg-purple-900/20 rounded-lg border border-purple-200 dark:border-purple-800">
                  <h4 className="text-sm font-medium mb-2">
                    📖 Wörterbuch-Eintrag für <span className="text-purple-600 dark:text-purple-400">{selectedDictation.username}</span>
                  </h4>
                  <div className="space-y-2">
                    <input
                      type="text"
                      className="input w-full text-sm"
                      placeholder="Falsches Wort (wie diktiert)"
                      value={dictWrong}
                      onChange={(e) => setDictWrong(e.target.value)}
                    />
                    <input
                      type="text"
                      className="input w-full text-sm"
                      placeholder="Korrektes Wort"
                      value={dictCorrect}
                      onChange={(e) => setDictCorrect(e.target.value)}
                    />
                    <div className="flex gap-2">
                      <button className="btn btn-sm btn-primary flex-1" onClick={() => handleAddToDictionary(selectedDictation.username)}>
                        ✓ Hinzufügen
                      </button>
                      <button
                        className="btn btn-sm btn-outline"
                        onClick={() => { setShowDictForm(false); setDictWrong(''); setDictCorrect(''); setDictFeedback(null); setDictWarning(null); }}
                      >
                        ✕
                      </button>
                    </div>
                    {dictFeedback && (
                      <div className={`text-xs p-2 rounded ${
                        dictFeedback.type === 'success' 
                          ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200'
                          : 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200'
                      }`}>
                        {dictFeedback.message}
                      </div>
                    )}
                    {dictWarning && (
                      <div className="text-xs p-2 rounded bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-700">
                        <span className="font-medium">⚠️ </span>{dictWarning}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
        </>
      ) : (
        /* Normale Benutzer: Kartenansicht */
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* List */}
          <div className="space-y-2">
            <div className="flex items-center gap-2 px-1 py-1 text-sm text-gray-600 dark:text-gray-400">
              <input
                type="checkbox"
                className="h-4 w-4 cursor-pointer accent-blue-600"
                checked={allVisibleSelected}
                onChange={toggleSelectVisible}
                aria-label="Alle sichtbaren Diktate auswählen"
              />
              <span>Alle auswählen ({filteredAndSortedDictations.length})</span>
            </div>
            {filteredAndSortedDictations.map((d) => (
              (() => {
                const isSelected = selectedId === d.id;
                const isLastOpened = !isSelected && lastOpenedDictationId === d.id;
                return (
              <div
                key={d.id}
                className={`card cursor-pointer transition-all ${
                  isSelected
                    ? 'ring-2 ring-blue-500'
                    : isLastOpened
                      ? 'ring-2 ring-amber-400 bg-amber-50/70 dark:bg-amber-900/10'
                      : 'hover:bg-gray-50 dark:hover:bg-gray-800/50'
                }`}
                onClick={() => {
                  rememberLastOpenedDictation(d.id);
                  setSelectedId(d.id);
                  // Bei fertigen Diktaten direkt Vollbild öffnen
                  if (d.status === 'completed') {
                    setIsFullscreen(true);
                  }
                }}
              >
                <div className="card-body py-3">
                  <div className="flex items-start justify-between gap-2">
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4 flex-shrink-0 cursor-pointer accent-blue-600"
                      checked={bulkSelectedIds.has(d.id)}
                      onChange={() => toggleBulkSelection(d.id)}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={`Diktat ${d.order_number} auswählen`}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium">{d.order_number}</span>
                        <PriorityBadge priority={d.priority} />
                        <StatusBadge status={d.status} />
                        {viewMode === 'all' && (
                          <span className="px-2 py-0.5 rounded-full text-xs bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200">
                            👤 {d.username}
                          </span>
                        )}
                      </div>
                      <div className="text-sm text-gray-500 mt-1 flex items-center gap-2 flex-wrap">
                        <span>{formatDate(d.created_at)}</span>
                        <span>·</span>
                        <span>{formatDuration(d.audio_duration_seconds)}</span>
                        <span>·</span>
                        <span>{d.mode === 'befund' ? 'Befund' : 'Arztbrief'}</span>
                        {d.patient_name && (
                          <>
                            <span>·</span>
                            <span className="truncate max-w-32">{d.patient_name}</span>
                          </>
                        )}
                        {d.fachabteilung && (
                          <>
                            <span>·</span>
                            <span className="text-blue-600 dark:text-blue-400">{d.fachabteilung}</span>
                          </>
                        )}
                        {d.termin && (
                          <>
                            <span>·</span>
                            <span className="text-orange-600 dark:text-orange-400">📅 {new Date(d.termin).toLocaleDateString('de-DE')}</span>
                          </>
                        )}
                        {d.status === 'completed' && d.change_score !== undefined && (
                          <>
                            <span>·</span>
                            <ChangeIndicatorDot score={d.change_score} />
                          </>
                        )}
                      </div>
                      {d.bemerkung && (
                        <div className="text-xs text-gray-400 mt-1 truncate" title={d.bemerkung}>
                          💬 {d.bemerkung}
                        </div>
                      )}
                    </div>
                    
                    {d.status === 'completed' && (
                      <button
                        className={`btn btn-sm ${copyFeedback === d.id ? 'btn-success' : 'btn-outline'}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCopyFromList(d);
                        }}
                        title="Text kopieren"
                      >
                        {copyFeedback === d.id ? '✓' : '📋'}
                      </button>
                    )}
                    
                    {d.status === 'error' && (
                      <button
                        className="btn btn-sm btn-outline"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRetry(d.id);
                        }}
                      >
                        🔄
                      </button>
                    )}
                    
                    {d.status === 'error' && (
                      <button
                        className="btn btn-sm btn-outline text-red-600"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDelete(d.id);
                        }}
                        title="Löschen"
                      >
                        🗑️
                      </button>
                    )}
                  </div>
                </div>
              </div>
                );
              })()
            ))}
          </div>

          {/* Detail View */}
          {selectedDictation && (
            <div className={`card ${
              isFullscreen 
                ? 'fixed inset-4 z-50 overflow-hidden' 
                : 'sticky top-20'
            }`}>
              {/* Fullscreen backdrop */}
              {isFullscreen && (
                <div 
                  className="fixed inset-0 bg-black/50 -z-10" 
                  onClick={() => setIsFullscreen(false)}
                />
              )}
              <div className={`card-body ${isFullscreen ? 'flex h-full min-h-0 flex-col gap-4' : 'space-y-4'}`}>
                {isFullscreen && selectedDictation.status === 'completed' && (
                  <div className="shrink-0 bg-gray-100 dark:bg-gray-800 rounded-lg p-3">
                    <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400 mb-2">
                      <span>🎵 Audio-Wiedergabe</span>
                      {audioLoading && <Spinner size={14} />}
                      {audioError && <span className="text-orange-500">{audioError}</span>}
                    </div>
                    
                    {audioUrl && (
                      <>
                        <audio
                          ref={audioRef}
                          src={audioUrl}
                          onTimeUpdate={(e) => setAudioCurrentTime(e.currentTarget.currentTime)}
                          onLoadedMetadata={(e) => {
                            setAudioDuration(e.currentTarget.duration);
                            e.currentTarget.playbackRate = playbackSpeed;
                          }}
                          onEnded={() => setIsPlaying(false)}
                          onPlay={() => setIsPlaying(true)}
                          onPause={() => setIsPlaying(false)}
                        />
                        
                        <div className="flex items-center gap-2">
                          <button
                            className="btn btn-sm btn-outline"
                            onClick={seekToStart}
                            title="Zum Anfang"
                          >
                            ⏮️
                          </button>
                          <button
                            className="btn btn-sm btn-outline"
                            onClick={() => seekRelative(-10)}
                            title="10s zurück"
                          >
                            ⏪ 10
                          </button>
                          <button
                            className="btn btn-sm btn-primary"
                            onClick={togglePlayPause}
                            title={isPlaying ? 'Pause' : 'Abspielen'}
                          >
                            {isPlaying ? '⏸️' : '▶️'}
                          </button>
                          <button
                            className="btn btn-sm btn-outline"
                            onClick={() => seekRelative(10)}
                            title="10s vorwärts"
                          >
                            10 ⏩
                          </button>
                          <span className="text-sm font-mono text-gray-600 dark:text-gray-400 ml-2">
                            {formatTime(audioCurrentTime)} / {formatTime(audioDuration)}
                          </span>
                          <input
                            type="range"
                            min="0"
                            max={audioDuration || 100}
                            value={audioCurrentTime}
                            onChange={(e) => {
                              if (audioRef.current) {
                                audioRef.current.currentTime = parseFloat(e.target.value);
                              }
                            }}
                            className="flex-1 h-2 rounded-lg appearance-none cursor-pointer bg-gray-300 dark:bg-gray-600"
                          />
                          <button
                            className="btn btn-sm btn-outline ml-2"
                            onClick={downloadAudio}
                            title="Audio herunterladen"
                          >
                            ⬇️
                          </button>
                          <div className="flex items-center gap-1 ml-2">
                            <span className="text-xs text-gray-500 dark:text-gray-400">🏃</span>
                            <select
                              value={playbackSpeed}
                              onChange={(e) => changePlaybackSpeed(parseFloat(e.target.value))}
                              className="select select-sm select-bordered text-xs w-20"
                              title="Wiedergabegeschwindigkeit"
                            >
                              {SPEED_OPTIONS.map(speed => (
                                <option key={speed} value={speed}>
                                  {speed === 1 ? '1x' : `${speed}x`}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      </>
                    )}
                    
                    {!audioUrl && !audioLoading && !audioError && (
                      <button
                        className="btn btn-sm btn-outline"
                        onClick={() => loadAudio(selectedDictation.id)}
                      >
                        🔄 Audio laden
                      </button>
                    )}
                    
                    {audioUrl && (
                      <div className="mt-2 pt-2 border-t border-gray-200 dark:border-gray-700 flex items-center gap-2 flex-wrap">
                        {parsedSegments.length > 0 ? (
                          <>
                            <button
                              className={`btn btn-sm ${showMitlesen ? 'btn-primary' : 'btn-outline'}`}
                              onClick={() => setShowMitlesen(!showMitlesen)}
                              title="Zeigt die originale Transkription mit Wort-Highlighting während der Wiedergabe"
                            >
                              {showMitlesen ? '📖 Mitlesen aus' : '📖 Mitlesen an'}
                            </button>
                            {showMitlesen && (
                              <>
                                <button
                                  className={`btn btn-sm ${autoScrollMitlesen ? 'btn-secondary' : 'btn-outline'}`}
                                  onClick={() => setAutoScrollMitlesen(!autoScrollMitlesen)}
                                  title="Automatisch zum aktuellen Wort scrollen"
                                >
                                  {autoScrollMitlesen ? '📍 Auto-Scroll aus' : '📍 Auto-Scroll an'}
                                </button>
                                <button
                                  className={`btn btn-sm ${anchorRawTranscript ? 'btn-secondary' : 'btn-outline'}`}
                                  onClick={() => setAnchorRawTranscript(!anchorRawTranscript)}
                                  title="Verankert das Originaltranskript direkt unter der Audioleiste"
                                >
                                  {anchorRawTranscript ? '📌 Verankerung aus' : '📌 Verankern'}
                                </button>
                                <span className="text-xs text-gray-500">
                                  Original + korrigierter Text synchron
                                </span>
                              </>
                            )}
                          </>
                        ) : (
                          <span className="text-xs text-gray-400">
                            📖 Mitlesen nicht verfügbar (Diktat wurde vor dem Update erstellt)
                          </span>
                        )}
                      </div>
                    )}
                    {audioUrl && showMitlesen && anchorRawTranscript && parsedSegments.length > 0 && (
                      <div className="mt-3 border-t border-gray-200 pt-3 dark:border-gray-700">
                        {renderOriginalTranscriptPanel('default')}
                      </div>
                    )}
                  </div>
                )}
                <div className={isFullscreen ? 'min-h-0 flex-1 space-y-4 overflow-y-auto pr-1' : 'space-y-4'}>
                {/* Loading indicator for details */}
                {detailsLoading && (
                  <div className="flex items-center justify-center py-4">
                    <Spinner size={20} />
                    <span className="ml-2 text-sm text-gray-500">Lade Details...</span>
                  </div>
                )}
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="font-medium text-lg">{getCaseIdFromOrderNumber(selectedDictation.order_number)}</h3>
                    <div className="flex items-center gap-2 mt-1">
                      <PriorityBadge priority={selectedDictation.priority} />
                      <StatusBadge status={selectedDictation.status} />
                      {viewMode === 'all' && (
                        <span className="px-2 py-0.5 rounded-full text-xs bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200">
                          👤 {selectedDictation.username}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    className="text-gray-400 hover:text-gray-600"
                    onClick={() => setSelectedId(null)}
                  >
                    ✕
                  </button>
                </div>

                {/* Metadata */}
                <div className="text-sm text-gray-600 dark:text-gray-400 space-y-1">
                  <p><strong>Erstellt:</strong> {formatDate(selectedDictation.created_at)}</p>
                  {selectedDictation.completed_at && (
                    <p><strong>Fertig:</strong> {formatDate(selectedDictation.completed_at)}</p>
                  )}
                  <p><strong>Dauer:</strong> {formatDuration(selectedDictation.audio_duration_seconds)}</p>
                  <p><strong>Typ:</strong> {selectedDictation.mode === 'befund' ? 'Befund' : 'Arztbrief'}</p>
                  {selectedDictation.patient_name && (
                    <p><strong>Patient:</strong> {selectedDictation.patient_name}</p>
                  )}
                  {selectedDictation.patient_dob && (
                    <p><strong>Geb.:</strong> {new Date(selectedDictation.patient_dob).toLocaleDateString('de-DE')}</p>
                  )}
                  {selectedDictation.fachabteilung && (
                    <p><strong>Fachabteilung:</strong> {selectedDictation.fachabteilung}</p>
                  )}
                  {selectedDictation.termin && (
                    <p><strong>Termin:</strong> {new Date(selectedDictation.termin).toLocaleString('de-DE')}</p>
                  )}
                  {selectedDictation.berechtigte && (
                    <p><strong>Berechtigte:</strong> {(() => {
                      try {
                        const list = JSON.parse(selectedDictation.berechtigte);
                        return Array.isArray(list) ? list.join(', ') : selectedDictation.berechtigte;
                      } catch {
                        return selectedDictation.berechtigte;
                      }
                    })()}</p>
                  )}
                  {selectedDictation.bemerkung && (
                    <p><strong>Bemerkung:</strong> {selectedDictation.bemerkung}</p>
                  )}
                </div>

                {/* Error message */}
                {selectedDictation.status === 'error' && selectedDictation.error_message && (
                  <div className="alert alert-error text-sm">
                    {selectedDictation.error_message}
                  </div>
                )}

                {/* Mitlesen Panel - Word-level highlighting of original transcription */}
                {isFullscreen && showMitlesen && parsedSegments.length > 0 && !anchorRawTranscript && (
                  <div className="space-y-3">
                    {renderOriginalTranscriptPanel('default')}
                  </div>
                )}

                {/* Change score warning banner */}
                {selectedDictation.status === 'completed' && !isReverted && (
                  <ChangeWarningBanner score={selectedDictation.change_score} />
                )}

                {/* Results - always Arztbrief mode */}
                {selectedDictation.status === 'completed' && (
                  <div className="space-y-3">
                    {/* Header with labels and buttons */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <label className="text-xs font-medium text-gray-500">
                          {isReverted ? 'Reine Transkription (vor Korrektur)' : 'Korrigiertes Ergebnis'}
                        </label>
                        {!isReverted && selectedDictation.change_score !== undefined && (
                          <ChangeIndicator score={selectedDictation.change_score} size="sm" />
                        )}
                        {/* Diff View Toggle */}
                        {!isReverted && formattedRawText && (
                          <button
                            className={`btn btn-xs ${showDiffView ? 'btn-primary' : 'btn-outline'}`}
                            onClick={() => setShowDiffView(!showDiffView)}
                            title="Zeigt Unterschiede farbig an (grün=KI-Änderung, blau=manuell)"
                          >
                            {showDiffView ? '🔍 Diff aus' : '🔍 Diff an'}
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {isReverted && (
                          <span className="text-xs text-orange-600 dark:text-orange-400">⚠️ Unkorrigiert</span>
                        )}
                        <button
                          className="btn btn-xs btn-ghost"
                          onClick={() => setIsFullscreen(!isFullscreen)}
                          title={isFullscreen ? 'Vollbild beenden (Esc)' : 'Vollbild anzeigen'}
                        >
                          {isFullscreen ? '🗗 Verkleinern' : '🗖 Vollbild'}
                        </button>
                      </div>
                    </div>
                    
                    {/* EditableTextWithMitlesen - single panel with Mitlesen, Diff, and editing */}
                    <div className="flex gap-2">
                      <div className="flex-1">
                        {isLockedByOther && (
                          <div className="mb-2 rounded-lg border border-orange-300 bg-orange-50 px-3 py-2 text-sm text-orange-800 dark:border-orange-700 dark:bg-orange-900/30 dark:text-orange-200">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span>✏️ Wird gerade von <strong>{editingLockedBy}</strong> bearbeitet – schreibgeschützt.</span>
                              {isSecretariat && (
                                <button
                                  className="btn btn-sm btn-outline"
                                  onClick={() => forceReleaseAndClaim(selectedDictation.id)}
                                  title="Fremde Sperre aufheben und selbst bearbeiten"
                                >
                                  Sperre aufheben
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                        {editingLockLost && !isLockedByOther && (
                          <div className="mb-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-700 dark:bg-red-900/30 dark:text-red-200">
                            ⚠️ Deine Bearbeitungssperre wurde aufgehoben. Änderungen können nicht mehr gespeichert werden.
                          </div>
                        )}
                        <EditableTextWithMitlesen
                          key={selectedDictation.id}
                          text={editedTexts.corrected_text}
                          originalText={formattedRawText}
                          savedText={savedText}
                          dictionaryTargetUsername={selectedDictation.username}
                          originalSegments={parsedSegments}
                          audioCurrentTime={audioCurrentTime}
                          audioRef={audioRef}
                          showMitlesen={showMitlesen}
                          showDiff={showDiffView}
                          onChange={(newText) => {
                            setEditedTexts(prev => ({ ...prev, corrected_text: newText }));
                            setHasUnsavedChanges(true);
                          }}
                          disabled={isLockedByOther}
                          className={`${isFullscreen ? 'min-h-[60vh]' : 'min-h-[200px]'} ${
                            isReverted 
                              ? 'bg-orange-50 dark:bg-orange-900/20 border-orange-200 dark:border-orange-800' 
                              : ''
                          }`}
                        />
                      </div>
                      
                      {/* Custom Action Buttons - right side */}
                      {isFullscreen && (
                        <div className="w-28 flex-shrink-0">
                          <div className="sticky top-4">
                            <CustomActionButtons
                              currentField="transcript"
                              getText={() => editedTexts.corrected_text}
                              onResult={(result) => {
                                setEditedTexts(prev => ({ ...prev, corrected_text: result }));
                                setHasUnsavedChanges(true);
                              }}
                              disabled={isReCorrecting}
                              onManageClick={() => setShowCustomActionsManager(true)}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                    
                    {/* Re-Correct Button */}
                    <div className="flex gap-2 flex-wrap">
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={handleReCorrect}
                        disabled={isReCorrecting}
                        title="Komplette LLM-Korrektur erneut durchführen (Double Precision + finale Korrektur)"
                      >
                        {isReCorrecting ? (
                          <>
                            <Spinner size={12} className="mr-1" />
                            Korrigiere...
                          </>
                        ) : (
                          '🔄 Komplett neu korrigieren'
                        )}
                      </button>
                      <button
                        className="btn btn-sm btn-warning"
                        onClick={handleReTranscribe}
                        disabled={isReTranscribing}
                        title="Erneut transkribieren – löscht alle Protokolle und verarbeitet das Audio neu (Transkription + Korrektur)"
                      >
                        {isReTranscribing ? (
                          <>
                            <Spinner size={12} className="mr-1" />
                            Transkribiere...
                          </>
                        ) : (
                          '🔄🎤 Erneut transkribieren'
                        )}
                      </button>
                    </div>
                    
                    {/* Diff legend when active */}
                    {showDiffView && !isReverted && (
                      <p className="text-xs text-gray-400 italic">
                        💡 Legende: <span className="text-green-600">grün</span> = KI-Korrektur, <span className="text-blue-600">blau</span> = manuelle Änderung, <span className="bg-yellow-200 text-gray-800 px-1 rounded">gelb</span> = aktuelles Wort (Mitlesen)
                      </p>
                    )}
                  </div>
                )}

                {/* Actions */}
                <div className="flex gap-2 pt-2 border-t flex-wrap">
                  {selectedDictation.status === 'completed' && (
                    <>
                      <button
                        className={`btn btn-sm flex-1 ${copyFeedback === selectedDictation.id ? 'btn-success' : 'btn-primary'}`}
                        onClick={() => handleCopy(getCombinedTextEdited(), selectedDictation.id)}
                      >
                        {copyFeedback === selectedDictation.id ? '✓ Kopiert!' : '📋 In Zwischenablage'}
                      </button>
                      {hasUnsavedChanges && !isLockedByOther && (
                        <button
                          className="btn btn-sm btn-warning"
                          onClick={handleSave}
                          title="Änderungen speichern"
                        >
                          💾 Speichern
                        </button>
                      )}
                      <button
                        className="btn btn-sm btn-outline"
                        onClick={() => setShowCorrectionLog(true)}
                        title="Korrekturprotokoll anzeigen"
                      >
                        📋 Protokoll
                      </button>
                      <button
                        className="btn btn-sm btn-outline"
                        onClick={() => handleArchive(selectedDictation.id)}
                        title="Diktat archivieren"
                      >
                        📦 Archivieren
                      </button>
                      {isSecretariat && (
                        <button
                          className="btn btn-sm btn-outline"
                          onClick={() => handleDelete(selectedDictation.id, true)}
                          title="Audio löschen, Text behalten"
                        >
                          🎵✕
                        </button>
                      )}
                      {/* Dictionary button: visible for secretariat (all dictations) or regular users (own dictations) */}
                      {(isSecretariat || selectedDictation.username === username) && (
                        <button
                          className="btn btn-sm btn-outline"
                          onClick={() => showDictForm ? setShowDictForm(false) : handleOpenDictForm()}
                          title={isSecretariat && selectedDictation.username !== username 
                            ? `Wort zu ${selectedDictation.username}s Wörterbuch hinzufügen (Text markieren!)`
                            : "Wort zu meinem Wörterbuch hinzufügen (Text markieren!)"
                          }
                        >
                          📖+
                        </button>
                      )}
                    </>
                  )}
                  
                  {selectedDictation.status === 'error' && (
                    <button
                      className="btn btn-sm btn-outline flex-1"
                      onClick={async () => {
                        try {
                          // Download with extract=true to get raw payload without WAV headers
                          const res = await fetchWithDbToken(`/api/offline-dictations?id=${selectedDictation.id}&audio=true&extract=true`);
                          if (!res.ok) {
                            alert('Audio nicht verfügbar');
                            return;
                          }
                          const blob = await res.blob();
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = `dictation_${selectedDictation.id}_${selectedDictation.order_number}_payload.bin`;
                          document.body.appendChild(a);
                          a.click();
                          document.body.removeChild(a);
                          URL.revokeObjectURL(url);
                        } catch (err) {
                          alert('Fehler beim Herunterladen');
                        }
                      }}
                    >
                      ⬇️ Payload herunterladen
                    </button>
                  )}
                  
                  <button
                    className="btn btn-sm btn-outline text-red-600"
                    onClick={() => handleDelete(selectedDictation.id)}
                  >
                    🗑️ Löschen
                  </button>
                </div>
                
                {/* Dictionary Entry Form (for secretariat or own dictations) */}
                {(isSecretariat || selectedDictation.username === username) && showDictForm && selectedDictation.status === 'completed' && (
                  <div className="mt-3 p-3 bg-purple-50 dark:bg-purple-900/20 rounded-lg border border-purple-200 dark:border-purple-800">
                    <h4 className="text-sm font-medium mb-2">
                      📖 Wörterbuch-Eintrag {isSecretariat && selectedDictation.username !== username 
                        ? <>für <span className="text-purple-600 dark:text-purple-400">{selectedDictation.username}</span></>
                        : <>(mein Wörterbuch)</>}
                    </h4>
                    <div className="space-y-2">
                      <input
                        type="text"
                        className="input w-full text-sm"
                        placeholder="Falsches Wort (wie diktiert)"
                        value={dictWrong}
                        onChange={(e) => setDictWrong(e.target.value)}
                      />
                      <input
                        type="text"
                        className="input w-full text-sm"
                        placeholder="Korrektes Wort"
                        value={dictCorrect}
                        onChange={(e) => setDictCorrect(e.target.value)}
                      />
                      <div className="flex gap-2">
                        <button
                          className="btn btn-sm btn-primary flex-1"
                          onClick={() => handleAddToDictionary(selectedDictation.username)}
                        >
                          ✓ Hinzufügen
                        </button>
                        <button
                          className="btn btn-sm btn-outline"
                          onClick={() => {
                            setShowDictForm(false);
                            setDictWrong('');
                            setDictCorrect('');
                            setDictFeedback(null);
                            setDictWarning(null);
                          }}
                        >
                          ✕
                        </button>
                      </div>
                      {dictFeedback && (
                        <div className={`text-xs p-2 rounded ${
                          dictFeedback.type === 'success' 
                            ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200'
                            : 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200'
                        }`}>
                          {dictFeedback.message}
                        </div>
                      )}
                      {dictWarning && (
                        <div className="text-xs p-2 rounded bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-700">
                          <span className="font-medium">⚠️ </span>{dictWarning}
                        </div>
                      )}
                    </div>
                  </div>
                )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
      </>
      )}
      
      {/* Custom Actions Manager Modal */}
      {showCustomActionsManager && (
        <CustomActionsManager onClose={() => setShowCustomActionsManager(false)} />
      )}
      
      {/* Correction Log Viewer Modal */}
      {showCorrectionLog && selectedId && (
        <CorrectionLogViewer
          dictationId={selectedId}
          onClose={() => setShowCorrectionLog(false)}
        />
      )}

      {/* Duplikat-Ansicht: gleiche Auftragsnummer, mehrere Diktate */}
      {showDuplicates && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={closeDuplicates}
        >
          <div
            className="card w-full max-w-5xl max-h-[90vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="card-body flex-1 min-h-0 flex flex-col gap-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-medium">🧹 Duplikate bereinigen</h3>
                  <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                    Diktate mit identischer Auftragsnummer. Pro Auftragsnummer bleibt der
                    fortgeschrittenste Datensatz (<em>Behalten</em>) stehen, alle anderen
                    können gelöscht werden.
                  </p>
                </div>
                <button
                  className="btn btn-sm btn-outline"
                  onClick={closeDuplicates}
                  disabled={duplicateBusy}
                  title="Schließen"
                >
                  ✕
                </button>
              </div>

              {duplicateError && <div className="alert alert-error">{duplicateError}</div>}

              <div className="flex-1 min-h-0 overflow-auto space-y-3">
                {duplicateLoading ? (
                  <div className="flex items-center justify-center py-8 text-gray-500">
                    <Spinner size={20} />
                    <span className="ml-2">Lade Duplikate...</span>
                  </div>
                ) : duplicateGroups.length === 0 ? (
                  <div className="py-8 text-center text-green-700 dark:text-green-300">
                    ✓ Keine Duplikate gefunden.
                  </div>
                ) : (
                  duplicateGroups.map((group) => (
                    <div
                      key={group.orderNumber}
                      className="border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden"
                    >
                      <div className="px-3 py-2 bg-gray-50 dark:bg-gray-800 flex items-center justify-between gap-2">
                        <span className="font-mono text-sm font-medium truncate" title={group.orderNumber}>
                          {group.orderNumber}
                        </span>
                        <span className="text-xs text-gray-600 dark:text-gray-400 whitespace-nowrap">
                          {group.count} Diktate
                        </span>
                      </div>
                      <div className="divide-y divide-gray-200 dark:divide-gray-700">
                        <div className="px-3 py-2 flex items-center gap-2 flex-wrap text-sm bg-green-50 dark:bg-green-900/20">
                          <span className="px-2 py-0.5 rounded-full text-xs bg-green-200 text-green-900 dark:bg-green-800 dark:text-green-100">
                            ✓ Behalten
                          </span>
                          <span className="text-gray-500">#{group.keeper.id}</span>
                          <StatusBadge status={group.keeper.status} />
                          <span className="text-gray-600 dark:text-gray-400">
                            {formatDate(group.keeper.created_at)}
                          </span>
                          <span className="truncate" title={group.keeper.patient_name}>
                            {group.keeper.patient_name || '-'}
                          </span>
                          {group.keeper.manually_edited && (
                            <span className="text-xs text-purple-700 dark:text-purple-300">✏️ manuell bearbeitet</span>
                          )}
                          {group.keeper.archived && (
                            <span className="text-xs text-gray-500">📦 archiviert</span>
                          )}
                        </div>
                        {group.duplicates.map((duplicate) => (
                          <label
                            key={duplicate.id}
                            className="px-3 py-2 flex items-center gap-2 flex-wrap text-sm cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/50"
                          >
                            <input
                              type="checkbox"
                              className="h-4 w-4 cursor-pointer accent-red-600"
                              checked={duplicateSelection.has(duplicate.id)}
                              onChange={() => toggleDuplicateSelection(duplicate.id)}
                              disabled={duplicateBusy}
                              aria-label={`Diktat ${duplicate.order_number} (#${duplicate.id}) löschen`}
                            />
                            <span className="px-2 py-0.5 rounded-full text-xs bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200">
                              Löschen
                            </span>
                            <span className="text-gray-500">#{duplicate.id}</span>
                            <StatusBadge status={duplicate.status} />
                            <span className="text-gray-600 dark:text-gray-400">
                              {formatDate(duplicate.created_at)}
                            </span>
                            <span className="truncate" title={duplicate.patient_name}>
                              {duplicate.patient_name || '-'}
                            </span>
                            {duplicate.manually_edited && (
                              <span className="text-xs text-purple-700 dark:text-purple-300">✏️ manuell bearbeitet</span>
                            )}
                            {duplicate.archived && (
                              <span className="text-xs text-gray-500">📦 archiviert</span>
                            )}
                          </label>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="flex items-center justify-between gap-3 flex-wrap border-t border-gray-200 dark:border-gray-700 pt-3">
                <span className="text-sm text-gray-600 dark:text-gray-400">
                  {duplicateGroups.length > 0
                    ? `${duplicateGroups.length} Auftragsnummer(n), ${duplicateGroups.reduce((sum, g) => sum + g.duplicates.length, 0)} Duplikat(e)`
                    : ''}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    className="btn btn-sm btn-outline"
                    onClick={loadDuplicates}
                    disabled={duplicateBusy || duplicateLoading}
                  >
                    🔄 Neu laden
                  </button>
                  <button
                    className="btn btn-sm btn-outline text-red-600"
                    onClick={handleDeleteSelectedDuplicates}
                    disabled={duplicateBusy || duplicateSelection.size === 0}
                    title="Ausgewählte Duplikate löschen"
                  >
                    🗑️ Auswahl löschen ({duplicateSelection.size})
                  </button>
                  {duplicateGroups.length > 0 && (
                    <button
                      className="btn btn-sm btn-outline text-red-600"
                      onClick={handleDeleteAllDuplicates}
                      disabled={duplicateBusy}
                      title="Alle Duplikate löschen – Keeper bleiben erhalten"
                    >
                      🧹 Alle Duplikate löschen
                    </button>
                  )}
                  {duplicateBusy && (
                    <span className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                      <Spinner size={14} /> Lösche...
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
