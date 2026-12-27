import assert from "node:assert/strict";
import { test } from "node:test";
import { checksFor, factsFor, fullDescription, findEntity, stateAt } from "../src/continuity.ts";
import { fullPrompt } from "../src/prompts.ts";
import type { Script, Shot } from "../src/schema.ts";
import { crossesAxis, gazeDirection, heading, placeViews, project } from "../src/staging.ts";

const cam = (x: number, y: number, lx: number, ly: number) => ({ description: "fija", overhead: false, position: { x, y }, lookAt: { x: lx, y: ly } });
const shot = (number: number, over: Partial<Shot> = {}): Shot => ({ number, type: "PLANO MEDIO", size: "medium", action: "Ana espera", sourceText: "", light: "fría", camera: cam(5, 10, 5, 5), visible: ["ana"], gaze: null, ...over });
const ev = (n: number, entityId: string, state: string | null, position: { x: number; y: number } | null = null, hidden = false) => ({ shot: n, entityId, state, hidden, position, evidence: "" });
const script: Script = {
  title: "t", look: "sobrio", rules: ["Sin texto legible"], sequence: "s", timeOfDay: "Amanecer", stage: { width: 20, depth: 10, description: "" },
  entities: [
    { id: "ana", kind: "character", name: "Ana", description: "Abrigo rojo.", fixed: false, landmark: false, span: { x: 0, y: 0 } },
    { id: "leo", kind: "character", name: "Leo", description: "Abrigo gris.", fixed: false, landmark: false, span: { x: 0, y: 0 } },
    { id: "taza", kind: "prop", name: "La taza", description: "Blanca.", fixed: false, landmark: false, span: { x: 0, y: 0 } },
    { id: "reloj", kind: "prop", name: "El reloj", description: "Redondo.", fixed: true, landmark: true, span: { x: 0, y: 0 } },
    { id: "sala", kind: "location", name: "Sala", description: "Grande.", fixed: true, landmark: true, span: { x: 0, y: 0 } },
  ],
  implied: [{ entityId: "ana", detail: "Lleva guantes", shot: 3, evidence: "" }],
  events: [ev(1, "ana", "de pie", { x: 5, y: 5 }), ev(1, "leo", null, { x: 12, y: 5 }), ev(1, "reloj", null, { x: 5, y: 2 }), ev(1, "taza", "entera", { x: 5.5, y: 5 }), ev(2, "taza", "rota"), ev(4, "taza", null, null, true)],
  shots: [shot(1), shot(2, { visible: ["ana", "taza"], gaze: { who: "ana", target: "leo" } }), shot(3), shot(4, { visible: ["ana", "taza"] })],
};

test("un estado se arrastra hasta que otro evento lo cambia", () => {
  assert.equal(stateAt(script, "taza", 1).state, "entera");
  assert.equal(stateAt(script, "taza", 3).state, "rota");
  assert.deepEqual(stateAt(script, "taza", 3).position, { x: 5.5, y: 5 });
});
test("un detalle citado en el plano 3 ya está en la ficha y en el prompt del 1", () => {
  assert.match(fullDescription(script, findEntity(script, "ana")), /guantes/);
  assert.match(fullPrompt(script, factsFor(script, 1), [], null), /guantes/);
});
test("izquierda y derecha dependen de la cámara", () => {
  const south = shot(1, { camera: cam(5, 10, 5, 5) }), north = shot(1, { camera: cam(5, 0, 5, 5) });
  assert.ok(project(south, { x: 6, y: 5 })!.x > 0);
  assert.ok(project(north, { x: 6, y: 5 })!.x < 0);
  assert.equal(project(south, { x: 5, y: 11 }), null);
});
test("raccord de miradas: quien se mira mira a lados opuestos", () => {
  const a = { x: 5, y: 5 }, b = { x: 12, y: 5 };
  assert.match(gazeDirection(shot(1), a, b), /derecha/);
  assert.match(gazeDirection(shot(1, { camera: cam(12, 10, 12, 5) }), b, a), /izquierda/);
});
test("detecta el salto de eje y la vista del lugar", () => {
  const a = { x: 5, y: 5 }, b = { x: 12, y: 5 };
  assert.equal(crossesAxis({ x: 5, y: 10 }, { x: 8, y: 1 }, a, b), true);
  assert.equal(crossesAxis({ x: 5, y: 10 }, { x: 8, y: 9 }, a, b), false);
  assert.equal(heading(shot(1)), "N");
});
test("el atrezzo fijo aparece aunque el plano no lo cite", () => assert.deepEqual(factsFor(script, 1).background.map((e) => e.id), ["reloj"]));
test("un tren parado sigue al fondo aunque su centro quede fuera de cuadro", () => {
  const s = structuredClone(script);
  s.entities.push({ id: "tren", kind: "prop", name: "El tren", description: "Oscuro.", fixed: false, landmark: true, span: { x: 40, y: 0 } });
  s.events.push(ev(1, "tren", "parado", { x: 20, y: 2 }));
  assert.ok(factsFor(s, 1).background.some((e) => e.id === "tren"));
});
test("solo un contraplano pide otra vista del lugar", () => {
  const v = placeViews([shot(1, { size: "wide", camera: cam(5, 0, 5, 9) }), shot(2, { camera: cam(0, 5, 5, 5) }), shot(3, { camera: cam(5, 9, 5, 0) })]);
  assert.deepEqual([...v.values()], ["S", "S", "N"]);
});
test("avisa si alguien está de pie dentro del tren", () => {
  const s = structuredClone(script);
  s.entities.push({ id: "tren", kind: "prop", name: "El tren", description: "Oscuro.", fixed: false, landmark: true, span: { x: 40, y: 3 } });
  s.events.push(ev(1, "tren", "parado", { x: 5, y: 5 }));
  assert.match(factsFor(s, 1).warnings.join(), /dentro del espacio/);
});
test("lo grande que está en cuadro no genera avisos ni pregunta por su lado", () => {
  const s = structuredClone(script);
  s.shots[0]!.visible.push("reloj");
  s.shots[0]!.camera = cam(5, 0, 5, 5);
  const f = factsFor(s, 1);
  assert.ok(!f.warnings.join().includes("El reloj") && !f.staging.join().includes("El reloj"), JSON.stringify(f));
});
test("lo fijo que queda en otro tramo no debe verse", () => {
  const s = structuredClone(script);
  s.shots[0]!.camera = cam(15, 10, 15, 5);
  assert.deepEqual(factsFor(s, 1).outOfFrame.map((e) => e.id), ["reloj"]);
});
test("avisa si alguien sigue sosteniendo algo ya guardado", () => {
  const s = structuredClone(script);
  s.events.push(ev(2, "ana", "sostiene la taza"));
  assert.match(factsFor(s, 4).warnings.join(), /Falta un evento/);
});
test("avisa si algo guardado figura como visible", () => assert.match(factsFor(script, 4).warnings.join(), /La taza figura como guardado/));
test("el revisor pregunta por estado, personas y puesta en escena", () => {
  const q = checksFor(script, factsFor(script, 2)).map((c) => c.question).join("\n");
  assert.match(q, /«rota»/); assert.match(q, /únicas personas son Ana\?/); assert.match(q, /Ana mira hacia la derecha/);
});
