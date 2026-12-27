/**
 * Planta de rodaje. El guion dice dónde está cada cosa; aquí se CALCULA qué queda
 * a la izquierda, qué a la derecha y hacia dónde se mira en cuadro.
 * Coordenadas en metros: x crece hacia el este, y crece hacia el sur.
 */
import type { Heading, Point, Shot } from "./schema.ts";

const HALF_FOV = { wide: 0.6, medium: 0.4, close: 0.25 };

export interface Seen { x: number; depth: number }

/** x: -1 borde izquierdo, 0 centro, 1 borde derecho. null si queda fuera de cuadro. */
export function project(shot: Shot, p: Point): Seen | null {
  const { position: c, lookAt } = shot.camera;
  const len = Math.hypot(lookAt.x - c.x, lookAt.y - c.y) || 1;
  const f = { x: (lookAt.x - c.x) / len, y: (lookAt.y - c.y) / len };
  const right = { x: -f.y, y: f.x };
  const v = { x: p.x - c.x, y: p.y - c.y };
  const depth = v.x * f.x + v.y * f.y;
  if (depth <= 0.1) return null;
  const x = (v.x * right.x + v.y * right.y) / depth / Math.tan(HALF_FOV[shot.size]);
  return Math.abs(x) <= 1.15 ? { x, depth } : null;
}

/** Algo largo se ve si cualquier tramo cae en cuadro, aunque su centro quede fuera. */
export function projectSpan(shot: Shot, p: Point, span: Point): Seen | null {
  const center = project(shot, p);
  if (center) return center;
  const parts = Array.from({ length: 41 }, (_, i) => i / 40 - 0.5).map((k) => project(shot, { x: p.x + span.x * k, y: p.y + span.y * k })).filter((s) => s != null);
  return parts[Math.floor(parts.length / 2)] ?? null;
}

/**
 * Vista del lugar que usa cada plano. Se reutiliza una existente si mira hacia el mismo medio círculo.
 * Motivo: al pedir "el mismo sitio girado 90°" los modelos devuelven la imagen en espejo, y con ella un salto
 * de eje. Solo el contraplano real (más de 90°) justifica una vista nueva.
 */
export function placeViews(shots: Shot[]): Map<number, Heading> {
  const ring: Heading[] = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
  const apart = (a: Heading, b: Heading) => { const d = Math.abs(ring.indexOf(a) - ring.indexOf(b)); return Math.min(d, 8 - d) };
  const views: Heading[] = [];
  const result = new Map<number, Heading>();
  for (const s of [...shots].filter((s) => !s.camera.overhead).sort((a, b) => Number(b.size === "wide") - Number(a.size === "wide"))) {
    const h = heading(s);
    let v = views.find((x) => apart(x, h) <= 2);
    if (!v) views.push(v = h);
    result.set(s.number, v);
  }
  return result;
}

export const sameCamera = (a: Shot, b: Shot) => a.size === b.size && cameraShift(a, b) < 1 && heading(a) === heading(b);

/** Metros que se ha desplazado la cámara respecto a otro plano. */
export const cameraShift = (a: Shot, b: Shot) => Math.hypot(a.camera.position.x - b.camera.position.x, a.camera.position.y - b.camera.position.y);

export function side(x: number): string {
  if (x < -0.33) return "en el tercio izquierdo";
  if (x > 0.33) return "en el tercio derecho";
  return "hacia el centro";
}

/** Dirección de mirada en pantalla. Mantiene el raccord de miradas entre planos. */
export function gazeDirection(shot: Shot, from: Point, to: Point): string {
  const { position: c, lookAt } = shot.camera;
  const len = Math.hypot(lookAt.x - c.x, lookAt.y - c.y) || 1;
  const f = { x: (lookAt.x - c.x) / len, y: (lookAt.y - c.y) / len };
  const d = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const g = { x: (to.x - from.x) / d, y: (to.y - from.y) / d };
  const lateral = g.x * -f.y + g.y * f.x;
  if (lateral > 0.35) return "hacia la derecha del cuadro";
  if (lateral < -0.35) return "hacia la izquierda del cuadro";
  return g.x * f.x + g.y * f.y > 0 ? "hacia el fondo, alejándose de cámara" : "hacia cámara";
}

/** Vista del lugar que corresponde a la cámara. Ocho, porque en un andén "este" y "noreste" son fondos distintos. */
export function heading(shot: Shot): Heading {
  const dx = shot.camera.lookAt.x - shot.camera.position.x;
  const dy = shot.camera.lookAt.y - shot.camera.position.y;
  const names: Heading[] = ["E", "SE", "S", "SO", "O", "NO", "N", "NE"];
  return names[(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8]!;
}

/** ¿Está la cámara al otro lado de la línea a-b respecto a la cámara de referencia? */
export function crossesAxis(reference: Point, camera: Point, a: Point, b: Point): boolean {
  const s = (p: Point) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  return s(reference) * s(camera) < 0;
}
