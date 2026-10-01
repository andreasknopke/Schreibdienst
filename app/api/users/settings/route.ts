import { NextRequest, NextResponse } from 'next/server';
import { 
  authenticateUserWithRequest,
  getUserSettingsWithRequest,
  updateUserSettingsWithRequest
} from '@/lib/usersDb';
import { parseBasicAuth } from '@/lib/apiHelpers';

// Authenticate request and return username
async function authenticateRequest(request: NextRequest): Promise<{ valid: boolean; username?: string }> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Basic ')) {
    return { valid: false };
  }
  
  try {
    const parsed = parseBasicAuth(authHeader);
    if (!parsed) return { valid: false };
    const result = await authenticateUserWithRequest(request, parsed.username, parsed.password);
    
    if (result.success && result.user) {
      return { valid: true, username: result.user.username };
    }
  } catch {
    // Invalid auth header
  }
  
  return { valid: false };
}

// GET /api/users/settings - Get current user's settings
export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request);
    
    if (!auth.valid || !auth.username) {
      return NextResponse.json({ error: 'Nicht authentifiziert' }, { status: 401 });
    }

    const settings = await getUserSettingsWithRequest(request, auth.username);

    if (!settings) {
      // Return defaults for root user or if not found
      return NextResponse.json({ autoCorrect: true, dictionarySet: 'medical' });
    }

    return NextResponse.json(settings);
  } catch (error) {
    console.error('[Settings GET] Error:', error);
    return NextResponse.json({ error: 'Fehler beim Laden der Einstellungen', autoCorrect: true, dictionarySet: 'medical' }, { status: 500 });
  }
}

// PATCH /api/users/settings - Update current user's settings
export async function PATCH(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request);

    if (!auth.valid || !auth.username) {
      return NextResponse.json({ error: 'Nicht authentifiziert' }, { status: 401 });
    }

    const body = await request.json();
    const { autoCorrect, defaultMode, dictionarySet, disabledFormattings, disabledAbbreviations, customFormattings } = body as {
      autoCorrect?: unknown;
      defaultMode?: unknown;
      dictionarySet?: unknown;
      disabledFormattings?: unknown;
      disabledAbbreviations?: unknown;
      customFormattings?: unknown;
    };
    const hasAutoCorrect = autoCorrect !== undefined;
    const hasDefaultMode = defaultMode !== undefined;
    const hasDictionarySet = dictionarySet !== undefined;
    const hasDisabledFormattings = disabledFormattings !== undefined;
    const hasDisabledAbbreviations = disabledAbbreviations !== undefined;
    const hasCustomFormattings = customFormattings !== undefined;
    const normalizedDefaultMode =
      defaultMode === 'befund' || defaultMode === 'arztbrief'
        ? defaultMode
        : undefined;
    const normalizedDictionarySet =
      dictionarySet === 'alltag' || dictionarySet === 'medical'
        ? dictionarySet
        : undefined;
    const normalizedDisabledFormattings =
      Array.isArray(disabledFormattings) && disabledFormattings.every((v) => typeof v === 'string')
        ? disabledFormattings as string[]
        : undefined;
    const normalizedDisabledAbbreviations =
      Array.isArray(disabledAbbreviations) && disabledAbbreviations.every((v) => typeof v === 'string')
        ? disabledAbbreviations as string[]
        : undefined;
    
    // Validate input
    if (!hasAutoCorrect && !hasDefaultMode && !hasDictionarySet && !hasDisabledFormattings && !hasDisabledAbbreviations && !hasCustomFormattings) {
      return NextResponse.json({ success: false, error: 'Keine Einstellung angegeben' }, { status: 400 });
    }

    if (hasCustomFormattings && (typeof customFormattings !== 'object' || customFormattings === null)) {
      return NextResponse.json({ success: false, error: 'Ungültiges customFormattings' }, { status: 400 });
    }

    if (hasAutoCorrect && typeof autoCorrect !== 'boolean') {
      return NextResponse.json({ success: false, error: 'Ungültige Einstellung' }, { status: 400 });
    }

    if (hasDefaultMode && !normalizedDefaultMode) {
      return NextResponse.json({ success: false, error: 'Ungültiger Standardmodus' }, { status: 400 });
    }

    if (hasDictionarySet && !normalizedDictionarySet) {
      return NextResponse.json({ success: false, error: 'Ungültiges dictionarySet' }, { status: 400 });
    }

    if (hasDisabledFormattings && !normalizedDisabledFormattings) {
      return NextResponse.json({ success: false, error: 'Ungültiges disabledFormattings' }, { status: 400 });
    }

    if (hasDisabledAbbreviations && !normalizedDisabledAbbreviations) {
      return NextResponse.json({ success: false, error: 'Ungültiges disabledAbbreviations' }, { status: 400 });
    }

    const normalizedCustomFormattings: Record<string, { commands?: string; replacement?: string }> | undefined =
      hasCustomFormattings && typeof customFormattings === 'object' && customFormattings !== null
        ? (customFormattings as Record<string, { commands?: string; replacement?: string }>)
        : undefined;

    const result = await updateUserSettingsWithRequest(request, auth.username, {
      autoCorrect: hasAutoCorrect ? (autoCorrect as boolean) : undefined,
      defaultMode: normalizedDefaultMode,
      dictionarySet: normalizedDictionarySet,
      disabledFormattings: normalizedDisabledFormattings,
      disabledAbbreviations: normalizedDisabledAbbreviations,
      customFormattings: normalizedCustomFormattings,
    });
    
    if (result.success) {
      return NextResponse.json({
        success: true,
        ...(hasAutoCorrect ? { autoCorrect } : {}),
        ...(hasDefaultMode ? { defaultMode: normalizedDefaultMode } : {}),
        ...(hasDictionarySet ? { dictionarySet: normalizedDictionarySet } : {}),
        ...(hasDisabledFormattings ? { disabledFormattings: normalizedDisabledFormattings } : {}),
        ...(hasDisabledAbbreviations ? { disabledAbbreviations: normalizedDisabledAbbreviations } : {}),
        ...(hasCustomFormattings ? { customFormattings: normalizedCustomFormattings } : {}),
      });
    }
    
    return NextResponse.json({ success: false, error: result.error }, { status: 400 });
  } catch (error) {
    console.error('[Settings PATCH] Error:', error);
    return NextResponse.json({ success: false, error: 'Fehler beim Speichern der Einstellungen' }, { status: 500 });
  }
}
