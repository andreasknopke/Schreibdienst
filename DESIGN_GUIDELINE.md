# Schreibdienst – Design Guideline

Verbindliche Richtlinie für UI-Änderungen. Ziel: neue Knöpfe, Karten und Ansichten
fügen sich ohne Nachfragen ein und Reviews können sich auf Inhalt statt Optik
konzentrieren.

**Geltungsbereich:** `app/**` und `components/**`.

**Begriffe:** *MUSS* = Abweichung ist ein Review-Blocker. *SOLL* = Abweichung ist
begründungspflichtig. *KANN* = optional.

---

## 1. Grundprinzipien

1. **Bestehende Bausteine zuerst.** Wer eine neue Klasse erfindet, MUSS vorher
   prüfen, ob `.btn`, `.card`, `.input` oder eine der Vorlagen aus Abschnitt 13 passt.
2. **Tokens statt Farbwerte.** Farben aus `rgb(var(--…))` bzw. Tailwind-Utilities
   verwenden. Hex-Werte MÜSSEN im JSX vermieden werden (Ausnahmen: `white`, `black`,
   `bg-black/50` für Overlays).
3. **Dark Mode ist Pflicht.** Jede neue Fläche MUSS im Dark Mode geprüft werden
   (siehe Abschnitt 9).
4. **Zentrale Ansichten statt Overlays.** Verwaltungsfunktionen gehören als
   `centralView` in die Mitte, nicht als Modal über das Diktat (siehe Abschnitt 11).
5. **Der Ort ist vorgegeben.** Vor dem Bauen MUSS Abschnitt 12 entschieden werden,
   wohin die Funktion gehört.
6. **Eine primäre Aktion pro Karte.** Mehrere gleich gewichtete Primärknöpfe in
   einer Ansicht MÜSSEN vermieden werden.

---

## 2. Design-Tokens

Definiert in `app/globals.css` (`:root` und `.dark`). Verwendung immer als
`rgb(var(--token))`, z. B. `border-[rgb(var(--border))]`.

| Token | Hell | Dunkel | Verwendung |
|---|---|---|---|
| `--bg` | zinc-50 | zinc-950 | Seitenhintergrund (`body`) |
| `--fg` | gray-900 | gray-200 | Standardtext |
| `--muted` | gray-500 | gray-400 | Sekundärtext (meist per `text-gray-500 dark:text-gray-400`) |
| `--card` | white | zinc-900 | Karten- und Eingabeflächen |
| `--border` | gray-200 | zinc-700 | Alle Rahmen |
| `--ring` | blue-500 | blue-500 | Fokusring |
| `--primary` / `--primary-600` | blue-600 | blue-600 | Primärfarbe |
| `--primary-500` / `--primary-700` | blue-500 / blue-700 | gleich | Hover-/Akzentvarianten |

**Regeln**

- Rahmen MÜSSEN `border-[rgb(var(--border))]` verwenden, nicht `border-gray-200`.
- Für Fokus gilt global `:focus-visible { ring-2 ring-offset-2 ring-[rgb(var(--ring))] }`.
  Zusätzliche Fokus-Styles sind nur nötig, wenn ein Element kein natives
  Bedienelement ist (z. B. der Zieh-Griff in `RightToolsPanel`).
- `tailwind.config.ts` erweitert das Theme **nicht**. Neue Farben oder Abstände
  MÜSSEN über Tokens in `globals.css` oder Standard-Utilities gelöst werden.

---

## 3. Basis-Klassen aus `globals.css`

Diese Klassen sind die einzigen „fertigen“ Bausteine. Vorhandene Varianten MÜSSEN
verwendet werden, statt sie nachzubauen.

| Klasse | Wirkung / Einsatz |
|---|---|
| `.card` | Karte: `rounded-xl`, Token-Rahmen, `shadow-sm`, Kartenhintergrund |
| `.card-body` | Standard-Innenabstand `p-5` |
| `.btn` | Basis für **alle** Textknöpfe (inkl. `disabled:`-Zustände) |
| `.btn-primary` | Primäraktion (Speichern, Starten) – maximal einer pro Karte |
| `.btn-outline` | Sekundäraktion (Standardwahl für neue Knöpfe) |
| `.btn-ghost` | Tertiär, ohne Rahmen (Icon-Knöpfe in dichten Leisten) |
| `.btn-success` | Aktiver/positiver Zustand (z. B. „Direkt-Diktat“ aktiv) |
| `.btn-warning` | Achtung, reversibel |
| `.toolbar-row` | Leiste mit `flex-wrap`, Kinder dürfen nicht überlaufen |
| `.input`, `.select`, `.textarea` | Formularfelder inkl. Fokusring und Dark Mode |
| `.tabs` / `.tab` / `.tab-active` | Tab-Leiste |
| `.badge` | Kleine Statusmarke |
| `.alert` / `.alert-error` | Hinweisbox |
| `.pulse-dot` | Aufnahme-Anzeige |

**Es gibt bewusst keine** `.btn-danger`, keine `btn-sm`/`btn-lg`-Klassen und keine
Größen-Skala. Sondergrößen werden per Utility ergänzt (siehe Abschnitt 8).

---

## 4. Typografie

Aus `@layer base` in `globals.css`:

- `h1` = `text-lg font-semibold tracking-tight`
- `h2` = `text-base font-semibold tracking-tight`
- `h3` = `text-sm font-medium`
- `p` = `text-sm leading-relaxed`

**Regeln**

- Überschriften MÜSSEN semantisch gewählt werden (`h2` für Ansichtstitel,
  `h3` für Kartenüberschriften). Die Größe KANN pro Karte per Utility angepasst
  werden, wenn die Hierarchie es verlangt.
- Kartenüberschriften in der Werkzeugleiste SOLLEN
  `mb-2 flex items-center gap-1.5 text-sm font-semibold text-gray-900 dark:text-gray-100`
  verwenden (mit Emoji als Icon).
- Kleintext (`text-xs`) ist für Hinweise und Metadaten reserviert. Ein Knopf SOLL
  nicht `text-xs` sein, außer in dichten Leisten und Karten.
- Beschriftungen und Hilfetexte MÜSSEN deutsch und nutzerorientiert sein
  („Meine Gruppe“, nicht „group_id“).

---

## 5. Abstände, Radien, Schatten

| Element | Radius | Abstand | Schatten |
|---|---|---|---|
| Karte / Panel | `rounded-xl` (12 px) | `p-4` bis `p-5`, Leisten `p-3` | `shadow-sm` (`.card`) |
| Knopf | `rounded-lg` | `px-4 py-2` (`.btn`) | keiner |
| Kleiner Icon-Knopf | `rounded-lg` oder `rounded-md` | `h-8 w-8` / `h-9 w-9` | keiner |
| Eingabefeld | `rounded-lg` | `px-3 py-2` | `shadow-sm` |
| Menü / Popover | `rounded-xl` | `p-1.5` bis `p-3` | `shadow-lg` |
| Modal | `rounded-xl` | `p-4` | `shadow-xl` |
| Badge | `rounded-full` | `px-2 py-0.5` | keiner |

**Regeln**

- Abstände SOLLEN auf dem 4-px-Raster liegen (`gap-1|2|3|4`, `p-3|4|5`).
- Listenzeilen in Karten: `px-4 py-3`.
- Zwei Knöpfe nebeneinander: `gap-2`. Gruppen: `gap-3`.
- Ein neuer Knopf in einer Leiste MUSS `shrink-0` oder `min-w-0` setzen, damit er
  die Leiste nicht sprengt (siehe `.toolbar-row`).

---

## 6. Layout der Anwendung

Die Hülle liegt in `components/ClientLayout.tsx`:

```text
┌──────────────────────────────────────────────────────────────┐
│ Header (full width, z-40)          UserMenu · VoiceAgent · 🌓 │
├──────────┬───────────────────────────────────────────────────┤
│ Sidebar  │  Inhaltsbereich                                    │
│ (immer)  │  links: zentrale Ansicht (`centralView`)           │
│          │  rechts: #ki-tools-panel-slot (nur auf "/")        │
├──────────┴───────────────────────────────────────────────────┤
│ Footer (Impressum / Datenschutz)                              │
└──────────────────────────────────────────────────────────────┘
```

- Der Werkzeugleisten-Slot existiert **nur** auf der Route `/`
  (`<aside id="ki-tools-panel-slot" className="sticky top-4 shrink-0" />`).
  Er ist in **jeder** Breite vorhanden – `RightToolsPanel` steuert seine Breite
  selbst.
- **Schmales Sichtfeld (< 1280 px, Tailwind `xl`):** Beide Seitenleisten klappen
  automatisch auf ihre 56-px-Icon-Spalte ein, statt Inhalte zu verstecken
  (früher: Werkzeugleiste `hidden xl:block`, also komplett weg). Umgesetzt per
  `useIsNarrowViewport()` aus `lib/useNarrowViewport.ts` in `SidebarNav` und
  `RightToolsPanel`. **Regel:** Neue Seitenleisten MÜSSEN diesem Muster folgen
  (einklappen statt ausblenden) und dürfen die gespeicherte Nutzer-Präferenz
  nicht überschreiben — beim Wechsel auf breit wird sie wiederhergestellt.
- **Seitenleisten dürfen NIE per `hidden` verschwinden** – auch nicht mobil.
  Es gibt keine Ersatz-Navigation (kein Hamburger-Drawer); wird die linke Leiste
  ausgeblendet, ist die App auf schmalen Fenstern unbedienbar. Stattdessen immer
  auf die Icon-Spalte einklappen. Ausnahme bleiben nur Routen, die die zentrale
  Werkzeugleiste ohnehin nicht anbieten (siehe `pageWidthClass`/`pathname`).
- `pageWidthClass` ist `w-full` auf `/`, `/offline`, `/stats`, `/training` und
  sonst `max-w-2xl`. Neue Vollbild-Seiten MÜSSEN dort ergänzt werden.
- Höhen unterhalb des Headers rechnen mit zwei Variablen:
  `min-h-[calc(100vh_-_170px_-_var(--admin-console-h,0px))]`.
  `--admin-console-h` setzt die `AdminConsole` per `ResizeObserver`.
  **Regel:** Neue Vollflächen in der Mitte MÜSSEN diesen Ausdruck verwenden, sonst
  rutschen Inhalte unter die Konsole oder den Footer.
- **Angepinnte Blöcke im Diktat** kleben in einer Kette untereinander:

  | Block | Position | z-index |
  |---|---|---|
  | Mikrofon-/Aufnahme-Box | `sticky top-0`, setzt `--mic-pin-h` | `z-40` |
  | „🧩 Aktiver Baustein“ | `sticky top: var(--mic-pin-h)`, setzt `--active-template-pin-h` | `z-30` |
  | Diktat-Zeile (Befund/Arztbrief) | `sticky top: calc(var(--mic-pin-h) + var(--active-template-pin-h))` | `z-30` |

  Beide Höhen schreibt ein `ResizeObserver` als CSS-Variablen auf
  `document.documentElement`; fehlt ein Block, wird seine Variable auf `0px`
  gesetzt. **Regel:** Kommt ein weiterer angepinnter Block hinzu, hinten in die
  Kette einreihen und die `top`-Werte der nachfolgenden Blöcke um die neue
  Variable erweitern — sonst überdecken sich die Blöcke. Die angepinnten
  Wrapper brauchen außerdem den Seitenhintergrund (`bg-[rgb(var(--bg))]`) plus
  `-mx-3 px-3`, damit durchscrollender Text nicht an den Rändern sichtbar wird.
- **Diktat-Felder scrollen intern, sie wachsen nicht:** Die Editor-Klassen
  (`app/page.tsx`, `dictationEditorHeight` / `smallFieldHeightClass`) setzen
  `h-[max(10rem,calc(100vh_-_…))]` bzw. `max-h-[45vh]`; `overflow: auto` kommt
  aus `RichTextDictationEditor`. **Regel:** Neue Textfelder im Diktat MÜSSEN
  eine Obergrenze (`max-h-…` oder feste Höhe) bekommen — sonst wächst die Seite
  und die angepinnten Zeilen sowie die Exportieren-Leiste laufen aus dem Bild.
- Die Seitenleiste (`components/SidebarNav.tsx`) ist **EIN** Scrollbereich
  (Wrapper mit `overflow-y-auto`), der die Navigation und den unteren Block
  (Hilfe / Updates / Einstellungen, `sticky bottom-0 mt-auto`) enthält.
  **Regel:** Diese beiden Blöcke dürfen NICHT in getrennte Scroll-Container
  aufgeteilt werden — sonst verschiebt die Scrollleiste nur die oberen Einträge
  und die Icons stehen nicht mehr in einer Spalte. Eingeklappt
  (`COLLAPSED_WIDTH = 56`) tragen alle Einträge `justify-center px-2 py-2`;
  zusätzliche breite Inhalte (z. B. 28-px-Avatare) brechen die Spalte.
- **Einklapp-Griffe (Seitenleiste linker Rand, Werkzeugleiste rechter Rand):**
  16 px breite, volle Höhe abdeckende Trefferfläche (`w-4`, auf der jeweiligen
  Rahmenkante zentriert, `z-20`), darin ein immer sichtbarer Tab
  (`h-11 w-4 rounded-md border shadow-sm bg-white dark:bg-zinc-800`) mit
  14-px-Pfeil. Der Pfeil zeigt die **Fahrtrichtung der Kante**: links `‹` =
  einklappen, `›` = ausklappen — rechts spiegelbildlich `›` = einklappen,
  `‹` = ausklappen. Tab-Farbe `gray-300/400`, bei Hover und Tastatur-Fokus
  `blue-400/600`, während des Ziehens gefüllt `blue-50`. Klick klappt um,
  Ziehen ändert die Breite; `title`/`aria-label` benennen den Zustand.
  **Regel:** Ein-/Ausklappen MUSS immer zusätzlich per Pfeil oder Text
  erkennbar sein — ein dünner Strich allein ist zu unauffällig.

### z-index-Skala

| Ebene | Wert | Beispiel |
|---|---|---|
| Zieh-Griffe | `z-20` | Sidebar-/Panel-Griff |
| Dropdowns, Popover | `z-30` | Mikrofon-Einstellungen |
| Header, alte Seitenpanels | `z-40` | App-Header |
| Modals / Overlays | `z-50` | alle Dialoge, `bg-black/50` |
| Modal im Modal | `z-[60]` | Bestätigungen innerhalb eines Dialogs |
| Toast | `z-[70]` | Benachrichtigung oben |

**Regel:** Neue Overlays MÜSSEN `z-50` verwenden; höhere Werte nur mit Grund.
Die rechte Werkzeugleiste wird bei offenem Modal am **Slot** angehoben
(`slot.classList.toggle(...)`), weil `position: sticky` einen eigenen
Stacking-Kontext bildet — Z-Index auf den Kindern darin wirkt **nicht**.

---

## 7. Icons

Es gibt **keine Icon-Bibliothek**. Icons sind inline-SVG.

- Navigations- und Titelsymbole: 18 × 18, `strokeWidth="2"`, `stroke="currentColor"`,
  `fill="none"`, `aria-hidden="true"`.
- Schließen-Kreuz: 20 × 20.
- Symbol in dichten Leisten: 16 × 16.
- Richtungspfeile an Zieh-Griffen (z. B. Seitenleiste): 14 × 14,
  `strokeWidth="2.5"`.
- Die Werkzeugleiste nutzt Emojis (✨, 📁) als Abschnittssymbole.

**Regeln**

- Icons MÜSSEN `aria-hidden="true"` tragen. Die zugängliche Beschriftung liefert
  der Knopf über `aria-label` oder sichtbaren Text.
- Icon-only-Knöpfe MÜSSEN `aria-label` **und** `title` haben.
- Neue Icons SOLLEN dem Stil von `iconProps()` in `components/SidebarNav.tsx`
  folgen (runde Linienenden, 2 px Strichstärke).

---

## 8. Knöpfe

### Wann welche Variante?

| Einsatz | Variante |
|---|---|
| Auslösen/Speichern in einer Karte | `.btn-primary` |
| Standardaktion, Abbrechen, Filter | `.btn-outline` |
| Icon-Knopf in einer Leiste | `.btn-ghost` oder eigene Utility-Klasse |
| Löschen, Zurücksetzen | `.btn-outline` + `text-red-600` (es gibt **kein** `.btn-danger`) |
| Zustandsanzeige (an/aus) | `.btn-success` bzw. `.btn-outline` mit `aria-pressed` |
| Aktion in einer zentralen Ansicht | `.btn-outline` (siehe Kopfzeilen-Rezept) |

### Größen (Konvention, keine Klassen)

| Kontext | Klassen |
|---|---|
| Standard | `.btn` |
| Dichte Leiste, Werkzeugleiste | `.btn btn-outline text-xs py-2 px-2` |
| Kartenaktion | `.btn btn-primary text-sm py-1.5 px-3` |
| Kleiner Icon-Knopf | `inline-flex h-9 w-9 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400 dark:hover:bg-gray-700` |
| Schließen-Kreuz | `text-gray-500 hover:text-gray-700 dark:hover:text-gray-300` |

**Regeln**

- `.btn` MUSS verwendet werden; nur Icon-only-Knöpfe ohne Text dürfen direkt
  Utility-Klassen nutzen (weil `.btn` `px-4 py-2` erzwingt).
- Beschriftungen in Knöpfen sind **zentriert** (`justify-center text-center`),
  auch wenn der Knopf die volle Breite einnimmt. Linksbündiger Fließtext in
  gestapelten Knopf-Spalten gilt als Fehler.
- Icons und Text werden mit `gap-1.5`/`gap-2` getrennt.
- Ladezustände: `disabled` setzen und die Beschriftung ergänzen
  (`{saving ? 'Speichern…' : 'Speichern'}`). `.btn` liefert `disabled:opacity-50`
  und `cursor-not-allowed` bereits mit.
- Toggle-artige Knöpfe MÜSSEN `aria-pressed` setzen.
- **Toggle-artige Knöpfe behalten ihre Beschriftung** – ein- und ausgeschaltet
  ändert sich nur die Farbe (`.btn-success` ↔ `.btn-outline`). Die Beschriftung
  darf NICHT zwischen zwei Formulierungen wechseln (Beispiel: „🎯 Direkt-Diktat“
  bleibt „🎯 Direkt-Diktat“, nie „Ziel App →“). Ausnahme: echte Zustandswechsel,
  bei denen der Knopf eine andere Aktion auslöst (z. B. „Aufnahme starten“ →
  „Aufnahme stoppen“).
- Mindesthöhe für Maus/Stift: `h-8`, für Touch `h-9`.

---

## 9. Dark Mode

- Aktivierung ausschließlich über die Klasse `dark` am Root
  (`darkMode: 'class'` in `tailwind.config.ts`).
- Flächen, die Tokens nutzen (`.card`, `.input`, `.btn-outline`), sind bereits
  korrekt. Bei eigenen Utilities MÜSSEN beide Zustände gesetzt werden:
  `bg-white dark:bg-gray-800`, `text-gray-900 dark:text-gray-100`,
  `border-gray-200 dark:border-gray-700`.
- Für zurückgenommene Elemente: `dark:bg-gray-900` + `dark:text-gray-300`.
- Ein neuer Knopf gilt erst als fertig, wenn er hell **und** dunkel geprüft wurde.

---

## 10. Barrierefreiheit (MUSS)

1. Jeder Icon-only-Knopf hat `aria-label` und `title`.
2. Zustandsbehaftete Knöpfe setzen `aria-pressed`, Menüs `aria-haspopup` und
   `aria-expanded`.
3. Deaktivierte Aktionen werden über `disabled` ausgegraut, nicht nur optisch
   versteckt – `.btn` regelt die Optik.
4. Ausgegraute, aber sichtbare Bereiche werden mit
   `pointer-events-none opacity-60` deaktiviert (Muster der Werkzeugleiste).
   Wichtig: Ist der Bereich weiterhin per Tastatur erreichbar, MUSS zusätzlich
   `aria-hidden` gesetzt oder `disabled` an die Bedienelemente durchgereicht
   werden.
5. Rein dekorative Elemente bekommen `aria-hidden="true"`.
6. Fokus darf nie entfernt werden. Der globale `:focus-visible`-Ring genügt.

---

## 11. Zentrale Ansichten (`centralView`)

Die Mitte des Dashboards wird über `centralView` gesteuert. Der Typ liegt in
`components/SidebarNav.tsx`, gerendert wird in `app/page.tsx`.

**Aufbau einer Ansicht (MUSS so aussehen):**

```tsx
{centralView === 'meineAnsicht' && (
  <div className="card flex min-h-[calc(100vh_-_170px_-_var(--admin-console-h,0px))] flex-col">
    <CentralViewHeader
      title="Meine Ansicht"
      hint="Kurze Erklärung"                 // optional
      onClose={() => setCentralView('diktat')}
      icon={<svg … width="18" height="18" aria-hidden="true">…</svg>}
    >
      {/* optional: Tab-Leiste */}
    </CentralViewHeader>
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
      {/* Inhalt */}
    </div>
  </div>
)}
```

**Regeln**

- `CentralViewHeader` MUSS verwendet werden. Eigene Kopfzeilen sind nicht erlaubt.
- Das Schließen-Kreuz ist Teil des Headers und führt **immer** zurück zu
  `diktat`. Die Komponente setzt `aria-label` automatisch.
- Titelleiste darf Zusatzinhalt (Tabs, Status) nur über `children` aufnehmen.
- Ansichtswechsel laufen über `openHomePanel(router, pathname, view)` bzw.
  `setCentralView`; die Seitenleiste wird per `CENTRAL_VIEW_CHANGED_EVENT`
  informiert. Für Ansichten an anderen Routen wird zusätzlich die
  `sessionStorage`-Übergabe über `OPEN_PANEL_NOW_EVENT` genutzt.
- Ansichten MÜSSEN eine Berechtigungsprüfung in der Bedingung tragen
  (z. B. `&& isAdmin`, root nur mit `username === 'root'`).

---

## 12. Wo gehört eine neue Funktion hin?

Diese Zuordnung ist **verbindlich**. Sie verhindert, dass Funktionen an
zufälligen Stellen landen und Nutzer sie nicht finden.

### 12.1 Entscheidungstabelle

| Art der Funktion | Ort | Beispiel im Code |
|---|---|---|
| Hauptfunktion, ganzer Arbeitsbereich | **Linke Navigation**, oberer Block | Diktat, Offline-Diktat, Vorlagen, Wörterbuch |
| Nur für Admins / Sekretariat / root | **Linke Navigation**, Block unter der Überschrift **Admin** | Benutzer, Gruppen, Standard-Wörterbuch, Statistik, Training, Prompts, System-Einstellungen |
| Globale Info-/Hilfeseite | **Linke Navigation**, unterer Block | Hilfe, Updates |
| Persönliche Einstellung des Nutzers | **Einstellungen-Ansicht** (`centralView === 'settings'`) als Karte | Darstellung, Gruppe |
| Kontoaktion (Passwort, Melden, Abmelden) | **Einstellungen-Ansicht**, Karte „Aktionen“ | Passwort ändern, Problem melden, Abmelden |
| Steuert Aufnahme/Modus (Diktat) | **Diktat-Steuerleiste** (oberste Karte) | Aufnahmeknopf, Pegel, Medizinisch/Alltagssprache, Mikro-Einstellungen |
| Verändert das Dokument (Text, Blöcke, Format, Korrektur) | **Rechte Werkzeugleiste** | KI-Assistent, Rechtschreibkorrektur, Widerspruchsprüfung, Vorlagen |
| Wirkt auf **genau ein** Diktatfeld (Methodik/Befund/Zusammenfassung) | **Kopf des Diktat-Feldes** | Aktions-Buttons mit `targetField` = Feld (siehe 12.6) |
| Arbeitet **auf** dem Textfeld (Undo/Redo, Leeren) | **Kopf des Diktat-Feldes** | Rückgängig, Wiederherstellen, Feld leeren |
| Bringt den Text **aus dem Programm heraus** | **Exportieren-Leiste** (unterste Karte) | Kopieren, Word, PDF, Drucken, Direkt-Diktat |
| Eigenständige Verwaltungsfläche mit viel Inhalt | **Zentrale Ansicht** (`centralView`) | Benutzer, Gruppen, Formatierungen |
| Kurze, unterbrechende Rückfrage | **Modal** (Ausnahme, siehe 12.8) | Passwort, Problem melden, Bestätigung |

### 12.2 Flussdiagramm

```mermaid
flowchart TD
    A["Neue Funktion"] --> B{"Gehört sie zum<br/>Diktieren selbst?"}
    B -- ja --> C{"Verändert sie<br/>den Text?"}
    C -- "Ja, inhaltlich" --> D["Rechte Werkzeugleiste"]
    C -- "Ja, Bedienung<br/>Undo, Leeren" --> E["Kopf des Diktat-Feldes"]
    C -- "Nein, nur Steuerung" --> F["Diktat-Steuerleiste"]
    B -- nein --> G{"Verlässt der Text<br/>das Programm?"}
    G -- ja --> H["Exportieren-Leiste"]
    G -- nein --> I{"Ist es eine<br/>Nutzer-Einstellung?"}
    I -- ja --> J["Einstellungen-Ansicht"]
    I -- nein --> K{"Nur für Admins / root?"}
    K -- ja --> L["Linke Navigation,<br/>Block Admin"]
    K -- nein --> M{"Eigener Arbeitsbereich?"}
    M -- ja --> N["Linke Navigation,<br/>oberer Block"]
    M -- nein --> O{"Kurze Rückfrage?"}
    O -- ja --> P["Modal"]
    O -- nein --> Q["Hilfe-Ansicht<br/>oder Updates"]
```

### 12.3 Linke Navigation

- **Primärblock** (oben) = Hauptfunktionen, die das Diktieren selbst ausmachen.
  Hier MUSS eine neue Hauptfunktion einsortiert werden, nicht in ein Menü.
- **Admin-Block** (Überschrift „Admin“) = alles, was nur Admins, Sekretariat oder
  root sehen. Die Sichtbarkeit MUSS über `isAdmin`, `canViewAllDictations` bzw.
  `username === 'root'` abgesichert sein – die Eigenschaft wird **nicht** nur in
  `app/page.tsx` geprüft, sondern auch am Navigationseintrag.
- **Unterer Block** = Hilfe und Updates.
- Reihenfolge innerhalb eines Blocks: nach Häufigkeit, nicht alphabetisch.
- Neue Einträge MÜSSEN beide Zustände der Leiste bedienen (eingeklappt: nur Icon +
  `title`; ausgeklappt: Icon + Text mit `truncate`).
- Bezeichnungen SOLLEN aus einem oder zwei Wörtern bestehen.

### 12.4 Einstellungen-Ansicht

Hier landen **persönliche** Einstellungen. Faustregel: Betrifft es nur den
angemeldeten Nutzer und wirkt es dauerhaft, gehört es hierhin.

- Einstellungen MÜSSEN sofort wirken (kein separater „Speichern“-Knopf), das
  Muster ist die Karte in `components/UserPreferencesCard.tsx`.
- Sie MÜSSEN für den nächsten Login erhalten bleiben (localStorage und/oder
  `PATCH /api/users/settings`).
- Pro Einstellung eine Karte, links Beschriftung + Erklärung, rechts das
  Bedienelement.
- Destruktive oder seltene Kontoaktionen kommen in die Karte „Aktionen“ bzw. an
  das Ende der Ansicht.
- Einstellungen, die **alle** Nutzer betreffen, gehören **nicht** hierhin,
  sondern in die System-Einstellungen (root) oder in den Admin-Block.

### 12.5 Diktat-Steuerleiste (Kopf des Diktats)

- Nur Elemente, die die Aufnahme oder den Diktatmodus steuern.
- Einbau über `.toolbar-row`, Höhe über `toolbarControlHeightClass` (`h-9`).
- Kein Element, das den Text verändert – das wäre ein Werkzeug (12.6).

### 12.6 Rechte Werkzeugleiste (Werkzeuge)

- Alles, was den diktierten Text **inhaltlich** verändert: KI-Aktionen,
  Korrektur, Prüfungen, Vorlagen/Bausteine.
- Neuer Abschnitt = Konstante für die ID + Eintrag in `sections` + Karte mit
  dieser ID (Details in Abschnitt 13.2).
- Muss mit dem ausgegrauten Zustand außerhalb des Diktats umgehen können
  (`pointer-events-none opacity-60`).
- Keine Exportfunktionen – die haben in der Exportieren-Leiste zu stehen.

**Aufbau (von oben nach unten):**

| Abschnitt | ID | Inhalt |
|---|---|---|
| 🛠️ Funktion | `FUNCTIONS_PANEL_SECTION_ID` | benutzerdefinierte Aktions-Buttons, Rechtschreibkorrektur, Widerspruchsprüfung |
| 📁 Vorlagen | `TEMPLATES_PANEL_SECTION_ID` | Bausteine + Komplexbriefe (siehe unten) |
| ✨ Abschnitt/Brief bearbeiten | `KI_PANEL_SECTION_ID` | Umschalter (Befund: Abschnitt / Ganzes Textfeld / Ganzer Brief, Arztbrief: Abschnitt / Ganzer Brief) + freie Anfrage als Chat-Feld |

- Der Bereich **„Abschnitt/Brief bearbeiten“ ist angepinnt**: `RightToolsPanel`
  bekommt ihn über die Prop `pinned` und rendert ihn außerhalb des scrollenden
  Bereichs am unteren Rand. Beim Scrollen der übrigen Abschnitte bleibt er
  sichtbar.
- Die freie Anfrage ist **nicht** mehr Teil des Funktions-Abschnitts:
  `CustomActionButtons` wird dort mit `showAskInput={false}` eingebunden, im
  Bearbeiten-Bereich mit `showActions={false}` + `askComposer`.
- Ein optionaler, zeitkritischer Abschnitt (erkannter Baustein) steht ganz
  oben in `children` und wird bei Bedarf hervorgehoben (`highlight`).

#### Vorlagen-Bereich der Werkzeugleiste (`TemplatesToolbarPanel`)

Der Abschnitt „📁 Vorlagen“ besteht aus zwei Abschnitten, die **immer sichtbar**
sind (kein Einklappen, keine Umschalt-Buttons):

| Abschnitt | Symbol | Inhalt | Aktion beim Klick |
|---|---|---|---|
| Bausteine | `📋` | einfache Bausteine (persönlich `📋` / Abteilung `🏢`) | in das aktuelle Feld einfügen |
| Komplexbrief | `🧩` | Komplexbriefe mit Baustein-Anzahl | lädt den Komplexbrief (öffnet den Mehr-Baustein-Modus) |

- **Kopfzeile:** „📁 Vorlagen“ und das Suchfeld stehen in **einer** Zeile
  (Titel links, Suche rechts). Das Panel rendert die Überschrift selbst –
  `app/page.tsx` setzt KEINE eigene `<h3>` darüber.
- **Keine Zähler-Überschrift:** Die frühere Zeile `📋 Bausteine 12` ist entfernt;
  sie kostete nur Platz.
- **Eigener Scrollbereich:** Die Baustein-Liste ist auf `max-h-[8.5rem]`
  begrenzt (ca. vier Zeilen) und scrollt dann **intern**
  (`overflow-y-auto`). Dadurch entsteht keine Scrollleiste für die gesamte
  Werkzeugleiste. Neue Listen in diesem Panel folgen demselben Muster.
- Beschriftung: `Alle Bausteine` (kein Filter) bzw. der Ordnerpfad
  (`Gruppe / Ordner / Unterordner`). Bei aktivem Filter erscheint ein `✕` zum
  Aufheben. Eine Auswahl im Baum schließt das Dropdown wieder.
- Beim Öffnen des Bausteine-Abschnitts werden die Ordner einmalig geladen
  (`GET /api/templates/folders`), nicht erst beim Aufklappen.
- Im aufgeklappten Baum steht der persönliche Baum unter der Überschrift
  `👤 {username}`, darunter je Gruppe ein eigener Baum (`🏢 {Gruppenname}`) –
  die Gruppenbäume nur, solange `SHOW_SHARED_TEMPLATES` aktiv ist (siehe unten).
  Bäume sind über `treeId` getrennt – Ordner dürfen NICHT zwischen ihnen
  verschoben werden.
- Anlegen/Umbenennen/Löschen laufen über `FolderExplorer`
  (`components/FolderExplorer.tsx`). **In der Werkzeugleiste werden KEINE
  Ordner angelegt** – dort wird `allowCreate={false}` gesetzt; Anlegen gehört in
  die zentrale Ansicht „Vorlagen bearbeiten“. Umbenennen/Löschen sind dort
  weiterhin möglich.
- Verschieben per Drag & Drop: Bausteine/Komplexbriefe senden
  `text/x-template` = `{ templateId, scope }`, Ordner `text/x-folder` =
  `{ folderId, treeId }`. Beim Ablegen auf „Ohne Ordner“ kommt `folderId = -1`
  an → `null` schreiben (`PATCH /api/templates` bzw. `/api/templates/complex`).
- Nach jeder Ordner-Operation MUSS neu geladen werden: `loadFolders()` **und**
  `onTemplatesChanged()` – sonst zeigt der Baum die alte Zuordnung.

**Geteilte Bausteine (vorläufig aus)**

- Der Server liefert in `GET /api/templates` eigene **und** geteilte
  (Gruppen-/Abteilungs-)Bausteine. Ist ein eigener Baustein zusätzlich in eine
  Gruppe geteilt, erschien er dadurch doppelt in den Listen.
- Darum liefert `lib/templateScope.ts` mit `SHOW_SHARED_TEMPLATES = false`
  über `templatesListUrl()` vorerst `?scope=private`. Betroffene Ladestellen:
  `app/page.tsx` (`fetchTemplates` → Werkzeugleiste, Baustein-Palette,
  Komplex-Manager) und `components/TemplatesManager.tsx`.
- Solange `false`: keine Gruppen-Bäume in der Werkzeugleiste, kein
  `🏢`-Tab in `BausteinPalette`. Wiedereinschalten = Flag auf `true` setzen
  (danach Gruppen-Bausteine wieder bearbeit-/löschbar).
- **Regel:** Neue Vorlagen-Aktionen gehören in dieses Panel; kein zweiter,
  eigener Ordner-Baum. `FolderExplorer` und `lib/complexBriefFolders.ts`
  (`buildFolderTreeFromFlat`, `buildFolderPathMap`) sind dafür die Bausteine.
- **Baustein anlegen:** Rechts neben der Ordner-Auswahl schaltet ein kompakter
  `＋`-Knopf das Anlegen-Formular im Panel ein/aus (Name, Feld, `FolderSelect`
  mit `compact`, `TemplateRichTextEditor` in fester Höhe `h-32`, „＋ Anlegen“,
  „✕“). Gespeichert wird per `POST /api/templates` über `apiFetch`
  (Auth-Header inklusive); Formatierung geht als `formatRanges` mit. Danach
  `onTemplatesChanged()` + `templates-changed`. Freigabe für die Abteilung und
  das Einsortieren in Gruppen-Ordner bleiben der zentralen Verwaltung
  vorbehalten.

#### Zentrale Ansicht „Meine Textbausteine verwalten“ (`TemplatesManager`)

- Im `mode="manage"` (zentrale Ansicht `centralView === 'templates'`) werden die
  Bausteine als **klassischer Ordnerbaum** gezeigt, nicht als flache Liste:
  Ordner sind auf-/zuklappbar (`▶`/`▼`, `📁`/`📂`, Name, Anzahl inkl.
  Unterordner), Bausteine hängen als eingerückte Blätter darunter.
- **Komplexbriefe (🧩) stehen im selben Baum**, unter derselben Ordnerzuordnung
  (`complex_templates.folder_id`). Blattform: 🧩, Name, Badge „Komplexbrief“,
  Anzahl der Bausteine und darunter deren Namen. Laden/Bearbeiten/Löschen läuft
  weiterhin über den Komplexbrief-Bereich (Werkzeugleiste / Komplex-Manager).
- Reihenfolge im Knoten: erst Unterordner, dann Komplexbriefe, dann Bausteine
  (jeweils alphabetisch). Elemente ohne (bekannten) Ordner stehen am Ende in der
  Gruppe „Ohne Ordner“ (`ORPHAN_GROUP_KEY = -1`); die Zähler dort summieren
  Bausteine und Komplexbriefe.
- Der Zustand wird invertiert gehalten (`collapsedFolders`) – Standard ist
  **alles offen**, damit der Baum sofort vollständig sichtbar ist.
- Ordner kommen aus `GET /api/templates/folders` (flache Liste) und werden mit
  `buildFolderTreeFromFlat` zum Baum. Ordner lassen sich hier **umbenennen**
  (✎ → Inline-Eingabe, Enter speichert, Escape bricht ab) und **löschen**
  (× → Bestätigung). Ordner anlegen sowie Drag & Drop liegen im Vorlagen-Panel
  der Werkzeugleiste (`FolderExplorer`).
- Löschen fragt erst per `DELETE` **ohne** `deleteTemplates` die Baustein-Anzahl
  ab (Vorschau) und bietet dann „mit löschen“ bzw. „in Ohne Ordner
  verschieben“ an. Danach `fetchFolders()` + `fetchTemplates()` und
  `templates-changed` feuern, damit die Werkzeugleiste mitzieht.
- Die virtuelle Gruppe „Ohne Ordner“ (`ORPHAN_GROUP_KEY`) hat keine Aktionen.
- **Baustein anlegen:** `＋ Neuer Baustein` über der Baumspalte blendet das
  Anlegen-Formular **in der linken Spalte** ein (statt des Baums) – Name, Feld,
  `FolderSelect`, `TemplateRichTextEditor`, „+ Textbaustein hinzufügen“ /
  „Abbrechen“. Dasselbe Formular ist im `mode="create"` oben sichtbar
  (`renderCreateForm()`); nach erfolgreichem Anlegen schließt es sich und der
  Baum zeigt den neuen Baustein. Die rechte Spalte bleibt unverändert sichtbar.
- **Drag & Drop** (wie im Werkzeugleisten-Panel): Bausteine sind ziehbar
  (`text/x-template` = `{ templateId, scope }`; `scope: 'complex'` = Komplexbrief
  → `PATCH /api/templates/complex`) und werden auf eine Ordnerzeile oder
  „Ohne Ordner“/freien Hintergrund (`folderId = null`) gezogen
  (`PATCH /api/templates`). Ordner sind ziehbar (`text/x-folder` =
  `{ folderId, treeId: 'personal' }`) und werden in andere Ordner oder auf die
  oberste Ebene gezogen (`PUT /api/templates/folders`); Zyklen (Ordner in sich
  selbst/eigenen Unterordner) sind blockiert. Ziel-Ordnerzeile wird grün
  hervorgehoben; danach `fetchFolders()`/`fetchTemplates()` und
  `templates-changed`.
- Die Ordnerzuordnung eines einzelnen Bausteins ändert man alternativ über
  `FolderSelect` im Bearbeiten-Formular; danach wird `fetchTemplates()` neu geladen.
- `TemplatesToolbarPanel` hört ebenfalls auf `templates-changed` und lädt nur
  `loadFolders()` nach, damit die Ordnerbäume in beiden Ansichten synchron sind.
- **Höhe begrenzt, intern scrollen:** Die Karte dieser Ansicht trägt zusätzlich
  `max-h-[calc(100vh_-_170px_-_var(--admin-console-h,0px))]` + `overflow-hidden`
  (gleicher Ausdruck wie `min-h`). Ohne die Obergrenze zieht die lange Spalte
  „Abteilung (geteilt)“ die Karte in die Länge und der Speichern-Knopf rutscht
  aus dem Sichtfeld. Mit begrenzter Höhe scrollen Baum
  (`overflow-y-auto flex-1`) und Abteilungsliste intern; die Baum-Container
  brauchen die Kette `flex-1 min-h-0` bis zur Wurzel (`#templates-manager-root`
  deshalb **ohne** `h-full`, sonst ist `height: 100%` undefiniert).
- **Bearbeiten-Formular:** Der Rich-Text-Editor ist `flex-1 min-h-0 overflow-y-auto`
  (NICHT `h-full`) – mit `h-full` addieren sich Namenszeile und Aktionszeile
  zusätzlich und der Inhalt läuft über. Die Aktionszeile (`Speichern`/`Abbrechen`)
  ist `flex-shrink-0` am Ende der Spalte und dadurch immer sichtbar.

**Split-View: geteilte Abteilung (read-only)**

- Rechts neben dem eigenen Baum steht die Spalte `🏢 Abteilung (geteilt)`
  (Breite `w-[340px]`, `border-l`), sobald der Nutzer in Gruppen ist.
- Daten: `GET /api/templates?scope=group` → Gruppen-Einträge mit `groupId`,
  `groupName`, `addedBy`, `folderId`. Ordner je Gruppe aus
  `GET /api/templates/folders` (`tree.groups[].folders`).
- Aufbau: je Gruppe eine Überschrift, darin derselbe Ordnerbaum (nur
  auf-/zuklappen, kein Umbenennen/Löschen/Drag & Drop) und am Ende
  „Ohne Ordner“ (`sharedOrphanKey(groupId)`, getrennt vom linken Zähler).
- Bausteine zeigen „hinzugefügt von {addedBy}“ und eine Kopier-Aktion
  (📋 → `POST /api/templates`). Bei Namenskonflikt hängt der Client
  automatisch ` (Kopie)`, ` (Kopie 2)` … an.
- **Kein Schreiben in die Gruppe:** `add-entry`/`import-entries`
  (`/api/template-groups`) sind admin-only. Ändern/Import bleibt der
  Admin-Ansicht vorbehalten.
- `scope=group` ist bewusst ohne `+10000000`-ID-Offset (kein Merge, eigener
  State) – anders als die gemergte Ansicht in `app/page.tsx`.

#### Benutzerdefinierte Aktions-Buttons (`CustomActionButtons`)

Diese Knöpfe haben **zwei mögliche Orte**, gesteuert über `targetField` der
Aktion (`components/CustomActionsManager.tsx`, Spalte `custom_actions.target_field`):

| `targetField` | Ort | Verhalten |
|---|---|---|
| `current` | Abschnitt „🛠️ Funktion“ | wirkt auf das gerade aktive Feld |
| `all` | Abschnitt „🛠️ Funktion“ | bekommt alle drei Feldtexte zusammen |
| `methodik` \| `befund` \| `beurteilung` | **Kopf des jeweiligen Diktatfeldes** | liest und schreibt **ausschließlich** dieses Feld |

**Regeln**

- `scope="panel"` (Default) = Werkzeugleiste: zeigt nur `current` und `all`.
  Ausnahme: im **Arztbrief-Modus** (`currentField === 'transcript'`) wird
  zusätzlich `befund` gezeigt, weil es dort keine Feldkarten gibt und die Aktion
  sonst nirgends auftauchen würde.
- `scope="field"` = Feldkopf: zeigt nur die Aktionen des Feldes, für das die
  Komponente eingebunden ist. In diesem Modus wird KEIN „Aktionen“-Knopf
  gerendert und ohne passende Aktionen gar nichts (kein leerer Platzhalter).
- Feld-Knöpfe MÜSSEN ihr Ergebnis über `applyCustomActionResult(field, result)`
  in `app/page.tsx` zurückschreiben – nicht über das aktive Feld.
- Das Symbol eines Aktions-Buttons wird beim Anlegen/Bearbeiten gewählt:
  Raster (`EMOJI_OPTIONS`) **und** Freitext-Feld für ein eigenes Zeichen. Die
  Auswahl ist als eingebettetes Raster umgesetzt, NICHT als Popover – Popover
  werden im scrollenden Dialog (`overflow-y-auto`) abgeschnitten.
- Damit Emojis speicherbar sind, MUSS `custom_actions` auf `utf8mb4` stehen
  (`ensureUtf8mb4()` in `lib/customActionsDb.ts` rüstet das nach).

**Ergebnis-Verhalten** (`resultMode`, Spalte `custom_actions.result_mode`):
Der Arzt legt **je Knopf** fest, was nach dem Lauf passiert — Auswahl im
Anlegen- und Bearbeiten-Formular, Badge in der Liste:

| `resultMode` | Verhalten |
|---|---|
| `ask` (Default) | Ergebnis-Dialog „Kopieren / Schließen / Übernehmen“ |
| `apply` | Ergebnis ohne Rückfrage in den Text schreiben |
| `copy` | Ergebnis in die Zwischenablage, Text bleibt unverändert |

- Typ, Beschriftungen und Normalisierung stehen in
  `lib/customActionResultMode.ts` (`normalizeCustomActionResultMode` zieht
  unbekannte Werte auf `ask`, also auf das bisherige Verhalten).
- Ausgewertet wird an **einer** Stelle: `deliverResult` in
  `CustomActionButtons.tsx`. Der freie KI-Chat übergeht den gespeicherten Modus
  und übernimmt immer (`autoApplyResult`).
- **Wohin das Ergebnis geschrieben wird, entscheidet `writeWholeFieldResult`
  in `app/page.tsx`** — dieselbe Regel für KI-Chat (Textfeld/Brief) und
  Aktions-Knöpfe. Sie ersetzt die Blöcke des Feldes durch **einen**
  Freitext-Block, macht ihn aktiv und führt den Feld-State nach. Grund: Im
  Mehr-Baustein-Modus zeigt der Editor die Blöcke; ein Ergebnis, das nur im
  Feld-State landet, bleibt unsichtbar (gemeldet 28.10.2026 — „immer
  übernehmen“ tat nichts). Im **Einzelfeld** bleibt es beim Feld-State, dort
  ist er der sichtbare Text.
- Fehlt das Clipboard-Recht, fällt `copy` auf den Dialog zurück — lieber zeigen
  als verlieren. Nach dem Kopieren erscheint eine kurze Rückmeldung
  (`role="status"`).
- Neue Spalten brauchen **beide** Wege: `ensureResultModeColumn` in
  `lib/customActionsDb.ts` (faul beim ersten Zugriff) und Schritt 6c in
  `app/api/config/migrate/route.ts`. `CREATE TABLE IF NOT EXISTS` ergänzt bei
  bestehenden Tabellen keine Spalten.
#### Freie Anfrage: „Abschnitt/Brief bearbeiten…“

Die freie Anfrage steht im **angepinnten Abschnitt „✨ Abschnitt/Brief
bearbeiten“** unten rechts. Sie ist als mehrzeiliges Chat-Feld umgesetzt
(`askComposer`) und hat darüber einen Umschalter. Wie viele Knöpfe er zeigt,
entscheidet das Layout (`aiEditScopeOptionsForMode`):

- **Befund-Layout: drei Bereiche.** **Abschnitt** = der aktive Block,
  **Ganzes Textfeld** = alle Blöcke des aktiven Feldes, **Ganzer Brief** = der
  Haupttext (Befund). Die drei sind dort wirklich verschieden — es gibt drei
  Felder.
- **Arztbrief-Layout: zwei Bereiche.** **Abschnitt** und **Ganzer Brief**.
  „Ganzes Textfeld“ entfällt, weil es nur ein Feld gibt und dessen Text der
  Brief **ist**. Ein noch gewähltes Textfeld-Ziel wird beim Moduswechsel zum
  Brief, damit kein Modus ohne passenden Knopf aktiv bleibt.
- **Es ist immer genau ein Bereich aktiv.** Ein Klick auf den bereits aktiven
  Knopf ändert nichts — „alle aus“ gibt es nicht. So ist auf einen Blick klar,
  dass dieser Chat der Textbearbeitung dient. Der Zustand ist Farbe +
  `aria-pressed`, die Beschriftung bleibt konstant.
- **Der Bereich gilt nur für die getippte Anfrage.** Er liest und schreibt
  genau diesen Text. Das **Diktat** bleibt davon unberührt und hängt weiterhin
  normal an; nur ein offener Baustein arbeitet Äußerungen per KI ein.
- Aufgelöst wird der Bereich erst beim Absenden (`resolveAiEditTarget`): Dann
  zählt der **aktuelle** Block bzw. das **aktuelle** Feld, nicht der Stand beim
  Umschalten.
- Das `textarea` wächst mit dem Inhalt bis `160 px` (`max-h-40`) und scrollt
  danach intern. **Enter sendet**, **Shift+Enter** erzeugt einen Umbruch.
- **Diktat geht in dieses Feld, wenn es angeklickt wurde.** Ein Klick ins
  Chat-Feld setzt das Diktat-Ziel (`dictationSink`), ein Klick in ein
  Diktatfeld setzt es zurück. Solange es gesetzt ist, zeigt die Karte
  „🎙️ Diktat geht in dieses Feld“. Ein **geleertes** Feld gibt das Ziel wieder
  frei — nach dem Absenden gehört das Mikrofon also wieder dem Brief.
  Kein `document.activeElement`-Test: Der Aufnahme-Knopf stiehlt den Fokus; das
  Ziel wird beim Aufnahme-Start festgehalten und gilt für die ganze Aufnahme.
  Im Chat-Modus läuft **kein** Baustein-Lebenszyklus (keine Vorlagen, keine
  Klammern, keine Einarbeitung), der Textlauf ist direkt der Feldinhalt.
- **Abgeschickt wird per Sprachbefehl „fertig“** (dieselbe Liste wie beim
  Baustein: `isOnlyBausteinCloseCommand`). Bewusst **nicht** automatisch pro
  Chunk: Der VAD schneidet an Sprechpausen (bei `VOXTRAL_LOCAL_URL2` nach
  250 ms), eine längere Anweisung käme in Stücken an und jeder Teil löste einen
  eigenen Modellaufruf aus. Das Befehlswort selbst wird **nicht** angehängt;
  „fertig“ beendet außerdem die Aufnahme und setzt das Diktat-Ziel zurück.
  Technisch: die Seite erhöht `submitToken`, `CustomActionButtons` sendet im
  Effekt (dort liegt `askAi`).
- Der runde Senden-Knopf nutzt `--primary-600`; solange das Feld leer ist, ist
  er deaktiviert. Umrahmt wird das Feld von einem `rounded-2xl`-Container, der
  bei Fokus blau aufleuchtet.
- Die gespeicherten Aktionen stehen im Abschnitt „Funktion“; das frühere
  Zahnrad neben der Eingabe entfällt im Chat-Feld. Das Verwalten-Zahnrad sitzt
  in der Kopfzeile des Funktions-Abschnitts.
- Die Anfrage liest und schreibt den gewählten Bereich und wird **nicht**
  gespeichert.
- **Das Ergebnis ersetzt sofort** (`autoApplyResult`): kein Dialog mit
  „Kopieren / Schließen / Übernehmen“. Im Chat ist der Ablauf eindeutig, die
  Rückfrage wäre nur ein zusätzlicher Klick. Bei den gespeicherten Aktionen
  gilt der **je Knopf** eingestellte Modus `resultMode`:
  `ask` (Dialog, Voreinstellung), `apply` (sofort übernehmen), `copy` (in die
  Zwischenablage, Text bleibt unverändert).
- Der Feld-State wird beim Übernehmen **immer** nachgeführt: Der Einzel-Modus
  zeigt `value`, nicht `block.currentText`. Ohne das blieb „Übernehmen“ ohne
  sichtbare Wirkung (gemeldet 28.10.2026).
- Das Ziel wird beim Übernehmen **neu** aufgelöst (`resolveAiEditTarget`),
  nicht aus dem Render-Stand: Zwischen Absenden und Übernehmen kann der Block
  gewechselt haben.
- **Verlauf (`lib/aiChatHistory`).** Über dem Eingabefeld steht ein
  zugeklappter Streifen „🕘 Verlauf (n)“. Aufgeklappt zeigt er die letzten
  Anweisungen (neueste zuerst) mit Zeit, Ergebnis-Kennzeichen (✓ / 📋 / ✗) und
  der Anweisung; ein Klick holt sie **zurück ins Eingabefeld**. „Verlauf
  leeren“ steht am Fuß der Liste.
  - Höchstens `AI_CHAT_HISTORY_LIMIT` (20) Einträge, gespeichert in
    `localStorage` unter `schreibdienst:ai-chat-history`.
  - Dieselbe Anweisung direkt hintereinander wird **ersetzt**, nicht doppelt
    geführt.
  - Gespeichert wird nur **was gefragt** wurde und **was damit passierte**,
    nicht das Modellergebnis (lang, Patiententext, im Verlauf nutzlos).
  - Der Verlauf wird erst nach dem Mount geladen (`useEffect`): Im
    Server-Render gibt es kein `localStorage`, ein anderer Stand beim
    Hydratisieren würde die Seite neu aufbauen.
  - Nur im Chat-Feld (`askComposer`), nicht in der kompakten Eingabe des
    Funktions-Abschnitts.
- **Nach der Ausführung** erscheint im Werkzeugleisten-Bereich die Rückfrage
  „Aktion für später speichern?“ mit `Ja`/`Nein`. `Ja` öffnet den
  Verwalten-Dialog mit vorbefülltem Prompt (`initialPrompt`), sodass nur noch
  ein Titel vergeben werden muss.
- Nur im `scope="panel"`. Im Feldkopf gibt es keine freie Eingabe.
- **Modell:** Aktions-Buttons und freie Anfrage nutzen `customActionLlmProvider`
  (+ `customActionOpenaiModel`/`customActionMistralModel`), einstellbar in den
  System-Einstellungen unter „Aktionen (KI)“. Ohne Auswahl gilt die allgemeine
  KI-Korrektur-Konfiguration. Der Endpunkt meldet ein Anbieter-Limit (HTTP 429)
  als verständlichen deutschen Satz inklusive Provider/Modell.
- Neue Felder mit eigenen Aktionen: `CustomActionButtons` mit
  `scope="field" currentField="…"` in den Feldkopf der Karte setzen und
  `getText`/`onResult` auf dieses Feld verdrahten.
- Die Aktions-Buttons liegen im Diktatfeld nur im **Befund-Modus** (die drei
  Felder existieren nur dort).

### 12.7 Exportieren-Leiste

Hierhin gehört **jede** Funktion, die das Ergebnis aus dem Programm
herausbefördert oder einem anderen Programm übergibt: Zwischenablage,
Datei-Export, Druck, Übergabe an die Ziel-App.

- Eine einzige Zeile; Knöpfe teilen sich die Breite (`flex-1 min-w-0`) und
  kürzen ihre Beschriftung (`truncate`) statt umzubrechen.
- Ein Knopf MUSS `disabled` sein, wenn nichts zu exportieren ist
  (`!getDocumentFullText() && !showMultiBausteinMode`).
- Neue Exportwege werden rechts an bestehende angehängt, nicht umsortiert.

### 12.8 Zentrale Ansicht oder Modal?

```mermaid
flowchart TD
    A["Neue Fläche"] --> B{"Unterbricht sie<br/>einen laufenden Vorgang?"}
    B -- ja --> C["Modal"]
    B -- nein --> D{"Passt der Inhalt in<br/>eine einzelne Karte?"}
    D -- nein --> E["Zentrale Ansicht"]
    D -- ja --> F{"Ändert sie Nutzerdaten?"}
    F -- ja --> G["Zentrale Ansicht"]
    F -- nein --> H["Karte in einer<br/>bestehenden Ansicht"]
```

- **Zentrale Ansicht** = Standardfall. Aufbau nach Abschnitt 11, inklusive
  `CentralViewHeader` mit Schließen-Kreuz.
- **Modal** = nur kurze Rückfragen (Bestätigung, Passwort, Meldung).
  Es MUSS schließen lassen (Kreuz, Escape oder Klick auf den Hintergrund).

### 12.9 Neue Route (Seite außerhalb des Dashboards)

Nur wenn die Funktion keinen Bezug zum Diktat-Arbeitsbereich hat (z. B. Offline,
Statistik, Training).

1. Seite unter `app/<route>/page.tsx` anlegen.
2. `pageWidthClass` in `components/ClientLayout.tsx` ergänzen, wenn die Seite
   die volle Breite braucht.
3. Eintrag in der linken Navigation über `Link` (nicht `openHomePanel`).
4. Bei `.next`-Typfehlern: `npx next build` regeneriert die Route-Typen
   (`experimental.typedRoutes`).
5. **Ein Schließen-Kreuz rechts neben dem `h1` MUSS vorhanden sein** und immer
   zurück zum Diktat (`/`) führen – sonst kommt man nur über die Seitenleiste
   zurück. Muster: `components/LegalPageCloseButton.tsx` (ein `Link`, damit die
   Seite ein Server-Component mit `metadata` bleibt).

---

## 13. Rezepte: „Wie füge ich … hinzu?“

### 13.1 Knopf in der Kopfzeile einer zentralen Ansicht

Zusatzinhalte gehören in `children` des `CentralViewHeader`:

```tsx
<CentralViewHeader title="Gruppen" onClose={() => setCentralView('diktat')} icon={…}>
  <div className="flex rounded-lg bg-gray-100 p-0.5 text-xs dark:bg-gray-800">
    <button type="button" onClick={…} className="rounded-md px-3 py-1 transition-all …">
      Gruppen
    </button>
  </div>
</CentralViewHeader>
```

### 13.2 Knopf in der rechten Werkzeugleiste

1. Abschnitts-ID als Konstante anlegen (`app/page.tsx`, Muster
   `KI_PANEL_SECTION_ID` / `FUNCTIONS_PANEL_SECTION_ID`).
2. Eintrag in `sections` von `RightToolsPanel` ergänzen (Icon + Label für die
   eingeklappte Leiste). Die Reihenfolge dort ist: erkannter Baustein (falls
   vorhanden), Funktion, Vorlagen, Abschnitt/Brief bearbeiten.
3. Karte mit dieser ID rendern. Für einen dauerhaft sichtbaren Abschnitt wie
   „Abschnitt/Brief bearbeiten“ die `pinned`-Prop von `RightToolsPanel` verwenden, statt
   die Karte in `children` zu legen:

```tsx
<div id={MEINE_ID} className="card">
  <div className="card-body py-3">
    <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-gray-900 dark:text-gray-100">
      🧩 Mein Abschnitt
    </h3>
    <button className="btn btn-outline text-xs py-2 w-full">Aktion</button>
  </div>
</div>
```

Die Leiste ist außerhalb des Diktats sichtbar, aber ausgegraut
(`pointer-events-none opacity-60`). Neue Abschnitte MÜSSEN damit umgehen können.

### 13.3 Neuer Eintrag in der linken Navigation / neue zentrale Ansicht

1. `CentralView`-Union in `components/SidebarNav.tsx` erweitern.
2. Panel-Liste in `app/page.tsx` (Zeile mit `panel === 'diktat' || …`) ergänzen,
   sonst wird die Ansicht aus `sessionStorage` ignoriert.
3. Navigationseintrag mit `linkItemClass(...)` und den Standard-Icon-Maßen
   anlegen; bei eingeklappter Leiste `title` setzen und den Text weglassen.
4. In `app/page.tsx` den Renderblock nach Abschnitt 11 ergänzen.
5. Sichtbarkeit einschränken (Admin/root), falls nötig.

### 13.4 Aktion in einer Einstellungs-Karte

Bestehendes Muster aus `components/UserPreferencesCard.tsx`: Karte
`rounded-xl border border-[rgb(var(--border))] p-4`, Zeile
`flex flex-wrap items-center justify-between gap-3`, rechts
`<select>`/`<button>`. Aktionslisten nutzen `overflow-hidden rounded-xl border`
mit Zeilen `flex w-full items-center gap-3 border-b px-4 py-3 text-left text-sm hover:bg-gray-50 dark:hover:bg-gray-800`.

### 13.5 Knopf in der Diktat-Steuerleiste

- Immer innerhalb `.toolbar-row`.
- Kein `min-w-0`/`shrink-0` vergessen.
- Höhe mit `toolbarControlHeightClass` (`h-9`) abstimmen, statt sie zu setzen.
- Beschriftungen dürfen `truncate` tragen, damit die Leiste nicht umbricht.

### 13.6 Modal / Dialog

```tsx
<div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 overflow-y-auto">
  <div className="card w-full max-w-lg my-8 flex flex-col max-h-[calc(100vh-4rem)]">
    <div className="flex items-center justify-between border-b border-[rgb(var(--border))] p-4">
      <h2>…</h2>
      <button type="button" onClick={onClose} aria-label="… schließen" title="Schließen" className="text-gray-500 hover:text-gray-700 dark:hover:text-gray-300">…</button>
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto p-4">…</div>
  </div>
</div>
```

- Nur für kurze, unterbrechende Interaktionen (Bestätigung, Passwort, Melden).
  Verwaltungsfunktionen gehören in eine zentrale Ansicht.
- Immer per `createPortal(…, document.body)`, wenn der Auslöser in einem
  scrollenden Bereich liegt.

---

## 14. Rückmeldungen und Zustände

- **Erfolg/Fehler** in Karten:
  `rounded-xl px-4 py-2 text-sm` mit
  `bg-green-50 text-green-600 dark:bg-green-900/20 dark:text-green-400` bzw.
  `bg-red-50 text-red-600 dark:bg-red-900/20 dark:text-red-400`.
- **Warnung:** `bg-amber-50 text-amber-700` mit Token-Rahmen.
- **Leerzustand:** zentrierter `text-xs text-gray-400 dark:text-gray-500`-Text in
  der Karte, z. B. „Noch keine Einträge“.
- **Laden:** `Lade …` als Text oder Spinner.
- Meldungen SOLLEN sich nach einer Aktion wieder zurücksetzen, nicht dauerhaft
  stehen bleiben.

---

## 15. Do & Don't

| Do | Don't |
|---|---|
| `border-[rgb(var(--border))]` | `border-gray-200` (außer bewusst im Dark Mode gespiegelt) |
| `.btn btn-outline` | Eigenes Styling für eine Standardschaltfläche |
| `CentralViewHeader` | Eigene Kopfzeile mit eigenem X |
| Emoji als Karten-Icon in der Werkzeugleiste | Icon-Bibliothek nachinstallieren |
| Deutsche, nutzerorientierte Beschriftung | Technische Begriffe im UI |
| `min-h-[calc(100vh_-_170px_-_var(--admin-console-h,0px))]` | Feste `h-screen`-Werte in zentralen Ansichten |
| Ergebnisse in `centralView` | Neues Modal für eine Verwaltungsfunktion |
| Export in der Exportieren-Leiste | Export-Knopf in der Werkzeugleiste oder im Header |
| Admin-Funktion im Block „Admin“ der Navigation | Admin-Knopf im Diktat-Header oder in den Einstellungen |
| Neue Nutzer-Einstellung als Karte in den Einstellungen | Nutzer-Einstellung in einer zentralen Admin-Ansicht |

---

## 16. Checkliste für Reviews

- [ ] **Ort nach Abschnitt 12 bestimmt** (Navigation, Einstellungen, Werkzeugleiste, Exportieren-Leiste, zentrale Ansicht oder Modal)?
- [ ] Vorhandene Klassen/Vorlagen verwendet (Abschnitt 3, 13)?
- [ ] Tokens statt Hex-Werte?
- [ ] Dark Mode geprüft?
- [ ] Icon-only-Knopf mit `aria-label` + `title`?
- [ ] Zustandsknopf mit `aria-pressed`?
- [ ] Lade-/Deaktiviert-Zustand sichtbar?
- [ ] Layout-Variablen (`--admin-console-h`, 170 px) berücksichtigt?
- [ ] `z-index` aus der Skala (Abschnitt 6)?
- [ ] Schließen-Kreuz vorhanden, wenn es ein Fenster ist?
- [ ] `npx tsc --noEmit` und `npx jest` grün?

---

## 17. Bekannte Lücken

Bewusst **nicht** standardisiert – bei Bedarf zuerst hier ergänzen, dann umsetzen:

- Keine `.btn-danger`- und keine Größenklassen (`btn-sm`/`btn-lg`).
- Keine zentrale Icon-Bibliothek.
- Keine Komponente für Tab-Leisten (Muster wiederholt sich in
  `CentralViewHeader`-Children, `groupAdminTab`, `FormattingRulesViewer`).
- Keine Toast-/Benachrichtigungskomponente (nur `z-[70]`-Toast in `app/page.tsx`).
- Keine definierte Formularvalidierungs-Darstellung (aktuell nur Textfarben).
- Keine Breakpoint-Dokumentation für Offline-Diktat und Training.
- Die Zuordnung in Abschnitt 12 ist noch nicht als Code erzwungen; sie lebt von
  Reviews. Grenzfälle, die dort nicht vorkommen, SOLLEN dort ergänzt werden,
  bevor eine neue Ablageort-Konvention entsteht.
