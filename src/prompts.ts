/**
 * Construcción determinista de prompts para modelos de imagen y vídeo.
 * Todos los textos salen de los datos del libro de continuidad y de la planta,
 * nunca de prompts redactados libremente por el LLM.
 */
import { fullDescription, location, type ShotFacts } from "./continuity.ts";
import type { Annotation, Entity, Heading, Reference, Script, Shot } from "./schema.ts";
import { extent } from "./staging.ts";

const HEADING_NAME: Record<Heading, string> = {
  N: "norte",
  NE: "noreste",
  E: "este",
  SE: "sureste",
  S: "sur",
  SO: "suroeste",
  O: "oeste",
  NO: "noroeste",
};

const bulletList = (items: string[]) => items.map((item) => `- ${item}`).join("\n");

/** Ficha base de un personaje o un objeto de atrezzo sobre fondo neutro de estudio. */
export function referencePrompt(script: Script, entity: Entity): string {
  const description = fullDescription(script, entity);
  const studio = `Estilo ${script.style}. Fondo gris claro liso, luz de estudio suave y neutra. Sin texto ni rótulos.`;

  if (entity.kind === "character") {
    return [
      `Hoja de referencia de vestuario y rostro de UN SOLO personaje para cine: ${entity.name}. ${description}`,
      "La misma persona cuatro veces en la misma imagen: cuerpo entero de frente, cuerpo entero de espaldas, tres cuartos y primer plano del rostro. Ropa idéntica en todas las vistas. Las manos se ven con claridad.",
      studio,
    ].join("\n");
  }

  return [
    `Ficha de atrezzo para cine: ${entity.name}. ${description}`,
    "El mismo objeto en dos vistas dentro de la misma imagen: general y tres cuartos, con todos los detalles citados a la vista.",
    studio,
  ].join("\n");
}

/** Ficha derivada de un objeto tras sufrir un cambio físico permanente (p. ej. taza rota). */
export function stateReferencePrompt(script: Script, entity: Entity, stateDescription: string): string {
  return [
    `La imagen adjunta es la ficha original de ${entity.name} (${fullDescription(script, entity)}).`,
    `Crea la ficha de continuidad del MISMO objeto ahora en este estado: ${stateDescription}.`,
    "Conserva exactamente los mismos materiales, colores, dibujos, textura y proporciones del objeto original.",
    `Estilo ${script.style}. Fondo gris claro liso, luz de estudio neutra. Sin texto ni rótulos.`,
  ].join("\n");
}

/** Vista del lugar vacío en una orientación cardinal concreta. */
export function locationPrompt(script: Script, view: Heading, derived: boolean, shot?: Shot): string {
  const place = location(script);
  const along = shot && extent(shot, place.span);
  const movingProps = script.entities
    .filter((entity) => entity.kind === "prop" && !entity.fixed)
    .map((entity) => entity.name.toLowerCase());
  const fixedProps = script.entities.filter((entity) => entity.fixed);

  return [
    `Plano de localización VACÍO para cine, mirando al ${HEADING_NAME[view]}. ${place.name}: ${fullDescription(script, place)}`,
    along ? `Desde esta cámara el lugar se extiende ${along}.` : "",
    `Disposición en planta (x hacia el este, y hacia el sur): ${script.stage.description}`,
    fixedProps.length
      ? `Instalado en el lugar y siempre presente: ${fixedProps.map((e) => `${e.name} (${fullDescription(script, e)})`).join("; ")}. Idéntico a su ficha adjunta.`
      : "",
    `Momento: ${script.timeOfDay}. Luz de base de toda la secuencia, respétala por encima de cualquier otra: ${script.shots[0]?.light} ${script.look}`,
    derived
      ? "La última imagen es ESTE MISMO lugar visto en otra dirección. Gira la cámara conservando arquitectura, mobiliario, suelo, materiales, época y luz."
      : "",
    `Sin personas.${movingProps.length ? ` No debe aparecer: ${movingProps.join(", ")}.` : ""} Sin texto legible. Estilo ${script.style}, 16:9.`,
  ]
    .filter(Boolean)
    .join("\n");
}

export function changePrompt(script: Script, entity: Entity): string {
  const locationHint =
    entity.kind === "location" ? " El atrezzo instalado, idéntico a las demás imágenes, que son sus fichas." : "";
  return [
    `Actualiza esta ficha de ${entity.name} para que cumpla exactamente: ${fullDescription(script, entity)}`,
    `Cambia SOLO lo que no coincida. Conserva el resto: mismo rostro, pelo, poses, composición y fondo.${locationHint}`,
  ].join("\n");
}

/** Opción A (línea base): solo el texto literal del guion y las fichas. */
export function basicPrompt(script: Script, facts: ShotFacts, refs: Reference[]): string {
  const { shot } = facts;
  const refList = refs.map((ref, index) => `${index + 1}, ${ref.label}`).join("; ");
  return [
    `Fotograma de cine, estilo ${script.style}, 16:9. ${script.look}`,
    `Imágenes de referencia: ${refList}.`,
    `${shot.type}. ${shot.sourceText}`,
    `Cámara: ${shot.camera.description}. Luz: ${shot.light}.`,
  ].join("\n");
}

/** Opción B (completa): todo lo que el libro de continuidad y la planta deducen para este plano. */
export function fullPrompt(
  script: Script,
  facts: ShotFacts,
  refs: Reference[],
  anchor: "otro" | "misma-camara" | null,
  shiftedMeters = 0,
): string {
  const { shot, visible, background, outOfFrame, nearby, state } = facts;
  const place = location(script);

  const roles = refs.map((ref, index) => `Imagen ${index + 1}: ${ref.label}`);
  if (anchor) {
    const anchorGuidance =
      anchor === "misma-camara"
        ? "La cámara está en el MISMO sitio: repite su encuadre y cambia solo lo que ha pasado desde entonces"
        : "NO copies su encuadre";
    roles.push(
      `Imagen ${refs.length + 1}: otro plano ya aprobado de esta secuencia. Úsalo para igualar luz, color, atmósfera y lugar. ${anchorGuidance}`,
    );
  }

  const people = visible.filter((entity) => entity.kind === "character").map((entity) => entity.name);
  const describeItem = (entity: Entity) => {
    const currentState = state[entity.id]?.state;
    return `${entity.name}: ${fullDescription(script, entity)}${currentState ? ` Estado ahora: ${currentState}.` : ""}`;
  };

  const placeSection = shot.camera.overhead
    ? `LUGAR: ${place.name}. ${fullDescription(script, place)} Cámara en picado vertical, mirando recto hacia el suelo: detrás de los objetos solo se ve la superficie en la que se apoyan. Sin horizonte ni cielo.`
    : `LUGAR: ${place.name}. ${fullDescription(script, place)} Misma arquitectura, suelo y materiales que su referencia.${
        shiftedMeters > 6
          ? ` La cámara está ${Math.round(shiftedMeters)} m más allá que en esa vista: es OTRO TRAMO del mismo lugar, así que no repitas su composición ni sus objetos concretos.`
          : ""
      }`;

  return [
    `Fotograma de cine, estilo ${script.style}, 16:9. ${script.look}`,
    `REFERENCIAS\n${bulletList(roles)}`,
    `PLANO: ${shot.type}. Cámara: ${shot.camera.description}.\nACCIÓN: ${shot.action}`,
    `QUIÉN Y QUÉ SE VE (idéntico a su referencia)\n${bulletList(visible.map(describeItem))}`,
    background.length
      ? `AL FONDO: el guion no lo cita aquí, pero sigue en su sitio y la cámara lo encuadra\n${bulletList(background.map(describeItem))}`
      : "",
    nearby.length
      ? `SIGUE EN EL LUGAR: si el fondo enseña su sitio, tiene que verse ahí\n${bulletList(nearby.map(describeItem))}`
      : "",
    outOfFrame.length
      ? `NO DEBE VERSE (está en otro tramo del lugar): ${outOfFrame.map((entity) => entity.name).join(", ")}`
      : "",
    facts.staging.length
      ? `PUESTA EN ESCENA, desde el punto de vista del espectador\n${bulletList(facts.staging)}`
      : "",
    placeSection,
    `LUZ: ${script.timeOfDay}. ${shot.light}.`,
    `NORMAS\n${bulletList([
      people.length ? `Las únicas personas son: ${people.join(", ")}` : "Ninguna persona",
      ...script.rules,
    ])}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Traduce las anotaciones dibujadas sobre el fotograma (recuadro, flecha o pin) en coordenadas claras para el modelo. */
export function describeAnnotations(annotations: Annotation[]): string[] {
  const pct = (value: number) => `${Math.round(value * 100)}%`;
  const quadrant = (x: number, y: number) => {
    const horizontal = x < 0.33 ? "izquierda" : x > 0.66 ? "derecha" : "centro";
    const vertical = y < 0.33 ? "superior" : y > 0.66 ? "inferior" : "media";
    return `zona ${vertical}-${horizontal}`;
  };

  return annotations.map((annotation) => {
    const label = annotation.label.trim() ? `: ${annotation.label.trim()}` : "";
    if (annotation.kind === "box" && annotation.x2 != null && annotation.y2 != null) {
      const left = Math.min(annotation.x, annotation.x2);
      const right = Math.max(annotation.x, annotation.x2);
      const top = Math.min(annotation.y, annotation.y2);
      const bottom = Math.max(annotation.y, annotation.y2);
      return `En el área marcada (${quadrant((left + right) / 2, (top + bottom) / 2)}, horizontal ${pct(left)}-${pct(right)}, vertical ${pct(top)}-${pct(bottom)})${label}`;
    }
    if (annotation.kind === "arrow" && annotation.x2 != null && annotation.y2 != null) {
      return `Dirección marcada con flecha desde (${pct(annotation.x)} izq, ${pct(annotation.y)} arriba) hacia (${pct(annotation.x2)} izq, ${pct(annotation.y2)} arriba)${label}`;
    }
    return `En el punto marcado (${quadrant(annotation.x, annotation.y)}, ${pct(annotation.x)} izq, ${pct(annotation.y)} arriba)${label}`;
  });
}

/** Segundo intento desde cero partiendo de las fichas cuando editar no mejoró la toma. */
export function retryPrompt(prompt: string, orders: string[]): string {
  return `${prompt}\n\nATENCIÓN: en la toma anterior esto salió mal. Ahora tiene que verse así\n${bulletList(orders)}`;
}

/** Edición dirigida sobre un fotograma ya compuesto conservando intacto el resto. */
export function fixPrompt(orders: string[], refs: Reference[], keepNote?: string): string {
  const refList = refs.map((ref, index) => `imagen ${index + 2}, ${ref.label}`).join("; ");
  return [
    `La primera imagen es un fotograma ya compuesto. Corrige SOLO esto:`,
    bulletList(orders),
    keepNote ? `\nYa lo pidió dirección y no se puede perder: ${keepNote}` : "",
    "Conserva exactamente todo lo demás: encuadre, posiciones, rostro, vestuario, lugar, luz y grano.",
    refList ? `Referencias: ${refList}.` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Prompt para animar un plano aprobado manteniendo el estilo, cámara y continuidad de la escena. */
export function videoPrompt(script: Script, facts: ShotFacts, customMotion?: string): string {
  const { shot } = facts;
  const motion = customMotion?.trim()
    ? customMotion.trim()
    : `${shot.action}. Movimiento cinematográfico sutil y natural.`;

  return [
    `Plano de cine en estilo ${script.style}. ${script.look}`,
    `Tipo de plano y cámara: ${shot.type}, ${shot.camera.description}.`,
    `Movimiento: ${motion}`,
    `Luz: ${script.timeOfDay}, ${shot.light}.`,
    "Mantén estrictamente idénticos los rostros, el vestuario, los objetos y la arquitectura del fotograma inicial.",
  ].join("\n");
}
