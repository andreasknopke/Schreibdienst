import type { BefundField, EditorBlocksByField } from '@/lib/editorBlocks';
import type { RichTextFormatRange } from '@/lib/richTextFormatting';

/** Textfelder des Live-Diktats (Befund/Aktentext). */
export type LiveDictationTextStateKey = 'transcript' | 'methodik' | 'beurteilung';

/**
 * Zwischenstand des Live-Diktats für die Dauer der laufenden Browser-Sitzung.
 *
 * Wird nur im **Arbeitsspeicher** gehalten:
 * - Ein Wechsel nach `/offline` und zurück baut `app/page.tsx` neu auf und
 *   würde den diktierten Text sonst verlieren.
 * - `localStorage`/`sessionStorage` scheiden bewusst aus, weil dort
 *   Patiententext dauerhaft(er) im Browser läge. Ein Neuladen der Seite
 *   verwirft den Entwurf daher – das ist gewollt.
 */
export interface LiveDictationDraft {
  transcript: string;
  methodik: string;
  beurteilung: string;
  mode: 'arztbrief' | 'befund';
  richTextFormats: Record<LiveDictationTextStateKey, RichTextFormatRange[]>;
  editorBlocksByField: EditorBlocksByField;
  activeBlockId: string | null;
  showMultiBausteinMode: boolean;
  activeField: BefundField;
}

let cachedDraft: { username: string; draft: LiveDictationDraft } | null = null;

function normalizeUsername(username: string | null | undefined): string {
  return (username ?? '').trim().toLowerCase();
}

/**
 * Liefert den gespeicherten Entwurf – aber nur für denselben Benutzer.
 * So kann nach einem Benutzerwechsel im selben Tab kein fremder Text
 * wieder auftauchen.
 */
export function readLiveDictationDraft(username: string | null | undefined): LiveDictationDraft | null {
  if (!cachedDraft) return null;
  if (cachedDraft.username !== normalizeUsername(username)) return null;
  return cachedDraft.draft;
}

/** Hält den aktuellen Stand für die nächste Rückkehr auf `/` fest. */
export function writeLiveDictationDraft(
  username: string | null | undefined,
  draft: LiveDictationDraft,
): void {
  cachedDraft = { username: normalizeUsername(username), draft };
}

/** Verwirft den Entwurf, z. B. beim Abmelden. */
export function clearLiveDictationDraft(): void {
  cachedDraft = null;
}
