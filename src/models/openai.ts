import OpenAI, { toFile } from "openai";
import { getSetting } from "../store.ts";
import type { ImageModel } from "./types.ts";

const ASPECT_TO_SIZE: Record<"16:9" | "3:2", "1536x864" | "1536x1024"> = {
  "16:9": "1536x864",
  "3:2": "1536x1024",
};

/** Dólares por millón de tokens: [texto entrada, imagen entrada, imagen salida] */
const PRICE_PER_MILLION: Record<string, [number, number, number]> = {
  "gpt-image-2.5-sunburst": [5, 8, 30],
  "gpt-image-2.6-sunburst": [5, 8, 30],
};

let cachedClient: OpenAI | undefined;
function getClient(): OpenAI {
  if (!cachedClient) {
    cachedClient = new OpenAI({ maxRetries: 4, timeout: 6 * 60_000 });
  }
  return cachedClient;
}

function extensionForMime(mime: string): string {
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  return "jpg";
}

export function openaiImage(model: string, label: string): ImageModel {
  return {
    id: `openai:${model}`,
    label,
    maxRefs: 16,
    async generate({ prompt, refs, aspect }) {
      const client = getClient();
      const quality = (getSetting("calidad") ?? "medium") as "low" | "medium" | "high";
      const common = {
        model,
        prompt,
        size: ASPECT_TO_SIZE[aspect],
        quality,
        output_format: "jpeg" as const,
        output_compression: 92,
      };

      const response = refs.length
        ? await client.images.edit({
            ...common,
            image: await Promise.all(
              refs.map((ref, index) =>
                toFile(ref.data, `ref${index + 1}.${extensionForMime(ref.mime)}`, { type: ref.mime }),
              ),
            ),
          })
        : await client.images.generate(common);

      const base64 = response.data?.[0]?.b64_json;
      if (!base64) {
        throw new Error("OpenAI no devolvió ninguna imagen");
      }

      const [textPrice, imagePrice, outputPrice] = PRICE_PER_MILLION[model] ?? [0, 0, 0];
      const usage = response.usage;
      const computedUsd = usage
        ? (usage.input_tokens_details.text_tokens * textPrice +
            usage.input_tokens_details.image_tokens * imagePrice +
            usage.output_tokens * outputPrice) /
          1e6
        : 0;

      return {
        data: Buffer.from(base64, "base64"),
        usd: Number.isFinite(computedUsd) ? computedUsd : 0,
      };
    },
  };
}
