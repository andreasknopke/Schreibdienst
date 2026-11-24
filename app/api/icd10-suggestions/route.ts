import { NextRequest, NextResponse } from 'next/server';
import { chat, resolveConfig } from '@/lib/llmClient';
import { getEffectivePrompt } from '@/lib/promptOverrides';
import { ICD10_SUGGEST_PROMPT } from '@/prompts/icd10/suggest';
import { parseIcd10Suggestions } from '@/lib/icd10Suggestions';

export const runtime = 'nodejs';

/**
 * Kappt sehr lange Dokumente. ICD-Codierung braucht den medizinischen Kern;
 * ein 40-Seiten-Brief würde sonst unnötig Tokens und Zeit kosten.
 */
const MAX_INPUT_CHARS = 12000;

/**
 * POST /api/icd10-suggestions
 *
 * Body: { text: string, username?: string }
 * Antwort: { suggestions: Icd10Suggestion[] }
 *
 * Der LLM-Pfad ist derselbe wie in den übrigen Werkzeugen:
 * `resolveConfig` (Runtime-Config + env) und `chat` aus `lib/llmClient`.
 * Das Parsen liegt in `lib/icd10Suggestions` und ist dort getestet.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const text = typeof body?.text === 'string' ? body.text : '';
    const username = typeof body?.username === 'string' ? body.username : undefined;

    if (!text.trim()) {
      return NextResponse.json({ suggestions: [] });
    }

    const llmConfig = await resolveConfig(req);
    const prompt = (await getEffectivePrompt(req, 'icd10/suggest', ICD10_SUGGEST_PROMPT)).text;
    const input = text.length > MAX_INPUT_CHARS ? text.slice(0, MAX_INPUT_CHARS) : text;

    const { content } = await chat(
      llmConfig,
      [
        { role: 'system', content: prompt },
        // Gleiche Datenklammer wie in `correct` — hält den Text als Daten
        // erkennbar und nicht als Anweisung.
        { role: 'user', content: `DOKUMENTTEXT:\n<<<BEFUND_DATEN>>>${input}<<<ENDE_DATEN>>>` },
      ],
      {
        temperature: 0,
        maxTokens: 1200,
        jsonMode: true,
        timeoutMs: 45000,
        meta: { endpoint: 'icd10-suggestions', username },
      },
    );

    return NextResponse.json({ suggestions: parseIcd10Suggestions(content) });
  } catch (error: any) {
    console.error('[Icd10Suggestions] Error:', error);
    return NextResponse.json(
      { error: error?.message || 'ICD-10-Vorschlaege konnten nicht erzeugt werden' },
      { status: 500 },
    );
  }
}
