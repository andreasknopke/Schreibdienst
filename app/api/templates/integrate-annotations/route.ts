import { NextRequest, NextResponse } from 'next/server';
import { getRuntimeConfigWithRequest } from '@/lib/configDb';
import { chat, type LLMConfig } from '@/lib/llmClient';
import { getEffectivePrompt } from '@/lib/promptOverrides';
import { OPTIONAL_ANNOTATIONS_PROMPT } from '@/prompts/templates/optional-annotations';
import { parseAdaptResult } from '@/lib/adaptTextGuard';
import { verifyIntegratedAnnotations } from '@/lib/optionalAnnotationGuard';

export const runtime = 'nodejs';

/**
 * Einarbeitung der Klammer-Einschübe optionaler Sätze („(seit 3 Tagen)“).
 *
 * Läuft **nach** dem Einsetzen des Bausteins und arbeitet die Einschübe
 * grammatisch in ihre Sätze ein. Bewusst über den Pfad der freien KI-Anfrage
 * („Abschnitt/Brief bearbeiten…“): Dafür gibt es in den System-Einstellungen unter
 * „Aktionen (KI)“ bereits eine eigene Modell-Auswahl, die hier weiterhilft.
 *
 * **Grundsatz: Im Zweifel nichts ändern.** Der Aufruf verändert einen fertigen
 * Befund — ein Modell, das eine Angabe verliert oder Sätze umschreibt, richtet
 * mehr Schaden an als der sichtbare Klammer-Einschub. Deshalb antwortet die
 * Route bei jedem Problem mit `changed: false` und dem **unveränderten** Text;
 * der Klammer-Einschub bleibt dann stehen (so vorgesehen).
 */

/** Token-Limit nur für lokale Modelle (Cloud-Provider nutzen ihr Default). */
const MAX_TOKENS_LOCAL = 8000;

/**
 * Modell für die Einarbeitung — dieselbe Auswahl wie „Abschnitt/Brief bearbeiten…“
 * (`customActionLlmProvider`), sonst die allgemeine KI-Korrektur-Konfiguration.
 */
async function getLLMConfig(req: NextRequest): Promise<LLMConfig> {
  const runtimeConfig = await getRuntimeConfigWithRequest(req);
  const provider = runtimeConfig.customActionLlmProvider || runtimeConfig.llmProvider;

  if (provider === 'lmstudio') {
    return {
      provider: 'lmstudio',
      baseUrl: process.env.LLM_STUDIO_URL || 'http://localhost:1234',
      apiKey: 'lm-studio',
      model:
        runtimeConfig.lmStudioModelOverride ||
        process.env.LLM_STUDIO_MODEL ||
        'meta-llama-3.1-8b-instruct',
    };
  }

  if (provider === 'mistral') {
    return {
      provider: 'mistral',
      baseUrl: 'https://api.mistral.ai',
      apiKey: process.env.MISTRAL_API_KEY || '',
      model:
        runtimeConfig.customActionMistralModel ||
        runtimeConfig.mistralModel ||
        process.env.MISTRAL_MODEL ||
        'mistral-large-latest',
    };
  }

  return {
    provider: 'openai',
    baseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com',
    apiKey: process.env.OPENAI_API_KEY || '',
    model:
      runtimeConfig.customActionOpenaiModel ||
      runtimeConfig.openaiModel ||
      process.env.OPENAI_MODEL ||
      'gpt-4o-mini',
  };
}

/** Antwort, wenn der Text unverändert bleiben soll. Immer HTTP 200. */
function unchanged(text: string, reason: string) {
  return NextResponse.json({ success: true, text, changed: false, reason });
}

export async function POST(req: NextRequest) {
  const startTime = Date.now();

  try {
    const body = await req.json();
    const { text, annotations, field, username } = body as {
      text?: string;
      annotations?: unknown;
      field?: string;
      username?: string;
    };

    const original = typeof text === 'string' ? text : '';
    const list = Array.isArray(annotations)
      ? annotations.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
      : [];

    if (!original.trim()) {
      return NextResponse.json({ error: 'Text ist erforderlich' }, { status: 400 });
    }
    // Ohne Einschübe gibt es nichts einzuarbeiten — kein Modellaufruf.
    if (list.length === 0) {
      return unchanged(original, 'keine Klammer-Einschübe vorhanden');
    }

    console.log(
      `[Annotations] Einarbeitung für „${field || 'unbekannt'}“, ${list.length} Einschub/Einschübe, ${original.length} Zeichen`,
    );

    const llmConfig = await getLLMConfig(req);
    const systemPrompt = (
      await getEffectivePrompt(req, 'templates/optional-annotations', OPTIONAL_ANNOTATIONS_PROMPT)
    ).text;

    const userMessage = `TEXTBAUSTEIN:
${original.replace(/\*\*/g, '')}

KLAMMER-EINSCHÜBE (nur diese dürfen angefasst werden):
${list.map((annotation) => `- (${annotation})`).join('\n')}

Gib das Ergebnis als JSON zurück:`;

    const result = await chat(
      llmConfig,
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage },
      ],
      {
        temperature: 0.2,
        maxTokens: llmConfig.provider === 'lmstudio' ? MAX_TOKENS_LOCAL : undefined,
        meta: { endpoint: 'templates-integrate-annotations', username },
      },
    );

    if (result.finishReason === 'length') {
      console.warn('[Annotations] Antwort am Token-Limit abgeschnitten – Text bleibt unverändert.');
      return unchanged(original, 'Antwort am Token-Limit abgeschnitten');
    }

    const parsed = parseAdaptResult(result.content);
    if (!parsed || !parsed.adaptedText.trim()) {
      console.warn('[Annotations] Antwort nicht verwertbar – Text bleibt unverändert.');
      return unchanged(original, 'Antwort nicht verwertbar');
    }

    const check = verifyIntegratedAnnotations(original, parsed.adaptedText, list);
    if (!check.ok) {
      console.warn(`[Annotations] Ergebnis verworfen: ${check.reason}`);
      return unchanged(original, check.reason || 'Ergebnis verworfen');
    }

    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`[Annotations] Eingearbeitet in ${duration}s (${parsed.adaptedText.length} Zeichen)`);

    return NextResponse.json({ success: true, text: parsed.adaptedText, changed: true });
  } catch (error: any) {
    // Auch ein Fehler darf den Befund nicht anfassen: Text unverändert zurück.
    console.error('[API/Templates/IntegrateAnnotations] Fehler:', error);
    const body = await req
      .clone()
      .json()
      .catch(() => ({}) as { text?: string });
    return unchanged(
      typeof body?.text === 'string' ? body.text : '',
      error?.message || 'Fehler bei der Einarbeitung',
    );
  }
}
