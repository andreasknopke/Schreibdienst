import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserWithRequest } from '@/lib/usersDb';
import { parseBasicAuth } from '@/lib/apiHelpers';
import {
  getConfusableDictEntries,
  addConfusableDictEntry,
  removeConfusableDictEntry,
  resetConfusableDict,
} from '@/lib/confusableDictionaryDb';
import { parseAlternatives } from '@/lib/confusableDictionary';

// Nur authentifizierte Admins dürfen das Verwechslungs-Wörterbuch bearbeiten.
async function getAuthenticatedAdmin(request: NextRequest): Promise<{ username: string; isAdmin: boolean } | null> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Basic ')) return null;

  try {
    const parsed = parseBasicAuth(authHeader);
    if (!parsed) return null;
    const result = await authenticateUserWithRequest(request, parsed.username, parsed.password);

    if (result.success && result.user) {
      return { username: result.user.username, isAdmin: result.user.isAdmin };
    }
  } catch {
    // Ungültige Auth
  }
  return null;
}

// GET /api/confusable-dictionary — Alle Einträge laden
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedAdmin(request);
    if (!auth) {
      return NextResponse.json({ error: 'Nicht authentifiziert' }, { status: 401 });
    }

    const entries = await getConfusableDictEntries(request);
    return NextResponse.json({ entries });
  } catch (error) {
    console.error('[ConfusableDict API] GET error:', error);
    return NextResponse.json({ error: 'Fehler beim Laden' }, { status: 500 });
  }
}

// POST /api/confusable-dictionary — Eintrag hinzufügen (nur Admin)
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedAdmin(request);
    if (!auth) {
      return NextResponse.json({ error: 'Nicht authentifiziert' }, { status: 401 });
    }
    if (!auth.isAdmin) {
      return NextResponse.json({ error: 'Nur Administratoren können das Verwechslungs-Wörterbuch bearbeiten' }, { status: 403 });
    }

    const body = await request.json();
    const { word } = body;
    const alternatives = parseAlternatives(body.alternatives);

    if (!word || typeof word !== 'string' || !word.trim()) {
      return NextResponse.json({ error: 'Wort muss angegeben werden' }, { status: 400 });
    }
    if (alternatives.length === 0) {
      return NextResponse.json({ error: 'Mindestens eine Alternative angeben' }, { status: 400 });
    }

    const result = await addConfusableDictEntry(request, word.trim(), alternatives);
    if (result.success) {
      return NextResponse.json({ success: true, word: word.trim(), alternatives });
    }
    return NextResponse.json({ error: result.error }, { status: 500 });
  } catch (error) {
    console.error('[ConfusableDict API] POST error:', error);
    return NextResponse.json({ error: 'Fehler beim Hinzufügen' }, { status: 500 });
  }
}

// DELETE /api/confusable-dictionary — Eintrag löschen (nur Admin)
export async function DELETE(request: NextRequest) {
  try {
    const auth = await getAuthenticatedAdmin(request);
    if (!auth) {
      return NextResponse.json({ error: 'Nicht authentifiziert' }, { status: 401 });
    }
    if (!auth.isAdmin) {
      return NextResponse.json({ error: 'Nur Administratoren können das Verwechslungs-Wörterbuch bearbeiten' }, { status: 403 });
    }

    const body = await request.json();
    const { word } = body;
    if (!word) {
      return NextResponse.json({ error: 'Kein Wort angegeben' }, { status: 400 });
    }

    const result = await removeConfusableDictEntry(request, word);
    if (result.success) {
      return NextResponse.json({ success: true });
    }
    return NextResponse.json({ error: result.error }, { status: 500 });
  } catch (error) {
    console.error('[ConfusableDict API] DELETE error:', error);
    return NextResponse.json({ error: 'Fehler beim Löschen' }, { status: 500 });
  }
}

// PATCH /api/confusable-dictionary — Spezialaktionen (z.B. Reset)
export async function PATCH(request: NextRequest) {
  try {
    const auth = await getAuthenticatedAdmin(request);
    if (!auth) {
      return NextResponse.json({ error: 'Nicht authentifiziert' }, { status: 401 });
    }
    if (!auth.isAdmin) {
      return NextResponse.json({ error: 'Nur Administratoren' }, { status: 403 });
    }

    const body = await request.json();
    if (body.action === 'reset') {
      const result = await resetConfusableDict(request);
      if (result.success) {
        return NextResponse.json({ success: true, count: result.count, message: 'Verwechslungs-Wörterbuch zurückgesetzt' });
      }
      return NextResponse.json({ error: result.error }, { status: 500 });
    }

    return NextResponse.json({ error: 'Unbekannte Aktion' }, { status: 400 });
  } catch (error) {
    console.error('[ConfusableDict API] PATCH error:', error);
    return NextResponse.json({ error: 'Fehler' }, { status: 500 });
  }
}
