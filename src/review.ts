/** Revisor: mira el fotograma junto a sus referencias y contesta las preguntas del libro de continuidad. */
import { z } from "zod";
import { ask } from "./models/llm.ts";
import type { RefImage } from "./models/types.ts";
import type { Check, Reference, Verdict } from "./schema.ts";

const Answer = z.object({ answers: z.array(z.object({ id: z.string(), observed: z.string().describe("Lo que se ve, antes de decidir"), result: z.enum(["ok", "fallo", "no_visible"]) })) });

const SYSTEM = `Eres script de rodaje. Compara un fotograma con sus referencias y contesta cada pregunta. Primero describe lo que ves en "observed", en una frase, y después decide.
"fallo" solo si la imagen lo contradice de forma visible y un montador lo notaría. "no_visible" si el encuadre no permite saberlo. Una diferencia de luz, ángulo, escala o postura no es un fallo de identidad. Izquierda y derecha son siempre las del espectador.`;

export async function review(frame: RefImage, refs: (Reference & { image: RefImage })[], checks: Check[]): Promise<{ verdicts: Verdict[]; usd: number }> {
  const roles = ["Imagen 1: FOTOGRAMA a revisar", ...refs.map((r, i) => `Imagen ${i + 2}: ${r.label}`)].join("\n");
  const { value, usd } = await ask(process.env.REVIEW_MODEL ?? "gpt-6-luna", Answer, SYSTEM,
    `${roles}\n\nPREGUNTAS\n${checks.map((c) => `[${c.id}] ${c.question}`).join("\n")}`, [frame, ...refs.map((r) => r.image)]);
  const byId = new Map(value.answers.map((a) => [a.id.replace(/^\[|\]$/g, ""), a]));
  return { usd, verdicts: checks.map((c) => {
    const a = byId.get(c.id);
    return { ...c, result: a?.result ?? "no_visible", reason: a?.observed ?? "El revisor no contestó" };
  }) };
}
