/**
 * Interfaz de línea de comandos para automatizar o probar cualquier paso del pipeline.
 * Uso: npm run cli -- ingest <pdf> | refs | describe <id> <texto> | note <ficha> <cambio>
 *      | refresh | redo <n> <nota> | shots [basic|full] | shot <n> [basic|full]
 *      | video <n> [duracion] | animatic | match [basic|full]
 *      | config [rol] [valor] | projects | open <id> | duplicate | status
 */
import { readFileSync } from "node:fs";
import { exportAnimatic } from "./export.ts";
import { roles, use, using } from "./models/index.ts";
import * as pipe from "./pipeline.ts";
import type { Mode } from "./schema.ts";
import { listProjects, openProject, updateProject } from "./store.ts";

const [command, arg] = process.argv.slice(2);
const log = (message: string) => console.log(`· ${message}`);

switch (command) {
  case "ingest":
    if (!arg) throw new Error("Indica la ruta del PDF");
    await pipe.ingest(readFileSync(arg), log);
    break;
  case "describe":
    pipe.describe(arg!, process.argv.slice(4).join(" "));
    break;
  case "redo":
    await pipe.redirect(Number(arg), process.argv.slice(4).join(" "), log);
    break;
  case "refresh":
    await pipe.refresh(log);
    break;
  case "note":
    await pipe.makeRef(arg!, log, process.argv.slice(4).join(" "), true);
    break;
  case "shot":
    await pipe.makeShot(Number(arg), (process.argv[4] ?? "full") as Mode, log);
    break;
  case "refs":
    await pipe.makeRefs(pipe.staleRefs(pipe.current()), log);
    break;
  case "shots":
    await pipe.makeStoryboard((arg ?? "full") as Mode, log);
    break;
  case "video":
    await pipe.makeShotVideo(Number(arg), log, { durationSeconds: Number(process.argv[4] ?? 5) });
    break;
  case "animatic": {
    const out = await exportAnimatic(pipe.current(), "full");
    console.log(`Animática generada en: ${out}`);
    process.exit(0);
  }
  case "match":
    await pipe.matchShots((arg ?? "full") as Mode, log);
    break;
  case "config":
    if (arg) use(arg, process.argv[4] ?? "");
    if (arg === "imagen" && listProjects().length) {
      updateProject((project) => {
        project.engine = using("imagen");
      });
    }
    for (const role of roles) {
      console.log(`${role}: ${using(role)}`);
    }
    process.exit(0);
  case "projects":
    for (const item of listProjects()) {
      console.log(`${item.id}  ${item.title}  ${item.engine}  ${item.updated}`);
    }
    process.exit(0);
  case "open":
    openProject(Number(arg));
    break;
  case "duplicate":
    pipe.duplicate();
    break;
  case "status":
    break;
  default:
    console.log(
      "Uso: ingest <pdf> | refs | describe <id> <texto> | shot <n> | shots [basic|full] | video <n> [s] | animatic | match [basic|full] | config [ajuste] [valor] | projects | open <id> | duplicate | status",
    );
    process.exit(1);
}

const project = pipe.current();
for (const mode of ["basic", "full"] as const) {
  for (const shot of project.script.shots) {
    const take = pipe.selectedTake(project, shot.number, mode);
    if (take) {
      console.log(
        `${mode} ${shot.number}: ${pipe.failures(take).length} fallos · ${take.kind} · ${take.usd.toFixed(3)} $ · ${take.file}`,
      );
    }
  }
}
const costs = pipe.costBreakdown(project);
console.log(
  `Total: ${costs.total.toFixed(2)} $ (fichas ${costs.refs.toFixed(2)} $, planos ${costs.shots.toFixed(2)} $, texto/revisión ${costs.textAndReview.toFixed(2)} $, vídeo ${costs.videos.toFixed(2)} $)`,
);
