import { z } from "zod";

/* ---------- Lo que el LLM extrae del guion ---------- */

export const Point = z.object({ x: z.number(), y: z.number() });

export const Entity = z.object({
  id: z.string().describe("slug corto en minúsculas, p. ej. 'elena'"),
  kind: z.enum(["character", "prop", "location"]),
  name: z.string(),
  description: z.string().describe("Aspecto visual completo y permanente: edad, pelo, ropa, color, material. Sin acciones."),
  fixed: z.boolean().describe("true solo para atrezzo instalado en el lugar (un reloj colgado). Existe en todos los planos aunque el guion lo cite en uno."),
  landmark: z.boolean().describe("true si es tan grande o está tan a la vista que sale siempre que la cámara apunta hacia él, aunque el plano no lo cite (un tren parado, un reloj colgado). false para objetos de mano y personajes"),
  span: Point.describe("Cuánto ocupa en planta, en metros, a lo ancho (x) y a lo hondo (y). El lado largo sigue la dirección en que está colocado: un tren de 40 m sobre una vía norte-sur es {x:3,y:40}; sobre una vía este-oeste, {x:40,y:3}"),
});

export const ImpliedDetail = z.object({
  entityId: z.string(),
  detail: z.string().describe("Rasgo visual que falta en la ficha y que un plano da por hecho"),
  shot: z.number().int(),
  evidence: z.string().describe("Cita literal del guion"),
});

export const StateEvent = z.object({
  shot: z.number().int(),
  entityId: z.string(),
  state: z.string().nullable().describe("Estado desde este plano hasta que otro evento lo cambie. null si solo cambia la posición"),
  hidden: z.boolean().describe("true si desde aquí deja de verse (guardado dentro de algo, se ha ido)"),
  position: Point.nullable().describe("Posición en planta desde este plano. null si no se mueve"),
  evidence: z.string(),
});

export const Shot = z.object({
  number: z.number().int(),
  type: z.string().describe("Tal como lo nombra el guion"),
  size: z.enum(["wide", "medium", "close"]),
  action: z.string().describe("Qué ocurre, nombrando a personajes y objetos por su nombre. SIN describir ropa, colores ni materiales: eso vive en las fichas"),
  sourceText: z.string().describe("Descripción literal del plano en el guion"),
  light: z.string(),
  camera: z.object({
    description: z.string(),
    overhead: z.boolean(),
    position: Point,
    lookAt: Point,
  }),
  visible: z.array(z.string()).describe("ids de personajes y objetos que se ven"),
  gaze: z.object({ who: z.string(), target: z.string() }).nullable(),
});

export const Script = z.object({
  title: z.string(),
  look: z.string(),
  rules: z.array(z.string()).describe("Prohibiciones y normas visuales de producción, p. ej. 'sin texto legible'"),
  sequence: z.string(),
  timeOfDay: z.string(),
  stage: z.object({ width: z.number(), depth: z.number(), description: z.string() }),
  entities: z.array(Entity),
  implied: z.array(ImpliedDetail),
  events: z.array(StateEvent),
  shots: z.array(Shot),
});

/* ---------- Lo que produce la app ---------- */

export type Point = z.infer<typeof Point>;
export type Entity = z.infer<typeof Entity>;
export type Shot = z.infer<typeof Shot>;
export type Script = z.infer<typeof Script>;

/** "basic": solo fichas y texto del guion. "full": con libro de continuidad, planta y revisor. */
export type Mode = "basic" | "full";
export type Heading = "N" | "NE" | "E" | "SE" | "S" | "SO" | "O" | "NO";

export interface Reference {
  /** id de la entidad, o "anden@N" para una vista del lugar */
  id: string;
  entityId: string;
  label: string;
  file: string;
  /** Huella de lo que se pidió: si ya no coincide con la actual, la ficha está desfasada */
  fingerprint: string;
  usd: number;
}

export interface Check { id: string; question: string }
export interface Verdict extends Check { result: "ok" | "fallo" | "no_visible"; reason: string }

export interface Take {
  id: string;
  mode: Mode;
  engine: string;
  kind: "generado" | "corregido" | "a mano" | "actualizado";
  file: string;
  prompt: string;
  refs: string[];
  fingerprint: string;
  note?: string;
  verdicts: Verdict[];
  usd: number;
  seconds: number;
}

export interface Project {
  script: Script;
  engine: string;
  refs: Record<string, Reference>;
  refsApproved: boolean;
  takes: Record<number, Take[]>;
  selected: Record<Mode, Record<number, string>>;
  textUsd: number;
}
