import { useEffect, useState } from "react";
import type { StudentRetryView } from "@bfsi/validation";
import { requestRetry, retryRequests } from "../api";

const reasons = [
  ["browser_closed", "The assessment closed accidentally"],
  ["internet", "Internet connection problem"],
  ["camera", "Camera failure"],
  ["technical", "Technical error"],
  ["other", "Other"],
] as const;
const statusText: Record<StudentRetryView["status"], string> = {
  pending: "Your request is waiting for an administrator's decision.",
  approved: "Approved. Open the stage again to restart it; you will not need a new code.",
  rejected: "Your request was not approved. Contact the assessment team if you need help.",
  used: "Your approved retry has been used.",
};

/** The approved, unused retry for a stage, if any (used to start a retry without a new code). */
export function useApprovedRetry(stage: 2 | 3 | 4) {
  const [approved, setApproved] = useState(false);
  useEffect(() => {
    let live = true;
    retryRequests().then(list => { if (live) setApproved(list.some(r => r.stage === stage && r.status === "approved")); }).catch(() => {});
    return () => { live = false; };
  }, [stage]);
  return approved;
}

/** "Request another attempt" for a stage interrupted by a technical problem. An administrator decides. */
export function RetryRequest({ stage }: { stage: 2 | 3 | 4 }) {
  const [open, setOpen] = useState(false);
  const [existing, setExisting] = useState<StudentRetryView>();
  const [form, setForm] = useState({ reason: "", approximateTime: "", details: "" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    retryRequests().then(list => setExisting(list.find(r => r.stage === stage))).catch(() => {});
  }, [stage]);
  if (existing && existing.status !== "rejected" && existing.status !== "used")
    return <p className="retry-status" role="status"><strong>Retry request for Stage {stage}.</strong> {statusText[existing.status]}</p>;
  return (
    <section className="retry-request" aria-label={`Request another attempt at Stage ${stage}`}>
      {!open ? (
        <button type="button" className="back-to-home" onClick={() => setOpen(true)}>
          Interrupted by a technical problem? Request another attempt
        </button>
      ) : (
        <form onSubmit={async event => {
          event.preventDefault();
          setBusy(true);
          setMessage("");
          try {
            setExisting(await requestRetry({ stage, ...form }));
          } catch (e) {
            setMessage(e instanceof Error ? e.message : "Could not send the request.");
          } finally {
            setBusy(false);
          }
        }}>
          <h2>Request another attempt at Stage {stage}</h2>
          <p>An administrator reviews every request. If it is approved, your earlier attempt is kept for the record and you restart this stage only.</p>
          <label>What happened?
            <select required value={form.reason} onChange={e => setForm(f => ({ ...f, reason: e.target.value }))}>
              <option value="">Choose a reason</option>
              {reasons.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </select>
          </label>
          <label>Approximately when? <small>(optional)</small>
            <input value={form.approximateTime} maxLength={60} placeholder="For example, 11:40 am"
              onChange={e => setForm(f => ({ ...f, approximateTime: e.target.value }))} />
          </label>
          <label>Technical details <small>(optional)</small>
            <textarea value={form.details} maxLength={1000} rows={3} placeholder="Error message, device or browser"
              onChange={e => setForm(f => ({ ...f, details: e.target.value }))} />
          </label>
          {message && <p role="alert" className="error">{message}</p>}
          <div className="submission-actions">
            <button className="dark-btn" disabled={busy || !form.reason}>{busy ? "Sending…" : "Send request"}</button>
            <button type="button" className="back-to-home" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </form>
      )}
    </section>
  );
}
