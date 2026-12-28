import {
  ArrowUpRight,
  CheckCircle2,
  Columns2,
  EyeOff,
  Film,
  Image as ImageIcon,
  MapPin,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { activeFailures, formatUsd, selectedTake, selectedVideo } from "../api";
import type { Annotation, ApiPayload, Verdict } from "../types";

interface ShotModalProps {
  data: ApiPayload;
  shotNumber: number;
  busy: boolean;
  onClose: () => void;
  onSelectTake: (shotNumber: number, takeId: string) => void;
  onRedirect: (shotNumber: number, note: string, annotations: Annotation[]) => void;
  onRegenerate: (shotNumber: number) => void;
  onAcceptStale: (shotNumber: number) => void;
  onToggleVerdict: (shotNumber: number, verdictId: string) => void;
  onGenerateVideo: (
    shotNumber: number,
    options: { motionPrompt: string; durationSeconds: number; useNextShotAsEnd: boolean },
  ) => void;
  onSelectVideo: (shotNumber: number, videoId: string) => void;
}

type Tool = "none" | "box" | "arrow" | "pin";

export function ShotModal({
  data,
  shotNumber,
  busy,
  onClose,
  onSelectTake,
  onRedirect,
  onRegenerate,
  onAcceptStale,
  onToggleVerdict,
  onGenerateVideo,
  onSelectVideo,
}: ShotModalProps) {
  const project = data.project!;
  const shot = project.script.shots.find((s) => s.number === shotNumber)!;
  const take = selectedTake(project, shotNumber, "full");
  const allTakes = (project.takes[shotNumber] ?? []).filter((t) => t.mode === "full");
  const allVideos = project.videos?.[shotNumber] ?? [];
  const currentVideo = selectedVideo(project, shotNumber);
  const isStale = (data.staleShots ?? []).includes(shotNumber);
  const hasNextShot = Boolean(selectedTake(project, shotNumber + 1, "full"));
  const videoModelReady = data.videoEngines.some((v) => v.ready);
  const activeVideoModel = data.videoEngines.find((v) => v.id === data.settings.video) ?? data.videoEngines[0];

  const [modeTab, setModeTab] = useState<"image" | "video">("image");
  const [tool, setTool] = useState<Tool>("none");
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [draftAnnot, setDraftAnnot] = useState<Annotation | null>(null);
  const [note, setNote] = useState("");
  const [compareTakeId, setCompareTakeId] = useState<string | null>(null);

  const [motionPrompt, setMotionPrompt] = useState(
    `${shot.action.replace(/\.$/, "")}. Movimiento cinematográfico suave y natural.`,
  );
  const [durationSeconds, setDurationSeconds] = useState(5);
  const [useNextShotAsEnd, setUseNextShotAsEnd] = useState(false);

  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!take) return null;

  const compareTake = compareTakeId ? allTakes.find((t) => t.id === compareTakeId) : undefined;

  const toNorm = (event: React.PointerEvent<SVGSVGElement>) => {
    const rect = svgRef.current!.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    };
  };

  const handleCanvasDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (tool === "none" || compareTake) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const { x, y } = toNorm(event);
    if (tool === "pin") {
      setAnnotations((prev) => [...prev, { kind: "pin", x, y, label: "" }]);
      return;
    }
    setDraftAnnot({ kind: tool, x, y, x2: x, y2: y, label: "" });
  };

  const handleCanvasMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!draftAnnot) return;
    const { x, y } = toNorm(event);
    setDraftAnnot({ ...draftAnnot, x2: x, y2: y });
  };

  const handleCanvasUp = () => {
    if (!draftAnnot) return;
    const dist = Math.hypot((draftAnnot.x2 ?? draftAnnot.x) - draftAnnot.x, (draftAnnot.y2 ?? draftAnnot.y) - draftAnnot.y);
    if (dist > 0.025) {
      setAnnotations((prev) => [...prev, draftAnnot]);
    }
    setDraftAnnot(null);
  };

  const submitDirection = () => {
    if (!note.trim() && annotations.length === 0) return;
    onRedirect(shotNumber, note.trim(), annotations);
    setNote("");
    setAnnotations([]);
    setTool("none");
  };

  const fixSingleVerdict = (verdict: Verdict) => {
    onRedirect(shotNumber, `Corrige este fallo de continuidad: ${verdict.question} (ahora: ${verdict.reason})`, []);
  };

  const sortedVerdicts = [...take.verdicts].sort((a, b) => {
    const weight = (v: Verdict) => (v.result === "fallo" && !v.dismissed ? 0 : v.result === "fallo" ? 1 : v.result === "ok" ? 2 : 3);
    return weight(a) - weight(b);
  });

  const renderedAnnotations = [...annotations, ...(draftAnnot ? [draftAnnot] : [])];
  const totalShotUsd = allTakes.reduce((sum, item) => sum + item.usd, 0);

  return (
    <div className="modal-backdrop screen-only" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`Plano ${shotNumber}`}>
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <h3 style={{ fontSize: 16 }}>
              Plano {shotNumber} · {shot.type}
            </h3>
            <div className="nav" style={{ padding: 2 }}>
              <button
                className={`nav-btn ${modeTab === "image" ? "active" : ""}`}
                style={{ padding: "4px 10px", fontSize: 12.5 }}
                onClick={() => setModeTab("image")}
              >
                <ImageIcon size={13} /> Imagen ({allTakes.length})
              </button>
              <button
                className={`nav-btn ${modeTab === "video" ? "active" : ""}`}
                style={{ padding: "4px 10px", fontSize: 12.5 }}
                onClick={() => setModeTab("video")}
              >
                <Film size={13} /> Vídeo ({allVideos.length})
              </button>
            </div>
            {isStale && <span className="pill warn">Dependencia modificada</span>}
          </div>

          <button className="btn btn-sm btn-ghost" onClick={onClose} aria-label="Cerrar">
            <X size={16} />
          </button>
        </div>

        {modeTab === "image" ? (
          <div className="modal-body">
            <div>
              {/* Visor principal con anotación visual o comparador de tomas */}
              {compareTake ? (
                <div className="compare-pair" style={{ marginBottom: 0 }}>
                  <div className="compare-col">
                    <img src={`/img/${compareTake.file}`} alt="Toma comparada" />
                    <div className="compare-col-body">
                      <span className="pill">Comparando: {compareTake.kind} ({activeFailures(compareTake).length} avisos)</span>
                    </div>
                  </div>
                  <div className="compare-col">
                    <img src={`/img/${take.file}`} alt="Toma elegida" />
                    <div className="compare-col-body">
                      <span className="pill accent">Elegida: {take.kind} ({activeFailures(take).length} avisos)</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="stage-wrap">
                  <img src={`/img/${take.file}`} alt={shot.action} />
                  <svg
                    ref={svgRef}
                    className="annot-layer"
                    viewBox="0 0 1000 562.5"
                    preserveAspectRatio="none"
                    style={{ cursor: tool === "none" ? "default" : "crosshair" }}
                    onPointerDown={handleCanvasDown}
                    onPointerMove={handleCanvasMove}
                    onPointerUp={handleCanvasUp}
                  >
                    <defs>
                      <marker id="annot-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                        <path d="M 0 1 L 10 5 L 0 9 z" fill="#f43f5e" />
                      </marker>
                    </defs>
                    {renderedAnnotations.map((a, idx) => {
                      const x1 = a.x * 1000;
                      const y1 = a.y * 562.5;
                      const x2 = (a.x2 ?? a.x) * 1000;
                      const y2 = (a.y2 ?? a.y) * 562.5;

                      if (a.kind === "box") {
                        return (
                          <g key={idx}>
                            <rect
                              x={Math.min(x1, x2)}
                              y={Math.min(y1, y2)}
                              width={Math.abs(x2 - x1)}
                              height={Math.abs(y2 - y1)}
                              fill="rgba(244, 63, 94, 0.14)"
                              stroke="#f43f5e"
                              strokeWidth="3"
                              strokeDasharray="8 5"
                            />
                            <circle cx={Math.min(x1, x2) + 14} cy={Math.min(y1, y2) + 14} r="12" fill="#f43f5e" />
                            <text x={Math.min(x1, x2) + 14} y={Math.min(y1, y2) + 19} textAnchor="middle" fill="#fff" fontSize="14" fontWeight="700">
                              {idx + 1}
                            </text>
                          </g>
                        );
                      }
                      if (a.kind === "arrow") {
                        return (
                          <g key={idx}>
                            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#f43f5e" strokeWidth="4" markerEnd="url(#annot-arrow)" />
                            <circle cx={x1} cy={y1} r="11" fill="#f43f5e" />
                            <text x={x1} y={y1 + 5} textAnchor="middle" fill="#fff" fontSize="13" fontWeight="700">
                              {idx + 1}
                            </text>
                          </g>
                        );
                      }
                      return (
                        <g key={idx}>
                          <circle cx={x1} cy={y1} r="13" fill="#f43f5e" stroke="#fff" strokeWidth="2.5" />
                          <text x={x1} y={y1 + 5} textAnchor="middle" fill="#fff" fontSize="13" fontWeight="700">
                            {idx + 1}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              )}

              {/* Herramientas de anotación sobre el fotograma */}
              <div className="annot-toolbar">
                <span style={{ fontSize: 12, color: "var(--ink-muted)", marginRight: 4 }}>Marcar en fotograma:</span>
                <button
                  className={`btn btn-sm ${tool === "box" ? "btn-primary" : ""}`}
                  disabled={Boolean(compareTake)}
                  onClick={() => setTool(tool === "box" ? "none" : "box")}
                >
                  <Square size={12} /> Recuadro
                </button>
                <button
                  className={`btn btn-sm ${tool === "arrow" ? "btn-primary" : ""}`}
                  disabled={Boolean(compareTake)}
                  onClick={() => setTool(tool === "arrow" ? "none" : "arrow")}
                >
                  <ArrowUpRight size={13} /> Flecha
                </button>
                <button
                  className={`btn btn-sm ${tool === "pin" ? "btn-primary" : ""}`}
                  disabled={Boolean(compareTake)}
                  onClick={() => setTool(tool === "pin" ? "none" : "pin")}
                >
                  <MapPin size={12} /> Punto
                </button>
                {annotations.length > 0 && (
                  <button className="btn btn-sm btn-ghost" onClick={() => setAnnotations([])}>
                    <Trash2 size={12} /> Limpiar marcas ({annotations.length})
                  </button>
                )}

                {allTakes.length > 1 && (
                  <button
                    className={`btn btn-sm ${compareTake ? "btn-primary" : ""}`}
                    style={{ marginLeft: "auto" }}
                    onClick={() =>
                      setCompareTakeId(compareTake ? null : allTakes.find((t) => t.id !== take.id)?.id ?? null)
                    }
                  >
                    <Columns2 size={13} /> {compareTake ? "Salir de comparador" : "Comparar con otra toma"}
                  </button>
                )}
              </div>

              {annotations.length > 0 && (
                <div style={{ display: "grid", gap: 6, marginTop: 10 }}>
                  {annotations.map((annot, index) => (
                    <div key={index} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <span className="pill bad">#{index + 1}</span>
                      <input
                        className="input"
                        style={{ height: 30 }}
                        placeholder={`Indicación para la marca #${index + 1} (p. ej. "quitar reflejo", "girar cabeza aquí")`}
                        value={annot.label}
                        onChange={(e) =>
                          setAnnotations((prev) =>
                            prev.map((item, i) => (i === index ? { ...item, label: e.target.value } : item)),
                          )
                        }
                      />
                      <button
                        className="btn btn-sm btn-ghost"
                        onClick={() => setAnnotations((prev) => prev.filter((_, i) => i !== index))}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Nota de dirección y acciones */}
              <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
                <input
                  className="input"
                  style={{ flex: "1 1 260px" }}
                  placeholder="Nota de dirección: más cerrado, que baje la mirada, menos vapor…"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && !busy && submitDirection()}
                />
                <button
                  className="btn btn-primary"
                  disabled={busy || (!note.trim() && annotations.length === 0)}
                  onClick={submitDirection}
                >
                  <Send size={13} /> Aplicar dirección
                </button>
                <button className="btn" disabled={busy} onClick={() => onRegenerate(shotNumber)}>
                  <RefreshCw size={13} /> Otra toma desde cero
                </button>
                {isStale && (
                  <button className="btn btn-ok" disabled={busy} onClick={() => onAcceptStale(shotNumber)}>
                    <CheckCircle2 size={13} /> Sigue valiendo
                  </button>
                )}
              </div>

              {/* Historial de tomas */}
              <div className="takes-strip">
                {allTakes.map((item) => (
                  <button
                    key={item.id}
                    className={`take-thumb ${item.id === take.id ? "active" : ""}`}
                    onClick={() =>
                      compareTake
                        ? item.id !== take.id && setCompareTakeId(item.id)
                        : onSelectTake(shotNumber, item.id)
                    }
                  >
                    <img src={`/img/${item.file}`} alt="" />
                    <div className="take-thumb-meta">
                      <strong>{item.kind}</strong>
                      <span>
                        {activeFailures(item).length} av · {formatUsd(item.usd)}
                      </span>
                    </div>
                  </button>
                ))}
              </div>

              <details style={{ marginTop: 14 }}>
                <summary style={{ cursor: "pointer", fontSize: 13, color: "var(--ink-muted)" }}>
                  Prompt generado, motor y coste ({formatUsd(take.usd)} esta toma · {formatUsd(totalShotUsd)} el plano · {take.seconds} s)
                </summary>
                <div style={{ fontSize: 12, color: "var(--ink-muted)", marginTop: 6 }}>
                  Motor: <code>{take.engine}</code>
                  {take.reviewer ? (
                    <>
                      {" · "}Revisor: <code>{take.reviewer}</code>
                    </>
                  ) : null}
                </div>
                <pre className="code-block">{take.prompt}</pre>
              </details>
            </div>

            {/* Panel derecho: Auditoría de continuidad */}
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h4 style={{ fontSize: 15 }}>Revisión de continuidad</h4>
                <span className={`pill ${activeFailures(take).length ? "bad" : "ok"}`}>
                  {activeFailures(take).length
                    ? `${activeFailures(take).length} fallo${activeFailures(take).length > 1 ? "s" : ""}`
                    : "Sin avisos"}
                </span>
              </div>

              <div className="verdict-list">
                {sortedVerdicts.map((verdict) => {
                  const isActiveFail = verdict.result === "fallo" && !verdict.dismissed;
                  const pillClass =
                    verdict.result === "ok"
                      ? "ok"
                      : verdict.dismissed
                        ? ""
                        : verdict.result === "fallo"
                          ? "bad"
                          : "";
                  const label =
                    verdict.result === "ok"
                      ? "OK"
                      : verdict.dismissed
                        ? "Aceptado"
                        : verdict.result === "fallo"
                          ? "Falla"
                          : "No visible";

                  return (
                    <div key={verdict.id} className={`verdict-item ${verdict.dismissed ? "dismissed" : ""}`}>
                      <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                        <span className={`pill ${pillClass}`}>{label}</span>
                        <span style={{ fontWeight: 500, flex: 1 }}>{verdict.question}</span>
                      </div>
                      <p style={{ color: "var(--ink-muted)", fontSize: 12 }}>{verdict.reason}</p>

                      {verdict.result === "fallo" && (
                        <div className="actions-row" style={{ marginTop: 2 }}>
                          {isActiveFail && (
                            <button
                              className="btn btn-sm"
                              disabled={busy}
                              onClick={() => fixSingleVerdict(verdict)}
                            >
                              <Wrench size={12} /> Corregir este fallo
                            </button>
                          )}
                          <button
                            className="btn btn-sm btn-ghost"
                            disabled={busy}
                            onClick={() => onToggleVerdict(shotNumber, verdict.id)}
                          >
                            <EyeOff size={12} />
                            {verdict.dismissed ? "Reactivar aviso" : "Aceptar (falso positivo)"}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          /* Pestaña Vídeo (Image-to-Video) */
          <div className="modal-body">
            <div>
              <div className="stage-wrap">
                {currentVideo ? (
                  <video key={currentVideo.id} src={`/vid/${currentVideo.file}`} controls autoPlay loop playsInline />
                ) : (
                  <img src={`/img/${take.file}`} alt="Fotograma base" style={{ opacity: 0.72 }} />
                )}
              </div>

              {allVideos.length > 0 && (
                <div className="takes-strip">
                  {allVideos.map((clip, index) => (
                    <button
                      key={clip.id}
                      className={`take-thumb ${clip.id === currentVideo?.id ? "active" : ""}`}
                      onClick={() => onSelectVideo(shotNumber, clip.id)}
                    >
                      <div style={{ padding: "12px 8px", textAlign: "center", fontSize: 12, fontWeight: 600 }}>
                        Clip #{index + 1} · {clip.durationSeconds}s
                      </div>
                      <div className="take-thumb-meta">
                        <span>{clip.seconds}s gen</span>
                        <span>{formatUsd(clip.usd)}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <h4 style={{ fontSize: 15 }}>Animar plano (Image-to-Video)</h4>
                <p style={{ fontSize: 12.5, color: "var(--ink-muted)", marginTop: 4 }}>
                  Usa el fotograma aprobado como primer frame para generar un clip con movimiento manteniendo intacta la
                  continuidad visual.
                </p>
              </div>

              <div className="field">
                <label>Instrucción de movimiento</label>
                <textarea
                  className="textarea"
                  value={motionPrompt}
                  onChange={(e) => setMotionPrompt(e.target.value)}
                />
              </div>

              <div className="field">
                <label>Duración: {durationSeconds} segundos</label>
                <input
                  type="range"
                  min={3}
                  max={activeVideoModel?.maxDurationSeconds ?? 10}
                  value={durationSeconds}
                  onChange={(e) => setDurationSeconds(Number(e.target.value))}
                />
                <span className="field-help">
                  Motor: {activeVideoModel?.label ?? "Gemini Omni"} · Coste estimado:{" "}
                  <strong>{formatUsd(durationSeconds * (activeVideoModel?.pricePerSecondUsd ?? 0.07))}</strong>
                </span>
              </div>

              {hasNextShot && (
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={useNextShotAsEnd}
                    onChange={(e) => setUseNextShotAsEnd(e.target.checked)}
                  />
                  Usar el plano {shotNumber + 1} como fotograma final de referencia
                </label>
              )}

              <button
                className="btn btn-primary"
                disabled={busy || !videoModelReady}
                onClick={() => onGenerateVideo(shotNumber, { motionPrompt, durationSeconds, useNextShotAsEnd })}
              >
                <Sparkles size={14} />
                {videoModelReady ? "Generar clip de vídeo" : "Falta GEMINI_API_KEY en .env"}
              </button>

              {currentVideo && (
                <a className="btn" href={`/vid/${currentVideo.file}`} download={`plano-${shotNumber}.mp4`} style={{ textDecoration: "none" }}>
                  Descargar clip MP4
                </a>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
