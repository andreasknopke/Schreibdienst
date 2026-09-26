"use client";
import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from './AuthProvider';
import UserManagement from './UserManagement';
import StandardDictionaryManager from './StandardDictionaryManager';
import GroupDictionaryManager from './GroupDictionaryManager';
import GroupTemplateManager from './GroupTemplateManager';
import GroupAdminView from './GroupAdminView';
import BugReportForm from './BugReportForm';
import FormattingRulesViewer from './FormattingRulesViewer';
import ChangePasswordDialog from './ChangePasswordDialog';
import { OPEN_SETTINGS_MENU_EVENT, SIDEBAR_SETTINGS_ANCHOR_ID } from './SidebarNav';
import {
  connectDictationMicrophone,
  getHidMediaControlStatus,
  HID_MEDIA_CONTROL_STATUS_EVENT,
  type HidMediaControlStatusDetail,
  type HidMediaControlSource,
} from '@/lib/hidMediaControls';

export default function UserMenu() {
  const { isLoggedIn, username, isAdmin, logout } = useAuth();
  const [showBugReport, setShowBugReport] = useState(false);
  const [showFormattingRules, setShowFormattingRules] = useState(false);
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [hidSupported, setHidSupported] = useState(false);
  const [hidConnected, setHidConnected] = useState(false);
  const [hidDeviceName, setHidDeviceName] = useState<string | null>(null);
  const [hidSource, setHidSource] = useState<HidMediaControlSource | undefined>(undefined);
  const [hidConnecting, setHidConnecting] = useState(false);
  const [showHidConnectPrompt, setShowHidConnectPrompt] = useState(false);
  const [hidPromptDismissed, setHidPromptDismissed] = useState(false);
  const settingsMenuRef = useRef<HTMLDivElement | null>(null);

  // Nur im Browser rendern
  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const applyStatus = (status: HidMediaControlStatusDetail) => {
      setHidSupported(status.supported);
      setHidConnected(status.connected);
      setHidDeviceName(status.deviceName ?? null);
      setHidSource(status.source);
    };

    applyStatus(getHidMediaControlStatus());

    const handleStatus = (event: Event) => {
      applyStatus((event as CustomEvent<HidMediaControlStatusDetail>).detail);
    };

    window.addEventListener(HID_MEDIA_CONTROL_STATUS_EVENT, handleStatus as EventListener);
    return () => window.removeEventListener(HID_MEDIA_CONTROL_STATUS_EVENT, handleStatus as EventListener);
  }, []);

  useEffect(() => {
    // Nur WebHID-Geräte benötigen den Verbinden-Dialog.
    // Native-Host-HID ist bereits über den Injector verbunden.
    if (!mounted || !hidSupported || hidConnected || hidPromptDismissed || hidSource === 'native-host') {
      return;
    }

    setShowHidConnectPrompt(true);
  }, [mounted, hidSupported, hidConnected, hidPromptDismissed, hidSource]);

  useEffect(() => {
    if (hidConnected) {
      setShowHidConnectPrompt(false);
    }
  }, [hidConnected]);

  // Prompt sofort schliessen, sobald der Native-Host-Handshake bestaetigt ist
  useEffect(() => {
    if (hidSource === 'native-host') {
      setShowHidConnectPrompt(false);
    }
  }, [hidSource]);

  useEffect(() => {
    if (!showSettingsMenu) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (settingsMenuRef.current?.contains(target)) {
        return;
      }
      // Der auslösende Knopf liegt außerhalb des Menüs – sein Klick soll
      // umschalten können, deshalb nicht als "außerhalb" werten.
      if (target.closest?.('[data-settings-trigger]')) {
        return;
      }
      setShowSettingsMenu(false);
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowSettingsMenu(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [showSettingsMenu]);

  const handleConnectDictationMic = useCallback(async () => {
    // Native-Host-HID benötigt keinen WebHID-Dialog
    if (hidSource === 'native-host') {
      return;
    }
    setHidConnecting(true);
    try {
      const connectedCount = await connectDictationMicrophone();
      if (connectedCount === 0) {
        window.alert('Kein unterstütztes Diktiermikrofon ausgewählt.');
      } else {
        setShowHidConnectPrompt(false);
      }
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Diktiermikrofon konnte nicht verbunden werden.');
    } finally {
      setHidConnecting(false);
    }
  }, [hidSource]);

  // Erlaubt der linken Navigation (SidebarNav), das Einstellungen-Menü von außen
  // zu öffnen. Benutzer, Gruppen, Standard- und System-Einstellungen laufen
  // inzwischen über die zentralen Ansichten in app/page.tsx.
  useEffect(() => {
    const openSettingsMenu = () => setShowSettingsMenu((current) => !current);
    window.addEventListener(OPEN_SETTINGS_MENU_EVENT, openSettingsMenu);
    return () => {
      window.removeEventListener(OPEN_SETTINGS_MENU_EVENT, openSettingsMenu);
    };
  }, []);

  const formattingModal = showFormattingRules && mounted ? createPortal(
    <div className="fixed inset-0 bg-black/50 flex items-start sm:items-center justify-center z-50 p-4 overflow-y-auto">
      <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl max-w-2xl w-full my-8 flex flex-col max-h-[calc(100vh-4rem)]">
        <div className="flex items-center justify-between p-4 border-b dark:border-gray-700 flex-shrink-0">
          <h2 className="font-semibold flex items-center gap-2">
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 7V4h16v3"/>
              <path d="M9 20h6"/>
              <path d="M12 4v16"/>
            </svg>
            Formatierungsregeln
          </h2>
          <button
            onClick={() => setShowFormattingRules(false)}
            className="text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
            title="Schließen"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 6L6 18"/>
              <path d="M6 6l12 12"/>
            </svg>
          </button>
        </div>
        <div className="p-4 overflow-y-auto flex-1">
          <FormattingRulesViewer />
        </div>
      </div>
    </div>,
    document.body
  ) : null;

  const dictionaryMenuItemClass = 'flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 dark:hover:bg-gray-800';

  if (!isLoggedIn) return null;

  const hidConnectPrompt = showHidConnectPrompt && mounted ? createPortal(
    <div className="fixed inset-0 bg-black/50 flex items-start sm:items-center justify-center z-50 p-4 overflow-y-auto">
      <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl max-w-md w-full my-8 flex flex-col">
        <div className="flex items-center justify-between p-4 border-b dark:border-gray-700">
          <h2 className="font-semibold flex items-center gap-2">
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/>
              <path d="M19 10v1a7 7 0 0 1-14 0v-1"/>
              <line x1="12" y1="18" x2="12" y2="22"/>
              <line x1="8" y1="22" x2="16" y2="22"/>
            </svg>
            Diktiermikrofon verbinden
          </h2>
          <button
            onClick={() => {
              setShowHidConnectPrompt(false);
              setHidPromptDismissed(true);
            }}
            className="text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
            title="Später schließen"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 6L6 18"/>
              <path d="M6 6l12 12"/>
            </svg>
          </button>
        </div>
        <div className="p-4 space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Jetzt mit Mikro verbinden.
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              onClick={() => {
                setShowHidConnectPrompt(false);
                setHidPromptDismissed(true);
              }}
              className="btn btn-outline text-sm py-1.5 px-3"
              disabled={hidConnecting}
            >
              Später
            </button>
            <button
              onClick={() => void handleConnectDictationMic()}
              className="btn btn-primary text-sm py-1.5 px-3"
              disabled={hidConnecting}
            >
              {hidConnecting ? 'Verbinde...' : 'OK'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  ) : null;

  // Das Einstellungen-Menü hängt am Knopf unten links in der Navigation, nicht
  // mehr im Kopfbereich. Es wird per Portal in den dortigen Anker gerendert,
  // damit es direkt über dem Knopf aufklappt.
  const settingsAnchor = mounted ? document.getElementById(SIDEBAR_SETTINGS_ANCHOR_ID) : null;
  const settingsMenu = showSettingsMenu && settingsAnchor ? createPortal(
    <div
      ref={settingsMenuRef}
      className="absolute bottom-full left-0 z-50 mb-1 w-60 rounded-xl border border-gray-200 bg-white p-1.5 shadow-lg dark:border-gray-700 dark:bg-gray-900"
      role="menu"
    >
      <button
        type="button"
        onClick={() => {
          setShowSettingsMenu(false);
          setShowFormattingRules(true);
        }}
        className={`${dictionaryMenuItemClass} text-indigo-700 dark:text-indigo-400`}
        title="Aktive Formatierungsregeln anzeigen"
        role="menuitem"
      >
        <span aria-hidden="true">🔣</span>
        <span>Formatierungen</span>
      </button>
      <button
        type="button"
        onClick={() => {
          setShowSettingsMenu(false);
          setShowBugReport(true);
        }}
        className={`${dictionaryMenuItemClass} text-red-700 dark:text-red-400`}
        title="Bug oder Feature melden"
        role="menuitem"
      >
        <span aria-hidden="true">🐞</span>
        <span>Melden</span>
      </button>
      <div className="my-1 border-t border-gray-200 dark:border-gray-700" role="separator" />
      <button
        type="button"
        onClick={() => {
          setShowSettingsMenu(false);
          setShowChangePassword(true);
        }}
        className={`${dictionaryMenuItemClass} text-blue-700 dark:text-blue-400`}
        role="menuitem"
      >
        <span aria-hidden="true">🔑</span>
        <span>Passwort ändern</span>
      </button>
      <button
        type="button"
        onClick={() => {
          setShowSettingsMenu(false);
          logout();
        }}
        className={`${dictionaryMenuItemClass} text-gray-700 dark:text-gray-300`}
        role="menuitem"
      >
        <span aria-hidden="true">🚪</span>
        <span>Abmelden</span>
      </button>
    </div>,
    settingsAnchor
  ) : null;

  return (
    <>
      {settingsMenu}

      {formattingModal}
      {hidConnectPrompt}
      <ChangePasswordDialog open={showChangePassword} onClose={() => setShowChangePassword(false)} />
      <BugReportForm open={showBugReport} onClose={() => setShowBugReport(false)} />
    </>
  );
}
