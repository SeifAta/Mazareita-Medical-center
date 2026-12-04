import { GoogleGenAI, ThinkingLevel, Type, type Schema } from '@google/genai';

export interface StructuredAiRequest {
  systemInstruction: string;
  prompt: string;
  responseSchema: Schema;
  preferredProvider?: 'gemini' | 'openai';
}

export interface StructuredAiResult<T> {
  data: T;
  providerUsed: string;
}

let cachedGeminiClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured in server environment secrets.'
    );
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

function schemaToJsonSchemaNote(schema: Schema): string {
  return JSON.stringify(schema);
}

async function callOpenAiCompatible<T>(
  req: StructuredAiRequest
): Promise<StructuredAiResult<T>> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is not configured.');
  }
  const baseUrl = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35000);
  try {
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: `${req.systemInstruction}\n\nReturn valid JSON strictly matching this schema:\n${schemaToJsonSchemaNote(req.responseSchema)}`,
          },
          { role: 'user', content: req.prompt },
        ],
      }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new Error(`OpenAI provider error HTTP ${resp.status}: ${errBody.slice(0, 200)}`);
    }

    const json = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('OpenAI provider returned empty response content.');
    }
    return {
      data: JSON.parse(content) as T,
      providerUsed: `OpenAI (${model})`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function generateStructuredJson<T>(
  req: StructuredAiRequest
): Promise<StructuredAiResult<T>> {
  if (req.preferredProvider === 'openai' && process.env.OPENAI_API_KEY) {
    return callOpenAiCompatible<T>(req);
  }

  const ai = getGeminiClient();
  const model = process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite';
  const maxAttempts = 2;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: req.prompt,
        config: {
          systemInstruction: req.systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: req.responseSchema,
          ...(model === 'gemini-3.1-flash-lite'
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } }
            : {}),
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error('AI model returned an empty JSON payload.');
      }

      const parsed = JSON.parse(rawText) as T;
      return {
        data: parsed,
        providerUsed: `Gemini (${model})`,
      };
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 600 * attempt));
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('AI generation failed.');
}

export function getAvailableProviders(): {
  geminiConfigured: boolean;
  openaiConfigured: boolean;
  openFdaMcpConfigured: boolean;
  groqConfigured: boolean;
} {
  return {
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    openaiConfigured: Boolean(process.env.OPENAI_API_KEY),
    openFdaMcpConfigured: Boolean(process.env.OPENFDA_MCP_URL),
    groqConfigured: Boolean(process.env.GROQ_API_KEY?.trim()),
  };
}

export { Type };
