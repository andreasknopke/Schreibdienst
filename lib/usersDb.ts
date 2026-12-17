import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { query, execute, getPoolForRequest } from './db';
import { getCustomFormattingsForUser, saveCustomFormattingsForUser } from './promptOverrides';
import { getPasswordPolicyError } from './passwordPolicy';

export interface User {
  username: string;
  password_hash: string;
  is_admin: boolean;
  can_view_all_dictations: boolean;
  dictionary_set?: 'alltag' | 'medical';
  default_mode: 'befund' | 'arztbrief';
  department?: string;
  /** true = Nutzer transkribiert über den zweiten Voxtral-Endpoint (VOXTRAL_LOCAL_URL2). */
  use_voxtral_url2?: boolean;
  created_at: Date;
  created_by: string;
}

// Hash password with SHA-256
export function hashPassword(password: string): string {
  return crypto.createHash('sha256').update(password).digest('hex');
}

// Verify password against hash
export function verifyPassword(password: string, hash: string): boolean {
  return hashPassword(password) === hash;
}

// Get root password from environment
function getRootPassword(): string {
  return process.env.AUTH_PASSWORD || '';
}

// Authenticate user - returns user info if successful
export async function authenticateUser(username: string, password: string): Promise<{ success: boolean; user?: { username: string; isAdmin: boolean; canViewAllDictations: boolean; defaultMode: 'befund' | 'arztbrief' }; error?: string }> {
  // Check for root user first
  if (username.toLowerCase() === 'root') {
    const rootPassword = getRootPassword();
    if (!rootPassword) {
      return { success: false, error: 'Root-Passwort nicht konfiguriert' };
    }
    if (password === rootPassword) {
      // TEMPORÄR (Debug): root auf arztbrief umgestellt, damit der Cursor-Sprung-Bug im Einzelfeld reproduziert werden kann. Zurück auf 'befund' nach Debug-Ende!
      return { success: true, user: { username: 'root', isAdmin: true, canViewAllDictations: true, defaultMode: 'arztbrief' } };
    }
    return { success: false, error: 'Falsches Passwort' };
  }

  // Check database users
  try {
    const users = await query<User>(
      'SELECT * FROM users WHERE username = ?',
      [username]
    );
    
    if (users.length === 0) {
      return { success: false, error: 'Benutzer nicht gefunden' };
    }
    
    const user = users[0];
    
    if (!verifyPassword(password, user.password_hash)) {
      return { success: false, error: 'Falsches Passwort' };
    }
    
    return { success: true, user: { username: user.username, isAdmin: user.is_admin, canViewAllDictations: user.can_view_all_dictations || user.is_admin, defaultMode: user.default_mode || 'befund' } };
  } catch (error) {
    console.error('[Users] Auth error:', error);
    return { success: false, error: 'Datenbankfehler' };
  }
}

// Create a new user
export async function createUser(username: string, password: string, isAdmin: boolean, createdBy: string, canViewAllDictations: boolean = false): Promise<{ success: boolean; error?: string }> {
  if (!username || !password) {
    return { success: false, error: 'Benutzername und Passwort erforderlich' };
  }

  if (username.toLowerCase() === 'root') {
    return { success: false, error: 'Benutzername "root" ist reserviert' };
  }

  const passwordError = getPasswordPolicyError(password);
  if (passwordError) {
    return { success: false, error: passwordError };
  }

  try {
    // Check if user exists
    const existing = await query<User>(
      'SELECT username FROM users WHERE username = ?',
      [username]
    );
    
    if (existing.length > 0) {
      return { success: false, error: 'Benutzer existiert bereits' };
    }
    
    // Create user
    await execute(
      'INSERT INTO users (username, password_hash, is_admin, can_view_all_dictations, created_by) VALUES (?, ?, ?, ?, ?)',
      [username, hashPassword(password), isAdmin, canViewAllDictations || isAdmin, createdBy]
    );
    
    console.log('[Users] Created user:', username);
    return { success: true };
  } catch (error) {
    console.error('[Users] Create error:', error);
    return { success: false, error: 'Datenbankfehler' };
  }
}

// Delete a user
export async function deleteUser(username: string): Promise<{ success: boolean; error?: string }> {
  if (username.toLowerCase() === 'root') {
    return { success: false, error: 'Root-Benutzer kann nicht gelöscht werden' };
  }

  try {
    const result = await execute(
      'DELETE FROM users WHERE username = ?',
      [username]
    );
    
    if (result.affectedRows === 0) {
      return { success: false, error: 'Benutzer nicht gefunden' };
    }
    
    // Also delete user's dictionary entries
    await execute(
      'DELETE FROM dictionary_entries WHERE username = ?',
      [username.toLowerCase()]
    );
    
    console.log('[Users] Deleted user:', username);
    return { success: true };
  } catch (error) {
    console.error('[Users] Delete error:', error);
    return { success: false, error: 'Datenbankfehler' };
  }
}

// Change user password
export async function changePassword(username: string, newPassword: string): Promise<{ success: boolean; error?: string }> {
  if (username.toLowerCase() === 'root') {
    return { success: false, error: 'Root-Passwort kann nur über Umgebungsvariable geändert werden' };
  }

  const passwordError = getPasswordPolicyError(newPassword);
  if (passwordError) {
    return { success: false, error: passwordError };
  }

  try {
    const result = await execute(
      'UPDATE users SET password_hash = ? WHERE username = ?',
      [hashPassword(newPassword), username]
    );
    
    if (result.affectedRows === 0) {
      return { success: false, error: 'Benutzer nicht gefunden' };
    }
    
    console.log('[Users] Changed password for:', username);
    return { success: true };
  } catch (error) {
    console.error('[Users] Change password error:', error);
    return { success: false, error: 'Datenbankfehler' };
  }
}

// List all users (for admin)
export async function listUsers(): Promise<{ username: string; isAdmin: boolean; canViewAllDictations: boolean; createdAt: string; createdBy: string }[]> {
  try {
    const users = await query<User>(
      'SELECT username, is_admin, can_view_all_dictations, created_at, created_by FROM users ORDER BY created_at DESC'
    );
    
    return users.map(u => ({
      username: u.username,
      isAdmin: u.is_admin,
      canViewAllDictations: u.can_view_all_dictations || u.is_admin,
      createdAt: u.created_at?.toISOString() || new Date().toISOString(),
      createdBy: u.created_by || 'system'
    }));
  } catch (error) {
    console.error('[Users] List error:', error);
    return [];
  }
}

// Update user permissions
export async function updateUserPermissions(username: string, permissions: { isAdmin?: boolean; canViewAllDictations?: boolean }): Promise<{ success: boolean; error?: string }> {
  if (username.toLowerCase() === 'root') {
    return { success: false, error: 'Root-Benutzer kann nicht geändert werden' };
  }

  try {
    const updates: string[] = [];
    const params: any[] = [];
    
    if (permissions.isAdmin !== undefined) {
      updates.push('is_admin = ?');
      params.push(permissions.isAdmin);
    }
    if (permissions.canViewAllDictations !== undefined) {
      updates.push('can_view_all_dictations = ?');
      params.push(permissions.canViewAllDictations);
    }
    
    if (updates.length === 0) {
      return { success: false, error: 'Keine Änderungen angegeben' };
    }
    
    params.push(username);
    
    const result = await execute(
      `UPDATE users SET ${updates.join(', ')} WHERE username = ?`,
      params
    );
    
    if (result.affectedRows === 0) {
      return { success: false, error: 'Benutzer nicht gefunden' };
    }
    
    console.log('[Users] Updated permissions for:', username, permissions);
    return { success: true };
  } catch (error) {
    console.error('[Users] Update permissions error:', error);
    return { success: false, error: 'Datenbankfehler' };
  }
}

// ============================================================
// Request-basierte Funktionen (für dynamische DB über Token)
// ============================================================

// Authenticate user with Request context (uses dynamic DB if token present)
export async function authenticateUserWithRequest(
  request: NextRequest,
  username: string, 
  password: string
): Promise<{ success: boolean; user?: { username: string; isAdmin: boolean; canViewAllDictations: boolean; defaultMode: 'befund' | 'arztbrief' }; error?: string }> {
  const start = Date.now();
  
  // Check for root user first (no DB needed)
  if (username.toLowerCase() === 'root') {
    const rootPassword = getRootPassword();
    if (!rootPassword) {
      return { success: false, error: 'Root-Passwort nicht konfiguriert' };
    }
    if (password === rootPassword) {
      // TEMPORÄR (Debug): root auf arztbrief umgestellt, damit der Cursor-Sprung-Bug im Einzelfeld reproduziert werden kann. Zurück auf 'befund' nach Debug-Ende!
      return { success: true, user: { username: 'root', isAdmin: true, canViewAllDictations: true, defaultMode: 'arztbrief' } };
    }
    return { success: false, error: 'Falsches Passwort' };
  }

  // Check database users with dynamic pool
  try {
    const poolStart = Date.now();
    const db = await getPoolForRequest(request);
    const poolTime = Date.now() - poolStart;
    
    const queryStart = Date.now();
    const [rows] = await db.execute<any[]>(
      'SELECT * FROM users WHERE username = ?',
      [username]
    );
    const queryTime = Date.now() - queryStart;
    
    const totalTime = Date.now() - start;
    if (totalTime > 100) {
      console.log(`[Users] Auth timing: pool=${poolTime}ms, query=${queryTime}ms, total=${totalTime}ms`);
    }
    
    if (rows.length === 0) {
      return { success: false, error: 'Benutzer nicht gefunden' };
    }
    
    const user = rows[0] as User;
    
    if (!verifyPassword(password, user.password_hash)) {
      return { success: false, error: 'Falsches Passwort' };
    }
    
    return { success: true, user: { username: user.username, isAdmin: user.is_admin, canViewAllDictations: user.can_view_all_dictations || user.is_admin, defaultMode: user.default_mode || 'befund' } };
  } catch (error) {
    console.error('[Users] Auth error (with request):', error);
    return { success: false, error: 'Datenbankfehler' };
  }
}

// Get user settings with Request context
function tryParseJsonArray(val: unknown): string[] | undefined {
  if (!val) return undefined;
  if (Array.isArray(val)) return val.map(String);
  if (typeof val === 'string') {
    try { const parsed = JSON.parse(val); return Array.isArray(parsed) ? parsed.map(String) : undefined; } catch { return undefined; }
  }
  return undefined;
}

export interface CustomFormattingOverride {
  commands?: string;
  replacement?: string;
}

/**
 * Prüft, ob ein Benutzer in der users-Tabelle existiert.
 * Wird verwendet, um zu entscheiden, ob root-Einstellungen/Wörterbuch verwendet werden sollen.
 */
export async function userExistsInDb(request: NextRequest, username: string): Promise<boolean> {
  if (!username || username.toLowerCase() === 'root') {
    return false; // root hat keine DB-Zeile
  }
  
  try {
    const db = await getPoolForRequest(request);
    const [rows] = await db.execute<any[]>(
      'SELECT 1 FROM users WHERE username = ? LIMIT 1',
      [username]
    );
    return (rows as any[]).length > 0;
  } catch (error) {
    console.error('[Users] Error checking user existence:', error);
    return false;
  }
}

export async function getUserSettingsWithRequest(
  request: NextRequest,
  username: string
): Promise<{ defaultMode: 'befund' | 'arztbrief'; dictionarySet: 'alltag' | 'medical'; disabledFormattings?: string[]; disabledAbbreviations?: string[]; customFormattings?: Record<string, CustomFormattingOverride> } | null> {
  // Load custom formattings from config table (works for ALL users including root)
  const configCustomFormattings = username ? await getCustomFormattingsForUser(request, username).catch(() => undefined) : undefined;

  // Root: load settings from config table (no users row exists)
  if (username.toLowerCase() === 'root') {
    try {
      const db = await getPoolForRequest(request);
      const [rows] = await db.execute<any[]>(
        "SELECT config_key, config_value FROM config WHERE config_key LIKE 'root:%'"
      );
      
      const configMap = new Map((rows as any[]).map(r => [r.config_key.replace('root:', ''), r.config_value]));
      
      return {
        defaultMode: configMap.get('defaultMode') === 'arztbrief' ? 'arztbrief' : 'befund',
        dictionarySet: configMap.get('dictionarySet') === 'alltag' ? 'alltag' : 'medical',
        disabledFormattings: tryParseJsonArray(configMap.get('disabledFormattings')),
        disabledAbbreviations: tryParseJsonArray(configMap.get('disabledAbbreviations')),
        customFormattings: configCustomFormattings || {},
      };
    } catch (error) {
      console.error('[Users] Root settings load error:', error);
      // Fallback to defaults
      return { defaultMode: 'befund', dictionarySet: 'medical', disabledFormattings: [], disabledAbbreviations: [], customFormattings: configCustomFormattings || {} };
    }
  }

  try {
    const db = await getPoolForRequest(request);
    let rows: any[] = [];
    try {
      const [result] = await db.execute<any[]>(
        'SELECT default_mode, dictionary_set, disabled_formattings, disabled_abbreviations FROM users WHERE username = ?',
        [username]
      );
      rows = result;
    } catch (error: any) {
      if (error?.code !== 'ER_BAD_FIELD_ERROR') {
        throw error;
      }

      // Fallback für Datenbanken ohne neue Spalten.
      const [result] = await db.execute<any[]>(
        'SELECT default_mode FROM users WHERE username = ?',
        [username]
      );
      rows = result;
    }

    if (rows.length === 0) {
      // No DB row (e.g. root before first settings save) — return defaults
      return { defaultMode: 'befund', dictionarySet: 'medical', disabledFormattings: [], disabledAbbreviations: [], customFormattings: configCustomFormattings || {} };
    }

    const user = rows[0];
    const dictionarySet = user.dictionary_set;
    const disabledFormattings = tryParseJsonArray(user.disabled_formattings);
    const disabledAbbreviations = tryParseJsonArray(user.disabled_abbreviations);
    // customFormattings from config table (loaded above — more reliable than users column)
    const customFormattings = configCustomFormattings;
    return {
      defaultMode: user.default_mode || 'befund',
      dictionarySet: dictionarySet === 'alltag' || dictionarySet === 'medical' ? dictionarySet : 'medical',
      disabledFormattings,
      disabledAbbreviations,
      customFormattings,
    };
  } catch (error) {
    console.error('[Users] Get settings error:', error);
    return null;
  }
}

/**
 * Prüfen, ob ein Nutzer über den zweiten Voxtral-Endpoint (VOXTRAL_LOCAL_URL2)
 * transkribieren soll. Root und unbekannte Nutzer nutzen den Standard-Endpoint.
 */
export async function getUserUseVoxtralUrl2WithRequest(
  request: NextRequest,
  username: string | null | undefined
): Promise<boolean> {
  if (!username || username.toLowerCase() === 'root') {
    return false;
  }
  try {
    const db = await getPoolForRequest(request);
    const [rows] = await db.execute<any[]>(
      'SELECT use_voxtral_url2 FROM users WHERE username = ?',
      [username]
    );
    const row = (rows as any[])[0];
    return row?.use_voxtral_url2 === true || row?.use_voxtral_url2 === 1;
  } catch (error: any) {
    // Spalte fehlt noch (Migration nicht gelaufen) -> Standard-Endpoint
    if (error?.code === 'ER_BAD_FIELD_ERROR') {
      return false;
    }
    console.error('[Users] Get use_voxtral_url2 error:', error);
    return false;
  }
}

// Update user settings with Request context
export async function updateUserSettingsWithRequest(
  request: NextRequest,
  username: string,
  settings: { defaultMode?: 'befund' | 'arztbrief'; dictionarySet?: 'alltag' | 'medical'; disabledFormattings?: string[]; disabledAbbreviations?: string[]; customFormattings?: Record<string, CustomFormattingOverride> }
): Promise<{ success: boolean; error?: string }> {
  // Save customFormattings to config table (works for ALL users, no migration needed)
  if (settings.customFormattings !== undefined) {
    try {
      await saveCustomFormattingsForUser(request, username, settings.customFormattings);
    } catch (e: any) {
      // Config table might not exist on some setups — ignore silently
      console.warn('[Users] Could not save customFormattings to config table:', e?.message);
    }
  }

  // Root has no DB row — save settings to config table (like customFormattings)
  if (username.toLowerCase() === 'root') {
    try {
      const db = await getPoolForRequest(request);
      
      // Save each setting as a separate config entry (config table has config_key, config_value only)
      if (settings.defaultMode !== undefined) {
        await db.execute(
          'INSERT INTO config (config_key, config_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE config_value = ?',
          [`root:defaultMode`, settings.defaultMode, settings.defaultMode]
        );
      }
      if (settings.dictionarySet !== undefined) {
        await db.execute(
          'INSERT INTO config (config_key, config_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE config_value = ?',
          [`root:dictionarySet`, settings.dictionarySet, settings.dictionarySet]
        );
      }
      if (settings.disabledFormattings !== undefined) {
        const value = JSON.stringify(settings.disabledFormattings);
        await db.execute(
          'INSERT INTO config (config_key, config_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE config_value = ?',
          [`root:disabledFormattings`, value, value]
        );
      }
      if (settings.disabledAbbreviations !== undefined) {
        const value = JSON.stringify(settings.disabledAbbreviations);
        await db.execute(
          'INSERT INTO config (config_key, config_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE config_value = ?',
          [`root:disabledAbbreviations`, value, value]
        );
      }

      console.log('[Users] Updated settings for root (config table):', settings);
      return { success: true };
    } catch (error) {
      console.error('[Users] Root settings update error:', error);
      return { success: false, error: 'Datenbankfehler' };
    }
  }

  try {
    const updates: string[] = [];
    const params: any[] = [];
    
    if (settings.defaultMode !== undefined) {
      updates.push('default_mode = ?');
      params.push(settings.defaultMode);
    }

    if (settings.dictionarySet !== undefined) {
      updates.push('dictionary_set = ?');
      params.push(settings.dictionarySet);
    }

    if (settings.disabledFormattings !== undefined) {
      updates.push('disabled_formattings = ?');
      params.push(JSON.stringify(settings.disabledFormattings));
    }

    if (settings.disabledAbbreviations !== undefined) {
      updates.push('disabled_abbreviations = ?');
      params.push(JSON.stringify(settings.disabledAbbreviations));
    }
    
    if (updates.length === 0) {
      return { success: true }; // Nur customFormattings wurde gespeichert
    }
    
    params.push(username);
    
    const db = await getPoolForRequest(request);
    
    // Try the full update first. If a column is missing (migration not yet run),
    // fall back to only updating columns that exist.
    try {
      const [result] = await db.execute(
        `UPDATE users SET ${updates.join(', ')} WHERE username = ?`,
        params
      );
      if ((result as any).affectedRows === 0) {
        return { success: false, error: 'Benutzer nicht gefunden' };
      }
    } catch (updateError: any) {
      // Falls neue Spalten (disabled_formattings, disabled_abbreviations) noch
      // nicht existieren: entferne sie aus dem UPDATE und versuche es erneut.
      if (updateError?.code === 'ER_BAD_FIELD_ERROR') {
        const safeUpdates = updates.filter(u =>
          !u.startsWith('disabled_formattings') && !u.startsWith('disabled_abbreviations') && !u.startsWith('default_mode')
        );
        const safeParams = params.filter((_, i) =>
          i < updates.length && safeUpdates.includes(updates[i])
        );
        if (safeUpdates.length === 0) {
          return { success: true }; // nichts zu updaten
        }
        safeParams.push(username);
        const [safeResult] = await db.execute(
          `UPDATE users SET ${safeUpdates.join(', ')} WHERE username = ?`,
          safeParams
        );
        if ((safeResult as any).affectedRows === 0) {
          return { success: false, error: 'Benutzer nicht gefunden' };
        }
      } else {
        throw updateError;
      }
    }
    
    console.log('[Users] Updated settings for:', username, settings);
    return { success: true };
  } catch (error) {
    console.error('[Users] Update settings error:', error);
    return { success: false, error: 'Datenbankfehler' };
  }
}

// List users with Request context
export async function listUsersWithRequest(request: NextRequest): Promise<{ username: string; isAdmin: boolean; canViewAllDictations: boolean; defaultMode: 'befund' | 'arztbrief'; department: string; useVoxtralUrl2: boolean; createdAt: string; createdBy: string }[]> {
  try {
    const db = await getPoolForRequest(request);
    const [rows] = await db.execute<any[]>(
      'SELECT username, is_admin, can_view_all_dictations, default_mode, department, use_voxtral_url2, created_at, created_by FROM users ORDER BY created_at DESC'
    );
    
    return (rows as User[]).map(u => ({
      username: u.username,
      isAdmin: u.is_admin,
      canViewAllDictations: u.can_view_all_dictations || u.is_admin,
      defaultMode: u.default_mode || 'befund',
      department: u.department || '',
      useVoxtralUrl2: u.use_voxtral_url2 === true || Number(u.use_voxtral_url2) === 1,
      createdAt: u.created_at?.toISOString() || new Date().toISOString(),
      createdBy: u.created_by || 'system'
    }));
  } catch (error) {
    console.error('[Users] List error (with request):', error);
    return [];
  }
}

// Nicht aktivierte Benutzer: Benutzernamen, die Diktate haben (aktiv +
// archiviert), aber kein Benutzerkonto. Entstehen, wenn Diktate per API
// (import-dictation) für noch nicht angelegte Nutzer übertragen werden.
// Root ist System-Benutzer ohne users-Zeile und wird bewusst nicht gezählt.
export async function listInactiveUsersWithRequest(
  request: NextRequest
): Promise<{ username: string; dictationCount: number; lastDictationAt: string }[]> {
  try {
    const db = await getPoolForRequest(request);
    const [rows] = await db.execute<any[]>(
      `SELECT d.username,
              COUNT(*) AS dictation_count,
              MAX(d.created_at) AS last_dictation_at
       FROM offline_dictations d
       WHERE d.username IS NOT NULL AND d.username <> ''
         AND LOWER(d.username) <> 'root'
         AND d.username NOT IN (SELECT username FROM users)
       GROUP BY d.username
       ORDER BY d.username`
    );

    return (rows as any[]).map(r => ({
      username: r.username,
      dictationCount: Number(r.dictation_count) || 0,
      lastDictationAt: r.last_dictation_at ? new Date(r.last_dictation_at).toISOString() : '',
    }));
  } catch (error) {
    console.error('[Users] Inactive list error (with request):', error);
    return [];
  }
}

// Create user with Request context
export async function createUserWithRequest(
  request: NextRequest,
  username: string, 
  password: string, 
  isAdmin: boolean, 
  createdBy: string, 
  canViewAllDictations: boolean = false,
  department: string = ''
): Promise<{ success: boolean; error?: string }> {
  if (!username || !password) {
    return { success: false, error: 'Benutzername und Passwort erforderlich' };
  }

  if (username.toLowerCase() === 'root') {
    return { success: false, error: 'Benutzername "root" ist reserviert' };
  }

  const passwordError = getPasswordPolicyError(password);
  if (passwordError) {
    return { success: false, error: passwordError };
  }

  try {
    const db = await getPoolForRequest(request);
    
    // Check if user exists
    const [existing] = await db.execute<any[]>(
      'SELECT username FROM users WHERE username = ?',
      [username]
    );
    
    if ((existing as any[]).length > 0) {
      return { success: false, error: 'Benutzer existiert bereits' };
    }
    
    // Create user
    await db.execute(
      'INSERT INTO users (username, password_hash, is_admin, can_view_all_dictations, created_by, department) VALUES (?, ?, ?, ?, ?, ?)',
      [username, hashPassword(password), isAdmin, canViewAllDictations || isAdmin, createdBy, department]
    );
    
    console.log('[Users] Created user (with request):', username);
    return { success: true };
  } catch (error) {
    console.error('[Users] Create error (with request):', error);
    return { success: false, error: 'Datenbankfehler' };
  }
}

// Delete user with Request context
export async function deleteUserWithRequest(request: NextRequest, username: string): Promise<{ success: boolean; error?: string }> {
  if (username.toLowerCase() === 'root') {
    return { success: false, error: 'Root-Benutzer kann nicht gelöscht werden' };
  }

  try {
    const db = await getPoolForRequest(request);
    
    const [result] = await db.execute(
      'DELETE FROM users WHERE username = ?',
      [username]
    );
    
    if ((result as any).affectedRows === 0) {
      return { success: false, error: 'Benutzer nicht gefunden' };
    }
    
    // Also delete user's dictionary entries
    await db.execute(
      'DELETE FROM dictionary_entries WHERE username = ?',
      [username.toLowerCase()]
    );
    
    console.log('[Users] Deleted user (with request):', username);
    return { success: true };
  } catch (error) {
    console.error('[Users] Delete error (with request):', error);
    return { success: false, error: 'Datenbankfehler' };
  }
}

// Change password with Request context
export async function changePasswordWithRequest(request: NextRequest, username: string, newPassword: string): Promise<{ success: boolean; error?: string }> {
  if (username.toLowerCase() === 'root') {
    return { success: false, error: 'Root-Passwort kann nur über Umgebungsvariable geändert werden' };
  }

  const passwordError = getPasswordPolicyError(newPassword);
  if (passwordError) {
    return { success: false, error: passwordError };
  }

  try {
    const db = await getPoolForRequest(request);
    
    const [result] = await db.execute(
      'UPDATE users SET password_hash = ? WHERE username = ?',
      [hashPassword(newPassword), username]
    );
    
    if ((result as any).affectedRows === 0) {
      return { success: false, error: 'Benutzer nicht gefunden' };
    }
    
    console.log('[Users] Changed password (with request) for:', username);
    return { success: true };
  } catch (error) {
    console.error('[Users] Change password error (with request):', error);
    return { success: false, error: 'Datenbankfehler' };
  }
}

// Rename user (admin only). Aktualisiert ALLE Referenzen in der Datenbank:
// users, dictionary_entries, templates, offline_dictations, custom_actions,
// dictionary_group_members, dictionary_group_entries (added_by).
export async function renameUserWithRequest(
  request: NextRequest,
  oldUsername: string,
  newUsername: string
): Promise<{ success: boolean; error?: string }> {
  if (oldUsername.toLowerCase() === 'root' || newUsername.toLowerCase() === 'root') {
    return { success: false, error: 'Root-Benutzer kann nicht umbenannt werden' };
  }

  const newTrimmed = newUsername.trim();
  if (!newTrimmed || newTrimmed.length < 2) {
    return { success: false, error: 'Neuer Benutzername muss mindestens 2 Zeichen haben' };
  }
  if (newTrimmed === oldUsername) {
    return { success: false, error: 'Neuer und alter Benutzername sind identisch' };
  }

  try {
    const db = await getPoolForRequest(request);

    // Prüfen ob der neue Name bereits existiert
    const [existing] = await db.execute<any[]>(
      'SELECT username FROM users WHERE username = ? LIMIT 1',
      [newTrimmed]
    );
    if (existing.length > 0) {
      return { success: false, error: `Benutzer "${newTrimmed}" existiert bereits` };
    }

    const tables: Array<{ table: string; column: string }> = [
      { table: 'dictionary_entries', column: 'username' },
      { table: 'templates', column: 'username' },
      { table: 'offline_dictations', column: 'username' },
      { table: 'custom_actions', column: 'username' },
      { table: 'dictionary_group_members', column: 'username' },
    ];

    // In einer Transaktion alle Referenzen aktualisieren
    await db.execute('START TRANSACTION');

    try {
      for (const { table, column } of tables) {
        await db.execute(
          `UPDATE \`${table}\` SET \`${column}\` = ? WHERE \`${column}\` = ?`,
          [newTrimmed, oldUsername]
        );
      }

      // dictionary_group_entries.added_by separat (anderer Spaltenname)
      await db.execute(
        'UPDATE dictionary_group_entries SET added_by = ? WHERE added_by = ?',
        [newTrimmed, oldUsername]
      );

      // Zuletzt den User selbst umbenennen
      await db.execute(
        'UPDATE users SET username = ? WHERE username = ?',
        [newTrimmed, oldUsername]
      );

      await db.execute('COMMIT');

      console.log(`[Users] Renamed user "${oldUsername}" -> "${newTrimmed}" (all references updated)`);
      return { success: true };
    } catch (innerError) {
      await db.execute('ROLLBACK');
      throw innerError;
    }
  } catch (error) {
    console.error('[Users] Rename user error:', error);
    return { success: false, error: 'Datenbankfehler beim Umbenennen' };
  }
}

// Prüft, ob ein Nutzer das Schreibbüro-Recht hat (darf alle Diktate sehen).
// Root und Admins gelten immer als Schreibbüro.
export async function isSchreibbueroUserWithRequest(request: NextRequest, username: string): Promise<boolean> {
  if (!username) return false;
  if (username.toLowerCase() === 'root') return true;
  try {
    const db = await getPoolForRequest(request);
    const [rows] = await db.execute<any[]>(
      'SELECT is_admin, can_view_all_dictations FROM users WHERE username = ?',
      [username]
    );
    const u = (rows as any[])[0];
    if (!u) return false;
    return u.is_admin === true || Number(u.is_admin) === 1
      || u.can_view_all_dictations === true || Number(u.can_view_all_dictations) === 1;
  } catch (error) {
    console.error('[Users] Schreibbüro check error:', error);
    return false;
  }
}

// Update permissions with Request context
export async function updateUserPermissionsWithRequest(
  request: NextRequest,
  username: string, 
  permissions: { isAdmin?: boolean; canViewAllDictations?: boolean; defaultMode?: 'befund' | 'arztbrief'; department?: string; useVoxtralUrl2?: boolean }
): Promise<{ success: boolean; error?: string }> {
  if (username.toLowerCase() === 'root') {
    return { success: false, error: 'Root-Benutzer kann nicht geändert werden' };
  }

  try {
    const updates: string[] = [];
    const params: any[] = [];
    
    if (permissions.isAdmin !== undefined) {
      updates.push('is_admin = ?');
      params.push(permissions.isAdmin);
    }
    if (permissions.canViewAllDictations !== undefined) {
      updates.push('can_view_all_dictations = ?');
      params.push(permissions.canViewAllDictations);
    }
    if (permissions.defaultMode !== undefined) {
      updates.push('default_mode = ?');
      params.push(permissions.defaultMode);
    }
    if (permissions.department !== undefined) {
      updates.push('department = ?');
      params.push(permissions.department);
    }
    if (permissions.useVoxtralUrl2 !== undefined) {
      updates.push('use_voxtral_url2 = ?');
      params.push(permissions.useVoxtralUrl2 === true);
    }
    
    if (updates.length === 0) {
      return { success: false, error: 'Keine Änderungen angegeben' };
    }
    
    params.push(username);
    
    const db = await getPoolForRequest(request);
    const [result] = await db.execute(
      `UPDATE users SET ${updates.join(', ')} WHERE username = ?`,
      params
    );
    
    if ((result as any).affectedRows === 0) {
      return { success: false, error: 'Benutzer nicht gefunden' };
    }
    
    console.log('[Users] Updated permissions (with request) for:', username, permissions);
    return { success: true };
  } catch (error) {
    console.error('[Users] Update permissions error (with request):', error);
    return { success: false, error: 'Datenbankfehler' };
  }
}
