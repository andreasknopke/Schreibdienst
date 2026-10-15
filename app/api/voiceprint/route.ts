import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserWithRequest } from '@/lib/usersDb';
import { parseBasicAuth } from '@/lib/apiHelpers';
import {
  getVoiceprintForUser,
  saveVoiceprintForUser,
  VOICEPRINT_DIM,
  type VoiceprintRecord,
} from '@/lib/voiceprint';

/**
 * Eigene Route statt Anbau an /api/users/settings:
 * Das Stimmprofil ist ein eigener, loeschbarer Datensatz mit anderen
 * Validierungsregeln (256-stufiger Vektor) und einem expliziten Loeschpfad.
 * In den allgemeinen Settings-PATCH gehoert das nicht hinein, weil dort eine
 * unbekannte Eigenschaft still verworfen wuerde.
 */

async function authenticateRequest(
  request: NextRequest
): Promise<{ valid: boolean; username?: string }> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Basic ')) return { valid: false };
  try {
    const parsed = parseBasicAuth(authHeader);
    if (!parsed) return { valid: false };
    const result = await authenticateUserWithRequest(request, parsed.username, parsed.password);
    if (result.success && result.user) return { valid: true, username: result.user.username };
  } catch {
    /* ungueltiger Header */
  }
  return { valid: false };
}

// GET /api/voiceprint – vorhandenes Profil oder leer
export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request);
    if (!auth.valid || !auth.username) {
      return NextResponse.json({ error: 'Nicht authentifiziert' }, { status: 401 });
    }
    const record = await getVoiceprintForUser(request, auth.username);
    if (!record) return NextResponse.json({ hasProfile: false });
    return NextResponse.json({
      hasProfile: true,
      embedding: record.embedding,
      updatedAt: record.updatedAt,
      samplesUsed: record.samplesUsed,
    });
  } catch (error) {
    console.error('[Voiceprint GET] Fehler:', error);
    return NextResponse.json({ error: 'Fehler beim Laden des Stimmprofils' }, { status: 500 });
  }
}

/**
 * PUT /api/voiceprint – Profil anlegen oder ersetzen.
 *
 * body: { embedding: number[], samplesUsed: number }
 * Ein unvollstaendiger Vektor wird abgewiesen, damit kein halbes Profil in der
 * Datei landet und dort spaeter unauffaellig schlechte Ergebnisse liefert.
 */
export async function PUT(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request);
    if (!auth.valid || !auth.username) {
      return NextResponse.json({ error: 'Nicht authentifiziert' }, { status: 401 });
    }
    const body = await request.json().catch(() => null);
    const embedding = (body as { embedding?: unknown })?.embedding;
    const samplesUsed = (body as { samplesUsed?: unknown })?.samplesUsed;
    if (!Array.isArray(embedding) || embedding.length !== VOICEPRINT_DIM) {
      return NextResponse.json(
        { error: `Stimmprofil muss ${VOICEPRINT_DIM} Werte enthalten` },
        { status: 400 }
      );
    }
    if (!embedding.every((v) => typeof v === 'number' && Number.isFinite(v))) {
      return NextResponse.json({ error: 'Stimmprofil enthaelt ungueltige Werte' }, { status: 400 });
    }
    const record: VoiceprintRecord = {
      embedding: embedding as number[],
      samplesUsed: typeof samplesUsed === 'number' ? samplesUsed : 1,
      updatedAt: new Date().toISOString(),
    };
    await saveVoiceprintForUser(request, auth.username, record);
    return NextResponse.json({ success: true, updatedAt: record.updatedAt });
  } catch (error) {
    console.error('[Voiceprint PUT] Fehler:', error);
    return NextResponse.json({ error: 'Fehler beim Speichern des Stimmprofils' }, { status: 500 });
  }
}

// DELETE /api/voiceprint – Profil entfernen
export async function DELETE(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request);
    if (!auth.valid || !auth.username) {
      return NextResponse.json({ error: 'Nicht authentifiziert' }, { status: 401 });
    }
    await saveVoiceprintForUser(request, auth.username, null);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[Voiceprint DELETE] Fehler:', error);
    return NextResponse.json({ error: 'Fehler beim Loeschen des Stimmprofils' }, { status: 500 });
  }
}
