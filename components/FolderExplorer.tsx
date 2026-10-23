'use client';

import { useState, useCallback, type ReactNode } from 'react';

export interface FolderNode {
  id: number;
  parentId: number | null;
  name: string;
  children: FolderNode[];
}

interface FolderExplorerProps {
  /** Ordner-Struktur (verschachtelt) */
  folders: FolderNode[];
  /** Wird aufgerufen wenn ein Ordner angeklickt wird → filtert Templates */
  onSelectFolder: (folderId: number | null) => void;
  /** Aktuell ausgewählter Ordner (null = Alle) */
  selectedFolderId: number | null;
  /**
   * Ordner anlegen erlauben (Default `true`). In der Werkzeugleiste ist das
   * aus: Ordner werden in der zentralen Ansicht „Vorlagen bearbeiten“ angelegt.
   */
  allowCreate?: boolean;
  /** Neuen Ordner anlegen */
  onCreateFolder: (name: string, parentId: number | null) => Promise<void>;
  /** Ordner umbenennen */
  onRenameFolder: (id: number, name: string) => Promise<void>;
  /** Ordner löschen – deleteTemplates: true = mit Bausteinen löschen, false = verschieben */
  onDeleteFolder: (id: number, deleteTemplates: boolean) => Promise<void>;
  /** Optional: Extra Actions pro Ordner (z. B. Counter) */
  renderFolderExtra?: (folder: FolderNode) => ReactNode;
  /** Icon für Ordner (Standard: 📁) */
  folderIcon?: string;
  /** Icon für geöffneten Ordner (Standard: 📂) */
  folderOpenIcon?: string;
  /** Wird aufgerufen wenn ein Baustein per Drag & Drop auf einen Ordner gezogen wird */
  onDropOnFolder?: (folderId: number, templateId: number, scope: string) => void;
  /** Wird aufgerufen wenn ein Ordner per Drag & Drop verschoben wird (newParentId null = oberste Ebene) */
  onMoveFolder?: (folderId: number, newParentId: number | null) => void | Promise<void>;
  /** Baum-Kennung (z. B. 'personal' oder 'group-<id>') – verhindert Verschieben zwischen Bäumen */
  treeId?: string;
  /** API-Fetch für Vorschau der Baustein-Anzahl vor dem Löschen */
  apiFetch?: (url: string, options?: RequestInit) => Promise<Response>;
}

export default function FolderExplorer({
  folders,
  onSelectFolder,
  selectedFolderId,
  allowCreate = true,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  renderFolderExtra,
  folderIcon = '📁',
  folderOpenIcon = '📂',
  onDropOnFolder,
  apiFetch,
  onMoveFolder,
  treeId = 'personal',
}: FolderExplorerProps) {
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [creating, setCreating] = useState<{ parentId: number | null } | null>(null);
  const [newName, setNewName] = useState('');
  const [renaming, setRenaming] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [dragOverFolderId, setDragOverFolderId] = useState<number | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ id: number; name: string; templateCount: number } | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Gerade gezogener Ordner (für Selbst-Drop-Schutz)
  const [draggingFolderId, setDraggingFolderId] = useState<number | null>(null);

  const toggle = useCallback((id: number) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleCreate = useCallback(async (parentId: number | null) => {
    if (!newName.trim()) return;
    await onCreateFolder(newName.trim(), parentId);
    setNewName('');
    setCreating(null);
    // Parent aufklappen
    if (parentId !== null) {
      setExpanded((prev) => new Set(prev).add(parentId));
    }
  }, [newName, onCreateFolder]);

  const handleRename = useCallback(async (id: number) => {
    if (!renameValue.trim()) return;
    await onRenameFolder(id, renameValue.trim());
    setRenaming(null);
    setRenameValue('');
  }, [renameValue, onRenameFolder]);

  const handleDeleteClick = useCallback(async (folder: FolderNode) => {
    // Vorschau: Anzahl der Bausteine abfragen
    let count = 0;
    if (apiFetch) {
      try {
        const res = await apiFetch('/api/templates/folders', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: folder.id }),
        });
        const data = await res.json();
        if (data.preview && data.templateCount) {
          count =
            (data.templateCount.personal || 0) +
            (data.templateCount.group || 0) +
            (data.templateCount.complex || 0);
        }
      } catch { /* silent */ }
    }
    setPendingDelete({ id: folder.id, name: folder.name, templateCount: count });
  }, [apiFetch]);

  const confirmDelete = useCallback(async (deleteTemplates: boolean) => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await onDeleteFolder(pendingDelete.id, deleteTemplates);
      if (selectedFolderId === pendingDelete.id) onSelectFolder(null);
    } catch { /* silent */ }
    setDeleting(false);
    setPendingDelete(null);
  }, [pendingDelete, onDeleteFolder, selectedFolderId, onSelectFolder]);

  const renderFolder = (folder: FolderNode, depth: number): ReactNode => {
    const isExpanded = expanded.has(folder.id);
    const isSelected = selectedFolderId === folder.id;
    const hasChildren = folder.children.length > 0;

    const isDragOver = dragOverFolderId === folder.id;

    const handleDragStart = (e: React.DragEvent) => {
      if (!onMoveFolder || renaming === folder.id) return;
      e.dataTransfer.setData('text/x-folder', JSON.stringify({ folderId: folder.id, treeId }));
      e.dataTransfer.effectAllowed = 'move';
      setDraggingFolderId(folder.id);
    };

    const handleDragEnd = () => setDraggingFolderId(null);

    const handleDragOver = (e: React.DragEvent) => {
      if (!onDropOnFolder && !onMoveFolder) return;
      // Ordner nicht auf sich selbst droppen
      if (draggingFolderId === folder.id) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
    };

    const handleDragEnter = (e: React.DragEvent) => {
      if (!onDropOnFolder && !onMoveFolder) return;
      if (draggingFolderId === folder.id) return;
      e.preventDefault();
      e.stopPropagation();
      setDragOverFolderId(folder.id);
    };

    const handleDragLeave = (e: React.DragEvent) => {
      if (!onDropOnFolder && !onMoveFolder) return;
      e.stopPropagation();
      // Nur zurücksetzen wenn wir das Element wirklich verlassen
      const related = e.relatedTarget as Node | null;
      if (!e.currentTarget.contains(related)) {
        setDragOverFolderId(null);
      }
    };

    const handleDrop = (e: React.DragEvent) => {
      if (!onDropOnFolder && !onMoveFolder) return;
      e.preventDefault();
      e.stopPropagation();
      setDragOverFolderId(null);
      // Ordner → als Unterordner des Ziel-Ordners verschieben
      const folderRaw = e.dataTransfer.getData('text/x-folder');
      if (folderRaw) {
        try {
          const { folderId, treeId: draggedTree } = JSON.parse(folderRaw);
          if (onMoveFolder && (draggedTree === undefined || draggedTree === treeId)) {
            onMoveFolder(folderId, folder.id);
          }
        } catch { /* invalid payload */ }
        return;
      }
      const raw = e.dataTransfer.getData('text/x-template');
      if (!raw) return;
      try {
        const { templateId, scope } = JSON.parse(raw);
        onDropOnFolder?.(folder.id, templateId, scope);
      } catch { /* invalid payload */ }
    };

    return (
      <div key={folder.id}>
        <div
          className={`flex items-center gap-1 px-1 py-1 rounded cursor-pointer text-xs transition-colors ${
            isSelected
              ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-800 dark:text-blue-200'
              : isDragOver
                ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-400 dark:ring-emerald-600'
                : 'hover:bg-gray-100 dark:hover:bg-gray-800/60 text-gray-700 dark:text-gray-300'
          }`}
          style={{ paddingLeft: `${depth * 14 + 4}px` }}
          draggable={!!onMoveFolder && renaming !== folder.id}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragOver={handleDragOver}
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {/* Expand/Collapse */}
          <button
            onClick={() => toggle(folder.id)}
            className="w-3.5 text-center text-[10px] text-gray-400 shrink-0"
          >
            {hasChildren ? (isExpanded ? '▼' : '▶') : ''}
          </button>

          {/* Ordner-Icon */}
          <span className="shrink-0">{isExpanded ? folderOpenIcon : folderIcon}</span>

          {/* Ordner-Name (oder Rename-Input) */}
          {renaming === folder.id ? (
            <input
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleRename(folder.id);
                if (e.key === 'Escape') setRenaming(null);
              }}
              onBlur={() => handleRename(folder.id)}
              className="flex-1 min-w-0 px-1 py-0 text-[11px] border border-blue-400 rounded bg-white dark:bg-gray-800 outline-none"
              autoFocus
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <button
              onClick={() => onSelectFolder(folder.id)}
              className="flex-1 min-w-0 text-left truncate"
              title={folder.name}
            >
              {folder.name}
            </button>
          )}

          {renderFolderExtra?.(folder)}

          {/* Actions */}
          <div className="flex items-center gap-0.5 shrink-0">
            {allowCreate && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  // Ordner aufklappen, damit der Eingabebereich sichtbar wird
                  setExpanded((prev) => new Set(prev).add(folder.id));
                  setCreating({ parentId: folder.id });
                }}
                className="px-0.5 text-gray-400 hover:text-green-600 text-[10px]"
                title="Unterordner anlegen"
              >+</button>
            )}
            <div className="flex items-center gap-0.5 opacity-0 hover:opacity-100 transition-opacity">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setRenameValue(folder.name);
                  setRenaming(folder.id);
                }}
                className="px-0.5 text-gray-400 hover:text-blue-600 text-[10px]"
                title="Umbenennen"
              >✎</button>
              <button
                onClick={async (e) => {
                  e.stopPropagation();
                  await handleDeleteClick(folder);
                }}
                className="px-0.5 text-gray-400 hover:text-red-600 text-[10px]"
                title="Löschen"
              >×</button>
            </div>
          </div>
        </div>

        {/* Children – auch anzeigen, wenn gerade ein Unterordner angelegt wird
            (auch bei leeren, zugeklappten Ordnern) */}
        {(isExpanded && hasChildren) || creating?.parentId === folder.id ? (
          <div>
            {folder.children.map((child) => renderFolder(child, depth + 1))}
            {/* Neuer Ordner innerhalb */}
            {creating?.parentId === folder.id && (
              <div
                className="flex items-center gap-1 px-1 py-1"
                style={{ paddingLeft: `${(depth + 1) * 14 + 4}px` }}
              >
                <span className="w-3.5 shrink-0" />
                <span className="shrink-0">{folderIcon}</span>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCreate(folder.id);
                    if (e.key === 'Escape') { setCreating(null); setNewName(''); }
                  }}
                  onBlur={() => handleCreate(folder.id)}
                  className="flex-1 min-w-0 px-1 py-0 text-[11px] border border-blue-400 rounded bg-white dark:bg-gray-800 outline-none"
                  placeholder="Ordnername..."
                  autoFocus
                />
              </div>
            )}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="select-none">
      {/* "Ohne Ordner" = kein Filter — auch als Drop-Ziel (aus Ordner entfernen) */}
      <div
        className={`flex items-center gap-1 px-1 py-1 rounded cursor-pointer text-xs transition-colors ${
          selectedFolderId === null
            ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-800 dark:text-blue-200'
            : 'hover:bg-gray-100 dark:hover:bg-gray-800/60 text-gray-700 dark:text-gray-300'
        }`}
        onClick={() => onSelectFolder(null)}
        onDragOver={(e) => {
          if (!onDropOnFolder && !onMoveFolder) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
        }}
        onDrop={(e) => {
          if (!onDropOnFolder && !onMoveFolder) return;
          e.preventDefault();
          // Ordner → wieder auf oberste Ebene
          const folderRaw = e.dataTransfer.getData('text/x-folder');
          if (folderRaw) {
            try {
              const { folderId, treeId: draggedTree } = JSON.parse(folderRaw);
              if (onMoveFolder && (draggedTree === undefined || draggedTree === treeId)) {
                onMoveFolder(folderId, null);
              }
            } catch {}
            return;
          }
          const raw = e.dataTransfer.getData('text/x-template');
          if (!raw) return;
          try {
            const { templateId, scope } = JSON.parse(raw);
            onDropOnFolder?.(-1, templateId, scope);
          } catch {}
        }}
      >
        <span className="w-3.5 shrink-0" />
        <span className="shrink-0">📁</span>
        <span className="font-medium">Ohne Ordner</span>
      </div>

      {/* Ordner-Baum */}
      {folders.map((f) => renderFolder(f, 0))}

      {/* Neuer Ordner auf oberster Ebene */}
      {creating?.parentId === null && (
        <div className="flex items-center gap-1 px-1 py-1">
          <span className="w-3.5 shrink-0" />
          <span className="shrink-0">{folderIcon}</span>
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleCreate(null);
              if (e.key === 'Escape') { setCreating(null); setNewName(''); }
            }}
            onBlur={() => handleCreate(null)}
            className="flex-1 min-w-0 px-1 py-0 text-[11px] border border-blue-400 rounded bg-white dark:bg-gray-800 outline-none"
            placeholder="Ordnername..."
            autoFocus
          />
        </div>
      )}

      {/* "+ Neuer Ordner" Button (nur wenn nicht bereits am Erstellen) */}
      {allowCreate && creating === null && (
        <button
          onClick={() => setCreating({ parentId: null })}
          className="w-full mt-0.5 px-1 py-0.5 text-[10px] text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 text-left transition-colors"
        >
          + Neuer Ordner
        </button>
      )}

      {/* ── Lösch-Bestätigung ── */}
      {pendingDelete && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30" onClick={() => !deleting && setPendingDelete(null)}>
          <div
            className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-2xl p-4 max-w-sm w-full mx-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-sm font-medium text-gray-900 dark:text-gray-100 mb-2">
              Ordner löschen
            </div>
            <p className="text-xs text-gray-600 dark:text-gray-400 mb-1">
              Möchtest du den Ordner <strong>"{pendingDelete.name}"</strong> wirklich löschen?
            </p>
            {pendingDelete.templateCount > 0 && (
              <p className="text-xs text-amber-600 dark:text-amber-400 mb-3">
                ⚠️ Enthält {pendingDelete.templateCount} Baustein{pendingDelete.templateCount !== 1 ? 'e' : ''}.
              </p>
            )}
            <div className="flex flex-col gap-1.5 mt-3">
              {pendingDelete.templateCount > 0 ? (
                <>
                  <button
                    onClick={() => confirmDelete(true)}
                    disabled={deleting}
                    className="w-full px-3 py-1.5 text-xs bg-red-500 text-white rounded-lg hover:bg-red-600 disabled:opacity-50"
                  >
                    {deleting ? 'Lösche...' : 'Bausteine im Ordner mit löschen'}
                  </button>
                  <button
                    onClick={() => confirmDelete(false)}
                    disabled={deleting}
                    className="w-full px-3 py-1.5 text-xs bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-600 disabled:opacity-50"
                  >
                    Ordner löschen und Bausteine in "Ohne Ordner" verschieben
                  </button>
                </>
              ) : (
                <button
                  onClick={() => confirmDelete(false)}
                  disabled={deleting}
                  className="w-full px-3 py-1.5 text-xs bg-red-500 text-white rounded-lg hover:bg-red-600 disabled:opacity-50"
                >
                  {deleting ? 'Lösche...' : 'Ordner löschen'}
                </button>
              )}
              <button
                onClick={() => setPendingDelete(null)}
                disabled={deleting}
                className="w-full px-3 py-1.5 text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 disabled:opacity-50"
              >
                Abbrechen
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
