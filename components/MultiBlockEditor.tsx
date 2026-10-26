'use client';

import type { EditorBlock } from '@/lib/editorBlocks';
import type { RichTextFormatRange, RichTextSelection } from '@/lib/richTextFormatting';
import RichTextDictationEditor from '@/components/RichTextDictationEditor';
import { type RefObject } from 'react';

interface MultiBlockEditorProps {
  blocks: EditorBlock[];
  activeBlockId: string | null;
  editorRef: RefObject<HTMLDivElement | null>;
  value: string;
  /** Global field-level format ranges (used for the active block). */
  fieldFormats: RichTextFormatRange[];
  selection: RichTextSelection | null;
  className: string;
  isProcessing: boolean;
  recording: boolean;
  focused: boolean;
  showPersistentCaret: boolean;
  caretPosition: { top: number; left: number; height: number; visible: boolean };
  placeholder: string;
  onBlockActivate: (blockId: string) => void;
  onDeleteBlock: (blockId: string) => void;
  onReorderBlocks: (blockIds: string[]) => void;
  onChange: (value: string, editor: HTMLDivElement, formats?: RichTextFormatRange[]) => void;
  onFocus: (editor: HTMLDivElement) => void;
  onBlur: () => void;
  onSelectionChange: (editor: HTMLDivElement) => void;
  onWordDoubleClick: (info: { word: string; start: number; end: number; clientX: number; clientY: number }, editor: HTMLDivElement) => void;
  /**
   * Block, in dessen Text gerade **eingearbeitet** wird (`null` = keiner).
   *
   * Diktat landet dann nicht im Feld, sondern geht an das Modell. Ohne Anzeige
   * sieht der Arzt nicht, warum sein Text umgeschrieben wird — gemeldet
   * 23.10.2026.
   */
  integrationBlockId?: string | null;
  /**
   * Stern-Button „bearbeiten“ über dem Textfeld.
   *
   * Schaltet die KI-Einarbeitung für diesen Block ein — bei einem Baustein in
   * die Vorlage, bei reinem Freitext in den vorhandenen Text. Ein Klick ins
   * Textfeld diktiert dagegen normal, deshalb braucht es diesen eigenen Weg.
   */
  onEnableIntegration?: (blockId: string) => void;
  /** Nimmt den Stern wieder zurück (nächster Klick diktiert normal). */
  onDisableIntegration?: (blockId: string) => void;
}

/**
 * Hat der Block Text, den man einarbeiten könnte?
 *
 * Der Stern erscheint nur dann (Wunsch 26.10.2026): „bearbeiten“ heißt „Diktat
 * in den vorhandenen Text einarbeiten“. Ohne Text — etwa an einem frisch
 * eingesetzten, noch leeren Baustein — gäbe es nichts einzuarbeiten, der Stern
 * wäre nur ein toter Knopf.
 */
function hasEditableText(text: string | null | undefined): boolean {
  return (text ?? '').trim().length > 0;
}

/**
 * Stern-Button über dem Textfeld plus Status-Hinweis.
 *
 * Der Stern steht an **jedem** Block mit Text, auch an reinem Freitext und an
 * inaktiven Blöcken: Ein Baustein, den der Arzt fertig diktiert hat, ist danach
 * Text wie jeder andere — auch dort soll er später noch etwas einarbeiten
 * können. Leere Blöcke (frisch eingesetzter Baustein, neuer Freitext) zeigen ihn
 * nicht.
 */
function AiEditToggle({
  blockId,
  blockName,
  active,
  subtle,
  onEnable,
  onDisable,
}: {
  blockId: string;
  blockName: string;
  active: boolean;
  /** Inaktiver Block: Stern dezenter, damit die Anzeige nicht lauter wird als der Text. */
  subtle: boolean;
  onEnable?: (blockId: string) => void;
  onDisable?: (blockId: string) => void;
}) {
  return (
    <>
      <button
        type="button"
        onClick={(event) => {
          // Der Klick auf den Stern aktiviert den Block bereits mit — das
          // Blubbern zum Container würde denselben Wechsel ein zweites Mal
          // auslösen.
          event.stopPropagation();
          if (active) onDisable?.(blockId);
          else onEnable?.(blockId);
        }}
        className={`absolute right-1 top-1 z-10 flex h-8 w-8 items-center justify-center rounded-full border text-lg leading-none shadow-sm transition-colors ${
          active
            ? 'border-amber-400 bg-amber-100 text-amber-700 dark:border-amber-500 dark:bg-amber-900/60 dark:text-amber-200'
            : subtle
              ? 'border-gray-200 bg-white/90 text-gray-400 hover:border-amber-300 hover:text-amber-600 dark:border-gray-700 dark:bg-gray-900/90 dark:text-gray-500 dark:hover:text-amber-300'
              : 'border-amber-300 bg-amber-50 text-amber-600 hover:bg-amber-100 dark:border-amber-600 dark:bg-amber-900/40 dark:text-amber-300 dark:hover:bg-amber-900/60'
        }`}
        title={active ? 'KI-Einarbeitung beenden' : 'Bearbeiten – Diktat wird per KI in diesen Text eingearbeitet'}
        aria-label={`${active ? 'Bearbeiten beenden' : 'Bearbeiten'}: ${blockName}`}
        aria-pressed={active}
      >
        <span aria-hidden="true">✨</span>
      </button>
      {active && (
        <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
          <span
            className="rounded bg-blue-100 px-1.5 py-0.5 font-medium text-blue-800 dark:bg-blue-900/40 dark:text-blue-200"
            role="status"
          >
            ✨ KI-Einarbeitung aktiv — Diktat wird in diesen Text eingearbeitet
          </span>
        </div>
      )}
    </>
  );
}

export default function MultiBlockEditor({
  blocks,
  activeBlockId,
  editorRef,
  value,
  fieldFormats,
  selection,
  className,
  isProcessing,
  recording,
  focused,
  showPersistentCaret,
  caretPosition,
  placeholder,
  onBlockActivate,
  onDeleteBlock,
  onReorderBlocks,
  onChange,
  onFocus,
  onBlur,
  onSelectionChange,
  onWordDoubleClick,
  integrationBlockId = null,
  onEnableIntegration,
  onDisableIntegration,
}: MultiBlockEditorProps) {
  // When only one freitext block exists: render the normal single editor
  const needsMultiBlock = blocks.length > 1 || blocks.some((b) => b.type === 'baustein');

  if (!needsMultiBlock) {
    const singleBlock = blocks[0];
    const integrating = Boolean(singleBlock && singleBlock.id === integrationBlockId);
    // Im Einzel-Modus ist `value` der gezeigte Feldtext; `currentText` des
    // Blocks wird hier nicht durchgehend mitgeschrieben. Beides prüfen, damit
    // der Stern nicht an einem gefüllten Feld fehlt.
    const singleHasText =
      hasEditableText(value) || hasEditableText(singleBlock?.currentText);

    return (
      <div className="relative">
        <div className="pr-10">
          <RichTextDictationEditor
            editorRef={editorRef}
            value={value}
            formats={fieldFormats}
            selection={selection}
            className={className}
            onChange={(value, editor, formats) => onChange(value, editor, formats)}
            onFocus={onFocus}
            onBlur={onBlur}
            onSelectionChange={onSelectionChange}
            onWordDoubleClick={onWordDoubleClick}
            placeholder={placeholder}
            readOnly={isProcessing}
          />
        </div>
        {/* Auch reiner Freitext lässt sich bearbeiten: „Mir fällt später noch
            etwas ein“ ist genau dieser Fall (Wunsch 23.10.2026) — aber erst,
            wenn tatsächlich Text dasteht (Wunsch 26.10.2026). Ein laufender
            Bearbeiten-Modus bleibt sichtbar, damit man ihn ausstellen kann. */}
        {singleBlock && (singleHasText || integrating) && (
          <AiEditToggle
            blockId={singleBlock.id}
            blockName={singleBlock.name}
            active={integrating}
            subtle={false}
            onEnable={onEnableIntegration}
            onDisable={onDisableIntegration}
          />
        )}
        {showPersistentCaret && !focused && caretPosition.visible && (
          <div
            className="pointer-events-none absolute w-0.5 rounded-full bg-blue-500/80"
            style={{ top: caretPosition.top, left: caretPosition.left, height: caretPosition.height }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="relative">
      {blocks.map((block, index) => {
        const isActive = block.id === activeBlockId;
        const integrating = block.id === integrationBlockId;
        const hasText = hasEditableText(block.currentText);
        const isFirst = index === 0;
        const isLast = index === blocks.length - 1;

        const moveUp = (e: React.MouseEvent) => {
          e.stopPropagation();
          if (isFirst) return;
          const ids = blocks.map((b) => b.id);
          [ids[index - 1], ids[index]] = [ids[index], ids[index - 1]];
          onReorderBlocks(ids);
        };

        const moveDown = (e: React.MouseEvent) => {
          e.stopPropagation();
          if (isLast) return;
          const ids = blocks.map((b) => b.id);
          [ids[index], ids[index + 1]] = [ids[index + 1], ids[index]];
          onReorderBlocks(ids);
        };

        const copyBlock = async (e: React.MouseEvent) => {
          e.stopPropagation();
          try {
            await navigator.clipboard.writeText(block.currentText || block.originalContent);
          } catch { /* silent */ }
        };

        const deleteBlock = (e: React.MouseEvent) => {
          e.stopPropagation();
          if (window.confirm(`"${block.name}" wirklich löschen?`)) {
            onDeleteBlock(block.id);
          }
        };

        return (
          <div
            key={block.id}
            className={`group flex ${isLast ? '' : 'border-b border-gray-200 dark:border-gray-700/60'}`}
          >
            {/* Linke Block-Leiste: Auswahl + Block-Aktionen. Aktiv = grün,
                inaktiv = dezent (Aktionen erst beim Hover). */}
            <div
              className={`relative flex w-7 shrink-0 cursor-pointer flex-col items-center gap-1 py-1.5 transition-colors ${
                isActive
                  ? 'bg-emerald-500'
                  : 'bg-transparent hover:bg-gray-100 dark:hover:bg-gray-800'
              }`}
              onClick={() => onBlockActivate(block.id)}
              title={`"${block.name}" aktivieren`}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('text/plain', block.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }}
              onDrop={(e) => {
                e.preventDefault();
                const draggedId = e.dataTransfer.getData('text/plain');
                if (!draggedId || draggedId === block.id) return;
                const ids = blocks.map((b) => b.id);
                const fromIdx = ids.indexOf(draggedId);
                const toIdx = ids.indexOf(block.id);
                if (fromIdx === -1 || toIdx === -1) return;
                ids.splice(fromIdx, 1);
                ids.splice(toIdx, 0, draggedId);
                onReorderBlocks(ids);
              }}
            >
              <span
                className={`text-[10px] leading-none ${isActive ? 'text-emerald-100' : 'text-gray-400'} cursor-grab active:cursor-grabbing`}
                aria-hidden="true"
              >
                ⋮⋮
              </span>
              <div
                className={`flex flex-col items-center gap-1 ${isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'} transition-opacity`}
              >
                <button
                  type="button"
                  onClick={moveUp}
                  disabled={isFirst}
                  draggable={false}
                  className={`text-[10px] leading-none ${
                    isActive
                      ? 'text-emerald-50 hover:text-white'
                      : 'text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
                  } disabled:pointer-events-none disabled:opacity-30`}
                  title="Nach oben verschieben"
                  aria-label="Nach oben verschieben"
                >
                  ▲
                </button>
                <button
                  type="button"
                  onClick={moveDown}
                  disabled={isLast}
                  draggable={false}
                  className={`text-[10px] leading-none ${
                    isActive
                      ? 'text-emerald-50 hover:text-white'
                      : 'text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
                  } disabled:pointer-events-none disabled:opacity-30`}
                  title="Nach unten verschieben"
                  aria-label="Nach unten verschieben"
                >
                  ▼
                </button>
                <button
                  type="button"
                  onClick={copyBlock}
                  draggable={false}
                  className={`text-[10px] leading-none ${
                    isActive
                      ? 'text-emerald-50 hover:text-white'
                      : 'text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
                  }`}
                  title="Blocktext kopieren"
                  aria-label="Blocktext kopieren"
                >
                  📋
                </button>
                <button
                  type="button"
                  onClick={deleteBlock}
                  draggable={false}
                  className={`text-xs leading-none ${
                    isActive
                      ? 'text-emerald-50 hover:text-white'
                      : 'text-gray-500 hover:text-red-500 dark:hover:text-red-400'
                  }`}
                  title="Block löschen"
                  aria-label="Block löschen"
                >
                  ×
                </button>
              </div>
            </div>

            {/* Blockinhalt: aktiv = Editor, inaktiv = Lesetext (ein Dokument).
                Ein Klick auf den Lesetext aktiviert den Block – wie die Leiste links. */}
            <div
              className="relative min-w-0 flex-1 pl-2"
              onClick={() => { if (!isActive) onBlockActivate(block.id); }}
            >
              {/* „Bearbeiten“: großer Stern-Button, der rechts über dem Text
                  schwebt. Ein Klick ins Textfeld diktiert dagegen normal — der
                  Stern ist der **einzige** Weg in die KI-Einarbeitung
                  (`handleBlockIntegration`).

                  Er steht an **jedem** Block mit Text, auch an reinem Freitext
                  und an inaktiven Blöcken: Sonst wäre er nach einem Klick in
                  einen anderen Block nicht mehr erreichbar (gemeldet
                  23.10.2026). Inaktive Blöcke zeigen ihn dezenter, damit die
                  Anzeige nicht lauter wird als der Text.

                  Leere Blöcke (frisch eingesetzter Baustein, neuer Freitext)
                  bleiben ohne Stern (Wunsch 26.10.2026): Es gibt keinen Text,
                  in den eingearbeitet werden könnte. */}
              {(hasText || integrating) && (
                <AiEditToggle
                  blockId={block.id}
                  blockName={block.name}
                  active={integrating}
                  subtle={!isActive}
                  onEnable={onEnableIntegration}
                  onDisable={onDisableIntegration}
                />
              )}

              {/* Rechts Platz lassen, damit der Stern nicht über dem Text
                  liegt. Nur `padding-right`: Die linke/obere Kante bleibt der
                  Ursprung, auf den sich die Caret-Anzeige bezieht. */}
              <div className="pr-10">
                {isActive ? (
                  <>
                    <RichTextDictationEditor
                      editorRef={editorRef}
                      value={block.currentText}
                      formats={block.formatRanges}
                      selection={selection}
                      className={className}
                      onChange={(value, editor, formats) => onChange(value, editor, formats)}
                      onFocus={onFocus}
                      onBlur={onBlur}
                      onSelectionChange={onSelectionChange}
                      onWordDoubleClick={onWordDoubleClick}
                      placeholder={placeholder}
                      readOnly={isProcessing}
                    />
                    {showPersistentCaret && !focused && caretPosition.visible && (
                      <div
                        className="pointer-events-none absolute w-0.5 rounded-full bg-blue-500/80"
                        style={{ top: caretPosition.top, left: caretPosition.left, height: caretPosition.height }}
                      />
                    )}
                  </>
                ) : (
                  <div
                    className={`max-h-[60vh] overflow-y-auto whitespace-pre-wrap py-2 font-mono text-sm leading-relaxed ${
                      block.currentText ? 'text-gray-700 dark:text-gray-300' : 'italic text-gray-400 dark:text-gray-600'
                    }`}
                  >
                    {block.currentText || '(leer)'}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
