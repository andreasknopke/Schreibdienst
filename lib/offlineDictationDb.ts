import { NextRequest } from 'next/server';
import { getPool, getPoolForRequest } from './db';
import mysql from 'mysql2/promise';
import {
  deletableDuplicateIds,
  filterDeletableIds,
  groupDuplicateDictations,
  type DeletableSelection,
  type DuplicateGroup,
} from './duplicateDictations';
import { normalizeDateOnly, normalizeDateTime } from './dateNormalization';

const CORRECTION_TYPE_ENUM = "ENUM('textFormatting', 'dictionary', 'standardDictionary', 'privateDictionary', 'llm', 'doublePrecision', 'phonem', 'manual')";

// Bearbeitungssperre: ein Claim gilt als verwaist, wenn er länger als diese
// Zeit nicht per Heartbeat erneuert wurde. Client erneuert alle ~30s.
export const EDITING_LOCK_TIMEOUT_SECONDS = 120;

// ============================================================
// Types
// ============================================================

export type DictationStatus = 'pending' | 'processing' | 'completed' | 'error';
export type DictationPriority = 'normal' | 'urgent' | 'stat';

/**
 * Summary data for list views – lightweight, no large text fields.
 * Excludes: audio_data, segments, raw_transcript, transcript, methodik, befund, beurteilung, corrected_text.
 */
export interface DictationSummary {
  id: number;
  username: string;
  audio_mime_type: string;
  audio_duration_seconds: number;
  order_number: string;
  patient_name?: string;
  patient_dob?: string;
  priority: DictationPriority;
  status: DictationStatus;
  mode: 'befund' | 'arztbrief';
  bemerkung?: string;
  termin?: Date;
  fachabteilung?: string;
  berechtigte?: string;
  change_score?: number;
  error_message?: string;
  archived?: boolean;
  archived_at?: Date;
  archived_by?: string;
  auto_archived?: boolean;
  manually_edited?: boolean;
  editing_by?: string;
  editing_at?: Date;
  created_at: Date;
  processing_started_at?: Date;
  completed_at?: Date;
}

/**
 * Full dictation data including text content + segments (loaded on demand).
 */
export interface OfflineDictation extends DictationSummary {
  audio_data?: Buffer | null;
  raw_transcript?: string;
  transcript?: string;
  segments?: string;
  methodik?: string;
  befund?: string;
  beurteilung?: string;
  corrected_text?: string;
}

// ============================================================
// Column sets for queries
// ============================================================

/** Columns selected for list/summary views – no large text blobs */
const SUMMARY_COLUMNS = `
  id, username, audio_mime_type, audio_duration_seconds, order_number,
  patient_name, patient_dob, priority, status, mode,
  bemerkung, termin, fachabteilung, berechtigte,
  change_score, error_message,
  archived, archived_at, archived_by, auto_archived, manually_edited,
  editing_by, editing_at,
  created_at, processing_started_at, completed_at
`.replace(/\n/g, ' ').trim();

/** Columns for full detail view (everything except audio_data, joined with segments) */
const DETAIL_COLUMNS = `
  d.id, d.username, d.audio_mime_type, d.audio_duration_seconds, d.order_number,
  d.patient_name, d.patient_dob, d.priority, d.status, d.mode,
  d.bemerkung, d.termin, d.fachabteilung, d.berechtigte,
  d.raw_transcript, d.transcript, d.methodik, d.befund, d.beurteilung,
  d.corrected_text, d.change_score, d.error_message,
  d.archived, d.archived_at, d.archived_by, d.auto_archived, d.manually_edited,
  d.editing_by, d.editing_at,
  d.created_at, d.processing_started_at, d.completed_at,
  s.segments
`.replace(/\n/g, ' ').trim();

/** Priority sort – FIELD() is efficient on ENUM */
const PRIORITY_ORDER = `FIELD(priority, 'stat', 'urgent', 'normal')`;

// ============================================================
// Table initialization (once per pool, deduplicated via Promise)
// ============================================================

const tableInitPromises = new Map<string, Promise<void>>();

function poolKeyFromRequest(request?: NextRequest): string {
  if (request) {
    const dbToken = request.headers.get('x-db-token');
    if (dbToken) {
      try {
        const decoded = Buffer.from(dbToken, 'base64').toString('utf8');
        const parsed = JSON.parse(decoded);
        return `${parsed.host}:${parsed.port || 3306}:${parsed.database}:${parsed.user}`;
      } catch { /* fall through */ }
    }
  }
  return 'default';
}

/**
 * Stabiler Schlüssel der Datenbank-Zielinstanz eines Requests (Mandant).
 * Wird vom Verarbeitungs-Scheduler genutzt, um Aufträge desselben Mandanten
 * zu deduplizieren. Öffentlich, damit andere Module den Schlüssel nicht
 * selbst aus dem DB-Token zusammensetzen müssen.
 */
export function getDbPoolKey(request?: NextRequest): string {
  return poolKeyFromRequest(request);
}

async function _initTables(db: mysql.Pool, poolKey: string): Promise<void> {
  // Deduplicate: if init is already running or done for this pool, reuse that Promise
  const existing = tableInitPromises.get(poolKey);
  if (existing) return existing;

  const promise = _doInitTables(db, poolKey);
  tableInitPromises.set(poolKey, promise);
  try {
    await promise;
  } catch (err) {
    // On failure, allow retry next time
    tableInitPromises.delete(poolKey);
    throw err;
  }
}

async function _doInitTables(db: mysql.Pool, poolKey: string): Promise<void> {

  // ── Main table (no audio_data, no segments – those live in separate tables) ──
  await db.execute(`
    CREATE TABLE IF NOT EXISTS offline_dictations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      username VARCHAR(255) NOT NULL,
      audio_mime_type VARCHAR(100) DEFAULT 'audio/webm',
      audio_duration_seconds FLOAT DEFAULT 0,
      order_number VARCHAR(255) NOT NULL,
      patient_name VARCHAR(255),
      patient_dob DATE,
      priority ENUM('normal', 'urgent', 'stat') DEFAULT 'normal',
      status ENUM('pending', 'processing', 'completed', 'error') DEFAULT 'pending',
      mode ENUM('befund', 'arztbrief') DEFAULT 'befund',
      bemerkung TEXT,
      termin DATETIME NULL,
      fachabteilung VARCHAR(255),
      berechtigte TEXT,
      raw_transcript LONGTEXT,
      transcript LONGTEXT,
      methodik LONGTEXT,
      befund LONGTEXT,
      beurteilung LONGTEXT,
      corrected_text LONGTEXT,
      change_score INT DEFAULT NULL,
      error_message TEXT,
      archived BOOLEAN DEFAULT FALSE,
      archived_at TIMESTAMP NULL,
      archived_by VARCHAR(255),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      processing_started_at TIMESTAMP NULL,
      completed_at TIMESTAMP NULL,
      editing_by VARCHAR(255) DEFAULT NULL,
      editing_at TIMESTAMP NULL,
      active_order_key VARCHAR(255) GENERATED ALWAYS AS (
        CASE WHEN status IN ('pending', 'processing')
                  AND (archived IS NULL OR archived = FALSE)
             THEN order_number ELSE NULL END
      ) STORED,
      INDEX idx_username (username),
      INDEX idx_status (status),
      INDEX idx_priority (priority),
      INDEX idx_created_at (created_at),
      INDEX idx_archived (archived),
      INDEX idx_fachabteilung (fachabteilung),
      UNIQUE INDEX uniq_active_order (active_order_key)
    )
  `);

  // ── Separate audio storage (keeps main table rows small) ──
  await db.execute(`
    CREATE TABLE IF NOT EXISTS dictation_audio (
      dictation_id INT PRIMARY KEY,
      audio_data LONGBLOB NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (dictation_id) REFERENCES offline_dictations(id) ON DELETE CASCADE
    )
  `);

  // ── Separate segments storage (word-level timestamps, can be >1 MB) ──
  await db.execute(`
    CREATE TABLE IF NOT EXISTS dictation_segments (
      dictation_id INT PRIMARY KEY,
      segments LONGTEXT NOT NULL,
      FOREIGN KEY (dictation_id) REFERENCES offline_dictations(id) ON DELETE CASCADE
    )
  `);

  // ── Schreibbüro-Benachrichtigungen (manuell archivierte Diktate) ──
  await db.execute(`
    CREATE TABLE IF NOT EXISTS schreibbuero_notifications (
      id INT AUTO_INCREMENT PRIMARY KEY,
      dictation_id INT NOT NULL,
      order_number VARCHAR(255),
      patient_name VARCHAR(255),
      archived_by VARCHAR(255) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_created_at (created_at),
      FOREIGN KEY (dictation_id) REFERENCES offline_dictations(id) ON DELETE CASCADE
    )
  `);

  // ── Correction log ──
  await db.execute(`
    CREATE TABLE IF NOT EXISTS correction_log (
      id INT AUTO_INCREMENT PRIMARY KEY,
      dictation_id INT NOT NULL,
      correction_type ${CORRECTION_TYPE_ENUM} NOT NULL,
      model_name VARCHAR(255) DEFAULT NULL,
      model_provider VARCHAR(100) DEFAULT NULL,
      username VARCHAR(255) DEFAULT NULL,
      text_before LONGTEXT NOT NULL,
      text_after LONGTEXT NOT NULL,
      change_score INT DEFAULT NULL,
      metadata_json LONGTEXT DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_dictation_id (dictation_id),
      INDEX idx_correction_type (correction_type),
      INDEX idx_created_at (created_at),
      FOREIGN KEY (dictation_id) REFERENCES offline_dictations(id) ON DELETE CASCADE
    )
  `);

  await db.execute(`
    ALTER TABLE correction_log
    MODIFY COLUMN correction_type ${CORRECTION_TYPE_ENUM} NOT NULL
  `);

  try {
    await db.execute(`
      ALTER TABLE correction_log
      ADD COLUMN metadata_json LONGTEXT DEFAULT NULL
    `);
  } catch {
    // Column already exists.
  }

  // ── Migrate legacy: move audio_data from main table to dictation_audio ──
  try {
    const [cols] = await db.execute(`
      SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'offline_dictations' AND COLUMN_NAME = 'audio_data'
    `) as any;
    if (cols && cols.length > 0) {
      // Move any existing audio data to the new table
      await db.execute(`
        INSERT IGNORE INTO dictation_audio (dictation_id, audio_data)
        SELECT id, audio_data FROM offline_dictations WHERE audio_data IS NOT NULL
      `);
      try {
        await db.execute(`ALTER TABLE offline_dictations DROP COLUMN audio_data`);
        console.log(`[DB] ✓ Migrated audio_data → dictation_audio (${poolKey})`);
      } catch (e: any) {
        console.log(`[DB] Could not drop audio_data column: ${e.message}`);
      }
    }
  } catch { /* fresh install */ }

  // ── Migrate legacy: move segments from main table to dictation_segments ──
  try {
    const [cols] = await db.execute(`
      SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'offline_dictations' AND COLUMN_NAME = 'segments'
    `) as any;
    if (cols && cols.length > 0) {
      await db.execute(`
        INSERT IGNORE INTO dictation_segments (dictation_id, segments)
        SELECT id, segments FROM offline_dictations WHERE segments IS NOT NULL AND segments != ''
      `);
      try {
        await db.execute(`ALTER TABLE offline_dictations DROP COLUMN segments`);
        console.log(`[DB] ✓ Migrated segments → dictation_segments (${poolKey})`);
      } catch (e: any) {
        console.log(`[DB] Could not drop segments column: ${e.message}`);
      }
    }
  } catch { /* fresh install */ }

  // ── Ensure text columns are LONGTEXT ──
  try {
    await db.execute(`ALTER TABLE offline_dictations
      MODIFY COLUMN raw_transcript LONGTEXT,
      MODIFY COLUMN transcript LONGTEXT,
      MODIFY COLUMN methodik LONGTEXT,
      MODIFY COLUMN befund LONGTEXT,
      MODIFY COLUMN beurteilung LONGTEXT,
      MODIFY COLUMN corrected_text LONGTEXT`);
  } catch { /* already LONGTEXT */ }

  // ── Ensure all required columns exist ──
  const [existingCols] = await db.execute(`
    SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'offline_dictations'
  `) as any;
  const existingSet = new Set((existingCols || []).map((r: any) => r.COLUMN_NAME.toLowerCase()));

  const requiredColumns: { column: string; sql: string }[] = [
    { column: 'raw_transcript', sql: 'ADD COLUMN raw_transcript LONGTEXT' },
    { column: 'change_score', sql: 'ADD COLUMN change_score INT DEFAULT NULL' },
    { column: 'archived', sql: 'ADD COLUMN archived BOOLEAN DEFAULT FALSE' },
    { column: 'archived_at', sql: 'ADD COLUMN archived_at TIMESTAMP NULL' },
    { column: 'archived_by', sql: 'ADD COLUMN archived_by VARCHAR(255)' },
    { column: 'auto_archived', sql: 'ADD COLUMN auto_archived BOOLEAN DEFAULT FALSE' },
    { column: 'manually_edited', sql: 'ADD COLUMN manually_edited BOOLEAN DEFAULT FALSE' },
    { column: 'bemerkung', sql: 'ADD COLUMN bemerkung TEXT' },
    { column: 'termin', sql: 'ADD COLUMN termin DATETIME NULL' },
    { column: 'fachabteilung', sql: 'ADD COLUMN fachabteilung VARCHAR(255)' },
    { column: 'berechtigte', sql: 'ADD COLUMN berechtigte TEXT' },
    { column: 'editing_by', sql: 'ADD COLUMN editing_by VARCHAR(255) DEFAULT NULL' },
    { column: 'editing_at', sql: 'ADD COLUMN editing_at TIMESTAMP NULL' },
  ];

  for (const { column, sql } of requiredColumns) {
    if (!existingSet.has(column.toLowerCase())) {
      try {
        await db.execute(`ALTER TABLE offline_dictations ${sql}`);
        console.log(`[DB] ✓ Added ${column} (${poolKey})`);
      } catch { /* ignore */ }
    }
  }

  // ── Backfill: bereits manuell bearbeitete Diktate am Korrekturprotokoll erkennen ──
  try {
    await db.execute(`
      UPDATE offline_dictations d
      SET d.manually_edited = TRUE
      WHERE (d.manually_edited IS NULL OR d.manually_edited = FALSE)
        AND EXISTS (
          SELECT 1 FROM correction_log cl
          WHERE cl.dictation_id = d.id AND cl.correction_type = 'manual'
        )
    `);
  } catch { /* ignore */ }

  // ── Duplicate guard: generated column + unique index on active order_number ──
  // active_order_key is non-NULL only while a dictation is pending/processing and
  // not archived. The UNIQUE index therefore allows unlimited completed/archived
  // rows per order number but blocks a second active upload of the same order.
  try {
    const [genCol] = await db.execute(`
      SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'offline_dictations' AND COLUMN_NAME = 'active_order_key'
    `) as any;
    if (!genCol || genCol.length === 0) {
      await db.execute(`
        ALTER TABLE offline_dictations ADD COLUMN active_order_key VARCHAR(255) GENERATED ALWAYS AS (
          CASE WHEN status IN ('pending', 'processing')
                    AND (archived IS NULL OR archived = FALSE)
               THEN order_number ELSE NULL END
        ) STORED
      `);
      console.log(`[DB] ✓ Added active_order_key generated column (${poolKey})`);
    }
  } catch (e: any) {
    console.warn(`[DB] Could not add active_order_key column: ${e.message}`);
  }

  try {
    const [idxRows] = await db.execute(`
      SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'offline_dictations' AND INDEX_NAME = 'uniq_active_order'
    `) as any;
    if (!idxRows || idxRows.length === 0) {
      // Pre-existing active duplicates would block the unique index. Keep the most
      // recent active row per order number and move older duplicates to 'error' so
      // their generated key becomes NULL.
      await db.execute(`
        UPDATE offline_dictations d
        JOIN (
          SELECT order_number, MAX(id) AS keep_id
          FROM offline_dictations
          WHERE status IN ('pending', 'processing')
            AND (archived IS NULL OR archived = FALSE)
          GROUP BY order_number
          HAVING COUNT(*) > 1
        ) dup ON d.order_number = dup.order_number
        SET d.status = 'error',
            d.error_message = 'Duplikat beim Duplikatsschutz-Migration automatisch als Fehler markiert.'
        WHERE d.status IN ('pending', 'processing')
          AND (d.archived IS NULL OR d.archived = FALSE)
          AND d.id <> dup.keep_id
      `);
      await db.execute(`ALTER TABLE offline_dictations ADD UNIQUE INDEX uniq_active_order (active_order_key)`);
      console.log(`[DB] ✓ Added uniq_active_order index (${poolKey})`);
    }
  } catch (e: any) {
    console.warn(`[DB] Could not add uniq_active_order index: ${e.message}`);
  }

  // ── Globaler Duplikatschutz: eine Auftragsnummer darf nur einmal existieren ──
  // Der UNIQUE-Index kann erst angelegt werden, wenn bestehende Altdubletten
  // bereinigt sind. Solange welche existieren, greift nur die Prüfung in den
  // Upload-Routen. Nach dem Aufräumen über die Duplikat-Ansicht legt der
  // nächste Serverstart den Index automatisch an.
  try {
    const [orderIdxRows] = await db.execute(`
      SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'offline_dictations'
        AND INDEX_NAME = 'uniq_order_number'
    `) as any;
    if (!orderIdxRows || orderIdxRows.length === 0) {
      const [orderDupRows] = await db.execute(`
        SELECT order_number FROM offline_dictations
        GROUP BY order_number HAVING COUNT(*) > 1 LIMIT 1
      `) as any;
      if (!orderDupRows || orderDupRows.length === 0) {
        await db.execute(`ALTER TABLE offline_dictations ADD UNIQUE INDEX uniq_order_number (order_number)`);
        console.log(`[DB] ✓ Added uniq_order_number index (${poolKey})`);
      } else {
        console.log(`[DB] uniq_order_number noch nicht angelegt – bestehende Duplikate zuerst über die Duplikat-Ansicht bereinigen (${poolKey})`);
      }
    }
  } catch (e: any) {
    console.warn(`[DB] Could not add uniq_order_number index: ${e.message}`);
  }

  console.log(`[DB] ✓ All tables ready (${poolKey})`);
}

// ============================================================
// Internal helpers (accept pool parameter → zero duplication)
// ============================================================

async function _createDictation(
  db: mysql.Pool,
  data: {
    username: string;
    audioData: Buffer;
    audioMimeType: string;
    audioDuration: number;
    orderNumber: string;
    patientName?: string;
    patientDob?: string;
    priority: DictationPriority;
    mode: 'befund' | 'arztbrief';
    bemerkung?: string;
    termin?: string;
    fachabteilung?: string;
    berechtigte?: string[];
  }
): Promise<number> {
  // Datumswerte an der DB-Grenze normalisieren: MySQL lehnt z. B. die
  // .NET-Schreibweise (`1952-05-24T00:00:00.0000000+02:00`) mit „Incorrect
  // date value“ ab und würde damit den gesamten Import verlieren.
  const patientDob = normalizeDateOnly(data.patientDob);
  const termin = normalizeDateTime(data.termin);
  if (data.patientDob && !patientDob) {
    console.warn(`[DB] Ungültiges patient_dob verworfen: ${data.patientDob}`);
  }
  if (data.termin && !termin) {
    console.warn(`[DB] Ungültiges termin verworfen: ${data.termin}`);
  }

  // Insert metadata row
  const [result] = await db.execute(
    `INSERT INTO offline_dictations 
      (username, audio_mime_type, audio_duration_seconds, order_number, patient_name, patient_dob, 
       priority, mode, bemerkung, termin, fachabteilung, berechtigte, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
    [
      data.username, data.audioMimeType, data.audioDuration, data.orderNumber,
      data.patientName || null, patientDob ?? null, data.priority, data.mode,
      data.bemerkung || null, termin ?? null, data.fachabteilung || null,
      data.berechtigte ? JSON.stringify(data.berechtigte) : null,
    ]
  );
  const id = (result as any).insertId;

  // Insert audio into separate table
  await db.execute(
    `INSERT INTO dictation_audio (dictation_id, audio_data) VALUES (?, ?)`,
    [id, data.audioData]
  );

  return id;
}

// Prüft, ob für eine Auftragsnummer bereits ein Diktat existiert – unabhängig
// von Status und Archiv-Flag. Ein erneuter Upload derselben Auftragsnummer ist
// immer ein Duplikat, daher darf die Prüfung nicht auf aktive Einträge
// beschränkt bleiben (früher: nur pending/processing).
async function _findDictationByOrderNumber(
  db: mysql.Pool, orderNumber: string
): Promise<{ id: number; status: DictationStatus; archived: boolean } | null> {
  const normalized = (orderNumber || '').trim();
  if (!normalized) return null;

  const [rows] = await db.execute(
    `SELECT id, status, archived FROM offline_dictations
     WHERE order_number = ?
     ORDER BY created_at DESC, id DESC LIMIT 1`,
    [normalized]
  );
  const row = (rows as any[])[0];
  if (!row) return null;
  return {
    id: row.id,
    status: row.status as DictationStatus,
    archived: !!row.archived,
  };
}

// ============================================================
// Duplikate: finden und löschen
// ============================================================

/**
 * Liefert alle Auftragsnummern mit mehr als einem Diktat, gruppiert und mit
 * markiertem Keeper (siehe lib/duplicateDictations.ts). Die Zeilen sind
 * Summary-Datensätze – Text- und Audio-Blobs werden bewusst nicht geladen.
 *
 * Mit `username` wird auf die Diktate dieses Benutzers eingeschränkt. Ein
 * normaler Benutzer sieht so nur eigene Duplikate; das Sekretariat (ohne
 * Filter) sieht alle.
 */
async function _findDuplicateDictations(
  db: mysql.Pool, username?: string
): Promise<DuplicateGroup<DictationSummary>[]> {
  const userFilter = username ? 'AND username = ?' : '';
  const params = username ? [username, username] : [];

  const [rows] = await db.execute<any[]>(
    `SELECT ${SUMMARY_COLUMNS} FROM offline_dictations
     WHERE order_number IN (
       SELECT order_number FROM (
         SELECT order_number FROM offline_dictations
         WHERE 1 = 1 ${userFilter}
         GROUP BY order_number HAVING COUNT(*) > 1
       ) AS duplicate_orders
     )
     ${username ? 'AND username = ?' : ''}
     ORDER BY order_number ASC, id ASC`,
    params
  );
  return groupDuplicateDictations(rows as DictationSummary[]);
}

async function _deleteDictationIds(db: mysql.Pool, ids: readonly number[]): Promise<void> {
  if (ids.length === 0) return;
  const placeholders = ids.map(() => '?').join(', ');
  await db.execute(
    `DELETE FROM offline_dictations WHERE id IN (${placeholders})`,
    [...ids]
  );
}

/**
 * Löscht die angeforderten Duplikate, aber niemals den Keeper einer Gruppe.
 * Die Prüfung erfolgt serverseitig anhand der aktuellen Datenbanklage, damit
 * ein manipulierter Aufruf keine Nicht-Duplikate entfernen kann.
 */
async function _deleteDuplicateDictations(
  db: mysql.Pool, ids: readonly number[], username?: string
): Promise<DeletableSelection> {
  const groups = await _findDuplicateDictations(db, username);
  const selection = filterDeletableIds(ids, groups);
  await _deleteDictationIds(db, selection.deletable);
  return selection;
}

/** Löscht alle Duplikate (jeweils alle Nicht-Keeper) in einem Durchgang. */
async function _deleteAllDuplicateDictations(
  db: mysql.Pool, username?: string
): Promise<DeletableSelection> {
  const groups = await _findDuplicateDictations(db, username);
  const ids = deletableDuplicateIds(groups);
  const selection = filterDeletableIds(ids, groups);
  await _deleteDictationIds(db, selection.deletable);
  return selection;
}

async function _getUserDictations(
  db: mysql.Pool, username: string, includeArchived: boolean,
  fromDate?: string, toDate?: string
): Promise<DictationSummary[]> {
  const conditions: string[] = ['username = ?'];
  const params: string[] = [username];
  if (!includeArchived) conditions.push('(archived IS NULL OR archived = FALSE)');
  if (fromDate) { conditions.push('created_at >= ?'); params.push(fromDate); }
  if (toDate) { conditions.push('created_at <= ?'); params.push(toDate); }
  const [rows] = await db.execute(
    `SELECT ${SUMMARY_COLUMNS} FROM offline_dictations
     WHERE ${conditions.join(' AND ')}
     ORDER BY ${PRIORITY_ORDER}, created_at DESC`,
    params
  );
  return rows as DictationSummary[];
}

async function _getAllDictations(
  db: mysql.Pool, statusFilter?: DictationStatus, userFilter?: string, includeArchived: boolean = false,
  fromDate?: string, toDate?: string
): Promise<DictationSummary[]> {
  const conditions: string[] = [];
  const params: string[] = [];
  if (!includeArchived) conditions.push('(archived IS NULL OR archived = FALSE)');
  if (statusFilter) { conditions.push('status = ?'); params.push(statusFilter); }
  if (userFilter) { conditions.push('username = ?'); params.push(userFilter); }
  if (fromDate) { conditions.push('created_at >= ?'); params.push(fromDate); }
  if (toDate) { conditions.push('created_at <= ?'); params.push(toDate); }
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const [rows] = await db.execute(
    `SELECT ${SUMMARY_COLUMNS} FROM offline_dictations ${whereClause}
     ORDER BY ${PRIORITY_ORDER}, created_at DESC`,
    params
  );
  return rows as DictationSummary[];
}

async function _getDictationUsers(db: mysql.Pool): Promise<string[]> {
  const [rows] = await db.execute<any[]>(
    `SELECT DISTINCT username FROM offline_dictations ORDER BY username`
  );
  return rows.map((r: any) => r.username);
}

async function _getPendingDictations(db: mysql.Pool, limit: number): Promise<DictationSummary[]> {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const [rows] = await db.execute(
    `SELECT ${SUMMARY_COLUMNS} FROM offline_dictations
     WHERE status = 'pending'
     ORDER BY ${PRIORITY_ORDER}, created_at ASC
     LIMIT ${safeLimit}`
  );
  return rows as DictationSummary[];
}

async function _getDictationById(db: mysql.Pool, id: number): Promise<OfflineDictation | null> {
  const [rows] = await db.execute<any[]>(
    `SELECT ${DETAIL_COLUMNS}
     FROM offline_dictations d
     LEFT JOIN dictation_segments s ON s.dictation_id = d.id
     WHERE d.id = ?`,
    [id]
  );
  return rows[0] || null;
}

async function _getAudioData(db: mysql.Pool, id: number): Promise<{ audio_data: Buffer; audio_mime_type: string } | null> {
  const [rows] = await db.execute<any[]>(
    `SELECT a.audio_data, d.audio_mime_type
     FROM dictation_audio a
     JOIN offline_dictations d ON d.id = a.dictation_id
     WHERE a.dictation_id = ?`,
    [id]
  );
  return rows[0] || null;
}

async function _completeDictation(
  db: mysql.Pool, id: number,
  results: {
    rawTranscript?: string; segments?: any[]; transcript?: string;
    methodik?: string; befund?: string; beurteilung?: string;
    correctedText?: string; changeScore?: number;
  }
): Promise<void> {
  const segmentsJson = results.segments ? JSON.stringify(results.segments) : null;
  console.log(`[DB] completeDictation: id=${id}, segments=${results.segments?.length || 0} items`);

  // Status-Guard: nur aktualisieren, wenn das Diktat noch auf 'processing' steht.
  // Verhindert, dass ein verspäteter Abschluss einen Watchdog-Fehler überschreibt.
  const [result] = await db.execute(
    `UPDATE offline_dictations 
     SET status = 'completed', raw_transcript = ?, transcript = ?,
         methodik = ?, befund = ?, beurteilung = ?,
         corrected_text = ?, change_score = ?, completed_at = NOW()
     WHERE id = ? AND status = 'processing'`,
    [
      results.rawTranscript || null, results.transcript || null,
      results.methodik || null, results.befund || null, results.beurteilung || null,
      results.correctedText || null, results.changeScore ?? null, id,
    ]
  );

  const affected = (result as any).affectedRows ?? 0;
  if (affected === 0) {
    console.warn(`[DB] completeDictation: id=${id} ist nicht mehr auf 'processing' — Abschluss übersprungen`);
    return;
  }

  // Save segments into separate table
  if (segmentsJson) {
    await db.execute(
      `INSERT INTO dictation_segments (dictation_id, segments) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE segments = VALUES(segments)`,
      [id, segmentsJson]
    );
  }
}

/**
 * Beansprucht ein wartendes Diktat für die Verarbeitung – atomar und nur,
 * wenn es tatsächlich noch auf 'pending' steht. Rückgabe `false` bedeutet:
 * Ein anderer Worker (ggf. anderer Prozess) hat es bereits übernommen.
 */
async function _markProcessing(db: mysql.Pool, id: number): Promise<boolean> {
  const [result] = await db.execute(
    `UPDATE offline_dictations
        SET status = 'processing', processing_started_at = NOW()
      WHERE id = ? AND status = 'pending'`,
    [id]
  );
  return ((result as any).affectedRows ?? 0) > 0;
}

async function _markError(db: mysql.Pool, id: number, errorMessage: string): Promise<void> {
  await db.execute(
    `UPDATE offline_dictations SET status = 'error', error_message = ?, completed_at = NOW() WHERE id = ?`,
    [errorMessage, id]
  );
}

/**
 * Setzt ein Diktat auf 'error', NUR wenn es noch auf 'processing' steht.
 * Idempotent und sicher für den `finally`-Block in `processDictation`:
 * wenn der Abschluss bereits erfolgreich war (Status 'completed'), bleibt
 * er erhalten. Verhindert, dass ein Diktat nach einem Watchdog-Timeout
 * oder einem verspäteten Fehler fälschlich auf 'error' landet.
 */
async function _markErrorIfProcessing(db: mysql.Pool, id: number, errorMessage: string): Promise<boolean> {
  const truncated = String(errorMessage ?? '').slice(0, 4000);
  const [result] = await db.execute(
    `UPDATE offline_dictations
        SET status = 'error', error_message = ?, completed_at = NOW()
      WHERE id = ? AND status = 'processing'`,
    [truncated, id]
  );
  return ((result as any).affectedRows ?? 0) > 0;
}

/**
 * Räumt verwaiste 'processing'-Zeilen auf. Nach einem Server-Neustart oder
 * harten Absturz bleibt ein Diktat sonst dauerhaft auf „in Bearbeitung“
 * stehen, obwohl niemand mehr daran arbeitet. Es wird auf 'error' gesetzt,
 * damit es in der Warteschlange sichtbar ist und per Retry erneut gestartet
 * werden kann.
 *
 * Eine laufende Verarbeitung (Parallelität ist standardmäßig auf 1 begrenzt)
 * dauert nie annähernd so lange wie das Intervall, daher ist die Heuristik
 * sicher.
 */
async function _resetStaleProcessingDictations(
  db: mysql.Pool, staleAfterMinutes = 60
): Promise<number> {
  const minutes = Math.max(10, Math.floor(staleAfterMinutes) || 60);
  const [result] = await db.execute(
    `UPDATE offline_dictations
     SET status = 'error',
         error_message = 'Verarbeitung wurde unterbrochen (z. B. Server-Neustart). Bitte erneut versuchen.',
         completed_at = NOW()
     WHERE status = 'processing'
       AND COALESCE(processing_started_at, created_at) < DATE_SUB(NOW(), INTERVAL ${minutes} MINUTE)`
  );
  return (result as any).affectedRows ?? 0;
}

async function _deleteAudioData(db: mysql.Pool, id: number): Promise<void> {
  await db.execute(`DELETE FROM dictation_audio WHERE dictation_id = ?`, [id]);
}

async function _updateCorrectedText(db: mysql.Pool, id: number, correctedText: string, changeScore?: number): Promise<void> {
  await db.execute(
    `UPDATE offline_dictations SET corrected_text = ?, change_score = ? WHERE id = ?`,
    [correctedText, changeScore ?? null, id]
  );
}

// ── Bearbeitungssperre (Claim / Heartbeat / Release) ──
//
// editing_by + editing_at markieren, wer ein Diktat gerade korrigiert.
// Ein Claim ist gültig, solange editing_at innerhalb des Timeouts liegt.
// Verwaiste Claims (Timeout abgelaufen) können übernommen werden.

export interface EditingLockState {
  lockedBy: string | null;
  editingAt: Date | null;
  isLocked: boolean;
  isStale: boolean;
}

async function _getEditingLockState(db: mysql.Pool, id: number): Promise<EditingLockState | null> {
  const [rows] = await db.execute<any[]>(
    `SELECT editing_by, editing_at,
            editing_at IS NOT NULL AND editing_at > DATE_SUB(NOW(), INTERVAL ? SECOND) AS fresh
     FROM offline_dictations WHERE id = ?`,
    [EDITING_LOCK_TIMEOUT_SECONDS, id]
  );
  const row = rows[0];
  if (!row) return null;
  const lockedBy = row.editing_by ?? null;
  const isStale = !!lockedBy && !Number(row.fresh);
  const isLocked = !!lockedBy && !!Number(row.fresh);
  return { lockedBy, editingAt: row.editing_at ?? null, isLocked, isStale };
}

/**
 * Versucht, die Bearbeitungssperre zu setzen.
 * - 'claimed': erfolgreich gesetzt/gehalten (inkl. Heartbeat des eigenen Claims)
 * - 'locked': von einem anderen User aktiv gesperrt
 * - 'not_found': Diktat existiert nicht
 */
async function _claimEditing(
  db: mysql.Pool, id: number, username: string
): Promise<{ result: 'claimed' | 'locked' | 'not_found'; lockedBy: string | null }> {
  // Atomar setzen, wenn noch kein gültiger Claim eines anderen Users existiert.
  const [res] = await db.execute(
    `UPDATE offline_dictations
     SET editing_by = ?, editing_at = NOW()
     WHERE id = ?
       AND (
         editing_by IS NULL
         OR editing_by = ?
         OR editing_at IS NULL
         OR editing_at <= DATE_SUB(NOW(), INTERVAL ? SECOND)
       )`,
    [username, id, username, EDITING_LOCK_TIMEOUT_SECONDS]
  );
  if ((res as any).affectedRows > 0) return { result: 'claimed', lockedBy: username };

  const state = await _getEditingLockState(db, id);
  if (!state) return { result: 'not_found', lockedBy: null };
  return { result: 'locked', lockedBy: state.lockedBy };
}

/**
 * Erneuert einen bestehenden Claim (Heartbeat). Schlägt fehl, wenn der Claim
 * nicht (mehr) dem User gehört.
 */
async function _heartbeatEditing(
  db: mysql.Pool, id: number, username: string
): Promise<{ result: 'ok' | 'lost' | 'not_found'; lockedBy: string | null }> {
  const [res] = await db.execute(
    `UPDATE offline_dictations SET editing_at = NOW()
     WHERE id = ? AND editing_by = ?
       AND editing_at > DATE_SUB(NOW(), INTERVAL ? SECOND)`,
    [id, username, EDITING_LOCK_TIMEOUT_SECONDS]
  );
  if ((res as any).affectedRows > 0) return { result: 'ok', lockedBy: username };

  const state = await _getEditingLockState(db, id);
  if (!state) return { result: 'not_found', lockedBy: null };
  return { result: 'lost', lockedBy: state.lockedBy };
}

/**
 * Gibt die Bearbeitungssperre frei. Nur der Inhaber (oder force=true, z.B.
 * Secretariat) kann aufheben.
 */
async function _releaseEditing(
  db: mysql.Pool, id: number, username: string, force = false
): Promise<void> {
  if (force) {
    await db.execute(
      `UPDATE offline_dictations SET editing_by = NULL, editing_at = NULL WHERE id = ?`, [id]
    );
  } else {
    await db.execute(
      `UPDATE offline_dictations SET editing_by = NULL, editing_at = NULL WHERE id = ? AND editing_by = ?`,
      [id, username]
    );
  }
}

async function _deleteDictation(db: mysql.Pool, id: number): Promise<void> {
  await db.execute(`DELETE FROM offline_dictations WHERE id = ?`, [id]);
}

async function _getQueueStats(db: mysql.Pool, username?: string) {
  // Ohne username: globale Zählung (Schreibbüro/Admin). Mit username: nur
  // die Diktate dieses Nutzers – damit das Seitenmenü-Badge dieselbe
  // Reichweite zeigt wie die Warteschlange auf /offline.
  const conditions = ['(archived IS NULL OR archived = FALSE)'];
  const params: Array<string | number> = [];
  if (username) {
    conditions.push('username = ?');
    params.push(username);
  }
  const [rows] = await db.execute<any[]>(
    `SELECT status, COUNT(*) as count FROM offline_dictations
     WHERE ${conditions.join(' AND ')} GROUP BY status`,
    params
  );
  const stats = { pending: 0, processing: 0, completed: 0, error: 0 };
  for (const row of rows) stats[row.status as DictationStatus] = row.count;
  return stats;
}

async function _retryDictation(db: mysql.Pool, id: number): Promise<void> {
  await db.execute(
    `UPDATE offline_dictations 
     SET status = 'pending', error_message = NULL, processing_started_at = NULL, completed_at = NULL
     WHERE id = ? AND status = 'error'`, [id]
  );
}

async function _resetDictationForRetranscribe(db: mysql.Pool, id: number): Promise<void> {
  await db.execute(
    `UPDATE offline_dictations 
     SET status = 'pending',
         raw_transcript = NULL,
         transcript = NULL,
         methodik = NULL,
         befund = NULL,
         beurteilung = NULL,
         corrected_text = NULL,
         change_score = NULL,
         error_message = NULL,
         processing_started_at = NULL,
         completed_at = NULL
     WHERE id = ?`, [id]
  );
  // Delete segments
  await db.execute(`DELETE FROM dictation_segments WHERE dictation_id = ?`, [id]);
}

async function _updateAudioData(db: mysql.Pool, id: number, audioData: Buffer, mimeType: string): Promise<void> {
  await db.execute(
    `INSERT INTO dictation_audio (dictation_id, audio_data) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE audio_data = VALUES(audio_data)`,
    [id, audioData]
  );
  await db.execute(`UPDATE offline_dictations SET audio_mime_type = ? WHERE id = ?`, [mimeType, id]);
}

async function _archiveDictation(db: mysql.Pool, id: number, archivedBy: string): Promise<void> {
  await db.execute(
    `UPDATE offline_dictations SET archived = TRUE, archived_at = NOW(), archived_by = ? WHERE id = ?`,
    [archivedBy, id]
  );
}

// Archiviert fertige Diktate automatisch, deren Abschluss (completed_at, sonst
// created_at) länger als `days` Tage zurückliegt. "manually_edited" ist egal –
// angefasste und unbearbeitete Diktate wandern gleichermaßen ins Archiv.
async function _autoArchiveOldDictations(db: mysql.Pool, days: number): Promise<number> {
  if (!days || days <= 0) return 0;
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const [result] = await db.execute(
    `UPDATE offline_dictations
     SET archived = TRUE, archived_at = NOW(), archived_by = 'auto', auto_archived = TRUE
     WHERE (archived IS NULL OR archived = FALSE)
       AND status = 'completed'
       AND COALESCE(completed_at, created_at) < ?`,
    [cutoff]
  );
  return (result as any).affectedRows ?? 0;
}

// Markiert ein Diktat als manuell bearbeitet (wird beim Speichern von Hand gesetzt).
async function _markManuallyEdited(db: mysql.Pool, id: number): Promise<void> {
  await db.execute(
    `UPDATE offline_dictations SET manually_edited = TRUE WHERE id = ? AND (manually_edited IS NULL OR manually_edited = FALSE)`,
    [id]
  );
}

// ============================================================
// Schreibbüro-Benachrichtigungen
// ============================================================

export interface SchreibbueroNotification {
  id: number;
  dictation_id: number;
  order_number?: string;
  patient_name?: string;
  archived_by: string;
  created_at: Date;
}

// Legt eine Benachrichtigung für das Schreibbüro an, wenn ein Diktat manuell
// archiviert wurde. Auftragsnr. und Patient werden als Snapshot gespeichert,
// damit die Info auch nach Änderungen am Diktat lesbar bleibt.
async function _createSchreibbueroNotification(
  db: mysql.Pool, dictationId: number, archivedBy: string
): Promise<void> {
  const [rows] = await db.execute<any[]>(
    `SELECT order_number, patient_name FROM offline_dictations WHERE id = ?`,
    [dictationId]
  );
  const d = rows[0];
  if (!d) return;
  await db.execute(
    `INSERT INTO schreibbuero_notifications (dictation_id, order_number, patient_name, archived_by)
     VALUES (?, ?, ?, ?)`,
    [dictationId, d.order_number || null, d.patient_name || null, archivedBy]
  );
}

async function _getSchreibbueroNotifications(db: mysql.Pool): Promise<SchreibbueroNotification[]> {
  const [rows] = await db.execute(
    `SELECT id, dictation_id, order_number, patient_name, archived_by, created_at
     FROM schreibbuero_notifications ORDER BY created_at DESC LIMIT 200`
  );
  return rows as SchreibbueroNotification[];
}

async function _deleteSchreibbueroNotification(db: mysql.Pool, id: number): Promise<void> {
  await db.execute(`DELETE FROM schreibbuero_notifications WHERE id = ?`, [id]);
}

async function _unarchiveDictation(db: mysql.Pool, id: number): Promise<void> {
  await db.execute(
    `UPDATE offline_dictations SET archived = FALSE, archived_at = NULL, archived_by = NULL WHERE id = ?`, [id]
  );
}

async function _getArchivedDictations(
  db: mysql.Pool,
  filters?: { username?: string; archivedBy?: string; patientName?: string; fromDate?: string; toDate?: string; }
): Promise<DictationSummary[]> {
  const conditions: string[] = ['archived = TRUE'];
  const params: any[] = [];
  if (filters?.username) { conditions.push('username = ?'); params.push(filters.username); }
  if (filters?.archivedBy) { conditions.push('archived_by = ?'); params.push(filters.archivedBy); }
  if (filters?.patientName) { conditions.push('patient_name LIKE ?'); params.push(`%${filters.patientName}%`); }
  if (filters?.fromDate) { conditions.push('created_at >= ?'); params.push(filters.fromDate); }
  if (filters?.toDate) { conditions.push('created_at <= ?'); params.push(filters.toDate); }

  const [rows] = await db.execute(
    `SELECT ${SUMMARY_COLUMNS} FROM offline_dictations WHERE ${conditions.join(' AND ')} ORDER BY archived_at DESC`,
    params
  );
  return rows as DictationSummary[];
}

// ============================================================
// Public API – Default pool
// ============================================================

export async function initOfflineDictationTable(): Promise<void> {
  return _initTables(await getPool(), 'default');
}

export async function createOfflineDictation(data: Parameters<typeof _createDictation>[1]): Promise<number> {
  return _createDictation(await getPool(), data);
}

export async function getUserDictations(username: string, includeArchived = false, fromDate?: string, toDate?: string): Promise<DictationSummary[]> {
  return _getUserDictations(await getPool(), username, includeArchived, fromDate, toDate);
}

export async function getAllDictations(statusFilter?: DictationStatus, userFilter?: string, includeArchived = false, fromDate?: string, toDate?: string): Promise<DictationSummary[]> {
  return _getAllDictations(await getPool(), statusFilter, userFilter, includeArchived, fromDate, toDate);
}

export async function getDictationUsers(): Promise<string[]> {
  return _getDictationUsers(await getPool());
}

export async function getPendingDictations(limit = 10): Promise<DictationSummary[]> {
  return _getPendingDictations(await getPool(), limit);
}

export async function getDictationById(id: number, includeAudio = false): Promise<OfflineDictation | null> {
  const pool = await getPool();
  const dictation = await _getDictationById(pool, id);
  if (!dictation || !includeAudio) return dictation;
  const audio = await _getAudioData(pool, id);
  if (audio) dictation.audio_data = audio.audio_data;
  return dictation;
}

export async function getAudioData(id: number) {
  return _getAudioData(await getPool(), id);
}

export async function completeDictation(id: number, results: Parameters<typeof _completeDictation>[2]): Promise<void> {
  return _completeDictation(await getPool(), id, results);
}

export async function markDictationProcessing(id: number): Promise<boolean> {
  return _markProcessing(await getPool(), id);
}

export async function markDictationError(id: number, msg: string): Promise<void> {
  return _markError(await getPool(), id, msg);
}

export async function deleteAudioData(id: number): Promise<void> {
  return _deleteAudioData(await getPool(), id);
}

export async function updateCorrectedText(id: number, text: string, score?: number): Promise<void> {
  return _updateCorrectedText(await getPool(), id, text, score);
}

export async function deleteDictation(id: number): Promise<void> {
  return _deleteDictation(await getPool(), id);
}

export async function getQueueStats(username?: string) {
  return _getQueueStats(await getPool(), username);
}

export async function retryDictation(id: number): Promise<void> {
  return _retryDictation(await getPool(), id);
}

export async function resetDictationForRetranscribe(id: number): Promise<void> {
  return _resetDictationForRetranscribe(await getPool(), id);
}

export async function updateAudioData(id: number, data: Buffer, mime: string): Promise<void> {
  return _updateAudioData(await getPool(), id, data, mime);
}

export async function archiveDictation(id: number, by: string): Promise<void> {
  return _archiveDictation(await getPool(), id, by);
}

export async function autoArchiveOldDictations(days: number): Promise<number> {
  return _autoArchiveOldDictations(await getPool(), days);
}

export async function markDictationManuallyEdited(id: number): Promise<void> {
  return _markManuallyEdited(await getPool(), id);
}

export async function createSchreibbueroNotification(dictationId: number, archivedBy: string): Promise<void> {
  return _createSchreibbueroNotification(await getPool(), dictationId, archivedBy);
}

export async function getSchreibbueroNotifications(): Promise<SchreibbueroNotification[]> {
  return _getSchreibbueroNotifications(await getPool());
}

export async function deleteSchreibbueroNotification(id: number): Promise<void> {
  return _deleteSchreibbueroNotification(await getPool(), id);
}

export async function unarchiveDictation(id: number): Promise<void> {
  return _unarchiveDictation(await getPool(), id);
}

export async function getArchivedDictations(filters?: Parameters<typeof _getArchivedDictations>[1]): Promise<DictationSummary[]> {
  return _getArchivedDictations(await getPool(), filters);
}

// ============================================================
// Public API – Request-based (dynamic pool via DB-Token)
// ============================================================

export async function initOfflineDictationTableWithRequest(req: NextRequest): Promise<void> {
  return _initTables(await getPoolForRequest(req), poolKeyFromRequest(req));
}

export async function createOfflineDictationWithRequest(req: NextRequest, data: Parameters<typeof _createDictation>[1]): Promise<number> {
  return _createDictation(await getPoolForRequest(req), data);
}

export async function findDictationByOrderNumberWithRequest(
  req: NextRequest, orderNumber: string
): Promise<{ id: number; status: DictationStatus; archived: boolean } | null> {
  return _findDictationByOrderNumber(await getPoolForRequest(req), orderNumber);
}

/** Alle Auftragsnummern mit mehreren Diktaten, inklusive Keeper-Markierung. */
export async function findDuplicateDictationsWithRequest(
  req: NextRequest, username?: string
): Promise<DuplicateGroup<DictationSummary>[]> {
  return _findDuplicateDictations(await getPoolForRequest(req), username);
}

/** Löscht ausgewählte Duplikate (Keeper bleiben geschützt). */
export async function deleteDuplicateDictationsWithRequest(
  req: NextRequest, ids: readonly number[], username?: string
): Promise<DeletableSelection> {
  return _deleteDuplicateDictations(await getPoolForRequest(req), ids, username);
}

/** Löscht alle Duplikate in einem Durchgang (Keeper bleiben geschützt). */
export async function deleteAllDuplicateDictationsWithRequest(
  req: NextRequest, username?: string
): Promise<DeletableSelection> {
  return _deleteAllDuplicateDictations(await getPoolForRequest(req), username);
}

export async function getEditingLockStateWithRequest(
  req: NextRequest, id: number
): Promise<EditingLockState | null> {
  return _getEditingLockState(await getPoolForRequest(req), id);
}

export async function claimEditingWithRequest(
  req: NextRequest, id: number, username: string
): Promise<{ result: 'claimed' | 'locked' | 'not_found'; lockedBy: string | null }> {
  return _claimEditing(await getPoolForRequest(req), id, username);
}

export async function heartbeatEditingWithRequest(
  req: NextRequest, id: number, username: string
): Promise<{ result: 'ok' | 'lost' | 'not_found'; lockedBy: string | null }> {
  return _heartbeatEditing(await getPoolForRequest(req), id, username);
}

export async function releaseEditingWithRequest(
  req: NextRequest, id: number, username: string, force = false
): Promise<void> {
  return _releaseEditing(await getPoolForRequest(req), id, username, force);
}

export async function getUserDictationsWithRequest(req: NextRequest, username: string, includeArchived = false, fromDate?: string, toDate?: string): Promise<DictationSummary[]> {
  return _getUserDictations(await getPoolForRequest(req), username, includeArchived, fromDate, toDate);
}

export async function getAllDictationsWithRequest(req: NextRequest, statusFilter?: DictationStatus, userFilter?: string, includeArchived = false, fromDate?: string, toDate?: string): Promise<DictationSummary[]> {
  return _getAllDictations(await getPoolForRequest(req), statusFilter, userFilter, includeArchived, fromDate, toDate);
}

export async function getDictationUsersWithRequest(req: NextRequest): Promise<string[]> {
  return _getDictationUsers(await getPoolForRequest(req));
}

export async function getPendingDictationsWithRequest(req: NextRequest, limit = 10): Promise<DictationSummary[]> {
  return _getPendingDictations(await getPoolForRequest(req), limit);
}

export async function getDictationByIdWithRequest(req: NextRequest, id: number, includeAudio = false): Promise<OfflineDictation | null> {
  const pool = await getPoolForRequest(req);
  const dictation = await _getDictationById(pool, id);
  if (!dictation || !includeAudio) return dictation;
  const audio = await _getAudioData(pool, id);
  if (audio) dictation.audio_data = audio.audio_data;
  return dictation;
}

export async function getAudioDataWithRequest(req: NextRequest, id: number) {
  return _getAudioData(await getPoolForRequest(req), id);
}

export async function completeDictationWithRequest(req: NextRequest, id: number, results: Parameters<typeof _completeDictation>[2]): Promise<void> {
  return _completeDictation(await getPoolForRequest(req), id, results);
}

export async function markDictationProcessingWithRequest(req: NextRequest, id: number): Promise<boolean> {
  return _markProcessing(await getPoolForRequest(req), id);
}

export async function markDictationErrorWithRequest(req: NextRequest, id: number, msg: string): Promise<void> {
  return _markError(await getPoolForRequest(req), id, msg);
}

/**
 * Setzt ein Diktat auf 'error', NUR wenn es noch auf 'processing' steht.
 * Idempotent und sicher für den `finally`-Block in `processDictation`.
 */
export async function markDictationErrorIfProcessingWithRequest(req: NextRequest, id: number, msg: string): Promise<boolean> {
  return _markErrorIfProcessing(await getPoolForRequest(req), id, msg);
}

/** Verwaiste 'processing'-Zeilen (abgebrochene Verarbeitung) auf 'error' setzen. */
export async function resetStaleProcessingDictationsWithRequest(
  req: NextRequest, staleAfterMinutes = 60
): Promise<number> {
  return _resetStaleProcessingDictations(await getPoolForRequest(req), staleAfterMinutes);
}

export async function deleteAudioDataWithRequest(req: NextRequest, id: number): Promise<void> {
  return _deleteAudioData(await getPoolForRequest(req), id);
}

export async function updateCorrectedTextWithRequest(req: NextRequest, id: number, text: string, score?: number): Promise<void> {
  return _updateCorrectedText(await getPoolForRequest(req), id, text, score);
}

export async function deleteDictationWithRequest(req: NextRequest, id: number): Promise<void> {
  return _deleteDictation(await getPoolForRequest(req), id);
}

export async function getQueueStatsWithRequest(req: NextRequest, username?: string) {
  return _getQueueStats(await getPoolForRequest(req), username);
}

export async function retryDictationWithRequest(req: NextRequest, id: number): Promise<void> {
  return _retryDictation(await getPoolForRequest(req), id);
}

export async function resetDictationForRetranscribeWithRequest(req: NextRequest, id: number): Promise<void> {
  return _resetDictationForRetranscribe(await getPoolForRequest(req), id);
}

export async function updateAudioDataWithRequest(req: NextRequest, id: number, data: Buffer, mime: string): Promise<void> {
  return _updateAudioData(await getPoolForRequest(req), id, data, mime);
}

export async function archiveDictationWithRequest(req: NextRequest, id: number, by: string): Promise<void> {
  return _archiveDictation(await getPoolForRequest(req), id, by);
}

export async function autoArchiveOldDictationsWithRequest(req: NextRequest, days: number): Promise<number> {
  return _autoArchiveOldDictations(await getPoolForRequest(req), days);
}

export async function markDictationManuallyEditedWithRequest(req: NextRequest, id: number): Promise<void> {
  return _markManuallyEdited(await getPoolForRequest(req), id);
}

export async function createSchreibbueroNotificationWithRequest(req: NextRequest, dictationId: number, archivedBy: string): Promise<void> {
  return _createSchreibbueroNotification(await getPoolForRequest(req), dictationId, archivedBy);
}

export async function getSchreibbueroNotificationsWithRequest(req: NextRequest): Promise<SchreibbueroNotification[]> {
  return _getSchreibbueroNotifications(await getPoolForRequest(req));
}

export async function deleteSchreibbueroNotificationWithRequest(req: NextRequest, id: number): Promise<void> {
  return _deleteSchreibbueroNotification(await getPoolForRequest(req), id);
}

export async function unarchiveDictationWithRequest(req: NextRequest, id: number): Promise<void> {
  return _unarchiveDictation(await getPoolForRequest(req), id);
}

export async function getArchivedDictationsWithRequest(req: NextRequest, filters?: Parameters<typeof _getArchivedDictations>[1]): Promise<DictationSummary[]> {
  return _getArchivedDictations(await getPoolForRequest(req), filters);
}
