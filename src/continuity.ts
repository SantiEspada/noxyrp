/**
 * Libro de continuidad: determina qué es verdad en cada plano.
 *
 * El LLM aporta hechos discretos (eventos de cambio y detalles implícitos) y este módulo
 * los arrastra de forma determinista plano a plano. De aquí salen tanto el prompt de generación
 * como las preguntas concretas del revisor visual.
 */
import type { Check, Entity, Heading, Point, Script, Shot } from "./schema.ts";
import { backdropOf, crossesAxis, facingDirection, gazeDirection, projectSpan, side } from "./staging.ts";

export interface EntityState {
  state: string | null;
  stateKey: string | null;
  since: number;
  hidden: boolean;
  position: Point | null;
  facing?: Heading;
}

export interface ShotFacts {
  shot: Shot;
  /** Personajes y objetos explícitamente en cuadro */
  visible: Entity[];
  /** Elementos grandes o fijos que caen dentro del cono de cámara aunque el guion no los mencione */
  background: Entity[];
  /** Atrezzo fijo que pertenece a otro tramo del lugar y NO debe colarse en este plano */
  outOfFrame: Entity[];
  /** Elementos grandes móviles fuera del cono teórico: si el fondo enseña su zona, deben estar ahí */
  nearby: Entity[];
  state: Record<string, EntityState>;
  staging: string[];
  warnings: string[];
}

export function findEntity(script: Script, id: string): Entity {
  const entity = script.entities.find((item) => item.id === id);
  if (!entity) throw new Error(`El guion cita "${id}", que no tiene ficha`);
  return entity;
}

export function location(script: Script): Entity {
  const place = script.entities.find((entity) => entity.kind === "location");
  if (!place) throw new Error("El guion no tiene localización");
  return place;
}

/**
 * Descripción completa de una ficha: su texto base más los detalles implícitos revelados
 * más tarde en el guion (p. ej. unos guantes citados en el plano 4 existen desde el plano 1).
 */
export function fullDescription(script: Script, entity: Entity): string {
  const impliedDetails = script.implied
    .filter((item) => item.entityId === entity.id)
    .map((item) => item.detail);

  // El atrezzo fijo no se mueve: cómo está instalado forma parte permanente de su aspecto.
  const installedState =
    entity.fixed && entity.kind === "prop"
      ? script.events.find((event) => event.entityId === entity.id && event.state)?.state
      : null;

  const parts = [entity.description, ...(installedState ? [installedState] : []), ...impliedDetails]
    .map((text) => text.trim().replace(/\.$/, ""))
    .filter(Boolean);

  return `${parts.join(". ")}.`;
}

/** Calcula el estado acumulado de una entidad en el plano `shotNumber`. */
export function stateAt(script: Script, entityId: string, shotNumber: number): EntityState {
  const current: EntityState = {
    state: null,
    stateKey: null,
    since: 1,
    hidden: false,
    position: null,
  };

  const timeline = script.events
    .filter((event) => event.entityId === entityId && event.shot <= shotNumber)
    .sort((a, b) => a.shot - b.shot);

  for (const event of timeline) {
    if (event.state) {
      current.state = event.state;
      current.since = event.shot;
    }
    if (event.stateKey !== undefined && event.stateKey !== null) {
      current.stateKey = event.stateKey;
    }
    if (event.position) current.position = event.position;
    if (event.facing) current.facing = event.facing;
    current.hidden = event.hidden;
  }

  return current;
}

/**
 * Un objeto colgado del techo (`elevation === "overhead"`) proyectado en 2D XY puede caer
 * en el cono horizontal de un plano cerrado aunque en vertical quede por encima del encuadre.
 * En planos cerrados/medios no lo forzamos al fondo salvo que el plano lo pida explícitamente.
 */
function fitsVerticalFraming(entity: Entity, shot: Shot): boolean {
  if (entity.elevation === "overhead" && shot.size === "close") return false;
  return true;
}

/** Calcula todos los hechos de continuidad, puesta en escena y alertas para un plano. */
export function factsFor(script: Script, shotNumber: number): ShotFacts {
  const shot = script.shots.find((item) => item.number === shotNumber);
  if (!shot) throw new Error(`No existe el plano ${shotNumber}`);

  const place = location(script);
  const state: Record<string, EntityState> = Object.fromEntries(
    script.entities.map((entity) => [entity.id, stateAt(script, entity.id, shotNumber)]),
  );

  const visible = shot.visible
    .map((id) => findEntity(script, id))
    .filter((entity) => entity.id !== place.id);

  const projectEntity = (entity: Entity) => {
    const pos = state[entity.id]?.position;
    return pos ? projectSpan(shot, pos, entity.span) : null;
  };

  const background = shot.camera.overhead
    ? []
    : script.entities.filter(
        (entity) =>
          entity.landmark &&
          entity.kind === "prop" &&
          !shot.visible.includes(entity.id) &&
          !state[entity.id]?.hidden &&
          fitsVerticalFraming(entity, shot) &&
          Boolean(projectEntity(entity)),
      );

  const outOfFrame = script.entities.filter(
    (entity) =>
      entity.fixed &&
      entity.kind === "prop" &&
      !shot.visible.includes(entity.id) &&
      !background.includes(entity),
  );

  const nearby = shot.camera.overhead
    ? []
    : script.entities.filter(
        (entity) =>
          entity.landmark &&
          !entity.fixed &&
          !shot.visible.includes(entity.id) &&
          !state[entity.id]?.hidden &&
          !background.includes(entity),
      );

  const staging: string[] = [];
  const warnings: string[] = [];

  if (!shot.camera.overhead) {
    for (const entity of visible) {
      const seen = projectEntity(entity);
      if (seen) {
        // El lado de lo fijo o enorme ya lo marca la vista del lugar; preguntarlo solo genera falsas alarmas.
        if (!entity.landmark) {
          staging.push(`${entity.name} ${side(seen.x)}`);
        }
      } else if (state[entity.id]?.position) {
        warnings.push(`${entity.name} debería verse, pero en planta queda fuera de cuadro`);
      }
    }

    for (const entity of [...visible, ...background]) {
      const facing = state[entity.id]?.facing;
      if (facing && entity.kind === "prop" && !entity.fixed) {
        const referenceShot = entity.landmark ? backdropOf(script.shots, shot) : shot;
        staging.push(`la parte delantera de ${entity.name} apunta ${facingDirection(referenceShot, facing)}`);
      }
    }

    if (shot.gaze) {
      const from = state[shot.gaze.who]?.position;
      const to = state[shot.gaze.target]?.position;
      if (from && to) {
        const watcher = findEntity(script, shot.gaze.who);
        staging.push(`${watcher.name} mira ${gazeDirection(shot, from, to)}`);
      } else {
        warnings.push("Falta la posición de quien mira o de lo que mira");
      }
    }

    // Regla del eje de 180° entre los dos primeros personajes con posición conocida.
    const characterPositions = script.entities
      .filter((entity) => entity.kind === "character")
      .map((entity) => state[entity.id]?.position)
      .filter((pos): pos is Point => pos != null);

    const firstNonOverhead = script.shots.find((candidate) => !candidate.camera.overhead);
    if (
      firstNonOverhead &&
      characterPositions[0] &&
      characterPositions[1] &&
      crossesAxis(firstNonOverhead.camera.position, shot.camera.position, characterPositions[0], characterPositions[1])
    ) {
      warnings.push("La cámara salta el eje respecto al primer plano");
    }

    // Personajes que el guion no lista en el plano pero cuya posición cae dentro del encuadre.
    for (const character of script.entities) {
      if (character.kind !== "character") continue;
      if (shot.visible.includes(character.id) || state[character.id]?.hidden) continue;
      if (projectEntity(character)) {
        warnings.push(
          `${character.name} no sale en este plano, pero en planta cae dentro de cuadro. Si está lejos o tapado, pon hidden=true en este plano y hidden=false cuando aparezca; si ya se ha ido, hidden=true`,
        );
      }
    }
  }

  // Contradicciones de estado (objetos ocultos marcados como visibles, o estados que citan objetos ya guardados).
  for (const entity of visible) {
    if (state[entity.id]?.hidden) {
      warnings.push(`${entity.name} figura como guardado o ausente y a la vez como visible`);
    }
  }

  const hiddenEntities = script.entities.filter((entity) => state[entity.id]?.hidden);
  for (const entity of visible) {
    const entityState = state[entity.id]?.state?.toLowerCase() ?? "";
    for (const gone of hiddenEntities) {
      if (entity.id === gone.id) continue;
      const noun = gone.name.toLowerCase().replace(/^(el|la|los|las|un|una)\s+/, "");
      if (noun && entityState.includes(noun)) {
        warnings.push(
          `el estado de ${entity.name} («${state[entity.id]!.state}») cita ${gone.name}, que ya no se ve. Falta un evento que lo actualice`,
        );
      }
    }
  }

  // Colisión física en planta: un personaje no puede estar de pie dentro de un objeto macizo (p. ej. un tren).
  const solidLandmarks = script.entities.filter((entity) => entity.kind === "prop" && entity.landmark && !entity.fixed);
  const characters = script.entities.filter((entity) => entity.kind === "character");
  for (const solid of solidLandmarks) {
    const solidPos = state[solid.id]?.position;
    if (!solidPos) continue;
    for (const person of characters) {
      const personPos = state[person.id]?.position;
      if (!personPos || state[person.id]?.hidden) continue;
      const insideX = Math.abs(solidPos.x - personPos.x) < solid.span.x / 2;
      const insideY = Math.abs(solidPos.y - personPos.y) < solid.span.y / 2;
      if (insideX && insideY) {
        warnings.push(
          `en planta, ${person.name} está dentro del espacio que ocupa ${solid.name}. Revisa su posición o hacia dónde va su lado largo`,
        );
      }
    }
  }

  return { shot, visible, background, outOfFrame, nearby, state, staging, warnings };
}

/** Genera preguntas concretas de sí/no para el revisor a partir de los hechos del plano. */
export function checksFor(script: Script, facts: ShotFacts): Check[] {
  const { shot, visible, background, outOfFrame, nearby, state } = facts;
  const place = location(script);
  const checks: Check[] = [];

  const addCheck = (id: string, question: string, required?: true) => {
    checks.push(required ? { id, question, required } : { id, question });
  };

  for (const entity of visible) {
    addCheck(`${entity.id}:presente`, `¿Se ve ${entity.name} en el cuadro, aunque sea en parte?`, true);
    addCheck(
      `${entity.id}:ficha`,
      entity.kind === "character"
        ? `¿${entity.name} es la misma persona que en su ficha y lleva la misma ropa y del mismo color? (${entity.description})`
        : `¿${entity.name} coincide con su ficha en forma, color y material? (${entity.description})`,
    );

    const impliedForEntity = script.implied.filter((item) => item.entityId === entity.id);
    impliedForEntity.forEach((item, index) => {
      addCheck(`${entity.id}:detalle${index}`, `${entity.name}: ¿se cumple «${item.detail}»?`);
    });

    const currentState = state[entity.id]?.state;
    if (currentState) {
      addCheck(`${entity.id}:estado`, `${entity.name}: ¿se cumple el estado «${currentState}»?`);
    }
  }

  for (const entity of background) {
    const currentState = state[entity.id]?.state;
    addCheck(
      `${entity.id}:fondo`,
      `¿Se ve ${entity.name} al fondo, aunque sea en parte, y coincide con su ficha? (${fullDescription(script, entity)})${currentState ? ` Estado: ${currentState}` : ""}`,
    );
  }

  for (const entity of outOfFrame) {
    addCheck(`${entity.id}:fuera`, `${entity.name} queda en otro tramo del lugar. ¿Es cierto que NO aparece?`);
  }

  for (const entity of nearby) {
    addCheck(
      `${entity.id}:cerca`,
      `${entity.name} sigue en el lugar (${state[entity.id]?.state ?? "sin cambios"}). Si la imagen enseña el sitio donde debería estar, ¿está ahí? Un sitio vacío a la vista es un fallo.`,
    );
  }

  const people = visible.filter((entity) => entity.kind === "character").map((entity) => entity.name);
  addCheck(
    "personas",
    people.length ? `¿Las únicas personas son ${people.join(" y ")}?` : "¿No aparece ninguna persona?",
  );

  if (!shot.camera.overhead) {
    addCheck(
      "lugar",
      `¿El lugar es el mismo que en su vista de referencia (arquitectura, materiales, suelo, distribución) y cumple su descripción? (${place.description})`,
    );
  }

  facts.staging.forEach((rule, index) => {
    addCheck(`puesta:${index}`, `¿Se cumple en la imagen, visto por el espectador: ${rule}?`);
  });

  addCheck("accion", `¿Se ve esta acción: ${shot.action}?`);
  addCheck("encuadre", `¿El encuadre es ${shot.type.toLowerCase()} (${shot.camera.description})?`);
  addCheck("luz", `¿La luz es la de ${script.timeOfDay.toLowerCase()}: ${shot.light}?`);

  script.rules.forEach((rule, index) => {
    addCheck(`norma${index}`, `¿Se respeta: ${rule}?`);
  });

  return checks;
}
