import type { ApiPayload, Mode, Project, Take, Verdict, VideoTake } from "./types";

export async function fetchProject(): Promise<ApiPayload> {
  const response = await fetch("/api/project");
  if (!response.ok) throw new Error("No se pudo cargar el estado del proyecto");
  return response.json();
}

export async function apiRequest(path: string, body?: unknown, method: "POST" | "PATCH" = "POST"): Promise<void> {
  const isFormData = body instanceof FormData;
  const response = await fetch(`/api/${path}`, {
    method,
    headers: isFormData ? {} : { "content-type": "application/json" },
    body: isFormData ? body : JSON.stringify(body ?? {}),
  });
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new Error(data.error ?? `Error HTTP ${response.status}`);
  }
}

export function formatUsd(amount: number | undefined): string {
  const safe = typeof amount === "number" && Number.isFinite(amount) ? amount : 0;
  return `${safe.toLocaleString("es-ES", {
    minimumFractionDigits: 2,
    maximumFractionDigits: safe > 0 && safe < 0.1 ? 3 : 2,
  })} $`;
}

export function selectedTake(project: Project, shotNumber: number, mode: Mode = "full"): Take | undefined {
  const id = project.selected[mode]?.[shotNumber];
  return project.takes[shotNumber]?.find((take) => take.id === id);
}

export function selectedVideo(project: Project, shotNumber: number): VideoTake | undefined {
  const id = project.selectedVideos?.[shotNumber];
  return project.videos?.[shotNumber]?.find((clip) => clip.id === id);
}

export function activeFailures(take: Take | undefined): Verdict[] {
  if (!take) return [];
  return take.verdicts.filter((verdict) => verdict.result === "fallo" && !verdict.dismissed);
}

export function unseenCount(take: Take | undefined): number {
  if (!take) return 0;
  return take.verdicts.filter((verdict) => verdict.result === "no_visible").length;
}
