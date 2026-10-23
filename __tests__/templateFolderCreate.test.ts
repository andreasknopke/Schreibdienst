/**
 * Verdrahtungstest: Ordner anlegen im Reiter „Vorlagen bearbeiten“.
 *
 * Fehlerbild vorher: Der Baum im Verwaltungsreiter konnte Ordner nur zeigen,
 * umbenennen und löschen — anlegen ging ausschließlich in der Werkzeugleiste
 * (rechte Seitenleiste) über den `FolderExplorer`.
 *
 * `TemplatesManager.tsx` ist eine große Client-Komponente ohne eigenen Render-Test;
 * deshalb wird — wie bei `exportBarPin.test.ts` — der Quelltext auf die
 * entscheidenden Muster geprüft, und die API-Form gegen den echten Route-Handler
 * (`app/api/templates/folders/route.ts`) abgeglichen.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const source = readFileSync(join(__dirname, '../components/TemplatesManager.tsx'), 'utf-8');

describe('Ordner anlegen in der Vorlagen-Verwaltung', () => {
  it('spricht dieselbe Route an wie die Werkzeugleiste', () => {
    const route = readFileSync(
      join(__dirname, '../app/api/templates/folders/route.ts'),
      'utf-8',
    );
    // Die Route erwartet genau diese Felder.
    expect(route).toContain('const { name, parentId, groupId } = body');
    expect(source).toContain("fetch('/api/templates/folders', {");
    expect(source).toMatch(/body: JSON\.stringify\(\{ name, parentId, groupId: null \}\)/);
    expect(source).toMatch(/method: 'POST'/);
  });

  it('legt auf oberster Ebene und als Unterordner an', () => {
    expect(source).toContain('const handleCreateFolder = async (parentId: number | null)');
    // Zustand kennt beide Fälle: null = oberste Ebene, sonst parentId.
    expect(source).toMatch(
      /const \[creatingFolder, setCreatingFolder\] = useState<\{ parentId: number \| null \} \| null>\(null\)/,
    );
    expect(source).toContain('{creatingFolder?.parentId === null && renderFolderCreateRow(null, 0)}');
    expect(source).toContain(
      '{creatingFolder?.parentId === folder.id && renderFolderCreateRow(folder.id, depth + 1)}',
    );
  });

  it('hat einen Knopf in der Kopfzeile neben „＋ Neuer Baustein“', () => {
    expect(source).toContain('id="tm-new-folder"');
    expect(source).toContain('＋ Neuer Ordner');
    const newFolderAt = source.indexOf('id="tm-new-folder"');
    const newTemplateAt = source.indexOf('id="tm-new-template"');
    expect(newFolderAt).toBeGreaterThan(0);
    expect(newTemplateAt).toBeGreaterThan(newFolderAt);
  });

  it('bietet pro Ordner einen Unterordner-Knopf', () => {
    expect(source).toMatch(/title="Unterordner anlegen"/);
    expect(source).toMatch(/setCreatingFolder\(\{ parentId: key \}\)/);
  });

  it('bestätigt mit Enter, bricht mit Escape ab, übernimmt beim Verlassen', () => {
    const row = source.slice(
      source.indexOf('const renderFolderCreateRow'),
      source.indexOf('const renderTemplateLeaf'),
    );
    expect(row).toContain("if (e.key === 'Enter') void handleCreateFolder(parentId)");
    expect(row).toContain("if (e.key === 'Escape')");
    expect(row).toContain('onBlur={() => void handleCreateFolder(parentId)}');
  });

  it('bricht ohne Namen ab, statt einen leeren Ordner zu senden', () => {
    const handler = source.slice(
      source.indexOf('const handleCreateFolder'),
      source.indexOf('/** Ordner umbenennen'),
    );
    expect(handler).toMatch(/if \(!name\) \{/);
    expect(handler).toContain('setCreatingFolder(null)');
  });

  it('meldet Fehler und klappt nach dem Anlegen den Eltern-Ordner auf', () => {
    const handler = source.slice(
      source.indexOf('const handleCreateFolder'),
      source.indexOf('/** Ordner umbenennen'),
    );
    expect(handler).toContain("setError(data.error || 'Ordner konnte nicht angelegt werden')");
    // Sonst wäre der neue Unterordner unsichtbar.
    expect(handler).toContain('setCollapsedFolders((prev) => {');
    expect(handler).toContain('next.delete(parentId)');
  });

  it('informiert andere Ansichten über die Änderung', () => {
    const handler = source.slice(
      source.indexOf('const handleCreateFolder'),
      source.indexOf('/** Ordner umbenennen'),
    );
    expect(handler).toContain("window.dispatchEvent(new CustomEvent('templates-changed'))");
  });

  it('zeigt den Baum auch, wenn nur Ordner existieren', () => {
    // Sonst wäre ein angelegter Ordner bei leerer Bausteinliste unsichtbar und
    // die Inline-Eingabe würde ins Leere rendern.
    expect(source).toContain(
      'templates.length === 0 && complexTemplates.length === 0 && folders.length === 0 && creatingFolder === null',
    );
  });
});
