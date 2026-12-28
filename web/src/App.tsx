import { FileUp, Film } from "lucide-react";
import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import { apiRequest, fetchProject } from "./api";
import { CompareView } from "./components/CompareView";
import { ContinuityView } from "./components/ContinuityView";
import { ExportPdfModal, PrintableStoryboard, type PdfExportOptions } from "./components/ExportPdfModal";
import { JobBanner } from "./components/JobBanner";
import { SettingsView } from "./components/SettingsView";
import { SheetsView } from "./components/SheetsView";
import { ShotModal } from "./components/ShotModal";
import { StoryboardView } from "./components/StoryboardView";
import { TopBar } from "./components/TopBar";
import type { Annotation, ApiPayload, Point, TabId } from "./types";

const VALID_TABS: TabId[] = ["storyboard", "fichas", "continuidad", "comparar", "ajustes"];

function tabFromHash(): TabId {
  const value = window.location.hash.slice(1) as TabId;
  return VALID_TABS.includes(value) ? value : "storyboard";
}

export function App() {
  const [data, setData] = useState<ApiPayload | null>(null);
  const [tab, setTab] = useState<TabId>(tabFromHash);
  const [openShot, setOpenShot] = useState<number | null>(null);
  const [showExport, setShowExport] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);
  const [pdfOptions, setPdfOptions] = useState<PdfExportOptions>({
    perPage: 2,
    includeCover: true,
    includeCamera: true,
    includeCost: true,
  });

  const refresh = useCallback(async () => {
    try {
      const next = await fetchProject();
      setData(next);
    } catch (error) {
      setClientError((error as Error).message);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    const onHashChange = () => setTab(tabFromHash());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const busy = Boolean(data?.job && !data.job.done);

  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(refresh, 1500);
    return () => clearInterval(timer);
  }, [busy, refresh]);

  const navigate = (nextTab: TabId) => {
    window.location.hash = nextTab;
    setTab(nextTab);
  };

  const runAction = async (path: string, body?: unknown, method: "POST" | "PATCH" = "POST") => {
    setClientError(null);
    try {
      await apiRequest(path, body, method);
      await refresh();
    } catch (error) {
      setClientError((error as Error).message);
    }
  };

  const handleUploadPdf = async (file: File) => {
    const form = new FormData();
    form.set("pdf", file);
    await runAction("ingest", form);
    navigate("fichas");
  };

  if (!data) {
    return (
      <div className="empty-state">
        <div className="spinner" />
      </div>
    );
  }

  const project = data.project;

  const handleEmptyUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleUploadPdf(file);
  };

  return (
    <>
      <div className="screen-only">
        <TopBar
          data={data}
          tab={tab}
          busy={busy}
          onTab={navigate}
          onEngineChange={(id) => runAction("engine", { id })}
          onOpenProject={(id) => {
            setOpenShot(null);
            runAction("projects/open", { id });
          }}
          onUploadPdf={handleUploadPdf}
          onOpenExport={() => setShowExport(true)}
        />

        <JobBanner
          job={data.job}
          clientError={clientError}
          onClearClientError={() => setClientError(null)}
          onCancel={() => runAction("job/cancel")}
        />

        <main className="main">
          {!project && tab !== "ajustes" ? (
            <div className="empty-state">
              <div className="empty-card">
                <div className="brand-mark" style={{ width: 44, height: 44, fontSize: 18 }}>
                  <Film size={22} />
                </div>
                <h2>De guion técnico a storyboard con continuidad</h2>
                <p style={{ color: "var(--ink-muted)", fontSize: 14 }}>
                  Sube un guion en PDF con texto. Mini Pryxon extrae reparto, localizaciones y atrezzo, construye el
                  libro de continuidad y la planta 2D, y verifica cada fotograma antes de aprobarlo.
                </p>
                <label className="btn btn-primary" style={{ height: 40, padding: "0 18px" }}>
                  <FileUp size={15} /> Elegir guion PDF
                  <input type="file" accept="application/pdf" hidden disabled={busy} onChange={handleEmptyUpload} />
                </label>
              </div>
            </div>
          ) : tab === "ajustes" ? (
            <SettingsView
              data={data}
              busy={busy}
              onChangeEngine={(id) => runAction("engine", { id })}
              onChangeSetting={(role, value) => runAction("settings", { role, value })}
              onCrossFamily={() => runAction("settings/cross-family")}
              onOpenProject={(id) => {
                setOpenShot(null);
                runAction("projects/open", { id });
              }}
              onDuplicateProject={() => runAction("projects/duplicate")}
            />
          ) : tab === "fichas" ? (
            <SheetsView
              data={data}
              busy={busy}
              onGenerateRefs={(ids, fresh) => runAction("refs", { ids, fresh })}
              onApproveRefs={() => runAction("refs/approve")}
              onSaveDescription={(entityId, description) => runAction(`entities/${entityId}`, { description }, "PATCH")}
            />
          ) : tab === "continuidad" ? (
            <ContinuityView
              data={data}
              busy={busy}
              onSaveState={(shotNumber, entityId, state) =>
                runAction(`shots/${shotNumber}/state/${entityId}`, { state }, "PATCH")
              }
              onMoveCamera={(shotNumber: number, position: Point, lookAt: Point) =>
                runAction(`shots/${shotNumber}/camera`, { position, lookAt }, "PATCH")
              }
              onMoveEntity={(shotNumber: number, entityId: string, position: Point) =>
                runAction(`shots/${shotNumber}/entity/${entityId}`, { position }, "PATCH")
              }
              onApplyRepair={(index) => runAction(`repairs/${index}/apply`)}
              onDismissRepair={(index) => runAction(`repairs/${index}/dismiss`)}
            />
          ) : tab === "comparar" ? (
            <CompareView
              data={data}
              busy={busy}
              onGenerateBaseline={() => runAction("shots", { mode: "basic" })}
            />
          ) : (
            <StoryboardView
              data={data}
              busy={busy}
              onOpenShot={setOpenShot}
              onGenerateStoryboard={() => runAction("shots", { mode: "full" })}
              onRefreshStale={() => runAction("shots/refresh")}
              onMatchRaccord={() => runAction("shots/match")}
              onOpenExport={() => setShowExport(true)}
              onGoTab={navigate}
            />
          )}
        </main>

        {project && openShot !== null && (
          <ShotModal
            data={data}
            shotNumber={openShot}
            busy={busy}
            onClose={() => setOpenShot(null)}
            onSelectTake={(shotNumber, take) => runAction(`shots/${shotNumber}/select`, { take })}
            onRedirect={(shotNumber, note, annotations: Annotation[]) =>
              runAction(`shots/${shotNumber}`, { note, annotations })
            }
            onRegenerate={(shotNumber) => runAction(`shots/${shotNumber}`, {})}
            onAcceptStale={(shotNumber) => runAction(`shots/${shotNumber}/accept`)}
            onToggleVerdict={(shotNumber, verdictId) =>
              runAction(`shots/${shotNumber}/verdicts/${encodeURIComponent(verdictId)}/toggle`)
            }
            onGenerateVideo={(shotNumber, options) => runAction(`shots/${shotNumber}/video`, options)}
            onSelectVideo={(shotNumber, videoId) => runAction(`shots/${shotNumber}/video/select`, { videoId })}
          />
        )}

        {project && showExport && (
          <ExportPdfModal
            data={data}
            options={pdfOptions}
            onChangeOptions={setPdfOptions}
            onClose={() => setShowExport(false)}
          />
        )}
      </div>

      <PrintableStoryboard data={data} options={pdfOptions} />
    </>
  );
}
