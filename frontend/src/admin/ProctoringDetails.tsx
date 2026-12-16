import { useCallback, useEffect, useState } from "react";
import type { AdminActivity, AdminProctoring } from "@bfsi/validation";
import { apiUrl } from "../api";
import { minutes } from "../proctoring/Proctoring";

async function post<T>(path: string, key: string, body: object = {}): Promise<T> {
  const response = await fetch(apiUrl("/admin" + path), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.message || "The administrator service is unavailable.");
  return data;
}

const time = (at: number) => new Date(at).toLocaleString();
const kinds: Record<AdminActivity["kind"], string> = {
  away: "Left the assessment window",
  camera: "Camera interruption",
  reload: "Page reloaded or reconnected",
  fullscreen: "Left full screen",
  consent: "Camera notice accepted",
};
const causes: Record<string, string> = {
  tab_hidden: "tab switched or browser minimised",
  window_blur: "another window or app focused",
  disconnected: "camera disconnected",
  permission_revoked: "permission revoked",
  permission_denied: "permission denied",
  unavailable: "camera unavailable",
  page_reloaded: "page reloaded",
  exited_fullscreen: "exited full screen",
};

export function ProctoringDetails({ adminKey, studentId }: { adminKey: string; studentId: string }) {
  const [data, setData] = useState<AdminProctoring>();
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(() => {
    setError("");
    post<AdminProctoring>("/proctoring/" + encodeURIComponent(studentId), adminKey).then(setData, e => setError(e.message));
  }, [adminKey, studentId]);
  useEffect(load, [load]);
  async function remove() {
    try {
      const result = await post<{ events: number; proctoring: AdminProctoring }>(
        `/proctoring/${encodeURIComponent(studentId)}/delete`, adminKey, { confirm });
      setData(result.proctoring);
      setNotice(`Deleted ${result.events} activity ${result.events === 1 ? "record" : "records"}.`);
      setDeleting(false);
      setConfirm("");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Deletion failed.");
    }
  }
  return (
    <section className="proctoring-details stage4-no-print" aria-labelledby="proctoring-details">
      <h2 id="proctoring-details">Proctoring Details</h2>
      {!data ? <p role={error ? "alert" : undefined}>{error || "Loading proctoring records…"}</p> : (
        <>
          <p className="hint">
            Private to administrators. Activity records do not affect competency scores or classification.
            The camera is a live preview on the student's own device and is not recorded.
            Activity logs are kept for {data.retention.logDays} days.
          </p>
          <table className="admin-table">
            <thead><tr><th>Stage</th><th>Tab switches</th><th>Window blur</th><th>Full-screen exits</th><th>Time outside window</th><th>Camera interruptions</th><th>Camera off</th><th>Camera notice</th></tr></thead>
            <tbody>
              {data.stages.map(s => (
                <tr key={s.stage}>
                  <td>Stage {s.stage}</td>
                  <td>{s.counts.tabSwitches}</td>
                  <td>{s.counts.windowBlurs}</td>
                  <td>{s.counts.fullscreenExits}</td>
                  <td>{minutes(s.counts.awayMs)}</td>
                  <td>{s.counts.cameraInterruptions}</td>
                  <td>{minutes(s.cameraOffMs)}</td>
                  <td>{s.consentAt ? `Accepted ${time(s.consentAt)}` : "Not accepted"}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>Total</th><td>{data.totals.tabSwitches}</td><td>{data.totals.windowBlurs}</td><td>{data.totals.fullscreenExits}</td><td>{minutes(data.totals.awayMs)}</td>
                <td>{data.totals.cameraInterruptions}</td><td>{minutes(data.totals.cameraOffMs)}</td><td />
              </tr>
            </tfoot>
          </table>
          <h3>Activity history</h3>
          {data.activity.length === 0 ? <p>No proctoring activity recorded.</p> : (
            <table className="admin-table">
              <thead><tr><th>Time</th><th>Stage</th><th>Event</th><th>Duration</th><th>Detail</th></tr></thead>
              <tbody>{data.activity.map((a, i) => (
                <tr key={i}>
                  <td>{time(a.at)}</td><td>{a.stage}</td><td>{kinds[a.kind]}</td>
                  <td>{a.open ? "Not ended" : a.durationMs === null ? "—" : minutes(a.durationMs)}</td>
                  <td>{a.cause ? causes[a.cause] ?? a.cause : "—"}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
          {data.activityTruncated && <p className="hint">Showing the first 1,000 entries.</p>}
          {data.deletions.length > 0 && (
            <p className="hint">Activity logs deleted: {data.deletions.map(d => `${time(d.at)} (${d.events} records)`).join("; ")}</p>
          )}
          {notice && <p role="status">{notice}</p>}
          {!deleting ? (
            <button type="button" className="return-link" onClick={() => { setDeleting(true); setNotice(""); }}>Delete activity logs…</button>
          ) : (
            <form className="proctoring-delete" onSubmit={e => { e.preventDefault(); void remove(); }}>
              <label className="admin-field">Type DELETE to permanently delete this student's activity logs. This cannot be undone.
                <input value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="off" />
              </label>
              <button className="dark-btn small" disabled={confirm !== "DELETE"}>Delete permanently</button>{" "}
              <button type="button" className="return-link" onClick={() => setDeleting(false)}>Cancel</button>
            </form>
          )}
        </>
      )}
    </section>
  );
}
