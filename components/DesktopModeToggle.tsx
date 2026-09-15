'use client';

import { useEffect, useState } from 'react';
import { isDesktopShell, setDesktopMode } from '@/lib/desktopBridge';

/**
 * Umschalter Voll-UI <-> Mini-Panel. Wird nur in der Tauri-Desktop-Shell
 * gerendert (isDesktopShell()). Der aktuelle Modus wird an die Shell
 * (Rust-Command set_mode) weitergegeben und lokal gespiegelt.
 */
interface DesktopModeToggleProps {
  mode: 'full' | 'mini';
  onChange: (mode: 'full' | 'mini') => void;
}

export default function DesktopModeToggle({ mode, onChange }: DesktopModeToggleProps) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  if (!mounted || !isDesktopShell()) return null;

  const target: 'full' | 'mini' = mode === 'full' ? 'mini' : 'full';

  return (
    <button
      type="button"
      className="inline-flex h-7 items-center rounded px-2 text-[11px] font-medium bg-gray-200 text-gray-700 hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
      title={target === 'mini' ? 'Zur kompakten Steueransicht wechseln' : 'Zur Vollansicht wechseln'}
      onClick={() => {
        void setDesktopMode(target);
        onChange(target);
      }}
    >
      {target === 'mini' ? 'Mini' : 'Voll'}
    </button>
  );
}
