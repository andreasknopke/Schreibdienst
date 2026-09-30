import { NextRequest, NextResponse } from 'next/server';
import { getRuntimeConfigWithRequest } from '@/lib/configDb';
import { chat, type LLMConfig } from '@/lib/llmClient';
import { TEMPLATE_ADAPT_BASE } from '@/prompts/templates/adapt-base';
import { CONTRADICTION_OPTIONEN } from '@/prompts/templates/contradiction-optionen';
import { TEMPLATE_NIEMALS } from '@/prompts/templates/template-niemals';
import { getEffectivePrompt } from '@/lib/promptOverrides';
import { remapRichTextRangesByContent, normalizeRichTextRanges, type RichTextFormatRange } from '@/lib/richTextFormatting';
// Parsen/Absichern des LLM-Ergebnisses liegt in lib/adaptTextGuard (auch
// clientseitig genutzt, damit sich Fehler nicht selbst verstärken können).
import { looksLikeRawJson, parseAdaptResult, stripCorruptedTemplateEchoes } from '@/lib/adaptTextGuard';

export const runtime = 'nodejs';

/**
 * Token-Limit für lokale Modelle. Cloud-Provider nutzen ihr Modell-Default.
 * Höher als früher (4000), weil ein langer Befund samt JSON-Hülle sonst
 * abgeschnitten wird – das LLM liefert dann unvollständiges JSON.
 */
const ADAPT_MAX_TOKENS = 8000;

/** Obergrenze für `unusedText`, damit Wiederholungsschleifen nicht ins Feld laufen. */
const MAX_UNUSED_TEXT_LENGTH = 2000;

async function getLLMConfig(req: NextRequest): Promise<LLMConfig> {
  const runtimeConfig = await getRuntimeConfigWithRequest(req);

  if (runtimeConfig.llmProvider === 'lmstudio') {
    const model = runtimeConfig.lmStudioModelOverride || process.env.LLM_STUDIO_MODEL || 'meta-llama-3.1-8b-instruct';
    console.log(`[Template] Using LM Studio for template adaptation, model: ${model}`);
    return {
      provider: 'lmstudio',
      baseUrl: process.env.LLM_STUDIO_URL || 'http://localhost:1234',
      apiKey: 'lm-studio',
      model,
    };
  }

  if (runtimeConfig.llmProvider === 'mistral') {
    const model = runtimeConfig.mistralModel || process.env.MISTRAL_MODEL || 'mistral-large-latest';
    console.log(`[Template] Using Mistral for template adaptation, model: ${model}`);
    return {
      provider: 'mistral',
      baseUrl: 'https://api.mistral.ai',
      apiKey: process.env.MISTRAL_API_KEY || '',
      model,
    };
  }

  const model = process.env.TEMPLATE_OPENAI_MODEL || runtimeConfig.openaiModel || process.env.OPENAI_MODEL || 'gpt-4o';
  console.log(`[Template] Using OpenAI for template adaptation, model: ${model}`);

  return {
    provider: 'openai',
    baseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com',
    apiKey: process.env.OPENAI_API_KEY || '',
    model,
  };
}

// Prompt definitions moved to prompts/templates/
// Der LLM-Call läuft über `chat()` aus lib/llmClient (Provider-Eigenheiten,
// Prompt-Logging und Truncation-Erkennung liegen dort). Parsen und Absichern
// des Ergebnisses liegt in `lib/adaptTextGuard.ts`.

// Entfernt Markdown-Auszeichnungen aus dem LLM-Ergebnis, die im Original-Baustein
// nicht vorkamen. So bleibt das Layout des Bausteins erhalten, falls das Modell
// eigenmächtig **fett**, *kursiv* oder #-Überschriften hinzufügt.
function stripIntroducedMarkdown(original: string, adapted: string): string {
  let result = adapted;

  // Fett (**text**) immer entfernen – die Formatierung wird über formatRanges
  // + Lexical-Rendering gesteuert. Das LLM verschiebt ** oft an falsche Stellen
  // (z.B. **text****text**:), sodass die konditionale Prüfung nicht ausreicht.
  result = result.replace(/\*\*(.*?)\*\*/g, '$1');
  result = result.replace(/__(.*?)__/g, '$1');

  // Kursiv (*text* / _text_) immer entfernen
  result = result.replace(/\*([^*\n]+)\*/g, '$1');
  result = result.replace(/_([^_\n]+)_/g, '$1');

  // Markdown-Überschriften (# ...) am Zeilenanfang entfernen
  result = result.replace(/^#{1,6}\s+/gm, '');

  return result;
}

/**
 * Erweitert Format-Ranges auf duplizierte Absaetze.
 *
 * Das inhalts-basierte Remap findet formatierte Segmente im neuen Text.
 * Wenn das LLM einen Absatz dupliziert hat, bekommt die Kopie jedoch
 * keine Formatierung. Diese Funktion sucht nach unformatierten
 * Textabschnitten und kopiert Format-Ranges aus inhaltlich passenden
 * Quellen.
 */
function applyFormatRangesToDuplications(
  originalText: string,
  adaptedText: string,
  inputRanges: RichTextFormatRange[],
  remappedRanges: RichTextFormatRange[],
): RichTextFormatRange[] {
  const result = [...remappedRanges];
  if (inputRanges.length === 0) return result;

  const maxEnd = Math.max(0, ...result.map(r => r.end));
  if (maxEnd >= adaptedText.length) return result; // keine Duplikation erkannt

  // Fuer jede originale Range: suche den Segmenttext im Bereich NACH maxEnd
  const seen = new Set<string>();
  for (const input of inputRanges) {
    const segment = originalText.slice(input.start, input.end);
    if (!segment || segment.length < 3) continue;
    const key = `${segment}|${input.bold}|${input.italic}|${input.underline}`;
    if (seen.has(key)) continue;
    seen.add(key);

    // Alle Vorkommen in adaptedText nach maxEnd finden
    let searchPos = maxEnd;
    while (searchPos < adaptedText.length) {
      const foundAt = adaptedText.indexOf(segment, searchPos);
      if (foundAt === -1 || foundAt > adaptedText.length) break;
      result.push({
        start: foundAt,
        end: foundAt + segment.length,
        bold: input.bold,
        italic: input.italic,
        underline: input.underline,
      });
      searchPos = foundAt + segment.length;
    }
  }

  return normalizeRichTextRanges(result, adaptedText.length);
}

export async function POST(req: NextRequest) {
  console.log('\n=== Template Adapt Request ===');
  const startTime = Date.now();
  
  try {
    const body = await req.json();
    const { template, changes, field, username, contradictionMode, formatRanges } = body;
    
    if (!template || !changes) {
      return NextResponse.json({ error: 'Template und Änderungen erforderlich' }, { status: 400 });
    }
    
    console.log(`[Template] Field: ${field || 'befund'}, Username: ${username || 'unknown'}`);
    console.log(`[Template] Template length: ${template.length} chars`);
    console.log(`[Template] FormatRanges: ${(formatRanges ?? []).length} ranges`);
    console.log(`[Template] Changes: "${changes}"`);
    console.log(`[Template] contradictionMode: ${contradictionMode || 'wortgetreu'}`);
    
    // Get LLM config
    const llmConfig = await getLLMConfig(req);
    console.log(`[Template] Using provider: ${llmConfig.provider}, model: ${llmConfig.model}`);
    
    // System-Prompt aus den konfigurierten Modulen zusammensetzen
    let contradictionSection = '';
    let systemPrompt = '';
    let isOptionenMode = false;

    const effectiveAdaptBase = (await getEffectivePrompt(req, 'templates/adapt-base', TEMPLATE_ADAPT_BASE)).text;
    const effectiveNiemals = (await getEffectivePrompt(req, 'templates/template-niemals', TEMPLATE_NIEMALS)).text;
    const effectiveOptionen = (await getEffectivePrompt(req, 'templates/contradiction-optionen', CONTRADICTION_OPTIONEN)).text;

    if (contradictionMode === 'optionen') {
      isOptionenMode = true;
      contradictionSection = effectiveOptionen;
      systemPrompt = `${effectiveAdaptBase}${contradictionSection}

AUSGABEFORMAT:
- Gib AUSSCHLIESSLICH JSON im folgenden Format zurück:
  {"adaptedText":"...","unusedText":"..."}
- adaptedText enthält den vollständigen angepassten Textbaustein
- unusedText enthält nur die diktierten Textteile, die inhaltlich NICHT sinnvoll in den Baustein eingebaut werden konnten
- Wenn alles sinnvoll eingebaut wurde, setze unusedText auf einen leeren String
- Jeder nicht eingebaute Teil steht im unusedText HÖCHSTENS EINMAL (keine Wiederholungen)
- KEINE Einleitungen wie "Der angepasste Text lautet:"
- KEINE Erklärungen oder Kommentare
- KEINE Markdown-Codeblöcke oder zusätzlichen Markierungen`;
    } else {
      systemPrompt = `${effectiveAdaptBase}${effectiveNiemals}`;
    }
    
    // Markdown-Marker aus dem Template entfernen, damit das LLM sie nicht
    // versehentlich verschiebt oder dupliziert. Die Formatierung wird über
    // formatRanges + Lexical gesteuert, nicht über ** im Text.
    const cleanedTemplate = template.replace(/\*\*/g, '');

    let userMessage: string;
    if (isOptionenMode) {
      userMessage = `TEXTBAUSTEIN MIT OPTIONEN:
${cleanedTemplate}

DIKTIERTE ÄNDERUNGEN (prüfe, ob eine Änderung EXAKT mit einer [Option] übereinstimmt):
${changes}

Gib den vollständigen angepassten Text zurück:`;
    } else {
      userMessage = `VOLLSTÄNDIGER TEXTBAUSTEIN (behalte die Struktur bei):
${cleanedTemplate}

DIKTIERTE ÄNDERUNGEN (füge diese an der semantisch passenden Stelle ein, NICHT mitten in einen Satz):
${changes}

Gib den vollständigen angepassten Text zurück:`;
    }

    // Detailliertes Logging des gesamten Prompts
    console.log('\n--- SYSTEM PROMPT ---');
    console.log(systemPrompt);
    console.log('\n--- USER MESSAGE ---');
    console.log(userMessage);
    console.log('\n--- END PROMPT ---\n');

    const result = await chat(
      llmConfig,
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage },
      ],
      {
        temperature: 0.2,
        // max_tokens nur bei lokalen Modellen – Cloud-Provider nutzen ihr Default.
        maxTokens: llmConfig.provider === 'lmstudio' ? ADAPT_MAX_TOKENS : undefined,
        meta: { endpoint: 'templates-adapt', username },
      },
    );

    // Abgeschnittene Antwort ist unbrauchbar: Das JSON ist unvollständig und
    // würde sonst als Rohtext ins Feld geschrieben.
    if (result.finishReason === 'length') {
      console.error('[Template] Antwort am Token-Limit abgeschnitten – kein Einbau.');
      return NextResponse.json(
        {
          error: 'Template-Anpassung fehlgeschlagen',
          details:
            'Die KI-Antwort wurde am Token-Limit abgeschnitten. Bitte erneut versuchen oder weniger auf einmal diktieren.',
        },
        { status: 502 },
      );
    }

    const rawContent = result.content || '';

    // Kein stiller Fallback auf den rohen LLM-Text: Wenn kein gültiges JSON
    // vorliegt, enthält die Antwort JSON-Hülle und Escape-Sequenzen (`\n`) als
    // sichtbaren Text. Lieber ein sichtbarer Fehler als Müll im Befund.
    const parsedResult = parseAdaptResult(rawContent);
    if (!parsedResult) {
      console.error('[Template] Antwort nicht als JSON lesbar – kein Einbau. Rohantwort:');
      console.error(rawContent.slice(0, 500));
      return NextResponse.json(
        {
          error: 'Template-Anpassung fehlgeschlagen',
          details: 'Die KI-Antwort war kein gültiges Ergebnis. Bitte erneut versuchen.',
        },
        { status: 502 },
      );
    }

    let adaptedText = parsedResult.adaptedText;
    let unusedText = parsedResult.unusedText;

    // Plausibilitäts-Schutz: Falls doch JSON-Reste durchrutschen, abbrechen.
    if (looksLikeRawJson(adaptedText)) {
      console.error('[Template] adaptedText enthält JSON-Reste – kein Einbau. Auszug:');
      console.error(adaptedText.slice(0, 300));
      return NextResponse.json(
        {
          error: 'Template-Anpassung fehlgeschlagen',
          details: 'Die KI-Antwort enthielt technische Reste. Bitte erneut versuchen.',
        },
        { status: 502 },
      );
    }

    // Clean up common LLM artifacts
    adaptedText = adaptedText
      .replace(/^["']|["']$/g, '')  // Remove surrounding quotes
      .replace(/^Der angepasste Text lautet:?\s*/i, '')
      .replace(/^Hier ist der angepasste Text:?\s*/i, '')
      .replace(/^Ergebnis:?\s*/i, '')
      .trim();

    // Layout-Schutz: Markdown-Auszeichnungen, die das Original NICHT enthielt,
    // wieder entfernen, damit das ursprüngliche Layout des Bausteins erhalten bleibt
    // (z. B. "**Teil 1**" -> "Teil 1").
    adaptedText = stripIntroducedMarkdown(template, adaptedText);

    // Wörtlichkeits-Schutz: Verhörte Diktatwörter, die das Modell direkt neben
    // dem gleichlautenden Wort der Vorlage wiederholt hat („Schober:Schuber 5 cm“),
    // werden entfernt – die Vorlage gibt die Schreibweise vor.
    const withoutEchoes = stripCorruptedTemplateEchoes(template, adaptedText);
    if (withoutEchoes !== adaptedText) {
      console.warn('[Template] Verhörte Wiederholung eines Vorlagenworts entfernt.');
      adaptedText = withoutEchoes;
    }

    unusedText = unusedText.trim();

    // Wiederholungsschleifen des Modells kappen: Der unusedText soll nur die
    // nicht eingebauten Diktat-Teile enthalten, nicht seitenweise Wiederholungen.
    if (unusedText.length > MAX_UNUSED_TEXT_LENGTH) {
      console.warn(`[Template] unusedText gekürzt (${unusedText.length} → ${MAX_UNUSED_TEXT_LENGTH} Zeichen).`);
      unusedText = `${unusedText.slice(0, MAX_UNUSED_TEXT_LENGTH).trimEnd()} …`;
    }
    
    // Format-Ranges fuer den adaptierten Text berechnen
    const inputFormats = (formatRanges as RichTextFormatRange[] | undefined) ?? [];
    let adaptedFormats: RichTextFormatRange[] = [];
    if (inputFormats.length > 0) {
      // Schritt 1: Inhalts-basiertes Remap – sucht formatierte Segmente im
      // LLM-Output anhand ihres Textinhalts. Erhält Formatierung auch bei
      // Umstellungen, Einschüben oder Duplikationen durch das LLM.
      let remapped = remapRichTextRangesByContent(template, adaptedText, inputFormats);
      // Schritt 2: Duplikations-Erkennung – kopiert Ranges auf wiederholte Absätze
      remapped = applyFormatRangesToDuplications(template, adaptedText, inputFormats, remapped);
      adaptedFormats = remapped;
    }
    
    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    const tokens = result.tokens ? `${result.tokens.input}/${result.tokens.output}` : 'unknown';
    console.log(`[Template] Success - Duration: ${duration}s, Tokens: ${tokens}`);
    console.log(`[Template] Adapted formats: ${adaptedFormats.length} ranges`);
    console.log('\n--- LLM OUTPUT ---');
    console.log(adaptedText);
    console.log('--- END OUTPUT ---\n');
    console.log('=== Template Adapt Complete ===\n');
    
    return NextResponse.json({ 
      success: true, 
      adaptedText,
      unusedText,
      formatRanges: adaptedFormats,
      field: field || 'befund'
    });
    
  } catch (error: any) {
    console.error('[Template] Error:', error.message);
    console.log('=== Template Adapt Failed ===\n');
    return NextResponse.json({ 
      error: 'Template-Anpassung fehlgeschlagen', 
      details: error.message 
    }, { status: 500 });
  }
}
