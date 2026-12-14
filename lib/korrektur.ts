/**
 * korrektur — ein tiefes Modul für die Diktat-Korrektur-Pipeline.
 *
 * Ein Aufruf: `correctDictation(request, text, opts)`. Das Modul besitzt die
 * komplette Kette — Prompt-Aufbau → Chunking → LLM-Call → Bereinigung →
 * Markdown-Entfernung → phonetischer Guard → Abkürzungs-Durchsetzung — und
 * versteckt damit die Provider-Eigenheiten (über `llmClient.chat`) sowie die
 * zuvor vierfach kopierte, divergente Korrektur-Logik (worker + recorrect).
 *
 * Das interface ist die Testfläche: `opts.deps.fetch` injiziert ein Fake-fetch,
 * das an `chat` durchgereicht wird — Tests fahren die echte Kette ohne Netzwerk.
 *
 * Chunking- und Prompt-Politik bleiben als Caller-Parameter erhalten (identisches
 * Verhalten wie vor dem Refactor): worker chunkt LM Studio satzweise, recorrect
 * nicht; worker dedupliziert Chunk-Grenz-Duplikate, recorrect nicht; worker nutzt
 * ein separates Chunk-Prompt, recorrect das System-Prompt.
 */
import { NextRequest } from 'next/server';
import { chat, resolveConfig, isLlmTokenLimitError, type LLMConfig } from '@/lib/llmClient';
import { getRuntimeConfigWithRequest } from '@/lib/configDb';
import {
  formatGroupPromptInsertSection,
  getPromptInsertsForUserGroupsWithRequest,
} from '@/lib/groupDictionaryDb';
import { getEffectivePrompt } from '@/lib/promptOverrides';
import {
  correctInChunks,
  splitTextIntoChunks,
  CLOUD_LLM_MAX_CHARS,
  trimHorizontalWhitespace,
} from '@/lib/textStructure';
import { removeFillerWords, removeMarkdownFormatting } from '@/lib/textFormatting';
import { applyLLMPhoneticGuard } from '@/lib/phoneticMatch';
import { enforceAbbreviations } from '@/lib/abbreviationGuard';

/**
 * Zeichen-Limit für den Retry-Pfad, wenn ein Single-Call am Token-Limit
 * scheitert. Klein genug, um auch bei kleinen Modellen (4K Kontext) noch
 * zu funktionieren, groß genug, um nicht unnötig viele Calls zu erzeugen.
 */
export const TOKEN_LIMIT_RETRY_CHARS = 8000;

export interface KorrekturDeps {
  /** fetch-Injektion für Tests; wird an `chat` durchgereicht. */
  fetch?: typeof fetch;
}

export interface CorrectDictationOptions {
  /** Benutzername; daraus wird der Arztname abgeleitet und die Gruppen-Prompt-Inserts geladen. */
  username: string;
  patientName?: string;
  patientDob?: string;
  /** Basis-System-Prompt (worker: DICTATION_PROCESSOR_PROMPT; recorrect: RECORRECT_BASE_PROMPT). */
  basePrompt: string;
  /** Optionales separates Prompt für die Chunk-Verarbeitung; sonst wird basePrompt verwendet. */
  chunkPrompt?: string;
  /** Wenn gesetzt, wird basePrompt über getEffectivePrompt (DB-Override) aufgelöst. */
  overrideKey?: string;
  /** Satz-basiertes Chunking für kleine Modelle (LM Studio). Wenn gesetzt UND LM Studio ohne API-Mode → satzweise Chunkung. */
  maxSentences?: number;
  /** Chunk-Grenz-Duplikate entfernen (worker: true, recorrect: false). */
  dedupeAdjacentSentences?: boolean;
  /** Schützt Wörter vor dem phonetischen Guard. */
  protectedWords?: Set<string>;
  disabledAbbreviationIds?: Set<string>;
  customAbbreviationReplacements?: Record<string, string>;
  /**
   * Fügt dem DIKTAT-KONTEXT die Anweisung bei, phonetisch ähnliche Namen zu den
   * korrekten Schreibweisen zu korrigieren (worker: true, recorrect: false).
   */
  phoneticNameHint?: boolean;
  /** Wenn gesetzt, protokolliert `chat` die Prompts unter diesem Endpoint-Namen. */
  logEndpoint?: string;
  deps?: KorrekturDeps;
}

/** Entfernt führende Ziffern am Ende des Benutzernamens ("Mueller2" → "Mueller"). */
export function extractDoctorName(username: string): string {
  return username.replace(/\d+$/, '');
}

// Bekannte Beispiel-Texte aus den Prompts — liefert das LLM diese zurück, ist es fehlerhaft.
const PROMPT_EXAMPLE_PATTERNS = [
  /Der Patient äh klagt über Kopfschmerzen Punkt/i,
  /Der Patient klagt über Kopfschmerzen\. Er hat auch Fieber/i,
  /Die Diagnose lautet lösche das letzte Wort ergibt/i,
];

// Wendet eine Regex-Ersetzung nur an, wenn das Muster NICHT im Originaltext vorkommt.
// Bewahrt so legitime Wörter wie "Ergebnis:" oder "Korrektur:", die Teil des Diktats waren.
function safeReplace(text: string, pattern: RegExp, replacement: string, original?: string): string {
  if (!original) {
    return text.replace(pattern, replacement);
  }
  if (pattern.test(original)) {
    return text; // Muster war im Original-Diktat — unverändert lassen.
  }
  return text.replace(pattern, replacement);
}

/**
 * Kanonische Bereinigung der LLM-Ausgabe von Prompt-Artefakten.
 * Liefert `null`, wenn die Ausgabe ein Beispiel-Text aus dem Prompt ist
 * (LLM-Fehlfunktion) — der Aufrufer ersetzt den Chunk dann durch das Original.
 */
export function cleanLLMOutput(text: string, originalChunk?: string): string | null {
  if (!text) return text;

  // Enthält die Ausgabe Beispiel-Text aus dem Prompt, ist das LLM fehlerhaft.
  for (const pattern of PROMPT_EXAMPLE_PATTERNS) {
    if (pattern.test(text)) {
      console.warn('[LLM] Output contains example text from prompt - LLM malfunction detected, returning original');
      return null;
    }
  }

  let cleaned = trimHorizontalWhitespace(
    text
      // Marker-Tags entfernen (nie Teil des Originaltextes)
      .replace(/<<<DIKTAT_START>>>/g, '')
      .replace(/<<<DIKTAT_ENDE>>>/g, '')
      .replace(/<<<DIKTAT>>>/g, '')
      .replace(/<<<BEREITS_KORRIGIERT>>>/g, '')
      .replace(/<<<ENDE_KORRIGIERT>>>/g, ''),
  );

  // Komplette LLM-Meta-Sätze entfernen, die erklären, was es tut.
  cleaned = trimHorizontalWhitespace(
    cleaned
      .replace(/Der (diktierte )?Text enthält keine Fehler[^.]*\.\s*/gi, '')
      .replace(/Es wurden keine Fehler gefunden[^.]*\.\s*/gi, '')
      .replace(/Der Text ist bereits korrekt[^.]*\.\s*/gi, '')
      .replace(/Keine Korrekturen (sind )?erforderlich[^.]*\.\s*/gi, '')
      .replace(/Der Text (wurde |wird )?unverändert zurückgegeben[^.]*\.\s*/gi, '')
      .replace(/Hier ist der unveränderte Text[^.]*\.\s*/gi, '')
      .replace(/Der Text muss nicht korrigiert werden[^.]*\.\s*/gi, '')
      .replace(/Es gibt keine Fehler[^.]*\.\s*/gi, '')
      .replace(/Der Text braucht keine Korrektur[^.]*\.\s*/gi, '')
      .replace(/Es sind keine Korrekturen notwendig[^.]*\.\s*/gi, '')
      .replace(/Der Text ist fehlerfrei[^.]*\.\s*/gi, '')
      .replace(/Ich habe keine Fehler gefunden[^.]*\.\s*/gi, '')
      .replace(/Es wurden keine Änderungen vorgenommen[^.]*\.\s*/gi, '')
      .replace(/Der Text wurde nicht verändert[^.]*\.\s*/gi, ''),
  );

  // Präfix-Muster mit Doppelpunkt — aber nur, wenn nicht im Originaltext.
  cleaned = safeReplace(cleaned, /^\s*Der korrigierte Text lautet:?\s*/i, '', originalChunk);
  cleaned = safeReplace(cleaned, /^\s*Der korrigierte Text:?\s*/i, '', originalChunk);
  cleaned = safeReplace(cleaned, /^\s*Hier ist der korrigierte Text:?\s*/i, '', originalChunk);
  cleaned = safeReplace(cleaned, /^\s*Hier ist die Korrektur:?\s*/i, '', originalChunk);
  cleaned = safeReplace(cleaned, /^\s*Korrigierte[r]? Text:?\s*/i, '', originalChunk);
  cleaned = safeReplace(cleaned, /^\s*Korrektur:?\s*/i, '', originalChunk);
  cleaned = safeReplace(cleaned, /^\s*Output:?\s*/i, '', originalChunk);
  cleaned = safeReplace(cleaned, /^\s*Input:?\s*/i, '', originalChunk);
  cleaned = safeReplace(cleaned, /^\s*Ergebnis:?\s*/i, '', originalChunk);
  cleaned = safeReplace(cleaned, /^\s*Antwort:?\s*/i, '', originalChunk);
  cleaned = safeReplace(cleaned, /^\s*\*\*Korrigierter Text:?\*\*\s*/i, '', originalChunk);
  cleaned = safeReplace(cleaned, /^\s*\*\*Korrektur:?\*\*\s*/i, '', originalChunk);
  cleaned = trimHorizontalWhitespace(
    cleaned
      .replace(/^\s*Korrigiere den folgenden diktierten Text:?\s*/i, '')
      .replace(/korrigieren Sie bitte den Text entsprechend der vorgegebenen Regeln und geben Sie das Ergebnis zurück\.?\s*/gi, ''),
  );

  // "Korrekturhinweise:"-Blöcke mit Aufzählungen entfernen, die das LLM manchmal anhängt.
  cleaned = safeReplace(cleaned, /Korrekturhinweise:[\s\S]*?(?=\n\n[A-ZÄÖÜ]|\n[A-ZÄÖÜ][a-zäöüß]|$)/gi, '', originalChunk);
  cleaned = safeReplace(cleaned, /Anmerkungen:[\s\S]*?(?=\n\n[A-ZÄÖÜ]|\n[A-ZÄÖÜ][a-zäöüß]|$)/gi, '', originalChunk);
  cleaned = safeReplace(cleaned, /Hinweise:[\s\S]*?(?=\n\n[A-ZÄÖÜ]|\n[A-ZÄÖÜ][a-zäöüß]|$)/gi, '', originalChunk);
  cleaned = safeReplace(cleaned, /Änderungen:[\s\S]*?(?=\n\n[A-ZÄÖÜ]|\n[A-ZÄÖÜ][a-zäöüß]|$)/gi, '', originalChunk);
  cleaned = safeReplace(cleaned, /Korrekturen:[\s\S]*?(?=\n\n[A-ZÄÖÜ]|\n[A-ZÄÖÜ][a-zäöüß]|$)/gi, '', originalChunk);

  // Inline-Aufzählungen (LLM-Meta-Kommentare, im Diktat unwahrscheinlich).
  cleaned = cleaned
    .replace(/\s*\*\s*"[^"]*"\s*wurde durch\s*"[^"]*"\s*ersetzt[^.]*\.\s*/gi, '')
    .replace(/\s*\*\s*Keine weiteren Korrekturen[^.]*\.\s*/gi, '')
    .replace(/\s*[-•]\s*"[^"]*"\s*wurde durch\s*"[^"]*"\s*ersetzt[^.]*\.\s*/gi, '')
    .replace(/\s*[-•]\s*Keine weiteren Korrekturen[^.]*\.\s*/gi, '')
    .replace(/\s*\*\s*[^*\n]*wurde[^*\n]*ersetzt[^*\n]*\n?/gi, '')
    .replace(/\s*\*\s*[^*\n]*korrekt[^*\n]*\n?/gi, '');

  // Nachgestellte LLM-Meta-Kommentare — aber nur, wenn nicht im Originaltext.
  cleaned = safeReplace(cleaned, /\s*Korrektur:\s*"[^"]*"\s*zu\s*"[^"]*"\s*geändert[^.]*\.?\s*$/gi, '', originalChunk);
  cleaned = safeReplace(cleaned, /\s*Korrektur:[^.]*\.?\s*$/gi, '', originalChunk);
  cleaned = safeReplace(cleaned, /\s*Anmerkung:[^.]*\.?\s*$/gi, '', originalChunk);
  cleaned = safeReplace(cleaned, /\s*Hinweis:[^.]*\.?\s*$/gi, '', originalChunk);
  cleaned = trimHorizontalWhitespace(cleaned);

  // Umgebende Anführungszeichen entfernen, wenn das LLM den Text darin verpackt hat.
  if ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith('„') && cleaned.endsWith('"'))) {
    cleaned = trimHorizontalWhitespace(cleaned.slice(1, -1));
  }

  // Markdown-Formatierung entfernen, die das LLM trotz Anweisungen hinzugefügt haben kann.
  cleaned = removeMarkdownFormatting(cleaned);
  // Füllwörter ("ähm", "hmm" …) entfernen, die das LLM trotz Anweisung ausgibt.
  cleaned = removeFillerWords(cleaned);

  return cleaned;
}

/** Baut den DIKTAT-KONTEXT-Abschnitt aus Patient, Geburtsdatum und Arzt. */
function buildContextSection(
  patientName: string | undefined,
  patientDob: string | undefined,
  doctorName: string,
  phoneticNameHint: boolean,
): string {
  const contextParts: string[] = [];
  const patientNameStr = typeof patientName === 'string' ? patientName : '';
  const patientDobStr = typeof patientDob === 'string' ? patientDob : '';
  if (patientNameStr && patientNameStr.trim()) contextParts.push(`Patient: ${patientNameStr}`);
  if (patientDobStr && patientDobStr.trim()) contextParts.push(`Geb.: ${patientDobStr}`);
  if (doctorName) contextParts.push(`Arzt: Dr. ${doctorName}`);
  if (contextParts.length === 0) return '';
  const hint = phoneticNameHint
    ? `\nKorrigiere phonetisch ähnliche Namen zu diesen korrekten Schreibweisen.`
    : '';
  return `\n\nDIKTAT-KONTEXT:\n${contextParts.join(', ')}${hint}`;
}

/**
 * Führt die komplette Diktat-Korrektur aus und liefert den korrigierten Text.
 * Alle LLM-Calls laufen über `llmClient.chat`; Provider-Eigenheiten, Timeout,
 * max_tokens und Prompt-Logging sind dort versteckt.
 */
export async function correctDictation(
  request: NextRequest,
  text: string,
  opts: CorrectDictationOptions,
): Promise<string> {
  const {
    username,
    patientName,
    patientDob,
    basePrompt,
    chunkPrompt,
    overrideKey,
    maxSentences,
    dedupeAdjacentSentences,
    protectedWords,
    disabledAbbreviationIds,
    customAbbreviationReplacements,
    phoneticNameHint,
    logEndpoint,
    deps,
  } = opts;

  const llmConfig = await resolveConfig(request);
  const runtimeConfig = await getRuntimeConfigWithRequest(request);
  const doctorName = extractDoctorName(username);
  const promptAddition = runtimeConfig.llmPromptAddition?.trim();
  const groupPromptInsertSection = username
    ? formatGroupPromptInsertSection(await getPromptInsertsForUserGroupsWithRequest(request, username))
    : '';

  const contextPromptSection = buildContextSection(patientName, patientDob, doctorName, !!phoneticNameHint);

  // Basis-Prompt: optional über DB-Override auflösen.
  const resolvedBase = overrideKey
    ? (await getEffectivePrompt(request, overrideKey, basePrompt)).text
    : basePrompt;

  const promptSuffix = (
    contextPromptSection +
    groupPromptInsertSection +
    (promptAddition ? `\n\n=== OVERRULE - DIESE ANWEISUNGEN HABEN VORRANG ===\n${promptAddition}` : '')
  ).trim();

  const systemPrompt = `${resolvedBase}${promptSuffix ? `\n${promptSuffix}` : ''}`;
  const chunkSystemPrompt = `${chunkPrompt ?? resolvedBase}${promptSuffix ? `\n${promptSuffix}` : ''}`;

  // Ein LLM-Call über den llmClient-Seam; Timeout nach Eingabelänge.
  // failOnTruncation: abgeschnittene Antworten werden als Fehler geworfen,
  // damit der Aufrufer verkleinern und erneut versuchen kann.
  const callLLM = async (system: string, userContent: string): Promise<string> => {
    const totalInputChars = system.length + userContent.length;
    const timeoutMs = totalInputChars > 20000 ? 300000 : 120000;
    const { content } = await chat(
      llmConfig,
      [
        { role: 'system', content: system },
        { role: 'user', content: userContent },
      ],
      {
        temperature: 0.1,
        timeoutMs,
        failOnTruncation: true,
        meta: logEndpoint ? { endpoint: logEndpoint, username: username || 'unknown' } : undefined,
      },
      deps,
    );
    return content;
  };

  const wrapUser = (chunk: string) => `<<<DIKTAT_START>>>${chunk}<<<DIKTAT_ENDE>>>`;

  // Chunk-Bereinigung: null/leer → correctInChunks ersetzt durch Original-Ausschnitt.
  const correctChunkWith = (system: string) => async (chunk: string): Promise<string | null> => {
    const raw = await callLLM(system, wrapUser(chunk));
    const cleaned = cleanLLMOutput(raw, chunk);
    if (cleaned === null || !cleaned.trim()) return null;
    return cleaned;
  };

  // Single-Call-Pfad mit Token-Limit-Retry: scheitert der erste Call am
  // Token-Limit, wird der Text in kleine Chunks geteilt und jeder Chunk
  // einzeln korrigiert. Scheitert auch das, propagiert der Fehler.
  // Startlimit: höchstens die Hälfte des Eingabetextes, damit der Retry
  // wirklich kleinere Anfragen stellt (sonst würde derselbe Call wiederholt).
  const callLLMWithTokenLimitRetry = async (system: string, text: string): Promise<string> => {
    try {
      return await callLLM(system, wrapUser(text));
    } catch (error) {
      if (!isLlmTokenLimitError(error)) throw error;
      const retryMaxChars = Math.max(
        1,
        Math.min(TOKEN_LIMIT_RETRY_CHARS, Math.floor(text.length / 2)),
      );
      console.warn(
        `[korrektur] Token-Limit im Single-Call-Pfad — versuche chunkweise Korrektur (maxChars=${retryMaxChars})`,
      );
      return correctInChunks(text, {
        maxChars: retryMaxChars,
        ...chunkOpts,
      });
    }
  };

  // Chunk-Optionen: Token-Limit-Fehler → Chunk verkleinern und erneut versuchen.
  const chunkOpts = {
    dedupeAdjacentSentences,
    correctChunk: correctChunkWith(chunkSystemPrompt),
    isRetryableChunkError: isLlmTokenLimitError,
  };

  let result: string;

  const isLmStudio = llmConfig.provider === 'lmstudio';
  const useSentenceChunking =
    isLmStudio && maxSentences != null && !runtimeConfig.lmStudioUseApiMode;

  if (useSentenceChunking) {
    const chunks = splitTextIntoChunks(text, maxSentences as number);
    if (chunks.length > 1) {
      result = await correctInChunks(text, {
        maxSentences: maxSentences as number,
        ...chunkOpts,
      });
    } else {
      result = await callLLMWithTokenLimitRetry(systemPrompt, text);
    }
  } else if (text.length > CLOUD_LLM_MAX_CHARS) {
    result = await correctInChunks(text, {
      maxChars: CLOUD_LLM_MAX_CHARS,
      ...chunkOpts,
    });
  } else {
    result = await callLLMWithTokenLimitRetry(systemPrompt, text);
  }

  // Kanonische Bereinigung (enthält bereits Markdown-Entfernung); null → Original.
  let cleaned = cleanLLMOutput(result, text);
  if (cleaned === null) cleaned = text;

  // Phonetischer Guard: lehnt unberechtigte Wort-Ersetzungen ab.
  const phoneticGuardResult = applyLLMPhoneticGuard(text, cleaned, protectedWords);

  // Deterministische, modellunabhängige Durchsetzung der Abkürzungen NACH dem LLM.
  const abbreviationGuardResult = enforceAbbreviations(
    text,
    phoneticGuardResult.text,
    disabledAbbreviationIds,
    customAbbreviationReplacements,
  );

  return abbreviationGuardResult.text;
}
