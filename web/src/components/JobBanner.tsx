import { AlertTriangle, ChevronDown, ChevronUp, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { JobState } from "../types";

interface JobBannerProps {
  job: JobState | null;
  clientError: string | null;
  onClearClientError: () => void;
  onCancel: () => void;
}

export function JobBanner({ job, clientError, onClearClientError, onCancel }: JobBannerProps) {
  const [expanded, setExpanded] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const running = Boolean(job && !job.done);

  useEffect(() => {
    if (!running || !job?.startedAt) return;
    const update = () => setElapsed(Math.max(0, Math.round((Date.now() - job.startedAt!) / 1000)));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [running, job?.startedAt]);

  if (clientError) {
    return (
      <div className="job-banner error screen-only" role="alert">
        <div className="job-row">
          <AlertTriangle size={15} color="#fda4af" />
          <span style={{ flex: 1 }}>{clientError}</span>
          <button className="btn btn-sm btn-ghost" onClick={onClearClientError}>
            Cerrar
          </button>
        </div>
      </div>
    );
  }

  if (!job || (job.done && !job.error)) return null;

  return (
    <div className={`job-banner screen-only ${job.error ? "error" : ""}`} role="status">
      <div className="job-row">
        {running ? <div className="spinner" /> : <AlertTriangle size={15} color="#fda4af" />}
        <strong>{job.title}</strong>
        <span style={{ color: "var(--ink-muted)", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {job.error ? job.error : job.log.at(-1) ?? "Iniciando…"}
        </span>
        {running && <span className="pill">{elapsed} s</span>}
        {job.log.length > 0 && (
          <button className="btn btn-sm btn-ghost" onClick={() => setExpanded((v) => !v)}>
            {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            Registro ({job.log.length})
          </button>
        )}
        {running && (
          <button className="btn btn-sm btn-danger" disabled={job.cancelled} onClick={onCancel}>
            <XCircle size={13} />
            {job.cancelled ? "Cancelando…" : "Cancelar"}
          </button>
        )}
      </div>

      {expanded && job.log.length > 0 && (
        <div className="job-log">
          {job.log.map((line, index) => (
            <div key={index}>
              [{String(index + 1).padStart(2, "0")}] {line}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
