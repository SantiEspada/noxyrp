import type { ImageModel } from "./types.ts";
import { geminiImage } from "./gemini.ts";
import { openaiImage } from "./openai.ts";

export const ENGINES: ImageModel[] = [
  openaiImage("gpt-image-2.5-sunburst", "GPT 2.5 Sunburst"),
  geminiImage("gemini-3-pro-image", "Gemini 3 Pro"),
  geminiImage("gemini-nano-banana-3", "Nano Banana 3"),
];
export const DEFAULT_ENGINE = process.env.IMAGE_ENGINE ?? "openai:gpt-image-2.5-sunburst";

export function engine(id: string): ImageModel {
  const m = ENGINES.find((e) => e.id === id);
  if (!m) throw new Error(`Motor desconocido: ${id}. Disponibles: ${ENGINES.map((e) => e.id).join(", ")}`);
  return m;
}
