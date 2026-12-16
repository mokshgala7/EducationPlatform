import { useEffect, useRef } from "react";
import { proctoringNotice } from "@bfsi/validation";
import type { Proctor } from "./useProctoring";
import "./proctoring.css";

function Preview({ stream, label }: { stream: MediaStream | null; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  return <video ref={ref} muted autoPlay playsInline aria-label={label} />;
}

export const minutes = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};

/** Camera notice, agreement and camera check, shown in a stage's instructions before it starts. */
export function ProctoringConsent({ proctor }: { proctor: Proctor }) {
  const agreed = useRef<HTMLInputElement>(null);
  if (!proctor.enabled) return proctor.loading ? <p className="exam-note">{proctor.statusError || "Checking camera requirements…"}</p> : null;
  const live = proctor.camera === "live";
  return (
    <section className="proctoring-consent" aria-labelledby={`proctoring-${proctor.stage}`}>
      <h2 id={`proctoring-${proctor.stage}`}>Camera and activity monitoring</h2>
      <ul className="rules">
        {proctoringNotice.map(line => <li key={line}>{line}</li>)}
        <li>Activity logs are kept for {proctor.policy!.logRetentionDays} days and then deleted.</li>
      </ul>
      <div className="proctoring-check">
        <div className="proctoring-preview">
          <Preview stream={proctor.stream} label="Your camera preview" />
          {!live && <span>Camera off</span>}
        </div>
        <div>
          {!proctor.consent || !live ? (
            <form onSubmit={event => {
              event.preventDefault();
              if (agreed.current?.checked || proctor.consent) void (proctor.consent ? proctor.enableCamera() : proctor.giveConsent());
            }}>
              {!proctor.consent && (
                <label className="check">
                  <input ref={agreed} type="checkbox" required />
                  I have read this notice and agree to camera monitoring for Stage {proctor.stage}.
                </label>
              )}
              <button className="dark-btn" disabled={proctor.consentBusy || proctor.camera === "requesting"}>
                {proctor.camera === "requesting" ? "Waiting for camera…" : proctor.consent ? "Turn on camera" : "Agree and turn on camera"}
              </button>
            </form>
          ) : (
            <p role="status">Camera connected. Keep it on until you submit this stage.</p>
          )}
          {(proctor.cameraMessage || proctor.consentError) && <p role="alert">{proctor.consentError || proctor.cameraMessage}</p>}
        </div>
      </div>
    </section>
  );
}

/** Running totals for Stages 2, 3 and 4 together, visible to the student throughout every stage. */
function ActivityCounts({ proctor }: { proctor: Proctor }) {
  const t = proctor.totals;
  // Short visible labels keep the header compact; the full names are in the tooltip and for screen readers.
  const items: [string, string, number][] = [
    ["Tab switches", "Tab switches", t.tabSwitches],
    ["Blur", "Window blur (another window or app focused)", t.windowBlurs],
    ["Full-screen exits", "Full-screen exits", t.fullscreenExits],
    ["Camera", "Camera interruptions", t.cameraInterruptions],
  ];
  return (
    <dl className="proctoring-counts" aria-label="Activity logged in Stages 2, 3 and 4" title="Logged across Stages 2, 3 and 4">
      {items.map(([label, full, value]) => (
        <div key={label} className={value > 0 ? "flagged" : undefined} title={full}>
          <dt><span aria-hidden="true">{label}</span><span className="sr-only">{full}</span></dt><dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Small live camera preview and status during a stage, plus the warning after leaving the window. */
export function ProctoringMonitor({ proctor, placement = "header" }: { proctor: Proctor; placement?: "header" | "float" }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (proctor.warning && !d.open) d.showModal();
    if (!proctor.warning && d.open) d.close();
  }, [proctor.warning]);
  const copyNotice = proctor.copyNotice
    ? <p className="copy-blocked-notice" role="status">{proctor.copyNotice}</p> : null;
  if (!proctor.enabled) return copyNotice;
  const live = proctor.camera === "live";
  const message = !proctor.consent ? "Camera notice not accepted"
    : proctor.camera === "requesting" ? "Connecting camera…"
    : live ? "Camera on" : "Camera off";
  return (
    <>
      {copyNotice}
      <aside className={`proctoring-monitor ${placement}` + (live ? " live" : " attention")} aria-label="Camera monitoring">
        <Preview stream={proctor.stream} label="Camera preview" />
        <div className="proctoring-state" role="status">
          <span className="proctoring-dot" aria-hidden="true" />
          <span>{message}</span>
          {(!proctor.consent || (proctor.camera !== "live" && proctor.camera !== "requesting")) && (
            <button type="button" onClick={() => void (proctor.consent ? proctor.enableCamera() : proctor.giveConsent())}>
              {proctor.consent ? "Reconnect camera" : "Agree and turn on camera"}
            </button>
          )}
          {proctor.camera !== "live" && proctor.cameraMessage && <small className="proctoring-help" role="alert">{proctor.cameraMessage}</small>}
          {proctor.fullscreenSupported && !proctor.fullscreen && proctor.attemptActive && (
            <button type="button" onClick={proctor.enterFullscreen}>Enter full screen</button>
          )}
          <ActivityCounts proctor={proctor} />
        </div>
      </aside>
      <dialog ref={dialog} className="exam-modal proctoring-warning" aria-label="You left the assessment" onCancel={() => proctor.dismissWarning()}>
        {proctor.warning?.kind === "fullscreen" && (
          <div>
            <header><h2>You left full screen</h2></header>
            <p>
              This was full-screen exit number {proctor.warning.count} in Stage {proctor.stage}.
              Leaving full screen is logged for review. It does not change your scores, and the timer kept running.
            </p>
            <button className="dark-btn" autoFocus onClick={() => { proctor.enterFullscreen(); proctor.dismissWarning(); }}>Return to full screen</button>
          </div>
        )}
        {proctor.warning?.kind === "away" && (
          <div>
            <header><h2>You left the assessment window</h2></header>
            <p>
              You were away for {minutes(proctor.warning.durationMs)}. This was time away number {proctor.warning.count} in Stage {proctor.stage}.
              Leaving the window is logged for review. It does not change your scores, and the timer kept running.
            </p>
            <p>Stay in this tab until you submit.</p>
            <button className="dark-btn" autoFocus onClick={() => proctor.dismissWarning()}>Return to the assessment</button>
          </div>
        )}
      </dialog>
    </>
  );
}
