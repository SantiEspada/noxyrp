/**
 * Revisor visual de continuidad en tres fases independientes:
 * - `review`: contesta preguntas concretas de sí/no sacadas del libro de continuidad.
 * - `diagnose`: clasifica cada fallo (imagen, libro, ficha o aceptable) y redacta órdenes precisas.
 * - `compare`: compara todos los planos elegidos entre sí para detectar fallos de raccord.
 */
import { z } from "zod";
import { ask } from "./models/llm.ts";
import type { RefImage } from "./models/types.ts";
import type { Check, Reference, Verdict } from "./schema.ts";

export interface SeenImage {
  label: string;
  image: RefImage;
}

const formatImageRoles = (images: SeenImage[]) =>
  images.map((item, index) => `Imagen ${index + 1}: ${item.label}`).join("\n");

const normalizeId = (id: string) => id.replace(/^\[|\]$/g, "");

const ReviewAnswer = z.object({
  answers: z.array(
    z.object({
      id: z.string(),
      observed: z.string().describe("Descripción objetiva en una frase de lo que se ve antes de decidir"),
      result: z.enum(["ok", "fallo", "no_visible"]),
    }),
  ),
});

const REVIEW_SYSTEM = `Eres script de rodaje. Compara un fotograma con sus referencias y contesta cada pregunta. Primero describe lo que ves en "observed", en una frase, y después decide.
Marca "fallo" solo si la imagen contradice la pregunta de forma visible y un montador lo notaría. Marca "no_visible" si el encuadre no permite saberlo.
Una diferencia normal de luz, ángulo, escala o postura no es un fallo de identidad.
En composición cinematográfica, colocar a un personaje ligeramente descentrado siguiendo la regla de los tercios o dejando aire hacia donde mira es correcto y NO es un fallo de posición ni de encuadre.
Izquierda y derecha son siempre las del espectador.`;

export async function review(
  frame: RefImage,
  refs: (Reference & { image: RefImage })[],
  checks: Check[],
  comparedShots: Map<number, RefImage> = new Map(),
): Promise<{ verdicts: Verdict[]; usd: number }> {
  const images: SeenImage[] = [
    { label: "FOTOGRAMA a revisar", image: frame },
    ...refs.map((ref) => ({ label: ref.label, image: ref.image })),
    ...[...comparedShots].map(([shotNumber, image]) => ({
      label: `plano ${shotNumber}, ya elegido, de la misma secuencia`,
      image,
    })),
  ];

  const prompt = `${formatImageRoles(images)}\n\nPREGUNTAS\n${checks.map((c) => `[${c.id}] ${c.question}`).join("\n")}`;
  const { value, usd } = await ask("revisor", ReviewAnswer, REVIEW_SYSTEM, prompt, images.map((item) => item.image));

  const answerById = new Map(value.answers.map((answer) => [normalizeId(answer.id), answer]));
  const verdicts: Verdict[] = checks.map((check) => {
    const answer = answerById.get(check.id);
    const rawResult = answer?.result ?? "no_visible";
    // Si un elemento era obligatorio (`required`) y no se ve, cuenta como fallo y no como duda.
    const result = check.required && answer && rawResult === "no_visible" ? "fallo" : rawResult;
    return {
      ...check,
      result,
      reason: answer?.observed ?? "El revisor no contestó",
    };
  });

  return { usd, verdicts };
}

const DiagnosisSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      cause: z.enum(["imagen", "libro", "ficha", "aceptable"]),
      instruction: z
        .string()
        .describe("Si la causa es 'imagen': orden visual concreta para retocar. Si no, el problema en una frase."),
    }),
  ),
});
export type Diagnosis = z.infer<typeof DiagnosisSchema>["items"][number];

const DIAGNOSE_SYSTEM = `Eres script de rodaje y hablas con quien retoca la imagen. Un fotograma no ha pasado la revisión. Para cada fallo decide la causa:
- "imagen": el encargo es claro y la imagen no lo cumple. Es el caso habitual.
- "libro": el encargo es ambiguo, se contradice o pide algo imposible con esa cámara. Explica qué falla, sin adaptar el libro a una toma mala.
- "ficha": la imagen de referencia no coincide con su propia descripción, o dos referencias se contradicen.
- "aceptable": mirándolo bien, la imagen cumple (por ejemplo, encuadre cinematográfico correcto con aire de mirada) o el cambio responde a una nota de dirección.

Para "imagen", escribe una ORDEN en positivo describiendo el resultado visible medido en el cuadro: qué elemento, hacia qué borde, por dónde corta el encuadre, qué queda delante o detrás. Nunca escribas una pregunta ni órdenes vagas como "corrige la mirada".
Si una orden ya se intentó sin éxito, formúlala de otra manera. Las órdenes no pueden contradecirse entre sí. Izquierda y derecha son las del espectador.`;

export async function diagnose(
  frame: RefImage,
  refs: SeenImage[],
  order: string,
  failed: Verdict[],
  triedOrders: string[],
  note?: string,
): Promise<{ items: Diagnosis[]; usd: number }> {
  const images: SeenImage[] = [{ label: "FOTOGRAMA que no ha pasado", image: frame }, ...refs];
  const prompt = [
    formatImageRoles(images),
    `ENCARGO\n${order}`,
    note ? `NOTA DE DIRECCIÓN\n${note}` : "",
    `FALLOS\n${failed.map((verdict) => `[${verdict.id}] ${verdict.question} Se ve: ${verdict.reason}`).join("\n")}`,
    triedOrders.length ? `YA SE INTENTÓ SIN ÉXITO\n${triedOrders.map((item) => `- ${item}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const { value, usd } = await ask(
    "supervisor",
    DiagnosisSchema,
    DIAGNOSE_SYSTEM,
    prompt,
    images.map((item) => item.image),
  );

  const byId = new Map(value.items.map((item) => [normalizeId(item.id), item]));
  const items: Diagnosis[] = failed.map((verdict) => {
    const found = byId.get(verdict.id);
    return {
      id: verdict.id,
      cause: found?.cause ?? "imagen",
      instruction:
        found?.instruction ??
        `Tiene que cumplirse: ${verdict.question.replace(/[¿?]/g, "")}. Ahora: ${verdict.reason}`,
    };
  });

  return { usd, items };
}

const CompareIssues = z.object({
  issues: z.array(
    z.object({
      shot: z.number().int().describe("Número de plano que hay que cambiar"),
      against: z.number().int().describe("Número de plano con el que no casa"),
      question: z
        .string()
        .describe("Pregunta de sí o no que hoy se contesta 'no' y pasará a 'sí' al corregirlo"),
      observed: z.string().describe("Qué se ve en cada uno de los dos planos"),
    }),
  ),
});
export type Issue = z.infer<typeof CompareIssues>["issues"][number];

const COMPARE_SYSTEM = `Eres montador y buscas fallos de raccord. Recibes los planos de una secuencia en orden y lo que el libro de continuidad dice de cada uno. Compara los planos entre sí y señala solo lo que cambia sin explicación en el libro: un objeto que salta de lado, algo que aparece o desaparece, ropa, peinado o guantes distintos, hora de un reloj, suelo mojado/seco, cielo, luces, arquitectura o orientación de vehículos.
Antes de señalar un cambio de lado, comprueba si la cámara cambió de posición. Un cambio de tamaño de plano, desenfoque o encuadre no es un fallo.
Señala como plano a cambiar el que contradice al libro; si ninguno lo contradice, el más cerrado de los dos. Si todo casa, devuelve una lista vacía.`;

export async function compare(
  shots: { number: number; facts: string; image: RefImage }[],
): Promise<{ issues: Issue[]; usd: number }> {
  const imageRoles = formatImageRoles(shots.map((shot) => ({ label: `plano ${shot.number}`, image: shot.image })));
  const bookSummary = shots.map((shot) => `PLANO ${shot.number}\n${shot.facts}`).join("\n\n");

  const { value, usd } = await ask(
    "supervisor",
    CompareIssues,
    COMPARE_SYSTEM,
    `${imageRoles}\n\nLIBRO\n${bookSummary}`,
    shots.map((shot) => shot.image),
  );

  const validShotNumbers = new Set(shots.map((shot) => shot.number));
  const issues = value.issues.filter(
    (issue) => issue.shot !== issue.against && validShotNumbers.has(issue.shot) && validShotNumbers.has(issue.against),
  );
  return { usd, issues };
}
