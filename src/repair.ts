/**
 * Reparación del libro de continuidad y de la planta.
 *
 * El supervisor que propone parches NO ve la imagen a propósito: decide solo con el guion
 * y los datos estructurados para evitar adaptar el libro a una toma defectuosa.
 * Además, el código valida cada parche antes de aceptarlo: rechaza citas inventadas o cambios
 * que introduzcan nuevas contradicciones geométricas o de estado.
 */
import { z } from "zod";
import { contradictions, validate } from "./ingest.ts";
import { ask } from "./models/llm.ts";
import { Heading, Point, type Repair, type Script } from "./schema.ts";

export const Patch = z.object({
  target: z.enum(["descripcion", "estado", "posicion", "orientacion", "camara"]),
  entityId: z.string().nullable().describe("ID del personaje, objeto o lugar. null si target es 'camara'"),
  shot: z.number().int().nullable().describe("Plano desde el que aplica. null si target es 'descripcion'"),
  text: z.string().nullable().describe("Texto nuevo COMPLETO de la descripción, estado o cámara. null si no cambia"),
  position: Point.nullable().describe("Posición nueva en planta de la entidad o cámara. null si no cambia"),
  lookAt: Point.nullable().describe("Punto de mira nuevo. Solo para 'camara'"),
  facing: Heading.nullable().describe("Hacia dónde apunta la parte delantera en planta. Solo para 'orientacion'"),
  reason: z.string().describe("Qué estaba mal, explicado en una frase"),
  evidence: z.string().describe("Cita LITERAL del guion que respalda el cambio, o vacío si el guion no lo dice"),
});
export type Patch = z.infer<typeof Patch>;

const PatchList = z.object({ patches: z.array(Patch) });

const SHARED_RULES = `Coordenadas de la planta en metros: x crece hacia el este, y crece hacia el sur.
Propón solo cambios imprescindibles; si no hace falta ninguno, devuelve la lista vacía. No inventes personajes, objetos ni acciones, ni contradigas el guion.
"descripcion" es el aspecto permanente. "estado" es una condición visible desde un plano hasta el siguiente cambio. "posicion", "orientacion" y "camara" pertenecen a la planta. No uses puntos cardinales en los textos: en una imagen no se ven.`;

const AUDIT_SYSTEM = `Eres un script (supervisor de continuidad) veterano repasando los datos extraídos de un guion antes de rodar. Busca fallos que harían que dos planos no casen:
- Rasgos visibles sin fijar que cada plano pintaría distinto (hora de un reloj, suelo seco o mojado, si se ve el sol, luz encendida/apagada). Fíjalos en "descripcion".
- Objetos con delante y detrás sin orientación o inconsistentes con su movimiento posterior. Fija "orientacion" desde el plano 1.
- Cámaras incoherentes con el tipo de plano o al otro lado del eje.
- Posiciones incompatibles con el guion.
- Estados que se arrastran a planos donde ya no aplican.
${SHARED_RULES}`;

const REPAIR_SYSTEM = `Eres un script (supervisor de continuidad). Al revisar un plano, se sospecha que el fallo viene del libro de continuidad o de la planta y no de la imagen. No ves la imagen a propósito: decide solo con el guion y los datos.
Modifica el libro únicamente si contradice al guion, se contradice a sí mismo o es ambiguo. Si el libro es correcto, devuelve una lista vacía.
${SHARED_RULES}`;

const normalizeText = (text: string) => text.toLowerCase().replace(/[\s«»"“”]+/g, " ").trim();

/** Texto completo del guion si se conservó; si no, reconstrucción a partir del texto de cada plano. */
export function sourceOf(script: Script, source?: string): string {
  return source ?? script.shots.map((shot) => `${shot.number}. ${shot.sourceText}`).join("\n");
}

const stringifyValue = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));

/** Aplica un parche sobre una copia del guion. Lanza un error explicativo si rompe alguna invariante. */
export function applyPatch(script: Script, patch: Patch): { script: Script; before: string; after: string } {
  const copy = structuredClone(script);
  let before: unknown;
  let after: unknown;

  if (patch.target === "camara") {
    const shot = copy.shots.find((candidate) => candidate.number === patch.shot);
    if (!shot) throw new Error(`no existe el plano ${patch.shot}`);

    const formatCamera = () =>
      `${shot.camera.description} (${shot.camera.position.x}, ${shot.camera.position.y}) → (${shot.camera.lookAt.x}, ${shot.camera.lookAt.y})`;
    before = formatCamera();
    if (patch.text?.trim()) shot.camera.description = patch.text.trim();
    if (patch.position) shot.camera.position = patch.position;
    if (patch.lookAt) shot.camera.lookAt = patch.lookAt;
    after = formatCamera();
  } else {
    const entity = copy.entities.find((candidate) => candidate.id === patch.entityId);
    if (!entity) throw new Error(`"${patch.entityId}" no tiene ficha`);

    if (patch.target === "descripcion") {
      if (!patch.text?.trim()) throw new Error("falta el texto");
      before = entity.description;
      entity.description = patch.text.trim();
      after = entity.description;
    } else {
      if (!copy.shots.some((shot) => shot.number === patch.shot)) {
        throw new Error(`no existe el plano ${patch.shot}`);
      }

      const history = copy.events
        .filter((event) => event.entityId === entity.id && event.shot <= patch.shot!)
        .sort((a, b) => a.shot - b.shot);

      let event = history.findLast((item) => item.shot === patch.shot);
      if (!event) {
        event = {
          shot: patch.shot!,
          entityId: entity.id,
          state: null,
          stateKey: null,
          hidden: history.at(-1)?.hidden ?? false,
          position: null,
          facing: null,
          evidence: patch.evidence,
        };
        copy.events.push(event);
      }

      if (patch.target === "estado") {
        if (!patch.text?.trim()) throw new Error("falta el texto");
        before = history.findLast((item) => item.state)?.state ?? "sin describir";
        event.state = patch.text.trim();
        after = event.state;
      } else if (patch.target === "orientacion") {
        if (!patch.facing) throw new Error("falta la orientación");
        before = history.findLast((item) => item.facing)?.facing ?? "sin orientación";
        event.facing = patch.facing;
        after = event.facing;
      } else {
        if (!patch.position) throw new Error("falta la posición");
        before = history.findLast((item) => item.position)?.position ?? "sin posición";
        event.position = patch.position;
        after = event.position;
      }
    }
  }

  if (stringifyValue(before) === stringifyValue(after)) {
    throw new Error("no cambia nada");
  }

  const structuralErrors = validate(copy);
  if (structuralErrors.length) {
    throw new Error(structuralErrors.join("; "));
  }

  const existingContradictions = contradictions(script);
  const newContradictions = contradictions(copy);
  if (newContradictions.length > existingContradictions.length) {
    const added = newContradictions.find((item) => !existingContradictions.includes(item));
    throw new Error(`crea una contradicción: ${added}`);
  }

  return { script: copy, before: stringifyValue(before), after: stringifyValue(after) };
}

export interface ApplyPatchesOptions {
  by: Repair["by"];
  shot?: number;
  source?: string;
  /** Cuando las fichas ya están aprobadas, los cambios sin respaldo literal del guion solo se proponen. */
  approved: boolean;
  allowed?: (nextScript: Script) => boolean;
}

/** Filtra y aplica una lista de parches respetando citas literales, invariantes y aprobación humana. */
export function applyPatches(
  script: Script,
  patches: Patch[],
  options: ApplyPatchesOptions,
): { script: Script; repairs: Repair[] } {
  const normalizedSource = normalizeText(sourceOf(script, options.source));
  const repairs: Repair[] = [];
  let currentScript = script;

  // Primera pasada: si un parche falla únicamente por una contradicción temporal (p. ej. mover un
  // personaje antes de mover la cámara del mismo lote), se difiere y se reintenta al final.
  const applySingle = (patch: Patch, allowDefer: boolean): "deferred" | void => {
    const baseRepair = {
      by: options.by,
      shot: patch.shot ?? options.shot ?? null,
      target: patch.target,
      entityId: patch.entityId,
      reason: patch.reason,
      patch: {
        text: patch.text,
        position: patch.position,
        lookAt: patch.lookAt,
        facing: patch.facing,
        evidence: patch.evidence,
      },
    };

    try {
      const normalizedQuote = normalizeText(patch.evidence);
      if (normalizedQuote && !normalizedSource.includes(normalizedQuote)) {
        throw new Error("la cita no está en el guion");
      }

      const applied = applyPatch(currentScript, patch);
      if (options.allowed && !options.allowed(applied.script)) {
        throw new Error("necesitaría fichas que no están aprobadas");
      }

      const requiresHumanApproval =
        options.approved && (patch.target === "descripcion" || (patch.target === "estado" && !normalizedQuote));

      if (!requiresHumanApproval) {
        currentScript = applied.script;
      }

      repairs.push({
        ...baseRepair,
        before: applied.before,
        after: applied.after,
        status: requiresHumanApproval ? "propuesto" : "aplicado",
      });
    } catch (error) {
      const message = (error as Error).message;
      if (allowDefer && message.startsWith("crea una contradicción:")) {
        return "deferred";
      }
      repairs.push({
        ...baseRepair,
        before: "",
        after: patch.text ?? patch.facing ?? JSON.stringify(patch.position ?? patch.lookAt),
        status: "rechazado",
        why: message,
      });
    }
  };

  const deferred: Patch[] = [];
  for (const patch of patches) {
    if (applySingle(patch, true) === "deferred") {
      deferred.push(patch);
    }
  }
  for (const patch of deferred) {
    applySingle(patch, false);
  }

  return { script: currentScript, repairs };
}

const serializeBook = (script: Script) => JSON.stringify(script, null, 1);

/** Auditoría preventiva del libro recién extraído antes de gastar en imágenes. */
export async function auditBook(script: Script, source: string) {
  const { value, usd } = await ask(
    "supervisor",
    PatchList,
    AUDIT_SYSTEM,
    `GUION\n${source}\n\nDATOS EXTRAÍDOS\n${serializeBook(script)}`,
  );
  return { patches: value.patches, usd };
}

/** Propone reparaciones al libro o la planta cuando el diagnóstico apunta a un fallo en los datos. */
export async function repairBook(script: Script, source: string | undefined, shotNumber: number, problems: string[]) {
  const prompt = [
    `GUION\n${sourceOf(script, source)}`,
    `LIBRO Y PLANTA\n${serializeBook(script)}`,
    `PROBLEMA EN EL PLANO ${shotNumber}\n${problems.map((p) => `- ${p}`).join("\n")}`,
  ].join("\n\n");

  const { value, usd } = await ask("supervisor", PatchList, REPAIR_SYSTEM, prompt);
  return { patches: value.patches, usd };
}
