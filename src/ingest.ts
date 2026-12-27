/** Del PDF del guion a datos: entidades, planos, eventos de continuidad y planta. */
import { extractText, getDocumentProxy } from "unpdf";
import { Script } from "./schema.ts";
import { factsFor } from "./continuity.ts";
import { ask } from "./models/llm.ts";

const SYSTEM = `Eres script (supervisor de continuidad) y ayudante de dirección. Conviertes un guion técnico en datos para generar un storyboard coherente. Trabajas en español.

Reglas:
1. No inventes personajes, objetos ni planos. Un mismo objeto con dos nombres (la carta, el sobre) es UNA entidad.
2. Respeta los planos del guion si vienen numerados. Si no, divide la escena en 4-6.
3. "action" nombra las cosas sin describir ropa, colores ni materiales. Esos datos viven solo en "entities", para poder cambiarlos en un sitio.
4. "implied": busca lo que un plano da por hecho y la ficha no dice (una prenda, un bolsillo, un accesorio). Tiene que existir desde el primer plano aunque se mencione más tarde. Incluye solo rasgos de aspecto que duren toda la secuencia, no acciones.
5. "events": estado y posición de cada personaje y objeto móvil. Da posición en el plano 1 a TODOS los que están en el lugar, aunque todavía no salgan en cuadro (también al atrezzo fijo). Quien aún no sale debe quedar fuera del cuadro de esa cámara. Añade otro evento solo cuando algo cambie. Un objeto que no se menciona sigue donde estaba. Si algo aún no se ha visto pero está cerca, no lo ocultes: usa "visible" para decir qué sale en cada plano. Usa hidden=true desde el primer plano en que YA no se ve porque está dentro de otra cosa o se ha ido; en el plano donde se guarda sigue visible, con hidden=false y el estado a medias. Los estados se arrastran: si alguien deja de sostener algo, añade un evento con su estado nuevo. El estado describe una postura o condición visible, sin emociones. Si un vehículo se marcha más tarde, su estado desde el plano 1 dice hacia dónde apunta la parte delantera respecto a la cámara, y al irse conserva ese sentido: si se aleja hacia el fondo, desde el principio apunta al fondo y lo más cercano a cámara es la cola. Di también en qué orden van sus partes ("la locomotora en cabeza, al fondo; todos los vagones detrás, hacia cámara").
6. "visible": incluye los objetos que lógicamente siguen junto a un personaje en planos amplios, aunque el texto no los repita. No incluyas la localización.
7. "stage": planta en metros, x hacia el este (derecha), y hacia el sur (abajo). En la descripción di dónde queda cada elemento fijo y por dónde corre lo que se mueve.
8. "camera": posición y punto de mira en esa planta, coherentes con el tipo de plano: a 12-20 m del sujeto en un gran plano general, a 2-3 m en un plano medio, menos de 1,5 m en un inserto. Mantén todas las cámaras al mismo lado del eje entre los personajes. Lo visible tiene que caer delante de la cámara y dentro de cuadro.
9. "rules": solo prohibiciones escritas en el guion que se puedan comprobar mirando UN fotograma. El estilo, los materiales y el tono van en "look"; los colores, en las fichas. No copies aquí estas instrucciones.
10. "gaze" solo cuando un personaje mira a otro, a lo largo del lugar hacia donde está, o a un objeto.`;

export async function readScript(pdf: Buffer): Promise<string> {
  const doc = await getDocumentProxy(new Uint8Array(pdf));
  const { text } = await extractText(doc, { mergePages: true });
  if (text.trim().length < 100) throw new Error("El PDF no tiene texto. ¿Es un escaneo?");
  return text;
}

export function parseScript(text: string) {
  return ask(process.env.TEXT_MODEL ?? "gpt-6-luna", Script, SYSTEM, `GUION:\n\n${text}`);
}

/** Lo que el esquema no puede garantizar: que las referencias internas existan. */
export function validate(s: Script): string[] {
  const ids = new Set(s.entities.map((e) => e.id));
  const bad = [
    ...s.shots.flatMap((p) => p.visible.filter((v) => !ids.has(v)).map((v) => `plano ${p.number}: "${v}" no tiene ficha`)),
    ...s.events.filter((e) => !ids.has(e.entityId)).map((e) => `evento de "${e.entityId}" sin ficha`),
    ...s.implied.filter((e) => !ids.has(e.entityId)).map((e) => `detalle de "${e.entityId}" sin ficha`),
  ];
  if (s.entities.filter((e) => e.kind === "location").length !== 1) bad.push("tiene que haber exactamente una localización");
  if (s.shots.length < 4 || s.shots.length > 6) bad.push(`hay ${s.shots.length} planos y deben ser de 4 a 6`);
  return bad;
}

/** Contradicciones de continuidad o de planta. No impiden seguir, pero se le devuelven al modelo para que las corrija. */
export const contradictions = (s: Script): string[] => s.shots.flatMap((p) => factsFor(s, p.number).warnings.map((w) => `plano ${p.number}: ${w}`));

