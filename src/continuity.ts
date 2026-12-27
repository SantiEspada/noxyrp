/**
 * Libro de continuidad: qué es verdad en cada plano.
 * El LLM aporta hechos sueltos (eventos y detalles implícitos) y este código los
 * arrastra plano a plano. De aquí salen tanto el prompt como las preguntas del revisor.
 */
import type { Check, Entity, Point, Script, Shot } from "./schema.ts";
import { crossesAxis, gazeDirection, projectSpan, side } from "./staging.ts";

export interface EntityState { state: string | null; since: number; hidden: boolean; position: Point | null }

export interface ShotFacts {
  shot: Shot;
  /** Personajes y objetos que deben verse */
  visible: Entity[];
  /** Lo que cae en cuadro según la planta aunque el guion no lo cite en este plano */
  background: Entity[];
  /** Atrezzo fijo que está en el lugar pero queda fuera de cuadro */
  outOfFrame: Entity[];
  /** Grande y móvil, fuera de cuadro según la planta. Si el fondo enseña su sitio, tiene que estar */
  nearby: Entity[];
  state: Record<string, EntityState>;
  staging: string[];
  warnings: string[];
}

export function findEntity(script: Script, id: string): Entity {
  const e = script.entities.find((x) => x.id === id);
  if (!e) throw new Error(`El guion cita "${id}", que no tiene ficha`);
  return e;
}

export const location = (script: Script): Entity => {
  const l = script.entities.find((e) => e.kind === "location");
  if (!l) throw new Error("El guion no tiene localización");
  return l;
};

/** Ficha más los detalles que otro plano da por hechos (los guantes del plano 4 existen desde el 1). */
export function fullDescription(script: Script, e: Entity): string {
  const extra = script.implied.filter((i) => i.entityId === e.id).map((i) => i.detail);
  // El atrezzo fijo no se mueve: cómo está instalado forma parte de su aspecto.
  const installed = e.fixed && e.kind === "prop" ? script.events.find((v) => v.entityId === e.id && v.state)?.state : null;
  return [e.description, ...(installed ? [installed] : []), ...extra].map((s) => s.trim().replace(/\.$/, "")).join(". ") + ".";
}

export function stateAt(script: Script, entityId: string, shot: number): EntityState {
  const s: EntityState = { state: null, since: 1, hidden: false, position: null };
  for (const ev of script.events.filter((e) => e.entityId === entityId && e.shot <= shot).sort((a, b) => a.shot - b.shot)) {
    if (ev.state) { s.state = ev.state; s.since = ev.shot }
    if (ev.position) s.position = ev.position;
    s.hidden = ev.hidden;
  }
  return s;
}

export function factsFor(script: Script, number: number): ShotFacts {
  const shot = script.shots.find((s) => s.number === number);
  if (!shot) throw new Error(`No existe el plano ${number}`);
  const place = location(script);
  const state = Object.fromEntries(script.entities.map((e) => [e.id, stateAt(script, e.id, number)]));
  const visible = shot.visible.map((id) => findEntity(script, id)).filter((e) => e.id !== place.id);
  const inFrame = (e: Entity) => { const p = state[e.id]?.position; return p ? projectSpan(shot, p, e.span) : null };
  const background = shot.camera.overhead ? [] : script.entities.filter((e) => e.landmark && e.kind === "prop" && !shot.visible.includes(e.id) && !state[e.id]?.hidden && inFrame(e));
  const outOfFrame = script.entities.filter((e) => e.fixed && e.kind === "prop" && !shot.visible.includes(e.id) && !background.includes(e));
  const nearby = shot.camera.overhead ? [] : script.entities.filter((e) => e.landmark && !e.fixed && !shot.visible.includes(e.id) && !state[e.id]?.hidden && !background.includes(e));

  const staging: string[] = [];
  const warnings: string[] = [];
  if (!shot.camera.overhead) {
    for (const e of visible) {
      const seen = inFrame(e);
      // El lado de lo fijo y lo enorme ya lo marca la vista del lugar; preguntarlo solo daba falsas alarmas.
      if (seen) { if (!e.landmark) staging.push(`${e.name} ${side(seen.x)}`) }
      else if (state[e.id]?.position) warnings.push(`${e.name} debería verse, pero en planta queda fuera de cuadro`);
    }
    if (shot.gaze) {
      const from = state[shot.gaze.who]?.position, to = state[shot.gaze.target]?.position;
      if (from && to) staging.push(`${findEntity(script, shot.gaze.who).name} mira ${gazeDirection(shot, from, to)}`);
    }
    const people = script.entities.filter((e) => e.kind === "character").map((e) => state[e.id]?.position).filter((p) => p != null);
    const first = script.shots.find((s) => !s.camera.overhead);
    if (first && people[0] && people[1] && crossesAxis(first.camera.position, shot.camera.position, people[0], people[1]))
      warnings.push("La cámara salta el eje respecto al primer plano");
    for (const e of script.entities.filter((x) => x.kind === "character" && !shot.visible.includes(x.id) && !state[x.id]?.hidden))
      if (inFrame(e)) warnings.push(`${e.name} no sale en este plano, pero en planta cae dentro de cuadro. Si está lejos o tapado, pon hidden=true en este plano y hidden=false cuando aparezca; si ya se ha ido, hidden=true`);
    if (shot.gaze && !(state[shot.gaze.who]?.position && state[shot.gaze.target]?.position)) warnings.push("Falta la posición de quien mira o de lo que mira");
  }
  for (const e of visible) if (state[e.id]?.hidden) warnings.push(`${e.name} figura como guardado o ausente y a la vez como visible`);
  for (const e of visible) for (const gone of script.entities.filter((g) => state[g.id]?.hidden)) {
    const noun = gone.name.toLowerCase().replace(/^(el|la|los|las|un|una) /, "");
    if (e.id !== gone.id && state[e.id]?.state?.toLowerCase().includes(noun)) warnings.push(`el estado de ${e.name} («${state[e.id]!.state}») cita ${gone.name}, que ya no se ve. Falta un evento que lo actualice`);
  }
  // Nadie puede estar de pie dentro de un tren: delata una planta mal girada.
  for (const big of script.entities.filter((e) => e.kind === "prop" && e.landmark && !e.fixed)) for (const who of script.entities.filter((e) => e.kind === "character")) {
    const a = state[big.id]?.position, b = state[who.id]?.position;
    if (a && b && !state[who.id]?.hidden && Math.abs(a.x - b.x) < big.span.x / 2 && Math.abs(a.y - b.y) < big.span.y / 2) warnings.push(`en planta, ${who.name} está dentro del espacio que ocupa ${big.name}. Revisa su posición o hacia dónde va su lado largo`);
  }
  return { shot, visible, background, outOfFrame, nearby, state, staging, warnings };
}

/** Preguntas de sí o no para el revisor. Una por hecho, para que un fallo diga qué corregir. */
export function checksFor(script: Script, facts: ShotFacts): Check[] {
  const { shot, visible, background, state } = facts;
  const checks: Check[] = [];
  const place = location(script);
  const add = (id: string, question: string) => checks.push({ id, question });
  for (const e of visible) {
    add(`${e.id}:ficha`, e.kind === "character"
      ? `¿${e.name} es la misma persona que en su ficha y lleva la misma ropa y del mismo color? (${e.description})`
      : `¿${e.name} coincide con su ficha en forma, color y material? (${e.description})`);
    for (const [i, d] of script.implied.filter((x) => x.entityId === e.id).entries()) add(`${e.id}:detalle${i}`, `${e.name}: ¿se cumple «${d.detail}»?`);
    const s = state[e.id]?.state;
    if (s) add(`${e.id}:estado`, `${e.name}: ¿se cumple el estado «${s}»?`);
  }
  for (const e of background) add(`${e.id}:fondo`, `¿Se ve ${e.name} al fondo, aunque sea en parte o entre vapor, y coincide con su ficha? (${fullDescription(script, e)})${state[e.id]?.state ? ` Estado: ${state[e.id]!.state}` : ""}`);
  for (const e of facts.outOfFrame) add(`${e.id}:fuera`, `${e.name} queda en otro tramo del lugar. ¿Es cierto que NO aparece?`);
  for (const e of facts.nearby) add(`${e.id}:cerca`, `${e.name} sigue en el lugar (${state[e.id]?.state ?? "sin cambios"}). Si la imagen enseña el sitio donde debería estar, ¿está ahí? Un sitio vacío a la vista es un fallo.`);
  const people = visible.filter((e) => e.kind === "character").map((e) => e.name);
  add("personas", people.length ? `¿Las únicas personas son ${people.join(" y ")}?` : "¿No aparece ninguna persona?");
  if (!shot.camera.overhead) add("lugar", `¿El lugar es el mismo que en su vista de referencia (arquitectura, columnas, techo, distribución) y cumple su descripción? (${place.description})`);
  facts.staging.forEach((s, i) => add(`puesta:${i}`, `¿Se cumple en la imagen, visto por el espectador: ${s}?`));
  add("accion", `¿Se ve esta acción: ${shot.action}?`);
  add("encuadre", `¿El encuadre es ${shot.type.toLowerCase()} (${shot.camera.description})?`);
  add("luz", `¿La luz es la de ${script.timeOfDay.toLowerCase()}: ${shot.light}?`);
  script.rules.forEach((r, i) => add(`norma${i}`, `¿Se respeta: ${r}?`));
  return checks;
}
