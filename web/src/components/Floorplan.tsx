import { AlertTriangle } from "lucide-react";
import { useRef, useState } from "react";
import type { Entity, Point, Script, Shot, ShotFactsDTO } from "../types";

const HALF_FOV: Record<Shot["size"], number> = {
  wide: 0.6,
  medium: 0.4,
  close: 0.25,
};

interface FloorplanProps {
  script: Script;
  shot: Shot;
  facts: ShotFactsDTO;
  bounds: { x: number; y: number; w: number; h: number };
  busy: boolean;
  onMoveCamera: (shotNumber: number, position: Point, lookAt: Point) => void;
  onMoveEntity: (shotNumber: number, entityId: string, position: Point) => void;
}

type DragTarget =
  | { kind: "camera"; handle: "position" | "lookAt" }
  | { kind: "entity"; entityId: string };

export function Floorplan({
  script,
  shot,
  facts,
  bounds,
  busy,
  onMoveCamera,
  onMoveEntity,
}: FloorplanProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [drag, setDrag] = useState<{ target: DragTarget; point: Point } | null>(null);

  // Ensancha el viewBox si la planta es muy alargada para que las etiquetas tengan aire en horizontal.
  const minWidth = bounds.h * 0.72;
  const viewW = Math.max(bounds.w, minWidth);
  const viewX = bounds.x - (viewW - bounds.w) / 2;
  const viewBounds = { x: viewX, y: bounds.y, w: viewW, h: bounds.h };
  const unit = Math.max(viewBounds.w, viewBounds.h) / 38;

  const camPos =
    drag?.target.kind === "camera" && drag.target.handle === "position" ? drag.point : shot.camera.position;
  const lookAt =
    drag?.target.kind === "camera" && drag.target.handle === "lookAt" ? drag.point : shot.camera.lookAt;

  const angle = Math.atan2(lookAt.y - camPos.y, lookAt.x - camPos.x);
  const rayLength = Math.max(bounds.w, bounds.h) * 0.45;
  const ray = (delta: number) => `${camPos.x + Math.cos(angle + delta) * rayLength} ${camPos.y + Math.sin(angle + delta) * rayLength}`;

  const toWorldPoint = (clientX: number, clientY: number): Point | null => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const transformed = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { x: Number(transformed.x.toFixed(1)), y: Number(transformed.y.toFixed(1)) };
  };

  const startDrag = (target: DragTarget, event: React.PointerEvent) => {
    if (busy) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = toWorldPoint(event.clientX, event.clientY);
    if (point) setDrag({ target, point });
  };

  const handleMove = (event: React.PointerEvent) => {
    if (!drag) return;
    const point = toWorldPoint(event.clientX, event.clientY);
    if (point) setDrag({ ...drag, point });
  };

  const finishDrag = () => {
    if (!drag) return;
    const { target, point } = drag;
    setDrag(null);
    if (target.kind === "camera") {
      onMoveCamera(
        shot.number,
        target.handle === "position" ? point : shot.camera.position,
        target.handle === "lookAt" ? point : shot.camera.lookAt,
      );
    } else {
      onMoveEntity(shot.number, target.entityId, point);
    }
  };

  const plottedEntities: { entity: Entity; pos: Point }[] = script.entities
    .filter((entity) => {
      if (entity.kind === "location") return false;
      const st = facts.state[entity.id];
      if (!st?.position || st.hidden) return false;
      return entity.kind === "character" || entity.landmark;
    })
    .map((entity) => {
      const basePos = facts.state[entity.id]!.position!;
      const pos = drag?.target.kind === "entity" && drag.target.entityId === entity.id ? drag.point : basePos;
      return { entity, pos };
    });

  // Cuadrícula métrica cada 5 metros (o 2 metros en habitaciones pequeñas).
  const gridStep = Math.max(viewBounds.w, viewBounds.h) > 20 ? 5 : 2;
  const xLines: number[] = [];
  for (let x = Math.ceil(viewBounds.x / gridStep) * gridStep; x <= viewBounds.x + viewBounds.w; x += gridStep) xLines.push(x);
  const yLines: number[] = [];
  for (let y = Math.ceil(viewBounds.y / gridStep) * gridStep; y <= viewBounds.y + viewBounds.h; y += gridStep) yLines.push(y);

  const centerX = viewBounds.x + viewBounds.w / 2;
  const placedLabels: { x: number; y: number }[] = [];

  return (
    <article className="floorplan-card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <h4 style={{ fontSize: 14 }}>
          Plano {shot.number} · {shot.type}
        </h4>
        <span className="pill">
          Cámara ({camPos.x}, {camPos.y})
        </span>
      </div>

      <svg
        ref={svgRef}
        className="floorplan-svg"
        viewBox={`${viewBounds.x} ${viewBounds.y} ${viewBounds.w} ${viewBounds.h}`}
        onPointerMove={handleMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
      >
        {/* Cuadrícula métrica */}
        {xLines.map((x) => (
          <line key={`x-${x}`} x1={x} y1={viewBounds.y} x2={x} y2={viewBounds.y + viewBounds.h} stroke="#1c2438" strokeWidth={unit * 0.06} />
        ))}
        {yLines.map((y) => (
          <line key={`y-${y}`} x1={viewBounds.x} y1={y} x2={viewBounds.x + viewBounds.w} y2={y} stroke="#1c2438" strokeWidth={unit * 0.06} />
        ))}

        {/* Brújula N / S / E / O */}
        <text x={viewBounds.x + viewBounds.w / 2} y={viewBounds.y + unit * 1.4} textAnchor="middle" fill="#64748b" fontSize={unit * 1.1}>
          N
        </text>
        <text x={viewBounds.x + viewBounds.w / 2} y={viewBounds.y + viewBounds.h - unit * 0.4} textAnchor="middle" fill="#64748b" fontSize={unit * 1.1}>
          S
        </text>
        <text x={viewBounds.x + viewBounds.w - unit * 0.8} y={viewBounds.y + viewBounds.h / 2} textAnchor="end" fill="#64748b" fontSize={unit * 1.1}>
          E
        </text>
        <text x={viewBounds.x + unit * 0.8} y={viewBounds.y + viewBounds.h / 2} textAnchor="start" fill="#64748b" fontSize={unit * 1.1}>
          O
        </text>

        {/* Cono de visión de cámara */}
        {!shot.camera.overhead && (
          <>
            <path
              d={`M ${camPos.x} ${camPos.y} L ${ray(-HALF_FOV[shot.size])} L ${ray(HALF_FOV[shot.size])} Z`}
              fill="#6366f1"
              opacity={0.18}
            />
            <line
              x1={camPos.x}
              y1={camPos.y}
              x2={lookAt.x}
              y2={lookAt.y}
              stroke="#818cf8"
              strokeDasharray={`${unit * 0.4} ${unit * 0.3}`}
              strokeWidth={unit * 0.14}
            />
          </>
        )}

        {/* Personajes y objetos grandes arrastrables */}
        {plottedEntities.map(({ entity, pos }) => {
          const width = Math.max(entity.span.x, unit * 1.1);
          const height = Math.max(entity.span.y, unit * 1.1);
          const fill = entity.kind === "character" ? "#f43f5e" : entity.fixed ? "#f59e0b" : "#64748b";
          const onRight = pos.x > centerX;
          const labelX = onRight ? pos.x + width / 2 + unit * 0.5 : pos.x - width / 2 - unit * 0.5;
          let labelY = pos.y + unit * 0.4;
          while (placedLabels.some((other) => Math.abs(other.x - labelX) < unit * 8 && Math.abs(other.y - labelY) < unit * 1.7)) {
            labelY -= unit * 1.85;
          }
          placedLabels.push({ x: labelX, y: labelY });

          return (
            <g
              key={entity.id}
              className="draggable"
              onPointerDown={(e) => startDrag({ kind: "entity", entityId: entity.id }, e)}
            >
              {entity.kind === "character" ? (
                <circle cx={pos.x} cy={pos.y} r={unit * 0.72} fill={fill} stroke="#fff" strokeWidth={unit * 0.14} />
              ) : (
                <rect
                  x={pos.x - width / 2}
                  y={pos.y - height / 2}
                  width={width}
                  height={height}
                  rx={unit * 0.25}
                  fill={fill}
                  opacity={0.55}
                  stroke={fill}
                  strokeWidth={unit * 0.12}
                />
              )}
              <text
                x={labelX}
                y={labelY}
                textAnchor={onRight ? "start" : "end"}
                fill="#e2e8f0"
                fontSize={unit * 1.15}
                fontWeight={600}
                style={{ pointerEvents: "none" }}
              >
                {entity.name}
              </text>
            </g>
          );
        })}

        {/* Punto de mira (objetivo de cámara) */}
        <circle
          className="draggable"
          cx={lookAt.x}
          cy={lookAt.y}
          r={unit * 0.7}
          fill="rgba(99,102,241,0.22)"
          stroke="#818cf8"
          strokeWidth={unit * 0.22}
          onPointerDown={(e) => startDrag({ kind: "camera", handle: "lookAt" }, e)}
        />

        {/* Posición de cámara */}
        <circle
          className="draggable"
          cx={camPos.x}
          cy={camPos.y}
          r={unit * 0.85}
          fill="#6366f1"
          stroke="#fff"
          strokeWidth={unit * 0.18}
          onPointerDown={(e) => startDrag({ kind: "camera", handle: "position" }, e)}
        />
      </svg>

      <p style={{ fontSize: 12.5, color: "var(--ink-muted)" }}>
        {shot.camera.overhead
          ? "Plano cenital: cámara en picado vertical sobre el suelo."
          : facts.staging.length
            ? facts.staging.join(" · ")
            : "Sin restricciones direccionales adicionales."}
      </p>

      {facts.warnings.map((warning, index) => (
        <div
          key={index}
          className="pill bad"
          style={{ whiteSpace: "normal", borderRadius: 6, padding: "6px 8px", alignItems: "flex-start" }}
        >
          <AlertTriangle size={13} style={{ flex: "none", marginTop: 2 }} />
          <span>{warning}</span>
        </div>
      ))}
    </article>
  );
}
