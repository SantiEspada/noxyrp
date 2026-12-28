export type Mode = "basic" | "full";
export type TabId = "storyboard" | "fichas" | "continuidad" | "comparar" | "ajustes";

export interface Point {
  x: number;
  y: number;
}

export interface Entity {
  id: string;
  kind: "character" | "prop" | "location";
  name: string;
  description: string;
  fixed: boolean;
  landmark: boolean;
  elevation: "ground" | "mid" | "overhead";
  span: Point;
}

export interface ImpliedDetail {
  entityId: string;
  detail: string;
  shot: number;
  evidence: string;
}

export interface StateEvent {
  shot: number;
  entityId: string;
  state: string | null;
  stateKey?: string | null;
  hidden: boolean;
  position: Point | null;
  facing: string | null;
  evidence: string;
}

export interface Shot {
  number: number;
  type: string;
  size: "wide" | "medium" | "close";
  action: string;
  sourceText: string;
  light: string;
  camera: {
    description: string;
    overhead: boolean;
    position: Point;
    lookAt: Point;
  };
  visible: string[];
  gaze: { who: string; target: string } | null;
}

export interface Script {
  title: string;
  style: string;
  look: string;
  rules: string[];
  sequence: string;
  timeOfDay: string;
  stage: { width: number; depth: number; description: string };
  entities: Entity[];
  implied: ImpliedDetail[];
  events: StateEvent[];
  shots: Shot[];
}

export interface Reference {
  id: string;
  entityId: string;
  label: string;
  file: string;
  fingerprint: string;
  issue?: string;
  usd: number;
}

export interface Verdict {
  id: string;
  question: string;
  required?: boolean;
  against?: number;
  result: "ok" | "fallo" | "no_visible";
  reason: string;
  dismissed?: boolean;
}

export interface Annotation {
  kind: "box" | "arrow" | "pin";
  x: number;
  y: number;
  x2?: number;
  y2?: number;
  label: string;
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
  patch?: {
    text: string | null;
    position: Point | null;
    lookAt: Point | null;
    facing: string | null;
    evidence: string;
  };
}

export interface Project {
  id: number;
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

export interface EntityState {
  state: string | null;
  stateKey?: string | null;
  since: number;
  hidden: boolean;
  position: Point | null;
  facing?: string;
}

export interface ShotFactsDTO {
  number: number;
  visible: string[];
  background: string[];
  outOfFrame: string[];
  nearby: string[];
  state: Record<string, EntityState>;
  staging: string[];
  warnings: string[];
}

export interface ModelOption {
  id: string;
  label: string;
  ready: boolean;
}

export interface VideoModelOption extends ModelOption {
  maxDurationSeconds: number;
  pricePerSecondUsd: number;
}

export interface CostBreakdown {
  total: number;
  refs: number;
  shots: number;
  textAndReview: number;
  videos: number;
  byShot: Record<number, { selectedTakeUsd: number; allTakesUsd: number; videoUsd: number }>;
}

export interface JobState {
  title: string;
  log: string[];
  error?: string;
  done: boolean;
  cancelled?: boolean;
  startedAt?: number;
}

export interface RefSpecDTO {
  id: string;
  entityId: string;
  kind: "location" | "character" | "prop" | "state";
  label: string;
  stateKey?: string;
}

export interface ProjectSummary {
  id: number;
  title: string;
  engine: string;
  updated: string;
}

export interface ApiPayload {
  project: Project | null;
  engines: ModelOption[];
  videoEngines: VideoModelOption[];
  texts: ModelOption[];
  settings: Record<string, string>;
  projects: ProjectSummary[];
  job: JobState | null;
  usd?: number;
  costs?: CostBreakdown;
  specs?: RefSpecDTO[];
  staleRefs?: string[];
  staleShots?: number[];
  facts?: ShotFactsDTO[];
}
