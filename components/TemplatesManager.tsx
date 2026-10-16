"use client";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useAuth } from './AuthProvider';
import TemplateRichTextEditor from './TemplateRichTextEditor';
import OptionalSentencesEditor from './OptionalSentencesEditor';
import BracketHighlight from './BracketHighlight';
import FolderSelect from './FolderSelect';
import { normalizeRichTextRanges, type RichTextFormatRange } from '@/lib/richTextFormatting';
import { templatesListUrl } from '@/lib/templateScope';
import { SHOW_COMPLEX_TEMPLATES } from '@/lib/templateScope';
import { buildFolderTreeFromFlat, buildFolderCopyPlan, type FolderTreeNode } from '@/lib/complexBriefFolders';
import { parseSectionMarkers } from '@/lib/templateSections';
import type { OptionalSentence } from '@/lib/templateOptionalSentences';

/** Schlüssel der Gruppe „Ohne Ordner“ im Klapp-Zustand. */
const ORPHAN_GROUP_KEY = -1;
/** Ablage-Ziel „leerer Baum-Hintergrund“ (oberste Ebene bzw. ohne Ordner). */
const ROOT_DROP_KEY = -2;
/** Klapp-Schlüssel für „Ohne Ordner“ je Gruppe in der geteilten Spalte. */
const sharedOrphanKey = (groupId: number) => -100000 - groupId;

interface Template {
  id: number;
  name: string;
  content: string;
  field: 'methodik' | 'befund' | 'beurteilung';
  formatRanges?: RichTextFormatRange[];
  createdAt: string;
  updatedAt: string;
  scope?: 'private' | 'group';
  groupId?: number;
  groupName?: string;
  folderId?: number | null;
  /** Nur bei geteilten Bausteinen: wer hat ihn in die Gruppe gelegt. */
  addedBy?: string;
  /** Optionale Sätze mit Schlagwörtern (Checkliste beim Sprachbefehl). */
  optionalSentences?: OptionalSentence[];
}

/** Komplexbrief (mehrere Bausteine in fester Reihenfolge). */
interface ComplexTemplate {
  id: number;
  name: string;
  field: 'methodik' | 'befund' | 'beurteilung';
  templateIds: number[];
  folderId?: number | null;
  templateNames?: { id: number; name: string }[];
}

interface TemplatesManagerProps {
  mode?: 'create' | 'manage';
  apiFetch?: (url: string, options?: RequestInit) => Promise<Response>;
  /** ID eines Templates, das beim Öffnen sofort in den Bearbeiten-Modus wechseln soll */
  editTemplateId?: number | null;
  /** Wird aufgerufen nachdem editTemplateId verarbeitet wurde */
  onEditTemplateConsumed?: () => void;
}

export default function TemplatesManager({ mode = 'create', apiFetch, editTemplateId, onEditTemplateConsumed }: TemplatesManagerProps) {
  const { getAuthHeader, getDbTokenHeader } = useAuth();
  const [templates, setTemplates] = useState<Template[]>([]);
  /** Komplexbriefe – werden im Baum mit angezeigt. */
  const [complexTemplates, setComplexTemplates] = useState<ComplexTemplate[]>([]);
  /** Geteilte Abteilungs-Bausteine (read-only, rechte Spalte des Split-Views). */
  const [sharedTemplates, setSharedTemplates] = useState<Template[]>([]);
  /** Ordnerbäume der Gruppen: `groupId` → Baum. */
  const [sharedFolders, setSharedFolders] = useState<Map<number, FolderTreeNode[]>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Ordnerbaum der Verwaltungsansicht (persönliche Ordner).
  const [folders, setFolders] = useState<FolderTreeNode[]>([]);
  /** Zugeklappte Ordner (`ORPHAN_GROUP_KEY` = „Ohne Ordner“); Standard: alles offen. */
  const [collapsedFolders, setCollapsedFolders] = useState<Set<number>>(new Set());
  /** Ordner, der gerade umbenannt wird (Inline-Eingabe). */
  const [renamingFolderId, setRenamingFolderId] = useState<number | null>(null);
  const [renameFolderValue, setRenameFolderValue] = useState('');
  /** Lösch-Bestätigung für einen Ordner. */
  const [pendingFolderDelete, setPendingFolderDelete] = useState<
    { id: number; name: string; templateCount: number } | null
  >(null);
  /**
   * Anlegen eines neuen Ordners (Inline-Eingabe in der Baumzeile).
   * `parentId === null` = oberste Ebene, sonst Unterordner dieses Ordners.
   * `null` = gerade kein Anlegen.
   */
  const [creatingFolder, setCreatingFolder] = useState<{ parentId: number | null } | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [folderBusy, setFolderBusy] = useState(false);
  /**
   * Anlegen-Formular in der Verwaltungsansicht ein-/ausblenden.
   * Im `create`-Modus ist es immer sichtbar.
   */
  const [showCreateForm, setShowCreateForm] = useState(false);

  // ── Drag & Drop im Baum ──────────────────────────────────────────────────
  /** Gerade gezogener Baustein/Komplexbrief bzw. Ordner (Schlüssel-Präfixe t-/c-/f-). */
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  /** Ordner unter dem gezogenen Element (`ROOT_DROP_KEY` = Baum-Hintergrund). */
  const [dragOverKey, setDragOverKey] = useState<number | null>(null);
  
  // Form state
  const [name, setName] = useState('');
  const [content, setContent] = useState('');
  const [contentFormats, setContentFormats] = useState<RichTextFormatRange[]>([]);
  const [field, setField] = useState<'methodik' | 'befund' | 'beurteilung'>('befund');
  const [adding, setAdding] = useState(false);
  const [selectedGroupIds, setSelectedGroupIds] = useState<Set<number>>(new Set());
  const [folderId, setFolderId] = useState<number | null>(null);
  const [optionalSentences, setOptionalSentences] = useState<OptionalSentence[]>([]);
  const [editFolderId, setEditFolderId] = useState<number | null>(null);
  
  // User-Gruppen (für Gruppenauswahl)
  const [userGroups, setUserGroups] = useState<{ id: number; name: string }[]>([]);
  
  // Edit state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editScope, setEditScope] = useState<'private' | 'group' | null>(null);
  const [editSelectedGroupIds, setEditSelectedGroupIds] = useState<Set<number>>(new Set());
  const [editName, setEditName] = useState('');
  const [editContent, setEditContent] = useState('');
  const [editContentFormats, setEditContentFormats] = useState<RichTextFormatRange[]>([]);
  const [editField, setEditField] = useState<'methodik' | 'befund' | 'beurteilung'>('befund');
  const [editOptionalSentences, setEditOptionalSentences] = useState<OptionalSentence[]>([]);

  const fetchTemplates = async () => {
    try {
      // Vorerst nur eigene Bausteine (siehe lib/templateScope.ts).
      const response = await fetch(templatesListUrl(), {
        headers: { 
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        }
      });
      const data = await response.json();
      if (data.templates) {
        setTemplates(data.templates);
      }
    } catch {
      setError('Fehler beim Laden der Textbausteine');
    } finally {
      setLoading(false);
    }
  };

  // Wenn editTemplateId gesetzt ist, automatisch in den Bearbeiten-Modus springen
  useEffect(() => {
    if (editTemplateId != null && templates.length > 0) {
      const tpl = templates.find((t) => t.id === editTemplateId);
      if (tpl) {
        handleEdit(tpl);
        onEditTemplateConsumed?.();
      }
    }
  }, [editTemplateId, templates]);

  useEffect(() => {
    fetchTemplates();
    fetchUserGroups();
    fetchFolders();
    fetchComplexTemplates();
    fetchSharedTemplates();
  }, []);

  /**
   * Lädt die geteilten Abteilungs-Bausteine (Gruppen des Nutzers).
   * Nur lesen – Ändern/Importieren bleibt Administratoren vorbehalten.
   */
  const fetchSharedTemplates = async () => {
    try {
      const response = await fetch('/api/templates?scope=group', {
        headers: {
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        }
      });
      const data = await response.json();
      setSharedTemplates(Array.isArray(data.templates) ? data.templates : []);
    } catch {
      // Geteilte Bausteine sind optional.
    }
  };

  /** Lädt die Komplexbriefe für die Baumansicht. */
  const fetchComplexTemplates = async () => {
    // Komplexbriefe sind vorerst ausgeblendet (siehe lib/templateScope.ts).
    if (!SHOW_COMPLEX_TEMPLATES) {
      setComplexTemplates([]);
      return;
    }
    try {
      const response = await fetch('/api/templates/complex', {
        headers: {
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        }
      });
      const data = await response.json();
      if (data.success) {
        setComplexTemplates(data.complexTemplates || []);
      }
    } catch {
      // Komplexbriefe sind optional.
    }
  };

  /** Lädt die persönliche Ordnerstruktur für die Baumansicht. */
  const fetchFolders = async () => {
    try {
      const response = await fetch('/api/templates/folders', {
        headers: {
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        }
      });
      const data = await response.json();
      if (data.success && data.tree) {
        // Die API liefert eine flache Liste → Baum aufbauen.
        setFolders(buildFolderTreeFromFlat(data.tree.personal || []));
        // Gruppen-Ordnerbäume für die geteilte Spalte.
        const groupTrees = new Map<number, FolderTreeNode[]>();
        for (const group of data.tree.groups || []) {
          groupTrees.set(Number(group.groupId), buildFolderTreeFromFlat(group.folders || []));
        }
        setSharedFolders(groupTrees);
      }
    } catch {
      // Ordner sind optional – die Verwaltung funktioniert auch ohne Baum.
    }
  };

  /**
   * Legt einen neuen Ordner an — auf oberster Ebene (`parentId === null`) oder
   * als Unterordner. Gleiche Route wie in der Werkzeugleiste
   * (`POST /api/templates/folders`), damit beide Ansichten dasselbe können.
   *
   * Nach dem Anlegen wird der Eltern-Ordner aufgeklappt: Ein neuer Unterordner
   * wäre sonst unsichtbar und der Eindruck entstünde, es sei nichts passiert.
   */
  const handleCreateFolder = async (parentId: number | null) => {
    const name = newFolderName.trim();
    if (!name) {
      setCreatingFolder(null);
      setNewFolderName('');
      return;
    }
    setFolderBusy(true);
    try {
      const response = await fetch('/api/templates/folders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        },
        body: JSON.stringify({ name, parentId, groupId: null }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        setError(data.error || 'Ordner konnte nicht angelegt werden');
        return;
      }
      setCreatingFolder(null);
      setNewFolderName('');
      if (parentId !== null) {
        setCollapsedFolders((prev) => {
          const next = new Set(prev);
          next.delete(parentId);
          return next;
        });
      }
      await fetchFolders();
      // Andere Ansichten (Werkzeugleiste) aktualisieren.
      window.dispatchEvent(new CustomEvent('templates-changed'));
    } catch {
      setError('Ordner konnte nicht angelegt werden');
    }
    setFolderBusy(false);
  };

  /** Ordner umbenennen (Inline-Eingabe in der Baumzeile). */
  const handleRenameFolder = async (id: number) => {
    const name = renameFolderValue.trim();
    if (!name) {
      setRenamingFolderId(null);
      return;
    }
    setFolderBusy(true);
    try {
      await fetch('/api/templates/folders', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        },
        body: JSON.stringify({ id, name }),
      });
      setRenamingFolderId(null);
      setRenameFolderValue('');
      await fetchFolders();
    } catch {
      setError('Ordner konnte nicht umbenannt werden');
    }
    setFolderBusy(false);
  };

  /**
   * Löschen vorbereiten: Der Server liefert bei einem DELETE ohne
   * `deleteTemplates` eine Vorschau mit der Baustein-Anzahl zurück.
   */
  const askDeleteFolder = async (folder: { id: number; name: string }) => {
    let templateCount = 0;
    try {
      const response = await fetch('/api/templates/folders', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        },
        body: JSON.stringify({ id: folder.id }),
      });
      const data = await response.json();
      if (data?.preview && data?.templateCount) {
        templateCount = (data.templateCount.personal || 0) + (data.templateCount.group || 0);
      }
    } catch {
      // Ohne Vorschau trotzdem fragen – dann ohne Anzahl.
    }
    setPendingFolderDelete({ id: folder.id, name: folder.name, templateCount });
  };

  /** Löschen bestätigen – mit Bausteinen oder Bausteine nach „Ohne Ordner“ verschieben. */
  const confirmDeleteFolder = async (deleteTemplates: boolean) => {
    if (!pendingFolderDelete) return;
    setFolderBusy(true);
    try {
      await fetch('/api/templates/folders', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        },
        body: JSON.stringify({ id: pendingFolderDelete.id, deleteTemplates }),
      });
      setPendingFolderDelete(null);
      await Promise.all([fetchFolders(), fetchTemplates()]);
      // Andere Ansichten (Werkzeugleiste) aktualisieren.
      window.dispatchEvent(new CustomEvent('templates-changed'));
    } catch {
      setError('Ordner konnte nicht gelöscht werden');
    }
    setFolderBusy(false);
  };

  const fetchUserGroups = async () => {
    try {
      const response = await fetch('/api/templates/my-groups', {
        headers: {
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        }
      });
      const data = await response.json();
      if (data.success && data.groups) {
        setUserGroups(data.groups);
      }
    } catch {
      // Gruppen sind optional, kein Fehler nötig
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setAdding(true);

    try {
      const response = await fetch('/api/templates', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        },
        body: JSON.stringify({
          name,
          content,
          field,
          folderId,
          formatRanges: normalizeRichTextRanges(contentFormats, content.length),
          groupIds: selectedGroupIds.size > 0 ? Array.from(selectedGroupIds) : false,
          optionalSentences,
        })
      });

      const data = await response.json();

      if (response.status === 401) {
        setError('Sitzung abgelaufen - bitte erneut anmelden');
        return;
      }

      if (!response.ok) {
        setError(data.error || `Fehler (${response.status})`);
        return;
      }

      if (data.success) {
        setSuccess('Textbaustein hinzugefügt');
        setName('');
        setContent('');
        setContentFormats([]);
        setField('befund');
        setFolderId(null);
        setSelectedGroupIds(new Set());
        setOptionalSentences([]);
        // In der Verwaltungsansicht schließt sich das Formular, damit der Baum
        // (mit dem neuen Baustein) wieder sichtbar ist.
        setShowCreateForm(false);
        await fetchTemplates();
        // Event senden um andere Komponenten zu aktualisieren
        window.dispatchEvent(new CustomEvent('templates-changed'));
        setTimeout(() => setSuccess(''), 3000);
      }
    } catch {
      setError('Netzwerkfehler');
    } finally {
      setAdding(false);
    }
  };

  /** Anlegen-Formular zurücksetzen und schließen (Verwaltungsansicht). */
  const handleCancelCreate = () => {
    setShowCreateForm(false);
    setName('');
    setContent('');
    setContentFormats([]);
    setField('befund');
    setFolderId(null);
    setSelectedGroupIds(new Set());
    setOptionalSentences([]);
    setError('');
  };

  const handleEdit = (template: Template) => {
    setEditingId(template.id);
    setEditScope(template.scope || null);
    setEditSelectedGroupIds(new Set());
    setEditName(template.name);
    setEditContent(template.content);
    setEditContentFormats(template.formatRanges ?? []);
    setEditField(template.field);
    setEditFolderId(template.folderId ?? null);
    setEditOptionalSentences(template.optionalSentences ?? []);
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setEditScope(null);
    setEditSelectedGroupIds(new Set());
    setEditName('');
    setEditContent('');
    setEditContentFormats([]);
    setEditField('befund');
    setEditFolderId(null);
    setEditOptionalSentences([]);
  };

  const handleSaveEdit = async () => {
    if (!editingId) return;

    // Confirm bei Gruppen-Bausteinen
    if (editScope === 'group') {
      if (!confirm('Baustein für alle Gruppenmitglieder verändern?')) {
        return;
      }
    }
    
    setError('');
    setSuccess('');

    try {
      const response = await fetch('/api/templates', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        },
        body: JSON.stringify({ 
          id: editingId, 
          name: editName, 
          content: editContent,
          field: editField,
          scope: editScope,
          folderId: editFolderId,
          groupIds: editSelectedGroupIds.size > 0 ? Array.from(editSelectedGroupIds) : false,
          formatRanges: normalizeRichTextRanges(editContentFormats, editContent.length),
          optionalSentences: editOptionalSentences,
        })
      });

      const data = await response.json();

      if (!response.ok) {
        setError(data.error || 'Fehler beim Speichern');
        return;
      }

      if (data.success) {
        // Wenn ein privater Baustein als Gruppenbaustein übernommen wurde,
        // den privaten Baustein löschen, damit er nicht doppelt angezeigt wird.
        if (editSelectedGroupIds.size > 0 && editScope !== 'group') {
          await fetch('/api/templates', {
            method: 'DELETE',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': getAuthHeader(),
              ...getDbTokenHeader()
            },
            body: JSON.stringify({ id: editingId })
          });
        }

        setSuccess('Textbaustein aktualisiert');
        handleCancelEdit();
        await fetchTemplates();
        // Event senden um andere Komponenten zu aktualisieren
        window.dispatchEvent(new CustomEvent('templates-changed'));
        setTimeout(() => setSuccess(''), 3000);
      }
    } catch {
      setError('Netzwerkfehler');
    }
  };

  const handleDelete = async (id: number, templateName: string, scope?: string) => {
    if (!confirm(`Textbaustein "${templateName}" wirklich löschen?`)) {
      return;
    }

    setError('');
    setSuccess('');

    try {
      const response = await fetch('/api/templates', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        },
        body: JSON.stringify({ id, scope })
      });

      const data = await response.json();

      if (!response.ok) {
        setError(data.error || 'Fehler beim Löschen');
        return;
      }

      if (data.success) {
        setSuccess('Textbaustein gelöscht');
        await fetchTemplates();
        // Event senden um andere Komponenten zu aktualisieren
        window.dispatchEvent(new CustomEvent('templates-changed'));
        setTimeout(() => setSuccess(''), 3000);
      }
    } catch {
      setError('Netzwerkfehler');
    }
  };

  const fieldLabels = {
    methodik: 'Methodik',
    befund: 'Befund',
    beurteilung: 'Beurteilung'
  };

  // ── Baumansicht: Ordner + Bausteine als Blätter ──────────────────────────

  /** Bausteine je Ordner (alphabetisch) für die Blätter des Baums. */
  const templatesByFolder = useMemo(() => {
    const map = new Map<number, Template[]>();
    for (const t of templates) {
      if (t.folderId === null || t.folderId === undefined) continue;
      const list = map.get(t.folderId);
      if (list) list.push(t);
      else map.set(t.folderId, [t]);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name, 'de'));
    }
    return map;
  }, [templates]);

  const knownFolderIds = useMemo(() => {
    const ids = new Set<number>();
    const walk = (nodes: FolderTreeNode[]) => {
      for (const node of nodes) {
        ids.add(node.id);
        walk(node.children);
      }
    };
    walk(folders);
    return ids;
  }, [folders]);

  /** Bausteine ohne (bekannten) Ordner – sie landen in der Gruppe „Ohne Ordner“. */
  const orphanTemplates = useMemo(
    () =>
      templates
        .filter((t) => t.folderId === null || t.folderId === undefined || !knownFolderIds.has(t.folderId))
        .sort((a, b) => a.name.localeCompare(b.name, 'de')),
    [templates, knownFolderIds],
  );

  // ── Komplexbriefe: gleiche Ordnerzuordnung wie die Bausteine ─────────────

  /** Komplexbriefe je Ordner (alphabetisch). */
  const complexByFolder = useMemo(() => {
    const map = new Map<number, ComplexTemplate[]>();
    for (const ct of complexTemplates) {
      if (ct.folderId === null || ct.folderId === undefined) continue;
      const list = map.get(ct.folderId);
      if (list) list.push(ct);
      else map.set(ct.folderId, [ct]);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name, 'de'));
    }
    return map;
  }, [complexTemplates]);

  /** Komplexbriefe ohne (bekannten) Ordner → Gruppe „Ohne Ordner“. */
  const orphanComplexTemplates = useMemo(
    () =>
      complexTemplates
        .filter((ct) => ct.folderId === null || ct.folderId === undefined || !knownFolderIds.has(ct.folderId))
        .sort((a, b) => a.name.localeCompare(b.name, 'de')),
    [complexTemplates, knownFolderIds],
  );

  /** Gesamtzahl (Bausteine + Komplexbriefe) je Ordner inklusive Unterordner. */
  const countByFolderAll = useMemo(() => {
    const map = new Map<number, number>();
    const walk = (nodes: FolderTreeNode[]): number => {
      let total = 0;
      for (const node of nodes) {
        const own =
          (templatesByFolder.get(node.id)?.length ?? 0) +
          (complexByFolder.get(node.id)?.length ?? 0) +
          walk(node.children);
        map.set(node.id, own);
        total += own;
      }
      return total;
    };
    walk(folders);
    return map;
  }, [folders, templatesByFolder, complexByFolder]);

  const toggleFolder = useCallback((key: number) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  // ── Drag & Drop: Bausteine in Ordner, Ordner in Ordner ───────────────────

  /** Ordner per Drag & Drop verschieben (null = oberste Ebene). */
  const moveFolderTo = async (folderId: number, newParentId: number | null) => {
    if (folderId === newParentId) return;
    try {
      const response = await fetch('/api/templates/folders', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        },
        body: JSON.stringify({ id: folderId, parentId: newParentId }),
      });
      if (response.ok) {
        await fetchFolders();
        window.dispatchEvent(new CustomEvent('templates-changed'));
      }
    } catch {
      setError('Ordner konnte nicht verschoben werden');
    }
  };

  /**
   * Baustein oder Komplexbrief per Drag & Drop in einen Ordner legen
   * (null = ohne Ordner). `scope === 'complex'` nutzt die Komplexbrief-Route.
   */
  const moveTemplateToFolder = async (
    templateId: number,
    targetFolderId: number | null,
    scope: string,
  ) => {
    const isComplex = scope === 'complex';
    try {
      const response = await fetch(isComplex ? '/api/templates/complex' : '/api/templates', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        },
        body: JSON.stringify(
          isComplex
            ? { id: templateId, folderId: targetFolderId }
            : { id: templateId, folderId: targetFolderId, scope },
        ),
      });
      if (response.ok) {
        if (isComplex) await fetchComplexTemplates();
        else await fetchTemplates();
        window.dispatchEvent(new CustomEvent('templates-changed'));
      }
    } catch {
      setError('Baustein konnte nicht verschoben werden');
    }
  };

  /** Ist `candidateId` ein Ordner innerhalb von `ancestorId`? (Zyklen-Schutz) */
  const isFolderInside = (candidateId: number, ancestorId: number): boolean => {
    const findNode = (nodes: FolderTreeNode[], id: number): FolderTreeNode | null => {
      for (const node of nodes) {
        if (node.id === id) return node;
        const found = findNode(node.children, id);
        if (found) return found;
      }
      return null;
    };
    const containsId = (nodes: FolderTreeNode[], id: number): boolean =>
      nodes.some((node) => node.id === id || containsId(node.children, id));

    const ancestor = findNode(folders, ancestorId);
    return ancestor ? containsId(ancestor.children, candidateId) : false;
  };

  /**
   * Gemeinsamer Drag-Start für Bausteine, Komplexbriefe und Ordner.
   * `dragKey` ist der Schlüssel des gezogenen Elements (`t-`/`c-`/`f-`-Präfix).
   */
  const handleDragStart = (
    e: React.DragEvent,
    payload: { templateId: number; scope: string } | { folderId: number },
  ) => {
    if ('folderId' in payload) {
      e.dataTransfer.setData('text/x-folder', JSON.stringify({ folderId: payload.folderId, treeId: 'personal' }));
      setDraggingKey(`f-${payload.folderId}`);
    } else {
      e.dataTransfer.setData('text/x-template', JSON.stringify(payload));
      setDraggingKey(`${payload.scope === 'complex' ? 'c' : 't'}-${payload.templateId}`);
    }
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragEnd = () => {
    setDraggingKey(null);
    setDragOverKey(null);
  };

  /** Ablegen auf einem Ordner (oder „Ohne Ordner“/Baum-Hintergrund = null). */
  const handleDropOn = async (e: React.DragEvent, targetFolderId: number | null) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverKey(null);

    // Ordner → als Unterordner des Ziels verschieben
    const folderRaw = e.dataTransfer.getData('text/x-folder');
    if (folderRaw) {
      try {
        const { folderId } = JSON.parse(folderRaw) as { folderId: number };
        if (folderId === targetFolderId) return;
        // Ordner nicht in sich selbst oder einen eigenen Unterordner hängen
        if (targetFolderId !== null && isFolderInside(targetFolderId, folderId)) return;
        await moveFolderTo(folderId, targetFolderId);
      } catch {
        // ungültige Nutzlast
      }
      return;
    }

    const raw = e.dataTransfer.getData('text/x-template');
    if (!raw) return;
    try {
      const { templateId, scope } = JSON.parse(raw) as { templateId: number; scope?: string };
      await moveTemplateToFolder(templateId, targetFolderId, scope ?? 'private');
    } catch {
      // ungültige Nutzlast
    }
  };

  /**
   * Schlichte, nicht bearbeitbare Ordnerzeile (für die geteilte Spalte).
   * Mit `onCopy` erscheint rechts ein Kopier-Symbol (ganzer Ordner).
   */
  const renderFolderHeader = (
    name: string,
    depth: number,
    expandable: boolean,
    isCollapsed: boolean,
    onToggle: () => void,
    onCopy?: () => void,
  ) => (
    <div
      className="group/folder flex items-center gap-1.5 rounded px-1 py-1 text-sm hover:bg-gray-100 dark:hover:bg-gray-800/60"
      style={{ paddingLeft: `${depth * 16 + 4}px` }}
    >
      <button
        type="button"
        onClick={onToggle}
        className="w-3.5 shrink-0 text-center text-[10px] text-gray-400"
        aria-expanded={!isCollapsed}
        aria-label={`${name} ${isCollapsed ? 'aufklappen' : 'zuklappen'}`}
      >
        {expandable ? (isCollapsed ? '▶' : '▼') : ''}
      </button>
      <span className="shrink-0" aria-hidden="true">{isCollapsed ? '📁' : '📂'}</span>
      <button
        type="button"
        onClick={onToggle}
        className="min-w-0 flex-1 truncate text-left font-medium text-gray-800 dark:text-gray-100"
        title={name}
      >
        {name}
      </button>
      {onCopy && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onCopy(); }}
          disabled={folderBusy}
          className="shrink-0 rounded p-0.5 text-gray-400 hover:text-blue-600 disabled:opacity-40"
          title={`Ordner „${name}“ mit allen Bausteinen in meine Bausteine kopieren`}
          aria-label={`Ordner ${name} in meine Bausteine kopieren`}
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="9" y="9" width="13" height="13" rx="2" />
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          </svg>
        </button>
      )}
    </div>
  );

  /**
   * Kopfzeile eines Ordners: auf-/zuklappbar, mit Inline-Umbenennen,
   * Aktionen (✎ Umbenennen, × Löschen) und als Drag-&-Drop-Ziel.
   * `folder === null` ist die virtuelle Gruppe „Ohne Ordner“ (ohne Aktionen,
   * aber als Ablage-Ziel zum Herausnehmen von Bausteinen).
   */
  const renderFolderRow = (
    folder: FolderTreeNode | null,
    name: string,
    depth: number,
    expandable: boolean,
    count: number,
  ) => {
    const key = folder?.id ?? ORPHAN_GROUP_KEY;
    const isCollapsed = collapsedFolders.has(key);
    const isRealFolder = folder !== null;
    const isRenaming = renamingFolderId === key;
    const isDragOver = dragOverKey === key;
    const isDragging = folder !== null && draggingKey === `f-${folder.id}`;
    return (
      <div
        className={`flex items-center gap-1.5 rounded px-1 py-1 text-sm transition-colors ${
          isDragOver
            ? 'bg-emerald-100 text-emerald-800 ring-1 ring-emerald-400 dark:bg-emerald-900/40 dark:text-emerald-200 dark:ring-emerald-600'
            : 'hover:bg-gray-100 dark:hover:bg-gray-800/60'
        } ${isDragging ? 'opacity-50' : ''}`}
        style={{ paddingLeft: `${depth * 16 + 4}px` }}
        draggable={isRealFolder && !isRenaming}
        onDragStart={isRealFolder ? (e) => handleDragStart(e, { folderId: folder.id }) : undefined}
        onDragEnd={handleDragEnd}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'move';
          setDragOverKey(key);
        }}
        onDragLeave={(e) => {
          const related = e.relatedTarget as Node | null;
          if (!e.currentTarget.contains(related)) {
            setDragOverKey((prev) => (prev === key ? null : prev));
          }
        }}
        onDrop={(e) => void handleDropOn(e, folder?.id ?? null)}
      >
        <button
          type="button"
          onClick={() => toggleFolder(key)}
          className="w-3.5 shrink-0 text-center text-[10px] text-gray-400"
          aria-expanded={!isCollapsed}
          aria-label={`${name} ${isCollapsed ? 'aufklappen' : 'zuklappen'}`}
        >
          {expandable ? (isCollapsed ? '▶' : '▼') : ''}
        </button>
        <span className="shrink-0" aria-hidden="true">{isCollapsed ? '📁' : '📂'}</span>

        {isRenaming ? (
          <input
            type="text"
            value={renameFolderValue}
            onChange={(e) => setRenameFolderValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleRenameFolder(key);
              if (e.key === 'Escape') {
                setRenamingFolderId(null);
                setRenameFolderValue('');
              }
            }}
            onBlur={() => void handleRenameFolder(key)}
            className="min-w-0 flex-1 rounded border border-blue-400 bg-white px-1 py-0 text-sm outline-none dark:bg-gray-800"
            autoFocus
          />
        ) : (
          <button
            type="button"
            onClick={() => toggleFolder(key)}
            className="min-w-0 flex-1 truncate text-left font-medium text-gray-800 dark:text-gray-100"
            title={name}
          >
            {name}
          </button>
        )}

        <span className="shrink-0 text-[10px] text-gray-400">{count}</span>

        {isRealFolder && !isRenaming && (
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => {
                setCreatingFolder({ parentId: key });
                setNewFolderName('');
                // Damit die neue Zeile sichtbar ist.
                setCollapsedFolders((prev) => {
                  const next = new Set(prev);
                  next.delete(key);
                  return next;
                });
              }}
              className="rounded p-0.5 text-gray-400 hover:text-blue-600"
              title="Unterordner anlegen"
              aria-label={`Unterordner in ${name} anlegen`}
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 5v14" />
                <path d="M5 12h14" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => {
                setRenameFolderValue(name);
                setRenamingFolderId(key);
              }}
              className="rounded p-0.5 text-gray-400 hover:text-blue-600"
              title="Ordner umbenennen"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => void askDeleteFolder({ id: key, name })}
              className="rounded p-0.5 text-gray-400 hover:text-red-600"
              title="Ordner löschen"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 6h18" />
                <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
              </svg>
            </button>
          </div>
        )}
      </div>
    );
  };

  /**
   * Inline-Eingabe für einen neuen Ordner. Steht entweder am Ende des Baums
   * (oberste Ebene) oder direkt unter dem Eltern-Ordner (`depth` = dessen
   * Tiefe + 1). Enter legt an, Escape bricht ab, Verlassen übernimmt.
   */
  const renderFolderCreateRow = (parentId: number | null, depth: number) => (
    <div
      className="flex items-center gap-1.5 py-1"
      style={{ paddingLeft: `${depth * 16 + 4}px` }}
    >
      <span className="w-3.5 shrink-0" aria-hidden="true" />
      <span className="shrink-0" aria-hidden="true">📁</span>
      <input
        type="text"
        value={newFolderName}
        onChange={(e) => setNewFolderName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void handleCreateFolder(parentId);
          if (e.key === 'Escape') {
            setCreatingFolder(null);
            setNewFolderName('');
          }
        }}
        onBlur={() => void handleCreateFolder(parentId)}
        className="min-w-0 flex-1 rounded border border-blue-400 bg-white px-1 py-0 text-sm outline-none dark:bg-gray-800"
        placeholder="Ordnername…"
        aria-label="Name des neuen Ordners"
        autoFocus
      />
    </div>
  );

  /** Ein Baustein als Blatt des Baums – ziehbar, um ihn in Ordner zu sortieren. */
  const renderTemplateLeaf = (template: Template, depth: number) => (
    <div
      key={template.id}
      draggable
      onDragStart={(e) => handleDragStart(e, { templateId: template.id, scope: template.scope ?? 'private' })}
      onDragEnd={handleDragEnd}
      className={`rounded-lg border border-gray-200 bg-white p-2 dark:border-gray-700 dark:bg-gray-800 ${
        draggingKey === `t-${template.id}` ? 'opacity-50' : ''
      }`}
      style={{ marginLeft: `${depth * 16 + 22}px` }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-sm">{template.name}</span>
            <span className="text-xs px-1.5 py-0.5 bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 rounded">
              {fieldLabels[template.field]}
            </span>
            {template.scope === 'group' && (
              <span className="text-xs px-1.5 py-0.5 bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 rounded" title={template.groupName ? `Gruppe: ${template.groupName}` : 'Abteilungs-Baustein'}>
                {template.groupName || 'Abteilung'}
              </span>
            )}
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 line-clamp-2">
            <BracketHighlight text={template.content} />
          </p>
        </div>
        <div className="flex shrink-0 gap-1">
          <button
            onClick={() => handleEdit(template)}
            className="p-1 text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded"
            title="Bearbeiten"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>
            </svg>
          </button>
          <button
            onClick={() => handleDelete(template.id, template.name, template.scope)}
            className="p-1 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded"
            title="Löschen"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 6h18"/>
              <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/>
              <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>
            </svg>
          </button>
        </div>
      </div>
    </div>
  );

  /**
   * Ein Komplexbrief als Blatt des Baums – ziehbar, um ihn in Ordner zu
   * sortieren. Bearbeiten/Löschen läuft weiter über die Komplexbrief-Ansicht.
   */
  const renderComplexLeaf = (template: ComplexTemplate, depth: number) => {
    const names = (template.templateNames ?? []).map((n) => n.name);
    return (
      <div
        key={`complex-${template.id}`}
        draggable
        onDragStart={(e) => handleDragStart(e, { templateId: template.id, scope: 'complex' })}
        onDragEnd={handleDragEnd}
        className={`rounded-lg border border-gray-200 bg-white p-2 dark:border-gray-700 dark:bg-gray-800 ${
          draggingKey === `c-${template.id}` ? 'opacity-50' : ''
        }`}
        style={{ marginLeft: `${depth * 16 + 22}px` }}
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-sm" aria-hidden="true">🧩</span>
            <span className="font-medium text-sm">{template.name}</span>
            <span className="text-xs px-1.5 py-0.5 bg-violet-100 dark:bg-violet-900/30 text-violet-700 dark:text-violet-300 rounded">
              Komplexbrief
            </span>
            <span className="text-[10px] text-gray-400">
              {template.templateIds.length} Baustein{template.templateIds.length !== 1 ? 'e' : ''}
            </span>
          </div>
          {names.length > 0 && (
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 line-clamp-2">
              {names.join(' · ')}
            </p>
          )}
        </div>
      </div>
    );
  };

  /** Ordner-Knoten rekursiv: erst Unterordner, dann Bausteine/Komplexbriefe. */
  const renderFolderNode = (folder: FolderTreeNode, depth: number): ReactNode => {
    const isCollapsed = collapsedFolders.has(folder.id);
    const own = templatesByFolder.get(folder.id) ?? [];
    const ownComplex = complexByFolder.get(folder.id) ?? [];
    const total = countByFolderAll.get(folder.id) ?? 0;
    return (
      <div key={folder.id}>
        {renderFolderRow(
          folder,
          folder.name,
          depth,
          folder.children.length > 0 || own.length > 0 || ownComplex.length > 0,
          total,
        )}
        {!isCollapsed && (
          <div className="space-y-1 pb-1">
            {folder.children.map((child) => renderFolderNode(child, depth + 1))}
            {ownComplex.map((ct) => renderComplexLeaf(ct, depth + 1))}
            {own.map((t) => renderTemplateLeaf(t, depth + 1))}
            {creatingFolder?.parentId === folder.id && renderFolderCreateRow(folder.id, depth + 1)}
          </div>
        )}
      </div>
    );
  };

  // ── Geteilte Bausteine (rechte Spalte) ──────────────────────────────────

  /**
   * Legt eine Kopie eines geteilten Bausteins in den eigenen Bausteinen an.
   * Bei Namenskonflikt wird automatisch „ (Kopie)“ angehängt.
   */
  const copyTemplateToPersonal = useCallback(async (
    template: { name: string; content: string; field: Template['field']; formatRanges?: RichTextFormatRange[] },
    folderId: number | null,
  ): Promise<{ ok: boolean; name?: string; error?: string }> => {
    const baseName = template.name;
    const candidates = [baseName, ...Array.from({ length: 9 }, (_, i) => `${baseName} (Kopie${i === 0 ? '' : ` ${i + 1}`})`)];
    for (const name of candidates) {
      const response = await fetch('/api/templates', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        },
        body: JSON.stringify({
          name,
          content: template.content,
          field: template.field,
          formatRanges: template.formatRanges ?? [],
          folderId,
        }),
      });
      const data = await response.json();
      if (response.ok && data.success) return { ok: true, name };
      // Nur bei Namenskonflikt weiterprobieren, sonst abbrechen.
      if (!String(data.error || '').includes('existiert bereits')) {
        return { ok: false, error: data.error || 'Kopieren fehlgeschlagen' };
      }
    }
    return { ok: false, error: 'Zu viele gleichnamige Bausteine' };
  }, [getAuthHeader, getDbTokenHeader]);

  /**
   * Kopiert einen geteilten Baustein in die eigenen Bausteine.
   */
  const handleCopySharedTemplate = async (template: Template) => {
    setError('');
    setSuccess('');
    try {
      const result = await copyTemplateToPersonal(template, null);
      if (!result.ok) {
        setError(`Kopieren fehlgeschlagen: ${result.error || 'unbekannter Fehler'}`);
        return;
      }
      setSuccess(`„${result.name}“ in meine Bausteine kopiert`);
      setTimeout(() => setSuccess(''), 3000);
      await fetchTemplates();
      window.dispatchEvent(new CustomEvent('templates-changed'));
    } catch {
      setError('Netzwerkfehler');
    }
  };

  /** Legt einen eigenen Ordner an und liefert die neue Ordner-ID (null = Fehler). */
  const createPersonalFolder = useCallback(async (name: string, parentId: number | null): Promise<number | null> => {
    const response = await fetch('/api/templates/folders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': getAuthHeader(),
        ...getDbTokenHeader()
      },
      body: JSON.stringify({ name, parentId }),
    });
    const data = await response.json();
    if (response.ok && data.success && data.folder?.id) return Number(data.folder.id);
    return null;
  }, [getAuthHeader, getDbTokenHeader]);

  /**
   * Kopiert einen kompletten Gruppen-Ordner in die eigenen Bausteine:
   * der Ordner samt Unterordnern (gleiche Namen, gleiche Struktur) und aller
   * darin enthaltenen Bausteine. Namenskonflikte bei Bausteinen werden wie
   * beim Einzel-Kopieren mit „ (Kopie)“ aufgelöst.
   */
  const handleCopySharedFolder = async (
    folder: FolderTreeNode,
    byFolder: Map<number, Template[]>,
  ) => {
    const plan = buildFolderCopyPlan(folder, byFolder);
    const templateTotal = plan.reduce((sum, step) => sum + step.items.length, 0);
    if (!confirm(
      `Ordner „${folder.name}“ in meine Bausteine kopieren?\n\n` +
      `${templateTotal} Baustein(e) in ${plan.length} Ordner(n) werden übernommen.`
    )) return;

    setError('');
    setSuccess('');
    setFolderBusy(true);
    try {
      let copiedTemplates = 0;
      let failedTemplates = 0;
      /** neue Ordner-ID je Plan-Schritt */
      const newFolderIds: (number | null)[] = [];

      for (const step of plan) {
        const parentId = step.parentIndex === null ? null : newFolderIds[step.parentIndex];
        const newFolderId = await createPersonalFolder(step.name, parentId ?? null);
        newFolderIds.push(newFolderId);
        if (newFolderId === null) throw new Error(`Ordner „${step.name}“ konnte nicht angelegt werden`);

        for (const template of step.items) {
          const result = await copyTemplateToPersonal(template, newFolderId);
          if (result.ok) copiedTemplates++;
          else failedTemplates++;
        }
      }

      await Promise.all([fetchFolders(), fetchTemplates()]);
      window.dispatchEvent(new CustomEvent('templates-changed'));

      if (failedTemplates > 0) {
        setError(`Ordner kopiert, aber ${failedTemplates} Baustein(e) konnten nicht übernommen werden.`);
      } else {
        setSuccess(`Ordner „${folder.name}“ kopiert: ${copiedTemplates} Baustein(e) in ${plan.length} Ordner(n)`);
        setTimeout(() => setSuccess(''), 4000);
      }
    } catch (err: any) {
      setError(err?.message || 'Ordner konnte nicht kopiert werden');
    } finally {
      setFolderBusy(false);
    }
  };

  /** Geteilte Bausteine je Gruppe → je Ordner (nur für die Anzeige). */
  const sharedTree = useMemo(() => {
    const byGroup = new Map<number, { groupName: string; folders: FolderTreeNode[]; byFolder: Map<number, Template[]>; orphans: Template[] }>();

    const ensure = (groupId: number, groupName: string) => {
      let entry = byGroup.get(groupId);
      if (!entry) {
        entry = {
          groupName,
          folders: sharedFolders.get(groupId) ?? [],
          byFolder: new Map(),
          orphans: [],
        };
        byGroup.set(groupId, entry);
      }
      return entry;
    };

    for (const t of sharedTemplates) {
      const groupId = t.groupId ?? 0;
      const entry = ensure(groupId, t.groupName || `Gruppe ${groupId}`);
      if (t.groupName) entry.groupName = t.groupName;
      if (t.folderId === null || t.folderId === undefined) {
        entry.orphans.push(t);
        continue;
      }
      const list = entry.byFolder.get(t.folderId);
      if (list) list.push(t);
      else entry.byFolder.set(t.folderId, [t]);
    }

    for (const entry of byGroup.values()) {
      entry.orphans.sort((a, b) => a.name.localeCompare(b.name, 'de'));
      for (const list of entry.byFolder.values()) {
        list.sort((a, b) => a.name.localeCompare(b.name, 'de'));
      }
    }

    // Nach Gruppennamen sortiert ausgeben.
    return Array.from(byGroup.entries())
      .map(([groupId, entry]) => ({ groupId, ...entry }))
      .sort((a, b) => a.groupName.localeCompare(b.groupName, 'de'));
  }, [sharedTemplates, sharedFolders]);

  const hasSharedPane = sharedTree.length > 0;

  /** Ein geteilter Baustein (read-only) mit Kopier-Aktion. */
  const renderSharedLeaf = (template: Template, depth: number) => (
    <div
      key={`shared-${template.groupId}-${template.id}`}
      className="rounded-lg border border-amber-200 bg-amber-50/50 p-2 dark:border-amber-900/60 dark:bg-amber-900/10"
      style={{ marginLeft: `${depth * 16 + 22}px` }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-sm">{template.name}</span>
            <span className="text-xs px-1.5 py-0.5 bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 rounded">
              {fieldLabels[template.field]}
            </span>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 line-clamp-2">
            <BracketHighlight text={template.content} />
          </p>
          {template.addedBy && (
            <p className="mt-0.5 text-[10px] text-gray-400 dark:text-gray-500">
              hinzugefügt von {template.addedBy}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => void handleCopySharedTemplate(template)}
          className="shrink-0 rounded p-1 text-gray-400 hover:text-blue-600"
          title="In meine Bausteine kopieren"
          aria-label={`${template.name} in meine Bausteine kopieren`}
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="9" y="9" width="13" height="13" rx="2" />
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          </svg>
        </button>
      </div>
    </div>
  );

  /** Ordner-Knoten eines Gruppen-Baums (read-only, Blätter sind Kopier-Ziele). */
  const renderSharedFolderNode = (
    folder: FolderTreeNode,
    byFolder: Map<number, Template[]>,
    depth: number,
  ): ReactNode => {
    const isCollapsed = collapsedFolders.has(folder.id);
    const own = byFolder.get(folder.id) ?? [];
    return (
      <div key={`shared-folder-${folder.id}`}>
        {renderFolderHeader(
          folder.name,
          depth,
          folder.children.length > 0 || own.length > 0,
          isCollapsed,
          () => toggleFolder(folder.id),
          () => void handleCopySharedFolder(folder, byFolder),
        )}
        {!isCollapsed && (
          <div className="space-y-1 pb-1">
            {folder.children.map((child) => renderSharedFolderNode(child, byFolder, depth + 1))}
            {own.map((t) => renderSharedLeaf(t, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  if (loading) {
    return <div className="text-center py-4">Lade Textbausteine...</div>;
  }

  /**
   * Formular „Neuer Textbaustein“. Wird im `create`-Modus oben angezeigt und in
   * der Verwaltungsansicht über den Knopf „＋ Neuer Baustein“ eingeblendet.
   */
  const renderCreateForm = () => (
    <form
      id="tm-create-form"
      onSubmit={handleAdd}
      className="flex flex-col flex-1 min-h-0 gap-3 p-3 bg-gray-50 dark:bg-gray-800 rounded-lg"
    >
      <h3 className="font-medium text-sm flex-shrink-0">Neuer Textbaustein</h3>
      <div id="tm-create-name-row" className="flex gap-2 flex-shrink-0">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Name (z.B. CCT, MRT Knie)"
          className="flex-1 px-3 py-1.5 text-sm border rounded dark:bg-gray-700 dark:border-gray-600"
          required
          autoFocus
        />
        <select
          value={field}
          onChange={(e) => setField(e.target.value as any)}
          className="px-2 py-1.5 text-sm border rounded dark:bg-gray-700 dark:border-gray-600"
        >
          <option value="methodik">Methodik</option>
          <option value="befund">Befund</option>
          <option value="beurteilung">Beurteilung</option>
        </select>
        {apiFetch && (
          <FolderSelect
            value={folderId}
            onChange={setFolderId}
            apiFetch={apiFetch}
          />
        )}
      </div>
      <TemplateRichTextEditor
        value={content}
        formats={contentFormats}
        onChange={(value, formats) => {
          setContent(value);
          setContentFormats(formats);
        }}
        placeholder="Textbaustein-Inhalt..."
        className="w-full px-3 py-2 text-sm border rounded dark:bg-gray-700 dark:border-gray-600 bg-white flex-1 min-h-[160px] overflow-y-auto"
        disabled={adding}
      />

      <div className="min-h-0">
        <OptionalSentencesEditor
          value={optionalSentences}
          onChange={setOptionalSentences}
          disabled={adding}
          getSectionOptions={() => parseSectionMarkers(content).map((section) => section.name)}
          sectionExists={(name) => parseSectionMarkers(content).some((section) => section.name === name)}
        />
      </div>

      <div className="flex gap-2 flex-shrink-0">
        <button
          type="submit"
          disabled={adding || !name.trim() || !content.trim()}
          className="flex-1 px-3 py-1.5 text-sm bg-blue-500 text-white rounded hover:bg-blue-600 disabled:opacity-50"
        >
          {adding ? 'Speichere...' : '+ Textbaustein hinzufügen'}
        </button>
        {mode === 'manage' && (
          <button
            type="button"
            onClick={handleCancelCreate}
            disabled={adding}
            className="px-3 py-1.5 text-sm bg-gray-200 dark:bg-gray-700 rounded hover:bg-gray-300 dark:hover:bg-gray-600 disabled:opacity-50"
          >
            Abbrechen
          </button>
        )}
      </div>
    </form>
  );

  return (
    <div id="templates-manager-root" className="flex min-h-0 flex-1 flex-col">
      {/* Add form – im 'create'-Modus immer sichtbar */}
      {mode === 'create' && renderCreateForm()}

      {error && (
        <div id="tm-error" className="p-2 text-sm text-red-600 bg-red-50 dark:bg-red-900/20 rounded flex-shrink-0">
          {error}
        </div>
      )}

      {success && (
        <div id="tm-success" className="p-2 text-sm text-green-600 bg-green-50 dark:bg-green-900/20 rounded flex-shrink-0">
          {success}
        </div>
      )}

      {/* Templates list – nur im 'manage'-Modus */}
      {mode === 'manage' && (
        <div id="tm-manage-root" className="flex flex-1 min-h-0 gap-4">
          {/* ── Linke Spalte: meine Bausteine / Komplexbriefe ── */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-2 flex-shrink-0">
            <h3 className="font-medium text-sm text-gray-600 dark:text-gray-400">
              Meine Textbausteine ({templates.length})
              {SHOW_COMPLEX_TEMPLATES && complexTemplates.length > 0 && ` · Komplexbriefe (${complexTemplates.length})`}
            </h3>
            {editingId === null && !showCreateForm && (
              <>
                <button
                  id="tm-new-folder"
                  type="button"
                  onClick={() => {
                    setCreatingFolder({ parentId: null });
                    setNewFolderName('');
                    setError('');
                    setSuccess('');
                  }}
                  disabled={folderBusy}
                  className="ml-auto shrink-0 rounded-lg border border-gray-300 px-2 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
                  title="Neuen Ordner auf oberster Ebene anlegen"
                >
                  ＋ Neuer Ordner
                </button>
                <button
                  id="tm-new-template"
                  type="button"
                  onClick={() => {
                    setShowCreateForm(true);
                    setError('');
                    setSuccess('');
                  }}
                  className="shrink-0 rounded-lg border border-gray-300 px-2 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
                  title="Neuen Textbaustein anlegen"
                >
                  ＋ Neuer Baustein
                </button>
              </>
            )}
          </div>

        {showCreateForm ? (
          renderCreateForm()
        ) : templates.length === 0 && complexTemplates.length === 0 && folders.length === 0 && creatingFolder === null ? (
          /* Wirklich nichts vorhanden: Hinweis statt leerem Baum. Sobald Ordner
             existieren oder einer angelegt wird, zeigt der Baum sie – sonst
             wäre ein leerer Ordner unsichtbar und die Eingabe verschwunden. */
          <p className="text-sm text-gray-500 italic">
            Noch keine Textbausteine vorhanden – mit „＋ Neuer Baustein“ anlegen.
          </p>
        ) : editingId !== null ? (
          /* Nur den gerade editierten Baustein anzeigen, vollflächig */
          <div id="tm-edit-container" className="flex flex-col flex-1 min-h-0">
            {templates.filter(t => t.id === editingId).map(template => (
              <div key={template.id} className="flex flex-col flex-1 min-h-0 p-3 bg-white dark:bg-gray-800 border dark:border-gray-700 rounded-lg">
                <div id="tm-edit-form-body" className="flex flex-col flex-1 min-h-0 gap-2">
                  <div id="tm-edit-name-row" className="flex gap-2 flex-shrink-0">
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="flex-1 px-2 py-1 text-sm border rounded dark:bg-gray-700 dark:border-gray-600"
                    />
                    <select
                      value={editField}
                      onChange={(e) => setEditField(e.target.value as any)}
                      className="px-2 py-1 text-sm border rounded dark:bg-gray-700 dark:border-gray-600"
                    >
                      <option value="methodik">Methodik</option>
                      <option value="befund">Befund</option>
                      <option value="beurteilung">Beurteilung</option>
                    </select>
                    {apiFetch && (
                      <FolderSelect
                        value={editFolderId}
                        onChange={setEditFolderId}
                        apiFetch={apiFetch}
                      />
                    )}
                  </div>
                  <TemplateRichTextEditor
                    value={editContent}
                    formats={editContentFormats}
                    onChange={(value, formats) => {
                      setEditContent(value);
                      setEditContentFormats(formats);
                    }}
                    className="w-full px-2 py-1 text-sm border rounded dark:bg-gray-700 dark:border-gray-600 bg-white flex-1 min-h-[160px] overflow-y-auto"
                  />
                  <div className="min-h-0">
                    <OptionalSentencesEditor
                      value={editOptionalSentences}
                      onChange={setEditOptionalSentences}
                      getSectionOptions={() => parseSectionMarkers(editContent).map((section) => section.name)}
                      sectionExists={(name) => parseSectionMarkers(editContent).some((section) => section.name === name)}
                    />
                  </div>
                  {template.scope === 'group' ? (
                    <div className="flex items-center gap-2 text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 px-2 py-1 rounded flex-shrink-0">
                      <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
                      <span>Abteilungs-Baustein – Änderung gilt für alle Gruppenmitglieder</span>
                    </div>
                  ) : null}
                  <div id="tm-edit-actions" className="flex gap-2 flex-shrink-0">
                    <button
                      onClick={handleSaveEdit}
                      className="px-3 py-1 text-xs bg-green-500 text-white rounded hover:bg-green-600"
                    >
                      Speichern
                    </button>
                    <button
                      onClick={handleCancelEdit}
                      className="px-3 py-1 text-xs bg-gray-300 dark:bg-gray-600 rounded hover:bg-gray-400"
                    >
                      Abbrechen
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div
            className={`mt-2 space-y-0.5 flex-1 min-h-0 overflow-y-auto rounded-lg p-1 transition-colors ${
              dragOverKey === ROOT_DROP_KEY
                ? 'bg-emerald-50 ring-1 ring-emerald-400 dark:bg-emerald-900/20 dark:ring-emerald-600'
                : ''
            }`}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              setDragOverKey(ROOT_DROP_KEY);
            }}
            onDragLeave={(e) => {
              const related = e.relatedTarget as Node | null;
              if (!e.currentTarget.contains(related)) {
                setDragOverKey((prev) => (prev === ROOT_DROP_KEY ? null : prev));
              }
            }}
            onDrop={(e) => void handleDropOn(e, null)}
          >
            {/* Klassischer Baum: Ordner (auf-/zuklappbar) mit Bausteinen und
                Komplexbriefen als Blätter, am Ende die Elemente ohne Ordner. */}
            {folders.map((folder) => renderFolderNode(folder, 0))}

            {/* Neuer Ordner auf oberster Ebene (Inline-Eingabe). */}
            {creatingFolder?.parentId === null && renderFolderCreateRow(null, 0)}

            {(orphanTemplates.length > 0 || orphanComplexTemplates.length > 0) && (
              <div>
                {renderFolderRow(
                  null,
                  'Ohne Ordner',
                  0,
                  true,
                  orphanTemplates.length + orphanComplexTemplates.length,
                )}
                {!collapsedFolders.has(ORPHAN_GROUP_KEY) && (
                  <div className="space-y-1 pb-1">
                    {orphanComplexTemplates.map((ct) => renderComplexLeaf(ct, 1))}
                    {orphanTemplates.map((t) => renderTemplateLeaf(t, 1))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {editingId === null && (templates.length > 0 || (SHOW_COMPLEX_TEMPLATES && complexTemplates.length > 0)) && (
          <p className="mt-2 shrink-0 text-[10px] leading-tight text-gray-400 dark:text-gray-500">
            {SHOW_COMPLEX_TEMPLATES
              ? 'Bausteine und Komplexbriefe (🧩) in einen Ordner ziehen, um sie zu sortieren. Ordner lassen sich ineinander ziehen; auf den freien Bereich ziehen verschiebt sie auf die oberste Ebene.'
              : 'Bausteine in einen Ordner ziehen, um sie zu sortieren. Ordner lassen sich ineinander ziehen; auf den freien Bereich ziehen verschiebt sie auf die oberste Ebene.'}
          </p>
        )}
          </div>

          {/* ── Rechte Spalte: geteilte Abteilungs-Bausteine (read-only) ── */}
          {hasSharedPane && (
            <div className="flex w-[340px] shrink-0 flex-col min-h-0 border-l border-gray-200 pl-4 dark:border-gray-700">
              <h3 className="font-medium text-sm text-gray-600 dark:text-gray-400 flex-shrink-0">
                🏢 Abteilung (geteilt)
              </h3>
              <p className="mt-0.5 shrink-0 text-[10px] leading-tight text-gray-400 dark:text-gray-500">
                Bausteine aus meinen Gruppen – nur ansehen. Mit dem Kopier-Symbol
                landen einzelne Bausteine in meinen eigenen; das Symbol an einem
                Ordner übernimmt den ganzen Ordner inkl. Unterordner.
              </p>
              <div className="mt-2 flex-1 space-y-0.5 overflow-y-auto rounded-lg p-1">
                {sharedTree.map((group) => (
                  <div key={group.groupId}>
                    <div className="px-1 py-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                      🏢 {group.groupName}
                    </div>
                    {group.folders.map((folder) => renderSharedFolderNode(folder, group.byFolder, 1))}
                    {group.orphans.length > 0 && (
                      <div>
                        {renderFolderHeader(
                          'Ohne Ordner',
                          1,
                          true,
                          collapsedFolders.has(sharedOrphanKey(group.groupId)),
                          () => toggleFolder(sharedOrphanKey(group.groupId)),
                        )}
                        {!collapsedFolders.has(sharedOrphanKey(group.groupId)) && (
                          <div className="space-y-1 pb-1">
                            {group.orphans.map((t) => renderSharedLeaf(t, 2))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Ordner löschen: Bestätigung mit Wahl (mit/ohne Bausteine) ── */}
      {pendingFolderDelete && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30"
          onClick={() => !folderBusy && setPendingFolderDelete(null)}
        >
          <div
            className="mx-4 w-full max-w-sm rounded-xl border border-gray-200 bg-white p-4 shadow-2xl dark:border-gray-700 dark:bg-gray-800"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 text-sm font-medium text-gray-900 dark:text-gray-100">
              Ordner löschen
            </div>
            <p className="mb-1 text-xs text-gray-600 dark:text-gray-400">
              Möchtest du den Ordner <strong>&bdquo;{pendingFolderDelete.name}&ldquo;</strong> wirklich löschen?
            </p>
            {pendingFolderDelete.templateCount > 0 && (
              <p className="mb-3 text-xs text-amber-600 dark:text-amber-400">
                ⚠️ Enthält {pendingFolderDelete.templateCount} Baustein
                {pendingFolderDelete.templateCount !== 1 ? 'e' : ''}.
              </p>
            )}
            <div className="mt-3 flex flex-col gap-1.5">
              {pendingFolderDelete.templateCount > 0 ? (
                <>
                  <button
                    type="button"
                    onClick={() => void confirmDeleteFolder(true)}
                    disabled={folderBusy}
                    className="w-full rounded-lg bg-red-500 px-3 py-1.5 text-xs text-white hover:bg-red-600 disabled:opacity-50"
                  >
                    {folderBusy ? 'Lösche...' : 'Bausteine im Ordner mit löschen'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void confirmDeleteFolder(false)}
                    disabled={folderBusy}
                    className="w-full rounded-lg bg-gray-100 px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-200 disabled:opacity-50 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600"
                  >
                    Ordner löschen und Bausteine in &bdquo;Ohne Ordner&ldquo; verschieben
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => void confirmDeleteFolder(false)}
                  disabled={folderBusy}
                  className="w-full rounded-lg bg-red-500 px-3 py-1.5 text-xs text-white hover:bg-red-600 disabled:opacity-50"
                >
                  {folderBusy ? 'Lösche...' : 'Ordner löschen'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setPendingFolderDelete(null)}
                disabled={folderBusy}
                className="w-full rounded-lg px-3 py-1.5 text-xs text-gray-500 hover:text-gray-700 disabled:opacity-50 dark:text-gray-400 dark:hover:text-gray-200"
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
