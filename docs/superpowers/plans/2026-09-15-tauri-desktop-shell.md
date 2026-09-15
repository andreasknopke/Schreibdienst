# Tauri-Desktop-Shell (Steuer-Fenster, zwei Modi) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eine Tauri-Desktop-Shell, die das bestehende Next.js-Frontend in einem randlosen, Always-on-Top-Fenster lädt und zwischen Voll-UI-Modus und kompaktem Mini-Steuer-Fenster umschaltet.

**Architecture:** Die bestehende React/Next-UI bleibt unangetastet und wird per URL in ein Tauri-Webview geladen. Tauri (Rust) stellt nur das native Fenster bereit (randlos, topmost, frei verschiebbar) und steuert per IPC den Größen-/Moduswechsel. Der vorhandene C++-Injector bleibt unverändert parallel bestehen und liefert weiterhin SendInput/UIA/HID über `ws://localhost:58765`.

**Tech Stack:** Tauri 2.x (Rust + Webview), bestehendes Next.js 14 / React 18 Frontend, bestehender `lib/injectClient.ts` WebSocket-Client.

**Spec:** Diese Datei ist der Plan selbst; die zugrundeliegende Entscheidung (Weg A/B, „ein Fenster, zwei Modi", Fenstermodus statt Vollbild, zentral gehostete App bleibt) wurde im Gespräch mit dem Nutzer verifiziert.

## Global Constraints

- Zielplattform der Shell: **Windows** (Fenstermodus, kein Vollbild → `alwaysOnTop` ist zuverlässig).
- Die Next.js-UI wird **nicht umgebaut**; sie wird nur in ein Webview geladen. Neue UI-Anteile sind rein additiv (Modus-Umschalter, Mini-Ansicht).
- Die App bleibt **zentral gehostet**; die Shell lädt eine konfigurierbare URL (Dev: `http://localhost:3000`, Prod: Produktions-URL).
- Der bestehende Injector (`native-host/`) und `lib/injectClient.ts` (`ws://localhost:58765`) bleiben funktional unverändert; die Shell ergänzt, ersetzt nichts.
- Kein Vollbild-Modus nötig; Topmost-Verhalten darf von Vollbild-Apps nicht gebrochen werden müssen (bewusst außer Acht gelassen).
- Desktop-Updater ist akzeptiert (Tauri-Updater).
- Bestehende Konventionen beibehalten: TypeScript, `npm test` (Jest via `next/jest`), Release-/Versionierung gemäß `.github/copilot-instructions.md`.

---

## Dateistruktur (neu bzw. geändert)

```
native-host/poc/                     # (bereits vorhanden) UIA-Lese-PoC – unabhängig
desktop/                             # NEU: Tauri-Shell-Projekt (getrennt von der Web-App)
  src-tauri/
    Cargo.toml                       # Rust-Abhängigkeiten (tauri, tauri-plugin-updater)
    tauri.conf.json                  # Fenster-/Build-/Updater-Konfiguration
    src/main.rs                      # Fenster-Setup, IPC-Commands (set_mode, toggle_topmost)
    capabilities/                    # Tauri-2-Permission-Dateien
    icons/                           # App-Icon
  src/                               # optionaler Shell-eigener Frontend-Ordner (nur wenn nötig)
  package.json                       # Tauri-CLI-Skripte (tauri dev / build)
components/
  DesktopModeToggle.tsx              # NEU: Umschalter Voll<->Mini (nur in Shell aktiv)
  MiniControlPanel.tsx               # NEU: kompakte Steuer-Ansicht
lib/
  desktopBridge.ts                   # NEU: erkennt Tauri-Umgebung + kapselt window.__TAURI__ / invoke
```

Begründung der Grenzen: `desktopBridge.ts` ist der **einzige** Ort, der Tauri-APIs anfasst; der Rest der UI prüft nur `isDesktopShell()`. So bleibt die Web-App-Reichweite testbar und die Shell-Kopplung an einer einzigen Nahtstelle.

---

## Task 1: Tauri-Grundgerüst, das die bestehende URL lädt

**Files:**
- Create: `desktop/src-tauri/Cargo.toml`
- Create: `desktop/src-tauri/tauri.conf.json`
- Create: `desktop/src-tauri/src/main.rs`
- Create: `desktop/package.json`
- Create: `desktop/src-tauri/capabilities/default.json`

**Interfaces:**
- Produces: Ein lauffähiges Tauri-Fenster, das `frontendDist`/`devUrl` auf die Next.js-App zeigt. Noch ohne Modus-Logik.

- [ ] **Step 1: Tauri-Projekt anlegen**

  In `desktop/` ein Tauri-2-Projekt initialisieren (Rust-Toolchain + Node vorhanden). `tauri.conf.json` mit `build.devUrl = http://localhost:3000` und `build.frontendDist` auf den Next-Build-Pfad bzw. im Remote-Modus auf die Produktions-URL setzen.

- [ ] **Step 2: Fenster-Konfiguration (randlos + topmost)**

  In `tauri.conf.json` im `app.windows[0]`:
  ```json
  {
    "title": "Schreibdienst",
    "decorations": false,
    "alwaysOnTop": true,
    "resizable": true,
    "width": 1100,
    "height": 760,
    "visible": false
  }
  ```
  `visible:false`, damit das Fenster nach dem Laden der URL per `show()` erscheint (kein weißer Flash).

- [ ] **Step 3: main.rs mit Show-after-Load**

  Minimaler `main.rs`, der das Fenster nach Ladeende zeigt:
  ```rust
  #![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
  fn main() {
      tauri::Builder::default()
          .setup(|app| {
              if let Some(w) = app.get_webview_window("main") {
                  let _ = w.set_always_on_top(true);
              }
              Ok(())
          })
          .run(tauri::generate_context!())
          .expect("Fehler beim Start der Schreibdienst-Shell");
  }
  ```

- [ ] **Step 4: Manuell verifizieren**

  Run: `cd desktop && npm run tauri dev`
  Expected: Randloses, topmost Fenster zeigt die Schreibdienst-UI; es bleibt über MELSALVO sichtbar, wenn dieses den Fokus erhält.

- [ ] **Step 5: Commit**

  `git add desktop && git commit -m "feat(desktop): Tauri-Shell lädt bestehende UI randlos/topmost"`

---

## Task 2: desktopBridge – Umgebung erkennen, Tauri-API kapseln

**Files:**
- Create: `lib/desktopBridge.ts`
- Test: `__tests__/desktopBridge.test.ts`

**Interfaces:**
- Consumes: `window.__TAURI__` (nur in der Shell vorhanden).
- Produces:
  - `isDesktopShell(): boolean`
  - `setDesktopMode(mode: 'full' | 'mini'): Promise<void>`
  - `toggleAlwaysOnTop(on: boolean): Promise<void>`
  - `startWindowDrag(): Promise<void>`

- [ ] **Step 1: Fehlenden Test schreiben**

  ```ts
  // __tests__/desktopBridge.test.ts
  import { isDesktopShell } from '@/lib/desktopBridge';
  describe('isDesktopShell', () => {
    it('gibt false zurueck ohne __TAURI__', () => {
      delete (globalThis as any).__TAURI__;
      expect(isDesktopShell()).toBe(false);
    });
    it('gibt true zurueck mit __TAURI__', () => {
      (globalThis as any).__TAURI__ = {};
      expect(isDesktopShell()).toBe(true);
      delete (globalThis as any).__TAURI__;
    });
  });
  ```

- [ ] **Step 2: Test ausfuehren – muss fehlschlagen**

  Run: `npm test -- desktopBridge`
  Expected: FAIL – Modul `lib/desktopBridge` existiert nicht.

- [ ] **Step 3: Implementierung**

  ```ts
  // lib/desktopBridge.ts
  'use client';
  export function isDesktopShell(): boolean {
    return typeof window !== 'undefined' && '__TAURI__' in window;
  }
  async function invoke(cmd: string, args?: Record<string, unknown>) {
    const tauri = (window as any).__TAURI__;
    if (!tauri?.core?.invoke) return;
    await tauri.core.invoke(cmd, args);
  }
  export async function setDesktopMode(mode: 'full' | 'mini') {
    await invoke('set_mode', { mode });
  }
  export async function toggleAlwaysOnTop(on: boolean) {
    await invoke('toggle_topmost', { on });
  }
  export async function startWindowDrag() {
    await invoke('start_drag');
  }
  ```

- [ ] **Step 4: Test ausfuehren – muss bestehen**

  Run: `npm test -- desktopBridge`
  Expected: PASS.

- [ ] **Step 5: Commit**

  `git add lib/desktopBridge.ts __tests__/desktopBridge.test.ts && git commit -m "feat(desktop): desktopBridge kapselt Tauri-Umgebung"`

---

## Task 3: Rust-Commands fuer Modus-/Topmost-Umschaltung

**Files:**
- Modify: `desktop/src-tauri/src/main.rs`
- Create: `desktop/src-tauri/capabilities/default.json` (falls noch nicht vollständig)

**Interfaces:**
- Consumes: IPC-Namen aus Task 2: `set_mode`, `toggle_topmost`, `start_drag`.
- Produces: Tauri-Commands, die Fenstergröße/Position und Topmost setzen.

- [ ] **Step 1: Commands implementieren**

  ```rust
  use tauri::{command, AppHandle, Manager, WebviewWindow};

  #[command]
  fn set_mode(window: WebviewWindow, mode: String) -> tauri::Result<()> {
      match mode.as_str() {
          "mini" => {
              let _ = window.set_size(tauri::LogicalSize::new(360, 140));
              let _ = window.set_resizable(false);
          }
          _ => {
              let _ = window.set_size(tauri::LogicalSize::new(1100, 760));
              let _ = window.set_resizable(true);
          }
      }
      Ok(())
  }

  #[command]
  fn toggle_topmost(window: WebviewWindow, on: bool) -> tauri::Result<()> {
      window.set_always_on_top(on)
  }

  #[command]
  fn start_drag(window: WebviewWindow) -> tauri::Result<()> {
      window.start_dragging()
  }
  ```
  In `Builder::default().invoke_handler(tauri::generate_handler![set_mode, toggle_topmost, start_drag])` registrieren.

- [ ] **Step 2: Berechtigungen setzen**

  In `capabilities/default.json` die nötigen Core-Permissions freigeben (`core:window:allow-set-size`, `core:window:allow-set-always-on-top`, `core:window:allow-start-dragging`, `core:window:allow-show`).

- [ ] **Step 3: Manuell verifizieren**

  Run: `cd desktop && npm run tauri dev`
  Expected: Aufruf von `setDesktopMode('mini')` aus der DevTools-Konsole verkleinert das Fenster auf ein Mini-Panel; `'full'` stellt die Vollgröße wieder her.

- [ ] **Step 4: Commit**

  `git add desktop && git commit -m "feat(desktop): Rust-Commands fuer Modus/Topmost/Drag"`

---

## Task 4: UI – Modus-Umschalter und Mini-Steuer-Ansicht

**Files:**
- Create: `components/DesktopModeToggle.tsx`
- Create: `components/MiniControlPanel.tsx`
- Modify: `app/page.tsx` (nur additiv: bedingtes Rendern der Mini-Ansicht, wenn `isDesktopShell()` und Modus=mini)

**Interfaces:**
- Consumes: `isDesktopShell`, `setDesktopMode`, `startWindowDrag` aus `lib/desktopBridge.ts`.
- Produces: Umschalt-Button + kompakte Ansicht mit den wichtigsten Live-Elementen (Aufnahme-Status, Mic-Level, letzter Transkript-Absatz).

- [ ] **Step 1: DesktopModeToggle-Komponente**

  Rendered nur, wenn `isDesktopShell()`. Button ruft `setDesktopMode` und hält den Modus in lokalem State.

- [ ] **Step 2: MiniControlPanel**

  Kompakte Darstellung (360x140): Aufnahme-Toggle, Mic-Level, letzter transkribierter Satz, Klick auf Titelleiste löst `startWindowDrag()` aus. Wiederverwendung vorhandener State-Werte aus `page.tsx` (keine neue Aufnahme-Logik).

- [ ] **Step 3: In page.tsx einhaengen (additiv)**

  Am Anfang des Haupt-Render-Pfads:
  ```tsx
  const desktop = isDesktopShell();
  const [desktopMode, setDesktopModeState] = useState<'full' | 'mini'>('full');
  // ...
  if (desktop && desktopMode === 'mini') {
    return <MiniControlPanel /* vorhandene Handlers/States durchreichen */ />;
  }
  ```
  Bestehender Voll-UI-Pfad bleibt unveraendert dahinter.

- [ ] **Step 4: Manuell verifizieren**

  Run: `cd desktop && npm run tauri dev`
  Expected: Umschalter wechselt zwischen Voll-UI und Mini-Panel; Mini-Panel bleibt topmost und ist per Titelleiste verschiebbar; Aufnahme/Transkript funktionieren im Mini-Modus weiter.

- [ ] **Step 5: Commit**

  `git add components app/page.tsx && git commit -m "feat(desktop): Modus-Umschalter und Mini-Steuer-Ansicht"`

---

## Task 5: Build, Updater und Verteilung

**Files:**
- Modify: `desktop/src-tauri/tauri.conf.json` (Bundle-/Updater-Eintrag)
- Create: `desktop/src-tauri/Cargo.toml` Updater-Plugin-Eintrag
- Create: `desktop/README.md` (Bau-/Release-Anleitung)
- Modify: `.github/copilot-instructions.md` (Hinweis, dass die Desktop-Shell eine eigene Version/Release hat) – optional, nur wenn gewuenscht

**Interfaces:**
- Produces: Signiertes Windows-Setup (.msi/.exe) + Tauri-Updater-Manifest.

- [ ] **Step 1: Bundle konfigurieren**

  In `tauri.conf.json` `bundle.targets = ["nsis", "msi"]`, Updater-Plugin (`tauri-plugin-updater`) registrieren, Public-Key fuer Signatur hinterlegen.

- [ ] **Step 2: Release-Bau lokal testen**

  Run: `cd desktop && npm run tauri build`
  Expected: `desktop/src-tauri/target/release/bundle/` enthält Windows-Installer; Installation öffnet das topmost Steuer-Fenster.

- [ ] **Step 3: Updater-Pfad dokumentieren**

  In `desktop/README.md`: Wo das `latest.json`-Manifest gehostet wird, wie Signierschluessel verwaltet werden, und dass die Desktop-Version unabhängig von `package.json` der Web-App versioniert wird.

- [ ] **Step 4: Commit**

  `git add desktop && git commit -m "feat(desktop): Bundle/Updater-Konfiguration und Doku"`

---

## Offene Punkte / Annahmen

- **Zwei-Fenster-Frage bewusst entschieden:** EIN Fenster, zwei Modi. Kein separates Voll-Frontend.
- **Injector bleibt:** UIA-Lesen (PoC `native-host/poc/`) und HID/SendInput laufen weiter über den C++-Injector. Eine spätere Migration dieser Funktionen in Tauri-Rust ist möglich, aber nicht Teil dieses Plans.
- **Mixed-Content:** Da `ws://localhost` beibehalten wird und die Shell eine http(s)-URL lädt, kann je nach Produktions-URL (https) ein gemischter Inhalt für das lokale `ws://` auftreten – identisch zur heutigen Browser-Situation, daher keine neue Einschränkung. Falls nötig, separat entscheiden.
- **Remote-URL vs. gebündelte UI:** Dieser Plan lädt per URL (zentral gehostet, wie entschieden). Offline/PWA-Verhalten der Shell ist nicht enthalten.
