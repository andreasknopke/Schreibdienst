/**
 * Ergebnis-Verhalten je Aktions-Knopf (Wunsch 28.10.2026).
 *
 * Bisher zeigte jeder Knopf nach dem Lauf einen Dialog „Kopieren / Schließen /
 * Übernehmen“. Für viele Anweisungen ist das eine unnötige Rückfrage — die
 * Anweisung sagt bereits, was passieren soll. Der Arzt legt es deshalb **je
 * Knopf** fest:
 *
 * - `ask`   – immer fragen (bisheriges Verhalten, Voreinstellung),
 * - `apply` – immer übernehmen,
 * - `copy`  – immer in die Zwischenablage kopieren.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import {
  CUSTOM_ACTION_RESULT_MODES,
  customActionResultModeLabel,
  normalizeCustomActionResultMode,
} from '@/lib/customActionResultMode';

const buttons = readFileSync(join(__dirname, '../components/CustomActionButtons.tsx'), 'utf-8');
const manager = readFileSync(join(__dirname, '../components/CustomActionsManager.tsx'), 'utf-8');
const db = readFileSync(join(__dirname, '../lib/customActionsDb.ts'), 'utf-8');
const route = readFileSync(join(__dirname, '../app/api/custom-actions/route.ts'), 'utf-8');
const migrate = readFileSync(join(__dirname, '../app/api/config/migrate/route.ts'), 'utf-8');

describe('Modus normalisieren', () => {
  it('kennt genau die drei Modi', () => {
    expect(CUSTOM_ACTION_RESULT_MODES.map((option) => option.value)).toEqual(['ask', 'apply', 'copy']);
  });

  it('fällt bei unbekannten Werten auf „fragen“ zurück', () => {
    // Ältere Einträge haben die Spalte nicht — sie sollen sich wie bisher
    // verhalten, nicht stillschweigend übernehmen.
    expect(normalizeCustomActionResultMode(undefined)).toBe('ask');
    expect(normalizeCustomActionResultMode(null)).toBe('ask');
    expect(normalizeCustomActionResultMode('irgendwas')).toBe('ask');
    expect(normalizeCustomActionResultMode('')).toBe('ask');
  });

  it('lässt gültige Werte durch', () => {
    expect(normalizeCustomActionResultMode('apply')).toBe('apply');
    expect(normalizeCustomActionResultMode('copy')).toBe('copy');
    expect(normalizeCustomActionResultMode('ask')).toBe('ask');
  });

  it('liefert zu jedem Modus eine Beschriftung', () => {
    expect(customActionResultModeLabel('ask')).toBe('Immer fragen');
    expect(customActionResultModeLabel('apply')).toBe('Immer übernehmen');
    expect(customActionResultModeLabel('copy')).toBe('In Zwischenablage kopieren');
    expect(customActionResultModeLabel(undefined)).toBe('Immer fragen');
  });
});

describe('Datenbank', () => {
  it('legt die Spalte beim Anlegen der Tabelle mit an', () => {
    expect(db).toContain("result_mode ENUM('ask', 'apply', 'copy') NOT NULL DEFAULT 'ask'");
  });

  it('rüstet die Spalte bei bestehenden Tabellen nach', () => {
    // `CREATE TABLE IF NOT EXISTS` ergänzt keine Spalten — ohne Migration
    // scheitert jedes SELECT.
    expect(db).toContain('async function ensureResultModeColumn');
    expect(db).toContain("ALTER TABLE custom_actions ADD COLUMN result_mode");
    expect(db).toContain('await ensureResultModeColumn(pool, poolKey);');
  });

  it('liest und schreibt den Modus', () => {
    expect(db).toContain('result_mode, created_at, updated_at');
    expect(db).toContain('resultMode: normalizeCustomActionResultMode(a.result_mode)');
    expect(db).toContain('INSERT INTO custom_actions (username, name, icon, prompt, target_field, result_mode)');
    expect(db).toContain('SET name = ?, icon = ?, prompt = ?, target_field = ?, result_mode = ?');
  });

  it('migriert beim Config-Lauf mit', () => {
    expect(migrate).toContain("result_mode ENUM('ask', 'apply', 'copy') NOT NULL DEFAULT 'ask'");
    expect(migrate).toContain('custom_actions.result_mode nachgerüstet');
  });

  it('nimmt den Modus in der API an', () => {
    expect(route).toContain('normalizeCustomActionResultMode(resultMode)');
    expect(route).toContain('const { name, icon, prompt, targetField, resultMode } = body;');
    expect(route).toContain('const { id, name, icon, prompt, targetField, resultMode } = body;');
  });
});

describe('Verwaltungs-Dialog', () => {
  it('bietet die Auswahl beim Anlegen und Bearbeiten an', () => {
    expect(manager).toContain('CUSTOM_ACTION_RESULT_MODES.map(option => (');
    expect(manager).toContain('value={newResultMode}');
    expect(manager).toContain('value={editResultMode}');
  });

  it('erklärt den gewählten Modus', () => {
    // Ein Dropdown mit drei Begriffen allein lässt raten, was „kopieren“ heißt.
    expect(manager).toContain('?.hint');
  });

  it('schickt den Modus mit', () => {
    expect(manager).toContain('resultMode: newResultMode');
    expect(manager).toContain('resultMode: editResultMode');
  });

  it('zeigt den Modus in der Liste', () => {
    expect(manager).toContain('customActionResultModeLabel(action.resultMode)');
  });

  it('übernimmt ihn beim Bearbeiten in das Formular', () => {
    expect(manager).toContain('setEditResultMode(normalizeCustomActionResultMode(action.resultMode));');
  });
});

describe('Ausführung', () => {
  it('entscheidet je Knopf, der freie Chat übernimmt immer', () => {
    expect(buttons).toContain("const mode = autoApplyResult ? 'apply' : normalizeCustomActionResultMode(action.resultMode);");
  });

  it('übernimmt ohne Dialog', () => {
    const deliver = buttons.slice(
      buttons.indexOf('const deliverResult = useCallback'),
      buttons.indexOf('const executeAction = async'),
    );
    const applyBranch = deliver.slice(
      deliver.indexOf("if (mode === 'apply') {"),
      deliver.indexOf("if (mode === 'copy') {"),
    );
    expect(applyBranch).toContain('onResult(result);');
    expect(applyBranch).not.toContain('setResultModal');
  });

  it('kopiert in die Zwischenablage und lässt den Text stehen', () => {
    const deliver = buttons.slice(
      buttons.indexOf('const deliverResult = useCallback'),
      buttons.indexOf('const executeAction = async'),
    );
    const copyBranch = deliver.slice(
      deliver.indexOf("if (mode === 'copy') {"),
      deliver.indexOf('setResultModal({ action, result });\n    return \'ask\';'),
    );
    expect(copyBranch).toContain('navigator.clipboard.writeText(result)');
    expect(copyBranch).not.toContain('onResult(result)');
  });

  it('zeigt ohne Clipboard-Recht doch den Dialog', () => {
    // Lieber zeigen als verlieren.
    const deliver = buttons.slice(
      buttons.indexOf('const deliverResult = useCallback'),
      buttons.indexOf('const executeAction = async'),
    );
    expect(deliver).toContain('setResultModal({ action, result });\n        return \'ask\';');
  });

  it('fragt weiterhin im Standardfall', () => {
    const deliver = buttons.slice(
      buttons.indexOf('const deliverResult = useCallback'),
      buttons.indexOf('const executeAction = async'),
    );
    expect(deliver).toContain("setResultModal({ action, result });\n    return 'ask';");
  });

  it('meldet das Kopieren sichtbar', () => {
    expect(buttons).toContain('setNotice(');
    expect(buttons).toContain('role="status"');
  });
});
