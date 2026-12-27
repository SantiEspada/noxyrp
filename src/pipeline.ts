/** Orquesta: fichas -> plano ancla -> resto de planos -> revisar -> corregir. */
import { checksFor, factsFor, findEntity, fullDescription, location, type ShotFacts } from "./continuity.ts";
import { contradictions, parseScript, readScript, validate } from "./ingest.ts";
import { DEFAULT_ENGINE, engine } from "./models/index.ts";
import type { ImageRequest } from "./models/types.ts";
import * as prompts from "./prompts.ts";
import { review } from "./review.ts";
import type { Heading, Mode, Project, Reference, Script, Take } from "./schema.ts";
import { cameraShift, placeViews, sameCamera } from "./staging.ts";
import { hash, load, readImage, save, saveImage } from "./store.ts";

const MAX_FIXES = 2;
export type Log = (message: string) => void;

export function current(): Project {
  const p = load();
  if (!p) throw new Error("Todavía no hay ningún guion cargado");
  return p;
}

export async function ingest(pdf: Buffer, log: Log): Promise<Project> {
  const text = await readScript(pdf);
  let usd = 0, previous = "", problems: string[] = [], best: { script: Script; pending: number } | undefined;
  for (let attempt = 1; attempt <= 3; attempt++) {
    log(`Leyendo el guion (intento ${attempt})`);
    const r = await parseScript(problems.length ? `${text}\n\nTU VERSIÓN ANTERIOR:\n${previous}\n\nCORRIGE ESTOS ERRORES Y DEJA IGUAL LO DEMÁS:\n${problems.join("\n")}` : text);
    previous = JSON.stringify(r.value);
    usd += r.usd;
    problems = validate(r.value);
    if (problems.length) continue;
    problems = contradictions(r.value);
    problems.forEach((x) => log(`Contradicción: ${x}`));
    if (!best || problems.length < best.pending) best = { script: r.value, pending: problems.length };
    if (!problems.length) break;
  }
  if (best) {
    const project: Project = { script: best.script, engine: DEFAULT_ENGINE, refs: {}, refsApproved: false, takes: {}, selected: { basic: {}, full: {} }, textUsd: usd };
    save(project);
    return project;
  }
  throw new Error(`El guion no se pudo interpretar: ${problems.join("; ")}`);
}

/* ---------- Fichas ---------- */

interface RefSpec { id: string; entityId: string; label: string; prompt: string; aspect: ImageRequest["aspect"]; view?: Heading }

/** Qué fichas hacen falta: una por personaje y objeto móvil, y solo las vistas del lugar que usa alguna cámara. */
export function refSpecs(p: Project): RefSpec[] {
  const place = location(p.script);
  const views = [...new Set(placeViews(p.script.shots).values())];
  return [
    ...views.map((v, i) => ({ id: `${place.id}@${v}`, entityId: place.id, label: `el lugar vacío, ${place.name}, vista ${v}`, prompt: prompts.locationPrompt(p.script, v, i > 0), aspect: "16:9" as const, view: v })),
    ...p.script.entities.filter((e) => e.kind !== "location").map((e) => ({ id: e.id, entityId: e.id, label: `ficha de ${e.name}`, prompt: prompts.referencePrompt(p.script, e), aspect: "3:2" as const })),
  ];
}
/** La ficha se queda desfasada cuando cambia lo que describe, no cuando se retoca la redacción del prompt. */
const refFingerprint = (p: Project, s: RefSpec) => hash(s.id, fullDescription(p.script, findEntity(p.script, s.entityId)),
  ...(s.view ? p.script.entities.filter((e) => e.fixed).map((e) => fullDescription(p.script, e)) : []));

export const staleRefs = (p: Project) => refSpecs(p).filter((s) => p.refs[s.id]?.fingerprint !== refFingerprint(p, s)).map((s) => s.id);

export async function makeRef(id: string, log: Log, note?: string): Promise<void> {
  const p = current();
  const spec = refSpecs(p).find((s) => s.id === id);
  if (!spec) throw new Error(`No existe la ficha ${id}`);
  const entity = findEntity(p.script, spec.entityId);
  const old = p.refs[id];
  const master = refSpecs(p).find((s) => s.view);
  const base = master && spec.view && spec.id !== master.id ? p.refs[master.id] : undefined;
  const changed = old && old.fingerprint !== refFingerprint(p, spec);
  const dressing = spec.view ? p.script.entities.filter((e) => e.fixed && p.refs[e.id]).map((e) => p.refs[e.id]!.file) : [];
  let prompt = spec.prompt, sources: string[] = [...dressing, ...(base ? [base.file] : [])];
  if (old && (note || changed)) {
    prompt = note ? prompts.fixPrompt([note], []) : prompts.changePrompt(p.script, entity);
    sources = [old.file, ...dressing];
  }
  log(`Ficha: ${spec.label}`);
  const r = await engine(p.engine).generate({ prompt, refs: sources.map(readImage), aspect: spec.aspect });
  const now = current();
  now.refs[id] = { id, entityId: spec.entityId, label: spec.label, file: saveImage(r.data), fingerprint: refFingerprint(p, spec), usd: (old?.usd ?? 0) + r.usd };
  save(now);
}

export async function makeRefs(ids: string[], log: Log): Promise<void> {
  // El lugar va después del atrezzo, porque lleva puesto el que es fijo. Y sus vistas, en orden: todas derivan de la primera.
  const views = ids.filter((i) => i.includes("@")), rest = ids.filter((i) => !i.includes("@"));
  await Promise.all(rest.map((i) => makeRef(i, log)));
  for (const v of views) await makeRef(v, log);
}

/** Cambia una ficha escrita. Las imágenes que dependen de ella quedan marcadas como desfasadas. */
export function describe(id: string, description: string): void {
  const p = current();
  findEntity(p.script, id).description = description.trim();
  save(p);
}

/** Corrige un estado del libro. Vale desde ese plano hasta el siguiente cambio. */
export function setState(number: number, entityId: string, state: string): void {
  const p = current();
  const event = p.script.events.findLast((e) => e.entityId === entityId && e.shot === number);
  if (!event) throw new Error("En ese plano no cambia nada: edita el plano donde empieza el estado");
  event.state = state.trim() || null;
  save(p);
}

/* ---------- Planos ---------- */

function refsFor(p: Project, f: ShotFacts, mode: Mode): Reference[] {
  const place = location(p.script).id;
  const view = placeViews(p.script.shots).get(f.shot.number);
  const ids = view ? [`${place}@${view}`] : [];
  ids.push(...f.visible.map((e) => e.id));
  if (mode === "full") ids.push(...[...f.background, ...f.nearby].map((e) => e.id));
  return [...new Set(ids)].map((id) => {
    const r = p.refs[id];
    if (!r) throw new Error(`Falta la ficha "${id}"`);
    return r;
  });
}

/** El plano más abierto fija lugar y luz. Los demás lo reciben como referencia de continuidad. */
export const anchorNumber = (p: Project) => (p.script.shots.find((s) => s.size === "wide") ?? p.script.shots[0]!).number;

/** El plano para el que se hizo cada vista del lugar. */
const viewOwner = (p: Project, number: number) => {
  const views = placeViews(p.script.shots);
  return p.script.shots.find((s) => views.has(s.number) && views.get(s.number) === views.get(number)) ?? p.script.shots[0]!;
};

/** Encargo de un plano. Si su huella cambia (ficha nueva, cámara movida), la toma queda desfasada. */
export function brief(p: Project, number: number, mode: Mode) {
  const facts = factsFor(p.script, number);
  const refs = refsFor(p, facts, mode);
  // Un cenital no comparte encuadre con nadie: darle el plano ancla lo arrastra a un ángulo bajo.
  const anchor = mode === "full" && !facts.shot.camera.overhead && number !== anchorNumber(p) ? selectedTake(p, anchorNumber(p), "full") : undefined;
  const prompt = mode === "basic" ? prompts.basicPrompt(p.script, facts, refs) : prompts.fullPrompt(p.script, facts, refs, !anchor ? null : sameCamera(facts.shot, factsFor(p.script, anchorNumber(p)).shot) ? "misma-camara" : "otro", cameraShift(facts.shot, viewOwner(p, number)));
  return { facts, refs, anchor, prompt, checks: checksFor(p.script, facts), fingerprint: hash(p.engine, mode, prompt, ...refs.map((r) => r.file)) };
}

export const selectedTake = (p: Project, n: number, mode: Mode): Take | undefined => p.takes[n]?.find((t) => t.id === p.selected[mode][n]);
export const failures = (t: Take) => t.verdicts.filter((v) => v.result === "fallo");

export function staleShots(p: Project, mode: Mode): number[] {
  return p.script.shots.map((s) => s.number).filter((n) => {
    const t = selectedTake(p, n, mode);
    try { return t && t.fingerprint !== brief(p, n, mode).fingerprint } catch { return false }
  });
}

type Shoot = { kind: Take["kind"]; prompt: string; files: string[]; note?: string };

async function shoot(p: Project, number: number, mode: Mode, how: Shoot): Promise<Take> {
  const b = brief(p, number, mode);
  const model = engine(p.engine);
  if (how.files.length > model.maxRefs) throw new Error(`${model.label} admite ${model.maxRefs} referencias y el plano ${number} necesita ${how.files.length}`);
  const start = Date.now();
  const r = await model.generate({ prompt: how.prompt, refs: how.files.map(readImage), aspect: "16:9" });
  const file = saveImage(r.data);
  const check = await review(readImage(file), b.refs.map((x) => ({ ...x, image: readImage(x.file) })), b.checks);
  return { id: hash(file, String(start)), mode, engine: p.engine, kind: how.kind, file, prompt: how.prompt, refs: how.files, fingerprint: b.fingerprint, note: how.note, verdicts: check.verdicts, usd: r.usd + check.usd, seconds: Math.round((Date.now() - start) / 1000) };
}

function keep(number: number, take: Take, select: boolean): void {
  const p = current();
  (p.takes[number] ??= []).push(take);
  if (select) p.selected[take.mode][number] = take.id;
  save(p);
}

/** Genera un plano desde sus fichas. En modo completo corrige hasta dos veces y se queda con la mejor toma. */
export async function makeShot(number: number, mode: Mode, log: Log): Promise<void> {
  const p = current();
  const b = brief(p, number, mode);
  const files = [...b.refs.map((r) => r.file), ...(b.anchor ? [b.anchor.file] : [])];
  log(`Plano ${number}: generando`);
  const first = await shoot(p, number, mode, { kind: "generado", prompt: b.prompt, files });
  keep(number, first, true);
  if (mode === "full") await improve(number, first, log);
}

async function improve(number: number, first: Take, log: Log): Promise<void> {
  let best = first;
  for (let i = 1; i <= MAX_FIXES && failures(best).length; i++) {
    const problems = failures(best).map((v) => `${v.question} Ahora mismo: ${v.reason}`);
    log(`Plano ${number}: corrigiendo ${problems.length} fallo(s), intento ${i}`);
    const p = current(), b = brief(p, number, "full");
    const fixed = await shoot(p, number, "full", { kind: "corregido", prompt: prompts.fixPrompt(problems, b.refs), files: [best.file, ...b.refs.map((r) => r.file)] });
    const better = failures(fixed).length < failures(best).length;
    keep(number, fixed, better);
    if (better) best = fixed; // si no mejora, el siguiente intento vuelve a partir de la mejor: así no se acumula deriva
  }
}

/** Nota de dirección: "más cerrado", "que baje la mirada". Edita la toma elegida sin tocar los demás planos. */
export async function redirect(number: number, note: string, log: Log): Promise<void> {
  const p = current(), take = selectedTake(p, number, "full");
  if (!take) throw new Error(`El plano ${number} aún no tiene toma`);
  const b = brief(p, number, "full");
  log(`Plano ${number}: ${note}`);
  keep(number, await shoot(p, number, "full", { kind: "a mano", note, prompt: prompts.fixPrompt([note], b.refs), files: [take.file, ...b.refs.map((r) => r.file)] }), true);
}

/** "Sigue valiendo": vuelve a revisar la toma con las preguntas de ahora y la da por vigente, sin generar nada. */
export async function accept(number: number, log: Log): Promise<void> {
  const before = current(), take = selectedTake(before, number, "full");
  if (!take) throw new Error(`El plano ${number} aún no tiene toma`);
  const b = brief(before, number, "full");
  log(`Plano ${number}: revisando otra vez`);
  const check = await review(readImage(take.file), b.refs.map((x) => ({ ...x, image: readImage(x.file) })), b.checks);
  const p = current();
  Object.assign(selectedTake(p, number, "full")!, { verdicts: check.verdicts, fingerprint: b.fingerprint, usd: take.usd + check.usd });
  save(p);
}

/**
 * Pone al día los planos desfasados sin rehacerlos: revisa cada toma con las preguntas de ahora y edita solo
 * lo que ya no cumple. Si la ficha cambiada no afecta a lo que se ve, la toma se conserva y no se genera nada.
 */
export async function refresh(log: Log): Promise<void> {
  const p = current();
  await Promise.all(staleShots(p, "full").map(async (n) => {
    const b = brief(p, n, "full"), before = selectedTake(p, n, "full")!;
    await accept(n, log);
    const old = selectedTake(current(), n, "full")!;
    const swapped = b.refs.filter((r) => !before.refs.includes(r.file));
    const problems = [
      ...swapped.map((r) => `Adapta la imagen a la referencia nueva: ${r.label}. ${fullDescription(p.script, findEntity(p.script, r.entityId))}`),
      ...failures(old).map((v) => `${v.question} Ahora mismo: ${v.reason}`),
    ];
    if (!problems.length) return log(`Plano ${n}: sigue valiendo`);
    log(`Plano ${n}: actualizando ${problems.length} cosa(s)`);
    keep(n, await shoot(p, n, "full", { kind: "actualizado", prompt: prompts.fixPrompt(problems, b.refs), files: [old.file, ...b.refs.map((r) => r.file)] }), true);
  }));
}

export async function makeStoryboard(mode: Mode, log: Log): Promise<void> {
  const p = current(), anchor = anchorNumber(p), all = p.script.shots.map((s) => s.number);
  if (mode === "full") await makeShot(anchor, mode, log);
  await Promise.all(all.filter((n) => mode === "basic" || n !== anchor).map((n) => makeShot(n, mode, log)));
}

export function totalUsd(p: Project): number {
  return p.textUsd + Object.values(p.refs).reduce((a, r) => a + r.usd, 0) + Object.values(p.takes).flat().reduce((a, t) => a + t.usd, 0);
}
