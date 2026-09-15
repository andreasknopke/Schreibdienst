# Schreibdienst Desktop-Shell (Tauri)

Randloses, Always-on-Top-Steuer-Fenster, das das bestehende Schreibdienst-Frontend
(Next.js) lädt. Ein Fenster mit zwei Modi: Voll-UI und kompaktes Mini-Steuer-Panel.

Der bestehende C++-Injector (`../native-host`) bleibt unverändert bestehen und
liefert weiterhin SendInput / UIA / HID über `ws://localhost:58765`.

## Voraussetzung (Windows)

Die Shell zielt auf **Windows**. Build/Ausführung erfordern auf dem Windows-PC:

1. **Rust-Toolchain**: https://rustup.rs (Standard-MSVC-Toolchain).
2. **Microsoft Visual Studio C++ Build Tools** (für den Linker).
3. **WebView2 Runtime** (auf aktuellen Windows-Versionen meist vorinstalliert).
4. Node.js (vorhanden, wenn die Web-App gebaut wird).

Icons: Tauri erwartet unter `src-tauri/icons/` mindestens `icon.ico` sowie die
PNG-Größen. Diese mit `npm run tauri icon <pfad/zu/icon.png>` erzeugen.

## Entwickeln

```bat
cd desktop
npm install
npm run dev
```

Das lädt `devUrl` (Standard `http://localhost:3000`). Dafür muss die Web-App
lokal laufen (`npm run dev` im Projektstamm).

## Bauen (Windows-Installer)

```bat
cd desktop
npm run build
```

Ergebnis unter `src-tauri/target/release/bundle/` (NSIS-/MSI-Installer).

## Remote-URL in Produktion

Diese Shell ist für eine **zentral gehostete** App gedacht. Im Dev-Modus wird
`build.devUrl` geladen. Für den Produktionsbau muss `build.frontendDist` auf
einen Ordner mit einer `index.html` zeigen, die per Redirect/Frame die
Produktions-URL lädt, oder die App wird lokal gebündelt. Die finale
Produktions-URL wird in `tauri.conf.json` gesetzt. Details dazu werden in
Task 5 (Build/Updater/Verteilung) final entschieden.

## Modus-Umschaltung

Die UI erkennt die Shell über `lib/desktopBridge.ts` (`isDesktopShell()`) und
schaltet per Rust-Command `set_mode` zwischen Voll- und Mini-Ansicht um.

## Auto-Update (noch zu aktivieren)

Der Tauri-Updater ist bewusst **noch nicht** scharf geschaltet, weil er zwei
Infrastruktur-Entscheidungen erfordert, die den Build sonst brechen würden:

1. **Signierschlüssel**: `npm run tauri signer generate -w ~/.tauri/schreibdienst.key`
   erzeugt ein Schlüsselpaar. Der Public-Key kommt in `tauri.conf.json`
   (`plugins.updater.pubkey`), der Private-Key muss sicher (CI-Secret) verwahrt
   werden und darf nie ins Repository.
2. **Manifest-Hosting**: Das `latest.json`-Manifest muss unter einer stabilen
   HTTPS-URL gehostet werden (z. B. GitHub-Releases oder ein eigener Server).
   Diese URL kommt in `plugins.updater.endpoints`.

Sobald Schlüssel und Hosting feststehen:

- `tauri-plugin-updater` zu `Cargo.toml` und in `Builder::default()` registrieren.
- `plugins.updater`-Block in `tauri.conf.json` ergänzen (pubkey + endpoints).
- Release-Bau signiert das Bundle und lädt Installer + `latest.json` hoch.

Die Desktop-Shell wird **unabhängig** von `package.json` der Web-App versioniert
(eigene `version` in `desktop/src-tauri/tauri.conf.json` und `Cargo.toml`).

