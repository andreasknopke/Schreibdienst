'use client';

/**
 * desktopBridge – die einzige Nahtstelle zwischen der Web-UI und der
 * Tauri-Desktop-Shell. Ausserhalb der Shell (normaler Browser / PWA) sind
 * alle Funktionen No-ops und isDesktopShell() liefert false, sodass die
 * Web-App unveraendert laeuft.
 */

/** True, wenn die UI in der Tauri-Shell laeuft (window.__TAURI__ vorhanden). */
export function isDesktopShell(): boolean {
  return typeof window !== 'undefined' && '__TAURI__' in window;
}

async function invoke(cmd: string, args?: Record<string, unknown>): Promise<void> {
  if (typeof window === 'undefined') return;
  const tauri = (window as any).__TAURI__;
  if (!tauri?.core?.invoke) return;
  await tauri.core.invoke(cmd, args);
}

/** Wechselt zwischen Voll-UI ('full') und kompaktem Mini-Panel ('mini'). */
export async function setDesktopMode(mode: 'full' | 'mini'): Promise<void> {
  await invoke('set_mode', { mode });
}

/** Always-on-Top des Fensters an-/abschalten. */
export async function toggleAlwaysOnTop(on: boolean): Promise<void> {
  await invoke('toggle_topmost', { on });
}

/** Fenster per Maus ziehen (randloses Fenster hat keine Titelleiste). */
export async function startWindowDrag(): Promise<void> {
  await invoke('start_drag');
}
