# UIAutomation-Lese-Probe (Proof-of-Concept)

Dieser Ordner enthaelt ein kleines, eigenstaendiges Windows-Programm
(`ui_probe.cpp`), das **nichts am Schreibdienst-Injektor aendert**. Es prueft
nur, ob die Ziel-Apps (MELSALVO KIS/RIS, CcpIT, Word, ...) ueber
UIAutomation ueberhaupt auslesbare Felder liefern.

Das ist die Entscheidungsbasis fuer die Frage:
> Koennen wir Felder per UIA auslesen, oder brauchen wir Clipboard/OCR als Fallback?

## Bauen (auf einem Windows-PC)

Voraussetzung: ein C++-Compiler (MSVC ueber Visual Studio Build Tools, oder MinGW).

### Mit Visual Studio Build Tools (empfohlen)

In einer „Developer Command Prompt"-Eingabeaufforderung:

```bat
cd native-host\poc
cmake -S . -B build
cmake --build build --config Release
```

Die fertige Datei liegt unter `build\Release\ui_probe.exe`.

### Mit MinGW (g++)

```bat
g++ -O2 -municode ui_probe.cpp -o ui_probe.exe -luiautomationcore -lole32 -loleaut32 -luser32
```

(`-municode` ermoeglicht `wmain` als Entry-Point.)

## Ausfuehren

1. `ui_probe.exe` starten. Es zaehlt 3 Sekunden herunter.
2. **Innerhalb dieser 3 Sekunden** in MELSALVO das gewuenschte Feld anklicken
   (z. B. Patientename, Befundtext-Feld).
3. Das Programm gibt alle Felder rund um das fokussierte Element aus.

Varianten:

```bat
ui_probe.exe            :: fokussiertes Element + Eltern-Container
ui_probe.exe -tree      :: kompletter Fenster-Baum des aktiven Fensters
```

## Ergebnis lesen

- Zeile mit **`<== WERT LESBAR`** und `value="..."`  ->  UIA-Lesen funktioniert fuer dieses Feld.
- Feld ohne `WERT LESBAR` (nur Name/Struktur)  ->  dieser Feldtyp liefert keinen
  Wert ueber UIA; dafuer waere ein anderer Kanal (Clipboard / OCR) noetig.

Bitte die Ausgabe (gerne per Screenshot / Text) fuer MELSALVO KIS **und** RIS
sowie ein Word-Feld dokumentieren. Danach entscheiden wir, wie der
Lese-Kanal im Injektor gebaut wird.
