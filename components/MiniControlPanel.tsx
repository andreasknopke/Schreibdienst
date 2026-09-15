'use client';

import MicLevelMeter from '@/components/MicLevelMeter';
import { startWindowDrag } from '@/lib/desktopBridge';

/**
 * Kompakte Always-on-Top-Steueransicht (Mini-Modus) fuer die Tauri-Shell.
 * Zeigt die wichtigsten Live-Elemente: Aufnahme-Schalter, Mikrofon-Pegel und
 * den letzten transkribierten Absatz. Die Aufnahme-Logik liegt weiterhin in
 * page.tsx; diese Komponente ist reine An-/Bedienung.
 *
 * Das randlose Fenster hat keine Titelleiste – die obere Zone loest per
 * startWindowDrag() das Verschieben des Fensters aus.
 */
interface MiniControlPanelProps {
  recording: boolean;
  busy: boolean;
  audioLevel: number;
  transcript: string;
  onStart: () => void;
  onStop: () => void;
  onExpand: () => void;
}

function lastLine(text: string): string {
  const trimmed = text.trimEnd();
  const idx = trimmed.lastIndexOf('\n');
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

export default function MiniControlPanel({
  recording,
  busy,
  audioLevel,
  transcript,
  onStart,
  onStop,
  onExpand,
}: MiniControlPanelProps) {
  return (
    <div className="flex h-screen flex-col bg-white text-gray-900 dark:bg-gray-900 dark:text-gray-100 select-none">
      {/* Ziehzone (Pseudo-Titelleiste) */}
      <div
        className="flex h-7 items-center justify-between border-b border-gray-200 px-2 dark:border-gray-700"
        onMouseDown={() => {
          void startWindowDrag();
        }}
      >
        <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Schreibdienst</span>
        <button
          type="button"
          className="rounded px-1.5 text-[11px] bg-gray-200 text-gray-700 hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={onExpand}
          title="Zur Vollansicht wechseln"
        >
          Voll
        </button>
      </div>

      {/* Inhalt */}
      <div className="flex flex-1 items-center gap-3 px-3">
        <button
          type="button"
          onClick={recording ? onStop : onStart}
          disabled={busy}
          title={recording ? 'Aufnahme stoppen' : 'Aufnahme starten'}
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white shadow-md transition-all ${
            recording ? 'animate-pulse bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'
          } ${busy ? 'opacity-60' : ''}`}
        >
          {recording ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
              <rect x="6" y="6" width="12" height="12" rx="2" />
            </svg>
          ) : (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3z" />
              <path d="M17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z" />
            </svg>
          )}
        </button>

        <div className="w-16 shrink-0">
          <MicLevelMeter level={audioLevel} active={recording} compact />
        </div>

        <div className="min-w-0 flex-1 text-[12px] leading-snug text-gray-700 dark:text-gray-200">
          <span className="line-clamp-2">{lastLine(transcript) || (recording ? 'Höre zu…' : 'Bereit')}</span>
        </div>
      </div>
    </div>
  );
}
