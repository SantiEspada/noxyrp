/** Todos los textos que se envían a los modelos de imagen. Los monta el código a partir de datos. */
import type { Entity, Heading, Reference, Script } from "./schema.ts";
import { fullDescription, location, type ShotFacts } from "./continuity.ts";

const VIEW: Record<Heading, string> = { N: "norte", NE: "noreste", E: "este", SE: "sureste", S: "sur", SO: "suroeste", O: "oeste", NO: "noroeste" };
const list = (items: string[]) => items.map((i) => `- ${i}`).join("\n");

export function referencePrompt(script: Script, e: Entity): string {
  const d = fullDescription(script, e);
  const neutral = "Fondo gris claro liso, luz de estudio suave y neutra, fotorrealista, materiales mate. Sin texto ni rótulos.";
  if (e.kind === "character")
    return `Hoja de referencia de vestuario y rostro de UN SOLO personaje para cine: ${e.name}. ${d}\nLa misma persona cuatro veces en la misma imagen: cuerpo entero de frente, cuerpo entero de espaldas, tres cuartos y primer plano del rostro. Ropa idéntica en todas. Las manos se ven.\n${neutral}`;
  return `Ficha de atrezzo para cine: ${e.name}. ${d}\nEl mismo objeto en dos vistas dentro de la misma imagen: general y tres cuartos, con todos los detalles citados a la vista.\n${neutral}`;
}

export function locationPrompt(script: Script, view: Heading, derived: boolean): string {
  const place = location(script);
  const moving = script.entities.filter((e) => e.kind === "prop" && !e.fixed).map((e) => e.name.toLowerCase());
  const fixed = script.entities.filter((e) => e.fixed);
  return [
    `Plano de localización VACÍO para cine, mirando al ${VIEW[view]}. ${place.name}: ${fullDescription(script, place)}`,
    `Disposición en planta (x hacia el este, y hacia el sur): ${script.stage.description}`,
    fixed.length ? `Instalado en el lugar y siempre presente: ${fixed.map((e) => `${e.name} (${fullDescription(script, e)})`).join("; ")}. Idéntico a su ficha adjunta.` : "",
    `Momento: ${script.timeOfDay}. Luz de base de toda la secuencia, respétala por encima de cualquier otra: ${script.shots[0]?.light} ${script.look}`,
    derived ? "La última imagen es ESTE MISMO lugar visto en otra dirección. Gira la cámara conservando columnas, marquesina, suelo, materiales, época y luz." : "",
    `Sin personas. No debe aparecer: ${moving.join(", ")}. Sin texto legible. Fotorrealista, 16:9.`,
  ].filter(Boolean).join("\n");
}

export function changePrompt(script: Script, e: Entity): string {
  return `Actualiza esta ficha de ${e.name} para que cumpla exactamente: ${fullDescription(script, e)}\nCambia SOLO lo que no coincida. Conserva el resto: mismo rostro, pelo, poses, composición y fondo.${e.kind === "location" ? " El atrezzo instalado, idéntico a las demás imágenes, que son sus fichas." : ""}`;
}

/** Opción A: el texto literal del guion y las fichas. Es la línea base de la comparación. */
export function basicPrompt(script: Script, facts: ShotFacts, refs: Reference[]): string {
  const { shot } = facts;
  return `Fotograma de cine fotorrealista, 16:9. ${script.look}\nImágenes de referencia: ${refs.map((r, i) => `${i + 1}, ${r.label}`).join("; ")}.\n${shot.type}. ${shot.sourceText}\nCámara: ${shot.camera.description}. Luz: ${shot.light}.`;
}

/** Opción B: el mismo plano con todo lo que el guion da por sabido escrito de forma explícita. */
export function fullPrompt(script: Script, facts: ShotFacts, refs: Reference[], anchor: "otro" | "misma-camara" | null, shifted = 0): string {
  const { shot, visible, background, outOfFrame, nearby, state } = facts;
  const roles = refs.map((r, i) => `Imagen ${i + 1}: ${r.label}`);
  if (anchor) roles.push(`Imagen ${refs.length + 1}: otro plano ya aprobado de esta secuencia. Úsalo para igualar luz, color, niebla y lugar. ${anchor === "misma-camara" ? "La cámara está en el MISMO sitio: repite su encuadre y cambia solo lo que ha pasado desde entonces" : "NO copies su encuadre"}`);
  const people = visible.filter((e) => e.kind === "character").map((e) => e.name);
  return [
    `Fotograma de cine fotorrealista, 16:9. ${script.look}`,
    `REFERENCIAS\n${list(roles)}`,
    `PLANO: ${shot.type}. Cámara: ${shot.camera.description}.\nACCIÓN: ${shot.action}`,
    `QUIÉN Y QUÉ SE VE (idéntico a su referencia)\n${list(visible.map((e) => {
      const s = state[e.id]?.state;
      return `${e.name}: ${fullDescription(script, e)}${s ? ` Estado ahora: ${s}.` : ""}`;
    }))}`,
    background.length ? `AL FONDO: el guion no lo cita aquí, pero sigue en su sitio y la cámara lo encuadra\n${list(background.map((e) => `${e.name}: ${fullDescription(script, e)}${state[e.id]?.state ? ` Estado ahora: ${state[e.id]!.state}.` : ""}`))}` : "",
    nearby.length ? `SIGUE EN EL LUGAR: si el fondo enseña su sitio, tiene que verse ahí\n${list(nearby.map((e) => `${e.name}: ${fullDescription(script, e)}${state[e.id]?.state ? ` Estado ahora: ${state[e.id]!.state}` : ""}`))}` : "",
    outOfFrame.length ? `NO DEBE VERSE (está en otro tramo del lugar): ${outOfFrame.map((e) => e.name).join(", ")}` : "",
    facts.staging.length ? `PUESTA EN ESCENA, desde el punto de vista del espectador\n${list(facts.staging)}` : "",
    shot.camera.overhead
      ? `LUGAR: ${location(script).name}. ${fullDescription(script, location(script))} Cámara en picado vertical, mirando recto hacia el suelo: detrás de los objetos solo se ve el pavimento. Sin horizonte ni cielo.`
      : `LUGAR: ${location(script).name}. ${fullDescription(script, location(script))} Mismo tipo de columnas, techo y suelo que su referencia.${shifted > 6 ? ` La cámara está ${Math.round(shifted)} m más allá que en esa vista: es OTRO TRAMO del mismo lugar, así que no repitas su composición ni sus objetos concretos.` : ""}`,
    `LUZ: ${script.timeOfDay}. ${shot.light}.`,
    `NORMAS\n${list([people.length ? `Las únicas personas son: ${people.join(", ")}` : "Ninguna persona", ...script.rules])}`,
  ].filter(Boolean).join("\n\n");
}

export function fixPrompt(problems: string[], refs: Reference[]): string {
  return `La primera imagen es un fotograma ya compuesto. Corrige SOLO esto:\n${list(problems)}\n\nConserva exactamente todo lo demás: encuadre, posiciones, rostro, vestuario, lugar, luz y grano.\nReferencias: ${refs.map((r, i) => `imagen ${i + 2}, ${r.label}`).join("; ")}.`;
}
