/**
 * Ingesta de guiones en PDF: extrae texto y lo convierte en datos estructurados
 * validados con Zod (entidades, detalles implícitos, eventos de estado y planta).
 */
import { extractText, getDocumentProxy } from "unpdf";
import { factsFor } from "./continuity.ts";
import { ask } from "./models/llm.ts";
import { Script } from "./schema.ts";

export const SYSTEM = `Eres script (supervisor de continuidad) y ayudante de dirección. Conviertes un guion técnico en datos para generar un storyboard coherente. Trabajas en español.

Reglas:
1. No inventes personajes, objetos ni planos. Un mismo objeto con dos nombres (el arma, la pistola) es UNA entidad.
2. Respeta los planos del guion si vienen numerados. Si no vienen numerados, divide la escena en 4-6 planos.
3. "action" nombra las cosas sin describir ropa, colores ni materiales. Esos datos viven solo en "entities", para poder cambiarlos en un solo sitio.
4. "implied": busca lo que un plano da por hecho y la ficha no dice (una prenda, un bolsillo, un accesorio). Tiene que existir desde el primer plano aunque se mencione más tarde. Incluye solo rasgos de aspecto permanentes, no acciones.
5. "elevation": marca 'overhead' para elementos colgados del techo o muy elevados, 'ground' para los que descansan en el suelo, y 'mid' para el resto.
6. "events": estado y posición de cada personaje y objeto móvil. Da posición en el plano 1 a TODOS los que están en el lugar, aunque todavía no salgan en cuadro (también al atrezzo fijo). Quien aún no sale debe quedar fuera del cuadro de esa cámara. Añade otro evento solo cuando algo cambie. Usa hidden=true desde el primer plano en que YA no se ve porque está guardado o se ha ido; en el plano donde se guarda sigue visible, con hidden=false y el estado a medias. Si un objeto sufre un cambio físico permanente que requiera una ficha visual propia (p. ej. una taza rota), añade "stateKey" (como "rota"); si no, déjalo en null. Los estados se arrastran: si alguien deja de sostener algo o se marcha, añade un evento con su estado nuevo. Si algo tiene delante y detrás (un vehículo, un sofá), indica "facing" desde el plano 1. Ni "state" ni las descripciones usan puntos cardinales.
7. "visible": incluye los objetos que lógicamente siguen junto a un personaje en planos amplios aunque el texto no los repita. No incluyas la localización.
8. "stage": planta en metros, x hacia el este (derecha), y hacia el sur (abajo). En la descripción indica dónde queda cada elemento fijo y por dónde circula lo que se mueve.
9. "camera": posición y punto de mira coherentes con el tipo de plano (12-20 m en gran plano general, 2-3 m en plano medio, <1,5 m en inserto). Mantén todas las cámaras al mismo lado del eje entre los personajes. En un lugar alargado, los planos amplios miran a lo largo. Lo visible debe caer delante de cámara y dentro de cuadro.
10. "rules": solo prohibiciones escritas en el guion que puedan comprobarse mirando UN fotograma. Estilo, materiales y tono van en "look"; colores, en las fichas.
11. "gaze": solo cuando un personaje mira a otro, a lo largo del lugar hacia él, o a un objeto.
12. Cualquier rasgo visible que el guion no fije y que cada plano podría pintar distinto (hora de un reloj, suelo seco o mojado, sol visible o no, luz encendida o apagada) se decide una sola vez en "description" de su entidad, sin contradecir al guion.`;

export async function readScript(pdf: Buffer): Promise<string> {
  const document = await getDocumentProxy(new Uint8Array(pdf));
  const { text } = await extractText(document, { mergePages: true });
  if (text.trim().length < 100) {
    throw new Error("El PDF no tiene texto extraíble. ¿Es un escaneo?");
  }
  return text;
}

export function parseScript(text: string) {
  return ask("lector", Script, SYSTEM, `GUION:\n\n${text}`);
}

/** Valida integridad referencial que el esquema Zod no puede comprobar por sí solo. */
export function validate(script: Script): string[] {
  const entityIds = new Set(script.entities.map((entity) => entity.id));
  const errors: string[] = [];

  for (const shot of script.shots) {
    for (const id of shot.visible) {
      if (!entityIds.has(id)) {
        errors.push(`plano ${shot.number}: "${id}" no tiene ficha`);
      }
    }
  }
  for (const event of script.events) {
    if (!entityIds.has(event.entityId)) {
      errors.push(`evento de "${event.entityId}" sin ficha`);
    }
  }
  for (const detail of script.implied) {
    if (!entityIds.has(detail.entityId)) {
      errors.push(`detalle de "${detail.entityId}" sin ficha`);
    }
  }

  const locations = script.entities.filter((entity) => entity.kind === "location");
  if (locations.length < 1) {
    errors.push("tiene que haber al menos una localización");
  }
  if (script.shots.length < 1) {
    errors.push("el guion no contiene ningún plano");
  }

  return errors;
}

/** Contradicciones de continuidad o geometría detectadas por el código; se devuelven al LLM para que las corrija. */
export function contradictions(script: Script): string[] {
  return script.shots.flatMap((shot) =>
    factsFor(script, shot.number).warnings.map((warning) => `plano ${shot.number}: ${warning}`),
  );
}
