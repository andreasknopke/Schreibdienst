import { NextRequest } from 'next/server';
import { chat, resolveConfig } from '@/lib/llmClient';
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

/** Wie viele Elemente pro LLM-Call in einer Kategorie geprüft werden. */
const BATCH_SIZE = 4;

/**
 * Dünner Wrapper über llmClient.chat: die Prüfung ist deterministisch
 * (temperatur 0) und sendet max_tokens=1200 an alle Provider.
 */
async function callLLM(
  config: Awaited<ReturnType<typeof resolveConfig>>,
  systemPrompt: string,
  userMessage: string,
  meta?: { username?: string },
): Promise<string> {
  const { content } = await chat(
    config,
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage },
    ],
    {
      temperature: 0,
      maxTokens: 1200,
      meta: { endpoint: 'document-contradiction-check', username: meta?.username },
    },
  );
  return content;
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
    aussagen: extractStringArray(raw, 'aussagen'),
    angaben: extractStringArray(raw, 'angaben'),
    personaldaten: extractStringArray(raw, 'personaldaten'),
    klammern: detectUnfilledBrackets(documentText),
  };
}

function checkTaskFor(key: DocumentContradictionCategoryKey): string {
  switch (key) {
    case 'aussagen':
      return 'Pruefe, ob zwei Aussagen zum selben Sachverhalt sich textlich widersprechen (z. B. verneinte Aussage "kein Fieber" vs. positive Aussage "Fieber 39 Grad Celsius"). Bewerte NICHT, ob eine Aussage medizinisch richtig oder falsch ist.';
    case 'angaben':
      return 'Pruefe, ob dieselbe Angabe (Datum, Zahl, Mass, Zeitangabe, Dosierung) im Text mit unterschiedlichen Werten genannt wird (z. B. "Entlassung heute" vs. "Entlassung morgen", "Blutdruck 120/80" vs. "Blutdruck 150/95").';
    case 'personaldaten':
      return 'Pruefe, ob die Personaldaten textlich konsistent sind (z. B. "Patientin" vs. "er", "weiblich" vs. "maennlich", wechselnde Anredeform).';
    default:
      return 'Pruefe die Elemente auf textliche Widersprueche.';
  }
}

/**
 * Baut die fokussierte Prüfanfrage für eine Kategorie auf.
 * Es wird NUR die Kategorie selbst mitgeschickt – nie der gesamte
 * Dokumenttext (spart Rechenzeit).
 */
function buildCheckUserMessage(key: DocumentContradictionCategoryKey, elements: string[]): string {
  const category = DOCUMENT_CONTRADICTION_CATEGORY_MAP[key];
  const lines: string[] = [];

  lines.push(`ZU PRUEFENDE KATEGORIE: ${category.label}`);
  lines.push('');
  lines.push('ELEMENTE:');
  elements.forEach((element, index) => lines.push(`${index + 1}. "${element}"`));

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

        const llmConfig = await resolveConfig(req);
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
              const userMessage = buildCheckUserMessage(category.key, batch);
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
