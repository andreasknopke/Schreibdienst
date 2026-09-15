import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserWithRequest, changePasswordWithRequest } from '@/lib/usersDb';
import { parseBasicAuth } from '@/lib/apiHelpers';

// POST /api/users/change-password - Eigenes Passwort ändern (Self-Service)
// Der Benutzer authentifiziert sich über Basic Auth (aktuelles Passwort),
// zusätzlich wird das aktuelle Passwort im Body nochmals geprüft.
export async function POST(request: NextRequest) {
  try {
    const parsed = parseBasicAuth(request.headers.get('Authorization'));
    if (!parsed) {
      return NextResponse.json({ error: 'Nicht angemeldet' }, { status: 401 });
    }

    const { currentPassword, newPassword } = await request.json();

    if (!currentPassword || !newPassword) {
      return NextResponse.json({ error: 'Aktuelles und neues Passwort erforderlich' }, { status: 400 });
    }

    // Aktuelles Passwort verifizieren (identifiziert zugleich den Benutzer)
    const auth = await authenticateUserWithRequest(request, parsed.username, currentPassword);
    if (!auth.success) {
      return NextResponse.json({ error: 'Aktuelles Passwort ist falsch' }, { status: 401 });
    }

    const result = await changePasswordWithRequest(request, parsed.username, newPassword);

    if (result.success) {
      return NextResponse.json({ success: true, message: 'Passwort geändert' });
    }

    return NextResponse.json({ success: false, error: result.error }, { status: 400 });
  } catch {
    return NextResponse.json({ success: false, error: 'Ungültige Anfrage' }, { status: 400 });
  }
}
