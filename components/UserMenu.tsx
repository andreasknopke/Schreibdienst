"use client";
import { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from './AuthProvider';
import UserManagement from './UserManagement';
import StandardDictionaryManager from './StandardDictionaryManager';
import GroupDictionaryManager from './GroupDictionaryManager';
import GroupTemplateManager from './GroupTemplateManager';
import GroupAdminView from './GroupAdminView';
import BugReportForm from './BugReportForm';
import ChangePasswordDialog from './ChangePasswordDialog';
import { OPEN_PASSWORD_DIALOG_EVENT, OPEN_BUG_REPORT_EVENT } from './SidebarNav';
import {
  connectDictationMicrophone,
  getHidMediaControlStatus,
  HID_MEDIA_CONTROL_STATUS_EVENT,
  type HidMediaControlStatusDetail,
  type HidMediaControlSource,
} from '@/lib/hidMediaControls';

export default function UserMenu() {
  const { isLoggedIn, username } = useAuth();
  const [showBugReport, setShowBugReport] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [hidSupported, setHidSupported] = useState(false);
  const [hidConnected, setHidConnected] = useState(false);
  const [hidDeviceName, setHidDeviceName] = useState<string | null>(null);
  const [hidSource, setHidSource] = useState<HidMediaControlSource | undefined>(undefined);
  const [hidConnecting, setHidConnecting] = useState(false);
  const [showHidConnectPrompt, setShowHidConnectPrompt] = useState(false);
  const [hidPromptDismissed, setHidPromptDismissed] = useState(false);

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

  // Die Einstellungen-Ansicht (zentral in app/page.tsx) öffnet diese Dialoge
  // über Events, weil sie hier in der Kopfleiste verankert sind.
  useEffect(() => {
    const openPassword = () => setShowChangePassword(true);
    const openBugReport = () => setShowBugReport(true);
    window.addEventListener(OPEN_PASSWORD_DIALOG_EVENT, openPassword);
    window.addEventListener(OPEN_BUG_REPORT_EVENT, openBugReport);
    return () => {
      window.removeEventListener(OPEN_PASSWORD_DIALOG_EVENT, openPassword);
      window.removeEventListener(OPEN_BUG_REPORT_EVENT, openBugReport);
    };
  }, []);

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

  return (
    <>
      {hidConnectPrompt}
      <ChangePasswordDialog open={showChangePassword} onClose={() => setShowChangePassword(false)} />
      <BugReportForm open={showBugReport} onClose={() => setShowBugReport(false)} />
    </>
  );
}
