/** npm run cli -- ingest guion/el-anden.pdf | refs | describe <id> <texto> | note <ficha> <cambio> | refresh | redo <n> <nota> | shots [basic|full] | shot <n> [basic|full] | status */
import { readFileSync } from "node:fs";
import * as pipe from "./pipeline.ts";
import type { Mode } from "./schema.ts";

const [command, arg] = process.argv.slice(2);
const log = (m: string) => console.log(`· ${m}`);
if (command === "ingest") await pipe.ingest(readFileSync(arg ?? "guion/el-anden.pdf"), log);
else if (command === "describe") pipe.describe(arg!, process.argv.slice(4).join(" "));
else if (command === "redo") await pipe.redirect(Number(arg), process.argv.slice(4).join(" "), log);
else if (command === "refresh") await pipe.refresh(log);
else if (command === "note") await pipe.makeRef(arg!, log, process.argv.slice(4).join(" "));
else if (command === "shot") await pipe.makeShot(Number(arg), (process.argv[4] ?? "full") as Mode, log);
else if (command === "refs") await pipe.makeRefs(pipe.staleRefs(pipe.current()), log);
else if (command === "shots") await pipe.makeStoryboard((arg ?? "full") as Mode, log);
else if (command !== "status") { console.log("Uso: ingest <pdf> | refs | describe <id> <texto> | shot <n> | shots [basic|full] | status"); process.exit(1) }
const p = pipe.current();
for (const mode of ["basic", "full"] as const) for (const s of p.script.shots) {
  const t = pipe.selectedTake(p, s.number, mode);
  if (t) console.log(`${mode} ${s.number}: ${pipe.failures(t).length} fallos · ${t.kind} · ${t.usd.toFixed(3)} $ · ${t.file}`);
}
console.log(`Total: ${pipe.totalUsd(p).toFixed(2)} $`);
