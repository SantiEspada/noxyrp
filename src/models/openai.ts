import OpenAI, { toFile } from "openai";
import type { ImageModel } from "./types.ts";

const SIZE = { "16:9": "1536x864", "3:2": "1536x1024" } as const;
/** Dólares por millón de tokens: texto de entrada, imagen de entrada, imagen de salida */
const PRICE: Record<string, [number, number, number]> = { "gpt-image-2.5-sunburst": [5, 8, 30] };

export function openaiImage(model: string, label: string): ImageModel {
  return {
    id: `openai:${model}`, label, maxRefs: 16,
    async generate({ prompt, refs, aspect }) {
      const client = new OpenAI({ maxRetries: 4, timeout: 6 * 60_000 });
      const common = { model, prompt, size: SIZE[aspect], quality: (process.env.IMAGE_QUALITY ?? "medium") as "low" | "medium" | "high", output_format: "jpeg" as const, output_compression: 92 };
      const r = refs.length
        ? await client.images.edit({ ...common, image: await Promise.all(refs.map((f, i) => toFile(f.data, `ref${i + 1}.jpg`, { type: f.mime }))) })
        : await client.images.generate(common);
      const b64 = r.data?.[0]?.b64_json;
      if (!b64) throw new Error("OpenAI no devolvió imagen");
      const [text, image, out] = PRICE[model] ?? [NaN, NaN, NaN];
      const u = r.usage;
      const usd = u ? (u.input_tokens_details.text_tokens * text + u.input_tokens_details.image_tokens * image + u.output_tokens * out) / 1e6 : NaN;
      return { data: Buffer.from(b64, "base64"), usd };
    },
  };
}
