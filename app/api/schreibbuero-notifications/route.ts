import { NextRequest, NextResponse } from 'next/server';
import {
  getSchreibbueroNotificationsWithRequest,
  deleteSchreibbueroNotificationWithRequest,
  initOfflineDictationTableWithRequest,
} from '@/lib/offlineDictationDb';
import { isSchreibbueroUserWithRequest } from '@/lib/usersDb';

export const runtime = 'nodejs';

// GET: Liste offener Schreibbüro-Benachrichtigungen (nur Schreibbüro-Nutzer)
export async function GET(req: NextRequest) {
  try {
    await initOfflineDictationTableWithRequest(req);

    const { searchParams } = new URL(req.url);
    const username = searchParams.get('username') || '';

    if (!(await isSchreibbueroUserWithRequest(req, username))) {
      return NextResponse.json({ error: 'Keine Berechtigung' }, { status: 403 });
    }

    const notifications = await getSchreibbueroNotificationsWithRequest(req);
    return NextResponse.json({ notifications });
  } catch (error: any) {
    console.error('[Schreibbuero-Notifications] GET error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// DELETE: Einzelne Benachrichtigung bestätigen (löschen)
export async function DELETE(req: NextRequest) {
  try {
    await initOfflineDictationTableWithRequest(req);

    const { searchParams } = new URL(req.url);
    const username = searchParams.get('username') || '';
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'id is required' }, { status: 400 });
    }

    if (!(await isSchreibbueroUserWithRequest(req, username))) {
      return NextResponse.json({ error: 'Keine Berechtigung' }, { status: 403 });
    }

    await deleteSchreibbueroNotificationWithRequest(req, parseInt(id));
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('[Schreibbuero-Notifications] DELETE error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
