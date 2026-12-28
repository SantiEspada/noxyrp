import assert from "node:assert/strict";
import { test } from "node:test";
import { checksFor, factsFor } from "../src/continuity.ts";
import { SYSTEM } from "../src/ingest.ts";
import { improves } from "../src/pipeline.ts";
import { basicPrompt, fullPrompt, locationPrompt, referencePrompt } from "../src/prompts.ts";
import { applyPatches, type Patch } from "../src/repair.ts";
import type { Script, Take, Verdict } from "../src/schema.ts";
import { extent, facingDirection } from "../src/staging.ts";

const at = (x: number, y: number) => ({ x, y });

/** Una cocina en acuarela: completamente ajena al guion de la estación. */
const kitchen: Script = {
  title: "Cocina",
  style: "acuarela",
  look: "Cálido",
  rules: [],
  sequence: "Cena",
  timeOfDay: "Noche",
  stage: { width: 6, depth: 6, description: "Mesa en el centro." },
  entities: [
    { id: "leo", kind: "character", name: "Leo", description: "Jersey azul.", fixed: false, landmark: false, elevation: "mid", span: at(0, 0) },
    { id: "taza", kind: "prop", name: "La taza", description: "Blanca.", fixed: false, landmark: false, elevation: "mid", span: at(0, 0) },
    { id: "nevera", kind: "prop", name: "La nevera", description: "Roja.", fixed: true, landmark: true, elevation: "ground", span: at(1, 1) },
    { id: "cocina", kind: "location", name: "Cocina", description: "Azulejo verde.", fixed: true, landmark: true, elevation: "mid", span: at(6, 6) },
  ],
  implied: [],
  events: [
    { shot: 1, entityId: "leo", state: "sentado", stateKey: null, hidden: false, position: at(3, 3), facing: null, evidence: "" },
    { shot: 1, entityId: "taza", state: "entera", stateKey: null, hidden: false, position: at(3.2, 3), facing: null, evidence: "" },
    { shot: 1, entityId: "nevera", state: null, stateKey: null, hidden: false, position: at(3, 0), facing: null, evidence: "" },
  ],
  shots: [1, 2, 3, 4].map((number) => ({
    number,
    type: "PLANO MEDIO",
    size: "medium" as const,
    action: "Leo espera",
    sourceText: number === 3 ? "La taza cae y se rompe." : "Leo espera.",
    light: "lámpara",
    camera: { description: "fija", overhead: number === 4, position: at(3, 6), lookAt: at(3, 3) },
    visible: ["leo", "taza"],
    gaze: null,
  })),
};

const patch = (over: Partial<Patch>): Patch => ({
  target: "estado",
  entityId: "taza",
  shot: 3,
  text: "rota",
  position: null,
  lookAt: null,
  facing: null,
  reason: "r",
  evidence: "",
  ...over,
});

const run = (p: Patch, approved = true) => applyPatches(kitchen, [p], { by: "revisor", approved });

test("ningún texto arrastra cosas del guion de la estación", () => {
  const out = [SYSTEM, ...kitchen.entities.map((e) => referencePrompt(kitchen, e)), locationPrompt(kitchen, "N", true)];
  for (const s of kitchen.shots) {
    const f = factsFor(kitchen, s.number);
    out.push(basicPrompt(kitchen, f, []), fullPrompt(kitchen, f, [], "otro", 9), ...checksFor(kitchen, f).map((c) => c.question));
  }
  assert.doesNotMatch(out.join("\n"), /columna|marquesina|niebla|vapor|and[eé]n|\btren\b|locomotora|vag[oó]n|estación|pavimento/i);
  assert.doesNotMatch(out.slice(1).join("\n"), /fotorrealista/i);
});

test("un estado con cita literal se aplica y se arrastra", () => {
  const result = run(patch({ evidence: "la taza cae y se rompe" }));
  assert.equal(result.repairs[0]!.status, "aplicado");
  assert.equal(factsFor(result.script, 4).state.taza!.state, "rota");
  assert.equal(factsFor(result.script, 2).state.taza!.state, "entera");
  assert.equal(factsFor(kitchen, 4).state.taza!.state, "entera");
});

test("no se acepta una cita inventada", () => {
  assert.equal(run(patch({ evidence: "Leo tira la taza" })).repairs[0]!.status, "rechazado");
});

test("con las fichas aprobadas, lo que el guion no dice solo se propone y guarda el patch accionable", () => {
  const p = patch({ target: "descripcion", shot: null, text: "Blanca, con asa." });
  const proposed = run(p);
  assert.equal(run(patch({})).repairs[0]!.status, "propuesto");
  assert.equal(proposed.repairs[0]!.status, "propuesto");
  assert.equal(proposed.repairs[0]!.patch?.text, "Blanca, con asa.");
  assert.equal(proposed.script, kitchen);
  assert.equal(run(p, false).repairs[0]!.status, "aplicado");
});

test("una cámara que crea una contradicción se rechaza", () => {
  const away = run(patch({ target: "camara", entityId: null, shot: 2, text: null, lookAt: at(3, 9) })).repairs[0]!;
  assert.equal(away.status, "rechazado");
  assert.match(away.why!, /contradicción/);
  assert.equal(run(patch({ target: "camara", entityId: null, shot: 2, text: null, position: at(3, 5) })).repairs[0]!.status, "aplicado");
});

test("la orientación en planta se traduce a lo que se ve en cuadro", () => {
  const r = run(patch({ target: "orientacion", entityId: "taza", shot: 1, text: null, facing: "S" }));
  assert.equal(r.repairs[0]!.status, "aplicado");
  assert.match(
    factsFor(r.script, 2).staging.join(),
    /delantera de La taza apunta hacia cámara: lo más cercano a cámara es su parte delantera/,
  );
  assert.equal(extent(kitchen.shots[0]!, at(3, 20)), "en profundidad, desde cámara hacia el fondo");
  assert.equal(extent(kitchen.shots[0]!, at(20, 3)), "de lado a lado del cuadro");
  assert.equal(extent(kitchen.shots[0]!, at(6, 6)), null);
});

test("un tren en diagonal hacia el fondo no se confunde con uno que viene", () => {
  const s = { ...kitchen.shots[0]!, camera: { description: "", overhead: false, position: at(1, 0), lookAt: at(8, 13) } };
  assert.match(facingDirection(s, "S"), /^hacia el fondo: .*trasera y lo más lejano la delantera/);
  assert.match(facingDirection(s, "N"), /^hacia cámara: .*parte delantera, sin nada/);
  assert.match(facingDirection({ ...s, camera: { ...s.camera, lookAt: at(11, 7) } }, "S"), /^hacia el fondo, algo girada hacia la derecha: /);
  assert.match(facingDirection({ ...s, camera: { ...s.camera, lookAt: at(9, 0) } }, "S"), /^hacia la derecha del cuadro, de perfil$/);
});

test("lo que fallaba y deja de verse no cuenta como arreglado", () => {
  const take = (...results: Verdict["result"][]) =>
    ({ verdicts: results.map((result, i) => ({ id: `${i}`, question: "", reason: "", result })) }) as Take;
  assert.equal(improves(take("ok", "fallo"), take("fallo", "fallo")), true);
  assert.equal(improves(take("no_visible", "ok"), take("fallo", "ok")), false);
  assert.equal(improves(take("ok", "fallo"), take("fallo", "ok")), false);
});

test("dos parches acoplados (mover personaje y mover cámara en el mismo lote) se aplican en segunda pasada", () => {
  const movedFar = patch({ target: "posicion", entityId: "leo", shot: 1, text: null, position: at(3, 12) });
  const movedCam = patch({ target: "camara", entityId: null, shot: 1, text: null, position: at(3, 15), lookAt: at(3, 12) });
  // También movemos cámaras 2 y 3 para mirar a Leo en su nueva posición
  const movedCam2 = patch({ target: "camara", entityId: null, shot: 2, text: null, position: at(3, 15), lookAt: at(3, 12) });
  const movedCam3 = patch({ target: "camara", entityId: null, shot: 3, text: null, position: at(3, 15), lookAt: at(3, 12) });
  const movedTaza = patch({ target: "posicion", entityId: "taza", shot: 1, text: null, position: at(3.2, 12) });
  const result = applyPatches(kitchen, [movedFar, movedTaza, movedCam, movedCam2, movedCam3], {
    by: "lectura",
    approved: false,
  });
  assert.equal(result.repairs.every((r) => r.status === "aplicado"), true);
});
