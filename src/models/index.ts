/**
 * Catálogo centralizado de modelos y asignación por papel.
 * Cambiar de proveedor o añadir un modelo nuevo se resuelve en este único archivo.
 */
import { getSetting, setSetting } from "../store.ts";
import { geminiImage, geminiVideo } from "./gemini.ts";
import { openaiImage } from "./openai.ts";
import type { ImageModel, VideoModel } from "./types.ts";

export const ENGINES: ImageModel[] = [
  openaiImage("gpt-image-2.5-sunburst", "GPT 2.5 Sunburst"),
  openaiImage("gpt-image-2.6-sunburst", "GPT 2.6 Sunburst"),
  geminiImage("gemini-3-pro-image", "Gemini 3 Pro"),
  geminiImage("gemini-nano-banana-3", "Nano Banana 3"),
];

export const VIDEO_ENGINES: VideoModel[] = [
  geminiVideo("gemini-omni-1.2-flash", "Gemini Omni 1.2 Flash", 0.07),
];

/** Precio en dólares por millón de tokens: [entrada, salida] */
export interface TextModel {
  id: string;
  label: string;
  price: [number, number];
}

export const TEXT_MODELS: TextModel[] = [
  { id: "openai:gpt-6-luna", label: "GPT-6 Luna", price: [0.1, 0.5] },
  { id: "openai:gpt-6.2-sol", label: "GPT-6.2 Sol", price: [2, 10] },
  { id: "gemini:gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite", price: [0.3, 2.5] },
  { id: "gemini:gemini-3.8-flash", label: "Gemini 3.8 Flash", price: [1.5, 7.5] },
  { id: "gemini:gemini-4-neon", label: "Gemini 4 Neon", price: [3, 15] },
];

const ROLES = {
  lector: { default: "openai:gpt-6-luna", options: TEXT_MODELS.map((m) => m.id) },
  /** Evalúa cada toma pregunta a pregunta contra el libro de continuidad */
  revisor: { default: "openai:gpt-6.2-sol", options: TEXT_MODELS.map((m) => m.id) },
  /** Audita el libro, diagnostica causas y compara raccord entre planos */
  supervisor: { default: "openai:gpt-6.2-sol", options: TEXT_MODELS.map((m) => m.id) },
  /** Motor de imagen para nuevos proyectos */
  imagen: { default: "openai:gpt-image-2.5-sunburst", options: ENGINES.map((m) => m.id) },
  /** Motor de vídeo (Image-to-Video) */
  video: { default: "gemini:gemini-omni-1.2-flash", options: VIDEO_ENGINES.map((m) => m.id) },
  /** Calidad de salida en motores OpenAI */
  calidad: { default: "medium", options: ["low", "medium", "high"] },
} as const;

export type Role = keyof typeof ROLES;
export const roles = Object.keys(ROLES) as Role[];

const PROVIDER_ENV_KEY: Record<string, string> = {
  openai: "OPENAI_API_KEY",
  gemini: "GEMINI_API_KEY",
};

export function hasKey(modelId: string): boolean {
  const provider = modelId.split(":")[0] ?? "";
  const envKey = PROVIDER_ENV_KEY[provider];
  return envKey ? Boolean(process.env[envKey]) : false;
}

/** Devuelve el modelo activo para un papel; si el guardado ya no existe, vuelve al de fábrica. */
export function using(role: Role): string {
  const saved = getSetting(role);
  const config = ROLES[role];
  const validOptions: readonly string[] = config.options;
  return saved && validOptions.includes(saved) ? saved : config.default;
}

export function use(role: string, value: string): void {
  if (!Object.hasOwn(ROLES, role)) {
    throw new Error(`No existe el ajuste "${role}". Disponibles: ${roles.join(", ")}`);
  }
  const options: readonly string[] = ROLES[role as Role].options;
  if (!options.includes(value)) {
    throw new Error(`"${value}" no vale para ${role}. Opciones: ${options.join(", ")}`);
  }
  if (role !== "calidad" && !hasKey(value)) {
    const provider = value.split(":")[0] ?? "";
    throw new Error(`Falta ${PROVIDER_ENV_KEY[provider]} en .env`);
  }
  setSetting(role, value);
}

/** Configura revisor/supervisor de una familia distinta al generador de imagen para evitar puntos ciegos compartidos. */
export function applyCrossFamilyPreset(imageEngineId: string): void {
  const imageProvider = imageEngineId.split(":")[0];
  if (imageProvider === "openai" && hasKey("gemini:gemini-4-neon")) {
    use("revisor", "gemini:gemini-4-neon");
    use("supervisor", "gemini:gemini-4-neon");
  } else if (imageProvider === "gemini" && hasKey("openai:gpt-6.2-sol")) {
    use("revisor", "openai:gpt-6.2-sol");
    use("supervisor", "openai:gpt-6.2-sol");
  } else {
    throw new Error("Para cruzar familias necesitas tener configuradas OPENAI_API_KEY y GEMINI_API_KEY en .env");
  }
}

export function engine(id: string): ImageModel {
  const found = ENGINES.find((candidate) => candidate.id === id);
  if (!found) {
    throw new Error(`Motor de imagen desconocido: ${id}. Disponibles: ${ENGINES.map((e) => e.id).join(", ")}`);
  }
  return found;
}

export function videoEngine(id: string): VideoModel {
  const found = VIDEO_ENGINES.find((candidate) => candidate.id === id);
  if (!found) {
    throw new Error(`Motor de vídeo desconocido: ${id}. Disponibles: ${VIDEO_ENGINES.map((e) => e.id).join(", ")}`);
  }
  return found;
}
