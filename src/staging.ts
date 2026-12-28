/**
 * Geometría de la planta de rodaje (2D).
 *
 * A partir de las coordenadas en metros (x crece hacia el este, y hacia el sur),
 * calcula de forma determinista:
 * - en qué lado del cuadro cae cada sujeto,
 * - hacia qué borde mira un personaje (raccord de miradas),
 * - hacia dónde apunta un vehículo u objeto con delante/detrás,
 * - si una cámara salta el eje de 180°,
 * - y qué vista del lugar conviene reutilizar.
 */
import type { Heading, Point, Shot } from "./schema.ts";

const HALF_FOV: Record<Shot["size"], number> = {
  wide: 0.6,
  medium: 0.4,
  close: 0.25,
};

const HEADING_RING: Heading[] = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];

const HEADING_VECTOR: Record<Heading, Point> = {
  N: { x: 0, y: -1 },
  NE: { x: 1, y: -1 },
  E: { x: 1, y: 0 },
  SE: { x: 1, y: 1 },
  S: { x: 0, y: 1 },
  SO: { x: -1, y: 1 },
  O: { x: -1, y: 0 },
  NO: { x: -1, y: -1 },
};

export interface Seen {
  /** Posición horizontal normalizada: -1 borde izquierdo, 0 centro, +1 borde derecho */
  x: number;
  /** Profundidad en metros por delante de la cámara */
  depth: number;
}

/** Vector unitario de dirección de cámara y su perpendicular hacia la derecha en pantalla. */
function cameraBasis(shot: Shot): { forward: Point; right: Point } {
  const { position, lookAt } = shot.camera;
  const dx = lookAt.x - position.x;
  const dy = lookAt.y - position.y;
  const length = Math.hypot(dx, dy) || 1;
  const forward = { x: dx / length, y: dy / length };
  const right = { x: -forward.y, y: forward.x };
  return { forward, right };
}

/** Proyecta un punto de la planta a pantalla. Devuelve null si queda detrás o fuera de cuadro. */
export function project(shot: Shot, point: Point): Seen | null {
  const { position } = shot.camera;
  const { forward, right } = cameraBasis(shot);
  const dx = point.x - position.x;
  const dy = point.y - position.y;

  const depth = dx * forward.x + dy * forward.y;
  if (depth <= 0.1) return null;

  const lateral = dx * right.x + dy * right.y;
  const x = lateral / depth / Math.tan(HALF_FOV[shot.size]);
  return Math.abs(x) <= 1.15 ? { x, depth } : null;
}

/**
 * Proyecta un objeto con extensión en planta (`span`).
 * Un tren o una mesa larga se ven si cualquier tramo entra en el cono de visión,
 * aunque su centro quede fuera.
 */
export function projectSpan(shot: Shot, center: Point, span: Point): Seen | null {
  const direct = project(shot, center);
  if (direct) return direct;

  const samples: Seen[] = [];
  for (let i = 0; i <= 40; i++) {
    const offset = i / 40 - 0.5;
    const sample = project(shot, {
      x: center.x + span.x * offset,
      y: center.y + span.y * offset,
    });
    if (sample) samples.push(sample);
  }
  return samples[Math.floor(samples.length / 2)] ?? null;
}

/** Orientación cardinal (8 rumbos) hacia la que apunta la cámara. */
export function heading(shot: Shot): Heading {
  const dx = shot.camera.lookAt.x - shot.camera.position.x;
  const dy = shot.camera.lookAt.y - shot.camera.position.y;
  const compass: Heading[] = ["E", "SE", "S", "SO", "O", "NO", "N", "NE"];
  const index = (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8;
  return compass[index]!;
}

/** Distancia angular en pasos de 45° entre dos rumbos (0..4). */
function headingStepsApart(a: Heading, b: Heading): number {
  const diff = Math.abs(HEADING_RING.indexOf(a) - HEADING_RING.indexOf(b));
  return Math.min(diff, 8 - diff);
}

/**
 * Decide qué vista del lugar usa cada plano.
 * Reutiliza una vista existente si la cámara mira hacia el mismo semicírculo (<= 90°),
 * porque pedir un giro de 90° a los modelos actuales suele devolver la imagen en espejo.
 * Solo un contraplano real (> 90°) genera una vista nueva del lugar.
 */
export function placeViews(shots: Shot[]): Map<number, Heading> {
  const views: Heading[] = [];
  const assigned = new Map<number, Heading>();

  const ordered = [...shots]
    .filter((shot) => !shot.camera.overhead)
    .sort((a, b) => Number(b.size === "wide") - Number(a.size === "wide"));

  for (const shot of ordered) {
    const dir = heading(shot);
    let matched = views.find((existing) => headingStepsApart(existing, dir) <= 2);
    if (!matched) {
      matched = dir;
      views.push(dir);
    }
    assigned.set(shot.number, matched);
  }
  return assigned;
}

/** Devuelve el primer plano cuya cámara originó la vista del lugar que comparte este plano. */
export function backdropOf(shots: Shot[], shot: Shot): Shot {
  const views = [...placeViews(shots)];
  const myView = views.find(([shotNumber]) => shotNumber === shot.number)?.[1];
  const ownerNumber = views.find(([, view]) => view === myView)?.[0];
  return shots.find((candidate) => candidate.number === ownerNumber) ?? shot;
}

/** Distancia en metros entre las posiciones de cámara de dos planos. */
export function cameraShift(a: Shot, b: Shot): number {
  return Math.hypot(a.camera.position.x - b.camera.position.x, a.camera.position.y - b.camera.position.y);
}

export function sameCamera(a: Shot, b: Shot): boolean {
  return a.size === b.size && cameraShift(a, b) < 1 && heading(a) === heading(b);
}

export function side(x: number): string {
  if (x < -0.33) return "en el tercio izquierdo";
  if (x > 0.33) return "en el tercio derecho";
  return "hacia el centro";
}

/** Traduce hacia dónde mira un personaje en planta a una dirección en pantalla para el raccord de miradas. */
export function gazeDirection(shot: Shot, from: Point, to: Point): string {
  const { forward, right } = cameraBasis(shot);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const gaze = { x: dx / length, y: dy / length };

  const lateral = gaze.x * right.x + gaze.y * right.y;
  if (lateral > 0.35) return "hacia la derecha del cuadro";
  if (lateral < -0.35) return "hacia la izquierda del cuadro";

  const depth = gaze.x * forward.x + gaze.y * forward.y;
  return depth > 0 ? "hacia el fondo, alejándose de cámara" : "hacia cámara";
}

/** Descompone un vector en planta en profundidad (+1 hacia el fondo) y lado (+1 hacia la derecha). */
function projectDirection(shot: Shot, direction: Point): { deep: number; right: number } {
  const { forward, right } = cameraBasis(shot);
  const length = Math.hypot(direction.x, direction.y) || 1;
  const unit = { x: direction.x / length, y: direction.y / length };
  return {
    deep: unit.x * forward.x + unit.y * forward.y,
    right: unit.x * right.x + unit.y * right.y,
  };
}

/**
 * Traduce la orientación cardinal de un objeto con delante/detrás (vehículo, sofá)
 * a una descripción visual inequívoca en pantalla.
 */
export function facingDirection(shot: Shot, facing: Heading): string {
  const { deep, right } = projectDirection(shot, HEADING_VECTOR[facing]);
  const sideLabel = right > 0 ? "la derecha" : "la izquierda";

  if (Math.abs(deep) < 0.4) {
    return `hacia ${sideLabel} del cuadro, de perfil`;
  }

  // Casi frontal/trasero no fijamos lado lateral: la perspectiva puede desplazarlo ligeramente.
  const lean = Math.abs(deep) < 0.75 ? `, algo girada hacia ${sideLabel}` : "";
  if (deep > 0) {
    return `hacia el fondo${lean}: lo más cercano a cámara es su parte trasera y lo más lejano la delantera, sin nada suyo más allá`;
  }
  return `hacia cámara${lean}: lo más cercano a cámara es su parte delantera, sin nada suyo por delante`;
}

/** Describe cómo se extiende en pantalla un espacio u objeto muy alargado. null si es cuadrado. */
export function extent(shot: Shot, span: Point): string | null {
  const major = Math.max(span.x, span.y);
  const minor = Math.min(span.x, span.y);
  if (major < 2.5 * minor) return null;

  const axisVector = span.x > span.y ? HEADING_VECTOR.E : HEADING_VECTOR.S;
  const deep = Math.abs(projectDirection(shot, axisVector).deep);
  if (deep > 0.75) return "en profundidad, desde cámara hacia el fondo";
  if (deep > 0.4) return "en diagonal, alejándose hacia el fondo";
  return "de lado a lado del cuadro";
}

/** Detecta si `camera` cruzó la línea de eje definida entre `a` y `b` respecto a `reference`. */
export function crossesAxis(reference: Point, camera: Point, a: Point, b: Point): boolean {
  const sideOfLine = (point: Point) => (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
  return sideOfLine(reference) * sideOfLine(camera) < 0;
}
