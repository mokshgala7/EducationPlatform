import { AutofillButton } from "../AutofillButton";
import { useCallback, useEffect, useState, useRef, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { stage4Sections, type Stage4Report, type Stage4ReviewView, type Stage4Score, type Stage4View } from "@bfsi/validation";
import { InstitutionalHeader } from "../components";
import { apiUrl, assessmentKey } from "../api";
import { Modal } from "./Exam";
import "./exam.css";

const title = "Stage 4: Personality, Behavioural & Career Assessment";
const internalKey = "stage4-internal-access";
class Stage4Error extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(
  endpoint: string, method: string, internal: string, body?: object, reviewKey?: string,
): Promise<T> {
  const token = await assessmentKey();
  if (!token) throw new Stage4Error(403, "Submit Stage 3 to open Stage 4.");
  const response = await fetch(apiUrl("/stage4" + endpoint), {
    method,
    headers: {
      "Idempotency-Key": token,
      ...(body && { "Content-Type": "application/json" }),
      ...(internal && { "Stage4-Access-Key": internal }),
      ...(reviewKey && { "Stage4-Review-Key": reviewKey }),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const data = await response.json();
  if (!response.ok) throw new Stage4Error(response.status, data.message || "Stage 4 is temporarily unavailable.");
  return data;
}

const clock = () => ({ elapsed: 0, visibleSince: document.hidden ? null : performance.now() });
function elapsed(clock: { elapsed: number; visibleSince: number | null }) {
  return Math.floor(clock.elapsed + (clock.visibleSince === null ? 0 : performance.now() - clock.visibleSince));
}

function Stage4Frame({ children, beforeHome, saving = false }: {
  children: ReactNode;
  beforeHome?: () => boolean;
  saving?: boolean;
}) {
  return (
    <div className="exam stage4">
      <InstitutionalHeader home={{ beforeLeave: beforeHome, disabled: saving }} />
      <main className="exam-document">{children}</main>
    </div>
  );
}

function ScoreList({ scores, bars = false }: { scores: Stage4Score[]; bars?: boolean }) {
  return (
    <ul className="stage4-scores">
      {scores.map(s => (
        <li key={s.name}>
          <strong>{s.name}</strong>
          <span>{s.score === null ? "Unavailable" : `${s.score.toFixed(bars || s.maximum === 4 ? 2 : 0)} / ${s.maximum}`}
            {" · "}{s.band}{s.answered < s.questions && ` (${s.answered}/${s.questions} answered)`}
          </span>
          {bars && s.score !== null && <meter aria-label={s.name} min={0} max={s.maximum} value={s.score} />}
        </li>
      ))}
    </ul>
  );
}

function Profile({ view, report }: { view: Stage4View; report: Stage4Report }) {
  const { confidence, judgement, webinarEligibility } = report;
  return (
    <article className="stage4-profile">
      <h1>Stage 4 Candidate Profile</h1>
      <p>{view.candidate.fullName} · {view.candidate.rollNumber}<br />
        {new Date(view.attempt!.submittedAt!).toLocaleDateString()} · {report.answered >= webinarEligibility.requiredAnswers ? "Complete" : "Incomplete"} · {report.answered}/{webinarEligibility.requiredAnswers} answered
        {!view.internal && " · Synthetic demo"}
      </p>
      <section className="webinar-decision" aria-label="Webinar eligibility">
        <h2 data-status={webinarEligibility.status}>{webinarEligibility.status}</h2>
        {webinarEligibility.reasons.map(reason => <p key={reason}>{reason}</p>)}
        <div className="threshold-grid">{webinarEligibility.checks.map((check, index) => (
          <section key={check.name}>
            <h3>{index === 0 ? "Overall situational judgement score" : check.name}</h3>
            <strong>{check.score ?? "Unavailable"} <small>/ {check.maximum}</small></strong>
            <span>Required minimum {check.minimum}</span>
            {index === 0 && <span>{judgement.band} · {judgement.answered}/{judgement.questions} answered
              {check.score !== null && ` · ${(100 * check.score / check.maximum).toFixed(1)}%`}</span>}
          </section>
        ))}</div>
      </section>
      <div className="stage4-profile-grid">
        <section>
          <h2>Personality profile</h2>
          <ScoreList scores={report.personality} bars />
          <p>Descriptive self-reported tendencies.</p>
        </section>
        <section>
          <h2>Response quality</h2>
          <p><strong>Response Confidence Score</strong> · {confidence.score === null ? "Unavailable" : `${confidence.score} / 100 · ${confidence.band}`}</p>
          {webinarEligibility.lowResponseConfidence && <p className="confidence-flag">Informational flag · Low response confidence</p>}
          {confidence.answered < 68 && <p>Partial confidence assessment · {confidence.answered}/68 answered.</p>}
          <p>Confidence indicators are informational and cannot establish cheating.</p>
          {confidence.deductions.length > 0 && <div>
            <strong>Deductions</strong><ul className="review-checks">{confidence.deductions.map(d => <li key={d.check}>{d.check} (−{d.points})</li>)}</ul>
          </div>}
          {confidence.unavailable.length > 0 && <div>
            <strong>Unavailable checks</strong><ul className="review-checks">{confidence.unavailable.map(item => <li key={item}>{item}</li>)}</ul>
          </div>}
        </section>
        <section>
          <h2>Professional judgement</h2>
          <ScoreList scores={report.competencies} />
          <p>Ethics and Compliance red flags: {report.redFlags}</p>
        </section>
        <section>
          <h2>Career motivation</h2>
          <ScoreList scores={report.career} />
          <p>Stability and long-term commitment reflect one stated preference each.</p>
          <p><strong>Preferred sector </strong>{report.sector ?? "Unanswered"}<br />
            <strong>Preferred role </strong>{report.role ?? "Unanswered"}</p>
        </section>
      </div>
      <p>Personality, response confidence and career preferences are descriptive and do not determine progression.</p>
      <div className="stage4-actions stage4-no-print">
        <button className="dark-btn" onClick={() => window.print()}>Print profile</button>
      </div>
    </article>
  );
}

function Review({ view, internal }: { view: Stage4View; internal: string }) {
  const [key, setKey] = useState("");
  const [review, setReview] = useState<Stage4ReviewView>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Stage4Frame>
      <div className="stage4-no-print">
        {!review && <h1>Stage 4 Developer Review</h1>}
        <p><Link className="return-link" to="/stage-4">Back to submission confirmation</Link></p>
      </div>
      {!review && <form onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setError("");
        try {
          setReview(await request("/review", "POST", internal, {}, key));
        } catch (e) {
          setError(e instanceof Stage4Error ? e.message : "Could not load developer review.");
        } finally {
          setKey("");
          setBusy(false);
        }
      }}>
        <label className="stage4-key">Developer review key
          <input type="password" value={key} onChange={e => setKey(e.target.value)} required />
        </label>
        <button className="dark-btn" disabled={busy}>Open review</button>
      </form>}
      {error && <p role="alert">{error}</p>}
      {review && <Profile view={view} report={review.report} />}
    </Stage4Frame>
  );
}

export default function Stage4() {
  const { pathname } = useLocation();
  const [view, setView] = useState<Stage4View>();
  const [error, setError] = useState<{ status?: number; message: string }>();
  const [internal, setInternal] = useState(() => sessionStorage.getItem(internalKey) || "");
  const [keyDraft, setKeyDraft] = useState("");
  const [consent, setConsent] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState<number>();
  const [pendingAnswer, setPendingAnswer] = useState<{ questionId: string; optionId: string }>();
  const processing = useRef(false);
  const activeTime = useRef<ReturnType<typeof clock> | undefined>(undefined);
  const a = view?.attempt;
  const checkpoint = a && !a.submittedAt ? `stage4-time:${a.id}:${a.revision}` : null;
  const send = useCallback(async (endpoint: string, method: string, body?: object) => {
    if (processing.current) return;
    processing.current = true;
    setError(undefined);
    setBusy(true);
    try {
      const next = await request<Stage4View>(endpoint, method, internal, body);
      setRemaining(next.attempt ? Math.max(0, Math.ceil((next.attempt.expiresAt - next.serverNow) / 1000)) : undefined);
      setView(next);
      return true;
    } catch (e) {
      setError(e instanceof Stage4Error ? e : { message: "Could not reach Stage 4. Retry to sync your saved responses." });
    } finally {
      processing.current = false;
      setBusy(false);
    }
  }, [internal]);

  useEffect(() => { void send("/session", "GET"); }, [send]);
  useEffect(() => {
    if (!checkpoint) return;
    const track = clock();
    const stored = sessionStorage.getItem(checkpoint);
    if (stored !== null) track.elapsed = Number(stored);
    activeTime.current = track;
    const save = () => sessionStorage.setItem(checkpoint, String(elapsed(track)));
    const changeVisibility = () => {
      track.elapsed = elapsed(track);
      track.visibleSince = document.hidden ? null : performance.now();
      save();
    };
    document.addEventListener("visibilitychange", changeVisibility);
    window.addEventListener("pagehide", save);
    return () => {
      document.removeEventListener("visibilitychange", changeVisibility);
      window.removeEventListener("pagehide", save);
    };
  }, [checkpoint]);
  useEffect(() => {
    if (!view || !a || a.submittedAt) return;
    const deadline = performance.now() + Math.max(0, a.expiresAt - view.serverNow);
    const refresh = () => setRemaining(Math.max(0, Math.ceil((deadline - performance.now()) / 1000)));
    refresh();
    const interval = window.setInterval(refresh, 200);
    return () => window.clearInterval(interval);
  }, [view, a]);
  useEffect(() => {
    if (a && !a.submittedAt && remaining === 0 && !busy && !error) {
      setConfirm(false);
      void send("/session", "GET");
    }
  }, [a, busy, error, remaining, send]);

  const feedback = error && (
    <p className="exam-feedback" role="alert">
      {error.message} <button onClick={() => void send("/session", "GET")}>Retry</button>
    </p>
  );
  if (error?.status === 403) return (
    <Stage4Frame>
      <h1>{title}</h1>
      <p>{error.message}</p>
      <Link className="dark-btn" to="/stage3">Open Stage 3</Link>
    </Stage4Frame>
  );
  if (error?.status === 401) return (
    <Stage4Frame>
      <h1>{title}</h1>
      <p role="alert">{error.message}</p>
      <form onSubmit={e => {
        e.preventDefault();
        const key = keyDraft.trim();
        if (key === internal) void send("/session", "GET");
        else {
          sessionStorage.setItem(internalKey, key);
          setInternal(key);
        }
        setKeyDraft("");
      }}>
        <label className="stage4-key">Internal access key
          <input type="password" required value={keyDraft} onChange={e => setKeyDraft(e.target.value)} />
        </label>
        <button className="dark-btn" disabled={busy}>Continue</button>
      </form>
    </Stage4Frame>
  );
  if (!view) return <Stage4Frame><h1>{title}</h1>{feedback || <p>Checking Stage 4 access…</p>}</Stage4Frame>;
  if (a?.submittedAt) return pathname === "/stage-4/review"
    ? <Review view={view} internal={internal} />
    : (
      <Stage4Frame>
        <h1>We will get back to you</h1>
        <p><Link className="dark-btn" to="/stage-4/review">Developer review</Link></p>
      </Stage4Frame>
    );
  if (!a) return (
    <Stage4Frame saving={busy}>
      <h1>{title}</h1>
      {feedback}
      <p>One question set · 93 questions · 35 minutes</p>
      {!view.internal && <p>This demo uses synthetic questions. Use fictional candidate details.</p>}
      <ol className="rules">
        {stage4Sections.map(s => <li key={s.code}>{!view.internal && s.code === "A" ? "Practice Personality Questionnaire" : s.name} · {s.questions} questions · {s.minutes} minutes</li>)}
      </ol>
      <p>Choose the agreement response that reflects your view in Sections A and B, the most effective response in Section C, and the option closest to your preference in Section D.</p>
      <p>Responses save when selected. Each section submits when its own timer expires. You may submit early. Submitted sections are closed, and unused time does not carry forward.</p>
      <section className="consent-panel">
      <h2>Privacy and consent</h2>
      <p>The assessment stores your candidate details, answers and timing to produce an assessment profile and support authorised review.</p>
      <label className="check"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
        I consent to storing and using this assessment data for the purposes described above.
      </label>
      <button className="dark-btn" disabled={!consent || busy} onClick={() => void send("/start", "POST", { consent })}>Start Stage 4</button>
      </section>
    </Stage4Frame>
  );

  const section = stage4Sections[a.section];
  const questions = a.questions!;
  const question = questions[a.index];
  const answers = a.answers!;
  const count = Object.keys(answers).length;
  const left = remaining ?? 0;
  const disabled = busy || left === 0 || error?.status === 409;
  async function update(index: number, optionId?: string) {
    if (processing.current) return;
    if (optionId) setPendingAnswer({ questionId: question.id, optionId });
    const activeMs = activeTime.current ? Math.min(720_000, elapsed(activeTime.current)) : null;
    if (await send("/session", "PATCH", { revision: a!.revision, index, optionId, activeMs }) && checkpoint)
      sessionStorage.removeItem(checkpoint);
    setPendingAnswer(undefined);
  }
  return (
    <Stage4Frame saving={busy} beforeHome={() => {
      if (checkpoint && activeTime.current)
        sessionStorage.setItem(checkpoint, String(elapsed(activeTime.current)));
      return true;
    }}>
      <h1>{title}</h1>
      <section aria-label="Current section">
        <div className="stage4-section-header">
          <h2>Section {section.code} · {!view.internal && section.code === "A" ? "Practice Personality Questionnaire" : section.name}</h2>
          <span role="timer" aria-label="Time remaining">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span>
        </div>
        <label className="stage4-progress">
          Overall progress · {a.progress} of 93 answered
          <progress value={a.progress} max={93} />
        </label>
        {feedback}
        {section.code === "C" && <p>Choose the most effective response.</p>}
        <fieldset className="stage4-question" disabled={disabled} key={question.id}>
          <legend>Question {a.index + 1} of {questions.length} · {question.text}</legend>
          {question.options.map(o => (
            <label key={o.id} className="check">
              <input type="radio" name={question.id} checked={(pendingAnswer?.questionId === question.id ? pendingAnswer.optionId : answers[question.id]) === o.id} onChange={() => void update(a.index, o.id)} />
              {o.text}
            </label>
          ))}
        </fieldset>
        <div className="stage4-actions">
          <AutofillButton disabled={disabled} onFill={() => send("/autofill", "POST", { revision: a.revision })} />
          <button disabled={disabled || a.index === 0} onClick={() => void update(a.index - 1)}>Previous</button>
          <button className="dark-btn" disabled={disabled || a.index === questions.length - 1}
            onClick={() => void update(a.index + 1)}>Next</button>
          <button disabled={disabled} onClick={() => setConfirm(true)}>Submit section</button>
        </div>
        <nav aria-label="Section questions" className="stage4-grid question-grid">
          {questions.map((q, i) => (
            <button key={q.id} type="button" disabled={disabled} aria-current={i === a.index ? "step" : undefined}
              className={answers[q.id] ? "answered" : ""} onClick={() => void update(i)}
              aria-label={`Question ${i + 1}, ${answers[q.id] ? "answered" : "unanswered"}`}>{i + 1}</button>
          ))}
        </nav>
        {confirm && <Modal title="Submit this section?" close={() => setConfirm(false)}>
          <p>{count} answered · {questions.length - count} unanswered. You can no longer edit this section after submission.</p>
          {feedback}
          <button className="dark-btn" disabled={disabled} onClick={async () => {
            if (await send("/submit", "POST", { revision: a.revision })) setConfirm(false);
          }}>Confirm submission</button>
        </Modal>}
      </section>
    </Stage4Frame>
  );
}
