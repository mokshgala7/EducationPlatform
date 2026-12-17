import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  bestClasses, evaluationLevels, sanitizeAnswerHtml, statusLabels,
  type EvaluationAttemptView, type EvaluationQueueItem, type FinalReport,
  type AiMarkingState, type LevelEvaluationLine, type ParameterResult,
} from "@bfsi/validation";
import { apiUrl } from "../api";
import "../assessment/exam.css";
import "./admin.css";

/** Calls the administrator API with the signed-in administrator's session token. */
export async function adminRequest<T>(path: string, key: string, body: object = {}): Promise<T> {
  const response = await fetch(apiUrl("/admin" + path), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const data = await response.json().catch(() => null);
  if (response.status === 401) window.dispatchEvent(new Event("bfsi-admin-signed-out"));
  if (!response.ok || !data) throw new Error(data?.message || "The administrator service is unavailable.");
  return data;
}

export function useAdminData<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const reload = useCallback(() => {
    setError("");
    load().then(setData, e => setError(e instanceof Error ? e.message : "Could not load data."));
  }, [load]);
  useEffect(reload, [reload]);
  return { data, error, reload, setData };
}

export function Loading({ error, children }: { error: string; children?: ReactNode }) {
  return error ? <p role="alert">{error}</p> : <p>{children ?? "Loading…"}</p>;
}

const score = (value: { display: string } | null | undefined) => value ? value.display : "Not scored";

function ParameterRow({ p }: { p: ParameterResult }) {
  const part = (stage: string) => {
    const c = p.components.find(x => x.stage === stage);
    return c ? `${c.score ? c.score.display : "—"} (${c.weight}%)` : "—";
  };
  return (
    <tr>
      <td>{p.id} · {p.name}</td>
      <td><strong>{score(p.score)}</strong></td>
      <td>{part("S2")}</td>
      <td>{part("S3")}</td>
      <td>{part("S4")}</td>
    </tr>
  );
}

/** The complete final report (Revision 3 scoring engine output) for the admin portal. */
export function FullReport({ report: r }: { report: FinalReport }) {
  return (
    <>
      {(
        <article className="report final-report">
          <p className="eyebrow">Final competency report · {r.configVersion}</p>
          <h1>{r.student.fullName}</h1>
          <p>{r.student.rollNumber}{r.student.college && <><br />{r.student.college}</>}<br />Generated {new Date(r.generatedAt).toLocaleString()}</p>
          <section className="classification" aria-label="Quadrant and classification">
            <h2>Quadrant: {statusLabels[r.classification.status]}</h2>
            <p><strong>Classification</strong> {bestClasses(r.categories) ? `${bestClasses(r.categories)!.names.join(" / ")} (${bestClasses(r.categories)!.score} / 10)` : "—"}</p>
            {r.classification.reasons.map(reason => <p key={reason}>{reason}</p>)}
            {r.classification.boundary && <>
              <p><span className="badge">Near a boundary</span> One or two answers could change this result.</p>
              <ul>{r.classification.boundaryReasons.map(x => <li key={x}>{x}</li>)}</ul>
            </>}
            <p><strong>Combined score</strong> {r.combined ? `${r.combined.display} / 50 · ${r.percentage!.display}%` : "Not available"}</p>
            <p className="disclaimer">{r.disclaimer}</p>
          </section>
          <h2>Classification · 5 professional classes (out of 10)</h2>
          <table className="admin-table">
            <thead><tr><th>Class</th><th>Score</th><th>Parameters and weights</th></tr></thead>
            <tbody>{r.categories.map(c => (
              <tr key={c.name}><td>{c.name}</td><td><strong>{score(c.score)}</strong></td>
                <td>{Object.entries(c.weights).map(([p, w]) => `${p} ${w}%`).join(" · ")}</td></tr>
            ))}</tbody>
          </table>
          {r.strongestTendencies.length > 0 && <p><strong>Strongest professional tendencies</strong> {r.strongestTendencies.join(", ")}</p>}
          <h2>Competency parameters (out of 10)</h2>
          <table className="admin-table">
            <thead><tr><th>Parameter</th><th>Score</th><th>Stage 2</th><th>Stage 3</th><th>Stage 4</th></tr></thead>
            <tbody>{r.parameters.map(p => <ParameterRow key={p.id} p={p} />)}</tbody>
          </table>
          <h2>Overall personality (reported separately)</h2>
          <table className="admin-table"><tbody><ParameterRow p={r.overallPersonality} /></tbody></table>
          <p><strong>Personality Development Course</strong> {r.personalityDevelopmentCourse.recommended === null ? "Cannot be determined"
            : r.personalityDevelopmentCourse.recommended ? "Recommended" : "Not required"} · {r.personalityDevelopmentCourse.reason}</p>
          {r.personalityDevelopmentCourse.focusAreas.length > 0 && <p>Course focus areas: {r.personalityDevelopmentCourse.focusAreas.join("; ")}</p>}
          <h2>Personality traits (IPIP–HEXACO)</h2>
          <table className="admin-table">
            <thead><tr><th>Trait</th><th>Average (1–5)</th><th>Score (0–10)</th><th>Answered</th><th>Use</th></tr></thead>
            <tbody>{r.traits.map(t => (
              <tr key={t.code}><td>{t.name}</td><td>{score(t.mean)}</td><td>{score(t.score10)}</td><td>{t.answered}/{t.questions}</td>
                <td>{t.descriptiveOnly ? "Descriptive only" : "Contributes to competencies"}</td></tr>
            ))}</tbody>
          </table>
          <div className="stage4-profile-grid">
            <section>
              <h2>Strengths</h2>
              {r.strengths.length ? <ul>{r.strengths.map(x => <li key={x}>{x}</li>)}</ul> : <p>No parameter reached 8.00.</p>}
            </section>
            <section>
              <h2>Development areas</h2>
              {r.developmentAreas.length ? <ul>{r.developmentAreas.map(x => <li key={x}>{x}</li>)}</ul> : <p>No parameter below 6.50.</p>}
            </section>
            <section>
              <h2>Situational judgement (Stage 4)</h2>
              <ul>{r.situational.map(g => <li key={g.name}>{g.name} · {score(g.score10)} ({g.answered}/{g.questions})</li>)}</ul>
            </section>
            <section>
              <h2>Career and professional behaviour</h2>
              <ul>{r.behaviour.map(g => <li key={g.name}>{g.name} · {score(g.score10)} ({g.answered}/{g.questions})</li>)}</ul>
            </section>
          </div>
          <p>Working-memory indicator (reported only): {score(r.workingMemory)}</p>
          <button className="print-btn stage4-no-print" onClick={() => window.print()}>Print report</button>
        </article>
      )}
    </>
  );
}

const aiText = (x: { status: string; ai: AiMarkingState }) =>
  x.status === "evaluated" ? "Marked by AI"
  : x.ai.status === "failed" ? "AI marking failed"
  : x.ai.status === "off" ? "Waiting (AI not set up)"
  : x.ai.status === "working" ? "AI marking now" : "Queued for AI marking";
export function Queue({ adminKey, open }: { adminKey: string; open: (attemptId: string) => void }) {
  const load = useCallback(() => adminRequest<EvaluationQueueItem[]>("/stage3/queue", adminKey), [adminKey]);
  const { data, error, setData } = useAdminData(load);
  const waiting = data?.some(x => x.status === "pending" && (x.ai.status === "queued" || x.ai.status === "working"));
  // Refresh while answers are being marked, so the list updates without reloading the page.
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => { void load().then(setData).catch(() => undefined); }, 10_000);
    return () => clearInterval(t);
  }, [waiting, load, setData]);
  const pending = data?.filter(x => x.status === "pending").length ?? 0;
  const failed = data?.filter(x => x.status === "pending" && x.ai.status === "failed").length ?? 0;
  return (
    <>
      <h1>Stage 3 AI marking</h1>
      {!data ? <Loading error={error} /> : <>
        <p>Stage 3 answers are marked automatically by AI against each case's marking reference (edit it under Assessment → Stage 3). {data.length - pending} marked · {pending} waiting{failed ? ` · ${failed} failed` : ""}. The final report and results email are sent automatically once a student has finished all four stages and their Stage 3 is marked.</p>
        {data.length === 0 ? <p>No submitted Stage 3 attempts.</p> : (
          <table className="admin-table">
            <thead><tr><th>Student</th><th>Set</th><th>Answered</th><th>Submitted</th><th>Status</th><th /></tr></thead>
            <tbody>{data.map(x => (
              <tr key={x.attemptId}>
                <td>{x.fullName}<br /><small>{x.rollNumber}</small></td>
                <td>{x.setId}</td>
                <td>{x.answered}/3</td>
                <td>{new Date(x.submittedAt).toLocaleString()}</td>
                <td>{aiText(x)}</td>
                <td><button type="button" className="dark-btn small" onClick={() => open(x.attemptId)}>View</button></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </>}
    </>
  );
}

export function Evaluate({ adminKey, attemptId, back }: { adminKey: string; attemptId: string; back: () => void }) {
  const load = useCallback(() => adminRequest<EvaluationAttemptView>("/stage3/" + attemptId, adminKey), [adminKey, attemptId]);
  const { data, error, setData } = useAdminData(load);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  // Manual marking: change the AI's choices, or mark by hand when AI marking failed.
  const [draft, setDraft] = useState<Record<string, { approachIndex: number | null; levels: (number | null)[] }> | null>(null);
  const [reason, setReason] = useState("");
  const waiting = data?.status === "pending" && (data.ai.status === "queued" || data.ai.status === "working");
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => { void load().then(setData).catch(() => undefined); }, 8_000);
    return () => clearInterval(t);
  }, [waiting, load, setData]);
  if (!data) return <><p><button type="button" className="return-link" onClick={back}>Back to list</button></p><Loading error={error} /></>;
  async function retry() {
    setBusy(true);
    setMessage("");
    try {
      setData(await adminRequest<EvaluationAttemptView>(`/stage3/${attemptId}/ai-retry`, adminKey));
      setMessage("Queued for AI marking again.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not retry AI marking.");
    } finally {
      setBusy(false);
    }
  }
  const ai = data.ai;
  const answered = data.cases.filter(c => c.words > 0);
  const startEditing = () => {
    setMessage("");
    setReason("");
    setDraft(Object.fromEntries(answered.map(c => [c.id, { approachIndex: c.saved?.approachIndex ?? null, levels: c.saved?.levels.length ? [...c.saved.levels] : [null, null, null, null, null] }])));
  };
  const revising = data.status === "evaluated";
  const complete = !!draft && answered.every(c => draft[c.id]?.approachIndex !== null && draft[c.id]?.levels.every(l => l !== null));
  const setCase = (id: string, change: Partial<{ approachIndex: number | null; levels: (number | null)[] }>) =>
    setDraft(d => d && ({ ...d, [id]: { ...d[id], ...change } }));
  async function save() {
    if (!draft) return;
    setBusy(true);
    setMessage("");
    try {
      const lines: LevelEvaluationLine[] = answered.map(c => ({ questionId: c.id, approachIndex: draft[c.id].approachIndex!, levels: draft[c.id].levels as number[] }));
      setData(await adminRequest<EvaluationAttemptView>(`/stage3/${attemptId}/evaluate`, adminKey, { lines, ...(revising ? { reason: reason.trim() } : {}) }));
      setDraft(null);
      setMessage(revising
        ? "Marks changed and saved. If the student's results were already emailed, they are emailed again saying their marks have changed."
        : "Marks saved. The results email is sent once the student has finished Stage 4.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not save the marks.");
    } finally {
      setBusy(false);
    }
  }
  const canEdit = revising || ai.status === "failed" || ai.status === "off";
  return (
    <>
      <p><button type="button" className="return-link" onClick={back}>Back to list</button></p>
      <h1>Stage 3 AI marking · Set {data.setId}</h1>
      <p>{data.student.fullName} · {data.student.rollNumber} · {data.status === "evaluated"
        ? `Marked${data.evaluatedBy ? " by " + data.evaluatedBy : ""}${data.evaluatedAt ? " on " + new Date(data.evaluatedAt).toLocaleString() : ""} · Stage 3 score ${data.score10?.display ?? "—"} / 10`
        : ai.status === "failed" ? "AI marking failed"
        : ai.status === "off" ? "Waiting: AI marking is not set up on the server"
        : ai.status === "working" ? "AI is marking these answers now…" : "Queued for AI marking…"}</p>
      {data.status === "pending" && ai.status === "failed" && (
        <div className="evaluation-case" role="alert">
          <p><strong>Gemini could not mark this attempt{ai.tries ? ` after ${ai.tries} tries` : ""}.</strong> {ai.error}</p>
          <button type="button" className="dark-btn" disabled={busy} onClick={() => void retry()}>{busy ? "Queuing…" : "Retry AI marking"}</button>
        </div>
      )}
      {canEdit && !draft && (
        <p><button type="button" className="dark-btn" onClick={startEditing}>{revising ? "Change marks" : "Mark manually"}</button></p>
      )}
      {message && <p role="status">{message}</p>}
      <p>The AI chose the approach and a level for each criterion; the system applied the approach ceiling (100%, 80%, 60%, 30% or 0%) and calculated the marks. The marking reference is edited under Assessment → Stage 3.</p>
      {data.cases.map((c, n) => (
        <section key={c.id} className="evaluation-case" aria-label={`Case ${n + 1}`}>
          <h2>Case {n + 1} · {c.title} <small>({c.difficulty} · weight {({ 300: "20", 500: "33.33", 700: "46.67" } as Record<number, string>)[c.marks] ?? ""}%)</small></h2>
          <details><summary>Case question and concepts</summary>
            <p>{c.question}</p>
            {c.concepts.map(k => <p key={k.title}><strong>{k.title}</strong> {k.text}</p>)}
          </details>
          <div className="evaluation-columns">
            <div>
              <h3>Student answer · {c.words} words</h3>
              {c.responseHtml
                // Already filtered on the server to basic formatting tags without attributes; filtered again here.
                ? <div className="student-answer" dangerouslySetInnerHTML={{ __html: sanitizeAnswerHtml(c.responseHtml) }} />
                : <div className="student-answer">{c.response || "Not answered"}</div>}
            </div>
            <div>
              <h3>Expected answer</h3>
              <p><strong>{c.reference.expected}</strong></p>
              <details><summary>Model answer</summary><p>{c.reference.model}</p></details>
              <p><strong>Expected elements</strong> {c.reference.elements}</p>
              <p><em>{c.reference.explanation}</em></p>
            </div>
          </div>
          {c.words > 0 && draft?.[c.id] && <>
            <fieldset className="approach-picker">
              <legend>Approach taken by the student</legend>
              {c.approaches.map(ap => (
                <label key={ap.index} className="check">
                  <input type="radio" name={`approach-${c.id}`} checked={draft[c.id].approachIndex === ap.index} onChange={() => setCase(c.id, { approachIndex: ap.index })} />
                  <span>{ap.approach} <small>· {ap.tier} · ceiling {ap.ceilingPercent}% ({ap.ceiling} of {c.marks})</small></span>
                </label>
              ))}
            </fieldset>
            <table className="admin-table rubric">
              <thead><tr><th>Criterion</th>{evaluationLevels.map(l => <th key={l.level}>{l.level} · {l.label}</th>)}</tr></thead>
              <tbody>{c.criteria.map((cr, i) => (
                <tr key={cr.index}>
                  <td>{cr.name}<br /><small>{cr.weightPct}% · max {cr.maxMarks}</small></td>
                  {evaluationLevels.map(l => (
                    <td key={l.level}>
                      <label className="level-option">
                        <input type="radio" name={`level-${c.id}-${i}`} checked={draft[c.id].levels[i] === l.level}
                          aria-label={`${cr.name}: level ${l.level}, ${l.label}`}
                          onChange={() => setCase(c.id, { levels: draft[c.id].levels.map((x, j) => j === i ? l.level : x) })} />
                        <small>{cr.anchors[l.level] ?? ""}</small>
                      </label>
                    </td>
                  ))}
                </tr>
              ))}</tbody>
            </table>
          </>}
          {draft && c.words > 0 ? null : c.words === 0 ? <p><strong>Not answered.</strong> This case scores 0 automatically.</p> : !c.saved ? <p>Not marked yet.</p> : <>
            <h3>{data.evaluatedBy?.startsWith("AI marker") ? "Approach chosen by the AI" : "Approach chosen"}</h3>
            {c.approaches.filter(ap => ap.index === c.saved!.approachIndex).map(ap => (
              <p key={ap.index}>{ap.approach} <small>· {ap.tier} · ceiling {ap.ceilingPercent}% ({ap.ceiling} of {c.marks})</small></p>
            ))}
            <table className="admin-table rubric">
              <thead><tr><th>Criterion</th><th>Level</th><th>Why</th><th>Marks</th></tr></thead>
              <tbody>{c.criteria.map((cr, i) => {
                const level = c.saved!.levels[i];
                const label = evaluationLevels.find(l => l.level === level)?.label ?? "";
                return (
                  <tr key={cr.index}>
                    <td>{cr.name}<br /><small>{cr.weightPct}% · max {cr.maxMarks}</small></td>
                    <td><strong>{level} · {label}</strong><br /><small>{cr.anchors[level] ?? ""}</small></td>
                    <td><small>{c.saved!.justifications?.[i] || "—"}</small></td>
                    <td>{c.saved!.criterionMarks[i]}</td>
                  </tr>
                );
              })}</tbody>
            </table>
            {c.saved.feedback && <p><strong>AI notes</strong> {c.saved.feedback}</p>}
            <p><strong>Marks</strong> {c.saved.marks} of {c.marks}</p>
          </>}
        </section>
      ))}
      {draft && (
        <section aria-label="Save marks">
          <h2>{revising ? "Change marks" : "Mark manually"}</h2>
          <p>The system applies the approach ceiling and calculates the marks. The change is recorded under your administrator account.</p>
          {revising && (
            <label className="admin-field">Reason for changing the marks (required)
              <textarea value={reason} maxLength={1000} onChange={e => setReason(e.target.value)} />
            </label>
          )}
          <div className="submission-actions">
            <button type="button" className="dark-btn" disabled={!complete || busy || (revising && !reason.trim())} onClick={() => void save()}>
              {busy ? "Saving…" : revising ? "Save changed marks" : "Save marks"}
            </button>
            <button type="button" className="return-link" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
          </div>
          {!complete && <p className="hint">Select an approach and all five criterion levels for every answered case.</p>}
        </section>
      )}
      {data.notes && (data.notes.strengths || data.notes.improvements || data.notes.feedback) && (
        <section>
          <h2>Overall AI notes</h2>
          {data.notes.strengths && <p><strong>Strengths</strong> {data.notes.strengths}</p>}
          {data.notes.improvements && <p><strong>Areas for improvement</strong> {data.notes.improvements}</p>}
          {data.notes.feedback && <p><strong>Feedback</strong> {data.notes.feedback}</p>}
        </section>
      )}
      <section aria-labelledby="marking-history">
        <h2 id="marking-history">Marking history</h2>
        {data.evaluatedBy && <p>Last evaluated by {data.evaluatedBy}{data.evaluatedAt && ` on ${new Date(data.evaluatedAt).toLocaleString()}`}.</p>}
        {data.history.length === 0 ? <p>No evaluations recorded yet.</p> : (
          <table className="admin-table">
            <thead><tr><th>When</th><th>Evaluator</th><th>Action</th><th>Levels and marks by case</th><th>Reason</th></tr></thead>
            <tbody>{[...data.history].reverse().map(h => (
              <tr key={h.at}>
                <td>{new Date(h.at).toLocaleString()}</td>
                <td>{h.evaluator}</td>
                <td>{h.action === "revised" ? "Revised" : "Evaluated"}</td>
                <td>{h.revised.map(line => {
                  const before = h.previous?.find(p => p.questionId === line.questionId);
                  const changed = before && (before.approachIndex !== line.approachIndex || before.levels.join() !== line.levels.join());
                  return <div key={line.questionId}>{line.questionId}: approach {line.approachIndex ?? "—"} · levels {line.levels.join("/") || "—"} · {line.marks}
                    {changed && <small> (was approach {before.approachIndex ?? "—"} · levels {before.levels.join("/") || "—"} · {before.marks})</small>}</div>;
                })}</td>
                <td>{h.reason ?? "—"}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </>
  );
}
