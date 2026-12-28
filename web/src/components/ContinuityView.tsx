import { Check, X } from "lucide-react";
import { useState } from "react";
import type { ApiPayload, Point } from "../types";
import { Floorplan } from "./Floorplan";

interface ContinuityViewProps {
  data: ApiPayload;
  busy: boolean;
  onSaveState: (shotNumber: number, entityId: string, state: string) => void;
  onMoveCamera: (shotNumber: number, position: Point, lookAt: Point) => void;
  onMoveEntity: (shotNumber: number, entityId: string, position: Point) => void;
  onApplyRepair: (index: number) => void;
  onDismissRepair: (index: number) => void;
}

const TARGET_LABEL: Record<string, string> = {
  descripcion: "Descripción",
  estado: "Estado",
  posicion: "Posición",
  orientacion: "Orientación",
  camara: "Cámara",
  ficha: "Ficha",
};

export function ContinuityView({
  data,
  busy,
  onSaveState,
  onMoveCamera,
  onMoveEntity,
  onApplyRepair,
  onDismissRepair,
}: ContinuityViewProps) {
  const project = data.project!;
  const factsList = data.facts ?? [];
  const entities = project.script.entities.filter((entity) => entity.kind !== "location");
  const repairs = project.repairs ?? [];

  const [editing, setEditing] = useState<{ shot: number; entityId: string; value: string } | null>(null);

  const allPoints: Point[] = [
    ...project.script.shots.flatMap((shot) => [shot.camera.position, shot.camera.lookAt]),
    ...project.script.events.map((event) => event.position).filter((p): p is Point => p != null),
  ];

  const xs = allPoints.length ? allPoints.map((p) => p.x) : [0, 10];
  const ys = allPoints.length ? allPoints.map((p) => p.y) : [0, 10];
  const margin = 3.5;
  const bounds = {
    x: Math.min(...xs) - margin,
    y: Math.min(...ys) - margin,
    w: Math.max(6, Math.max(...xs) - Math.min(...xs) + margin * 2),
    h: Math.max(6, Math.max(...ys) - Math.min(...ys) + margin * 2),
  };

  const commitStateEdit = () => {
    if (!editing) return;
    const { shot, entityId, value } = editing;
    setEditing(null);
    onSaveState(shot, entityId, value);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
      <section>
        <div className="section-head">
          <div>
            <h2>Libro de continuidad</h2>
            <p className="section-desc">
              Cada cambio se arrastra de forma determinista hasta el siguiente evento. De esta tabla salen a la vez el
              prompt de generación y las preguntas del revisor. Pulsa cualquier celda para editar el estado en ese plano.
            </p>
          </div>
        </div>

        <div className="card table-scroll" style={{ padding: 0 }}>
          <table className="matrix">
            <thead>
              <tr>
                <th>Elemento</th>
                {factsList.map((facts) => (
                  <th key={facts.number}>Plano {facts.number}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {entities.map((entity) => (
                <tr key={entity.id}>
                  <th style={{ whiteSpace: "nowrap" }}>
                    {entity.name}
                    <div style={{ fontSize: 11, color: "var(--ink-dim)", fontWeight: 400 }}>
                      {entity.kind === "character" ? "Reparto" : entity.fixed ? "Atrezzo fijo" : "Atrezzo"}
                    </div>
                  </th>
                  {factsList.map((facts) => {
                    const st = facts.state[entity.id];
                    const isVisible = facts.visible.includes(entity.id);
                    const isBackground = facts.background.includes(entity.id);
                    const isChangedHere = Boolean(st?.state && st.since === facts.number && facts.number > 1);
                    const isEditingThis = editing?.shot === facts.number && editing.entityId === entity.id;

                    const presence = st?.hidden
                      ? "Oculto / ausente"
                      : isVisible
                        ? "En cuadro"
                        : isBackground
                          ? "Al fondo (planta)"
                          : "Fuera de cuadro";

                    return (
                      <td
                        key={facts.number}
                        className={isChangedHere ? "changed" : isVisible || isBackground ? "" : "muted"}
                      >
                        {isEditingThis ? (
                          <textarea
                            className="textarea"
                            style={{ minHeight: 54, fontSize: 12.5 }}
                            autoFocus
                            value={editing.value}
                            onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                            onBlur={commitStateEdit}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") setEditing(null);
                              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) commitStateEdit();
                            }}
                          />
                        ) : (
                          <button
                            className="state-btn"
                            disabled={busy}
                            onClick={() =>
                              setEditing({
                                shot: facts.number,
                                entityId: entity.id,
                                value: st?.state ?? "",
                              })
                            }
                          >
                            {st?.state ?? "Sin cambios"}
                          </button>
                        )}
                        <div style={{ fontSize: 11.5, color: "var(--ink-dim)", marginTop: 4 }}>{presence}</div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {repairs.length > 0 && (
        <section>
          <div className="section-head" style={{ marginBottom: 10 }}>
            <div>
              <h2>Arreglos del supervisor</h2>
              <p className="section-desc">
                Cambios detectados en el libro o la planta. Las propuestas pendientes pueden aplicarse o descartarse con
                un clic.
              </p>
            </div>
          </div>

          <div className="repair-list">
            {repairs.map((repair, index) => {
              const entityName = repair.entityId
                ? project.script.entities.find((e) => e.id === repair.entityId)?.name ?? repair.entityId
                : null;
              const pillClass =
                repair.status === "aplicado"
                  ? "ok"
                  : repair.status === "propuesto"
                    ? "warn"
                    : repair.status === "rechazado"
                      ? "bad"
                      : "";

              return (
                <div key={index} className="repair-item">
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span className={`pill ${pillClass}`}>{repair.status}</span>
                      <strong>
                        {TARGET_LABEL[repair.target] ?? repair.target}
                        {entityName ? ` de ${entityName}` : ""}
                        {repair.shot ? ` · plano ${repair.shot}` : ""}
                      </strong>
                      <span style={{ color: "var(--ink-muted)", fontSize: 13 }}>{repair.reason}</span>
                    </div>
                    <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                      {repair.before ? <div>Antes: {repair.before}</div> : null}
                      <div>Después: {repair.after}</div>
                      {repair.why ? <div style={{ color: "#fda4af" }}>Motivo rechazo: {repair.why}</div> : null}
                    </div>
                  </div>

                  {repair.status === "propuesto" && (
                    <div className="actions-row" style={{ flex: "none" }}>
                      {repair.target !== "ficha" && repair.patch && (
                        <button className="btn btn-sm btn-ok" disabled={busy} onClick={() => onApplyRepair(index)}>
                          <Check size={13} />
                          Aplicar
                        </button>
                      )}
                      <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => onDismissRepair(index)}>
                        <X size={13} />
                        Descartar
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section>
        <div className="section-head" style={{ marginBottom: 8 }}>
          <div>
            <h2>Planta de cámara interactiva (2D)</h2>
            <p className="section-desc">
              Arrastra la cámara (azul), su punto de mira (aro azul) o cualquier personaje/elemento grande. Las
              direcciones de mirada, lados en pantalla y avisos de salto de eje se recalculan automáticamente.
            </p>
          </div>
          <div className="actions-row" style={{ fontSize: 12, color: "var(--ink-muted)" }}>
            <span className="pill" style={{ background: "rgba(99,102,241,0.22)", color: "#a5b4fc" }}>
              ● Cámara
            </span>
            <span className="pill" style={{ background: "rgba(244,63,94,0.2)", color: "#fda4af" }}>
              ● Personaje
            </span>
            <span className="pill" style={{ background: "rgba(245,158,11,0.2)", color: "#fcd34d" }}>
              ■ Atrezzo fijo
            </span>
            <span className="pill">■ Objeto grande</span>
          </div>
        </div>

        <div className="floorplans-grid">
          {project.script.shots.map((shot) => {
            const facts = factsList.find((item) => item.number === shot.number);
            if (!facts) return null;
            return (
              <Floorplan
                key={shot.number}
                script={project.script}
                shot={shot}
                facts={facts}
                bounds={bounds}
                busy={busy}
                onMoveCamera={onMoveCamera}
                onMoveEntity={onMoveEntity}
              />
            );
          })}
        </div>
      </section>
    </div>
  );
}
