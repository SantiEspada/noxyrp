import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "pryxon-"));
cpSync("ejemplo/project.json", join(dir, "project.json"));
Object.assign(process.env, { DATA_DIR: dir, OPENAI_API_KEY: "prueba" });
delete process.env.GEMINI_API_KEY;

const store = await import("../src/store.ts");
const { use, using } = await import("../src/models/index.ts");
const pipe = await import("../src/pipeline.ts");

after(() => rmSync(dir, { recursive: true, force: true }));

test("importa el ejemplo una vez y sin nada desfasado", () => {
  assert.equal(store.load()!.script.title, "El andén");
  assert.equal(store.listProjects().length, 1);
  assert.deepEqual(
    [pipe.staleRefs(pipe.current()), pipe.staleShots(pipe.current(), "full"), pipe.staleShots(pipe.current(), "basic")],
    [[], [], []],
  );
});

test("duplicar deja intacto el original y guardar no los mezcla", () => {
  const first = store.load()!;
  const copy = pipe.duplicate();
  assert.notEqual(copy.id, first.id);
  assert.deepEqual(copy.refs, {});
  copy.script.title = "Copia";
  store.save(copy);
  store.openProject(first.id);
  assert.equal(store.load()!.script.title, "El andén");
  assert.ok(Object.keys(store.load()!.refs).length > 0);
});

test("los ajustes solo aceptan modelos conocidos y con clave", () => {
  assert.equal(using("supervisor"), "openai:gpt-6.2-sol");
  use("revisor", "openai:gpt-6-luna");
  assert.equal(using("revisor"), "openai:gpt-6-luna");
  assert.throws(() => use("revisor", "openai:nada"), /no vale/);
  assert.throws(() => use("imagen", "gemini:gemini-nano-banana-3"), /GEMINI_API_KEY/);
  store.setSetting("lector", "openai:retirado");
  assert.equal(using("lector"), "openai:gpt-6-luna");
});

test("la caché por hash de entradas guarda y recupera archivos generados", () => {
  const file = store.saveImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
  store.putCachedMedia("clave-demo", file, 0.05);
  const hit = store.getCachedMedia("clave-demo", "img");
  assert.deepEqual(hit, { file, usd: 0.05 });
  assert.equal(store.getCachedMedia("inexistente", "img"), null);
});

test("descartar un falso positivo actualiza los fallos activos sin borrar el historial", () => {
  const project = pipe.current();
  const shot3Take = pipe.selectedTake(project, 3, "full")!;
  const initialFails = pipe.failures(shot3Take).length;
  assert.ok(initialFails > 0);

  const firstFailId = pipe.failures(shot3Take)[0]!.id;
  pipe.toggleVerdictDismissed(3, firstFailId);
  const afterDismiss = pipe.selectedTake(pipe.current(), 3, "full")!;
  assert.equal(pipe.failures(afterDismiss).length, initialFails - 1);

  // Volver a activarlo para dejar el proyecto en su estado original
  pipe.toggleVerdictDismissed(3, firstFailId);
  assert.equal(pipe.failures(pipe.selectedTake(pipe.current(), 3, "full")!).length, initialFails);
});

test("las fichas derivadas por stateKey aparecen automáticamente en refSpecs", () => {
  const copy = pipe.duplicate();
  store.updateProject((draft) => {
    draft.script.events.push({
      shot: 4,
      entityId: "maleta",
      state: "Maleta abierta mostrando el bolsillo lateral.",
      stateKey: "abierta",
      hidden: false,
      position: null,
      facing: null,
      evidence: "",
    });
  });
  const specs = pipe.refSpecs(pipe.current());
  assert.ok(specs.some((spec) => spec.id === "maleta#abierta" && spec.kind === "state"));
  store.openProject(1);
});

test("costBreakdown nunca devuelve NaN y desglosa por plano", () => {
  const breakdown = pipe.costBreakdown(pipe.current());
  assert.ok(Number.isFinite(breakdown.total) && breakdown.total > 0);
  assert.ok(breakdown.byShot[1] !== undefined);
  assert.equal(Number.isFinite(breakdown.byShot[1]!.allTakesUsd), true);
});

test("el ejemplo versionado no se toca", () => {
  assert.equal(JSON.parse(readFileSync("ejemplo/project.json", "utf8")).script.title, "El andén");
});
