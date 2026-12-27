/** Todo el proyecto son archivos: un project.json legible y una carpeta de imágenes. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Project } from "./schema.ts";
import type { RefImage } from "./models/types.ts";

export const DATA = process.env.DATA_DIR ?? "data";
const FILE = () => join(DATA, "project.json");

export const hash = (...parts: (string | Buffer)[]): string => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p).update("\0");
  return h.digest("hex").slice(0, 16);
};

export function load(): Project | null {
  return existsSync(FILE()) ? JSON.parse(readFileSync(FILE(), "utf8")) : null;
}

export function save(p: Project): void {
  mkdirSync(DATA, { recursive: true });
  writeFileSync(`${FILE()}.tmp`, JSON.stringify(p, null, 2));
  renameSync(`${FILE()}.tmp`, FILE());
}

/** El nombre es la huella del contenido: el navegador puede cachear sin riesgo. */
export function saveImage(data: Buffer): string {
  mkdirSync(join(DATA, "img"), { recursive: true });
  const name = `${hash(data)}.jpg`;
  writeFileSync(join(DATA, "img", name), data);
  return name;
}

export function readImage(name: string): RefImage {
  const data = readFileSync(join(DATA, "img", name));
  return { data, mime: data[0] === 0x89 ? "image/png" : "image/jpeg" };
}
