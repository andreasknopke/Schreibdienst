import { NextRequest, NextResponse } from 'next/server';
import {
  initOfflineDictationTableWithRequest,
  findDuplicateDictationsWithRequest,
  deleteDuplicateDictationsWithRequest,
  deleteAllDuplicateDictationsWithRequest,
} from '@/lib/offlineDictationDb';
import { summarizeDuplicateGroups } from '@/lib/duplicateDictations';

export const runtime = 'nodejs';

/**
 * Optionaler Benutzer-Filter: Normale Benutzer übergeben `?username=…` und
 * sehen nur die Duplikate ihrer eigenen Diktate. Ohne Filter (Sekretariat)
 * werden alle Duplikate geliefert.
 */
function readUsername(req: NextRequest): string | undefined {
  const username = req.nextUrl.searchParams.get('username')?.trim();
  return username || undefined;
}

/**
 * GET /api/offline-dictations/duplicates
 *
 * Liefert alle Auftragsnummern, die mehrfach in der Datenbank stehen – jeweils
 * gruppiert mit markiertem Keeper (dem Datensatz, der behalten wird) und den
 * übrigen Duplikaten.
 */
export async function GET(req: NextRequest) {
  try {
    await initOfflineDictationTableWithRequest(req);
    const groups = await findDuplicateDictationsWithRequest(req, readUsername(req));
    return NextResponse.json({
      ...summarizeDuplicateGroups(groups),
      groups,
    });
  } catch (error: any) {
    console.error('[Duplicates] GET error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

/**
 * POST /api/offline-dictations/duplicates
 *
 * Body:
 * - `{ ids: number[] }`   → löscht genau diese Duplikate (Keeper geschützt)
 * - `{ deleteAll: true }` → löscht alle Duplikate (Keeper geschützt)
 *
 * Die Prüfung, ob eine ID tatsächlich löschbar ist, erfolgt serverseitig.
 */
export async function POST(req: NextRequest) {
  try {
    await initOfflineDictationTableWithRequest(req);

    let body: any = null;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Ungültiger JSON-Body' }, { status: 400 });
    }

    if (body?.deleteAll === true) {
      const result = await deleteAllDuplicateDictationsWithRequest(req, readUsername(req));
      console.log(`[Duplicates] Deleted ${result.deletable.length} duplicate(s) (deleteAll)`);
      return NextResponse.json({
        ...result,
        deletedCount: result.deletable.length,
        message: `${result.deletable.length} Duplikat(e) gelöscht.`,
      });
    }

    const rawIds = Array.isArray(body?.ids) ? body.ids : null;
    if (!rawIds || rawIds.length === 0) {
      return NextResponse.json(
        { error: 'ids (Array) oder deleteAll=true erforderlich' },
        { status: 400 }
      );
    }

    const ids = rawIds
      .map((value: unknown) => Number(value))
      .filter((id: number) => Number.isInteger(id) && id > 0);

    if (ids.length === 0) {
      return NextResponse.json({ error: 'Keine gültigen IDs übergeben' }, { status: 400 });
    }

    const result = await deleteDuplicateDictationsWithRequest(req, ids, readUsername(req));
    console.log(
      `[Duplicates] Deleted ${result.deletable.length} of ${ids.length} requested duplicate(s); ` +
      `skipped keepers: ${result.skippedKeepers.length}, unknown: ${result.unknown.length}`
    );

    return NextResponse.json({
      ...result,
      deletedCount: result.deletable.length,
      message: `${result.deletable.length} Duplikat(e) gelöscht.`,
    });
  } catch (error: any) {
    console.error('[Duplicates] POST error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
