import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserWithRequest } from '@/lib/usersDb';
import { parseBasicAuth } from '@/lib/apiHelpers';
import {
  createDictionaryGroupWithRequest,
  getUserGroupIds,
  listDictionaryGroupsWithRequest,
  setUserGroupMembershipWithRequest,
} from '@/lib/groupDictionaryDb';

async function authenticate(request: NextRequest) {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Basic ')) return null;

  try {
    const parsed = parseBasicAuth(authHeader);
    if (!parsed) return null;
    const result = await authenticateUserWithRequest(request, parsed.username, parsed.password);
    return result.success && result.user ? result.user : null;
  } catch {
    return null;
  }
}

// GET /api/users/groups - Alle Gruppen plus die eigene Zugehörigkeit
export async function GET(request: NextRequest) {
  try {
    const user = await authenticate(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Nicht authentifiziert' }, { status: 401 });
    }

    const [allGroups, ownGroupIds] = await Promise.all([
      listDictionaryGroupsWithRequest(request),
      getUserGroupIds(request, user.username),
    ]);

    return NextResponse.json({
      success: true,
      groups: allGroups.map((group) => ({ id: group.id, name: group.name })),
      selectedGroupId: ownGroupIds[0] ?? null,
    });
  } catch (error) {
    console.error('[UserGroups GET] Error:', error);
    return NextResponse.json({ success: false, error: 'Fehler beim Laden der Gruppen' }, { status: 500 });
  }
}

// PATCH /api/users/groups - Eigene Gruppen-Zugehörigkeit setzen (jeder Benutzer)
export async function PATCH(request: NextRequest) {
  try {
    const user = await authenticate(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Nicht authentifiziert' }, { status: 401 });
    }

    const body = await request.json();
    const rawGroupId = body?.groupId;
    const groupId = rawGroupId === null || rawGroupId === undefined || rawGroupId === ''
      ? null
      : Number(rawGroupId);

    if (groupId !== null && (!Number.isInteger(groupId) || groupId <= 0)) {
      return NextResponse.json({ success: false, error: 'Ungültige Gruppe' }, { status: 400 });
    }

    if (groupId !== null) {
      const groups = await listDictionaryGroupsWithRequest(request);
      if (!groups.some((group) => group.id === groupId)) {
        return NextResponse.json({ success: false, error: 'Gruppe nicht gefunden' }, { status: 404 });
      }
    }

    const result = await setUserGroupMembershipWithRequest(request, user.username, groupId);
    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error }, { status: 400 });
    }

    return NextResponse.json({ success: true, selectedGroupId: groupId });
  } catch (error) {
    console.error('[UserGroups PATCH] Error:', error);
    return NextResponse.json({ success: false, error: 'Gruppe konnte nicht gespeichert werden' }, { status: 400 });
  }
}

// POST /api/users/groups - Neue Gruppe anlegen (nur Admins)
export async function POST(request: NextRequest) {
  try {
    const user = await authenticate(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Nicht authentifiziert' }, { status: 401 });
    }
    if (!user.isAdmin) {
      return NextResponse.json({ success: false, error: 'Nur Administratoren können Gruppen anlegen' }, { status: 403 });
    }

    const body = await request.json();
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name) {
      return NextResponse.json({ success: false, error: 'Gruppenname erforderlich' }, { status: 400 });
    }

    const result = await createDictionaryGroupWithRequest(
      request,
      name,
      typeof body?.description === 'string' ? body.description : '',
      user.username,
    );

    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error }, { status: 400 });
    }

    return NextResponse.json({ success: true, id: result.id, name });
  } catch (error) {
    console.error('[UserGroups POST] Error:', error);
    return NextResponse.json({ success: false, error: 'Gruppe konnte nicht angelegt werden' }, { status: 400 });
  }
}
