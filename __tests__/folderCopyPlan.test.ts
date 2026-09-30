/**
 * Tests für `buildFolderCopyPlan` – die Planung des Kopierens eines
 * kompletten Gruppen-Ordners (inkl. Unterordner) in die eigenen Bausteine.
 *
 * Die Reihenfolge ist wichtig: Eltern-Ordner müssen vor ihren Kindern
 * kommen, damit die Kopie den `parentIndex` auf die bereits angelegte
 * Eltern-Kopie abbilden kann.
 */
import {
  buildFolderCopyPlan,
  type FolderTreeNode,
} from '@/lib/complexBriefFolders';

const tree = (id: number, name: string, children: FolderTreeNode[] = []): FolderTreeNode => ({
  id,
  parentId: null,
  name,
  children,
});

describe('buildFolderCopyPlan', () => {
  it('liefert den Ordner selbst, wenn er keine Unterordner hat', () => {
    const plan = buildFolderCopyPlan(tree(1, 'Orthopädie'), new Map([[1, ['a', 'b']]]));

    expect(plan).toEqual([
      { sourceFolderId: 1, name: 'Orthopädie', parentIndex: null, items: ['a', 'b'] },
    ]);
  });

  it('gibt Eltern vor Kindern aus und verweist auf den Eltern-Index', () => {
    const root = tree(1, 'Orthopädie', [
      tree(2, 'Knie', [tree(4, 'Meniskus')]),
      tree(3, 'Hüfte'),
    ]);
    const items = new Map<number, string[]>([
      [1, ['Basis']],
      [4, ['Meniskus-OP']],
    ]);

    const plan = buildFolderCopyPlan(root, items);

    expect(plan.map((s) => s.name)).toEqual(['Orthopädie', 'Knie', 'Meniskus', 'Hüfte']);
    expect(plan.map((s) => s.parentIndex)).toEqual([null, 0, 1, 0]);
    expect(plan[3].items).toEqual([]);
    expect(plan[2].items).toEqual(['Meniskus-OP']);
  });

  it('kommt ohne Einträge in der Map aus (leere Ordner)', () => {
    const plan = buildFolderCopyPlan(tree(7, 'Leer'), new Map());

    expect(plan).toHaveLength(1);
    expect(plan[0].items).toEqual([]);
  });
});
