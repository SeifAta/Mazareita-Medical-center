import { GoogleGenAI, ThinkingLevel, Type, type Schema } from '@google/genai';
import type { AiProviderPreference } from '../src/types/clinical.ts';

export type FallbackProviderId = 'google' | 'cerebras' | 'groq' | 'openrouter';

export interface FallbackModelSpec {
  priority: number;
  provider: FallbackProviderId;
  providerLabel: string;
  model: string;
  envKey: 'GEMINI_API_KEY' | 'CEREBRAS_API_KEY' | 'GROQ_API_KEY' | 'OPENROUTER_API_KEY';
  baseUrl?: string;
}

/**
 * Exact 9-model automatic multi-provider priority list.
 */
export const FALLBACK_MODEL_PRIORITY_LIST: readonly FallbackModelSpec[] = [
  {
    priority: 1,
    provider: 'google',
    providerLabel: 'Google',
    model: 'gemini-3.8-flash',
    envKey: 'GEMINI_API_KEY',
  },
  {
    priority: 2,
    provider: 'google',
    providerLabel: 'Google',
    model: 'gemini-3.6-flash',
    envKey: 'GEMINI_API_KEY',
  },
  {
    priority: 3,
    provider: 'cerebras',
    providerLabel: 'Cerebras',
    model: 'qwen-3.8-27b',
    envKey: 'CEREBRAS_API_KEY',
    baseUrl: 'https://api.cerebras.ai/v1',
  },
  {
    priority: 4,
    provider: 'cerebras',
    providerLabel: 'Cerebras',
    model: 'gpt-oss-120b',
    envKey: 'CEREBRAS_API_KEY',
    baseUrl: 'https://api.cerebras.ai/v1',
  },
  {
    priority: 5,
    provider: 'groq',
    providerLabel: 'Groq',
    model: 'openai/gpt-oss-120b',
    envKey: 'GROQ_API_KEY',
    baseUrl: 'https://api.groq.com/openai/v1',
  },
  {
    priority: 6,
    provider: 'groq',
    providerLabel: 'Groq',
    model: 'qwen/qwen3.8-27b',
    envKey: 'GROQ_API_KEY',
    baseUrl: 'https://api.groq.com/openai/v1',
  },
  {
    priority: 7,
    provider: 'groq',
    providerLabel: 'Groq',
    model: 'openai/gpt-oss-20b',
    envKey: 'GROQ_API_KEY',
    baseUrl: 'https://api.groq.com/openai/v1',
  },
  {
    priority: 8,
    provider: 'openrouter',
    providerLabel: 'OpenRouter',
    model: 'google/gemma-4-31b-it:free',
    envKey: 'OPENROUTER_API_KEY',
    baseUrl: 'https://openrouter.ai/api/v1',
  },
  {
    priority: 9,
    provider: 'openrouter',
    providerLabel: 'OpenRouter',
    model: 'nvidia/nemotron-3.5-super-vl:free',
    envKey: 'OPENROUTER_API_KEY',
    baseUrl: 'https://openrouter.ai/api/v1',
  },
];

export interface StructuredAiRequest<T = unknown> {
  systemInstruction: string;
  prompt: string;
  responseSchema: Schema;
  preferredProvider?: AiProviderPreference;
  timeoutMs?: number;
  maxTokensOverride?: number;
  validateOutput?: (data: T) => { valid: boolean; reason?: string };
}

export interface StructuredAiResult<T> {
  data: T;
  providerUsed: string;
  fallbackAttempts?: number;
}

interface CooldownRecord {
  until: number;
  consecutiveFailures: number;
  lastError: string;
}

interface CatalogCacheEntry {
  fetchedAt: number;
  models: Set<string>;
  authError?: string;
}

const REQUEST_TIMEOUT_MS = 18_000;
const CATALOG_CACHE_TTL_MS = 10 * 60 * 1000;
const BASE_RATE_LIMIT_COOLDOWN_MS = 30_000;
const BASE_SERVER_ERROR_COOLDOWN_MS = 20_000;
const MAX_COOLDOWN_MS = 5 * 60 * 1000;
const MODEL_NOT_FOUND_COOLDOWN_MS = 15 * 60 * 1000;
const AUTH_SUSPENDED_COOLDOWN_MS = 10 * 60 * 1000;

let cachedGeminiClient: GoogleGenAI | null = null;
let cachedTtsGeminiClient: GoogleGenAI | null = null;
const cooldownStore = new Map<string, CooldownRecord>();
const catalogCache = new Map<FallbackProviderId, CatalogCacheEntry>();
const catalogRefreshInFlight = new Set<FallbackProviderId>();

function getApiKeyForEnv(envKey: FallbackModelSpec['envKey']): string {
  return (process.env[envKey] || '').trim();
}

function modelCooldownKey(spec: FallbackModelSpec): string {
  return `model:${spec.provider}:${spec.model}`;
}

function providerCooldownKey(provider: FallbackProviderId): string {
  return `provider:${provider}`;
}

function isKeyInCooldown(key: string): { active: boolean; remainingMs: number; reason: string } {
  const rec = cooldownStore.get(key);
  if (!rec) return { active: false, remainingMs: 0, reason: '' };
  const remaining = rec.until - Date.now();
  if (remaining <= 0) {
    return { active: false, remainingMs: 0, reason: '' };
  }
  return { active: true, remainingMs: remaining, reason: rec.lastError };
}

function recordSuccess(spec: FallbackModelSpec): void {
  cooldownStore.delete(modelCooldownKey(spec));
  cooldownStore.delete(providerCooldownKey(spec.provider));
}

function recordFailureCooldown(
  key: string,
  baseMs: number,
  reason: string,
  explicitRetryAfterMs?: number
): number {
  const prev = cooldownStore.get(key);
  const consecutiveFailures = (prev?.consecutiveFailures || 0) + 1;
  const computedMs = Math.min(MAX_COOLDOWN_MS, baseMs * 2 ** Math.min(consecutiveFailures - 1, 4));
  const durationMs =
    explicitRetryAfterMs && explicitRetryAfterMs > 0
      ? Math.min(MAX_COOLDOWN_MS, Math.max(computedMs, explicitRetryAfterMs))
      : computedMs;
  cooldownStore.set(key, {
    until: Date.now() + durationMs,
    consecutiveFailures,
    lastError: reason.slice(0, 220),
  });
  return durationMs;
}

class ProviderCallError extends Error {
  statusCode?: number;
  retryAfterMs?: number;
  isTimeout: boolean;
  isRateLimit: boolean;
  isServerError: boolean;
  isAuthOrSuspended: boolean;
  isModelNotFound: boolean;
  isInvalidOutput: boolean;

  constructor(
    message: string,
    opts?: {
      statusCode?: number;
      retryAfterMs?: number;
      isTimeout?: boolean;
      isInvalidOutput?: boolean;
    }
  ) {
    super(message);
    this.name = 'ProviderCallError';
    this.statusCode = opts?.statusCode;
    this.retryAfterMs = opts?.retryAfterMs;
    this.isTimeout = Boolean(opts?.isTimeout);
    this.isInvalidOutput = Boolean(opts?.isInvalidOutput);

    const status = opts?.statusCode;
    const msg = message;
    this.isRateLimit =
      status === 429 ||
      /429|RESOURCE_EXHAUSTED|rate[_\s-]?limit|too many requests|quota/i.test(msg);
    this.isServerError =
      (typeof status === 'number' && status >= 500 && status < 600) ||
      /500|502|503|504|INTERNAL|UNAVAILABLE|bad gateway|service unavailable/i.test(msg);
    this.isAuthOrSuspended =
      status === 401 ||
      status === 403 ||
      /401|403|CONSUMER_SUSPENDED|PERMISSION_DENIED|API_KEY_INVALID|invalid[_\s-]?api[_\s-]?key|suspended|unauthorized/i.test(
        msg
      );
    this.isModelNotFound =
      status === 404 ||
      /404|NOT_FOUND|model_not_found|does not exist|no such model|decommissioned|unsupported_model/i.test(
        msg
      );
  }
}

function parseRetryAfterHeader(headerVal: string | null): number | undefined {
  if (!headerVal) return undefined;
  const seconds = Number(headerVal);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(MAX_COOLDOWN_MS, seconds * 1000);
  }
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs)) {
    const diff = dateMs - Date.now();
    if (diff > 0) return Math.min(MAX_COOLDOWN_MS, diff);
  }
  return undefined;
}

function parseRetryAfterFromErrorBody(body: string): number | undefined {
  const secMatch = body.match(/try again in\s+([\d.]+)\s*s\b/i);
  if (secMatch) {
    const sec = Number(secMatch[1]);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.min(MAX_COOLDOWN_MS, Math.ceil(sec * 1000));
    }
  }
  const msMatch = body.match(/try again in\s+([\d.]+)\s*ms\b/i);
  if (msMatch) {
    const ms = Number(msMatch[1]);
    if (Number.isFinite(ms) && ms > 0) {
      return Math.min(MAX_COOLDOWN_MS, Math.ceil(ms));
    }
  }
  return undefined;
}

function classifyCaughtError(err: unknown): ProviderCallError {
  if (err instanceof ProviderCallError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  const name = err instanceof Error ? err.name : '';
  const isTimeout =
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    /timed?\s*out|timeout|aborted|ETIMEDOUT|ECONNRESET/i.test(msg);

  let statusCode: number | undefined;
  const statusObj = err as { status?: number; code?: number };
  if (typeof statusObj?.status === 'number') {
    statusCode = statusObj.status;
  } else if (typeof statusObj?.code === 'number') {
    statusCode = statusObj.code;
  } else {
    const m = msg.match(/\b(400|401|403|404|408|429|500|502|503|504)\b/);
    if (m) statusCode = Number(m[1]);
  }

  return new ProviderCallError(msg, { statusCode, isTimeout });
}

/**
 * Checks cached /models catalog synchronously (0ms) and triggers a background refresh
 * when cold or expired so live clinical inference never blocks on catalog downloads.
 */
function triggerCatalogRefreshInBackground(spec: FallbackModelSpec): void {
  const apiKey = getApiKeyForEnv(spec.envKey);
  if (!apiKey || catalogRefreshInFlight.has(spec.provider)) return;

  const cached = catalogCache.get(spec.provider);
  if (cached && Date.now() - cached.fetchedAt < CATALOG_CACHE_TTL_MS) return;

  catalogRefreshInFlight.add(spec.provider);
  void (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      if (spec.provider === 'google') {
        const url = `https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&key=${encodeURIComponent(apiKey)}`;
        const resp = await fetch(url, { signal: controller.signal });
        if (resp.status === 401 || resp.status === 403 || resp.status === 400) {
          const body = await resp.text().catch(() => '');
          const reason = `Google API key error HTTP ${resp.status}: ${body.slice(0, 140)}`;
          catalogCache.set('google', { fetchedAt: Date.now(), models: new Set(), authError: reason });
          recordFailureCooldown(providerCooldownKey('google'), AUTH_SUSPENDED_COOLDOWN_MS, reason);
          return;
        }
        if (!resp.ok) return;
        const json = (await resp.json()) as { models?: Array<{ name?: string }> };
        const set = new Set<string>();
        for (const m of json.models || []) {
          if (m.name) {
            set.add(m.name);
            set.add(m.name.replace(/^models\//, ''));
          }
        }
        catalogCache.set('google', { fetchedAt: Date.now(), models: set });
        return;
      }

      const modelsUrl = `${spec.baseUrl!.replace(/\/+$/, '')}/models`;
      const resp = await fetch(modelsUrl, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: controller.signal,
      });
      if (resp.status === 401 || resp.status === 403) {
        const body = await resp.text().catch(() => '');
        const reason = `${spec.providerLabel} auth error HTTP ${resp.status}: ${body.slice(0, 140)}`;
        catalogCache.set(spec.provider, {
          fetchedAt: Date.now(),
          models: new Set(),
          authError: reason,
        });
        recordFailureCooldown(providerCooldownKey(spec.provider), AUTH_SUSPENDED_COOLDOWN_MS, reason);
        return;
      }
      if (!resp.ok) return;

      const json = (await resp.json()) as {
        data?: Array<{ id?: string; active?: boolean }>;
      };
      const set = new Set<string>();
      for (const m of json.data || []) {
        if (m.id && m.active !== false) {
          set.add(m.id);
        }
      }
      catalogCache.set(spec.provider, { fetchedAt: Date.now(), models: set });
    } catch {
      // Fail-open on transient catalog probe glitch
    } finally {
      clearTimeout(timer);
      catalogRefreshInFlight.delete(spec.provider);
    }
  })();
}

function getCachedCatalogAvailability(spec: FallbackModelSpec): {
  available: boolean;
  reason?: string;
} {
  const apiKey = getApiKeyForEnv(spec.envKey);
  if (!apiKey) {
    return { available: false, reason: `${spec.envKey} not configured` };
  }

  const cached = catalogCache.get(spec.provider);
  if (cached && Date.now() - cached.fetchedAt < CATALOG_CACHE_TTL_MS) {
    if (cached.authError) {
      return { available: false, reason: cached.authError };
    }
    if (cached.models.size > 0 && !cached.models.has(spec.model)) {
      return {
        available: false,
        reason: `Model ${spec.model} not listed in ${spec.providerLabel} catalog`,
      };
    }
    return { available: true };
  }

  triggerCatalogRefreshInBackground(spec);
  return { available: true };
}

export function warmProviderCatalogs(): void {
  const seen = new Set<FallbackProviderId>();
  for (const spec of FALLBACK_MODEL_PRIORITY_LIST) {
    if (seen.has(spec.provider)) continue;
    seen.add(spec.provider);
    triggerCatalogRefreshInBackground(spec);
  }
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server environment secrets.');
  }
  if (!cachedGeminiClient) {
    cachedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedGeminiClient;
}

export function getTtsGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server environment secrets.');
  }
  if (!cachedTtsGeminiClient) {
    cachedTtsGeminiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedTtsGeminiClient;
}

function normalizeSchemaForPrompt(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(normalizeSchemaForPrompt);
  }
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === 'description') continue;
      if (k === 'type' && typeof v === 'string') {
        out[k] = v.toLowerCase();
      } else {
        out[k] = normalizeSchemaForPrompt(v);
      }
    }
    return out;
  }
  return node;
}

function schemaToJsonSchemaNote(schema: Schema): string {
  return JSON.stringify(normalizeSchemaForPrompt(schema));
}

function computeMaxTokens(spec: FallbackModelSpec, schema: Schema): number {
  const keys = Object.keys((schema?.properties as Record<string, unknown>) || {});
  const isGroq = spec.provider === 'groq';
  if (keys.includes('coreFields') || keys.includes('specialtyFields')) {
    return isGroq ? 2400 : 3200;
  }
  if (keys.includes('arabic') && keys.includes('english')) {
    return isGroq ? 2200 : 3072;
  }
  if (keys.includes('completeness') && keys.includes('consistencyAndSafety')) {
    return isGroq ? 1800 : 2560;
  }
  if (keys.includes('subjective') && keys.includes('assessment')) {
    return isGroq ? 1500 : 2048;
  }
  return isGroq ? 1100 : 1600;
}

function extractBalancedJson(rawText: string): string {
  const cleaned = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (cleaned.startsWith('{') || cleaned.startsWith('[')) {
    return cleaned;
  }

  const firstObj = cleaned.indexOf('{');
  const firstArr = cleaned.indexOf('[');
  let startIdx = -1;
  if (firstObj >= 0 && firstArr >= 0) {
    startIdx = Math.min(firstObj, firstArr);
  } else {
    startIdx = Math.max(firstObj, firstArr);
  }
  if (startIdx < 0) return cleaned;

  const openChar = cleaned[startIdx];
  const closeChar = openChar === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escapeNext = false;

  for (let i = startIdx; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (escapeNext) {
      escapeNext = false;
      continue;
    }
    if (ch === '\\') {
      escapeNext = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (ch === openChar) depth++;
      else if (ch === closeChar) {
        depth--;
        if (depth === 0) {
          return cleaned.slice(startIdx, i + 1);
        }
      }
    }
  }
  return cleaned.slice(startIdx);
}

function parseJsonPayload<T>(rawText: string): T {
  const jsonStr = extractBalancedJson(rawText);
  return JSON.parse(jsonStr) as T;
}

/**
 * Validates parsed JSON output against the exact responseSchema across all providers
 * so every fallback model produces a structurally identical payload.
 */
function validateAgainstSchema(
  value: unknown,
  schema: Schema,
  path = 'root'
): { valid: boolean; reason?: string } {
  const schemaType = String(schema.type || '').toUpperCase();

  if (schemaType === 'OBJECT') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { valid: false, reason: `${path} must be an object` };
    }
    const obj = value as Record<string, unknown>;
    if (Array.isArray(schema.required)) {
      for (const reqKey of schema.required) {
        if (obj[reqKey] === undefined || obj[reqKey] === null) {
          return { valid: false, reason: `${path}.${reqKey} is required but missing` };
        }
      }
    }
    if (schema.properties) {
      for (const [propKey, propSchema] of Object.entries(schema.properties)) {
        if (obj[propKey] !== undefined && obj[propKey] !== null) {
          const res = validateAgainstSchema(obj[propKey], propSchema, `${path}.${propKey}`);
          if (!res.valid) return res;
        }
      }
    }
    return { valid: true };
  }

  if (schemaType === 'ARRAY') {
    if (!Array.isArray(value)) {
      return { valid: false, reason: `${path} must be an array` };
    }
    if (schema.items) {
      for (let i = 0; i < value.length; i++) {
        const res = validateAgainstSchema(value[i], schema.items, `${path}[${i}]`);
        if (!res.valid) return res;
      }
    }
    return { valid: true };
  }

  if (schemaType === 'STRING') {
    if (typeof value !== 'string') {
      return { valid: false, reason: `${path} must be a string` };
    }
    return { valid: true };
  }

  if (schemaType === 'BOOLEAN') {
    if (typeof value !== 'boolean') {
      return { valid: false, reason: `${path} must be a boolean` };
    }
    return { valid: true };
  }

  if (schemaType === 'NUMBER' || schemaType === 'INTEGER') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return { valid: false, reason: `${path} must be a finite number` };
    }
    return { valid: true };
  }

  return { valid: true };
}

async function invokeGoogleModel<T>(
  spec: FallbackModelSpec,
  req: StructuredAiRequest<T>
): Promise<T> {
  const ai = getGeminiClient();
  const thinkingLevel = spec.model.includes('3.6-flash') ? ThinkingLevel.LOW : ThinkingLevel.LOW;
  const timeoutMs = req.timeoutMs ?? REQUEST_TIMEOUT_MS;

  const runOnce = async (includeThinking: boolean): Promise<T> => {
    const controller = new AbortController();
    const timeoutPromise = new Promise<never>((_, reject) => {
      const timer = setTimeout(() => {
        controller.abort();
        reject(new ProviderCallError(`Google ${spec.model} timed out after ${timeoutMs}ms`, {
          statusCode: 408,
          isTimeout: true,
        }));
      }, timeoutMs);
      controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    });

    const apiPromise = ai.models.generateContent({
      model: spec.model,
      contents: req.prompt,
      config: {
        systemInstruction: req.systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: req.responseSchema,
        ...(includeThinking ? { thinkingConfig: { thinkingLevel } } : {}),
      },
    });

    const response = await Promise.race([apiPromise, timeoutPromise]);
    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      throw new ProviderCallError(`Google ${spec.model} returned empty JSON content.`, {
        isInvalidOutput: true,
      });
    }
    try {
      return parseJsonPayload<T>(rawText);
    } catch {
      throw new ProviderCallError(`Google ${spec.model} returned malformed JSON.`, {
        isInvalidOutput: true,
      });
    }
  };

  try {
    return await runOnce(true);
  } catch (err) {
    const classified = classifyCaughtError(err);
    if (
      classified.statusCode === 400 &&
      /thinkingConfig|thinkingLevel|thinking_budget/i.test(classified.message)
    ) {
      return await runOnce(false);
    }
    throw classified;
  }
}

async function invokeOpenAiCompatibleModel<T>(
  spec: FallbackModelSpec,
  req: StructuredAiRequest<T>
): Promise<T> {
  const apiKey = getApiKeyForEnv(spec.envKey);
  if (!apiKey) {
    throw new ProviderCallError(`${spec.envKey} is not configured.`, { statusCode: 401 });
  }

  const endpoint = `${spec.baseUrl!.replace(/\/+$/, '')}/chat/completions`;
  const systemMessage = `${req.systemInstruction}\n\nCRITICAL OUTPUT FORMAT: Return ONLY a single valid JSON object strictly conforming to this JSON Schema (include all required keys with accurate types, no markdown fences, no <think> blocks, no extra commentary):\n${schemaToJsonSchemaNote(req.responseSchema)}`;
  const maxTokens = req.maxTokensOverride ?? computeMaxTokens(spec, req.responseSchema);
  const timeoutMs = req.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const supportsGroqLowReasoning =
    spec.provider === 'groq' && /gpt-oss|qwen/i.test(spec.model);

  const executeFetch = async (
    useJsonResponseFormat: boolean,
    useLowReasoning: boolean
  ): Promise<T> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      };
      if (spec.provider === 'openrouter') {
        headers['HTTP-Referer'] = process.env.OPENROUTER_SITE_URL?.trim() || 'http://localhost:3000';
        headers['X-Title'] = 'Sanad Clinical Documentation Dashboard';
      }

      const body: Record<string, unknown> = {
        model: spec.model,
        temperature: 0.1,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: systemMessage },
          { role: 'user', content: req.prompt.trim() },
        ],
      };
      if (useJsonResponseFormat) {
        body.response_format = { type: 'json_object' };
      }
      if (useLowReasoning) {
        body.reasoning_effort = 'low';
      }

      const resp = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        const retryAfterMs =
          parseRetryAfterHeader(resp.headers.get('retry-after')) ??
          parseRetryAfterFromErrorBody(errText);
        throw new ProviderCallError(
          `${spec.providerLabel} (${spec.model}) HTTP ${resp.status}: ${errText.slice(0, 220)}`,
          { statusCode: resp.status, retryAfterMs }
        );
      }

      const json = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
      };
      const choice = json.choices?.[0];
      const content = choice?.message?.content;
      if (!content || !content.trim()) {
        throw new ProviderCallError(
          `${spec.providerLabel} (${spec.model}) returned empty content${choice?.finish_reason ? ` (finish_reason=${choice.finish_reason})` : ''}.`,
          { isInvalidOutput: true }
        );
      }

      try {
        return parseJsonPayload<T>(content);
      } catch {
        throw new ProviderCallError(
          `${spec.providerLabel} (${spec.model}) returned malformed JSON${choice?.finish_reason === 'length' ? ' (truncated at max_tokens)' : ''}.`,
          { isInvalidOutput: true }
        );
      }
    } catch (err) {
      throw classifyCaughtError(err);
    } finally {
      clearTimeout(timer);
    }
  };

  let useJsonMode = true;
  let useLowReasoning = supportsGroqLowReasoning;
  for (let cfgAttempt = 0; cfgAttempt < 3; cfgAttempt++) {
    try {
      return await executeFetch(useJsonMode, useLowReasoning);
    } catch (err) {
      const classified = classifyCaughtError(err);
      if (
        classified.statusCode === 400 &&
        useLowReasoning &&
        /reasoning_effort|reasoning/i.test(classified.message)
      ) {
        useLowReasoning = false;
        continue;
      }
      if (
        classified.statusCode === 400 &&
        useJsonMode &&
        /response_format|json_object|structured|unsupported/i.test(classified.message)
      ) {
        useJsonMode = false;
        continue;
      }
      throw classified;
    }
  }
  throw new ProviderCallError(`${spec.providerLabel} (${spec.model}) exhausted request parameter retries.`);
}

async function callSingleModelWithValidation<T>(
  spec: FallbackModelSpec,
  req: StructuredAiRequest<T>
): Promise<T> {
  const maxTransientAttempts = 2;
  let lastErr: ProviderCallError | null = null;

  for (let attempt = 1; attempt <= maxTransientAttempts; attempt++) {
    try {
      const parsed =
        spec.provider === 'google'
          ? await invokeGoogleModel<T>(spec, req)
          : await invokeOpenAiCompatibleModel<T>(spec, req);

      const schemaCheck = validateAgainstSchema(parsed, req.responseSchema);
      if (!schemaCheck.valid) {
        throw new ProviderCallError(
          `Schema validation failed for ${spec.providerLabel} (${spec.model}): ${schemaCheck.reason}`,
          { isInvalidOutput: true }
        );
      }

      if (req.validateOutput) {
        const clinicalCheck = req.validateOutput(parsed);
        if (!clinicalCheck.valid) {
          throw new ProviderCallError(
            `Clinical validation rejected ${spec.providerLabel} (${spec.model}): ${clinicalCheck.reason}`,
            { isInvalidOutput: true }
          );
        }
      }

      return parsed;
    } catch (err) {
      const classified = classifyCaughtError(err);
      lastErr = classified;

      // Immediate failover (no wasted retries) on rate limits (429), auth/suspended (401/403), 404, or timeout
      if (
        classified.isRateLimit ||
        classified.isAuthOrSuspended ||
        classified.isModelNotFound ||
        classified.isTimeout
      ) {
        throw classified;
      }

      // Transient 5xx / malformed JSON: 1 quick retry with jitter
      if (
        attempt < maxTransientAttempts &&
        (classified.isServerError || classified.isInvalidOutput)
      ) {
        const jitterMs = Math.floor(Math.random() * 120);
        const backoffMs = 250 * 2 ** (attempt - 1) + jitterMs;
        await new Promise((r) => setTimeout(r, backoffMs));
        continue;
      }

      throw classified;
    }
  }

  throw lastErr || new ProviderCallError(`Unknown failure on ${spec.model}`);
}

export async function generateStructuredJson<T>(
  req: StructuredAiRequest<T>
): Promise<StructuredAiResult<T>> {
  const attemptNotes: string[] = [];
  let attemptsCount = 0;

  for (const spec of FALLBACK_MODEL_PRIORITY_LIST) {
    const apiKey = getApiKeyForEnv(spec.envKey);
    if (!apiKey) {
      attemptNotes.push(`#${spec.priority} ${spec.providerLabel}/${spec.model}: skipped (${spec.envKey} unset)`);
      continue;
    }

    const provCd = isKeyInCooldown(providerCooldownKey(spec.provider));
    if (provCd.active) {
      attemptNotes.push(
        `#${spec.priority} ${spec.providerLabel}/${spec.model}: provider cooldown (${Math.ceil(provCd.remainingMs / 1000)}s)`
      );
      continue;
    }

    const modCd = isKeyInCooldown(modelCooldownKey(spec));
    if (modCd.active) {
      attemptNotes.push(
        `#${spec.priority} ${spec.providerLabel}/${spec.model}: model cooldown (${Math.ceil(modCd.remainingMs / 1000)}s)`
      );
      continue;
    }

    // Instant cached catalog check (never blocks inference on /models network fetches)
    const availability = getCachedCatalogAvailability(spec);
    if (!availability.available) {
      const reason = availability.reason || 'Unavailable in live catalog';
      recordFailureCooldown(modelCooldownKey(spec), MODEL_NOT_FOUND_COOLDOWN_MS, reason);
      attemptNotes.push(`#${spec.priority} ${spec.providerLabel}/${spec.model}: skipped (${reason})`);
      continue;
    }

    attemptsCount++;
    try {
      const data = await callSingleModelWithValidation<T>(spec, req);
      recordSuccess(spec);
      return {
        data,
        providerUsed: `${spec.providerLabel} (${spec.model})`,
        fallbackAttempts: attemptsCount,
      };
    } catch (err) {
      const classified = classifyCaughtError(err);

      if (classified.isAuthOrSuspended) {
        recordFailureCooldown(
          providerCooldownKey(spec.provider),
          AUTH_SUSPENDED_COOLDOWN_MS,
          classified.message
        );
      } else if (classified.isModelNotFound) {
        recordFailureCooldown(
          modelCooldownKey(spec),
          MODEL_NOT_FOUND_COOLDOWN_MS,
          classified.message
        );
      } else if (classified.isRateLimit) {
        recordFailureCooldown(
          modelCooldownKey(spec),
          BASE_RATE_LIMIT_COOLDOWN_MS,
          classified.message,
          classified.retryAfterMs
        );
      } else {
        recordFailureCooldown(
          modelCooldownKey(spec),
          BASE_SERVER_ERROR_COOLDOWN_MS,
          classified.message
        );
      }

      attemptNotes.push(
        `#${spec.priority} ${spec.providerLabel}/${spec.model}: ${classified.message}`
      );
    }
  }

  throw new Error(
    `All configured AI providers in the fallback chain were unavailable or failed:\n${attemptNotes.join('\n')}`
  );
}

export function getAvailableProviders(): {
  geminiConfigured: boolean;
  geminiTranscribeConfigured: boolean;
  geminiTtsConfigured: boolean;
  cerebrasConfigured: boolean;
  openrouterConfigured: boolean;
  openaiConfigured: boolean;
  openFdaMcpConfigured: boolean;
  groqConfigured: boolean;
  fallbackChain: Array<{
    priority: number;
    provider: FallbackProviderId;
    model: string;
    configured: boolean;
    inCooldown: boolean;
  }>;
} {
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasCerebras = Boolean(process.env.CEREBRAS_API_KEY?.trim());
  const hasGroq = Boolean(process.env.GROQ_API_KEY?.trim());
  const hasOpenRouter = Boolean(process.env.OPENROUTER_API_KEY?.trim());

  return {
    geminiConfigured: hasGemini,
    geminiTranscribeConfigured: hasGemini,
    geminiTtsConfigured: hasGemini,
    cerebrasConfigured: hasCerebras,
    openrouterConfigured: hasOpenRouter,
    openaiConfigured: Boolean(process.env.OPENAI_API_KEY?.trim()),
    openFdaMcpConfigured: Boolean(process.env.OPENFDA_MCP_URL?.trim()),
    groqConfigured: hasGroq,
    fallbackChain: FALLBACK_MODEL_PRIORITY_LIST.map((spec) => ({
      priority: spec.priority,
      provider: spec.provider,
      model: spec.model,
      configured: Boolean(getApiKeyForEnv(spec.envKey)),
      inCooldown:
        isKeyInCooldown(providerCooldownKey(spec.provider)).active ||
        isKeyInCooldown(modelCooldownKey(spec)).active,
    })),
  };
}

export { Type };
