import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  evaluationLevels, sanitizeAnswerHtml, statusLabels,
  type EvaluationAttemptView, type EvaluationQueueItem, type FinalReport,
  type LevelEvaluationLine, type ParameterResult,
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

const score = (value: { display: string } | null | undefined) => value ? value.display : "Insufficient evidence";

function ParameterRow({ p }: { p: ParameterResult }) {
  const part = (stage: string) => {
    const c = p.components.find(x => x.stage === stage);
    return c ? `${c.score ? c.score.display : "—"} (${c.weight}%)` : "—";
  };
  return (
    <tr>
      <td>{p.id} · {p.name}{p.limitedEvidence && <span className="badge">Limited evidence</span>}</td>
      <td><strong>{score(p.score)}</strong></td>
      <td>{part("S2")}</td>
      <td>{part("S3")}</td>
      <td>{part("S4")}</td>
      <td>{p.evidenceType}</td>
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
          <section className="classification" aria-label="Classification">
            <h2>{statusLabels[r.classification.status]}</h2>
            {r.classification.indicativeQuadrant && r.classification.status !== r.classification.indicativeQuadrant &&
              <p>Indicative quadrant (not assigned): {statusLabels[r.classification.indicativeQuadrant]}</p>}
            {r.classification.reasons.map(reason => <p key={reason}>{reason}</p>)}
            {r.classification.boundary && <>
              <p><span className="badge">Boundary review</span> One or two answers could change this result.</p>
              <ul>{r.classification.boundaryReasons.map(x => <li key={x}>{x}</li>)}</ul>
            </>}
            <p><strong>Combined score</strong> {r.combined ? `${r.combined.display} / 50 · ${r.percentage!.display}%` : "Not available"}</p>
            <p className="disclaimer">{r.disclaimer}</p>
          </section>
          <h2>Professional categories (out of 10)</h2>
          <table className="admin-table">
            <thead><tr><th>Category</th><th>Score</th><th>Parameters and weights</th></tr></thead>
            <tbody>{r.categories.map(c => (
              <tr key={c.name}><td>{c.name}</td><td><strong>{score(c.score)}</strong></td>
                <td>{Object.entries(c.weights).map(([p, w]) => `${p} ${w}%`).join(" · ")}</td></tr>
            ))}</tbody>
          </table>
          {r.strongestTendencies.length > 0 && <p><strong>Strongest professional tendencies</strong> {r.strongestTendencies.join(", ")}</p>}
          <h2>Competency parameters (out of 10)</h2>
          <table className="admin-table">
            <thead><tr><th>Parameter</th><th>Score</th><th>Stage 2</th><th>Stage 3</th><th>Stage 4</th><th>Evidence</th></tr></thead>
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
          <h2>Assessment confidence</h2>
          <p>Response Confidence Score {r.confidence.score ?? "unavailable"}{r.confidence.score !== null && " / 100"} · {r.confidence.band}</p>
          {r.confidence.deductions.length > 0 && <p>Deductions: {r.confidence.deductions.map(d => `${d.check} (−${d.points})`).join(", ")}</p>}
          <p>Working-memory indicator (reported only): {score(r.workingMemory)}</p>
          <h2>Evidence limitations</h2>
          <ul>{r.evidenceLimitations.map(x => <li key={x}>{x}</li>)}</ul>
          <button className="print-btn stage4-no-print" onClick={() => window.print()}>Print report</button>
        </article>
      )}
    </>
  );
}

export function Queue({ adminKey, open }: { adminKey: string; open: (attemptId: string) => void }) {
  const load = useCallback(() => adminRequest<EvaluationQueueItem[]>("/stage3/queue", adminKey), [adminKey]);
  const { data, error } = useAdminData(load);
  const pending = data?.filter(x => x.status === "pending").length ?? 0;
  return (
    <>
      <h1>Stage 3 manual evaluation</h1>
      {!data ? <Loading error={error} /> : <>
        <p>{pending} pending · {data.length - pending} evaluated. Final reports are generated automatically once a student's Stage 3 evaluation and Stage 4 are complete.</p>
        {data.length === 0 ? <p>No submitted Stage 3 attempts.</p> : (
          <table className="admin-table">
            <thead><tr><th>Student</th><th>Set</th><th>Answered</th><th>Submitted</th><th>Status</th><th /></tr></thead>
            <tbody>{data.map(x => (
              <tr key={x.attemptId}>
                <td>{x.fullName}<br /><small>{x.rollNumber}</small></td>
                <td>{x.setId}</td>
                <td>{x.answered}/3</td>
                <td>{new Date(x.submittedAt).toLocaleString()}</td>
                <td>{x.status === "pending" ? "Pending" : "Evaluated"}</td>
                <td><button type="button" className="dark-btn small" onClick={() => open(x.attemptId)}>{x.status === "pending" ? "Evaluate" : "Review"}</button></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </>}
    </>
  );
}

type Draft = Record<string, { approachIndex: number | null; levels: (number | null)[]; feedback: string }>;
export function Evaluate({ adminKey, attemptId, back }: { adminKey: string; attemptId: string; back: () => void }) {
  const load = useCallback(() => adminRequest<EvaluationAttemptView>("/stage3/" + attemptId, adminKey), [adminKey, attemptId]);
  const { data, error, setData } = useAdminData(load);
  const [draft, setDraft] = useState<Draft>({});
  const [notes, setNotes] = useState({ feedback: "", strengths: "", improvements: "" });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!data) return;
    setDraft(Object.fromEntries(data.cases.map(c => [c.id, {
      approachIndex: c.saved?.approachIndex ?? null,
      levels: c.saved?.levels.length === 5 ? c.saved.levels : [null, null, null, null, null],
      feedback: c.saved?.feedback ?? "",
    }])));
  }, [data]);
  if (!data) return <><p><button type="button" className="return-link" onClick={back}>Back to queue</button></p><Loading error={error} /></>;
  const answered = data.cases.filter(c => c.words > 0);
  const complete = answered.every(c => draft[c.id]?.approachIndex !== null && draft[c.id]?.levels.every(l => l !== null));
  const update = (id: string, change: Partial<Draft[string]>) => setDraft(d => ({ ...d, [id]: { ...d[id], ...change } }));
  async function submit() {
    setBusy(true);
    setMessage("");
    try {
      const lines: LevelEvaluationLine[] = answered.map(c => ({
        questionId: c.id, approachIndex: draft[c.id].approachIndex!, levels: draft[c.id].levels as number[],
        ...(draft[c.id].feedback.trim() ? { feedback: draft[c.id].feedback.trim() } : {}),
      }));
      const body = { lines, ...(data!.status === "evaluated" ? { reason: reason.trim() } : {}), ...Object.fromEntries(Object.entries(notes).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()])) };
      setData(await adminRequest<EvaluationAttemptView>(`/stage3/${attemptId}/evaluate`, adminKey, body));
      setMessage("Evaluation saved. Marks were calculated by the system.");
      setReason("");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not save the evaluation.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p><button type="button" className="return-link" onClick={back}>Back to queue</button></p>
      <h1>Evaluate Stage 3 · Set {data.setId}</h1>
      <p>{data.student.fullName} · {data.student.rollNumber} · {data.status === "evaluated" ? `Evaluated · Stage 3 score ${data.score10?.display ?? "—"} / 10` : "Pending evaluation"}</p>
      <p>For each answered case, choose the approach the student took, then a level for each criterion. The system applies the approach ceiling (100%, 80%, 60%, 30% or 0%) and calculates the marks.</p>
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
              <details open><summary>Model answer</summary><p>{c.reference.model}</p></details>
              <p><strong>Expected elements</strong> {c.reference.elements}</p>
              <p><em>{c.reference.explanation}</em></p>
            </div>
          </div>
          {c.words === 0 ? <p><strong>Not answered.</strong> This case scores 0 automatically.</p> : <>
            <fieldset className="approach-picker">
              <legend>Approach taken by the student</legend>
              {c.approaches.map(ap => (
                <label key={ap.index} className="check">
                  <input type="radio" name={`approach-${c.id}`} checked={draft[c.id]?.approachIndex === ap.index}
                    onChange={() => update(c.id, { approachIndex: ap.index })} />
                  <span>{ap.approach} <small>· {ap.tier} · ceiling {ap.ceilingPercent}% ({ap.ceiling} of {c.marks})</small></span>
                </label>
              ))}
              <p className="hint">If the answer matches none of these, choose the listed approach of comparable quality. Tier definitions: {
                [...new Map(c.approaches.map(ap => [ap.tier, ap.definition])).entries()].map(([t, d]) => `${t} – ${d}`).join("; ")}.</p>
            </fieldset>
            <table className="admin-table rubric">
              <thead><tr><th>Criterion</th>{evaluationLevels.map(l => <th key={l.level}>{l.level} · {l.label}</th>)}</tr></thead>
              <tbody>{c.criteria.map((cr, i) => (
                <tr key={cr.index}>
                  <td>{cr.name}<br /><small>{cr.weightPct}% · max {cr.maxMarks} · {cr.parameter === "P12" ? "Learning ability" : "Critical thinking"}</small></td>
                  {evaluationLevels.map(l => (
                    <td key={l.level}>
                      <label className="level-option">
                        <input type="radio" name={`level-${c.id}-${i}`} checked={draft[c.id]?.levels[i] === l.level}
                          aria-label={`${cr.name}: level ${l.level}, ${l.label}`}
                          onChange={() => update(c.id, { levels: draft[c.id].levels.map((x, j) => j === i ? l.level : x) })} />
                        <small>{cr.anchors[l.level] ?? ""}</small>
                      </label>
                    </td>
                  ))}
                </tr>
              ))}</tbody>
            </table>
            <label className="admin-field">Feedback for this case (optional)
              <textarea value={draft[c.id]?.feedback ?? ""} maxLength={2000} onChange={e => update(c.id, { feedback: e.target.value })} />
            </label>
            {c.saved && <p><strong>Saved marks</strong> {c.saved.marks} of {c.marks} · criteria {c.saved.criterionMarks.join(" / ")}</p>}
          </>}
        </section>
      ))}
      <section>
        <h2>Overall comments (optional)</h2>
        {(["strengths", "improvements", "feedback"] as const).map(k => (
          <label key={k} className="admin-field">{k === "feedback" ? "General feedback" : k === "strengths" ? "Strengths" : "Areas for improvement"}
            <textarea value={notes[k]} maxLength={k === "feedback" ? 4000 : 2000} onChange={e => setNotes(n => ({ ...n, [k]: e.target.value }))} />
          </label>
        ))}
      </section>
      <section>
        <h2>Evaluator</h2>
        <p>The evaluation is recorded under your administrator account, with the time and any change of levels.</p>
        {data.status === "evaluated" && (
          <label className="admin-field">Reason for changing the evaluation (required)
            <textarea value={reason} maxLength={1000} onChange={e => setReason(e.target.value)} />
          </label>
        )}
      </section>
      {message && <p role="status">{message}</p>}
      <button className="dark-btn" disabled={!complete || busy || (data.status === "evaluated" && !reason.trim())} onClick={() => void submit()}>
        {data.status === "evaluated" ? "Save re-evaluation" : "Save evaluation"}
      </button>
      {!complete && <p className="hint">Select an approach and all five criterion levels for every answered case.</p>}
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
