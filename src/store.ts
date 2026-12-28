/**
 * Persistencia local en SQLite (módulo nativo de Node) y archivos multimedia en disco.
 *
 * - Las escrituras sobre el proyecto pasan por `updateProject()` dentro de una transacción
 *   `BEGIN IMMEDIATE` para evitar pérdidas cuando varias tareas corren en paralelo.
 * - `media_cache` guarda la relación hash(entradas) -> archivo generado para no pagar dos veces
 *   al repetir pruebas con el mismo prompt, motor y referencias.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { RefImage } from "./models/types.ts";
import type { Project } from "./schema.ts";

export const DATA = process.env.DATA_DIR ?? "data";

export function hash(...parts: (string | Buffer)[]): string {
  const digest = createHash("sha256");
  for (const part of parts) {
    digest.update(part).update("\0");
  }
  return digest.digest("hex").slice(0, 16);
}

let database: DatabaseSync | undefined;

function db(): DatabaseSync {
  if (database) return database;
  mkdirSync(DATA, { recursive: true });
  database = new DatabaseSync(join(DATA, "pryxon.db"));
  database.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY,
      data TEXT NOT NULL,
      updated TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS media_cache (
      cache_key TEXT PRIMARY KEY,
      file TEXT NOT NULL,
      usd REAL NOT NULL,
      created TEXT NOT NULL
    );
  `);

  // Si existe un project.json junto a los datos (como en ejemplo/), se importa una sola vez.
  const seedFile = join(DATA, "project.json");
  if (existsSync(seedFile)) {
    const raw = readFileSync(seedFile, "utf8");
    const seedHash = hash(raw);
    if (getSetting("seed") !== seedHash) {
      create(normalizeProject(JSON.parse(raw) as Project));
      setSetting("seed", seedHash);
    }
  }
  return database;
}

/** Rellena valores por defecto al cargar proyectos creados con versiones anteriores del esquema. */
export function normalizeProject(project: Project): Project {
  project.script.style ??= "fotorrealista";
  project.repairs ??= [];
  project.videos ??= {};
  project.selectedVideos ??= {};
  for (const entity of project.script.entities) {
    if (!entity.elevation) {
      const text = `${entity.name} ${entity.description}`.toLowerCase();
      if (entity.fixed && /techo|colgad|marquesina|lámpara de techo/.test(text)) {
        entity.elevation = "overhead";
      } else if (/suelo|pies|alfombra/.test(text)) {
        entity.elevation = "ground";
      } else {
        entity.elevation = "mid";
      }
    }
  }
  for (const event of project.script.events) {
    if (event.facing === undefined) event.facing = null;
    if (event.stateKey === undefined) event.stateKey = null;
  }
  return project;
}

/* ---------- Ajustes ---------- */

export function getSetting(key: string): string | undefined {
  const row = db().prepare("SELECT value FROM settings WHERE key = ?").get(key);
  return row?.value as string | undefined;
}

export function setSetting(key: string, value: string): void {
  db()
    .prepare("INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
    .run(key, value);
}

/* ---------- Proyectos ---------- */

export function load(): Project | null {
  const projectId = Number(getSetting("project") ?? 0);
  const row = db().prepare("SELECT id, data FROM projects WHERE id = ?").get(projectId);
  if (!row) return null;
  const parsed = JSON.parse(row.data as string) as Project;
  parsed.id = Number(row.id);
  return normalizeProject(parsed);
}

export function save(project: Project): void {
  const result = db()
    .prepare("UPDATE projects SET data = ?, updated = ? WHERE id = ?")
    .run(JSON.stringify(project), new Date().toISOString(), project.id);
  if (!result.changes) {
    throw new Error(`No existe el proyecto ${project.id}`);
  }
}

/**
 * Recarga el proyecto actual, aplica una mutación síncrona y lo guarda de forma atómica.
 * Evita que tareas en paralelo (`Promise.all`) se pisen cambios entre sí.
 */
export function updateProject(mutator: (project: Project) => void): Project {
  const conn = db();
  conn.exec("BEGIN IMMEDIATE");
  try {
    const project = load();
    if (!project) throw new Error("Todavía no hay ningún guion cargado");
    mutator(project);
    save(project);
    conn.exec("COMMIT");
    return project;
  } catch (error) {
    conn.exec("ROLLBACK");
    throw error;
  }
}

/** Crea un proyecto nuevo y lo deja abierto. */
export function create(project: Omit<Project, "id">): Project {
  const result = db()
    .prepare("INSERT INTO projects (data, updated) VALUES (?, ?)")
    .run(JSON.stringify(project), new Date().toISOString());
  setSetting("project", String(result.lastInsertRowid));
  return load()!;
}

export function openProject(id: number): void {
  const exists = db().prepare("SELECT 1 FROM projects WHERE id = ?").get(id);
  if (!exists) throw new Error(`No existe el proyecto ${id}`);
  setSetting("project", String(id));
}

export function listProjects(): { id: number; title: string; engine: string; updated: string }[] {
  const rows = db()
    .prepare(
      "SELECT id, data ->> '$.script.title' AS title, data ->> '$.engine' AS engine, updated FROM projects ORDER BY updated DESC",
    )
    .all();
  return rows.map((row) => ({
    id: Number(row.id),
    title: String(row.title),
    engine: String(row.engine),
    updated: String(row.updated),
  }));
}

/* ---------- Caché de generación por hash de entradas ---------- */

export function getCachedMedia(cacheKey: string, subdir: "img" | "vid" = "img"): { file: string; usd: number } | null {
  const row = db().prepare("SELECT file, usd FROM media_cache WHERE cache_key = ?").get(cacheKey);
  if (!row) return null;
  const file = String(row.file);
  if (!existsSync(join(DATA, subdir, file))) return null;
  return { file, usd: Number(row.usd) };
}

export function putCachedMedia(cacheKey: string, file: string, usd: number): void {
  const safeUsd = Number.isFinite(usd) ? usd : 0;
  db()
    .prepare(
      "INSERT INTO media_cache (cache_key, file, usd, created) VALUES (?, ?, ?, ?) ON CONFLICT (cache_key) DO UPDATE SET file = excluded.file, usd = excluded.usd, created = excluded.created",
    )
    .run(cacheKey, file, safeUsd, new Date().toISOString());
}

/* ---------- Imágenes y vídeos ---------- */

export function imagePath(name: string): string {
  return join(DATA, "img", name);
}

export function videoPath(name: string): string {
  return join(DATA, "vid", name);
}

/** El nombre es la huella del contenido: el navegador puede cachear de forma inmutable. */
export function saveImage(data: Buffer): string {
  mkdirSync(join(DATA, "img"), { recursive: true });
  const name = `${hash(data)}.jpg`;
  writeFileSync(imagePath(name), data);
  return name;
}

export function readImage(name: string): RefImage {
  const data = readFileSync(imagePath(name));
  const mime = data[0] === 0x89 && data[1] === 0x50 ? "image/png" : "image/jpeg";
  return { data, mime };
}

export function saveVideo(data: Buffer): string {
  mkdirSync(join(DATA, "vid"), { recursive: true });
  const name = `${hash(data)}.mp4`;
  writeFileSync(videoPath(name), data);
  return name;
}
