import { Box, Check, Layers, MapPin, RefreshCw, Save, Sparkles, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { formatUsd } from "../api";
import type { ApiPayload, RefSpecDTO } from "../types";

interface SheetsViewProps {
  data: ApiPayload;
  busy: boolean;
  onGenerateRefs: (ids?: string[], fresh?: boolean) => void;
  onApproveRefs: () => void;
  onSaveDescription: (entityId: string, description: string) => void;
}

export function SheetsView({ data, busy, onGenerateRefs, onApproveRefs, onSaveDescription }: SheetsViewProps) {
  const project = data.project!;
  const specs = data.specs ?? [];
  const stale = data.staleRefs ?? [];

  const [drafts, setDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    const initial: Record<string, string> = {};
    for (const entity of project.script.entities) {
      initial[entity.id] = entity.description;
    }
    setDrafts(initial);
  }, [project.id, project.script.entities]);

  const groups: { title: string; icon: typeof Users; items: RefSpecDTO[] }[] = [
    { title: "Reparto", icon: Users, items: specs.filter((s) => s.kind === "character") },
    { title: "Localizaciones", icon: MapPin, items: specs.filter((s) => s.kind === "location") },
    { title: "Atrezzo", icon: Box, items: specs.filter((s) => s.kind === "prop") },
    { title: "Estados derivados", icon: Layers, items: specs.filter((s) => s.kind === "state") },
  ].filter((group) => group.items.length > 0);

  return (
    <div>
      <div className="section-head">
        <div>
          <h2>Fichas canónicas de producción</h2>
          <p className="section-desc">
            Aprobar las fichas antes de rodar ahorra presupuesto y fija rostros, vestuario, atrezzo y espacio. Si editas
            una descripción (por ejemplo, cambiar un abrigo por una chaqueta), solo se marcarán como desfasados los planos
            afectados.
          </p>
        </div>

        <div className="actions-row">
          <button
            className={`btn ${stale.length > 0 ? "btn-primary" : ""}`}
            disabled={busy || stale.length === 0}
            onClick={() => onGenerateRefs()}
          >
            <Sparkles size={14} />
            {stale.length > 0 ? `Generar ${stale.length} ficha${stale.length > 1 ? "s" : ""}` : "Fichas al día"}
          </button>

          <button
            className={`btn ${!stale.length && !project.refsApproved ? "btn-primary" : project.refsApproved ? "btn-ok" : ""}`}
            disabled={busy || stale.length > 0 || project.refsApproved}
            onClick={onApproveRefs}
          >
            <Check size={14} />
            {project.refsApproved ? "Fichas aprobadas" : "Aprobar fichas"}
          </button>
        </div>
      </div>

      {groups.map((group) => {
        const Icon = group.icon;
        return (
          <section key={group.title} className="sheet-group">
            <h3 className="sheet-group-title">
              <Icon size={15} />
              {group.title} ({group.items.length})
            </h3>

            <div className="sheets-grid">
              {group.items.map((spec) => {
                const entity = project.script.entities.find((e) => e.id === spec.entityId)!;
                const ref = project.refs[spec.id];
                const isStale = stale.includes(spec.id);
                const implied = project.script.implied.filter((item) => item.entityId === entity.id);
                const draft = drafts[entity.id] ?? entity.description;
                const dirty = draft.trim() !== entity.description.trim();

                return (
                  <article key={spec.id} className="sheet-card">
                    <div className={`sheet-img-wrap ${spec.kind === "location" ? "wide" : ""}`}>
                      {ref ? (
                        <img src={`/img/${ref.file}`} alt={spec.label} />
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
                          Pendiente de generar
                        </div>
                      )}
                    </div>

                    <div className="sheet-body">
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <h4 style={{ fontSize: 15 }}>
                          {entity.name}
                          {spec.id.includes("@") ? ` · vista ${spec.id.split("@")[1]}` : ""}
                          {spec.stateKey ? ` · estado: ${spec.stateKey}` : ""}
                        </h4>
                        <div style={{ display: "flex", gap: 6 }}>
                          {ref && <span className="pill">{formatUsd(ref.usd)}</span>}
                          {isStale && <span className="pill warn">{ref ? "Desfasada" : "Pendiente"}</span>}
                        </div>
                      </div>

                      {ref?.issue && (
                        <div className="pill bad" style={{ whiteSpace: "normal", borderRadius: 6, padding: "5px 8px" }}>
                          Revísala: {ref.issue}
                        </div>
                      )}

                      {spec.kind !== "state" && (
                        <textarea
                          className="textarea"
                          value={draft}
                          aria-label={`Descripción de ${entity.name}`}
                          onChange={(e) => setDrafts((prev) => ({ ...prev, [entity.id]: e.target.value }))}
                        />
                      )}

                      {implied.map((detail, idx) => (
                        <div key={idx} className="implied-note">
                          <strong>Deducido del guion:</strong> {detail.detail} <em>«{detail.evidence}»</em>
                        </div>
                      ))}

                      <div className="actions-row" style={{ marginTop: "auto", paddingTop: 4 }}>
                        {spec.kind !== "state" && (
                          <button
                            className={`btn btn-sm ${dirty ? "btn-primary" : ""}`}
                            disabled={busy || !dirty}
                            onClick={() => onSaveDescription(entity.id, draft)}
                          >
                            <Save size={13} />
                            Guardar texto
                          </button>
                        )}
                        <button
                          className="btn btn-sm"
                          disabled={busy}
                          onClick={() => onGenerateRefs([spec.id], Boolean(ref))}
                        >
                          <RefreshCw size={13} />
                          {ref ? "Otra versión" : "Generar"}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
