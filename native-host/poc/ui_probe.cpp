// ui_probe.cpp - UIAutomation-Lese-Proof-of-Concept fuer den Schreibdienst
//
// Zweck:
//   Vor einem echten Umbau des Injectors pruefen, ob die Ziel-Apps
//   (MELSALVO KIS/RIS, CcpIT, Word, ...) ueberhaupt ueber UIAutomation
//   auslesbare Felder liefern. Ergebnis entscheidet, ob wir UIA als
//   Lese-Kanal verwenden koennen oder auf Clipboard/OCR ausweichen muessen.
//
// Vorgehen:
//   1. Dieses Programm bauen (siehe BUILD.md im selben Ordner).
//   2. In MELSALVO ein Feld fokussieren (z. B. Patientename, Befundtext).
//   3. ui_probe.exe starten (optional mit Argument "-tree" fuer den ganzen
//      Fenster-Baum statt nur den fokussierten Zweig).
//   4. Die Ausgabe zeigt pro Feld: ControlType, Name, AutomationId, ClassName
//      und - falls lesbar - den aktuellen Wert (ValuePattern / TextPattern).
//
// Wenn Werte erscheinen -> UIA-Lesen ist machbar.
// Wenn nur leere Felder/Strukturen erscheinen -> Fallback noetig.

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <uiautomation.h>
#include <oleauto.h>

#include <cstdio>
#include <cwchar>
#include <string>

// ─── Hilfsfunktionen ────────────────────────────────────────────

static std::wstring wideFromBstr(BSTR b) {
    if (!b) return L"";
    return std::wstring(b, SysStringLen(b));
}

// ControlType-IDs in lesbare Namen uebersetzen (Auswahl relevanter Typen).
static const wchar_t* controlTypeName(int ct) {
    switch (ct) {
        case UIA_ButtonControlTypeId: return L"Button";
        case UIA_CheckBoxControlTypeId: return L"CheckBox";
        case UIA_ComboBoxControlTypeId: return L"ComboBox";
        case UIA_EditControlTypeId: return L"Edit";
        case UIA_HyperlinkControlTypeId: return L"Hyperlink";
        case UIA_ImageControlTypeId: return L"Image";
        case UIA_ListItemControlTypeId: return L"ListItem";
        case UIA_ListControlTypeId: return L"List";
        case UIA_MenuControlTypeId: return L"Menu";
        case UIA_MenuBarControlTypeId: return L"MenuBar";
        case UIA_MenuItemControlTypeId: return L"MenuItem";
        case UIA_ProgressBarControlTypeId: return L"ProgressBar";
        case UIA_RadioButtonControlTypeId: return L"RadioButton";
        case UIA_ScrollBarControlTypeId: return L"ScrollBar";
        case UIA_SliderControlTypeId: return L"Slider";
        case UIA_SpinnerControlTypeId: return L"Spinner";
        case UIA_StatusBarControlTypeId: return L"StatusBar";
        case UIA_TabControlTypeId: return L"Tab";
        case UIA_TabItemControlTypeId: return L"TabItem";
        case UIA_TextControlTypeId: return L"Text";
        case UIA_ToolBarControlTypeId: return L"ToolBar";
        case UIA_ToolTipControlTypeId: return L"ToolTip";
        case UIA_TreeControlTypeId: return L"Tree";
        case UIA_TreeItemControlTypeId: return L"TreeItem";
        case UIA_WindowControlTypeId: return L"Window";
        case UIA_DataGridControlTypeId: return L"DataGrid";
        case UIA_DataItemControlTypeId: return L"DataItem";
        case UIA_GroupControlTypeId: return L"Group";
        case UIA_DocumentControlTypeId: return L"Document";
        default: return L"?";
    }
}

// Wert eines Elements lesen: erst ValuePattern (Edit-Felder), sonst TextPattern.
// Liefert true, wenn ein lesbarer Wert gefunden wurde.
static bool readElementValue(IUIAutomationElement* el, std::wstring& outValue) {
    outValue.clear();

    // 1) ValuePattern (typisch fuer einzeilige Edit-Felder)
    SAFEARRAY* patterns = nullptr;
    if (SUCCEEDED(el->get_CurrentPatternsSupported(&patterns)) && patterns) {
        int lb = 0, ub = 0;
        SafeArrayGetLBound(patterns, 1, &lb);
        SafeArrayGetUBound(patterns, 1, &ub);
        bool hasValue = false, hasText = false;
        for (int i = lb; i <= ub; ++i) {
            int* pid = nullptr;
            SafeArrayGetElement(patterns, &i, &pid);
            if (!pid) continue;
            if (*pid == UIA_ValuePatternId) hasValue = true;
            if (*pid == UIA_TextPatternId) hasText = true;
        }
        SafeArrayDestroy(patterns);

        if (hasValue) {
            IUnknown* pat = nullptr;
            if (SUCCEEDED(el->GetCurrentPattern(UIA_ValuePatternId, &pat)) && pat) {
                IUIAutomationValuePattern* vp = nullptr;
                if (SUCCEEDED(pat->QueryInterface(__uuidof(IUIAutomationValuePattern), (void**)&vp)) && vp) {
                    BSTR val = nullptr;
                    if (SUCCEEDED(vp->get_CurrentValue(&val))) {
                        outValue = wideFromBstr(val);
                    }
                    if (val) SysFreeString(val);
                    vp->Release();
                }
                pat->Release();
                if (!outValue.empty()) return true;
            }
        }

        if (hasText) {
            IUnknown* pat = nullptr;
            if (SUCCEEDED(el->GetCurrentPattern(UIA_TextPatternId, &pat)) && pat) {
                IUIAutomationTextPattern* tp = nullptr;
                if (SUCCEEDED(pat->QueryInterface(__uuidof(IUIAutomationTextPattern), (void**)&tp)) && tp) {
                    IUIAutomationTextRange* range = nullptr;
                    if (SUCCEEDED(tp->get_DocumentRange(&range)) && range) {
                        BSTR txt = nullptr;
                        if (SUCCEEDED(range->GetText(-1, &txt))) {
                            outValue = wideFromBstr(txt);
                        }
                        if (txt) SysFreeString(txt);
                        range->Release();
                    }
                    tp->Release();
                }
                pat->Release();
                if (!outValue.empty()) return true;
            }
        }
    }
    return false;
}

static void dumpElement(IUIAutomation* uia, IUIAutomationElement* el, int depth) {
    if (!el) return;

    int ct = 0;
    el->get_CurrentControlType(&ct);
    BSTR name = nullptr, autoId = nullptr, cls = nullptr;
    el->get_CurrentName(&name);
    el->get_CurrentAutomationId(&autoId);
    el->get_CurrentClassName(&cls);

    std::wstring value;
    bool hasValue = readElementValue(el, value);

    // Nur Zeilen mit lesbarem Wert oder sinnvoller Beschriftung ausgeben,
    // sonst wird die Ausgabe zu Rauschen.
    std::wstring wName = wideFromBstr(name);
    if (hasValue || !wName.empty()) {
        for (int i = 0; i < depth; ++i) wprintf(L"  ");
        wprintf(L"[%s] name=\"%ls\" autoId=\"%ls\" class=\"%ls\"%ls\n",
                controlTypeName(ct),
                wName.c_str(),
                wideFromBstr(autoId).c_str(),
                wideFromBstr(cls).c_str(),
                hasValue ? L"  <== WERT LESBAR" : L"");
        if (hasValue) {
            // Wert ggf. auf 200 Zeichen kuerzen fuer Uebersichtlichkeit
            std::wstring shown = value.size() > 200 ? value.substr(0, 200) + L"..." : value;
            for (int i = 0; i < depth; ++i) wprintf(L"  ");
            wprintf(L"    value=\"%ls\"\n", shown.c_str());
        }
    }

    if (name) SysFreeString(name);
    if (autoId) SysFreeString(autoId);
    if (cls) SysFreeString(cls);

    // Kinder durchlaufen (Tiefe begrenzen, damit es nicht haengt)
    if (depth < 12) {
        IUIAutomationTreeWalker* walker = nullptr;
        if (SUCCEEDED(uia->get_RawViewWalker(&walker)) && walker) {
            IUIAutomationElement* child = nullptr;
            walker->GetFirstChildElement(el, &child);
            while (child) {
                dumpElement(uia, child, depth + 1);
                IUIAutomationElement* next = nullptr;
                walker->GetNextSiblingElement(child, &next);
                child->Release();
                child = next;
            }
            walker->Release();
        }
    }
}

int wmain(int argc, wchar_t** argv) {
    bool fullTree = false;
    for (int i = 1; i < argc; ++i) {
        if (wcscmp(argv[i], L"-tree") == 0 || wcscmp(argv[i], L"--tree") == 0)
            fullTree = true;
    }

    SetConsoleOutputCP(CP_UTF8);

    if (FAILED(CoInitialize(nullptr))) {
        wprintf(L"Fehler: CoInitialize fehlgeschlagen.\n");
        return 1;
    }

    IUIAutomation* uia = nullptr;
    HRESULT hr = CoCreateInstance(__uuidof(CUIAutomation), nullptr,
                                  CLSCTX_INPROC_SERVER,
                                  __uuidof(IUIAutomation), (void**)&uia);
    if (FAILED(hr) || !uia) {
        wprintf(L"Fehler: UIAutomation nicht verfuegbar (hr=0x%08X).\n", (unsigned)hr);
        CoUninitialize();
        return 1;
    }

    wprintf(L"=== UIAutomation Lese-Probe ===\n");
    wprintf(L"Modus: %ls\n\n", fullTree ? L"kompletter Fenster-Baum (-tree)"
                                        : L"fokussiertes Element + Geschwister");
    wprintf(L"Starte in 3 Sekunden - jetzt Zielfeld in MELSALVO fokussieren...\n");
    Sleep(3000);

    if (fullTree) {
        HWND hwnd = GetForegroundWindow();
        IUIAutomationElement* root = nullptr;
        if (SUCCEEDED(uia->ElementFromHandle(hwnd, &root)) && root) {
            dumpElement(uia, root, 0);
            root->Release();
        } else {
            wprintf(L"ElementFromHandle fehlgeschlagen.\n");
        }
    } else {
        IUIAutomationElement* focused = nullptr;
        if (SUCCEEDED(uia->GetFocusedElement(&focused)) && focused) {
            wprintf(L"-- Fokussiertes Element --\n");
            dumpElement(uia, focused, 0);

            // Geschwister im selben Container mit ausgeben (typisch fuer
            // Formularfelder nebeneinander).
            IUIAutomationTreeWalker* walker = nullptr;
            if (SUCCEEDED(uia->get_RawViewWalker(&walker)) && walker) {
                IUIAutomationElement* parent = nullptr;
                walker->GetParentElement(focused, &parent);
                if (parent) {
                    wprintf(L"\n-- Eltern-Container (alle Felder) --\n");
                    dumpElement(uia, parent, 0);
                    parent->Release();
                }
                walker->Release();
            }
            focused->Release();
        } else {
            wprintf(L"GetFocusedElement fehlgeschlagen - bitte ein Feld fokussieren.\n");
        }
    }

    wprintf(L"\nFertig. Erscheint 'WERT LESBAR' mit Inhalt, ist UIA-Lesen moeglich.\n");

    uia->Release();
    CoUninitialize();
    return 0;
}
