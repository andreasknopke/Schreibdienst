'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import FolderExplorer, { type FolderNode } from './FolderExplorer';
import FolderSelect from './FolderSelect';
import TemplateRichTextEditor from './TemplateRichTextEditor';
import { buildFolderTreeFromFlat } from '@/lib/complexBriefFolders';
import { normalizeRichTextRanges, type RichTextFormatRange } from '@/lib/richTextFormatting';
import { SHOW_SHARED_TEMPLATES, SHOW_COMPLEX_TEMPLATES } from '@/lib/templateScope';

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
 * Zeigt die Bausteine (📋) und die Komplexbriefe (🧩) untereinander – ohne
 * Einklappen, damit beide Listen ohne zusätzlichen Klick sichtbar sind. Ein
 * gemeinsames Suchfeld filtert beide Listen. Die Ordnerstruktur der Bausteine
 * liegt hinter einem kompakten Dropdown (Standard: zugeklappt) – darin lassen
 * sich Ordner anlegen, umbenennen, löschen und Bausteine/Ordner per Drag & Drop
 * verschieben. Der gewählte Ordner filtert die Baustein-Liste.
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
  /** Ordner-Dropdown: standardmäßig zugeklappt, damit der Baum keinen Platz frisst. */
  const [folderPanelOpen, setFolderPanelOpen] = useState(false);
  const [selectedFolderId, setSelectedFolderId] = useState<number | null>(null);
  const [personalFolders, setPersonalFolders] = useState<FolderNode[]>([]);
  const [groupFolders, setGroupFolders] = useState<GroupFolders[]>([]);
  const [search, setSearch] = useState('');
  const [draggingId, setDraggingId] = useState<number | null>(null);

  // ── Neuen Baustein anlegen (kompaktes Formular im Panel) ──────────────────
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newField, setNewField] = useState<'methodik' | 'befund' | 'beurteilung'>('befund');
  const [newFolderId, setNewFolderId] = useState<number | null>(null);
  const [newContent, setNewContent] = useState('');
  const [newFormats, setNewFormats] = useState<RichTextFormatRange[]>([]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const resetCreateForm = useCallback(() => {
    setNewName('');
    setNewField('befund');
    setNewFolderId(null);
    setNewContent('');
    setNewFormats([]);
    setCreateError(null);
  }, []);

  /**
   * Legt einen neuen persönlichen Baustein an. Formatierung wird als
   * `formatRanges` mitgespeichert; Gruppenfreigabe läuft über die zentrale
   * Verwaltung („Alle Vorlagen verwalten“).
   */
  const handleCreateTemplate = useCallback(async () => {
    if (!apiFetch || !newName.trim() || !newContent.trim()) return;
    setCreating(true);
    setCreateError(null);
    try {
      // Leere Zeilen am Anfang sind beabsichtigt (Baustein soll mit Absatz/neuer
      // Zeile beginnen) und dürfen beim Speichern nicht wegfallen.
      const content = newContent.replace(/^[^\S\n]+/, '').replace(/[^\S\n]+$/, '');
      const res = await apiFetch('/api/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName.trim(),
          content,
          field: newField,
          folderId: newFolderId,
          formatRanges: normalizeRichTextRanges(newFormats, content.length),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setCreateError(data.error || 'Baustein konnte nicht angelegt werden');
        return;
      }
      resetCreateForm();
      setShowCreate(false);
      await onTemplatesChanged?.();
      window.dispatchEvent(new CustomEvent('templates-changed'));
    } catch {
      setCreateError('Netzwerkfehler');
    } finally {
      setCreating(false);
    }
  }, [apiFetch, newName, newContent, newField, newFolderId, newFormats, onTemplatesChanged, resetCreateForm]);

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

  // Ordner-Änderungen aus anderen Ansichten (z. B. der zentralen Verwaltung)
  // übernehmen, damit der Baum hier nicht veraltet.
  useEffect(() => {
    const handleTemplatesChanged = () => { void loadFolders(); };
    window.addEventListener('templates-changed', handleTemplatesChanged);
    return () => window.removeEventListener('templates-changed', handleTemplatesChanged);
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

  /** Kleine, nicht klickbare Abschnitts-Beschriftung. */
  const sectionLabelClass =
    'flex items-center gap-1 px-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500';

  return (
    <div className="flex flex-col gap-1.5">
      {/* Kopfzeile: Titel und Suche nebeneinander – spart eine ganze Zeile. */}
      <div className="flex items-center gap-2">
        <h3 className="flex shrink-0 items-center gap-1.5 text-sm font-semibold text-gray-900 dark:text-gray-100">
          <span aria-hidden="true">📁</span>
          Vorlagen
        </h3>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="🔍  Suchen…"
          aria-label={
            SHOW_COMPLEX_TEMPLATES ? 'Bausteine und Komplexbriefe durchsuchen' : 'Bausteine durchsuchen'
          }
          className="input min-w-0 flex-1 px-2 py-1 text-xs"
        />
      </div>

      {/* ── Bausteine ── */}
      <div className="flex flex-col gap-1.5 pl-1">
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
          <button
            type="button"
            onClick={() => {
              setShowCreate((prev) => !prev);
              setCreateError(null);
            }}
            aria-expanded={showCreate}
            title="Neuen Baustein anlegen"
            aria-label="Neuen Baustein anlegen"
            className={`shrink-0 rounded-lg border px-2 py-1 text-xs transition-colors ${
              showCreate
                ? 'border-blue-400 bg-blue-50 text-blue-600 dark:border-blue-500 dark:bg-blue-900/30 dark:text-blue-300'
                : 'border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800'
            }`}
          >
            ＋
          </button>
        </div>

      {showCreate && (
        <div
          id="templates-toolbar-create"
          className="flex flex-col gap-1.5 rounded-lg border border-gray-200 p-2 dark:border-gray-700"
        >
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Name (z. B. MRT Knie)"
            aria-label="Name des neuen Bausteins"
            autoFocus
            className="input px-2 py-1 text-xs"
          />
          <div className="flex items-center gap-1">
            <select
              value={newField}
              onChange={(e) => setNewField(e.target.value as typeof newField)}
              aria-label="Feld des neuen Bausteins"
              className="input px-1 py-1 text-xs"
            >
              <option value="methodik">Methodik</option>
              <option value="befund">Befund</option>
              <option value="beurteilung">Beurteilung</option>
            </select>
            {apiFetch && (
              <div className="min-w-0 flex-1">
                <FolderSelect value={newFolderId} onChange={setNewFolderId} apiFetch={apiFetch} compact />
              </div>
            )}
          </div>
          <TemplateRichTextEditor
            value={newContent}
            formats={newFormats}
            onChange={(value, formats) => {
              setNewContent(value);
              setNewFormats(formats);
            }}
            placeholder="Inhalt des Bausteins..."
            className="h-32 w-full overflow-y-auto rounded border border-gray-200 px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-700"
            disabled={creating}
          />
          {createError && (
            <p className="text-[11px] text-red-600 dark:text-red-400">{createError}</p>
          )}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void handleCreateTemplate()}
              disabled={creating || !newName.trim() || !newContent.trim()}
              className="flex-1 rounded-lg bg-blue-500 px-2 py-1 text-xs text-white transition-colors hover:bg-blue-600 disabled:opacity-50"
            >
              {creating ? 'Speichere...' : '＋ Anlegen'}
            </button>
            <button
              type="button"
              onClick={() => {
                resetCreateForm();
                setShowCreate(false);
              }}
              disabled={creating}
              className="rounded-lg px-2 py-1 text-xs text-gray-500 transition-colors hover:text-gray-700 disabled:opacity-50 dark:text-gray-400 dark:hover:text-gray-200"
              title="Abbrechen"
            >
              ✕
            </button>
          </div>
          <p className="text-[10px] leading-tight text-gray-400 dark:text-gray-500">
            Wird als eigener Baustein angelegt. Bearbeiten, Sortieren und
            Formatieren geht unter „Alle Vorlagen verwalten“.
          </p>
        </div>
      )}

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
              /* Ordner werden ausschließlich in „Vorlagen bearbeiten“ angelegt. */
              allowCreate={false}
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
                    allowCreate={false}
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

        {/* Eigener Scrollbereich: ab etwa vier Bausteinen scrollt die Liste
            selbst – nicht die gesamte Werkzeugleiste. */}
        <div className="flex max-h-[8.5rem] flex-col gap-1 overflow-y-auto pr-0.5">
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

      {/* ── Komplexbrief (vorerst ausgeblendet, siehe lib/templateScope.ts) ── */}
      {SHOW_COMPLEX_TEMPLATES && (
        <>
          <div className={sectionLabelClass}>
            <span aria-hidden="true">🧩</span>
            <span className="flex-1">Komplexbrief</span>
            <span className="shrink-0">{complexTemplates.length}</span>
          </div>

          <div className="flex flex-col gap-1 pl-1">
            {visibleComplexTemplates.length === 0 ? (
              <p className="px-1 py-1 text-xs text-gray-400">
                {complexTemplates.length === 0 ? 'Noch keine Komplexbriefe angelegt.' : 'Keine Treffer.'}
              </p>
            ) : (
              visibleComplexTemplates.map(renderComplexRow)
            )}
          </div>
        </>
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
