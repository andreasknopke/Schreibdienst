"use client";

import { useEffect, useMemo, useRef, useState } from 'react';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { OnChangePlugin } from '@lexical/react/LexicalOnChangePlugin';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import {
  $isElementNode,
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_LOW,
  INSERT_LINE_BREAK_COMMAND,
  KEY_ENTER_COMMAND,
  type LexicalNode,
  LineBreakNode,
  ParagraphNode,
  TextNode,
} from 'lexical';
import {
  buildRichTextHtml,
  buildRichTextSegments,
  type RichTextFormatRange,
  type RichTextSelection,
} from '@/lib/richTextFormatting';
import { getNodeOffset, findTextPosition } from '@/lib/domTextOffsets';
import { splitBracketOptions, findBracketAt } from '@/lib/bracketOptionSplit';
import { parsePhonemeMarks } from '@/lib/audioPhoneticMatch';

interface RichTextDictationEditorProps {
  editorRef: React.RefObject<HTMLDivElement | null>;
  value: string;
  formats: RichTextFormatRange[];
  selection?: RichTextSelection | null;
  className?: string;
  placeholder?: string;
  readOnly?: boolean;
  onChange: (value: string, editor: HTMLDivElement, formats?: RichTextFormatRange[]) => void;
  onSelectionChange: (editor: HTMLDivElement) => void;
  onFocus?: (editor: HTMLDivElement) => void;
  onBlur?: () => void;
  onWordDoubleClick?: (info: { word: string; start: number; end: number; clientX: number; clientY: number }, editor: HTMLDivElement) => void;
}

interface LastAppliedState {
  value: string;
  formatSignature: string;
}

const lexicalTheme = {
  text: {
    bold: 'font-bold',
    italic: 'italic',
    underline: 'underline',
    strikethrough: 'line-through',
    underlineStrikethrough: 'underline line-through',
  },
};

function getEditorText(editor: HTMLDivElement): string {
  return editor.textContent ?? '';
}

function resolveSelection(root: HTMLDivElement): RichTextSelection | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return null;

  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return null;
  }

  const start = getNodeOffset(root, range.startContainer, range.startOffset);
  const end = getNodeOffset(root, range.endContainer, range.endOffset);
  return {
    start,
    end,
    direction: selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset ? 'backward' : 'none',
  };
}

function restoreSelection(root: HTMLDivElement, selection: RichTextSelection | null | undefined) {
  if (!selection) return;
  const startPosition = findTextPosition(root, selection.start);
  const endPosition = findTextPosition(root, selection.end);
  if (!startPosition || !endPosition) return;

  const range = document.createRange();
  range.setStart(startPosition.node, startPosition.offset);
  range.setEnd(endPosition.node, endPosition.offset);

  const currentSelection = window.getSelection();
  if (!currentSelection) return;
  currentSelection.removeAllRanges();
  currentSelection.addRange(range);
}

function applySegmentFormatting(node: TextNode, segment: RichTextFormatRange) {
  if (segment.bold) {
    node.toggleFormat('bold');
  }
  if (segment.italic) {
    node.toggleFormat('italic');
  }
  if (segment.underline) {
    node.toggleFormat('underline');
  }
}

interface PhonemeEditorRange {
  start: number;
  end: number;
  original: string;
  replacement: string;
}

/**
 * Hängt einen Textabschnitt an den Absatz an und faltet dabei
 * Phonem-Korrektur-Marker `⟦orig→new⟧` zu einem kursiven `new`-Wort zusammen.
 * Die Original-Info wandert in die Range-Liste (für den Hover-Titel), sodass der
 * gespeicherte/exportierte Text sauber bleibt.
 */
function appendFragmentWithMarks(
  paragraph: ParagraphNode,
  fragment: string,
  segment: RichTextFormatRange,
  state: { text: string; ranges: PhonemeEditorRange[] },
) {
  if (!fragment) return;
  // Marker als eigene Tokens abspalten; parsePhonemeMarks erkennt sie am Anfang.
  const parts = fragment.split(/(⟦[^⟦⟧→]*→[^⟦⟧→]*⟧)/g);
  for (const part of parts) {
    if (!part) continue;
    const marks = parsePhonemeMarks(part);
    if (marks.length === 1 && marks[0].start === 0 && marks[0].end === part.length) {
      const { original, replacement } = marks[0];
      const start = state.text.length;
      const node = $createTextNode(replacement);
      applySegmentFormatting(node, segment);
      node.toggleFormat('italic');
      paragraph.append(node);
      state.text += replacement;
      state.ranges.push({ start, end: state.text.length, original, replacement });
    } else {
      const node = $createTextNode(part);
      applySegmentFormatting(node, segment);
      paragraph.append(node);
      state.text += part;
    }
  }
}

function writeContentToEditor(value: string, formats: RichTextFormatRange[]): PhonemeEditorRange[] {
  const root = $getRoot();
  root.clear();

  const paragraph = $createParagraphNode();
  const segments = buildRichTextSegments(value, formats);
  const state: { text: string; ranges: PhonemeEditorRange[] } = { text: '', ranges: [] };

  if (segments.length === 0) {
    paragraph.append($createTextNode(''));
    root.append(paragraph);
    return state.ranges;
  }

  for (const segment of segments) {
    const fragments = segment.text.split('\n');
    for (let index = 0; index < fragments.length; index += 1) {
      appendFragmentWithMarks(paragraph, fragments[index], segment, state);

      if (index < fragments.length - 1) {
        paragraph.append($createLineBreakNode());
        state.text += '\n';
      }
    }
  }

  root.append(paragraph);
  return state.ranges;
}

/**
 * Zeigt beim Hover über ein phonetisch ersetztes Wort einen Tooltip mit dem
 * ursprünglichen Voxtral-Wort und der Phonem-Wörterbuch-Variante.
 */
function PhonemeHoverPlugin({ rangesRef }: { rangesRef: React.MutableRefObject<PhonemeEditorRange[]> }) {
  const [editor] = useLexicalComposerContext();
  const [tip, setTip] = useState<{ x: number; y: number; original: string; replacement: string } | null>(null);

  useEffect(() => {
    let root: HTMLDivElement | null = null;

    const onMove = (e: MouseEvent) => {
      const ranges = rangesRef.current;
      if (!root || !ranges || ranges.length === 0) {
        setTip((prev) => (prev ? null : prev));
        return;
      }
      const doc: any = document;
      let container: Node | null = null;
      let offset = 0;
      if (typeof doc.caretRangeFromPoint === 'function') {
        const r = doc.caretRangeFromPoint(e.clientX, e.clientY);
        if (r) { container = r.startContainer; offset = r.startOffset; }
      } else if (typeof doc.caretPositionFromPoint === 'function') {
        const p = doc.caretPositionFromPoint(e.clientX, e.clientY);
        if (p) { container = p.offsetNode; offset = p.offset; }
      }
      if (!container || !root.contains(container)) {
        setTip((prev) => (prev ? null : prev));
        return;
      }
      const logical = getNodeOffset(root, container, offset);
      const hit = ranges.find((r) => logical >= r.start && logical <= r.end);
      if (hit) {
        setTip((prev) => (prev && prev.original === hit.original && prev.replacement === hit.replacement
          ? prev
          : { x: e.clientX, y: e.clientY, original: hit.original, replacement: hit.replacement }));
      } else {
        setTip((prev) => (prev ? null : prev));
      }
    };

    const onLeave = () => setTip((prev) => (prev ? null : prev));

    const unregister = editor.registerRootListener((el) => {
      if (root) {
        root.removeEventListener('mousemove', onMove);
        root.removeEventListener('mouseleave', onLeave);
      }
      root = el as HTMLDivElement | null;
      if (root) {
        root.addEventListener('mousemove', onMove);
        root.addEventListener('mouseleave', onLeave);
      }
    });

    return () => {
      unregister();
      if (root) {
        root.removeEventListener('mousemove', onMove);
        root.removeEventListener('mouseleave', onLeave);
      }
    };
  }, [editor, rangesRef]);

  if (!tip) return null;
  return (
    <div
      className="pointer-events-none fixed z-[70] max-w-xs rounded border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 shadow-lg dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
      style={{ left: tip.x + 12, top: tip.y + 16 }}
    >
      <span className="italic text-red-600 dark:text-red-400">{tip.replacement}</span>
      <span className="mx-1 text-gray-400">→</span>
      <span>ersetzt „{tip.original}"</span>
    </div>
  );
}

function extractTextAndFormatsFromLexicalNode(
  node: LexicalNode,
  state: { text: string; formats: RichTextFormatRange[] },
) {
  if (node instanceof TextNode) {
    const text = node.getTextContent();
    if (!text) {
      return;
    }

    const start = state.text.length;
    state.text += text;
    const end = state.text.length;

    if (node.hasFormat('bold') || node.hasFormat('italic') || node.hasFormat('underline')) {
      state.formats.push({
        start,
        end,
        bold: node.hasFormat('bold') || undefined,
        italic: node.hasFormat('italic') || undefined,
        underline: node.hasFormat('underline') || undefined,
      });
    }
    return;
  }

  if (node instanceof LineBreakNode) {
    state.text += '\n';
    return;
  }

  const children = $isElementNode(node) ? node.getChildren() : [];
  children.forEach((child) => extractTextAndFormatsFromLexicalNode(child, state));

  if (node instanceof ParagraphNode) {
    state.text += '\n';
  }
}

function extractTextAndFormatsFromEditor(): { text: string; formats: RichTextFormatRange[] } {
  const root = $getRoot();
  const state = { text: '', formats: [] as RichTextFormatRange[] };
  const children = root.getChildren();

  children.forEach((child, index) => {
    extractTextAndFormatsFromLexicalNode(child, state);
    if (child instanceof ParagraphNode && index === children.length - 1 && state.text.endsWith('\n')) {
      state.text = state.text.slice(0, -1);
    }
  });

  return {
    text: state.text,
    formats: state.formats,
  };
}

function getFormatsForSelection(formats: RichTextFormatRange[], start: number, end: number): RichTextFormatRange[] {
  return formats
    .filter((range) => range.end > start && range.start < end)
    .map((range) => ({
      ...range,
      start: Math.max(range.start, start) - start,
      end: Math.min(range.end, end) - start,
    }));
}

function buildClipboardHtml(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"></head><body>${html}</body></html>`;
}

function RootBindingPlugin({
  editorRef,
  readOnly,
}: {
  editorRef: React.RefObject<HTMLDivElement | null>;
  readOnly: boolean;
}) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    editor.setEditable(!readOnly);
  }, [editor, readOnly]);

  useEffect(() => {
    return editor.registerRootListener((rootElement) => {
      editorRef.current = rootElement as HTMLDivElement | null;
    });
  }, [editor, editorRef]);

  return null;
}

function ExternalStateSyncPlugin({
  value,
  formats,
  selection,
  lastAppliedRef,
  suppressOnChangeRef,
  phonemeRangesRef,
}: {
  value: string;
  formats: RichTextFormatRange[];
  selection?: RichTextSelection | null;
  lastAppliedRef: React.MutableRefObject<LastAppliedState>;
  suppressOnChangeRef: React.MutableRefObject<boolean>;
  phonemeRangesRef: React.MutableRefObject<PhonemeEditorRange[]>;
}) {
  const [editor] = useLexicalComposerContext();
  const formatSignature = useMemo(() => JSON.stringify(formats), [formats]);
  const selectionRef = useRef(selection);

  // selection via Ref, nicht als Dependency → verhindert Cursor-Springen
  // durch restoreSelection bei jeder Cursor-Bewegung
  useEffect(() => {
    selectionRef.current = selection;
  }, [selection]);

  useEffect(() => {
    const lastApplied = lastAppliedRef.current;

    if (lastApplied.value === value && lastApplied.formatSignature === formatSignature) {
      // Inhalt unverändert → Browser/Lexical native Selection belassen,
      // kein restoreSelection nötig
      return;
    }

    suppressOnChangeRef.current = true;
    editor.update(() => {
      phonemeRangesRef.current = writeContentToEditor(value, formats);
    });
    lastAppliedRef.current = { value, formatSignature };

    queueMicrotask(() => {
      const rootElement = editor.getRootElement() as HTMLDivElement | null;
      if (rootElement) {
        const stillHasFocus = rootElement === document.activeElement || rootElement.contains(document.activeElement);
        // WICHTIG: Auch bei nicht fokussiertem Editor restaurieren, solange er
        // readOnly ist (z.B. waehrend der laufenden Aufnahme). Nach einem
        // externen Schreibvorgang (Diktat-Chunk) kollabiert die DOM-Selection
        // sonst auf Position 0. Diese 0-Selection wuerde danach von Selection-
        // Handlern (Focus/MouseUp) als Einfuegepunkt uebernommen, sodass neue
        // Diktat-Saetze am ANFANG statt am Ende erscheinen (falsche Reihenfolge).
        if (stillHasFocus || !editor.isEditable()) {
          restoreSelection(rootElement, selectionRef.current ?? {
            start: value.length,
            end: value.length,
            direction: 'none',
          });
        }
      }
    });
  // selection bewusst NICHT als Dependency – verhindert unnötige Effekt-Ausführung
  // bei Cursor-Bewegungen
  }, [editor, formatSignature, formats, lastAppliedRef, suppressOnChangeRef, value]);

  return null;
}

function EnterKeyPlugin() {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    return editor.registerCommand(
      KEY_ENTER_COMMAND,
      (event) => {
        event?.preventDefault();
        editor.dispatchCommand(INSERT_LINE_BREAK_COMMAND, false);
        return true;
      },
      COMMAND_PRIORITY_LOW,
    );
  }, [editor]);

  return null;
}

// ─── Bracket Highlight (mehrere Editoren via Shared-Highlight-Singleton) ───
// Farben: erste Option blau, zweite lila, dritte+ petrol
// Unterstützt rekursive Verschachtelung: [A/B mit [B1/B2]/C]
// Verschachtelte Klammern erhalten einen neutralen Hintergrund.

const BRACKET_OPT_COUNT = 3;
const BRACKET_OPT_NAMES = ['bracket-opt-0', 'bracket-opt-1', 'bracket-opt-2'];
const BRACKET_NESTED_BOX_NAME = 'bracket-nested-box';

interface BracketRangeEntry {
  ranges: Range[][]; // pro Highlight-Name ein Array
  dirty: boolean;
}

const bracketEntries = new Map<number, BracketRangeEntry>();
const bracketOptHighlights: (Highlight | null)[] = [null, null, null];
let bracketNestedBoxHighlight: Highlight | null = null;
let nextBracketEntryId = 0;
let bracketRebuildPending = false;

function ensureBracketOptHighlights(): Highlight[] {
  if (typeof CSS === 'undefined' || !CSS.highlights) return [];
  const result: Highlight[] = [];
  for (let i = 0; i < BRACKET_OPT_COUNT; i++) {
    if (!bracketOptHighlights[i]) {
      bracketOptHighlights[i] = new Highlight();
      CSS.highlights.set(BRACKET_OPT_NAMES[i], bracketOptHighlights[i]!);
    }
    result.push(bracketOptHighlights[i]!);
  }
  return result;
}

function ensureNestedBoxHighlight(): Highlight | null {
  if (typeof CSS === 'undefined' || !CSS.highlights) return null;
  if (!bracketNestedBoxHighlight) {
    bracketNestedBoxHighlight = new Highlight();
    CSS.highlights.set(BRACKET_NESTED_BOX_NAME, bracketNestedBoxHighlight);
  }
  return bracketNestedBoxHighlight;
}

function scheduleBracketRebuild() {
  if (bracketRebuildPending) return;
  bracketRebuildPending = true;
  requestAnimationFrame(() => {
    bracketRebuildPending = false;
    const highlights = ensureBracketOptHighlights();
    const nestedBox = ensureNestedBoxHighlight();
    if (highlights.length === 0) return;
    for (const h of highlights) h.clear();
    nestedBox?.clear();
    for (const entry of bracketEntries.values()) {
      if (!entry.dirty) continue;
      for (let i = 0; i < BRACKET_OPT_COUNT && i < entry.ranges.length; i++) {
        for (const range of entry.ranges[i]) {
          try { highlights[i].add(range); } catch { /* ignore */ }
        }
      }
      if (nestedBox && entry.ranges.length > BRACKET_OPT_COUNT) {
        for (const range of entry.ranges[BRACKET_OPT_COUNT]) {
          try { nestedBox.add(range); } catch { /* ignore */ }
        }
      }
    }
  });
}

/**
 * Findet den zu einer öffnenden Klammer an Position `start` gehörigen
 * ausbalancierten Schließer. Gibt den Index NACH der schließenden Klammer
 * zurück, oder -1 wenn nicht gefunden.
 */
function findBalancedClose(text: string, start: number): number {
  let depth = 1;
  let i = start + 1;
  while (i < text.length && depth > 0) {
    if (text[i] === '[') depth++;
    else if (text[i] === ']') depth--;
    i++;
  }
  return depth === 0 ? i : -1;
}

/**
 * Hebt Optionen in [eckigen Klammern] mehrfarbig hervor:
 *   [Option A/Option B/Option C] → blau / lila / petrol
 * Nutzt die CSS Custom Highlight API – keine DOM-Manipulation.
 * Singleton: alle Editor-Instanzen teilen sich die Highlight-Objekte.
 */
function BracketHighlightPlugin() {
  const [editor] = useLexicalComposerContext();
  const entryIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof CSS === 'undefined' || !CSS.highlights) return;
    const entryId = nextBracketEntryId++;
    entryIdRef.current = entryId;

    const entry: BracketRangeEntry = {
      ranges: [
        new Array<Range>(), // 0: option 0
        new Array<Range>(), // 1: option 1
        new Array<Range>(), // 2: option 2
        new Array<Range>(), // 3: nested bracket box background
      ],
      dirty: false,
    };
    bracketEntries.set(entryId, entry);

    function processNode(node: Text): void {
      const text = node.textContent || '';

      function addRange(start: number, end: number, bucket: number): void {
        try {
          const range = new Range();
          range.setStart(node, start);
          range.setEnd(node, end);
          entry.ranges[bucket].push(range);
        } catch {
          // Range ungültig
        }
      }

      function walkBracket(openIdx: number): number {
        // Doppelte Klammer [[...]] = Mehrfachauswahl: äußere Klammer mit
        // findBracketAt überspringen, Inhalt ist der Text zwischen [[ und ]].
        const multiBracket = text[openIdx + 1] === '[' ? findBracketAt(text, openIdx) : null;
        if (multiBracket && multiBracket.isMulti) {
          const inner = text.slice(multiBracket.innerStart, multiBracket.innerEnd);
          const options = splitBracketOptions(inner);

          for (let optIdx = 0; optIdx < options.length; optIdx++) {
            const { text: optText, start } = options[optIdx];
            const optStart = multiBracket.innerStart + start;
            const optEnd = optStart + optText.length;
            const highlightIdx = optIdx % BRACKET_OPT_COUNT;
            addRange(optStart, optEnd, highlightIdx);
          }
          return multiBracket.closeEnd;
        }

        const closeIdx = findBalancedClose(text, openIdx);
        if (closeIdx === -1) return openIdx + 1;

        const innerStart = openIdx + 1;
        const inner = text.slice(innerStart, closeIdx - 1);
        const options = splitBracketOptions(inner);

        for (let optIdx = 0; optIdx < options.length; optIdx++) {
          const { text: optText, start } = options[optIdx];
          const optStart = openIdx + 1 + start;
          const optEnd = optStart + optText.length;
          const highlightIdx = optIdx % BRACKET_OPT_COUNT;

          addRange(optStart, optEnd, highlightIdx);

          // Innerhalb einer Option nach weiteren Klammern suchen.
          let innerSearch = optStart;
          while (innerSearch < optEnd) {
            const nestedOpen = text.indexOf('[', innerSearch);
            if (nestedOpen === -1 || nestedOpen >= optEnd) break;

            const nestedClose = findBalancedClose(text, nestedOpen);
            if (nestedClose === -1 || nestedClose > optEnd) {
              innerSearch = nestedOpen + 1;
              continue;
            }

            // Markiert die gesamte innere Klammer mit einem neutralen
            // Hintergrund, damit sie als separate Entscheidungsebene erkennbar ist.
            addRange(nestedOpen, nestedClose, 3);

            innerSearch = nestedClose;
          }
        }

        return closeIdx;
      }

      let i = 0;
      while (i < text.length) {
        const openIdx = text.indexOf('[', i);
        if (openIdx === -1) break;
        i = walkBracket(openIdx);
      }
    }

    let walkScheduled = false;

    const performWalk = () => {
      walkScheduled = false;
      for (const arr of entry.ranges) arr.length = 0;
      const root = editor.getRootElement();
      if (!root) {
        entry.dirty = false;
        return;
      }

      const treeWalker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node: Text | null;
      while ((node = treeWalker.nextNode() as Text | null)) {
        processNode(node);
      }

      entry.dirty = true;
      scheduleBracketRebuild();
    };

    // DOM-Walk in den rAF-Batch verschieben: pro Frame höchstens ein Walk,
    // auch wenn mehrere Update-Events eintreffen (z. B. pro Tastendruck).
    // Beim Walk wird ohnehin der aktuelle DOM-Zustand gelesen – Zwischenstände
    // innerhalb desselben Frames sind nicht sichtbar und können übersprungen
    // werden. Das hält die Texteingabe auch bei großen Dokumenten flüssig.
    const update = () => {
      if (walkScheduled) return;
      walkScheduled = true;
      requestAnimationFrame(performWalk);
    };

    const unregister = editor.registerUpdateListener(() => {
      update();
    });

    update();

    return () => {
      unregister();
      bracketEntries.delete(entryId);
      scheduleBracketRebuild();
    };
  }, [editor]);

  return null;
}

function EditorSurface({
  className,
  placeholder,
  value,
  formats,
  onSelectionChange,
  onFocus,
  onBlur,
  onWordDoubleClick,
}: {
  className: string;
  placeholder?: string;
  value: string;
  formats: RichTextFormatRange[];
  onSelectionChange: (editor: HTMLDivElement) => void;
  onFocus?: (editor: HTMLDivElement) => void;
  onBlur?: () => void;
  onWordDoubleClick?: (info: { word: string; start: number; end: number; clientX: number; clientY: number }, editor: HTMLDivElement) => void;
}) {
  const [editor] = useLexicalComposerContext();

  return (
    <RichTextPlugin
      contentEditable={
        <ContentEditable
          className={className}
          onFocus={(event) => onFocus?.(event.currentTarget)}
          onBlur={onBlur}
          onKeyUp={(event) => onSelectionChange(event.currentTarget)}
          onMouseUp={(event) => onSelectionChange(event.currentTarget)}
          onClick={(event) => onSelectionChange(event.currentTarget)}
          onDoubleClick={(event) => {
            if (!onWordDoubleClick) return;
            const rootElement = event.currentTarget;
            const sel = window.getSelection();
            if (!sel || sel.rangeCount === 0) return;
            const range = sel.getRangeAt(0);
            if (!rootElement.contains(range.startContainer) || !rootElement.contains(range.endContainer)) return;
            const word = sel.toString().trim();
            if (!word || /[\s]/.test(word)) return;
            const start = getNodeOffset(rootElement, range.startContainer, range.startOffset);
            const end = getNodeOffset(rootElement, range.endContainer, range.endOffset);
            onWordDoubleClick({ word, start, end, clientX: event.clientX, clientY: event.clientY }, rootElement);
          }}
          onCopy={(event) => {
            const resolvedSelection = resolveSelection(event.currentTarget);
            if (!resolvedSelection || resolvedSelection.start === resolvedSelection.end) return;

            const start = Math.min(resolvedSelection.start, resolvedSelection.end);
            const end = Math.max(resolvedSelection.start, resolvedSelection.end);
            const selectedText = value.slice(start, end).normalize('NFC');
            const selectedFormats = getFormatsForSelection(formats, start, end);
            const selectedHtml = buildRichTextHtml(selectedText, selectedFormats).normalize('NFC');

            event.preventDefault();
            event.clipboardData.setData('text/plain', selectedText);
            event.clipboardData.setData('text/html', buildClipboardHtml(selectedHtml));
          }}
          spellCheck={false}
          style={{ whiteSpace: 'pre-wrap', resize: 'vertical', overflow: 'auto' }}
        />
      }
      placeholder={
        placeholder ? (
          <div className="pointer-events-none absolute left-3 top-3 text-sm text-gray-400 dark:text-gray-500">
            {placeholder}
          </div>
        ) : null
      }
      ErrorBoundary={LexicalErrorBoundary}
    />
  );
}

export default function RichTextDictationEditor({
  editorRef,
  value,
  formats,
  selection,
  className = '',
  placeholder,
  readOnly = false,
  onChange,
  onSelectionChange,
  onFocus,
  onBlur,
  onWordDoubleClick,
}: RichTextDictationEditorProps) {
  const lastAppliedRef = useRef<LastAppliedState>({ value: '', formatSignature: '[]' });
  const suppressOnChangeRef = useRef(false);
  const phonemeRangesRef = useRef<PhonemeEditorRange[]>([]);
  const formatSignature = useMemo(() => JSON.stringify(formats), [formats]);
  const initialConfig = useMemo(() => ({
    namespace: 'schreibdienst-rich-text',
    onError: (error: Error) => {
      throw error;
    },
    theme: lexicalTheme,
    editable: !readOnly,
    nodes: [ParagraphNode, TextNode, LineBreakNode],
    editorState: () => {
      phonemeRangesRef.current = writeContentToEditor(value, formats);
      lastAppliedRef.current = { value, formatSignature };
    },
  }), [formatSignature, formats, readOnly, value]);

  return (
    <div className="relative flex flex-col flex-1 min-h-0">
      <div
        className="pointer-events-none absolute bottom-2 right-2 z-10 h-3 w-3 opacity-70"
        style={{
          backgroundImage: 'linear-gradient(135deg, transparent 0 42%, currentColor 42% 50%, transparent 50% 64%, currentColor 64% 72%, transparent 72% 100%)',
        }}
      />
      <LexicalComposer initialConfig={initialConfig}>
        <RootBindingPlugin editorRef={editorRef} readOnly={readOnly} />
        <ExternalStateSyncPlugin
          value={value}
          formats={formats}
          selection={selection}
          lastAppliedRef={lastAppliedRef}
          suppressOnChangeRef={suppressOnChangeRef}
          phonemeRangesRef={phonemeRangesRef}
        />
        <EnterKeyPlugin />
        <BracketHighlightPlugin />
        <PhonemeHoverPlugin rangesRef={phonemeRangesRef} />
        <HistoryPlugin />
        <OnChangePlugin
          ignoreSelectionChange={true}
          onChange={(editorState, editor) => {
            if (suppressOnChangeRef.current) {
              suppressOnChangeRef.current = false;
              return;
            }

            const rootElement = editor.getRootElement() as HTMLDivElement | null;
            if (!rootElement) {
              return;
            }

            const nextState = editorState.read(() => extractTextAndFormatsFromEditor());
            const nextFormatSignature = JSON.stringify(nextState.formats);
            // Robustes Suppression-Fallback: Ein von ExternalStateSyncPlugin
            // geschriebener Zustand wird NICHT als Benutzer-Eingabe behandelt.
            // Das verhindert, dass bei schnell aufeinanderfolgenden Diktat-
            // Commits eine zweite (nicht mehr gesuppte) onChange die DOM-
            // Selection (die nach dem Rewrite kurz auf 0 steht) als
            // Einfuegepunkt in den App-State uebernimmt.
            if (
              nextState.text === lastAppliedRef.current.value
              && nextFormatSignature === lastAppliedRef.current.formatSignature
            ) {
              return;
            }
            lastAppliedRef.current = { value: nextState.text, formatSignature: nextFormatSignature };
            onChange(nextState.text, rootElement, nextState.formats);
          }}
        />
        <EditorSurface
          className={className}
          placeholder={placeholder}
          value={value}
          formats={formats}
          onSelectionChange={onSelectionChange}
          onFocus={onFocus}
          onBlur={onBlur}
          onWordDoubleClick={onWordDoubleClick}
        />
      </LexicalComposer>
    </div>
  );
}

export function getRichTextSelection(editor: HTMLDivElement): RichTextSelection | null {
  return resolveSelection(editor);
}
