/**
 * llmClient — ein tiefes Modul für den LLM-Call-Kern.
 *
 * Versteckt die Provider-Eigenheiten (openai / lmstudio / mistral) hinter einem
 * kleinen interface: `chat(config, messages, opts, deps)`. Provider-spezifisches
 * (max_tokens nur bei lmstudio, response_format json_object nur bei openai,
 * Timeout, Prompt-Logging, Truncation-Warnung) ist Implementierungsdetail.
 *
 * `resolveConfig(req)` ist ein getrenntes interface in derselben Datei: es löst
 * die LLM-Konfiguration aus Runtime-Config (DB) + env-Fallbacks auf. `chat` nimmt
 * eine fertige config an und braucht dafür weder DB noch Request — dadurch ist der
 * Seam über ein Fake-fetch testbar.
 */
import { NextRequest } from 'next/server';
import { getRuntimeConfigWithRequest } from '@/lib/configDb';
import { addLlmPromptLog, updateLlmPromptLog } from '@/lib/llmPromptLog';

export type LLMProvider = 'openai' | 'lmstudio' | 'mistral';

export interface LLMConfig {
  provider: LLMProvider;
  baseUrl: string;
  apiKey: string;
  model: string;
  /**
   * Nur für `correct` relevant (steuert dort das Chunking). `chat` ignoriert das Feld.
   * Bleibt hier, damit `resolveConfig` die einzige Config-Quelle bleibt.
   */
  useApiMode?: boolean;
}

export interface LlmMessage {
  role: string;
  content: string;
}

export interface LlmTokens {
  input: number;
  output: number;
}

/**
 * Typisierter Fehler für Token-/Kontextlimit-Probleme (Prompt zu lang,
 * max_tokens überschritten). Wird von `chat` geworfen, wenn der Provider
 * den Prompt ablehnt (HTTP-Fehler) oder die Antwort am Limit abbricht
 * (`finish_reason === 'length'` und `opts.failOnTruncation`).
 *
 * Erkennung läuft über den Namen (nicht `instanceof`), weil Next.js
 * Route-Handler und instrumentation.ts in getrennten Bundles kompiliert
 * und die Klasse so in mehreren Kopien existieren kann.
 */
export class LlmTokenLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmTokenLimitError';
  }
}

/** True, wenn der Fehler ein Token-/Kontextlimit-Problem beschreibt. */
export function isLlmTokenLimitError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'LlmTokenLimitError' ||
      (error as { code?: string }).code === 'LlmTokenLimitError')
  );
}

/**
 * Erkennt Token-/Kontextlimit-Fehler in Provider-Fehlermeldungen (HTTP-Bodies).
 * Deckt OpenAI, Mistral, LM Studio und generische OpenAI-kompatible Server ab.
 */
export function isTokenLimitErrorMessage(message: string): boolean {
  const text = String(message ?? '').toLowerCase();
  return (
    text.includes('context_length_exceeded') ||
    text.includes('maximum context length') ||
    text.includes('context length exceeded') ||
    text.includes('too many tokens') ||
    text.includes('prompt is too long') ||
    text.includes('input is too long') ||
    text.includes('token limit') ||
    text.includes('max_tokens') ||
    text.includes('n_ctx') ||
    text.includes('requested tokens') ||
    text.includes('exceeds the available context')
  );
}

export interface ChatOptions {
  /** Sampling-Temperatur. Default 0.1. */
  temperature?: number;
  /**
   * max_tokens. Wenn gesetzt, wird es an ALLE Provider gesendet.
   * Wenn nicht gesetzt, sendet `chat` max_tokens nur an lmstudio
   * (LM_STUDIO_MAX_TOKENS) — Cloud-Provider nutzen ihr Modell-Default.
   */
  maxTokens?: number;
  /**
   * Wenn gesetzt, wird `finish_reason === 'length'` (abgeschnittene Antwort)
   * als `LlmTokenLimitError` geworfen statt nur protokolliert zu werden.
   * Caller können dann z. B. den Prompt verkleinern und erneut versuchen.
   */
  failOnTruncation?: boolean;
  /** JSON-Mode anfragen. Wird nur bei openai wirksam (response_format json_object). */
  jsonMode?: boolean;
  /** Timeout in ms. Wenn gesetzt, bricht ein AbortController die Anfrage ab. */
  timeoutMs?: number;
  /**
   * Optionale Nachbearbeitung des rohen Antwort-Texts (z.B. trimHorizontalWhitespace).
   * Wird vor der Rückgabe auf den Inhalt angewendet.
   */
  transform?: (content: string) => string;
  /**
   * Prompt-Logging (Opt-in). Nur wenn gesetzt, schreibt `chat` einen Prompt-Log
   * (addLlmPromptLog / updateLlmPromptLog).
   */
  meta?: { endpoint: string; username?: string };
}

export interface ChatDeps {
  /** fetch-Injektion für Tests. Default: globales fetch. */
  fetch?: typeof fetch;
}

// LM-Studio Max Token Limit (aus Umgebungsvariable oder Standard 10000)
const LM_STUDIO_MAX_TOKENS = parseInt(process.env.LLM_STUDIO_TOKEN || '10000', 10);

/** Prüft, ob ein API-Key tatsächlich nutzbar ist (behandelt Platzhalter-Werte). */
function hasUsableApiKey(value: string | undefined): value is string {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return (
    normalized !== '' &&
    normalized !== 'not set' &&
    normalized !== '(not set)' &&
    normalized !== 'undefined' &&
    normalized !== 'null'
  );
}

/**
 * Löst die LLM-Konfiguration aus Runtime-Config (DB) + env-Fallbacks auf.
 * Getrenntes interface von `chat`, damit `chat` ohne DB testbar bleibt.
 */
export async function resolveConfig(req: NextRequest): Promise<LLMConfig> {
  const runtimeConfig = await getRuntimeConfigWithRequest(req);
  const provider = runtimeConfig.llmProvider;

  if (provider === 'lmstudio') {
    return {
      provider: 'lmstudio',
      baseUrl: process.env.LLM_STUDIO_URL || 'http://localhost:1234',
      apiKey: 'lm-studio',
      model: runtimeConfig.lmStudioModelOverride || process.env.LLM_STUDIO_MODEL || 'meta-llama-3.1-8b-instruct',
      useApiMode: runtimeConfig.lmStudioUseApiMode || false,
    };
  }

  if (provider === 'mistral') {
    return {
      provider: 'mistral',
      baseUrl: 'https://api.mistral.ai',
      apiKey: process.env.MISTRAL_API_KEY || '',
      model: runtimeConfig.mistralModel || process.env.MISTRAL_MODEL || 'mistral-large-latest',
      useApiMode: true,
    };
  }

  return {
    provider: 'openai',
    baseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com',
    apiKey: process.env.OPENAI_API_KEY || '',
    model:
      process.env.TEMPLATE_OPENAI_MODEL ||
      runtimeConfig.openaiModel ||
      process.env.OPENAI_MODEL ||
      'gpt-4o-mini',
    useApiMode: true,
  };
}

/**
 * Führt einen Chat-Completion-Call gegen den konfigurierten Provider aus.
 *
 * Provider-Eigenheiten sind hier versteckt:
 *  - Authorization-Header nur bei openai/mistral
 *  - max_tokens: nur bei lmstudio, außer `opts.maxTokens` ist explizit gesetzt
 *  - response_format json_object: nur bei openai
 *  - finish_reason === 'length' → Truncation-Warnung + `finishReason` im Ergebnis
 *  - Prompt-Logging nur bei `opts.meta`
 */
export async function chat(
  config: LLMConfig,
  messages: LlmMessage[],
  opts: ChatOptions = {},
  deps: ChatDeps = {},
): Promise<{ content: string; tokens?: LlmTokens; finishReason?: string }> {
  const doFetch = deps.fetch ?? fetch;
  const isLMStudio = config.provider === 'lmstudio';
  const temperature = opts.temperature ?? 0.1;
  const jsonMode = opts.jsonMode ?? false;

  // API-Key-Validierung nur für Cloud-Provider.
  if ((config.provider === 'openai' || config.provider === 'mistral') && !hasUsableApiKey(config.apiKey)) {
    throw new Error(`${config.provider} API-Key nicht konfiguriert`);
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.provider === 'openai' || config.provider === 'mistral') {
    headers.Authorization = `Bearer ${config.apiKey}`;
  }

  const body: Record<string, unknown> = {
    model: config.model,
    messages,
    temperature,
  };

  // max_tokens: explizit gesetzt → immer senden; sonst nur bei lmstudio.
  if (opts.maxTokens !== undefined) {
    body.max_tokens = opts.maxTokens;
  } else if (isLMStudio) {
    body.max_tokens = LM_STUDIO_MAX_TOKENS;
  }

  // JSON-Mode nur bei openai.
  if (jsonMode && config.provider === 'openai') {
    body.response_format = { type: 'json_object' };
  }

  const endpoint = `${config.baseUrl.replace(/\/+$/, '')}/v1/chat/completions`;

  // Prompt-Logging (Opt-in).
  let logId: number | undefined;
  if (opts.meta) {
    const systemPrompt = messages.find((m) => m.role === 'system')?.content || '';
    const userMessage = messages.find((m) => m.role === 'user')?.content || '';
    logId = addLlmPromptLog(
      opts.meta.endpoint,
      opts.meta.username || 'unknown',
      config.provider,
      config.model,
      systemPrompt,
      userMessage,
    );
  }

  const controller = opts.timeoutMs !== undefined ? new AbortController() : undefined;
  const timeoutId =
    controller && opts.timeoutMs !== undefined
      ? setTimeout(() => controller.abort(), opts.timeoutMs)
      : undefined;

  const startTime = Date.now();
  try {
    const res = await doFetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller?.signal,
    });
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    const elapsed = Date.now() - startTime;

    if (!res.ok) {
      const errorText = await res.text();
      if (logId !== undefined) updateLlmPromptLog(logId, '', elapsed, 'error', `LLM API error: ${res.status} - ${errorText}`);
      const message = `${config.provider} API error (${res.status}): ${errorText}`;
      if (isTokenLimitErrorMessage(errorText)) {
        throw new LlmTokenLimitError(message);
      }
      throw new Error(message);
    }

    const data = await res.json();
    const raw = data.choices?.[0]?.message?.content;
    let content: string;
    if (typeof raw === 'string') {
      content = raw;
    } else if (Array.isArray(raw)) {
      content = raw.map((c) => (typeof c === 'string' ? c : JSON.stringify(c))).join('');
    } else {
      content = raw ? String(raw) : '';
    }
    content = (opts.transform ? opts.transform(content) : content).trim();

    const finishReason = data.choices?.[0]?.finish_reason;
    if (finishReason === 'length') {
      console.error(
        `[llmClient] ⚠️ TRUNCATION DETECTED (${config.provider}): Modell stoppte am max_tokens-Limit. Ausgabe wurde abgeschnitten.`,
      );
      if (opts.failOnTruncation) {
        // Log-Eintrag vor dem Wurf abschließen, sonst bleibt er ohne Status.
        if (logId !== undefined) {
          updateLlmPromptLog(
            logId,
            content,
            elapsed,
            'error',
            `${config.provider} Antwort am Token-Limit abgeschnitten (finish_reason=length)`,
          );
        }
        throw new LlmTokenLimitError(
          `${config.provider} Antwort am Token-Limit abgeschnitten (finish_reason=length)`,
        );
      }
    }
    const tokens: LlmTokens | undefined = data.usage
      ? { input: data.usage.prompt_tokens, output: data.usage.completion_tokens }
      : undefined;

    if (logId !== undefined) updateLlmPromptLog(logId, content, elapsed, 'success');
    return {
      content,
      tokens,
      finishReason: typeof finishReason === 'string' ? finishReason : undefined,
    };
  } catch (error: any) {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    if (error?.name === 'AbortError') {
      throw new Error(`LLM request timeout after ${(opts.timeoutMs ?? 0) / 1000}s (provider: ${config.provider})`);
    }
    throw error;
  }
}
