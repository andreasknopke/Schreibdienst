import { NextRequest } from 'next/server';
import { getRuntimeConfigWithRequest } from '@/lib/configDb';
import { addLlmPromptLog, updateLlmPromptLog } from '@/lib/llmPromptLog';
import { getEffectivePrompt } from '@/lib/promptOverrides';
import { DOCUMENT_CONTRADICTION_ANALYZE } from '@/prompts/document-contradiction/analyze';
import { DOCUMENT_CONTRADICTION_CHECK } from '@/prompts/document-contradiction/check';
import {
  DOCUMENT_CONTRADICTION_CATEGORIES,
  DOCUMENT_CONTRADICTION_CATEGORY_MAP,
  ContradictionResult,
  detectUnfilledBrackets,
  DocumentContradictionCategoryKey,
} from '@/lib/documentContradiction';

export const runtime = 'nodejs';

type LLMProvider = 'openai' | 'lmstudio' | 'mistral';

/** Wie viele Elemente pro LLM-Call in einer Kategorie geprüft werden. */
const BATCH_SIZE = 4;

function hasUsableApiKey(value: string | undefined): value is string {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized !== '' && normalized !== 'not set' && normalized !== '(not set)' && normalized !== 'undefined' && normalized !== 'null';
}

async function getLLMConfig(req: NextRequest): Promise<{ provider: LLMProvider; baseUrl: string; apiKey: string; model: string }> {
  const runtimeConfig = await getRuntimeConfigWithRequest(req);

  if (runtimeConfig.llmProvider === 'lmstudio') {
    return {
      provider: 'lmstudio',
      baseUrl: process.env.LLM_STUDIO_URL || 'http://localhost:1234',
      apiKey: 'lm-studio',
      model: runtimeConfig.lmStudioModelOverride || process.env.LLM_STUDIO_MODEL || 'meta-llama-3.1-8b-instruct',
    };
  }

  if (runtimeConfig.llmProvider === 'mistral') {
    return {
      provider: 'mistral',
      baseUrl: 'https://api.mistral.ai',
      apiKey: process.env.MISTRAL_API_KEY || '',
      model: runtimeConfig.mistralModel || process.env.MISTRAL_MODEL || 'mistral-large-latest',
    };
  }

  return {
    provider: 'openai',
    baseUrl: 'https://api.openai.com',
    apiKey: process.env.OPENAI_API_KEY || '',
    model: process.env.TEMPLATE_OPENAI_MODEL || runtimeConfig.openaiModel || process.env.OPENAI_MODEL || 'gpt-4o',
  };
}

async function callLLM(
  config: { provider: LLMProvider; baseUrl: string; apiKey: string; model: string },
  systemPrompt: string,
  userMessage: string,
  meta?: { username?: string },
) {
  const logId = addLlmPromptLog('document-contradiction-check', meta?.username || 'unknown', config.provider, config.model, systemPrompt, userMessage);

  try {
    if ((config.provider === 'openai' || config.provider === 'mistral') && !hasUsableApiKey(config.apiKey)) {
      throw new Error('API-Key nicht konfiguriert');
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (config.provider === 'openai' || config.provider === 'mistral') {
      headers.Authorization = `Bearer ${config.apiKey}`;
    }

    const body: Record<string, unknown> = {
      model: config.model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage },
      ],
      temperature: 0.1,
      max_tokens: 1200,
    };

    const startTime = Date.now();
    const endpoint = `${config.baseUrl.replace(/\/+$/, '')}/v1/chat/completions`;
    const response = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body) });
    const elapsed = Date.now() - startTime;

    if (!response.ok) {
      const error = await response.text();
      updateLlmPromptLog(logId, '', elapsed, 'error', `LLM API error: ${response.status} - ${error}`);
      throw new Error(`LLM API error: ${response.status} - ${error}`);
    }

    const data = await response.json();
    const content = data.choices[0]?.message?.content || '';
    updateLlmPromptLog(logId, content, elapsed, 'success');
    return content;
  } catch (error) {
    console.error('[DocumentContradiction] LLM call error:', error);
    throw error;
  }
}

/** Entfernt Markdown-Codeblock-Fences und trimmt. */
function stripFences(raw: string): string {
  return raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
}

/**
 * Extrahiert ein String-Array anhand des JSON-Schlüssels aus einer LLM-Antwort.
 * Versucht zuerst JSON.parse; als Fallback wird der Array-Literal nach dem
 * Schlüssel per Regex gescannt (robust gegen verirrte Zusatztexte).
 */
function extractStringArray(raw: string, key: string): string[] {
  const cleaned = stripFences(raw);
  if (!cleaned) return [];

  try {
    const parsed = JSON.parse(cleaned);
    const arr = parsed?.[key];
    if (Array.isArray(arr)) {
      return arr
        .map((entry: unknown) => {
          if (typeof entry === 'string') return entry;
          if (entry && typeof entry === 'object' && typeof (entry as any).text === 'string') return (entry as any).text;
          return '';
        })
        .map((entry: string) => entry.trim())
        .filter(Boolean);
    }
  } catch {
    // weiter unten per Regex versuchen
  }

  const keyMatch = cleaned.match(new RegExp(`"${key}"\\s*:\\s*\\[([\\s\\S]*?)\\]`));
  if (keyMatch) {
    const items = keyMatch[1].match(/"((?:[^"\\]|\\.)*)"/g) || [];
    return items
      .map((item) => {
        try {
          return JSON.parse(item);
        } catch {
          return item.replace(/^"|"$/g, '');
        }
      })
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim());
  }

  return [];
}

interface ParsedContradictions {
  contradictions: ContradictionResult[];
}

function parseContradictions(raw: string): ContradictionResult[] {
  const trimmed = raw.trim();
  const withoutFence = stripFences(trimmed);

  const tryParse = (text: string): ContradictionResult[] | null => {
    try {
      const parsed = JSON.parse(text);
      if (parsed && Array.isArray(parsed.contradictions)) {
        return parsed.contradictions
          .map((c: any) => ({
            passage: typeof c.passage === 'string' ? c.passage : '',
            description: typeof c.description === 'string' ? c.description : '',
          }))
          .filter((c: ContradictionResult) => c.passage);
      }
    } catch {
      /* continue */
    }
    return null;
  };

  const direct = tryParse(withoutFence);
  if (direct) return direct;

  const jsonStart = withoutFence.indexOf('{');
  const jsonEnd = withoutFence.lastIndexOf('}');
  if (jsonStart >= 0 && jsonEnd > jsonStart) {
    const extracted = withoutFence.slice(jsonStart, jsonEnd + 1);
    const fallback = tryParse(extracted);
    if (fallback) return fallback;
  }

  return [];
}

/** Normalisiert die Analyse-Antwort auf die Kategorien-Schlüssel der Prüfung. */
function normalizeAnalysis(raw: string, documentText: string): Record<DocumentContradictionCategoryKey, string[]> {
  return {
    diagnosen: extractStringArray(raw, 'diagnosen'),
    therapie: extractStringArray(raw, 'therapie'),
    testergebnisse: extractStringArray(raw, 'testergebnisse'),
    medikamente: extractStringArray(raw, 'medikamente'),
    geschlecht: extractStringArray(raw, 'geschlechtsangaben'),
    klammern: detectUnfilledBrackets(documentText),
  };
}

function labelForKey(key: DocumentContradictionCategoryKey): string {
  return DOCUMENT_CONTRADICTION_CATEGORY_MAP[key].label;
}

function checkTaskFor(key: DocumentContradictionCategoryKey): string {
  switch (key) {
    case 'diagnosen':
      return 'Pruefe, ob sich die Diagnosen untereinander oder mit den Testergebnissen widersprechen.';
    case 'therapie':
      return 'Pruefe, ob die Therapie- und Behandlungsempfehlungen zu den Diagnosen und Testergebnissen passen (z. B. Widerspruch zwischen empfohlener Therapie und Diagnose).';
    case 'testergebnisse':
      return 'Pruefe, ob die Testergebnisse den Diagnosen widersprechen oder sich untereinander ausschliessen.';
    case 'medikamente':
      return 'Pruefe, ob die Medikamente zu den Diagnosen und Testergebnissen passen (z. B. "Ist das Medikament passend fuer diese Diagnose?").';
    case 'geschlecht':
      return 'Pruefe, ob alle Geschlechtsangaben konsistent sind (z. B. "Patientin" vs. "er", "weiblich" vs. "maennlich").';
    default:
      return 'Pruefe die Elemente auf inhaltliche Widersprueche.';
  }
}

/**
 * Baut die fokussierte Prüfanfrage für eine Kategorie auf.
 * Es wird NUR die Kategorie selbst plus die nötigen Referenz-Informationen
 * mitgeschickt – nie der gesamte Dokumenttext (spart Rechenzeit).
 */
function buildCheckUserMessage(key: DocumentContradictionCategoryKey, elements: string[], analysis: Record<DocumentContradictionCategoryKey, string[]>): string {
  const category = DOCUMENT_CONTRADICTION_CATEGORY_MAP[key];
  const lines: string[] = [];

  lines.push(`ZU PRUEFENDE KATEGORIE: ${category.label}`);
  lines.push('');
  lines.push('ELEMENTE:');
  elements.forEach((element, index) => lines.push(`${index + 1}. "${element}"`));

  const referenceKeys = category.refs.filter((refKey) => (analysis[refKey]?.length ?? 0) > 0);
  if (referenceKeys.length > 0) {
    lines.push('');
    lines.push('REFERENZINFORMATIONEN (zum Abgleich):');
    for (const refKey of referenceKeys) {
      lines.push(`${labelForKey(refKey)}:`);
      for (const element of analysis[refKey]) {
        lines.push(`- "${element}"`);
      }
    }
  }

  lines.push('');
  lines.push('PRUEFAUFGABE:');
  lines.push(checkTaskFor(key));

  return lines.join('\n');
}

export async function POST(req: NextRequest) {
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
        } catch {
          // Client hat abgebrochen – Stream beenden
        }
      };

      try {
        const body = await req.json();
        const { text, username } = body;

        if (!text || !text.trim()) {
          send({ type: 'error', message: 'Kein Text zum Prüfen vorhanden.' });
          return;
        }

        const llmConfig = await getLLMConfig(req);
        const analyzePrompt = (await getEffectivePrompt(req, 'document-contradiction/analyze', DOCUMENT_CONTRADICTION_ANALYZE)).text;
        const checkPrompt = (await getEffectivePrompt(req, 'document-contradiction/check', DOCUMENT_CONTRADICTION_CHECK)).text;

        // Phase 1: Dokument in Bestandteile zerlegen
        send({ type: 'phase', phase: 'analyzing' });
        const analysisRaw = await callLLM(llmConfig, analyzePrompt, text, { username });
        const analysis = normalizeAnalysis(analysisRaw, text);

        send({
          type: 'analysis',
          categories: DOCUMENT_CONTRADICTION_CATEGORIES.map((category) => ({
            key: category.key,
            label: category.label,
            count: analysis[category.key].length,
          })),
        });

        // Phase 2: Kategorien einzeln prüfen (fokussierte Prompts, Fortschritt live)
        const allContradictions: ContradictionResult[] = [];

        for (const category of DOCUMENT_CONTRADICTION_CATEGORIES) {
          const elements = analysis[category.key];

          if (elements.length === 0) {
            send({ type: 'check-start', key: category.key, label: category.label, total: 0 });
            send({ type: 'check-done', key: category.key, label: category.label, contradictions: [] });
            continue;
          }

          send({ type: 'check-start', key: category.key, label: category.label, total: elements.length });
          const categoryContradictions: ContradictionResult[] = [];

          // Unausgefüllte Klammern brauchen keine LLM-Prüfung – jedes Vorkommen ist direkt ein Befund.
          if (category.key === 'klammern') {
            for (const bracket of elements) {
              categoryContradictions.push({
                passage: bracket,
                description: 'Klammer nicht aufgelöst – Option wurde nicht ausgefüllt',
              });
            }
            const total = elements.length;
            send({ type: 'check-progress', key: category.key, done: total, total, percent: 100 });
          } else {
            for (let index = 0; index < elements.length; index += BATCH_SIZE) {
              const batch = elements.slice(index, index + BATCH_SIZE);
              const userMessage = buildCheckUserMessage(category.key, batch, analysis);
              const raw = await callLLM(llmConfig, checkPrompt, userMessage, { username });
              categoryContradictions.push(...parseContradictions(raw));

              const done = Math.min(index + BATCH_SIZE, elements.length);
              const percent = Math.min(99, Math.round((done / elements.length) * 100));
              send({ type: 'check-progress', key: category.key, done, total: elements.length, percent });
            }
          }

          allContradictions.push(...categoryContradictions);
          send({ type: 'check-done', key: category.key, label: category.label, contradictions: categoryContradictions });
        }

        send({ type: 'done', contradictions: allContradictions });
      } catch (error: any) {
        console.error('[DocumentContradiction] Error:', error);
        send({ type: 'error', message: error?.message || 'Unbekannter Fehler bei der Widerspruchsprüfung' });
      } finally {
        try {
          controller.close();
        } catch {
          // bereits geschlossen
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
