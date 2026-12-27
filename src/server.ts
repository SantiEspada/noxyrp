import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { factsFor } from "./continuity.ts";
import { ENGINES, engine } from "./models/index.ts";
import * as pipe from "./pipeline.ts";
import { Point, type Mode } from "./schema.ts";
import { DATA, load, save } from "./store.ts";

const app = new Hono();

/* Un solo trabajo a la vez: la interfaz lo consulta mientras dura. */
let job: { title: string; log: string[]; error?: string; done: boolean } | null = null;
function start(title: string, work: (log: pipe.Log) => Promise<unknown>) {
  if (job && !job.done) throw new Error(`Espera a que termine: ${job.title}`);
  const mine = (job = { title, log: [] as string[], done: false } as NonNullable<typeof job>);
  work((m) => mine.log.push(m)).catch((e: Error) => { mine.error = e.message; console.error(e) }).finally(() => { mine.done = true });
}

app.onError((e, c) => c.json({ error: e.message }, 400));

app.get("/api/project", (c) => {
  const p = load();
  const engines = ENGINES.map(({ id, label }) => ({ id, label }));
  if (!p) return c.json({ project: null, engines, job });
  return c.json({
    project: p, engines, job, usd: pipe.totalUsd(p),
    specs: pipe.refSpecs(p).map(({ id, entityId, label }) => ({ id, entityId, label })),
    staleRefs: pipe.staleRefs(p), staleShots: pipe.staleShots(p, "full"),
    facts: p.script.shots.map((s) => { const { shot, ...f } = factsFor(p.script, s.number); return { number: shot.number, ...f, visible: f.visible.map((e) => e.id), background: f.background.map((e) => e.id) } }),
  });
});

app.post("/api/ingest", async (c) => {
  const file = (await c.req.parseBody())["pdf"];
  if (!(file instanceof File)) throw new Error("Falta el PDF del guion");
  const pdf = Buffer.from(await file.arrayBuffer());
  start("Leyendo el guion", (log) => pipe.ingest(pdf, log));
  return c.json({ ok: true });
});
app.post("/api/engine", async (c) => {
  const { id } = await c.req.json<{ id: string }>();
  const p = pipe.current(); p.engine = engine(id).id; save(p);
  return c.json({ ok: true });
});

app.post("/api/refs", async (c) => {
  const { ids, note } = await c.req.json<{ ids?: string[]; note?: string }>();
  start("Creando fichas", (log) => ids?.length === 1 && note ? pipe.makeRef(ids[0]!, log, note) : pipe.makeRefs(ids ?? pipe.staleRefs(pipe.current()), log));
  return c.json({ ok: true });
});
app.post("/api/refs/approve", (c) => { const p = pipe.current(); if (pipe.staleRefs(p).length) throw new Error("Hay fichas sin generar o desfasadas"); p.refsApproved = true; save(p); return c.json({ ok: true }) });
app.patch("/api/entities/:id", async (c) => { pipe.describe(c.req.param("id"), (await c.req.json<{ description: string }>()).description); return c.json({ ok: true }) });

app.patch("/api/shots/:n/state/:id", async (c) => { pipe.setState(Number(c.req.param("n")), c.req.param("id"), (await c.req.json<{ state: string }>()).state); return c.json({ ok: true }) });

app.post("/api/shots", async (c) => {
  const { mode } = await c.req.json<{ mode: Mode }>();
  if (!pipe.current().refsApproved) throw new Error("Aprueba antes las fichas");
  start(mode === "full" ? "Generando el storyboard" : "Generando la versión de contraste", (log) => pipe.makeStoryboard(mode, log));
  return c.json({ ok: true });
});
app.post("/api/shots/refresh", (c) => { start("Actualizando planos desfasados", pipe.refresh); return c.json({ ok: true }) });
app.post("/api/shots/:n", async (c) => {
  const n = Number(c.req.param("n")), { note } = await c.req.json<{ note?: string }>();
  start(`Rehaciendo el plano ${n}`, (log) => note ? pipe.redirect(n, note, log) : pipe.makeShot(n, "full", log));
  return c.json({ ok: true });
});
app.post("/api/shots/:n/accept", (c) => { const n = Number(c.req.param("n")); start(`Revisando el plano ${n}`, (log) => pipe.accept(n, log)); return c.json({ ok: true }) });
app.post("/api/shots/:n/select", async (c) => {
  const n = Number(c.req.param("n")), { take } = await c.req.json<{ take: string }>();
  const p = pipe.current(), t = p.takes[n]?.find((x) => x.id === take);
  if (!t) throw new Error("Esa toma no existe");
  p.selected[t.mode][n] = take; save(p);
  return c.json({ ok: true });
});
app.patch("/api/shots/:n/camera", async (c) => {
  const { position, lookAt } = await c.req.json<{ position: unknown; lookAt: unknown }>();
  const p = pipe.current(), s = p.script.shots.find((x) => x.number === Number(c.req.param("n")));
  if (!s) throw new Error("Ese plano no existe");
  s.camera.position = Point.parse(position); s.camera.lookAt = Point.parse(lookAt); save(p);
  return c.json({ ok: true });
});

const TYPES: Record<string, string> = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", jpg: "image/jpeg" };
const file = async (path: string, cache = "no-cache") => new Response(new Uint8Array(await readFile(path)), { headers: { "content-type": TYPES[path.split(".").pop()!] ?? "application/octet-stream", "cache-control": cache } });
const web = join(import.meta.dirname, "..", "web");
app.get("/", () => file(join(web, "index.html")));
app.get("/:name{(app\\.js|style\\.css)}", (c) => file(join(web, c.req.param("name"))));
app.get("/img/:name{[0-9a-f]+\\.jpg}", (c) => file(join(DATA, "img", c.req.param("name")), "public, max-age=31536000, immutable"));

const port = Number(process.env.PORT ?? 3000);
serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, () => console.log(`Mini Pryxon en http://localhost:${port}`));
