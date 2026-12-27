import { GoogleGenAI } from "@google/genai";
import type { ImageModel } from "./types.ts";

/** Dólares por millón de tokens: entrada, salida */
const PRICE: Record<string, [number, number]> = { "gemini-3-pro-image": [2, 120], "gemini-nano-banana-3": [1.5, 30] };

export function geminiImage(model: string, label: string): ImageModel {
  return {
    id: `gemini:${model}`, label, maxRefs: 14,
    async generate({ prompt, refs, aspect }) {
      const client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const r = await client.models.generateContent({
        model,
        contents: [{ role: "user", parts: [...refs.map((f) => ({ inlineData: { data: f.data.toString("base64"), mimeType: f.mime } })), { text: prompt }] }],
        config: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: aspect, imageSize: "1K" } },
      });
      const data = r.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData?.data;
      if (!data) throw new Error(`Gemini no devolvió imagen (${r.candidates?.[0]?.finishReason ?? "sin motivo"})`);
      const [input, out] = PRICE[model] ?? [NaN, NaN];
      const u = r.usageMetadata;
      return { data: Buffer.from(data, "base64"), usd: ((u?.promptTokenCount ?? 0) * input + ((u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0)) * out) / 1e6 };
    },
  };
}
