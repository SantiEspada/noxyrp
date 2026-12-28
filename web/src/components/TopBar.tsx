import {
  Clapperboard,
  DollarSign,
  Download,
  FileUp,
  GitCompare,
  Layers,
  Map as MapIcon,
  Settings,
  Users,
} from "lucide-react";
import { useState, type ChangeEvent } from "react";
import { formatUsd } from "../api";
import type { ApiPayload, TabId } from "../types";

interface TopBarProps {
  data: ApiPayload;
  tab: TabId;
  busy: boolean;
  onTab: (tab: TabId) => void;
  onEngineChange: (engineId: string) => void;
  onOpenProject: (id: number) => void;
  onUploadPdf: (file: File) => void;
  onOpenExport: () => void;
}

export function TopBar({
  data,
  tab,
  busy,
  onTab,
  onEngineChange,
  onOpenProject,
  onUploadPdf,
  onOpenExport,
}: TopBarProps) {
  const [showCost, setShowCost] = useState(false);
  const project = data.project;
  const staleRefsCount = data.staleRefs?.length ?? 0;
  const staleShotsCount = data.staleShots?.length ?? 0;
  const pendingRepairsCount = (project?.repairs ?? []).filter((r) => r.status === "propuesto").length;

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onUploadPdf(file);
      event.target.value = "";
    }
  };

  const navItems: { id: TabId; label: string; icon: typeof Clapperboard; badge?: number; bad?: boolean }[] = project
    ? [
        { id: "fichas", label: "Fichas", icon: Users, badge: staleRefsCount || undefined },
        {
          id: "continuidad",
          label: "Continuidad",
          icon: MapIcon,
          badge: pendingRepairsCount || undefined,
        },
        { id: "storyboard", label: "Storyboard", icon: Clapperboard, badge: staleShotsCount || undefined },
        { id: "comparar", label: "Comparativa", icon: GitCompare },
        { id: "ajustes", label: "Ajustes", icon: Settings },
      ]
    : [
        { id: "storyboard", label: "Inicio", icon: Layers },
        { id: "ajustes", label: "Ajustes", icon: Settings },
      ];

  return (
    <header className="topbar screen-only">
      <div className="brand">
        <div className="brand-mark">PX</div>
        <div>
          <div className="brand-title">
            {project ? project.script.title : "Mini Pryxon"}
            {project && data.projects.length > 1 && (
              <select
                className="select"
                style={{ height: 26, fontSize: 12, padding: "0 6px" }}
                aria-label="Cambiar de proyecto"
                value={project.id}
                disabled={busy}
                onChange={(e) => onOpenProject(Number(e.target.value))}
              >
                {data.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            )}
          </div>
          {project && (
            <div className="brand-sub">
              {project.script.sequence} · {project.script.shots.length} planos · {project.script.style}
            </div>
          )}
        </div>
      </div>

      <nav className="nav" aria-label="Secciones">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              className={`nav-btn ${tab === item.id ? "active" : ""}`}
              onClick={() => onTab(item.id)}
            >
              <Icon size={14} />
              {item.label}
              {item.badge ? <span className={`nav-count ${item.bad ? "bad" : ""}`}>{item.badge}</span> : null}
            </button>
          );
        })}
      </nav>

      <div className="topbar-tools">
        {project && data.costs && (
          <div className="cost-wrap">
            <button
              className="btn"
              onClick={() => setShowCost((v) => !v)}
              title="Ver desglose de presupuesto"
            >
              <DollarSign size={14} />
              {formatUsd(data.costs.total)}
            </button>
            {showCost && (
              <div className="cost-popover">
                <div style={{ fontWeight: 600, marginBottom: 8, fontSize: 13 }}>Desglose de coste</div>
                <div className="cost-row">
                  <span>Fichas de referencia</span>
                  <span>{formatUsd(data.costs.refs)}</span>
                </div>
                <div className="cost-row">
                  <span>Planos y correcciones</span>
                  <span>{formatUsd(data.costs.shots)}</span>
                </div>
                <div className="cost-row">
                  <span>Ingesta, libro y raccord</span>
                  <span>{formatUsd(data.costs.textAndReview)}</span>
                </div>
                <div className="cost-row">
                  <span>Clips de vídeo</span>
                  <span>{formatUsd(data.costs.videos)}</span>
                </div>
                <div className="cost-row total">
                  <span>Total acumulado</span>
                  <span>{formatUsd(data.costs.total)}</span>
                </div>
              </div>
            )}
          </div>
        )}

        {project && (
          <select
            className="select"
            aria-label="Motor de imagen"
            value={project.engine}
            disabled={busy}
            onChange={(e) => onEngineChange(e.target.value)}
          >
            {data.engines.map((eng) => (
              <option key={eng.id} value={eng.id} disabled={!eng.ready}>
                {eng.label}
                {!eng.ready ? " (falta clave)" : ""}
              </option>
            ))}
          </select>
        )}

        {project && (
          <button className="btn" onClick={onOpenExport} title="Exportar storyboard PDF o animática MP4">
            <Download size={14} />
            Exportar
          </button>
        )}

        <label className="btn">
          <FileUp size={14} />
          {project ? "Subir guion" : "Subir PDF"}
          <input type="file" accept="application/pdf" hidden disabled={busy} onChange={handleFile} />
        </label>
      </div>
    </header>
  );
}
