import { Copy, FolderOpen, ShieldCheck } from "lucide-react";
import type { ApiPayload } from "../types";

interface SettingsViewProps {
  data: ApiPayload;
  busy: boolean;
  onChangeEngine: (id: string) => void;
  onChangeSetting: (role: string, value: string) => void;
  onCrossFamily: () => void;
  onOpenProject: (id: number) => void;
  onDuplicateProject: () => void;
}

export function SettingsView({
  data,
  busy,
  onChangeEngine,
  onChangeSetting,
  onCrossFamily,
  onOpenProject,
  onDuplicateProject,
}: SettingsViewProps) {
  const { settings, engines, videoEngines, texts, projects, project } = data;
  const hasOpenAI = engines.some((e) => e.id.startsWith("openai:") && e.ready);
  const hasGemini = engines.some((e) => e.id.startsWith("gemini:") && e.ready);
  const engineLabel = (id: string) => engines.find((e) => e.id === id)?.label ?? id;

  const currentImageProvider = (project?.engine ?? settings.imagen ?? "").split(":")[0];
  const currentReviewerProvider = (settings.revisor ?? "").split(":")[0];
  const isCrossFamily = currentImageProvider && currentReviewerProvider && currentImageProvider !== currentReviewerProvider;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      <div className="section-head" style={{ marginBottom: 0 }}>
        <div>
          <h2>Modelos y arquitectura intercambiable</h2>
          <p className="section-desc">
            Cada papel (imagen, vídeo, lectura, revisión y supervisión) se elige de forma independiente. Las claves
            viven únicamente en <code>.env</code>.
          </p>
        </div>

        {hasOpenAI && hasGemini && (
          <button
            className={`btn ${isCrossFamily ? "btn-ok" : "btn-primary"}`}
            disabled={busy}
            onClick={onCrossFamily}
          >
            <ShieldCheck size={14} />
            {isCrossFamily ? "Familia cruzada activa" : "Activar revisor de familia cruzada"}
          </button>
        )}
      </div>

      <div className="settings-grid">
        <div className="card">
          <h3 style={{ fontSize: 16, marginBottom: 14 }}>Generación multimedia</h3>

          <div className="field">
            <label>Motor de imagen</label>
            <span className="field-help">Dibuja fichas de referencia y planos del storyboard.</span>
            <select
              className="select"
              value={project?.engine ?? settings.imagen}
              disabled={busy}
              onChange={(e) => onChangeEngine(e.target.value)}
            >
              {engines.map((opt) => (
                <option key={opt.id} value={opt.id} disabled={!opt.ready}>
                  {opt.label}
                  {!opt.ready ? " (falta clave)" : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Calidad de imagen (OpenAI)</label>
            <span className="field-help">Equilibra fidelidad de detalle frente a coste por plano.</span>
            <select
              className="select"
              value={settings.calidad}
              disabled={busy}
              onChange={(e) => onChangeSetting("calidad", e.target.value)}
            >
              <option value="low">Baja</option>
              <option value="medium">Media (recomendada)</option>
              <option value="high">Alta</option>
            </select>
          </div>

          <div className="field" style={{ marginBottom: 0 }}>
            <label>Motor de vídeo (Image-to-Video)</label>
            <span className="field-help">Anima planos aprobados en la pestaña Vídeo del editor de plano.</span>
            <select
              className="select"
              value={settings.video}
              disabled={busy}
              onChange={(e) => onChangeSetting("video", e.target.value)}
            >
              {videoEngines.map((opt) => (
                <option key={opt.id} value={opt.id} disabled={!opt.ready}>
                  {opt.label} ({opt.pricePerSecondUsd.toFixed(2)} $/s)
                  {!opt.ready ? " (falta clave)" : ""}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="card">
          <h3 style={{ fontSize: 16, marginBottom: 14 }}>Lectura, revisión y supervisión</h3>

          {(
            [
              ["lector", "Lector de guion", "Convierte el PDF en entidades, eventos de continuidad y planta."],
              ["revisor", "Revisor visual", "Contesta pregunta a pregunta si cada toma cumple el libro."],
              ["supervisor", "Supervisor", "Audita el libro, diagnostica fallos y compara el raccord entre planos."],
            ] as const
          ).map(([role, title, help]) => (
            <div key={role} className="field">
              <label>{title}</label>
              <span className="field-help">{help}</span>
              <select
                className="select"
                value={settings[role]}
                disabled={busy}
                onChange={(e) => onChangeSetting(role, e.target.value)}
              >
                {texts.map((opt) => (
                  <option key={opt.id} value={opt.id} disabled={!opt.ready}>
                    {opt.label}
                    {!opt.ready ? " (falta clave)" : ""}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h3 style={{ fontSize: 16 }}>Proyectos guardados</h3>
          {project && (
            <button className="btn btn-sm" disabled={busy} onClick={onDuplicateProject}>
              <Copy size={13} /> Duplicar proyecto sin imágenes
            </button>
          )}
        </div>

        {projects.length === 0 ? (
          <p style={{ color: "var(--ink-muted)", fontSize: 13 }}>Todavía no hay proyectos cargados.</p>
        ) : (
          <div className="table-scroll">
            <table className="matrix">
              <thead>
                <tr>
                  <th>Título</th>
                  <th>Motor de imagen</th>
                  <th>Último cambio</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {projects.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <strong>{item.title}</strong>
                    </td>
                    <td>{engineLabel(item.engine)}</td>
                    <td style={{ color: "var(--ink-muted)" }}>
                      {new Date(item.updated).toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" })}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {item.id === project?.id ? (
                        <span className="pill ok">Abierto</span>
                      ) : (
                        <button className="btn btn-sm" disabled={busy} onClick={() => onOpenProject(item.id)}>
                          <FolderOpen size={13} /> Abrir
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
