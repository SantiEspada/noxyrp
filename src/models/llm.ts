/** Un LLM multimodal con salida validada por esquema. Lo usan la lectura del guion y el revisor. */
import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import type { z } from "zod";
import type { RefImage } from "./types.ts";

const PRICE: Record<string, [number, number]> = { "gpt-6-luna": [0.1, 0.5] };

export async function ask<T extends z.ZodType>(model: string, schema: T, system: string, text: string, images: RefImage[] = []): Promise<{ value: z.infer<T>; usd: number }> {
  const client = new OpenAI({ maxRetries: 4, timeout: 5 * 60_000 });
  const r = await client.chat.completions.parse({
    model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: [
        ...images.map((i) => ({ type: "image_url" as const, image_url: { url: `data:${i.mime};base64,${i.data.toString("base64")}`, detail: "high" as const } })),
        { type: "text" as const, text },
      ] },
    ],
    response_format: zodResponseFormat(schema, "respuesta"),
  });
  const value = r.choices[0]?.message.parsed;
  if (!value) throw new Error(`${model} no devolvió una respuesta válida`);
  const [input, output] = PRICE[model] ?? [0, 0];
  return { value: value as z.infer<T>, usd: ((r.usage?.prompt_tokens ?? 0) * input + (r.usage?.completion_tokens ?? 0) * output) / 1e6 };
}
