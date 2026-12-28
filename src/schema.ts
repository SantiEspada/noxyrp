import { z } from "zod";

/* ---------- Datos que el LLM extrae del guion ---------- */

export const Point = z.object({
  x: z.number(),
  y: z.number(),
});

export const Heading = z.enum(["N", "NE", "E", "SE", "S", "SO", "O", "NO"]);

export const Elevation = z.enum(["ground", "mid", "overhead"]);

export const Entity = z.object({
  id: z.string().describe("Slug corto en minúsculas, p. ej. 'elena'"),
  kind: z.enum(["character", "prop", "location"]),
  name: z.string(),
  description: z
    .string()
    .describe("Aspecto visual completo y permanente: edad, pelo, ropa, color, material. Sin acciones."),
  fixed: z
    .boolean()
    .describe(
      "true solo para atrezzo instalado en el lugar (una lámpara de techo, un reloj colgado). Existe en todos los planos aunque el guion lo cite en uno.",
    ),
  landmark: z
    .boolean()
    .describe(
      "true si es tan grande o prominente que aparece siempre que la cámara apunta hacia él, aunque el plano no lo cite (un tren, un piano, una lámpara de techo). false para personajes y objetos de mano.",
    ),
  elevation: Elevation.describe(
    "Altura aproximada: 'ground' en el suelo, 'mid' a altura de mesa o persona, 'overhead' colgado del techo o muy por encima de la cabeza.",
  ),
  span: Point.describe(
    "Cuánto ocupa en planta, en metros, a lo ancho (x) y a lo hondo (y). El lado largo sigue la orientación del objeto.",
  ),
});

export const ImpliedDetail = z.object({
  entityId: z.string(),
  detail: z.string().describe("Rasgo visual permanente que falta en la ficha y que un plano da por hecho"),
  shot: z.number().int(),
  evidence: z.string().describe("Cita literal del guion"),
});

export const StateEvent = z.object({
  shot: z.number().int(),
  entityId: z.string(),
  state: z
    .string()
    .nullable()
    .describe("Estado visible desde este plano hasta que otro evento lo cambie. null si solo cambia la posición."),
  stateKey: z
    .string()
    .nullable()
    .describe(
      "Clave corta en minúsculas (p. ej. 'rota', 'mojada', 'abierta') SOLO si el objeto sufre un cambio físico permanente que justifique una ficha visual derivada. null en caso contrario.",
    ),
  hidden: z
    .boolean()
    .describe("true desde el primer plano en que YA no se ve (guardado dentro de algo, o se ha marchado)."),
  position: Point.nullable().describe("Posición en planta desde este plano. null si no se mueve."),
  facing: Heading.nullable().describe(
    "Hacia dónde apunta en planta su parte delantera, solo para cosas con delante y detrás (un tren, un sofá). null en caso contrario.",
  ),
  evidence: z.string(),
});

export const Shot = z.object({
  number: z.number().int(),
  type: z.string().describe("Tipo de plano tal como lo nombra el guion"),
  size: z.enum(["wide", "medium", "close"]),
  action: z
    .string()
    .describe("Qué ocurre nombrando personajes y objetos por su nombre. Sin describir ropa, colores ni materiales."),
  sourceText: z.string().describe("Descripción literal del plano en el guion"),
  light: z.string(),
  camera: z.object({
    description: z.string(),
    overhead: z.boolean(),
    position: Point,
    lookAt: Point,
  }),
  visible: z.array(z.string()).describe("IDs de personajes y objetos visibles en este plano"),
  gaze: z.object({ who: z.string(), target: z.string() }).nullable(),
});

export const Script = z.object({
  title: z.string(),
  style: z
    .string()
    .describe("Técnica visual en pocas palabras: 'fotorrealista', 'animación 2D', 'acuarela'. 'fotorrealista' si no se indica."),
  look: z.string(),
  rules: z.array(z.string()).describe("Prohibiciones y normas visuales de producción, p. ej. 'sin texto legible'"),
  sequence: z.string(),
  timeOfDay: z.string(),
  stage: z.object({
    width: z.number(),
    depth: z.number(),
    description: z.string(),
  }),
  entities: z.array(Entity),
  implied: z.array(ImpliedDetail),
  events: z.array(StateEvent),
  shots: z.array(Shot),
});

/* ---------- Tipos inferidos y estado de la aplicación ---------- */

export type Point = z.infer<typeof Point>;
export type Heading = z.infer<typeof Heading>;
export type Elevation = z.infer<typeof Elevation>;
export type Entity = z.infer<typeof Entity>;
export type ImpliedDetail = z.infer<typeof ImpliedDetail>;
export type StateEvent = z.infer<typeof StateEvent>;
export type Shot = z.infer<typeof Shot>;
export type Script = z.infer<typeof Script>;

/** "basic": solo fichas y texto literal del guion. "full": con libro de continuidad, planta y revisor. */
export type Mode = "basic" | "full";

export const Annotation = z.object({
  kind: z.enum(["box", "arrow", "pin"]),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  x2: z.number().min(0).max(1).optional(),
  y2: z.number().min(0).max(1).optional(),
  label: z.string().default(""),
});
export type Annotation = z.infer<typeof Annotation>;

export interface Reference {
  /** ID de entidad ('elena'), vista del lugar ('anden@S') o estado derivado ('taza#rota') */
  id: string;
  entityId: string;
  label: string;
  file: string;
  /** Huella de los datos que originaron esta ficha: si cambia, queda marcada como desfasada */
  fingerprint: string;
  /** Aviso pendiente si el revisor siguió detectando un problema en la ficha */
  issue?: string;
  usd: number;
}

export interface Check {
  id: string;
  question: string;
  /** Si no se ve, cuenta como fallo y no como duda */
  required?: boolean;
  /** Pregunta de raccord comparada contra otro plano */
  against?: number;
}

export interface Verdict extends Check {
  result: "ok" | "fallo" | "no_visible";
  reason: string;
  /** Marcado por el director como falso positivo o aceptable */
  dismissed?: boolean;
}

export interface Take {
  id: string;
  mode: Mode;
  engine: string;
  reviewer?: string;
  kind: "generado" | "corregido" | "a mano" | "actualizado";
  file: string;
  prompt: string;
  refs: string[];
  fingerprint: string;
  note?: string;
  annotations?: Annotation[];
  verdicts: Verdict[];
  usd: number;
  seconds: number;
}

export interface VideoTake {
  id: string;
  shotNumber: number;
  engine: string;
  file: string;
  prompt: string;
  durationSeconds: number;
  sourceTakeId: string;
  usd: number;
  seconds: number;
  createdAt: string;
}

/** Cambio en el libro de continuidad o planta hecho o propuesto por el supervisor. */
export interface Repair {
  by: "lectura" | "revisor";
  shot: number | null;
  target: "descripcion" | "estado" | "posicion" | "orientacion" | "camara" | "ficha";
  entityId: string | null;
  before: string;
  after: string;
  reason: string;
  status: "aplicado" | "propuesto" | "rechazado" | "descartado";
  why?: string;
  /** Datos estructurados del patch para poder aplicarlo con un clic desde la interfaz */
  patch?: {
    text: string | null;
    position: Point | null;
    lookAt: Point | null;
    facing: Heading | null;
    evidence: string;
  };
}

export interface Project {
  id: number;
  /** Texto íntegro del guion original, para contrastar citas al reparar el libro */
  source?: string;
  repairs?: Repair[];
  script: Script;
  engine: string;
  refs: Record<string, Reference>;
  refsApproved: boolean;
  takes: Record<number, Take[]>;
  selected: Record<Mode, Record<number, string>>;
  videos?: Record<number, VideoTake[]>;
  selectedVideos?: Record<number, string>;
  textUsd: number;
}
