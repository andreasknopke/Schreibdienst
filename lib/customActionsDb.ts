import { NextRequest } from 'next/server';
import { query, execute, getPoolForRequest, tableExistsCache } from './db';
import { normalizeCustomActionResultMode, type CustomActionResultMode } from './customActionResultMode';

export interface CustomAction {
  id: number;
  name: string;
  icon: string;
  prompt: string;
  targetField: 'current' | 'methodik' | 'befund' | 'beurteilung' | 'all';
  /** Was mit dem Ergebnis passiert (fragen / übernehmen / kopieren). */
  resultMode: CustomActionResultMode;
  createdAt: string;
  updatedAt: string;
}

interface DbCustomAction {
  id: number;
  username: string;
  name: string;
  icon: string;
  prompt: string;
  target_field: 'current' | 'methodik' | 'befund' | 'beurteilung' | 'all';
  result_mode: string | null;
  created_at: Date;
  updated_at: Date;
}

// Get all custom actions for a user
export async function getCustomActions(username: string): Promise<CustomAction[]> {
  try {
    const actions = await query<DbCustomAction>(
      'SELECT id, name, icon, prompt, target_field, result_mode, created_at, updated_at FROM custom_actions WHERE username = ? ORDER BY name ASC',
      [username]
    );
    
    return actions.map(a => ({
      id: a.id,
      name: a.name,
      icon: a.icon || '⚡',
      prompt: a.prompt,
      targetField: a.target_field || 'current',
      resultMode: normalizeCustomActionResultMode(a.result_mode),
      createdAt: a.created_at?.toISOString() || new Date().toISOString(),
      updatedAt: a.updated_at?.toISOString() || new Date().toISOString()
    }));
  } catch (error) {
    console.error('[CustomActions] Get actions error:', error);
    return [];
  }
}

/** Cache-Schlüssel für den DB-Pool (unterscheidet Mandanten per Token). */
function poolKeyForRequest(request: NextRequest): string {
  const dbToken = request.headers.get('x-db-token');
  return dbToken ? dbToken.substring(0, 20) : 'default';
}

// Ensure custom_actions table exists (cached to avoid repeated queries)
async function ensureTableExists(pool: any, poolKey: string): Promise<void> {
  // Skip if already checked for this pool
  const cacheKey = `custom_actions:${poolKey}`;
  if (tableExistsCache.has(cacheKey)) {
    return;
  }
  
  try {
    const start = Date.now();
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS custom_actions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        username VARCHAR(100) NOT NULL,
        name VARCHAR(200) NOT NULL,
        icon VARCHAR(20) DEFAULT '⚡',
        prompt TEXT NOT NULL,
        target_field ENUM('current', 'methodik', 'befund', 'beurteilung', 'all') DEFAULT 'current',
        result_mode ENUM('ask', 'apply', 'copy') NOT NULL DEFAULT 'ask',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY unique_user_action (username, name)
      )
    `);
    tableExistsCache.add(cacheKey);
    console.log(`[CustomActions] Table ensured in ${Date.now() - start}ms`);
  } catch (error) {
    // Table might already exist, mark as cached anyway
    tableExistsCache.add(cacheKey);
    console.log('[CustomActions] Table check:', error);
  }

  await ensureTargetFieldColumn(pool, poolKey);
}

/**
 * Stellt sicher, dass die Spalte `target_field` existiert.
 *
 * `CREATE TABLE IF NOT EXISTS` ergänzt bei bestehenden Tabellen KEINE neuen
 * Spalten. Installationen, deren `custom_actions`-Tabelle vor der Einführung
 * von `target_field` angelegt wurde, würden dadurch bei jedem SELECT scheitern
 * – und hätten gar keine Aktions-Buttons mehr.
 */
async function ensureTargetFieldColumn(pool: any, poolKey: string): Promise<void> {
  const cacheKey = `custom_actions:target_field:${poolKey}`;
  if (tableExistsCache.has(cacheKey)) {
    return;
  }

  try {
    const columnResult: any = await pool.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'custom_actions'
          AND COLUMN_NAME = 'target_field'`
    );
    const columns: any[] = columnResult?.[0] ?? [];
    if (columns.length === 0) {
      await pool.execute(
        "ALTER TABLE custom_actions ADD COLUMN target_field ENUM('current', 'methodik', 'befund', 'beurteilung', 'all') NOT NULL DEFAULT 'current'"
      );
      console.log('[CustomActions] Spalte target_field nachgerüstet');
    }
  } catch (error) {
    console.error('[CustomActions] target_field-Migration fehlgeschlagen:', error);
  }

  tableExistsCache.add(cacheKey);

  await ensureResultModeColumn(pool, poolKey);
  await ensureUtf8mb4(pool, poolKey);
}

/**
 * Stellt sicher, dass die Spalte `result_mode` existiert.
 *
 * Wie bei `target_field`: `CREATE TABLE IF NOT EXISTS` ergänzt bei bestehenden
 * Tabellen KEINE neuen Spalten. Ohne Nachrüstung würde jedes SELECT scheitern
 * und es gäbe gar keine Aktions-Buttons mehr. Voreinstellung ist `ask` — das
 * bisherige Verhalten (Ergebnis-Dialog).
 */
async function ensureResultModeColumn(pool: any, poolKey: string): Promise<void> {
  const cacheKey = `custom_actions:result_mode:${poolKey}`;
  if (tableExistsCache.has(cacheKey)) {
    return;
  }

  try {
    const columnResult: any = await pool.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'custom_actions'
          AND COLUMN_NAME = 'result_mode'`
    );
    const columns: any[] = columnResult?.[0] ?? [];
    if (columns.length === 0) {
      await pool.execute(
        "ALTER TABLE custom_actions ADD COLUMN result_mode ENUM('ask', 'apply', 'copy') NOT NULL DEFAULT 'ask'"
      );
      console.log('[CustomActions] Spalte result_mode nachgerüstet');
    }
  } catch (error) {
    console.error('[CustomActions] result_mode-Migration fehlgeschlagen:', error);
  }

  tableExistsCache.add(cacheKey);
}

/**
 * Stellt sicher, dass die Tabelle Emojis speichern kann (utf8mb4).
 *
 * Datenbanken, die mit dem alten MySQL-5.7-Standard `latin1` angelegt wurden,
 * lehnen 4-Byte-Zeichen (alle Emojis) ab – je nach SQL-Modus mit Fehler oder
 * stillschweigend als „?“. Dann ließe sich für einen Aktions-Button kein
 * eigenes Symbol wählen.
 */
async function ensureUtf8mb4(pool: any, poolKey: string): Promise<void> {
  const cacheKey = `custom_actions:utf8mb4:${poolKey}`;
  if (tableExistsCache.has(cacheKey)) {
    return;
  }

  try {
    const result: any = await pool.query(
      `SELECT CHARACTER_SET_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'custom_actions'
          AND COLUMN_NAME = 'icon'`
    );
    const charset = result?.[0]?.[0]?.CHARACTER_SET_NAME;
    if (charset && charset !== 'utf8mb4') {
      await pool.execute(
        'ALTER TABLE custom_actions CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'
      );
      console.log(`[CustomActions] Tabelle auf utf8mb4 umgestellt (war ${charset})`);
    }
  } catch (error) {
    console.error('[CustomActions] utf8mb4-Umstellung fehlgeschlagen:', error);
  }

  tableExistsCache.add(cacheKey);
}

// Get custom actions with dynamic DB pool
export async function getCustomActionsWithRequest(request: NextRequest, username: string): Promise<CustomAction[]> {
  const totalStart = Date.now();
  try {
    const poolStart = Date.now();
    const pool = await getPoolForRequest(request);
    const poolTime = Date.now() - poolStart;
    
    // Auto-create table if not exists (cached)
    await ensureTableExists(pool, poolKeyForRequest(request));
    
    const queryStart = Date.now();
    const [rows] = await pool.query<any[]>(
      'SELECT id, name, icon, prompt, target_field, result_mode, created_at, updated_at FROM custom_actions WHERE username = ? ORDER BY name ASC',
      [username]
    );
    const queryTime = Date.now() - queryStart;
    
    if (poolTime > 100 || queryTime > 100) {
      console.log(`[CustomActions] GET timing: pool=${poolTime}ms, query=${queryTime}ms, total=${Date.now() - totalStart}ms`);
    }
    
    return (rows || []).map((a: DbCustomAction) => ({
      id: a.id,
      name: a.name,
      icon: a.icon || '⚡',
      prompt: a.prompt,
      targetField: a.target_field || 'current',
      resultMode: normalizeCustomActionResultMode(a.result_mode),
      createdAt: a.created_at?.toISOString() || new Date().toISOString(),
      updatedAt: a.updated_at?.toISOString() || new Date().toISOString()
    }));
  } catch (error) {
    console.error('[CustomActions] Get actions with request error:', error);
    return [];
  }
}

// Add new custom action
export async function addCustomActionWithRequest(
  request: NextRequest, 
  username: string, 
  name: string, 
  icon: string,
  prompt: string,
  targetField: 'current' | 'methodik' | 'befund' | 'beurteilung' | 'all' = 'current',
  resultMode: CustomActionResultMode = 'ask'
): Promise<{ success: boolean; error?: string; id?: number }> {
  if (!name?.trim() || !prompt?.trim()) {
    return { success: false, error: 'Name und Prompt müssen ausgefüllt sein' };
  }

  const nameTrimmed = name.trim();
  const promptTrimmed = prompt.trim();
  const iconTrimmed = icon?.trim() || '⚡';

  try {
    const pool = await getPoolForRequest(request);
    // Tabelle/Spalte sicherstellen – INSERT nennt `target_field` explizit.
    await ensureTableExists(pool, poolKeyForRequest(request));
    
    // Check if action with same name exists
    const [existing] = await pool.query<any[]>(
      'SELECT id FROM custom_actions WHERE username = ? AND name = ?',
      [username, nameTrimmed]
    );
    
    if (existing && existing.length > 0) {
      return { success: false, error: 'Eine Aktion mit diesem Namen existiert bereits' };
    }
    
    const [result] = await pool.execute<any>(
      'INSERT INTO custom_actions (username, name, icon, prompt, target_field, result_mode) VALUES (?, ?, ?, ?, ?, ?)',
      [username.toLowerCase(), nameTrimmed, iconTrimmed, promptTrimmed, targetField, normalizeCustomActionResultMode(resultMode)]
    );
    
    console.log('[CustomActions] Added action:', nameTrimmed, 'for user:', username);
    return { success: true, id: result.insertId };
  } catch (error: any) {
    console.error('[CustomActions] Add action error:', error);
    return { success: false, error: error.message || 'Datenbankfehler' };
  }
}

// Update custom action
export async function updateCustomActionWithRequest(
  request: NextRequest,
  username: string,
  id: number,
  name: string,
  icon: string,
  prompt: string,
  targetField: 'current' | 'methodik' | 'befund' | 'beurteilung' | 'all',
  resultMode: CustomActionResultMode = 'ask'
): Promise<{ success: boolean; error?: string }> {
  if (!name?.trim() || !prompt?.trim()) {
    return { success: false, error: 'Name und Prompt müssen ausgefüllt sein' };
  }

  const nameTrimmed = name.trim();
  const promptTrimmed = prompt.trim();
  const iconTrimmed = icon?.trim() || '⚡';

  try {
    const pool = await getPoolForRequest(request);
    // Tabelle/Spalte sicherstellen – UPDATE nennt `target_field` explizit.
    await ensureTableExists(pool, poolKeyForRequest(request));
    
    // Check if action exists and belongs to user
    const [existing] = await pool.query<any[]>(
      'SELECT id FROM custom_actions WHERE id = ? AND username = ?',
      [id, username]
    );
    
    if (!existing || existing.length === 0) {
      return { success: false, error: 'Aktion nicht gefunden' };
    }
    
    // Check if another action with same name exists
    const [duplicate] = await pool.query<any[]>(
      'SELECT id FROM custom_actions WHERE username = ? AND name = ? AND id != ?',
      [username, nameTrimmed, id]
    );
    
    if (duplicate && duplicate.length > 0) {
      return { success: false, error: 'Eine andere Aktion mit diesem Namen existiert bereits' };
    }
    
    await pool.execute(
      'UPDATE custom_actions SET name = ?, icon = ?, prompt = ?, target_field = ?, result_mode = ?, updated_at = NOW() WHERE id = ?',
      [nameTrimmed, iconTrimmed, promptTrimmed, targetField, normalizeCustomActionResultMode(resultMode), id]
    );
    
    console.log('[CustomActions] Updated action:', id, nameTrimmed);
    return { success: true };
  } catch (error: any) {
    console.error('[CustomActions] Update action error:', error);
    return { success: false, error: error.message || 'Datenbankfehler' };
  }
}

// Delete custom action
export async function deleteCustomActionWithRequest(
  request: NextRequest,
  username: string,
  id: number
): Promise<{ success: boolean; error?: string }> {
  try {
    const pool = await getPoolForRequest(request);
    
    const [result] = await pool.execute<any>(
      'DELETE FROM custom_actions WHERE id = ? AND username = ?',
      [id, username]
    );
    
    if (result.affectedRows === 0) {
      return { success: false, error: 'Aktion nicht gefunden oder keine Berechtigung' };
    }
    
    console.log('[CustomActions] Deleted action:', id);
    return { success: true };
  } catch (error: any) {
    console.error('[CustomActions] Delete action error:', error);
    return { success: false, error: error.message || 'Datenbankfehler' };
  }
}
