/**
 * Exportación del storyboard a vídeo (animática MP4) usando ffmpeg local.
 *
 * Para cada plano en orden:
 * - Si tiene un clip de vídeo generado (`VideoTake`), usa ese clip normalizado a 1280x720 24fps.
 * - Si solo tiene imagen fija, genera un segmento de 3,5 s con un suave zoom cinematográfico (Ken Burns).
 * El resultado se cachea por huella del conjunto de planos para descargarlo al instante.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { selectedTake, selectedVideo } from "./pipeline.ts";
import type { Mode, Project } from "./schema.ts";
import { DATA, hash, imagePath, videoPath } from "./store.ts";

const execFileAsync = promisify(execFile);

export async function exportAnimatic(project: Project, mode: Mode = "full"): Promise<string> {
  const entries = project.script.shots.flatMap((shot) => {
    const video = mode === "full" ? selectedVideo(project, shot.number) : undefined;
    const take = selectedTake(project, shot.number, mode);
    if (!video && !take) return [];
    return [{ shot, video, take }];
  });

  if (!entries.length) {
    throw new Error("Todavía no hay ningún plano generado para exportar la animática");
  }

  const fingerprint = hash(
    "animatic-v1",
    String(project.id),
    mode,
    ...entries.map((entry) => `${entry.shot.number}:${entry.video?.file ?? entry.take?.file}`),
  );

  const exportDir = join(DATA, "export");
  mkdirSync(exportDir, { recursive: true });
  const outputFile = join(exportDir, `animatic-${fingerprint}.mp4`);
  if (existsSync(outputFile)) return outputFile;

  const workDir = join(exportDir, `tmp-${fingerprint}`);
  mkdirSync(workDir, { recursive: true });

  try {
    const segmentFiles: string[] = [];

    for (const [index, entry] of entries.entries()) {
      const segFile = join(workDir, `seg-${String(index).padStart(2, "0")}.mp4`);
      if (entry.video) {
        await execFileAsync("ffmpeg", [
          "-y",
          "-i",
          videoPath(entry.video.file),
          "-vf",
          "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black,fps=24",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-an",
          "-movflags",
          "+faststart",
          segFile,
        ]);
      } else {
        // Plano fijo con zoom muy suave de 3,5 segundos a 24 fps (84 fotogramas).
        await execFileAsync("ffmpeg", [
          "-y",
          "-loop",
          "1",
          "-i",
          imagePath(entry.take!.file),
          "-vf",
          "scale=1600:-1,zoompan=z='min(zoom+0.0008,1.06)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=84:s=1280x720:fps=24,format=yuv420p",
          "-t",
          "3.5",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-movflags",
          "+faststart",
          segFile,
        ]);
      }
      segmentFiles.push(segFile);
    }

    const concatList = join(workDir, "list.txt");
    writeFileSync(
      concatList,
      segmentFiles.map((file) => `file '${resolve(file).replace(/'/g, "'\\''")}'`).join("\n"),
      "utf8",
    );

    await execFileAsync("ffmpeg", [
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      concatList,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      outputFile,
    ]);

    return outputFile;
  } catch (error) {
    throw new Error(`No se pudo generar la animática MP4 (¿está instalado ffmpeg?): ${(error as Error).message}`);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}
