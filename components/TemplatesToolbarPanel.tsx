'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import FolderExplorer, { type FolderNode } from './FolderExplorer';
import { buildFolderTreeFromFlat } from '@/lib/complexBriefFolders';
import { SHOW_SHARED_TEMPLATES } from '@/lib/templateScope';

export interface ToolbarTemplate {
  id: number;
  name: string;
  content: string;
  scope?: 'private' | 'group';
  groupName?: string;
  folderId?: number | null;
}

export interface ToolbarComplexTemplate {
  id: number;
  name: string;
  templateIds: number[];
  folderId?: number | null;
}

interface GroupFolders {
  groupId: number;
  groupName: string;
  folders: FolderNode[];
}

interface TemplatesToolbarPanelProps {
  /** Einfache Bausteine (persönliche und Abteilungs-Bausteine). */
  templates: ToolbarTemplate[];
  /** Komplexbriefe (mehrere Bausteine in fester Reihenfolge). */
  complexTemplates: ToolbarComplexTemplate[];
  username?: string;
  /** Auth-Fetch für Ordner-Operationen. */
  apiFetch?: (url: string, options?: RequestInit) => Promise<Response>;
  /** Baustein ins aktuelle Feld einfügen. */
  onInsertTemplate: (template: ToolbarTemplate) => void;
  /** Komplexbrief laden (öffnet den Mehr-Baustein-Modus). */
  onLoadComplexTemplate: (templateIds: number[]) => void;
  /** „Alle Vorlagen verwalten“ (zentrale Ansicht). */
  onManage: () => void;
  /** Nach Ordner-Operationen die Bausteine neu laden. */
  onTemplatesChanged?: () => Promise<void>;
}

/**
 * Ordner-Baum aus der flachen API-Antwort aufbauen (mit `parentId`,
 * damit der Knoten direkt zu `FolderExplorer.FolderNode` passt).
 */
function buildExplorerTree(
  flatList: { id: number; parentId: number | null; name: string }[],
): FolderNode[] {
  // `FolderTreeNode` und `FolderNode` sind strukturell identisch.
  return buildFolderTreeFromFlat(flatList);
}

/**
 * Vorlagen-Bereich der rechten Werkzeugleiste.
 *
 * Bietet die Bausteine (📋) und Komplexbriefe (🧩) als getrennte, einklappbare
 * Abschnitte. Die Ordnerstruktur der Bausteine liegt hinter einem kompakten
 * Dropdown (Standard: zugeklappt) – darin lassen sich Ordner anlegen,
 * umbenennen, löschen und Bausteine/Ordner per Drag & Drop verschieben.
 * Der gewählte Ordner filtert die darunter liegende Baustein-Liste.
 */
export default function TemplatesToolbarPanel({
  templates,
  complexTemplates,
  username,
  apiFetch,
  onInsertTemplate,
  onLoadComplexTemplate,
  onManage,
  onTemplatesChanged,
}: TemplatesToolbarPanelProps) {
  const [openSection, setOpenSection] = useState<'bausteine' | 'komplexbrief' | null>('bausteine');
  /** Ordner-Dropdown: standardmäßig zugeklappt, damit der Baum keinen Platz frisst. */
  const [folderPanelOpen, setFolderPanelOpen] = useState(false);
  const [selectedFolderId, setSelectedFolderId] = useState<number | null>(null);
  const [personalFolders, setPersonalFolders] = useState<FolderNode[]>([]);
  const [groupFolders, setGroupFolders] = useState<GroupFolders[]>([]);
  const [search, setSearch] = useState('');
  const [draggingId, setDraggingId] = useState<number | null>(null);

  // ── Ordner laden und verwalten ────────────────────────────────────────────
  const loadFolders = useCallback(async () => {
    if (!apiFetch) return;
    try {
      const res = await apiFetch('/api/templates/folders', {});
      const data = await res.json();
      if (!data.success || !data.tree) return;
      setPersonalFolders(buildExplorerTree(data.tree.personal || []));
      setGroupFolders(
        (data.tree.groups || []).map((g: any) => ({
          groupId: g.groupId,
          groupName: g.groupName,
          folders: buildExplorerTree(g.folders || []),
        })),
      );
    } catch {
      // silent
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadFolders();
  }, [loadFolders]);

  const handleCreateFolder = useCallback(async (
    name: string,
    parentId: number | null,
    groupId?: number,
  ) => {
    if (!apiFetch) return;
    await apiFetch('/api/templates/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, parentId, groupId: groupId ?? null }),
    });
    await loadFolders();
  }, [apiFetch, loadFolders]);

  const handleRenameFolder = useCallback(async (id: number, name: string) => {
    if (!apiFetch) return;
    await apiFetch('/api/templates/folders', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, name }),
    });
    await loadFolders();
  }, [apiFetch, loadFolders]);

  const handleDeleteFolder = useCallback(async (id: number, deleteTemplates: boolean) => {
    if (!apiFetch) return;
    await apiFetch('/api/templates/folders', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, deleteTemplates }),
    });
    if (selectedFolderId === id) setSelectedFolderId(null);
    await loadFolders();
    await onTemplatesChanged?.();
  }, [apiFetch, loadFolders, onTemplatesChanged, selectedFolderId]);

  /** Ordner per Drag & Drop verschieben (null = oberste Ebene). */
  const handleMoveFolder = useCallback(async (folderId: number, newParentId: number | null) => {
    if (!apiFetch) return;
    try {
      const res = await apiFetch('/api/templates/folders', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: folderId, parentId: newParentId }),
      });
      if (res.ok) {
        await loadFolders();
        await onTemplatesChanged?.();
      }
    } catch {
      // silent
    }
  }, [apiFetch, loadFolders, onTemplatesChanged]);

  /** Baustein/Komplexbrief per Drag & Drop in einen Ordner legen (−1 = ohne Ordner). */
  const handleDropOnFolder = useCallback(async (folderId: number, templateId: number, scope: string) => {
    if (!apiFetch) return;
    const targetFolderId = folderId === -1 ? null : folderId;
    const isComplex = scope === 'complex';
    try {
      const res = await apiFetch(isComplex ? '/api/templates/complex' : '/api/templates', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          isComplex
            ? { id: templateId, folderId: targetFolderId }
            : { id: templateId, folderId: targetFolderId, scope },
        ),
      });
      if (res.ok) {
        await loadFolders();
        await onTemplatesChanged?.();
      }
    } catch {
      // silent
    }
  }, [apiFetch, loadFolders, onTemplatesChanged]);

  /** Ordner im Dropdown auswählen und das Menü schließen. */
  const handleSelectFolder = useCallback((folderId: number | null) => {
    setSelectedFolderId(folderId);
    setFolderPanelOpen(false);
  }, []);

  // ── Abgeleitete Daten ────────────────────────────────────────────────────
  const folderPathById = useMemo(() => {
    const map = new Map<number, string>();
    const walk = (nodes: FolderNode[], prefix: string) => {
      for (const node of nodes) {
        const path = prefix ? `${prefix} / ${node.name}` : node.name;
        map.set(node.id, path);
        walk(node.children, path);
      }
    };
    walk(personalFolders, '');
    for (const gf of groupFolders) walk(gf.folders, gf.groupName);
    return map;
  }, [personalFolders, groupFolders]);

  /** Anzeigename der aktuellen Ordner-Auswahl (Beschriftung des Dropdowns). */
  const selectedFolderLabel = useMemo(() => {
    if (selectedFolderId === null) return 'Alle Bausteine';
    return folderPathById.get(selectedFolderId) ?? 'Unbekannter Ordner';
  }, [selectedFolderId, folderPathById]);

  /** Bausteine im gewählten Ordner (inklusive Unterordner); null = kein Filter. */
  const templatesInSelectedFolder = useMemo(() => {
    if (selectedFolderId === null) return null;
    const ids = new Set<number>();
    const collect = (nodes: FolderNode[], inside: boolean) => {
      for (const node of nodes) {
        const isInside = inside || node.id === selectedFolderId;
        if (isInside) ids.add(node.id);
        collect(node.children, isInside);
      }
    };
    collect(personalFolders, false);
    for (const gf of groupFolders) collect(gf.folders, false);
    if (ids.size === 0) return null;
    return templates.filter((t) => t.folderId != null && ids.has(t.folderId));
  }, [selectedFolderId, personalFolders, groupFolders, templates]);

  const visibleTemplates = useMemo(() => {
    const query = search.trim().toLowerCase();
    let list = templatesInSelectedFolder ?? templates;
    if (query) {
      list = list.filter(
        (t) => t.name.toLowerCase().includes(query) || t.content.toLowerCase().includes(query),
      );
    } else {
      list = [...list].sort((a, b) => a.name.localeCompare(b.name, 'de'));
    }
    return list;
  }, [templates, templatesInSelectedFolder, search]);

  const visibleComplexTemplates = useMemo(() => {
    const query = search.trim().toLowerCase();
    const list = query
      ? complexTemplates.filter((t) => t.name.toLowerCase().includes(query))
      : [...complexTemplates].sort((a, b) => a.name.localeCompare(b.name, 'de'));
    return list;
  }, [complexTemplates, search]);

  /** Direkte + verschachtelte Baustein-Anzahl je Ordner (für die Zähler im Baum). */
  const countByFolder = useMemo(() => {
    const map = new Map<number, number>();
    const countTemplatesIn = (folderId: number) =>
      templates.filter((t) => t.folderId === folderId).length;
    const walk = (nodes: FolderNode[]): number => {
      let total = 0;
      for (const node of nodes) {
        const own = countTemplatesIn(node.id) + walk(node.children);
        map.set(node.id, own);
        total += own;
      }
      return total;
    };
    walk(personalFolders);
    for (const gf of groupFolders) walk(gf.folders);
    return map;
  }, [templates, personalFolders, groupFolders]);

  /** Baustein-Zeile; ziehbar, damit sie per Drag & Drop in Ordner wandert. */
  const renderTemplateRow = (template: ToolbarTemplate) => {
    const folderPath = template.folderId != null ? folderPathById.get(template.folderId) : undefined;
    return (
      <button
        key={template.id}
        type="button"
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(
            'text/x-template',
            JSON.stringify({ templateId: template.id, scope: template.scope ?? 'private' }),
          );
          e.dataTransfer.effectAllowed = 'move';
          setDraggingId(template.id);
        }}
        onDragEnd={() => setDraggingId(null)}
        onClick={() => onInsertTemplate(template)}
        title={`${template.name} einfügen${folderPath ? ` (${folderPath})` : ''} — zum Einsortieren in einen Ordner ziehen`}
        className={`flex w-full items-center justify-center gap-1.5 rounded-lg border border-gray-200 px-2 py-1.5 text-center text-xs transition-colors hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800 ${
          draggingId === template.id ? 'opacity-50' : ''
        }`}
      >
        <span aria-hidden="true">{template.scope === 'group' ? '🏢' : '📋'}</span>
        <span className="min-w-0 flex-1 truncate">{template.name}</span>
      </button>
    );
  };

  const renderComplexRow = (template: ToolbarComplexTemplate) => {
    const folderPath = template.folderId != null ? folderPathById.get(template.folderId) : undefined;
    return (
      <button
        key={template.id}
        type="button"
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(
            'text/x-template',
            JSON.stringify({ templateId: template.id, scope: 'complex' }),
          );
          e.dataTransfer.effectAllowed = 'move';
          setDraggingId(template.id);
        }}
        onDragEnd={() => setDraggingId(null)}
        onClick={() => onLoadComplexTemplate(template.templateIds)}
        title={`Komplexbrief „${template.name}“ laden (${template.templateIds.length} Bausteine)${folderPath ? ` — ${folderPath}` : ''}`}
        className={`flex w-full items-center justify-center gap-1.5 rounded-lg border border-gray-200 px-2 py-1.5 text-center text-xs transition-colors hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800 ${
          draggingId === template.id ? 'opacity-50' : ''
        }`}
      >
        <span aria-hidden="true">🧩</span>
        <span className="min-w-0 flex-1 truncate">{template.name}</span>
        <span className="shrink-0 text-[10px] text-gray-400">{template.templateIds.length}</span>
      </button>
    );
  };

  const sectionHeaderClass = (open: boolean) =>
    `flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
      open
        ? 'bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-gray-100'
        : 'text-gray-600 hover:bg-gray-50 dark:text-gray-400 dark:hover:bg-gray-800'
    }`;

  return (
    <div className="flex flex-col gap-1">
      {/* ── Bausteine ── */}
      <button
        type="button"
        onClick={() => setOpenSection((prev) => (prev === 'bausteine' ? null : 'bausteine'))}
        className={sectionHeaderClass(openSection === 'bausteine')}
        aria-expanded={openSection === 'bausteine'}
      >
        <span aria-hidden="true">📋</span>
        <span className="flex-1 text-left">Bausteine</span>
        <span className="shrink-0 text-[10px] text-gray-400">{templates.length}</span>
        <span aria-hidden="true" className="shrink-0 text-[10px]">{openSection === 'bausteine' ? '▾' : '▸'}</span>
      </button>

      {openSection === 'bausteine' && (
        <div className="flex flex-col gap-1.5 pl-1">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="🔍  Suchen…"
            aria-label="Bausteine durchsuchen"
            className="input px-2 py-1 text-xs"
          />

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setFolderPanelOpen((prev) => !prev)}
              aria-expanded={folderPanelOpen}
              title="Ordner auswählen"
              className="flex min-w-0 flex-1 items-center gap-1 rounded-lg border border-gray-200 px-2 py-1 text-left text-xs text-gray-700 transition-colors hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
            >
              <span aria-hidden="true">🗂️</span>
              <span className="min-w-0 flex-1 truncate">{selectedFolderLabel}</span>
              <span aria-hidden="true" className="shrink-0 text-[10px] text-gray-400">
                {folderPanelOpen ? '▴' : '▾'}
              </span>
            </button>
            {selectedFolderId !== null && (
              <button
                type="button"
                onClick={() => setSelectedFolderId(null)}
                title="Ordnerfilter aufheben"
                aria-label="Ordnerfilter aufheben"
                className="shrink-0 rounded-lg border border-gray-200 px-1.5 py-1 text-[10px] text-gray-400 transition-colors hover:text-gray-600 dark:border-gray-700 dark:hover:text-gray-300"
              >
                ✕
              </button>
            )}
          </div>

          {folderPanelOpen && (
            <div className="max-h-56 overflow-y-auto rounded-lg border border-gray-200 p-1 shadow-sm dark:border-gray-700">
              {username && (
                <div className="px-1 py-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                  👤 {username}
                </div>
              )}
              <FolderExplorer
                folders={personalFolders}
                selectedFolderId={selectedFolderId}
                onSelectFolder={handleSelectFolder}
                onCreateFolder={handleCreateFolder}
                onRenameFolder={handleRenameFolder}
                onDeleteFolder={handleDeleteFolder}
                onDropOnFolder={handleDropOnFolder}
                onMoveFolder={handleMoveFolder}
                apiFetch={apiFetch}
                treeId="personal"
                renderFolderExtra={(folder) => {
                  const count = countByFolder.get(folder.id) ?? 0;
                  return count > 0 ? (
                    <span className="shrink-0 text-[10px] text-gray-400">{count}</span>
                  ) : null;
                }}
              />
              {/* Geteilte Abteilungs-Bäume erst wieder zeigen, wenn geteilte
                  Bausteine geladen werden (lib/templateScope.ts). */}
              {SHOW_SHARED_TEMPLATES &&
                groupFolders.map((group) => (
                  <div key={group.groupId} className="mt-1">
                    <div className="px-1 py-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                      🏢 {group.groupName}
                    </div>
                    <FolderExplorer
                      folders={group.folders}
                      selectedFolderId={selectedFolderId}
                      onSelectFolder={handleSelectFolder}
                      onCreateFolder={(name, parentId) => handleCreateFolder(name, parentId, group.groupId)}
                      onRenameFolder={handleRenameFolder}
                      onDeleteFolder={handleDeleteFolder}
                      onDropOnFolder={handleDropOnFolder}
                      onMoveFolder={handleMoveFolder}
                      apiFetch={apiFetch}
                      treeId={`group-${group.groupId}`}
                      folderIcon="📁"
                      renderFolderExtra={(folder) => {
                        const count = countByFolder.get(folder.id) ?? 0;
                        return count > 0 ? (
                          <span className="shrink-0 text-[10px] text-gray-400">{count}</span>
                        ) : null;
                      }}
                    />
                  </div>
                ))}
              <p className="px-1 pt-1 text-[10px] leading-tight text-gray-400 dark:text-gray-500">
                Bausteine in Ordner ziehen, um sie zu sortieren. Ordner lassen sich
                ineinander ziehen.
              </p>
            </div>
          )}

          <div className="flex flex-col gap-1">
            {visibleTemplates.length === 0 ? (
              <p className="px-1 py-1 text-xs text-gray-400">
                {search.trim()
                  ? 'Keine Bausteine gefunden.'
                  : selectedFolderId !== null
                    ? 'Keine Bausteine in diesem Ordner.'
                    : 'Noch keine Bausteine angelegt.'}
              </p>
            ) : (
              visibleTemplates.map(renderTemplateRow)
            )}
          </div>
        </div>
      )}

      {/* ── Komplexbrief ── */}
      <button
        type="button"
        onClick={() => setOpenSection((prev) => (prev === 'komplexbrief' ? null : 'komplexbrief'))}
        className={sectionHeaderClass(openSection === 'komplexbrief')}
        aria-expanded={openSection === 'komplexbrief'}
      >
        <span aria-hidden="true">🧩</span>
        <span className="flex-1 text-left">Komplexbrief</span>
        <span className="shrink-0 text-[10px] text-gray-400">{complexTemplates.length}</span>
        <span aria-hidden="true" className="shrink-0 text-[10px]">{openSection === 'komplexbrief' ? '▾' : '▸'}</span>
      </button>

      {openSection === 'komplexbrief' && (
        <div className="flex flex-col gap-1 pl-1">
          {visibleComplexTemplates.length === 0 ? (
            <p className="px-1 py-1 text-xs text-gray-400">
              {complexTemplates.length === 0 ? 'Noch keine Komplexbriefe angelegt.' : 'Keine Treffer.'}
            </p>
          ) : (
            visibleComplexTemplates.map(renderComplexRow)
          )}
        </div>
      )}

      {/* ── Verwalten ── */}
      <button
        type="button"
        onClick={onManage}
        className="mt-0.5 rounded-lg border border-dashed border-gray-300 px-2 py-1.5 text-center text-xs text-gray-500 transition-colors hover:border-gray-400 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-400 dark:hover:border-gray-500 dark:hover:bg-gray-800"
      >
        ⚙️ Alle Vorlagen verwalten
      </button>
    </div>
  );
}
