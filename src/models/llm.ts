/**
 * Cliente unificado de LLM multimodal con salida estructurada y validada por Zod.
 * Lo utilizan la lectura del guion, el revisor de continuidad y el supervisor.
 */
import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import { z } from "zod";
import { TEXT_MODELS, using } from "./index.ts";
import type { RefImage } from "./types.ts";

interface RawAnswer {
  value: unknown;
  inputTokens: number;
  outputTokens: number;
}

type ProviderAsk = (
  model: string,
  schema: z.ZodType,
  systemPrompt: string,
  userText: string,
  images: RefImage[],
) => Promise<RawAnswer>;

let openaiClient: OpenAI | undefined;
let geminiClient: GoogleGenAI | undefined;

function getOpenAI(): OpenAI {
  if (!openaiClient) {
    openaiClient = new OpenAI({ maxRetries: 4, timeout: 5 * 60_000 });
  }
  return openaiClient;
}

function getGemini(): GoogleGenAI {
  if (!geminiClient) {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new Error("Falta GEMINI_API_KEY en .env (revisa que no esté comentada con # y reinicia el servidor)");
    }
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { timeout: 5 * 60_000, retryOptions: { attempts: 5 } },
    });
  }
  return geminiClient;
}

const askOpenAI: ProviderAsk = async (model, schema, systemPrompt, userText, images) => {
  const response = await getOpenAI().chat.completions.parse({
    model,
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: [
          ...images.map((image) => ({
            type: "image_url" as const,
            image_url: {
              url: `data:${image.mime};base64,${image.data.toString("base64")}`,
              detail: "high" as const,
            },
          })),
          { type: "text" as const, text: userText },
        ],
      },
    ],
    response_format: zodResponseFormat(schema, "respuesta"),
  });

  const message = response.choices[0]?.message;
  if (message?.refusal) {
    throw new Error(`${model} rechazó la petición: ${message.refusal}`);
  }

  return {
    value: message?.parsed,
    inputTokens: response.usage?.prompt_tokens ?? 0,
    outputTokens: response.usage?.completion_tokens ?? 0,
  };
};

function parseJsonSafely(text: string | undefined): unknown {
  if (!text) return undefined;
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(cleaned);
  } catch {
    return undefined;
  }
}

const askGemini: ProviderAsk = async (model, schema, systemPrompt, userText, images) => {
  const response = await getGemini().models.generateContent({
    model,
    contents: [
      {
        role: "user",
        parts: [
          ...images.map((image) => ({
            inlineData: { data: image.data.toString("base64"), mimeType: image.mime },
          })),
          { text: userText },
        ],
      },
    ],
    config: {
      systemInstruction: systemPrompt,
      responseMimeType: "application/json",
      responseJsonSchema: z.toJSONSchema(schema),
    },
  });

  const usage = response.usageMetadata;
  return {
    value: parseJsonSafely(response.text),
    inputTokens: usage?.promptTokenCount ?? 0,
    outputTokens: (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
  };
};

export async function ask<T extends z.ZodType>(
  role: "lector" | "revisor" | "supervisor",
  schema: T,
  systemPrompt: string,
  userText: string,
  images: RefImage[] = [],
): Promise<{ value: z.infer<T>; usd: number }> {
  const modelId = using(role);
  const separator = modelId.indexOf(":");
  const provider = modelId.slice(0, separator);
  const modelName = modelId.slice(separator + 1);

  const runner = provider === "gemini" ? askGemini : askOpenAI;
  const raw = await runner(modelName, schema, systemPrompt, userText, images);

  const parsed = schema.safeParse(raw.value);
  if (!parsed.success) {
    throw new Error(`${modelName} no devolvió una respuesta válida según el esquema esperado`);
  }

  const catalogEntry = TEXT_MODELS.find((entry) => entry.id === modelId);
  const [inputPrice, outputPrice] = catalogEntry?.price ?? [0, 0];
  const usd = (raw.inputTokens * inputPrice + raw.outputTokens * outputPrice) / 1e6;

  return {
    value: parsed.data,
    usd: Number.isFinite(usd) ? usd : 0,
  };
}
