import { Film, Printer, X } from "lucide-react";
import { useState } from "react";
import { formatUsd, selectedTake } from "../api";
import type { ApiPayload } from "../types";

export interface PdfExportOptions {
  perPage: 1 | 2 | 4;
  includeCover: boolean;
  includeCamera: boolean;
  includeCost: boolean;
}

interface ExportPdfModalProps {
  data: ApiPayload;
  options: PdfExportOptions;
  onChangeOptions: (next: PdfExportOptions) => void;
  onClose: () => void;
}

export function ExportPdfModal({ data, options, onChangeOptions, onClose }: ExportPdfModalProps) {
  const project = data.project!;
  const [printing, setPrinting] = useState(false);

  const handlePrint = () => {
    setPrinting(true);
    setTimeout(() => {
      window.print();
      setPrinting(false);
    }, 60);
  };

  return (
    <div className="modal-backdrop screen-only" onClick={onClose}>
      <div className="modal modal-sm" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Exportar storyboard">
        <div className="modal-header">
          <h3 style={{ fontSize: 16 }}>Exportar storyboard · {project.script.title}</h3>
          <button className="btn btn-sm btn-ghost" onClick={onClose} aria-label="Cerrar">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body single" style={{ gap: 16 }}>
          <div>
            <h4 style={{ fontSize: 14, marginBottom: 10 }}>1. Presentación PDF para cliente / rodaje</h4>
            <div className="field">
              <label>Planos por página</label>
              <div className="actions-row">
                {([1, 2, 4] as const).map((n) => (
                  <button
                    key={n}
                    className={`btn btn-sm ${options.perPage === n ? "btn-primary" : ""}`}
                    onClick={() => onChangeOptions({ ...options, perPage: n })}
                  >
                    {n} {n === 1 ? "plano" : "planos"} / página
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: "grid", gap: 8, marginTop: 10 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={options.includeCover}
                  onChange={(e) => onChangeOptions({ ...options, includeCover: e.target.checked })}
                />
                Incluir portada y biblia visual de fichas aprobadas
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={options.includeCamera}
                  onChange={(e) => onChangeOptions({ ...options, includeCamera: e.target.checked })}
                />
                Incluir notas técnicas de cámara y luz
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={options.includeCost}
                  onChange={(e) => onChangeOptions({ ...options, includeCost: e.target.checked })}
                />
                Incluir coste por plano y resumen de presupuesto
              </label>
            </div>

            <div className="actions-row" style={{ marginTop: 14 }}>
              <button className="btn btn-primary" disabled={printing} onClick={handlePrint}>
                <Printer size={14} /> Imprimir / Guardar como PDF
              </button>
            </div>
          </div>

          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 14 }}>
            <h4 style={{ fontSize: 14, marginBottom: 6 }}>2. Animática en vídeo (MP4)</h4>
            <p style={{ fontSize: 12.5, color: "var(--ink-muted)", marginBottom: 12 }}>
              Monta todos los planos en orden en un archivo MP4 720p (usando los clips de vídeo donde existan y un zoom
              suave en los fotogramas fijos).
            </p>
            <a className="btn" href="/api/export/animatic" style={{ textDecoration: "none" }}>
              <Film size={14} /> Descargar animática MP4
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

export function PrintableStoryboard({ data, options }: { data: ApiPayload; options: PdfExportOptions }) {
  const project = data.project;
  if (!project) return null;

  const { script } = project;
  const pages: typeof script.shots[] = [];
  for (let i = 0; i < script.shots.length; i += options.perPage) {
    pages.push(script.shots.slice(i, i + options.perPage));
  }

  return (
    <div className="print-only">
      {options.includeCover && (
        <section className="print-cover">
          <h1>{script.title}</h1>
          <p style={{ fontSize: 14, color: "#4b5563" }}>
            {script.sequence} · {script.timeOfDay} · Estilo {script.style}
            {options.includeCost && data.costs ? ` · Coste total: ${formatUsd(data.costs.total)}` : ""}
          </p>
          <p style={{ fontSize: 12, color: "#374151", marginTop: 8 }}>{script.look}</p>

          <div className="print-refs">
            {(data.specs ?? []).map((spec) => {
              const ref = project.refs[spec.id];
              const entity = script.entities.find((e) => e.id === spec.entityId);
              if (!ref || !entity) return null;
              return (
                <div key={spec.id} className="print-ref">
                  <img src={`/img/${ref.file}`} alt={spec.label} />
                  <strong>{entity.name}</strong>
                  <div style={{ color: "#4b5563" }}>{entity.description}</div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {pages.map((group, pageIdx) => (
        <section key={pageIdx} className={`print-page per-${options.perPage}`}>
          {group.map((shot) => {
            const take = selectedTake(project, shot.number, "full");
            const shotCost = data.costs?.byShot[shot.number];
            return (
              <article key={shot.number} className="print-shot">
                {take ? <img src={`/img/${take.file}`} alt={`Plano ${shot.number}`} /> : null}
                <div className="print-shot-info">
                  <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, marginBottom: 4 }}>
                    <span>
                      {shot.number}. {shot.type}
                    </span>
                    {options.includeCost && shotCost ? (
                      <span>{formatUsd(shotCost.allTakesUsd + shotCost.videoUsd)}</span>
                    ) : null}
                  </div>
                  <div>{shot.action}</div>
                  {options.includeCamera && (
                    <div style={{ color: "#4b5563", marginTop: 4, fontSize: 10.5 }}>
                      Cámara: {shot.camera.description} · Luz: {shot.light}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      ))}
    </div>
  );
}
