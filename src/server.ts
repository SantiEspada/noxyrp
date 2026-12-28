/**
 * Servidor HTTP local (Hono) para la API REST y la interfaz React compilada.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { Readable } from "node:stream";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { factsFor } from "./continuity.ts";
import { exportAnimatic } from "./export.ts";
import {
  applyCrossFamilyPreset,
  ENGINES,
  engine,
  hasKey,
  roles,
  TEXT_MODELS,
  use,
  using,
  VIDEO_ENGINES,
} from "./models/index.ts";
import * as pipe from "./pipeline.ts";
import { Annotation, Point, type Mode } from "./schema.ts";
import { imagePath, listProjects, load, openProject, updateProject, videoPath } from "./store.ts";

const app = new Hono();

interface ActiveJob {
  title: string;
  log: string[];
  error?: string;
  done: boolean;
  cancelled: boolean;
  startedAt: number;
}

let activeJob: ActiveJob | null = null;

function ensureIdle(): void {
  if (activeJob && !activeJob.done) {
    throw new Error(`Espera a que termine: ${activeJob.title}`);
  }
}

function startJob(title: string, work: (log: pipe.Log, shouldCancel: pipe.ShouldCancel) => Promise<unknown>): void {
  ensureIdle();
  const mine: ActiveJob = {
    title,
    log: [],
    done: false,
    cancelled: false,
    startedAt: Date.now(),
  };
  activeJob = mine;

  work(
    (message) => mine.log.push(message),
    () => mine.cancelled,
  )
    .catch((error: Error) => {
      mine.error = error.message;
      if (!(error instanceof pipe.CancelledError)) {
        console.error(error);
      }
    })
    .finally(() => {
      mine.done = true;
    });
}

app.onError((error, c) => c.json({ error: error.message }, 400));

/* ---------- Estado del proyecto y configuración ---------- */

app.get("/api/project", (c) => {
  const project = load();
  const mapOption = ({ id, label }: { id: string; label: string }) => ({ id, label, ready: hasKey(id) });

  const base = {
    engines: ENGINES.map(mapOption),
    videoEngines: VIDEO_ENGINES.map((v) => ({
      ...mapOption(v),
      maxDurationSeconds: v.maxDurationSeconds,
      pricePerSecondUsd: v.pricePerSecondUsd,
    })),
    texts: TEXT_MODELS.map(mapOption),
    settings: Object.fromEntries(roles.map((role) => [role, using(role)])),
    projects: listProjects(),
    job: activeJob,
  };

  if (!project) {
    return c.json({ project: null, ...base });
  }

  return c.json({
    project,
    ...base,
    usd: pipe.totalUsd(project),
    costs: pipe.costBreakdown(project),
    specs: pipe.refSpecs(project).map(({ id, entityId, kind, label, stateKey }) => ({
      id,
      entityId,
      kind,
      label,
      stateKey,
    })),
    staleRefs: pipe.staleRefs(project),
    staleShots: pipe.staleShots(project, "full"),
    facts: project.script.shots.map((shot) => {
      const { shot: _ignored, ...rest } = factsFor(project.script, shot.number);
      return {
        number: shot.number,
        ...rest,
        visible: rest.visible.map((entity) => entity.id),
        background: rest.background.map((entity) => entity.id),
        outOfFrame: rest.outOfFrame.map((entity) => entity.id),
        nearby: rest.nearby.map((entity) => entity.id),
      };
    }),
  });
});

app.post("/api/job/cancel", (c) => {
  if (activeJob && !activeJob.done) {
    activeJob.cancelled = true;
    activeJob.log.push("Cancelando al terminar el paso actual…");
  }
  return c.json({ ok: true });
});

app.post("/api/ingest", async (c) => {
  const body = await c.req.parseBody();
  const file = body["pdf"];
  if (!(file instanceof File)) throw new Error("Falta el PDF del guion");
  const pdf = Buffer.from(await file.arrayBuffer());
  startJob("Leyendo el guion", (log, shouldCancel) => pipe.ingest(pdf, log, shouldCancel));
  return c.json({ ok: true });
});

app.post("/api/engine", async (c) => {
  const { id } = await c.req.json<{ id: string }>();
  use("imagen", engine(id).id);
  if (load()) {
    ensureIdle();
    updateProject((project) => {
      project.engine = id;
    });
  }
  return c.json({ ok: true });
});

app.post("/api/settings", async (c) => {
  const { role, value } = await c.req.json<{ role: string; value: string }>();
  use(role, value);
  return c.json({ ok: true });
});

app.post("/api/settings/cross-family", (c) => {
  const currentEngine = load()?.engine ?? using("imagen");
  applyCrossFamilyPreset(currentEngine);
  return c.json({ ok: true });
});

app.post("/api/projects/open", async (c) => {
  ensureIdle();
  const { id } = await c.req.json<{ id: number }>();
  openProject(Number(id));
  return c.json({ ok: true });
});

app.post("/api/projects/duplicate", (c) => {
  ensureIdle();
  pipe.duplicate();
  return c.json({ ok: true });
});

/* ---------- Fichas y continuidad ---------- */

app.post("/api/refs", async (c) => {
  const { ids, note, fresh } = await c.req.json<{ ids?: string[]; note?: string; fresh?: boolean }>();
  startJob("Creando fichas", (log, shouldCancel) => {
    if (ids?.length === 1 && (note || fresh)) {
      return pipe.makeRef(ids[0]!, log, note, Boolean(fresh || note), shouldCancel);
    }
    return pipe.makeRefs(ids ?? pipe.staleRefs(pipe.current()), log, shouldCancel);
  });
  return c.json({ ok: true });
});

app.post("/api/refs/approve", (c) => {
  ensureIdle();
  const project = pipe.current();
  if (pipe.staleRefs(project).length) {
    throw new Error("Hay fichas sin generar o desfasadas");
  }
  updateProject((draft) => {
    draft.refsApproved = true;
  });
  return c.json({ ok: true });
});

app.patch("/api/entities/:id", async (c) => {
  ensureIdle();
  const { description } = await c.req.json<{ description: string }>();
  pipe.describe(c.req.param("id"), description);
  return c.json({ ok: true });
});

app.patch("/api/shots/:n/state/:id", async (c) => {
  ensureIdle();
  const { state } = await c.req.json<{ state: string }>();
  pipe.setState(Number(c.req.param("n")), c.req.param("id"), state);
  return c.json({ ok: true });
});

app.patch("/api/shots/:n/entity/:id", async (c) => {
  ensureIdle();
  const { position } = await c.req.json<{ position: unknown }>();
  pipe.moveEntity(Number(c.req.param("n")), c.req.param("id"), Point.parse(position));
  return c.json({ ok: true });
});

app.patch("/api/shots/:n/camera", async (c) => {
  ensureIdle();
  const shotNumber = Number(c.req.param("n"));
  const { position, lookAt } = await c.req.json<{ position: unknown; lookAt: unknown }>();
  const parsedPos = Point.parse(position);
  const parsedLookAt = Point.parse(lookAt);

  updateProject((project) => {
    const shot = project.script.shots.find((item) => item.number === shotNumber);
    if (!shot) throw new Error(`No existe el plano ${shotNumber}`);
    shot.camera.position = parsedPos;
    shot.camera.lookAt = parsedLookAt;
  });
  return c.json({ ok: true });
});

app.post("/api/repairs/:index/apply", (c) => {
  ensureIdle();
  pipe.applyProposedRepair(Number(c.req.param("index")));
  return c.json({ ok: true });
});

app.post("/api/repairs/:index/dismiss", (c) => {
  ensureIdle();
  pipe.dismissRepair(Number(c.req.param("index")));
  return c.json({ ok: true });
});

/* ---------- Planos, revisión y vídeo ---------- */

app.post("/api/shots", async (c) => {
  const { mode } = await c.req.json<{ mode: Mode }>();
  if (!pipe.current().refsApproved) throw new Error("Aprueba antes las fichas");
  startJob(
    mode === "full" ? "Generando el storyboard" : "Generando comparativa (solo fichas)",
    (log, shouldCancel) => pipe.makeStoryboard(mode, log, shouldCancel),
  );
  return c.json({ ok: true });
});

app.post("/api/shots/refresh", (c) => {
  startJob("Actualizando planos desfasados", (log, shouldCancel) => pipe.refresh(log, shouldCancel));
  return c.json({ ok: true });
});

app.post("/api/shots/match", (c) => {
  startJob("Comparando raccord entre planos", (log, shouldCancel) => pipe.matchShots("full", log, shouldCancel));
  return c.json({ ok: true });
});

app.post("/api/shots/:n", async (c) => {
  const shotNumber = Number(c.req.param("n"));
  const body = await c.req.json<{ note?: string; annotations?: unknown[] }>();
  const annotations = body.annotations ? body.annotations.map((item) => Annotation.parse(item)) : [];
  const hasDirection = Boolean(body.note?.trim() || annotations.length);

  startJob(hasDirection ? `Editando plano ${shotNumber}` : `Regenerando plano ${shotNumber}`, (log, shouldCancel) =>
    hasDirection
      ? pipe.redirect(shotNumber, body.note?.trim() ?? "", log, annotations, shouldCancel)
      : pipe.makeShot(shotNumber, "full", log, true, shouldCancel),
  );
  return c.json({ ok: true });
});

app.post("/api/shots/:n/accept", (c) => {
  const shotNumber = Number(c.req.param("n"));
  startJob(`Revisando plano ${shotNumber}`, (log) => pipe.accept(shotNumber, log));
  return c.json({ ok: true });
});

app.post("/api/shots/:n/select", async (c) => {
  ensureIdle();
  const shotNumber = Number(c.req.param("n"));
  const { take } = await c.req.json<{ take: string }>();
  updateProject((project) => {
    const found = project.takes[shotNumber]?.find((item) => item.id === take);
    if (!found) throw new Error("Esa toma no existe");
    project.selected[found.mode][shotNumber] = take;
  });
  return c.json({ ok: true });
});

app.post("/api/shots/:n/verdicts/:id/toggle", (c) => {
  ensureIdle();
  pipe.toggleVerdictDismissed(Number(c.req.param("n")), c.req.param("id"));
  return c.json({ ok: true });
});

app.post("/api/shots/:n/video", async (c) => {
  const shotNumber = Number(c.req.param("n"));
  const body = await c.req.json<{ motionPrompt?: string; durationSeconds?: number; useNextShotAsEnd?: boolean }>();
  startJob(`Generando vídeo del plano ${shotNumber}`, (log, shouldCancel) =>
    pipe.makeShotVideo(shotNumber, log, body, shouldCancel),
  );
  return c.json({ ok: true });
});

app.post("/api/shots/:n/video/select", async (c) => {
  ensureIdle();
  const shotNumber = Number(c.req.param("n"));
  const { videoId } = await c.req.json<{ videoId: string }>();
  updateProject((project) => {
    const found = project.videos?.[shotNumber]?.find((item) => item.id === videoId);
    if (!found) throw new Error("Ese clip de vídeo no existe");
    project.selectedVideos ??= {};
    project.selectedVideos[shotNumber] = videoId;
  });
  return c.json({ ok: true });
});

app.get("/api/export/animatic", async (c) => {
  const project = pipe.current();
  const filePath = await exportAnimatic(project, "full");
  const data = await readFile(filePath);
  const slug = project.script.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "storyboard";
  return new Response(new Uint8Array(data), {
    headers: {
      "content-type": "video/mp4",
      "content-disposition": `attachment; filename="${slug}-animatica.mp4"`,
      "cache-control": "no-cache",
    },
  });
});

/* ---------- Archivos multimedia y frontend React ---------- */

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".mp4": "video/mp4",
};

async function serveStaticFile(filePath: string, cacheControl = "no-cache"): Promise<Response> {
  const data = await readFile(filePath);
  return new Response(new Uint8Array(data), {
    headers: {
      "content-type": MIME_TYPES[extname(filePath)] ?? "application/octet-stream",
      "cache-control": cacheControl,
    },
  });
}

function streamVideoWithRange(filePath: string, rangeHeader: string | undefined): Response {
  const size = statSync(filePath).size;
  if (!rangeHeader) {
    const stream = Readable.toWeb(createReadStream(filePath)) as ReadableStream;
    return new Response(stream, {
      status: 200,
      headers: {
        "content-type": "video/mp4",
        "content-length": String(size),
        "accept-ranges": "bytes",
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
  }

  const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
  const start = match ? Number(match[1]) : 0;
  const end = match && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  const chunkSize = end - start + 1;
  const stream = Readable.toWeb(createReadStream(filePath, { start, end })) as ReadableStream;

  return new Response(stream, {
    status: 206,
    headers: {
      "content-type": "video/mp4",
      "content-range": `bytes ${start}-${end}/${size}`,
      "content-length": String(chunkSize),
      "accept-ranges": "bytes",
      "cache-control": "public, max-age=31536000, immutable",
    },
  });
}

app.get("/img/:name{[0-9a-f]+\\.jpg}", (c) =>
  serveStaticFile(imagePath(c.req.param("name")), "public, max-age=31536000, immutable"),
);

app.get("/vid/:name{[0-9a-f]+\\.mp4}", (c) => {
  const path = videoPath(c.req.param("name"));
  if (!existsSync(path)) return c.text("Vídeo no encontrado", 404);
  return streamVideoWithRange(path, c.req.header("range"));
});

const distDir = join(import.meta.dirname, "..", "web", "dist");

app.get("/assets/:file{.+}", (c) => {
  const path = join(distDir, "assets", c.req.param("file"));
  if (!existsSync(path)) return c.text("Archivo no encontrado", 404);
  return serveStaticFile(path, "public, max-age=31536000, immutable");
});

app.get("/", () => serveStaticFile(join(distDir, "index.html")));

const port = Number(process.env.PORT ?? 3000);
serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, () => {
  console.log(`Mini Pryxon en http://localhost:${port}`);
});
