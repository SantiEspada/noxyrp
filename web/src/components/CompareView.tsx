import { AlertCircle, CheckCircle2, Play } from "lucide-react";
import { activeFailures, formatUsd, selectedTake } from "../api";
import type { ApiPayload } from "../types";

interface CompareViewProps {
  data: ApiPayload;
  busy: boolean;
  onGenerateBaseline: () => void;
}

export function CompareView({ data, busy, onGenerateBaseline }: CompareViewProps) {
  const project = data.project!;
  const shots = project.script.shots;
  const hasBasic = shots.some((shot) => selectedTake(project, shot.number, "basic"));

  const totalFails = (mode: "basic" | "full") =>
    shots.reduce((sum, shot) => sum + activeFailures(selectedTake(project, shot.number, mode)).length, 0);

  const totalCost = (mode: "basic" | "full") =>
    shots.reduce((sum, shot) => {
      const takes = (project.takes[shot.number] ?? []).filter((t) => t.mode === mode);
      return sum + takes.reduce((acc, take) => acc + take.usd, 0);
    }, 0);

  const basicFails = totalFails("basic");
  const fullFails = totalFails("full");
  const reduction = basicFails > 0 ? Math.round(((basicFails - fullFails) / basicFails) * 100) : 0;

  return (
    <div>
      <div className="section-head">
        <div>
          <h2>Comparativa A/B: fichas directas vs. libro + planta + revisor</h2>
          <p className="section-desc">
            Mismo guion, mismas fichas aprobadas y mismo motor de imagen. A la izquierda, el método directo (solo
            fichas y texto del guion). A la derecha, el pipeline completo con libro de continuidad, planta 2D y bucle de
            revisión.
          </p>
        </div>

        <button
          className="btn btn-primary"
          disabled={busy || !project.refsApproved}
          onClick={onGenerateBaseline}
        >
          <Play size={14} />
          {hasBasic ? "Repetir línea base (Opción A)" : "Generar línea base (Opción A)"}
        </button>
      </div>

      {hasBasic && (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>Avisos · Opción A (solo fichas)</div>
              <div className="kpi-value" style={{ color: "#fda4af" }}>
                {basicFails}
              </div>
              <div style={{ fontSize: 12, color: "var(--ink-dim)" }}>Coste tomas: {formatUsd(totalCost("basic"))}</div>
            </div>
            <div className="kpi-card">
              <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>Avisos · Opción B (Mini Pryxon)</div>
              <div className="kpi-value" style={{ color: "#6ee7b7" }}>
                {fullFails}
              </div>
              <div style={{ fontSize: 12, color: "var(--ink-dim)" }}>Coste tomas: {formatUsd(totalCost("full"))}</div>
            </div>
            <div className="kpi-card">
              <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>Reducción de fallos de continuidad</div>
              <div className="kpi-value" style={{ color: "#a5b4fc" }}>
                {basicFails > 0 ? `-${reduction}%` : "—"}
              </div>
              <div style={{ fontSize: 12, color: "var(--ink-dim)" }}>Evaluados con las mismas preguntas</div>
            </div>
          </div>

          {shots.map((shot) => {
            const basicTake = selectedTake(project, shot.number, "basic");
            const fullTake = selectedTake(project, shot.number, "full");
            return (
              <div key={shot.number}>
                <h3 style={{ fontSize: 15, marginBottom: 10 }}>
                  Plano {shot.number} · {shot.type}
                </h3>
                <div className="compare-pair">
                  {(
                    [
                      ["Opción A · Solo fichas y guion", basicTake],
                      ["Opción B · Libro, planta y revisor", fullTake],
                    ] as const
                  ).map(([label, take]) => {
                    const fails = activeFailures(take);
                    return (
                      <div key={label} className="compare-col">
                        {take ? <img src={`/img/${take.file}`} alt="" /> : null}
                        <div className="compare-col-body">
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <strong style={{ fontSize: 13 }}>{label}</strong>
                            {take &&
                              (fails.length ? (
                                <span className="pill bad">
                                  <AlertCircle size={12} /> {fails.length} aviso{fails.length > 1 ? "s" : ""}
                                </span>
                              ) : (
                                <span className="pill ok">
                                  <CheckCircle2 size={12} /> Sin avisos
                                </span>
                              ))}
                          </div>
                          {fails.map((v) => (
                            <p key={v.id} style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                              • {v.reason}
                            </p>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}
