import {
  AlertCircle,
  CheckCircle2,
  Clapperboard,
  Download,
  Film,
  Play,
  RefreshCw,
  ScanSearch,
  Sparkles,
} from "lucide-react";
import { activeFailures, formatUsd, selectedTake, selectedVideo, unseenCount } from "../api";
import type { ApiPayload, TabId } from "../types";

interface StoryboardViewProps {
  data: ApiPayload;
  busy: boolean;
  onOpenShot: (shotNumber: number) => void;
  onGenerateStoryboard: () => void;
  onRefreshStale: () => void;
  onMatchRaccord: () => void;
  onOpenExport: () => void;
  onGoTab: (tab: TabId) => void;
}

export function StoryboardView({
  data,
  busy,
  onOpenShot,
  onGenerateStoryboard,
  onRefreshStale,
  onMatchRaccord,
  onOpenExport,
  onGoTab,
}: StoryboardViewProps) {
  const project = data.project!;
  const { script, refsApproved } = project;
  const staleShots = data.staleShots ?? [];
  const generatedCount = script.shots.filter((shot) => selectedTake(project, shot.number)).length;
  const videoCount = script.shots.filter((shot) => selectedVideo(project, shot.number)).length;

  return (
    <div>
      <div className="section-head">
        <div>
          <h2>{script.sequence}</h2>
          <p className="section-desc">
            {script.look} · <strong>{script.timeOfDay}</strong>
            {videoCount > 0 ? ` · ${videoCount} plano${videoCount > 1 ? "s" : ""} con vídeo` : ""}
          </p>
        </div>

        <div className="actions-row">
          {!refsApproved ? (
            <button className="btn btn-primary" onClick={() => onGoTab("fichas")}>
              Revisar y aprobar fichas primero →
            </button>
          ) : (
            <>
              <button className="btn btn-primary" disabled={busy} onClick={onGenerateStoryboard}>
                <Sparkles size={14} />
                {generatedCount ? "Regenerar storyboard" : "Generar storyboard"}
              </button>

              {staleShots.length > 0 && (
                <button className="btn btn-ok" disabled={busy} onClick={onRefreshStale}>
                  <RefreshCw size={14} />
                  Actualizar {staleShots.length} desfasado{staleShots.length > 1 ? "s" : ""}
                </button>
              )}

              {generatedCount > 1 && (
                <button className="btn" disabled={busy} onClick={onMatchRaccord}>
                  <ScanSearch size={14} />
                  Comprobar raccord
                </button>
              )}

              {generatedCount > 0 && (
                <>
                  <button className="btn" onClick={onOpenExport}>
                    <Download size={14} />
                    Exportar PDF
                  </button>
                  <a className="btn" href="/api/export/animatic" style={{ textDecoration: "none" }}>
                    <Film size={14} />
                    Animática MP4
                  </a>
                </>
              )}
            </>
          )}
        </div>
      </div>

      <div className="storyboard-grid">
        {script.shots.map((shot) => {
          const take = selectedTake(project, shot.number, "full");
          const video = selectedVideo(project, shot.number);
          const fails = activeFailures(take);
          const unseen = unseenCount(take);
          const isStale = staleShots.includes(shot.number);
          const shotCost = data.costs?.byShot[shot.number];
          const totalShotUsd = (shotCost?.allTakesUsd ?? 0) + (shotCost?.videoUsd ?? 0);

          return (
            <article key={shot.number} className="shot-card">
              <button
                className="shot-thumb"
                onClick={() => take && onOpenShot(shot.number)}
                disabled={!take}
                aria-label={`Abrir editor del plano ${shot.number}`}
              >
                {take ? (
                  <img src={`/img/${take.file}`} alt={`Plano ${shot.number}: ${shot.action}`} />
                ) : (
                  <div
                    style={{
                      width: "100%",
                      height: "100%",
                      display: "grid",
                      placeItems: "center",
                      color: "var(--ink-dim)",
                      fontSize: 13,
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <Clapperboard size={16} /> Pendiente de generar
                    </span>
                  </div>
                )}

                <div className="shot-overlay-top">
                  <span className="shot-num">
                    PLANO {shot.number} · {shot.type}
                  </span>
                  <div style={{ display: "flex", gap: 5 }}>
                    {video && (
                      <span className="pill accent" style={{ background: "rgba(99, 102, 241, 0.85)", color: "#fff" }}>
                        <Play size={11} /> Vídeo {video.durationSeconds}s
                      </span>
                    )}
                    {isStale && (
                      <span className="pill warn" style={{ background: "rgba(245, 158, 11, 0.9)", color: "#111" }}>
                        Desfasado
                      </span>
                    )}
                  </div>
                </div>
              </button>

              <div className="shot-body">
                <div className="shot-meta-row">
                  <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    {take ? (
                      fails.length > 0 ? (
                        <span className="pill bad">
                          <AlertCircle size={12} /> {fails.length} aviso{fails.length > 1 ? "s" : ""}
                        </span>
                      ) : (
                        <span className="pill ok">
                          <CheckCircle2 size={12} /> Continuidad OK
                        </span>
                      )
                    ) : (
                      <span className="pill">Sin toma</span>
                    )}
                    {unseen > 0 && <span className="pill">{unseen} no visibles</span>}
                  </div>

                  {totalShotUsd > 0 && (
                    <span className="pill" title="Coste acumulado de este plano (tomas + revisión + vídeo)">
                      {formatUsd(totalShotUsd)}
                    </span>
                  )}
                </div>

                <p className="shot-action">{shot.action}</p>

                <div className="shot-tech">
                  <div>
                    <strong>Cám.:</strong> {shot.camera.description}
                  </div>
                  <div>
                    <strong>Luz:</strong> {shot.light}
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
