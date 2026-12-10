/**
 * doublePrecisionMerge — gemeinsamer Helper für den Double-Precision-Merge
 * in Worker und Recorrect-Route.
 *
 * Versteckt die Token-Limit-Robustheit: erst ein voller Merge-Versuch;
 * scheitert er am Token-Limit, wird der markierte Text in Chunks geteilt
 * (marker-sicher, d. h. `<<<A: … | B: …>>>` wird nie zerschnitten) und
 * jeder Chunk einzeln mit dem (deutlich kürzeren) Chunk-Prompt gemergt.
 * Scheitert ein Chunk erneut am Limit, wird er weiter halbiert. Ist er nicht
 * mehr teilbar, propagiert der Fehler.
 *
 * Der LLM-Call läuft über `llmClient.chat` und ist über `deps.chat`
 * injizierbar (Tests fahren die echte Kette ohne Netzwerk).
 */

import { NextRequest } from 'next/server';
import { chat, resolveConfig, isLlmTokenLimitError, type LLMConfig } from '@/lib/llmClient';
import {
  createMergePrompt,
  createMergeChunkPrompt,
  groupMergeSegments,
  splitMergeTextMarkerSafe,
  joinMergeParts,
  type MergedResult,
  type MergeContext,
} from '@/lib/doublePrecision';

/**
 * Zeichen-Limit pro Merge-Chunk. Klein genug, um auch bei kleinen Modellen
 * (4K Kontext) noch zu funktionieren; groß genug, um nicht unnötig viele
 * Calls zu erzeugen.
 */
export const MERGE_CHUNK_CHARS = 8000;

/** Timeout für Merge-Calls (ms). */
const MERGE_TIMEOUT_MS = 300000;

export interface DoublePrecisionMergeDeps {
  /** chat-Injektion für Tests; wird an `chat` durchgereicht. */
  chat?: typeof chat;
}

export interface DoublePrecisionMergeOptions {
  /** Request für resolveConfig (Provider/Model/Key). */
  request: NextRequest;
  /** Das gemergte Ergebnis mit Segmenten. */
  merged: MergedResult;
  /** Kontext für den Prompt (Wörterbuch, Patient, Arzt). */
  context?: MergeContext;
  /** Optionales Prompt-Logging. */
  meta?: { endpoint: string; username?: string };
  /** Injektion für Tests. */
  deps?: DoublePrecisionMergeDeps;
}

export interface DoublePrecisionMergeResult {
  /** Der final gemergte Text. */
  text: string;
  /** True, wenn der Merge chunkweise gelaufen ist (Token-Limit-Retry). */
  chunked: boolean;
  /** Anzahl der Merge-Calls (inkl. rekursiver Verkleinerungen). */
  calls: number;
}

/** Gemeinsamer Kontext für Chunk-Calls. */
interface ChunkContext {
  chatFn: typeof chat;
  llmConfig: LLMConfig;
  context?: MergeContext;
  meta?: { endpoint: string; username?: string };
  counter: { calls: number };
}

/**
 * Führt den Double-Precision-Merge aus.
 *
 * Strategie:
 * 1. Voller Versuch mit dem kompletten Prompt (alle Segmente + Volltexte).
 * 2. Bei Token-Limit: Text in Chunks teilen (marker-sicher) und jeden Chunk
 *    mit dem kurzen Chunk-Prompt (ohne Volltexte A/B) einzeln mergen.
 * 3. Bei erneutem Token-Limit in einem Chunk: Chunk weiter halbieren.
 * 4. Scheitert ein nicht mehr teilbarer Chunk erneut: Fehler propagieren.
 */
export async function runDoublePrecisionMerge(
  opts: DoublePrecisionMergeOptions,
): Promise<DoublePrecisionMergeResult> {
  const { request, merged, context, meta, deps } = opts;
  const chatFn = deps?.chat ?? chat;

  const llmConfig = await resolveConfig(request);
  const counter = { calls: 0 };

  // ── 1. Voller Versuch ──────────────────────────────────────────────
  try {
    counter.calls++;
    const { content } = await chatFn(
      llmConfig,
      [
        { role: 'system', content: createMergePrompt(merged, context) },
        { role: 'user', content: 'Erstelle den finalen Text.' },
      ],
      {
        temperature: 0.1,
        timeoutMs: MERGE_TIMEOUT_MS,
        failOnTruncation: true,
        meta,
      },
    );
    return { text: content, chunked: false, calls: counter.calls };
  } catch (error) {
    if (!isLlmTokenLimitError(error)) throw error;
    console.warn(
      '[doublePrecisionMerge] Token-Limit im vollen Merge-Versuch — versuche chunkweisen Merge',
    );
  }

  // ── 2. Chunkweiser Merge ───────────────────────────────────────────
  // Auch bei nur einem Chunk wird der Chunk-Prompt versucht: er ist deutlich
  // kürzer als der volle Prompt, weil die Volltexte A/B fehlen.
  const chunks = groupMergeSegments(merged.segments, MERGE_CHUNK_CHARS);
  if (chunks.length === 0) {
    throw new Error('Double-Precision-Merge: leerer markierter Text');
  }

  const chunkCtx: ChunkContext = { chatFn, llmConfig, context, meta, counter };
  const correctedChunks: string[] = [];
  for (const chunk of chunks) {
    correctedChunks.push(await mergeChunkWithShrinking(chunkCtx, chunk, MERGE_CHUNK_CHARS));
  }

  // Jeder Chunk genau einmal zusammensetzen; die Separatoren stammen aus den
  // Originalteilen, damit Absatzumbrüche erhalten bleiben.
  return {
    text: joinMergeParts(chunks, correctedChunks),
    chunked: true,
    calls: counter.calls,
  };
}

/**
 * Mergt einen einzelnen Chunk. Bei erneutem Token-Limit wird der Chunk
 * marker-sicher halbiert und jeder Teil erneut gemergt (rekursiv). Scheitert
 * ein nicht mehr teilbarer Chunk erneut, propagiert der Fehler.
 */
async function mergeChunkWithShrinking(
  ctx: ChunkContext,
  chunk: string,
  maxChars: number,
): Promise<string> {
  const { chatFn, llmConfig, context, meta, counter } = ctx;
  const floor = Math.max(1, Math.floor(maxChars / 4));

  const attempt = async (text: string): Promise<string> => {
    counter.calls++;
    try {
      const { content } = await chatFn(
        llmConfig,
        [
          { role: 'system', content: createMergeChunkPrompt(context, text) },
          { role: 'user', content: 'Erstelle den finalen Text.' },
        ],
        {
          temperature: 0.1,
          timeoutMs: MERGE_TIMEOUT_MS,
          failOnTruncation: true,
          meta,
        },
      );
      return content;
    } catch (error) {
      if (!isLlmTokenLimitError(error)) throw error;

      // Nur halbieren, wenn der Chunk deutlich über dem Floor liegt.
      if (text.length <= floor) throw error;

      const parts = splitMergeTextMarkerSafe(text, Math.floor(text.length / 2));

      // Abbruchbedingungen gegen Endlosschleifen: es muss echter Fortschritt
      // entstehen (mehrere Teile, jeder kleiner als der Ausgangstext).
      if (parts.length < 2) throw error;
      if (!parts.every((part) => part.length < text.length)) throw error;

      const correctedParts: string[] = [];
      for (const part of parts) {
        correctedParts.push(await attempt(part));
      }
      return joinMergeParts(parts, correctedParts);
    }
  };

  return attempt(chunk);
}
