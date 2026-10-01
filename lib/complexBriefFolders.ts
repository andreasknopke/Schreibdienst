import type { RichTextFormatRange } from '@/lib/richTextFormatting';

/**
 * Hilfsfunktionen für den Komplexbrief:
 * - Ordnerpfade aus der Ordner-Baumstruktur aufbauen
 * - Baustein-Blöcke mit Ordnernamen als Zwischenüberschriften zusammenfügen
 */

export interface FolderTreeNode {
  id: number;
  /** Eltern-Ordner (null = oberste Ebene) – wird u. a. vom FolderExplorer gebraucht. */
  parentId: number | null;
  name: string;
  children: FolderTreeNode[];
}

export interface FlatFolderItem {
  id: number;
  parentId: number | null;
  name: string;
  children?: FlatFolderItem[];
}

/**
 * Baut aus einer flachen Ordnerliste (wie sie die Ordner-API liefert)
 * eine verschachtelte Baumstruktur auf.
 */
export function buildFolderTreeFromFlat(flatList: FlatFolderItem[]): FolderTreeNode[] {
  const map = new Map<number, FolderTreeNode>();
  const roots: FolderTreeNode[] = [];

  for (const item of flatList) {
    map.set(item.id, { id: item.id, parentId: item.parentId ?? null, name: item.name, children: [] });
  }

  for (const item of flatList) {
    const node = map.get(item.id)!;
    if (item.parentId !== null && map.has(item.parentId)) {
      map.get(item.parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  return roots;
}

/**
 * Baut aus einer (verschachtelten) Ordnerstruktur eine Map
 * `folderId → voller Pfad` auf, z. B. `5 → "Orthopädie / Knie"`.
 *
 * @param trees   Wurzel-Ordner der Struktur (bereits als Baum)
 * @param prefix  Optionaler Präfix für die Pfade (z. B. Gruppenname)
 */
export function buildFolderPathMap(
  trees: FolderTreeNode[],
  prefix?: string,
): Map<number, string> {
  const map = new Map<number, string>();

  const walk = (nodes: FolderTreeNode[], parentPath: string) => {
    for (const node of nodes) {
      const path = parentPath ? `${parentPath} / ${node.name}` : node.name;
      map.set(node.id, path);
      walk(node.children, path);
    }
  };

  walk(trees, prefix ?? '');
  return map;
}

/** Ein Schritt beim Kopieren eines Ordner-Strangs (siehe `buildFolderCopyPlan`). */
export interface FolderCopyStep<T> {
  /** Ordner-ID im Quellbaum. */
  sourceFolderId: number;
  /** Name des Ordners (wird 1:1 für die Kopie verwendet). */
  name: string;
  /** Index des Eltern-Schritts in der Liste (`null` = oberste Ebene). */
  parentIndex: number | null;
  /** Elemente, die direkt in diesem Ordner liegen. */
  items: T[];
}

/**
 * Plant das Kopieren eines kompletten Ordners samt Unterordnern.
 *
 * Die Schritte kommen in Tiefensuche-Reihenfolge (Eltern immer vor Kindern),
 * sodass der Aufrufer sie nacheinander anlegen kann und dabei `parentIndex`
 * auf die bereits erzeugte Kopie des Eltern-Ordners abbilden kann.
 */
export function buildFolderCopyPlan<T>(
  folder: FolderTreeNode,
  itemsByFolder: ReadonlyMap<number, T[]>,
): FolderCopyStep<T>[] {
  const steps: FolderCopyStep<T>[] = [];

  const walk = (node: FolderTreeNode, parentIndex: number | null) => {
    const index = steps.length;
    steps.push({
      sourceFolderId: node.id,
      name: node.name,
      parentIndex,
      items: itemsByFolder.get(node.id) ?? [],
    });
    for (const child of node.children) {
      walk(child, index);
    }
  };

  walk(folder, null);
  return steps;
}

export interface BriefBlockLike {
  type: 'baustein' | 'freitext';
  templateId?: number;
  currentText: string;
  formatRanges: RichTextFormatRange[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Fügt Baustein-Blöcke zu einem Brieftext zusammen und setzt dabei den
 * Ordnernamen als Zwischenüberschrift ein, sobald sich der Ordner zwischen
 * zwei Blöcken ändert.
 *
 * - Baustein-Blöcke (`type === 'baustein'`) mit bekanntem Ordner erzeugen
 *   vor der ersten Gruppe sowie bei jedem Ordnerwechsel eine Überschrift.
 * - Freitext-Blöcke erzeugen keine Überschrift, beenden aber die aktuelle
 *   Ordner-Gruppe (der nächste Baustein bekommt wieder eine Überschrift).
 *
 * @param blocks                Blöcke in Dokument-Reihenfolge
 * @param templateFolderById    templateId → folderId (oder null)
 * @param folderPathById        folderId → Ordnerpfad
 * @param buildBlockHtml        HTML für einen Block (Text + Formate)
 */
export function assembleBlocksWithFolderHeadings(
  blocks: BriefBlockLike[],
  templateFolderById: Map<number, number | null | undefined>,
  folderPathById: Map<number, string>,
  buildBlockHtml: (text: string, ranges: RichTextFormatRange[]) => string,
): { text: string; html: string } {
  const textParts: string[] = [];
  const htmlParts: string[] = [];
  let currentFolderPath: string | null = null;

  for (const block of blocks) {
    const text = block.currentText;
    if (!text.trim()) continue;

    let folderPath: string | null = null;
    if (block.type === 'baustein' && block.templateId != null) {
      const folderId = templateFolderById.get(block.templateId);
      if (folderId != null) {
        folderPath = folderPathById.get(folderId) ?? null;
      }
    }

    if (folderPath && folderPath !== currentFolderPath) {
      textParts.push(folderPath);
      htmlParts.push(`<b>${escapeHtml(folderPath)}</b>`);
      currentFolderPath = folderPath;
    } else if (!folderPath) {
      // Freitext bzw. Baustein ohne Ordner: Gruppenzugehörigkeit neu beginnen
      currentFolderPath = null;
    }

    textParts.push(text);
    htmlParts.push(buildBlockHtml(text, block.formatRanges));
  }

  return {
    text: textParts.join('\n\n'),
    html: htmlParts.join('<br/><br/>'),
  };
}
