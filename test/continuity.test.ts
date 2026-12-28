import assert from "node:assert/strict";
import { test } from "node:test";
import { checksFor, factsFor, findEntity, fullDescription, stateAt } from "../src/continuity.ts";
import { describeAnnotations, fullPrompt } from "../src/prompts.ts";
import type { Script, Shot } from "../src/schema.ts";
import { crossesAxis, gazeDirection, heading, placeViews, project } from "../src/staging.ts";

const cam = (x: number, y: number, lx: number, ly: number) => ({
  description: "fija",
  overhead: false,
  position: { x, y },
  lookAt: { x: lx, y: ly },
});

const shot = (number: number, over: Partial<Shot> = {}): Shot => ({
  number,
  type: "PLANO MEDIO",
  size: "medium",
  action: "Ana espera",
  sourceText: "",
  light: "fría",
  camera: cam(5, 10, 5, 5),
  visible: ["ana"],
  gaze: null,
  ...over,
});

const ev = (
  n: number,
  entityId: string,
  state: string | null,
  position: { x: number; y: number } | null = null,
  hidden = false,
  stateKey: string | null = null,
) => ({
  shot: n,
  entityId,
  state,
  stateKey,
  hidden,
  position,
  facing: null,
  evidence: "",
});

const script: Script = {
  title: "t",
  style: "fotorrealista",
  look: "sobrio",
  rules: ["Sin texto legible"],
  sequence: "s",
  timeOfDay: "Amanecer",
  stage: { width: 20, depth: 10, description: "" },
  entities: [
    { id: "ana", kind: "character", name: "Ana", description: "Abrigo rojo.", fixed: false, landmark: false, elevation: "mid", span: { x: 0, y: 0 } },
    { id: "leo", kind: "character", name: "Leo", description: "Abrigo gris.", fixed: false, landmark: false, elevation: "mid", span: { x: 0, y: 0 } },
    { id: "taza", kind: "prop", name: "La taza", description: "Blanca.", fixed: false, landmark: false, elevation: "mid", span: { x: 0, y: 0 } },
    { id: "reloj", kind: "prop", name: "El reloj", description: "Redondo.", fixed: true, landmark: true, elevation: "overhead", span: { x: 0, y: 0 } },
    { id: "sala", kind: "location", name: "Sala", description: "Grande.", fixed: true, landmark: true, elevation: "mid", span: { x: 0, y: 0 } },
  ],
  implied: [{ entityId: "ana", detail: "Lleva guantes", shot: 3, evidence: "" }],
  events: [
    ev(1, "ana", "de pie", { x: 5, y: 5 }),
    ev(1, "leo", null, { x: 12, y: 5 }),
    ev(1, "reloj", null, { x: 5, y: 2 }),
    ev(1, "taza", "entera", { x: 5.5, y: 5 }),
    ev(2, "taza", "rota", null, false, "rota"),
    ev(4, "taza", null, null, true),
  ],
  shots: [
    shot(1),
    shot(2, { visible: ["ana", "taza"], gaze: { who: "ana", target: "leo" } }),
    shot(3, { size: "close" }),
    shot(4, { visible: ["ana", "taza"] }),
  ],
};

test("un estado y su stateKey se arrastran hasta que otro evento los cambia", () => {
  assert.equal(stateAt(script, "taza", 1).state, "entera");
  assert.equal(stateAt(script, "taza", 1).stateKey, null);
  assert.equal(stateAt(script, "taza", 3).state, "rota");
  assert.equal(stateAt(script, "taza", 3).stateKey, "rota");
  assert.deepEqual(stateAt(script, "taza", 3).position, { x: 5.5, y: 5 });
});

test("un detalle citado en el plano 3 ya está en la ficha y en el prompt del 1", () => {
  assert.match(fullDescription(script, findEntity(script, "ana")), /guantes/);
  assert.match(fullPrompt(script, factsFor(script, 1), [], null), /guantes/);
});

test("izquierda y derecha dependen de la cámara", () => {
  const south = shot(1, { camera: cam(5, 10, 5, 5) });
  const north = shot(1, { camera: cam(5, 0, 5, 5) });
  assert.ok(project(south, { x: 6, y: 5 })!.x > 0);
  assert.ok(project(north, { x: 6, y: 5 })!.x < 0);
  assert.equal(project(south, { x: 5, y: 11 }), null);
});

test("raccord de miradas: quien se mira mira a lados opuestos", () => {
  const a = { x: 5, y: 5 };
  const b = { x: 12, y: 5 };
  assert.match(gazeDirection(shot(1), a, b), /derecha/);
  assert.match(gazeDirection(shot(1, { camera: cam(12, 10, 12, 5) }), b, a), /izquierda/);
});

test("detecta el salto de eje y la vista del lugar", () => {
  const a = { x: 5, y: 5 };
  const b = { x: 12, y: 5 };
  assert.equal(crossesAxis({ x: 5, y: 10 }, { x: 8, y: 1 }, a, b), true);
  assert.equal(crossesAxis({ x: 5, y: 10 }, { x: 8, y: 9 }, a, b), false);
  assert.equal(heading(shot(1)), "N");
});

test("el atrezzo fijo aparece en planos medios/abiertos, pero un objeto de techo no se fuerza en un primer plano", () => {
  assert.deepEqual(factsFor(script, 1).background.map((e) => e.id), ["reloj"]);
  assert.deepEqual(factsFor(script, 3).background.map((e) => e.id), []);
});

test("un tren parado sigue al fondo aunque su centro quede fuera de cuadro", () => {
  const copy = structuredClone(script);
  copy.entities.push({
    id: "tren",
    kind: "prop",
    name: "El tren",
    description: "Oscuro.",
    fixed: false,
    landmark: true,
    elevation: "ground",
    span: { x: 40, y: 0 },
  });
  copy.events.push(ev(1, "tren", "parado", { x: 20, y: 2 }));
  assert.ok(factsFor(copy, 1).background.some((e) => e.id === "tren"));
});

test("solo un contraplano pide otra vista del lugar", () => {
  const views = placeViews([
    shot(1, { size: "wide", camera: cam(5, 0, 5, 9) }),
    shot(2, { camera: cam(0, 5, 5, 5) }),
    shot(3, { camera: cam(5, 9, 5, 0) }),
  ]);
  assert.deepEqual([...views.values()], ["S", "S", "N"]);
});

test("avisa si alguien está de pie dentro del tren", () => {
  const copy = structuredClone(script);
  copy.entities.push({
    id: "tren",
    kind: "prop",
    name: "El tren",
    description: "Oscuro.",
    fixed: false,
    landmark: true,
    elevation: "ground",
    span: { x: 40, y: 3 },
  });
  copy.events.push(ev(1, "tren", "parado", { x: 5, y: 5 }));
  assert.match(factsFor(copy, 1).warnings.join(), /dentro del espacio/);
});

test("lo grande que está en cuadro no genera avisos ni pregunta por su lado", () => {
  const copy = structuredClone(script);
  copy.shots[0]!.visible.push("reloj");
  copy.shots[0]!.camera = cam(5, 0, 5, 5);
  const facts = factsFor(copy, 1);
  assert.ok(!facts.warnings.join().includes("El reloj") && !facts.staging.join().includes("El reloj"));
});

test("lo fijo que queda en otro tramo no debe verse", () => {
  const copy = structuredClone(script);
  copy.shots[0]!.camera = cam(15, 10, 15, 5);
  assert.deepEqual(factsFor(copy, 1).outOfFrame.map((e) => e.id), ["reloj"]);
});

test("avisa si alguien sigue sosteniendo algo ya guardado", () => {
  const copy = structuredClone(script);
  copy.events.push(ev(2, "ana", "sostiene la taza"));
  assert.match(factsFor(copy, 4).warnings.join(), /Falta un evento/);
});

test("avisa si algo guardado figura como visible", () => {
  assert.match(factsFor(script, 4).warnings.join(), /La taza figura como guardado/);
});

test("el revisor pregunta por estado, personas y puesta en escena", () => {
  const questions = checksFor(script, factsFor(script, 2))
    .map((c) => c.question)
    .join("\n");
  assert.match(questions, /«rota»/);
  assert.match(questions, /únicas personas son Ana\?/);
  assert.match(questions, /Ana mira hacia la derecha/);
});

test("las anotaciones visuales sobre el fotograma se traducen a coordenadas claras", () => {
  const descriptions = describeAnnotations([
    { kind: "box", x: 0.1, y: 0.1, x2: 0.3, y2: 0.3, label: "Quitar reflejo" },
    { kind: "arrow", x: 0.5, y: 0.5, x2: 0.2, y2: 0.5, label: "Mirar a la izquierda" },
    { kind: "pin", x: 0.8, y: 0.8, label: "Bolsillo lateral" },
  ]);
  assert.match(descriptions[0]!, /zona superior-izquierda.*10%-30%.*Quitar reflejo/);
  assert.match(descriptions[1]!, /flecha.*50%.*20%.*Mirar a la izquierda/);
  assert.match(descriptions[2]!, /zona inferior-derecha.*Bolsillo lateral/);
});
