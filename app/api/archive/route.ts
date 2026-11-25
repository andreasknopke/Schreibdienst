import { NextRequest, NextResponse } from 'next/server';
import {
  archiveDictationWithRequest,
  unarchiveDictationWithRequest,
  getArchivedDictationsWithRequest,
  initOfflineDictationTableWithRequest,
  createSchreibbueroNotificationWithRequest,
} from '@/lib/offlineDictationDb';
import { isSchreibbueroUserWithRequest } from '@/lib/usersDb';

export const runtime = 'nodejs';

// GET: Get archived dictations with optional filters
export async function GET(req: NextRequest) {
  try {
    await initOfflineDictationTableWithRequest(req);
    
    const { searchParams } = new URL(req.url);
    const username = searchParams.get('username') || undefined;
    const archivedBy = searchParams.get('archivedBy') || undefined;
    const patientName = searchParams.get('patientName') || undefined;
    const fromDate = searchParams.get('fromDate') || undefined;
    // "Bis"-Datum (YYYY-MM-DD) bis zum Ende des Tages einschließen
    const toDateRaw = searchParams.get('toDate') || undefined;
    const toDate = toDateRaw && /^\d{4}-\d{2}-\d{2}$/.test(toDateRaw) ? `${toDateRaw} 23:59:59` : toDateRaw;
    
    const dictations = await getArchivedDictationsWithRequest(req, {
      username,
      archivedBy,
      patientName,
      fromDate,
      toDate,
    });
    
    return NextResponse.json({ dictations });
  } catch (error: any) {
    console.error('[Archive] GET error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// POST: Archive a dictation
export async function POST(req: NextRequest) {
  try {
    await initOfflineDictationTableWithRequest(req);
    
    const body = await req.json();
    const { id, archivedBy } = body;
    
    if (!id || !archivedBy) {
      return NextResponse.json(
        { error: 'id and archivedBy are required' },
        { status: 400 }
      );
    }
    
    await archiveDictationWithRequest(req, parseInt(id), archivedBy);

    // Manuelle Archivierung durch einen Nicht-Schreibbüro-Nutzer: Das Schreibbüro
    // muss das Diktat in seiner externen Liste nachpflegen -> Benachrichtigung.
    if (archivedBy.toLowerCase() !== 'auto') {
      try {
        const archiverIsSchreibbuero = await isSchreibbueroUserWithRequest(req, archivedBy);
        if (!archiverIsSchreibbuero) {
          await createSchreibbueroNotificationWithRequest(req, parseInt(id), archivedBy);
        }
      } catch (notifyError: any) {
        console.warn('[Archive] Schreibbüro-Benachrichtigung fehlgeschlagen:', notifyError.message);
      }
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('[Archive] POST error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// DELETE: Unarchive a dictation
export async function DELETE(req: NextRequest) {
  try {
    await initOfflineDictationTableWithRequest(req);
    
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    
    if (!id) {
      return NextResponse.json({ error: 'id is required' }, { status: 400 });
    }
    
    await unarchiveDictationWithRequest(req, parseInt(id));
    
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('[Archive] DELETE error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
