/**
 * Orquestador principal del pipeline de Mini Pryxon:
 *   Guion PDF -> extracción + auditoría del libro -> fichas (entidades, estados, vistas)
 *   -> plano ancla -> resto de planos -> revisión/diagnóstico/corrección -> raccord entre planos
 *   -> vídeo opcional por plano.
 *
 * Todas las escrituras en el proyecto pasan por `updateProject()` para ser seguras en paralelo.
 */
import { checksFor, factsFor, findEntity, fullDescription, location, type ShotFacts } from "./continuity.ts";
import { contradictions, parseScript, readScript, validate } from "./ingest.ts";
import { engine, using, videoEngine } from "./models/index.ts";
import type { ImageRequest } from "./models/types.ts";
import * as prompts from "./prompts.ts";
import { applyPatch, applyPatches, auditBook, repairBook } from "./repair.ts";
import { compare, diagnose, review } from "./review.ts";
import type {
  Annotation,
  Check,
  Entity,
  Heading,
  Mode,
  Point,
  Project,
  Reference,
  Script,
  Take,
  Verdict,
  VideoTake,
} from "./schema.ts";
import { cameraShift, placeViews, sameCamera } from "./staging.ts";
import {
  create,
  getCachedMedia,
  getSetting,
  hash,
  load,
  putCachedMedia,
  readImage,
  saveImage,
  saveVideo,
  updateProject,
} from "./store.ts";

const MAX_FIX_ATTEMPTS = 2;

export type Log = (message: string) => void;
export type ShouldCancel = () => boolean;

export class CancelledError extends Error {
  constructor() {
    super("Operación cancelada por el usuario");
  }
}

function checkCancelled(shouldCancel?: ShouldCancel): void {
  if (shouldCancel?.()) throw new CancelledError();
}

export function current(): Project {
  const project = load();
  if (!project) throw new Error("Todavía no hay ningún guion cargado");
  return project;
}

/* ---------- Ingesta y proyectos ---------- */

export async function ingest(pdf: Buffer, log: Log, shouldCancel?: ShouldCancel): Promise<Project> {
  const text = await readScript(pdf);
  let totalTextUsd = 0;
  let previousJson = "";
  let problems: string[] = [];
  let bestCandidate: { script: Script; pendingWarnings: number } | undefined;

  for (let attempt = 1; attempt <= 3; attempt++) {
    checkCancelled(shouldCancel);
    log(`Leyendo el guion (intento ${attempt})`);

    const inputText = problems.length
      ? `${text}\n\nTU VERSIÓN ANTERIOR:\n${previousJson}\n\nCORRIGE ESTOS ERRORES Y DEJA IGUAL LO DEMÁS:\n${problems.join("\n")}`
      : text;

    const result = await parseScript(inputText);
    previousJson = JSON.stringify(result.value);
    totalTextUsd += result.usd;

    problems = validate(result.value);
    if (problems.length) continue;

    problems = contradictions(result.value);
    for (const warning of problems) {
      log(`Contradicción detectada: ${warning}`);
    }

    if (!bestCandidate || problems.length < bestCandidate.pendingWarnings) {
      bestCandidate = { script: result.value, pendingWarnings: problems.length };
    }
    if (!problems.length) break;
  }

  if (!bestCandidate) {
    throw new Error(`El guion no se pudo interpretar: ${problems.join("; ")}`);
  }

  checkCancelled(shouldCancel);
  log("Auditando el libro de continuidad");
  const audit = await auditBook(bestCandidate.script, text).catch((error: Error) => {
    log(`No se pudo auditar el libro: ${error.message}`);
    return { patches: [], usd: 0 };
  });

  const { script, repairs } = applyPatches(bestCandidate.script, audit.patches, {
    by: "lectura",
    source: text,
    approved: false,
  });
  totalTextUsd += audit.usd;

  for (const repair of repairs) {
    log(`Libro (${repair.status}): ${repair.reason}`);
  }

  return create({
    source: text,
    repairs,
    script,
    engine: using("imagen"),
    refs: {},
    refsApproved: false,
    takes: {},
    selected: { basic: {}, full: {} },
    videos: {},
    selectedVideos: {},
    textUsd: totalTextUsd,
  });
}

/** Duplica el proyecto actual sin imágenes ni vídeos para comparar motores sobre el mismo libro. */
export function duplicate(): Project {
  const { id: _ignored, ...rest } = current();
  return create({
    ...rest,
    engine: using("imagen"),
    refs: {},
    refsApproved: false,
    takes: {},
    selected: { basic: {}, full: {} },
    videos: {},
    selectedVideos: {},
    textUsd: 0,
  });
}

/* ---------- Fichas (entidades, vistas del lugar y estados derivados) ---------- */

export interface RefSpec {
  id: string;
  entityId: string;
  kind: "location" | "character" | "prop" | "state";
  label: string;
  prompt: string;
  aspect: ImageRequest["aspect"];
  view?: Heading;
  stateKey?: string;
  stateDescription?: string;
}

/**
 * Calcula qué fichas necesita el proyecto:
 * - Una vista del lugar por orientación cardinal única (evitando vistas redundantes a 90°).
 * - Una ficha base por personaje y objeto de atrezzo.
 * - Una ficha derivada (`objeto#estado`) cuando un evento declara un cambio físico permanente (`stateKey`).
 */
export function refSpecs(project: Project): RefSpec[] {
  const place = location(project.script);
  const usedViews = [...placeViews(project.script.shots)];
  const uniqueViews = [...new Set(usedViews.map(([, heading]) => heading))];

  const firstShotForView = (view: Heading) => {
    const firstNumber = usedViews.find(([, heading]) => heading === view)?.[0];
    return project.script.shots.find((shot) => shot.number === firstNumber);
  };

  const locationSpecs: RefSpec[] = uniqueViews.map((view, index) => ({
    id: `${place.id}@${view}`,
    entityId: place.id,
    kind: "location",
    label: `el lugar vacío, ${place.name}, vista ${view}`,
    prompt: prompts.locationPrompt(project.script, view, index > 0, firstShotForView(view)),
    aspect: "16:9",
    view,
  }));

  const entitySpecs: RefSpec[] = project.script.entities
    .filter((entity) => entity.kind !== "location")
    .map((entity) => ({
      id: entity.id,
      entityId: entity.id,
      kind: entity.kind === "character" ? "character" : "prop",
      label: `ficha de ${entity.name}`,
      prompt: prompts.referencePrompt(project.script, entity),
      aspect: "3:2",
    }));

  // Fichas derivadas por estado físico permanente (p. ej. taza#rota derivada de taza).
  const stateSpecs: RefSpec[] = [];
  const seenStates = new Set<string>();
  for (const event of project.script.events) {
    if (!event.stateKey || !event.state) continue;
    const entity = project.script.entities.find((item) => item.id === event.entityId);
    if (!entity || entity.kind !== "prop") continue;
    const slug = event.stateKey.toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
    const refId = `${entity.id}#${slug}`;
    if (seenStates.has(refId)) continue;
    seenStates.add(refId);
    stateSpecs.push({
      id: refId,
      entityId: entity.id,
      kind: "state",
      label: `ficha de ${entity.name} (${event.stateKey})`,
      prompt: prompts.stateReferencePrompt(project.script, entity, event.state),
      aspect: "3:2",
      stateKey: slug,
      stateDescription: event.state,
    });
  }

  return [...locationSpecs, ...entitySpecs, ...stateSpecs];
}

/** La huella depende de los datos visuales que definen la ficha, no de pequeños ajustes de redacción. */
function refFingerprint(project: Project, spec: RefSpec): string {
  const entity = findEntity(project.script, spec.entityId);
  const fixedDescriptions = spec.view
    ? project.script.entities
        .filter((item) => item.fixed)
        .map((item) => fullDescription(project.script, item))
    : [];
  const extra = spec.stateDescription ? [spec.stateDescription] : [];
  return hash(spec.id, fullDescription(project.script, entity), ...fixedDescriptions, ...extra);
}

export function staleRefs(project: Project): string[] {
  return refSpecs(project)
    .filter((spec) => project.refs[spec.id]?.fingerprint !== refFingerprint(project, spec))
    .map((spec) => spec.id);
}

async function generateImageWithCache(
  engineId: string,
  prompt: string,
  refFiles: string[],
  aspect: ImageRequest["aspect"],
  bypassCache = false,
): Promise<{ file: string; usd: number; cached: boolean }> {
  const model = engine(engineId);
  const quality = getSetting("calidad") ?? "medium";
  const cacheKey = hash("img", engineId, quality, aspect, prompt, ...refFiles);

  if (!bypassCache) {
    const cached = getCachedMedia(cacheKey, "img");
    if (cached) {
      return { file: cached.file, usd: 0, cached: true };
    }
  }

  const result = await model.generate({
    prompt,
    refs: refFiles.map(readImage),
    aspect,
  });
  const file = saveImage(result.data);
  putCachedMedia(cacheKey, file, result.usd);
  return { file, usd: result.usd, cached: false };
}

export async function makeRef(
  id: string,
  log: Log,
  note?: string,
  bypassCache = false,
  shouldCancel?: ShouldCancel,
): Promise<void> {
  checkCancelled(shouldCancel);
  const project = current();
  const specs = refSpecs(project);
  const spec = specs.find((candidate) => candidate.id === id);
  if (!spec) throw new Error(`No existe la ficha ${id}`);

  const entity = findEntity(project.script, spec.entityId);
  const previous = project.refs[id];
  const masterLocation = specs.find((candidate) => candidate.view);
  const baseLocationRef =
    masterLocation && spec.view && spec.id !== masterLocation.id ? project.refs[masterLocation.id] : undefined;
  const baseEntityRef = spec.stateKey ? project.refs[spec.entityId] : undefined;

  const changed = Boolean(previous && previous.fingerprint !== refFingerprint(project, spec));
  const fixedPropFiles = spec.view
    ? project.script.entities
        .filter((item) => item.fixed && project.refs[item.id])
        .map((item) => project.refs[item.id]!.file)
    : [];

  let prompt = spec.prompt;
  let sourceFiles: string[] = [
    ...fixedPropFiles,
    ...(baseLocationRef ? [baseLocationRef.file] : []),
    ...(baseEntityRef ? [baseEntityRef.file] : []),
  ];

  if (previous && (note || changed)) {
    prompt = note ? prompts.fixPrompt([note], []) : prompts.changePrompt(project.script, entity);
    sourceFiles = [previous.file, ...fixedPropFiles];
  }

  log(`Ficha: generando ${spec.label}`);

  const generateAndCheck = async (currentPrompt: string, files: string[], fresh: boolean) => {
    const generated = await generateImageWithCache(project.engine, currentPrompt, files, spec.aspect, fresh);
    if (generated.cached) log(`Ficha: reutilizada de caché (${spec.label})`);

    const expectedDesc = spec.stateDescription
      ? `${fullDescription(project.script, entity)} Estado: ${spec.stateDescription}`
      : fullDescription(project.script, entity);

    const checks: Check[] = [
      { id: "ficha", question: `¿La imagen cumple todo esto, sin contradecir nada?: ${expectedDesc}` },
      ...(spec.view ? [{ id: "vacio", question: "¿El lugar está vacío, sin personas?" }] : []),
      ...(note ? [{ id: "nota", question: `¿Se cumple esta nota de dirección, que manda sobre lo demás?: ${note}` }] : []),
    ];

    const inspected = await review(readImage(generated.file), [], checks);
    const failed = inspected.verdicts.filter((verdict) => verdict.result === "fallo");
    return {
      file: generated.file,
      usd: generated.usd + inspected.usd,
      failed,
    };
  };

  let best = await generateAndCheck(prompt, sourceFiles, bypassCache);
  let totalUsd = best.usd;

  if (best.failed.length) {
    checkCancelled(shouldCancel);
    log(`Ficha: corrigiendo ${spec.label}`);
    const orders = best.failed.map((verdict) => {
      const requirement =
        verdict.id === "nota"
          ? note
          : verdict.id === "vacio"
            ? "sin personas"
            : spec.stateDescription
              ? `${fullDescription(project.script, entity)} Estado: ${spec.stateDescription}`
              : fullDescription(project.script, entity);
      return `${verdict.reason} Tiene que cumplir: ${requirement}`;
    });
    const retry = await generateAndCheck(prompts.fixPrompt(orders, []), [best.file, ...fixedPropFiles], true);
    totalUsd += retry.usd;
    if (retry.failed.length < best.failed.length) {
      best = retry;
    }
  }

  updateProject((draft) => {
    const existing = draft.refs[id];
    draft.refs[id] = {
      id,
      entityId: spec.entityId,
      label: spec.label,
      file: best.file,
      fingerprint: refFingerprint(draft, spec),
      usd: (existing?.usd ?? 0) + totalUsd,
      ...(best.failed.length ? { issue: best.failed.map((v) => v.reason).join(" ") } : {}),
    };
  });
}

export async function makeRefs(ids: string[], log: Log, shouldCancel?: ShouldCancel): Promise<void> {
  // Orden: 1) fichas base de personajes y atrezzo, 2) fichas derivadas por estado, 3) vistas del lugar (que incluyen atrezzo fijo).
  const baseIds = ids.filter((id) => !id.includes("@") && !id.includes("#"));
  const stateIds = ids.filter((id) => id.includes("#"));
  const viewIds = ids.filter((id) => id.includes("@"));

  await Promise.all(baseIds.map((id) => makeRef(id, log, undefined, false, shouldCancel)));
  await Promise.all(stateIds.map((id) => makeRef(id, log, undefined, false, shouldCancel)));
  for (const viewId of viewIds) {
    await makeRef(viewId, log, undefined, false, shouldCancel);
  }
}

/* ---------- Edición manual de libro, planta y reparaciones ---------- */

export function describe(entityId: string, description: string): void {
  updateProject((project) => {
    findEntity(project.script, entityId).description = description.trim();
  });
}

export function setState(shotNumber: number, entityId: string, state: string): void {
  updateProject((project) => {
    const trimmed = state.trim() || null;
    const event = project.script.events.findLast((item) => item.entityId === entityId && item.shot === shotNumber);
    if (event) {
      event.state = trimmed;
      return;
    }
    const previous = project.script.events
      .filter((item) => item.entityId === entityId && item.shot < shotNumber)
      .sort((a, b) => a.shot - b.shot)
      .at(-1);
    project.script.events.push({
      shot: shotNumber,
      entityId,
      state: trimmed,
      stateKey: null,
      hidden: previous?.hidden ?? false,
      position: null,
      facing: null,
      evidence: "Editado por dirección",
    });
  });
}

export function moveEntity(shotNumber: number, entityId: string, position: Point): void {
  updateProject((project) => {
    findEntity(project.script, entityId);
    const existing = project.script.events.findLast((item) => item.entityId === entityId && item.shot === shotNumber);
    if (existing) {
      existing.position = position;
      return;
    }
    const previous = project.script.events
      .filter((item) => item.entityId === entityId && item.shot < shotNumber)
      .sort((a, b) => a.shot - b.shot)
      .at(-1);
    project.script.events.push({
      shot: shotNumber,
      entityId,
      state: null,
      stateKey: null,
      hidden: previous?.hidden ?? false,
      position,
      facing: null,
      evidence: "Movido en planta",
    });
  });
}

export function applyProposedRepair(index: number): void {
  updateProject((project) => {
    const repair = project.repairs?.[index];
    if (!repair || repair.status !== "propuesto") {
      throw new Error("Esa propuesta no existe o ya no está pendiente");
    }
    if (repair.target === "ficha" || !repair.patch) {
      throw new Error("Los avisos sobre imágenes de ficha deben corregirse regenerando la ficha");
    }
    const result = applyPatch(project.script, {
      target: repair.target,
      entityId: repair.entityId,
      shot: repair.shot,
      text: repair.patch.text,
      position: repair.patch.position,
      lookAt: repair.patch.lookAt,
      facing: repair.patch.facing,
      reason: repair.reason,
      evidence: repair.patch.evidence,
    });
    project.script = result.script;
    repair.status = "aplicado";
    repair.before = result.before;
    repair.after = result.after;
  });
}

export function dismissRepair(index: number): void {
  updateProject((project) => {
    const repair = project.repairs?.[index];
    if (!repair || repair.status !== "propuesto") {
      throw new Error("Esa propuesta no existe o ya no está pendiente");
    }
    repair.status = "descartado";
  });
}

export function toggleVerdictDismissed(shotNumber: number, verdictId: string): void {
  updateProject((project) => {
    const take = selectedTake(project, shotNumber, "full");
    if (!take) throw new Error(`El plano ${shotNumber} aún no tiene toma elegida`);
    const verdict = take.verdicts.find((item) => item.id === verdictId);
    if (!verdict) throw new Error(`No existe el aviso "${verdictId}"`);
    verdict.dismissed = !verdict.dismissed;
  });
}

/* ---------- Planos ---------- */

/**
 * Resuelve las referencias para un plano, priorizando lo que aparece en primer plano
 * y sustituyendo la ficha base por una ficha derivada de estado (`objeto#estado`) cuando exista.
 */
function refsFor(project: Project, facts: ShotFacts, mode: Mode): Reference[] {
  const place = location(project.script).id;
  const view = placeViews(project.script.shots).get(facts.shot.number);

  const pickEntityRefId = (entity: Entity): string => {
    const key = facts.state[entity.id]?.stateKey;
    if (key) {
      const slug = key.toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
      const stateRefId = `${entity.id}#${slug}`;
      if (project.refs[stateRefId]) return stateRefId;
    }
    return entity.id;
  };

  // Orden de prioridad: primero lo visible y el lugar; luego fondo y elementos cercanos.
  const orderedIds: string[] = [];
  if (view) orderedIds.push(`${place}@${view}`);
  orderedIds.push(...facts.visible.map(pickEntityRefId));
  if (mode === "full") {
    orderedIds.push(...facts.background.map(pickEntityRefId));
    orderedIds.push(...facts.nearby.map(pickEntityRefId));
  }

  const uniqueIds = [...new Set(orderedIds)];
  const model = engine(project.engine);
  // Reservamos 1 hueco para el plano ancla o la toma en edición si hiciera falta.
  const limit = Math.max(1, model.maxRefs - 1);

  return uniqueIds.slice(0, limit).map((id) => {
    const ref = project.refs[id];
    if (!ref) throw new Error(`Falta la ficha "${id}"`);
    return ref;
  });
}

/** El plano más abierto fija lugar y luz; el resto lo recibe como referencia de continuidad. */
export function anchorNumber(project: Project): number {
  return (project.script.shots.find((shot) => shot.size === "wide") ?? project.script.shots[0]!).number;
}

function viewOwner(project: Project, shotNumber: number) {
  const views = placeViews(project.script.shots);
  const view = views.get(shotNumber);
  return (
    project.script.shots.find((shot) => views.has(shot.number) && views.get(shot.number) === view) ??
    project.script.shots[0]!
  );
}

/** Calcula el encargo completo de un plano (hechos, referencias, prompt, checks y huella). */
export function brief(project: Project, shotNumber: number, mode: Mode) {
  const facts = factsFor(project.script, shotNumber);
  const refs = refsFor(project, facts, mode);
  const anchorShotNumber = anchorNumber(project);

  // Un plano cenital no comparte perspectiva con el ancla: pasarlo empujaría la cámara a un ángulo bajo.
  const anchor =
    mode === "full" && !facts.shot.camera.overhead && shotNumber !== anchorShotNumber
      ? selectedTake(project, anchorShotNumber, "full")
      : undefined;

  const anchorRelation = !anchor
    ? null
    : sameCamera(facts.shot, factsFor(project.script, anchorShotNumber).shot)
      ? "misma-camara"
      : "otro";

  const shifted = cameraShift(facts.shot, viewOwner(project, shotNumber));
  const prompt =
    mode === "basic"
      ? prompts.basicPrompt(project.script, facts, refs)
      : prompts.fullPrompt(project.script, facts, refs, anchorRelation, shifted);

  return {
    facts,
    refs,
    anchor,
    prompt,
    checks: checksFor(project.script, facts),
    fingerprint: shotFingerprint(project, facts, refs, mode),
  };
}

function shotFingerprint(project: Project, facts: ShotFacts, refs: Reference[], mode: Mode): string {
  const { shot, state } = facts;
  const { look, style, timeOfDay, rules } = project.script;
  const describeEntity = (entity: Entity) => [
    entity.id,
    entity.name,
    fullDescription(project.script, entity),
    state[entity.id]?.state ?? null,
  ];

  const payload =
    mode === "basic"
      ? [style, look, shot.type, shot.sourceText, shot.camera.description, shot.light]
      : [
          style,
          look,
          timeOfDay,
          rules,
          shot.type,
          shot.action,
          shot.camera.description,
          shot.camera.overhead,
          shot.light,
          facts.staging,
          facts.visible.map(describeEntity),
          facts.background.map(describeEntity),
          facts.nearby.map(describeEntity),
          facts.outOfFrame.map((entity) => entity.name),
          describeEntity(location(project.script)),
          sameCamera(shot, factsFor(project.script, anchorNumber(project)).shot),
          Math.max(6, Math.round(cameraShift(shot, viewOwner(project, shot.number)))),
        ];

  return hash(project.engine, mode, JSON.stringify(payload), ...refs.map((ref) => ref.file));
}

export function selectedTake(project: Project, shotNumber: number, mode: Mode): Take | undefined {
  return project.takes[shotNumber]?.find((take) => take.id === project.selected[mode][shotNumber]);
}

/** Fallos activos de una toma (excluye los avisos descartados manualmente por el director). */
export function failures(take: Take): Verdict[] {
  return take.verdicts.filter((verdict) => verdict.result === "fallo" && !verdict.dismissed);
}

export function staleShots(project: Project, mode: Mode): number[] {
  return project.script.shots
    .map((shot) => shot.number)
    .filter((shotNumber) => {
      const take = selectedTake(project, shotNumber, mode);
      if (!take) return false;
      try {
        return take.fingerprint !== brief(project, shotNumber, mode).fingerprint;
      } catch {
        return false;
      }
    });
}

type Brief = ReturnType<typeof brief>;
interface ShootOptions {
  kind: Take["kind"];
  prompt: string;
  files: string[];
  note?: string;
  annotations?: Annotation[];
  bypassCache?: boolean;
}

const carriedChecks = (take: Take): Check[] =>
  take.verdicts
    .filter((verdict) => verdict.id === "nota" || verdict.against != null)
    .map(({ id, question, against }) => ({ id, question, ...(against != null && { against }) }));

const activeNote = (take: Take) => (take.verdicts.some((verdict) => verdict.id === "nota") ? take.note : undefined);

function addTextUsd(usd: number): void {
  if (!Number.isFinite(usd) || usd <= 0) return;
  updateProject((project) => {
    project.textUsd += usd;
  });
}

async function inspectTake(file: string, shotBrief: Brief, mode: Mode, extraChecks: Check[]) {
  const project = current();
  const comparedImages = new Map<number, ReturnType<typeof readImage>>();

  const usableExtra = extraChecks.filter((check) => {
    if (check.against == null) return true;
    const otherTake = selectedTake(project, check.against, mode);
    if (otherTake) comparedImages.set(check.against, readImage(otherTake.file));
    return Boolean(otherTake);
  });

  const refsWithImages = shotBrief.refs.map((ref) => ({ ...ref, image: readImage(ref.file) }));
  return review(readImage(file), refsWithImages, [...shotBrief.checks, ...usableExtra], comparedImages);
}

async function shoot(
  shotNumber: number,
  mode: Mode,
  options: ShootOptions,
  extraChecks: Check[] = [],
): Promise<Take> {
  const project = current();
  const shotBrief = brief(project, shotNumber, mode);
  const model = engine(project.engine);
  const files = options.files.slice(0, model.maxRefs);

  const startedAt = Date.now();
  const generated = await generateImageWithCache(
    project.engine,
    options.prompt,
    files,
    "16:9",
    options.bypassCache ?? false,
  );
  const inspected = await inspectTake(generated.file, shotBrief, mode, extraChecks);

  return {
    id: hash(generated.file, String(startedAt), String(Math.random())),
    mode,
    engine: project.engine,
    reviewer: using("revisor"),
    kind: options.kind,
    file: generated.file,
    prompt: options.prompt,
    refs: files,
    fingerprint: shotBrief.fingerprint,
    note: options.note,
    annotations: options.annotations,
    verdicts: inspected.verdicts,
    usd: generated.usd + inspected.usd,
    seconds: Math.round((Date.now() - startedAt) / 1000),
  };
}

function storeTake(shotNumber: number, take: Take, select: boolean): void {
  updateProject((project) => {
    (project.takes[shotNumber] ??= []).push(take);
    if (select) project.selected[take.mode][shotNumber] = take.id;
  });
}

function selectTake(shotNumber: number, take: Take): void {
  updateProject((project) => {
    project.selected[take.mode][shotNumber] = take.id;
  });
}

/** Lo que antes fallaba y ahora pasa a `no_visible` no cuenta como arreglado. */
export function improves(next: Take, base: Take): boolean {
  const hiddenPreviouslyFailed = failures(base).filter((verdict) =>
    next.verdicts.some((candidate) => candidate.id === verdict.id && candidate.result === "no_visible"),
  ).length;
  return failures(next).length + hiddenPreviouslyFailed < failures(base).length;
}

const filesFromScratch = (shotBrief: Brief) => [
  ...shotBrief.refs.map((ref) => ref.file),
  ...(shotBrief.anchor ? [shotBrief.anchor.file] : []),
];

/** Genera un plano desde sus fichas. En modo completo ejecuta hasta dos iteraciones de corrección. */
export async function makeShot(
  shotNumber: number,
  mode: Mode,
  log: Log,
  bypassCache = false,
  shouldCancel?: ShouldCancel,
): Promise<void> {
  checkCancelled(shouldCancel);
  const project = current();
  const shotBrief = brief(project, shotNumber, mode);

  log(`Plano ${shotNumber}: generando`);
  const first = await shoot(shotNumber, mode, {
    kind: "generado",
    prompt: shotBrief.prompt,
    files: filesFromScratch(shotBrief),
    bypassCache,
  });
  storeTake(shotNumber, first, true);

  if (mode === "full") {
    await improve(shotNumber, first, log, true, shouldCancel);
  }
}

async function fixBook(shotNumber: number, problems: string[], log: Log): Promise<boolean> {
  const snapshot = current();
  const proposed = await repairBook(snapshot.script, snapshot.source, shotNumber, problems);
  addTextUsd(proposed.usd);

  let appliedAny = false;
  let loggedRepairs: Project["repairs"] = [];

  updateProject((project) => {
    const result = applyPatches(project.script, proposed.patches, {
      by: "revisor",
      shot: shotNumber,
      source: project.source,
      approved: true,
      allowed: (nextScript) => refSpecs({ ...project, script: nextScript }).every((spec) => Boolean(project.refs[spec.id])),
    });
    project.script = result.script;
    (project.repairs ??= []).push(...result.repairs);
    loggedRepairs = result.repairs;
    appliedAny = result.repairs.some((repair) => repair.status === "aplicado");
  });

  for (const repair of loggedRepairs) {
    log(`Plano ${shotNumber}: libro ${repair.status} — ${repair.reason}`);
  }
  return appliedAny;
}

/**
 * Bucle de corrección:
 * 1) Diagnostica dónde está la causa (imagen, libro, ficha o aceptable).
 * 2) Si es del libro, repara el libro a ciegas y re-evalúa la toma sin regenerar.
 * 3) Si es de la imagen, aplica edición dirigida; si no mejora, el segundo intento parte de cero desde las fichas.
 */
async function improve(
  shotNumber: number,
  initialTake: Take,
  log: Log,
  selectImproved = true,
  shouldCancel?: ShouldCancel,
): Promise<Take> {
  let best = initialTake;
  let retryFromScratch = false;
  let repairedBookOnce = false;
  const triedOrders: string[] = [];
  const note = activeNote(initialTake);

  for (let attempt = 1; attempt <= MAX_FIX_ATTEMPTS && failures(best).length > 0; ) {
    checkCancelled(shouldCancel);
    const project = current();
    const shotBrief = brief(project, shotNumber, "full");
    const currentFailures = failures(best);

    const comparedRefs = [...new Set(currentFailures.flatMap((v) => v.against ?? []))].flatMap((otherShot) => {
      const otherTake = selectedTake(project, otherShot, "full");
      return otherTake
        ? [{ label: `plano ${otherShot}, ya elegido, con el que tiene que casar`, image: readImage(otherTake.file) }]
        : [];
    });

    const diagnosis = await diagnose(
      readImage(best.file),
      [...shotBrief.refs.map((ref) => ({ label: ref.label, image: readImage(ref.file) })), ...comparedRefs],
      shotBrief.prompt,
      currentFailures,
      triedOrders,
      note,
    );
    addTextUsd(diagnosis.usd);

    const sheetIssues = diagnosis.items.filter((item) => item.cause === "ficha");
    if (sheetIssues.length && !triedOrders.length) {
      log(`Plano ${shotNumber}: revisa las fichas de referencia`);
      updateProject((draft) => {
        const list = (draft.repairs ??= []);
        for (const issue of sheetIssues) {
          if (list.some((existing) => existing.reason === issue.instruction)) continue;
          list.push({
            by: "revisor",
            shot: shotNumber,
            target: "ficha",
            entityId: null,
            before: "",
            after: "Aclara la descripción o genera otra versión de la ficha.",
            reason: issue.instruction,
            status: "propuesto",
          });
        }
      });
    }

    const bookIssues = diagnosis.items.filter((item) => item.cause === "libro");
    if (bookIssues.length && !repairedBookOnce) {
      repairedBookOnce = true;
      const changed = await fixBook(
        shotNumber,
        bookIssues.map((item) => item.instruction),
        log,
      );
      if (changed) {
        best = await recheck(shotNumber, best);
        continue;
      }
    }

    const imageOrders = diagnosis.items.filter((item) => item.cause === "imagen").map((item) => item.instruction);
    if (!imageOrders.length) {
      log(`Plano ${shotNumber}: quedan ${currentFailures.length} aviso(s) para revisión manual`);
      break;
    }

    log(
      `Plano ${shotNumber}: ${retryFromScratch ? "rehaciendo desde las fichas" : "corrigiendo"} ${imageOrders.length} fallo(s) (intento ${attempt})`,
    );

    const editOptions: ShootOptions = retryFromScratch
      ? {
          kind: "corregido",
          note,
          prompt: prompts.retryPrompt(shotBrief.prompt, note ? [...imageOrders, note] : imageOrders),
          files: filesFromScratch(shotBrief),
          bypassCache: true,
        }
      : {
          kind: "corregido",
          note,
          prompt: prompts.fixPrompt(imageOrders, shotBrief.refs, note),
          files: [best.file, ...shotBrief.refs.map((ref) => ref.file)],
          bypassCache: true,
        };

    const fixed = await shoot(shotNumber, "full", editOptions, carriedChecks(best));
    const isBetter = improves(fixed, best);
    storeTake(shotNumber, fixed, isBetter && selectImproved);

    if (isBetter) {
      best = fixed;
    } else {
      triedOrders.push(...imageOrders);
    }
    retryFromScratch = !isBetter;
    attempt++;
  }

  return best;
}

/** Re-evalúa una toma existente con las preguntas actuales del libro sin regenerar la imagen. */
async function recheck(shotNumber: number, take: Take): Promise<Take> {
  const shotBrief = brief(current(), shotNumber, take.mode);
  const inspected = await inspectTake(take.file, shotBrief, take.mode, carriedChecks(take));

  let updatedTake!: Take;
  updateProject((project) => {
    const target = project.takes[shotNumber]?.find((candidate) => candidate.id === take.id);
    if (!target) throw new Error("Esa toma ya no existe");
    target.reviewer = using("revisor");
    target.verdicts = inspected.verdicts;
    target.fingerprint = shotBrief.fingerprint;
    target.usd += inspected.usd;
    updatedTake = target;
  });
  return updatedTake;
}

/**
 * Nota de dirección con soporte opcional de anotaciones visuales dibujadas sobre el fotograma
 * (recuadro, flecha o pin). Edita la toma elegida sin tocar el resto del storyboard.
 */
export async function redirect(
  shotNumber: number,
  note: string,
  log: Log,
  annotations: Annotation[] = [],
  shouldCancel?: ShouldCancel,
): Promise<void> {
  checkCancelled(shouldCancel);
  const project = current();
  const baseTake = selectedTake(project, shotNumber, "full");
  if (!baseTake) throw new Error(`El plano ${shotNumber} aún no tiene toma`);

  const shotBrief = brief(project, shotNumber, "full");
  const spatialHints = prompts.describeAnnotations(annotations);
  const orders = [note, ...spatialHints].filter(Boolean);
  const summaryNote = [note, ...annotations.map((a) => a.label).filter(Boolean)].filter(Boolean).join(" · ");

  log(`Plano ${shotNumber}: aplicando nota de dirección`);
  const extraChecks: Check[] = [
    ...carriedChecks(baseTake).filter((check) => check.id !== "nota"),
    { id: "nota", question: `¿Se cumple la nota de dirección «${summaryNote}»?` },
  ];

  const first = await shoot(
    shotNumber,
    "full",
    {
      kind: "a mano",
      note: summaryNote,
      annotations: annotations.length ? annotations : undefined,
      prompt: prompts.fixPrompt(orders, shotBrief.refs),
      files: [baseTake.file, ...shotBrief.refs.map((ref) => ref.file)],
      bypassCache: true,
    },
    extraChecks,
  );
  storeTake(shotNumber, first, false);

  const best = await improve(shotNumber, first, log, false, shouldCancel);
  // La toma de partida incumplía la nota nueva (+1 fallo equivalente).
  if (failures(best).length <= failures(baseTake).length + 1) {
    selectTake(shotNumber, best);
  } else {
    log(`Plano ${shotNumber}: la nota empeoraba el resto; se conserva la toma anterior (la nueva queda guardada)`);
  }
}

export async function accept(shotNumber: number, log: Log): Promise<void> {
  const take = selectedTake(current(), shotNumber, "full");
  if (!take) throw new Error(`El plano ${shotNumber} aún no tiene toma`);
  log(`Plano ${shotNumber}: volviendo a revisar`);
  await recheck(shotNumber, take);
}

/**
 * Actualiza únicamente los planos desfasados (p. ej. tras cambiar una chaqueta o mover una cámara)
 * editando la toma existente en lugar de rehacerla desde cero.
 */
export async function refresh(log: Log, shouldCancel?: ShouldCancel): Promise<void> {
  const project = current();
  const stale = staleShots(project, "full");

  await Promise.all(
    stale.map(async (shotNumber) => {
      checkCancelled(shouldCancel);
      const snapshot = current();
      const shotBrief = brief(snapshot, shotNumber, "full");
      const before = selectedTake(snapshot, shotNumber, "full")!;

      log(`Plano ${shotNumber}: comprobando cambios`);
      const checked = await recheck(shotNumber, before);
      const changedRefs = shotBrief.refs.filter((ref) => !before.refs.includes(ref.file));

      if (!changedRefs.length) {
        if (failures(checked).length) {
          await improve(shotNumber, checked, log, true, shouldCancel);
        } else {
          log(`Plano ${shotNumber}: sigue siendo válido`);
        }
        return;
      }

      const orders = changedRefs.map(
        (ref) =>
          `Adapta la imagen a la referencia nueva: ${ref.label}. ${fullDescription(snapshot.script, findEntity(snapshot.script, ref.entityId))}`,
      );
      log(`Plano ${shotNumber}: actualizando ${orders.length} referencia(s)`);

      const first = await shoot(
        shotNumber,
        "full",
        {
          kind: "actualizado",
          note: activeNote(checked),
          prompt: prompts.fixPrompt(orders, shotBrief.refs, activeNote(checked)),
          files: [checked.file, ...shotBrief.refs.map((ref) => ref.file)],
          bypassCache: true,
        },
        carriedChecks(checked),
      );
      storeTake(shotNumber, first, false);

      const best = await improve(shotNumber, first, log, false, shouldCancel);
      if (failures(best).length <= failures(checked).length) {
        selectTake(shotNumber, best);
        return;
      }

      log(`Plano ${shotNumber}: la actualización empeoraba; sigue la toma anterior marcada como desfasada`);
      updateProject((draft) => {
        const original = draft.takes[shotNumber]?.find((item) => item.id === checked.id);
        if (original) original.fingerprint = before.fingerprint;
      });
    }),
  );
}

/* ---------- Raccord entre planos ---------- */

export function chosenShots(project: Project, mode: Mode) {
  return project.script.shots.flatMap((shot) => {
    const take = selectedTake(project, shot.number, mode);
    if (!take) return [];
    const facts = factsFor(project.script, shot.number);
    const cam = shot.camera;
    const entityStates = [...facts.visible, ...facts.background].map(
      (entity) => `- ${entity.name}: ${facts.state[entity.id]?.state ?? "sin cambios"}`,
    );
    return [
      {
        number: shot.number,
        take: take.id,
        image: readImage(take.file),
        facts: [
          `Cámara: ${cam.description} En planta (${cam.position.x}, ${cam.position.y}) mirando a (${cam.lookAt.x}, ${cam.lookAt.y})`,
          `Acción: ${shot.action}`,
          ...entityStates,
          ...facts.staging.map((rule) => `- ${rule}`),
        ].join("\n"),
      },
    ];
  });
}

export async function matchShots(mode: Mode, log: Log, shouldCancel?: ShouldCancel): Promise<void> {
  checkCancelled(shouldCancel);
  const shots = chosenShots(current(), mode);
  if (shots.length < 2) return;

  log("Comparando los planos entre sí (raccord)");
  const { issues, usd } = await compare(shots);

  updateProject((project) => {
    project.textUsd += usd;
    for (const shot of shots) {
      const targetTake = project.takes[shot.number]?.find((item) => item.id === shot.take);
      if (!targetTake) continue;
      const raccordVerdicts: Verdict[] = issues
        .filter((issue) => issue.shot === shot.number)
        .map((issue, index) => ({
          id: `raccord${index}`,
          against: issue.against,
          question: `Comparado con el plano ${issue.against}: ${issue.question}`,
          result: "fallo",
          reason: issue.observed,
        }));
      targetTake.verdicts = [...targetTake.verdicts.filter((v) => v.against == null), ...raccordVerdicts];
    }
  });

  log(issues.length ? `${issues.length} fallo(s) de raccord detectados` : "Todos los planos casan");

  if (mode === "full") {
    const affectedShots = [...new Set(issues.map((issue) => issue.shot))].sort((a, b) => a - b);
    for (const shotNumber of affectedShots) {
      checkCancelled(shouldCancel);
      const take = selectedTake(current(), shotNumber, mode);
      if (take) await improve(shotNumber, take, log, true, shouldCancel);
    }
  }
}

export async function makeStoryboard(mode: Mode, log: Log, shouldCancel?: ShouldCancel): Promise<void> {
  const project = current();
  const anchor = anchorNumber(project);
  const allShots = project.script.shots.map((shot) => shot.number);

  if (mode === "full") {
    await makeShot(anchor, mode, log, false, shouldCancel);
  }

  const remaining = allShots.filter((shotNumber) => mode === "basic" || shotNumber !== anchor);
  await Promise.all(remaining.map((shotNumber) => makeShot(shotNumber, mode, log, false, shouldCancel)));

  if (mode === "full" && staleShots(current(), mode).length) {
    await refresh(log, shouldCancel);
  }

  await matchShots(mode, log, shouldCancel);
}

/* ---------- Vídeo por plano (Image-to-Video) ---------- */

export function selectedVideo(project: Project, shotNumber: number): VideoTake | undefined {
  const id = project.selectedVideos?.[shotNumber];
  if (!id) return undefined;
  return project.videos?.[shotNumber]?.find((clip) => clip.id === id);
}

export async function makeShotVideo(
  shotNumber: number,
  log: Log,
  options: { motionPrompt?: string; durationSeconds?: number; useNextShotAsEnd?: boolean } = {},
  shouldCancel?: ShouldCancel,
): Promise<VideoTake> {
  checkCancelled(shouldCancel);
  const project = current();
  const baseTake = selectedTake(project, shotNumber, "full");
  if (!baseTake) {
    throw new Error(`Genera primero la imagen del plano ${shotNumber} antes de pasarlo a vídeo`);
  }

  const facts = factsFor(project.script, shotNumber);
  const videoModel = videoEngine(using("video"));
  const durationSeconds = Math.max(3, Math.min(videoModel.maxDurationSeconds, options.durationSeconds ?? 5));
  const prompt = prompts.videoPrompt(project.script, facts, options.motionPrompt);

  const nextTake = options.useNextShotAsEnd ? selectedTake(project, shotNumber + 1, "full") : undefined;
  const firstFrame = readImage(baseTake.file);
  const lastFrame = nextTake ? readImage(nextTake.file) : undefined;

  log(`Plano ${shotNumber}: generando vídeo de ${durationSeconds} s con ${videoModel.label}`);
  const startedAt = Date.now();
  const result = await videoModel.generate({
    prompt,
    firstFrame,
    lastFrame,
    durationSeconds,
    aspect: "16:9",
  });

  const file = saveVideo(result.data);
  const clip: VideoTake = {
    id: hash(file, String(startedAt)),
    shotNumber,
    engine: videoModel.id,
    file,
    prompt,
    durationSeconds,
    sourceTakeId: baseTake.id,
    usd: result.usd,
    seconds: Math.round((Date.now() - startedAt) / 1000),
    createdAt: new Date().toISOString(),
  };

  updateProject((draft) => {
    draft.videos ??= {};
    draft.selectedVideos ??= {};
    (draft.videos[shotNumber] ??= []).push(clip);
    draft.selectedVideos[shotNumber] = clip.id;
  });

  log(`Plano ${shotNumber}: vídeo listo (${clip.seconds} s, ${clip.usd.toFixed(2)} $)`);
  return clip;
}

/* ---------- Desglose de costes ---------- */

export interface CostBreakdown {
  total: number;
  refs: number;
  shots: number;
  textAndReview: number;
  videos: number;
  byShot: Record<number, { selectedTakeUsd: number; allTakesUsd: number; videoUsd: number }>;
}

const safeUsd = (value: number | undefined) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

export function costBreakdown(project: Project): CostBreakdown {
  const refs = Object.values(project.refs).reduce((sum, ref) => sum + safeUsd(ref.usd), 0);
  const shots = Object.values(project.takes)
    .flat()
    .reduce((sum, take) => sum + safeUsd(take.usd), 0);
  const videos = Object.values(project.videos ?? {})
    .flat()
    .reduce((sum, clip) => sum + safeUsd(clip.usd), 0);
  const textAndReview = safeUsd(project.textUsd);

  const byShot: CostBreakdown["byShot"] = {};
  for (const shot of project.script.shots) {
    const takesForShot = project.takes[shot.number] ?? [];
    const selected = selectedTake(project, shot.number, "full");
    const clipsForShot = project.videos?.[shot.number] ?? [];
    byShot[shot.number] = {
      selectedTakeUsd: safeUsd(selected?.usd),
      allTakesUsd: takesForShot.reduce((sum, take) => sum + safeUsd(take.usd), 0),
      videoUsd: clipsForShot.reduce((sum, clip) => sum + safeUsd(clip.usd), 0),
    };
  }

  return {
    total: refs + shots + textAndReview + videos,
    refs,
    shots,
    textAndReview,
    videos,
    byShot,
  };
}

export function totalUsd(project: Project): number {
  return costBreakdown(project).total;
}
