import { Fragment, useCallback, useEffect, useState } from "react";
import { genders, statusOptions, type AccessCodeView, type AdminStudentRecord } from "@bfsi/validation";
import { apiUrl, testerKey, testerStorageKey } from "../api";
import { adminRequest } from "./Admin";

const when = (ms: number | null | undefined) => ms ? new Date(ms).toLocaleString() : "—";
const label = (options: readonly (readonly [string, string])[], value: string) => options.find(o => o[0] === value)?.[1] ?? value;

function useLoad<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const reload = useCallback(() => {
    setError("");
    load().then(setData, e => setError(e instanceof Error ? e.message : "Could not load data."));
  }, [load]);
  useEffect(reload, [reload]);
  return { data, setData, error, setError, reload };
}

/** Generate, view and revoke Stage 2 and Stage 3 access codes. */
export function AccessCodes({ adminKey }: { adminKey: string }) {
  const load = useCallback(() => adminRequest<AccessCodeView[]>("/codes", adminKey), [adminKey]);
  const { data, setData, error, setError, reload } = useLoad(load);
  const [stage, setStage] = useState<2 | 3>(2);
  const [setId, setSetId] = useState<"A" | "B" | "C">("A");
  const [filter, setFilter] = useState<"active" | "expired" | "revoked" | "all">("active");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string>();
  async function act(path: string, body: object = {}) {
    setBusy(true);
    try {
      setData(await adminRequest<AccessCodeView[]>(path, adminKey, body));
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed.");
    } finally {
      setBusy(false);
    }
  }
  const rows = (data ?? []).filter(c => filter === "all" || c.status === filter);
  return (
    <>
      <h1>Access codes</h1>
      <p>Each code opens one stage with one question set for two hours. It can be shared, but each device and each student can start only one attempt with it. Students who start before expiry finish their normal time.</p>
      <form className="code-generator" onSubmit={e => { e.preventDefault(); void act("/codes/generate", { stage, setId }); }}>
        <label>Stage
          <select value={stage} onChange={e => setStage(Number(e.target.value) as 2 | 3)}>
            <option value={2}>Stage 2 · Aptitude</option>
            <option value={3}>Stage 3 · Applied learning</option>
          </select>
        </label>
        <label>Question set
          <select value={setId} onChange={e => setSetId(e.target.value as "A" | "B" | "C")}>
            {(["A", "B", "C"] as const).map(s => <option key={s} value={s}>Set {s}</option>)}
          </select>
        </label>
        <button className="dark-btn" disabled={busy}>Generate code</button>
        <button type="button" className="back-to-home" disabled={busy} onClick={reload}>Refresh</button>
      </form>
      {error && <p role="alert">{error}</p>}
      <div className="code-filter" role="group" aria-label="Show codes">
        {(["active", "expired", "revoked", "all"] as const).map(f => (
          <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {f[0].toUpperCase() + f.slice(1)} · {f === "all" ? data?.length ?? 0 : data?.filter(c => c.status === f).length ?? 0}
          </button>
        ))}
      </div>
      {!data ? <p>Loading…</p> : rows.length === 0 ? <p>No {filter === "all" ? "" : filter + " "}codes.</p> : (
        <table className="admin-table codes-table">
          <thead><tr><th>Code</th><th>Stage · Set</th><th>Generated</th><th>Expires</th><th>Status</th><th>Uses</th><th /></tr></thead>
          <tbody>{rows.map(c => (
            <Fragment key={c.code}>
              <tr>
                <td><strong className="access-code-value">{c.code}</strong></td>
                <td>Stage {c.stage} · Set {c.setId}</td>
                <td>{when(c.createdAt)}</td>
                <td>{when(c.expiresAt)}</td>
                <td>{c.status === "revoked" ? `Revoked ${when(c.revokedAt)}` : c.status === "expired" ? "Expired" : "Active"}</td>
                <td>
                  <button type="button" className="return-link" aria-expanded={open === c.code} onClick={() => setOpen(open === c.code ? undefined : c.code)}>
                    {c.uses} {c.uses === 1 ? "attempt" : "attempts"}
                  </button>
                </td>
                <td>{c.status === "active" && (
                  <button type="button" className="back-to-home" disabled={busy}
                    onClick={() => { if (confirm(`Revoke ${c.code}? Students cannot start new attempts with it.`)) void act(`/codes/${c.code}/revoke`); }}>
                    Revoke
                  </button>
                )}</td>
              </tr>
              {open === c.code && (
                <tr className="code-uses">
                  <td colSpan={7}>
                    {c.attempts.length === 0 ? "No attempts yet." : (
                      <ul>{c.attempts.map(a => <li key={a.attemptId}>{a.fullName} · {a.rollNumber} · started {when(a.startedAt)}</li>)}</ul>
                    )}
                  </td>
                </tr>
              )}
            </Fragment>
          ))}</tbody>
        </table>
      )}
    </>
  );
}

/** Registration details and per-stage progress for one student. */
export function StudentRecordSection({ adminKey, studentId }: { adminKey: string; studentId: string }) {
  const load = useCallback(() => adminRequest<AdminStudentRecord>("/students/" + encodeURIComponent(studentId), adminKey), [adminKey, studentId]);
  const { data: r, error } = useLoad(load);
  if (!r) return error ? <p role="alert">{error}</p> : <p>Loading student record…</p>;
  const g = r.registration;
  return (
    <section className="student-record" aria-labelledby="student-record">
      <h1 id="student-record">{r.fullName}</h1>
      <p>Student ID {r.studentId} · Roll number {r.rollNumber} · Registered {when(r.registeredAt)}</p>
      {g ? (
        <dl className="record-grid">
          <div><dt>Date of birth</dt><dd>{g.dateOfBirth} (age {g.age ?? "—"})</dd></div>
          <div><dt>Gender</dt><dd>{label(genders, g.gender)}</dd></div>
          <div><dt>Email</dt><dd>{g.email}</dd></div>
          <div><dt>Mobile</dt><dd>{g.mobile}</dd></div>
          <div><dt>City / State</dt><dd>{g.city}, {g.state}</dd></div>
          <div><dt>College / University</dt><dd>{g.institution}</dd></div>
          <div><dt>Degree</dt><dd>{g.degree} · {g.specialisation}</dd></div>
          <div><dt>Graduation year</dt><dd>{g.graduationYear ?? "—"}</dd></div>
          <div><dt>Current status</dt><dd>{label(statusOptions, g.currentStatus)}</dd></div>
          <div><dt>Class 10 / 12</dt><dd>{r.academic.class10 ?? "—"}% / {r.academic.class12 ?? "—"}%</dd></div>
        </dl>
      ) : <p>Registered before the extended registration form; only the original details are available.</p>}
      <h2>Assessment progress</h2>
      <table className="admin-table">
        <thead><tr><th>Stage</th><th>Set</th><th>Code</th><th>Started</th><th>Submitted</th><th>Answered</th><th>Unanswered</th><th>Notes</th></tr></thead>
        <tbody>
          <tr><td>Stage 2</td>{r.stage2 ? <>
            <td>{r.stage2.setId}</td><td>{r.stage2.accessCode ?? "—"}</td><td>{when(r.stage2.startedAt)}</td><td>{when(r.stage2.submittedAt)}</td>
            <td>{r.stage2.answered}</td><td>{r.stage2.unanswered}</td><td>{r.stage2.testing ? "Testing mode" : ""}</td>
          </> : <td colSpan={7}>Not started</td>}</tr>
          <tr><td>Stage 3</td>{r.stage3 ? <>
            <td>{r.stage3.setId}</td><td>{r.stage3.accessCode ?? "—"}</td><td>{when(r.stage3.startedAt)}</td><td>{when(r.stage3.submittedAt)}</td>
            <td>{r.stage3.answered}</td><td>{r.stage3.unanswered}</td>
            <td>{r.stage3.evaluation === "evaluated" ? `Evaluated by ${r.stage3.evaluator ?? "—"} ${when(r.stage3.evaluatedAt)}`
              : r.stage3.evaluation === "pending" ? "Awaiting evaluation" : "In progress"}{r.stage3.testing ? " · Testing mode" : ""}</td>
          </> : <td colSpan={7}>Not started</td>}</tr>
          <tr><td>Stage 4</td>{r.stage4 ? <>
            <td>—</td><td>—</td><td>{when(r.stage4.startedAt)}</td><td>{when(r.stage4.submittedAt)}</td>
            <td>{r.stage4.answered}</td><td>{r.stage4.unanswered}</td><td>{r.stage4.bankVersion}</td>
          </> : <td colSpan={7}>Not started</td>}</tr>
        </tbody>
      </table>
    </section>
  );
}

/** Downloads the pseudonymised pilot-analysis export as a JSON file. */
export function PilotExport({ adminKey }: { adminKey: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function download() {
    setBusy(true);
    setMessage("");
    try {
      const data = await adminRequest<{ summary: { students: number } }>("/export", adminKey);
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `bfsi-pilot-export-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      setMessage(`Export downloaded · ${data.summary.students} students.`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "The export failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <h1>Pilot export</h1>
      <p>Downloads pseudonymised data for independent pilot analysis. Names, roll numbers, contact details, dates of birth and written answers are excluded; each student appears under a one-way pseudonym.</p>
      <ul className="rules">
        <li>Completion rates, time per stage and Stage 4 time per question</li>
        <li>Unanswered rates, Stage 2 item difficulty and differences between Sets A, B and C</li>
        <li>Stage 3 levels by evaluator key and revision counts</li>
        <li>Parameter, category and combined score distributions; classification and boundary counts; response confidence</li>
        <li>Internal consistency (Cronbach's alpha) for each personality trait</li>
      </ul>
      <p>These are descriptive data only. They do not validate the assessment, and no weights are changed from them.</p>
      <button className="dark-btn" disabled={busy} onClick={() => void download()}>{busy ? "Preparing…" : "Download export (JSON)"}</button>
      {message && <p role="status">{message}</p>}
    </>
  );
}

/** Turns the temporary testing aids on for this browser tab only. */
export function TesterTools({ adminKey }: { adminKey: string }) {
  const [on, setOn] = useState(() => !!testerKey());
  const [server, setServer] = useState<{ testingMode: boolean; tester: boolean }>();
  const check = useCallback(() => {
    const key = testerKey();
    fetch(apiUrl("/prototype/settings"), { headers: key ? { "Tester-Key": key } : {} })
      .then(r => r.json()).then(setServer, () => setServer(undefined));
  }, []);
  useEffect(check, [check, on]);
  return (
    <>
      <h1>Tester tools</h1>
      <p>Correct answers, expected Stage 3 answers and the autofill buttons are temporary testing aids. They appear only when the server's testing mode is on and this tab has a tester key. Ordinary students never see them.</p>
      <p>Server testing mode: <strong>{server ? server.testingMode ? "On" : "Off" : "Checking…"}</strong>
        {server && !server.testingMode && " · set TESTING_MODE=true on the server to allow testers."}</p>
      <p>This tab: <strong>{on && server?.tester ? "Tester tools on" : on ? "Key stored, not accepted by the server" : "Tester tools off"}</strong></p>
      {on ? (
        <button type="button" className="back-to-home" onClick={() => { sessionStorage.removeItem(testerStorageKey); setOn(false); }}>Turn off in this tab</button>
      ) : (
        <button type="button" className="dark-btn" onClick={() => { sessionStorage.setItem(testerStorageKey, adminKey); setOn(true); }}>Turn on in this tab</button>
      )}
      <p className="hint">The key is kept in this tab's session storage until the tab closes. Open the assessment from this tab (for example <a href="/">the registration page</a>) to test with answers and autofill.</p>
    </>
  );
}
