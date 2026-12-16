import { AutofillButton } from "../AutofillButton";
import { unansweredMessage } from "./AccessCode";
import { useCallback, useEffect, useState, useRef, type ReactNode } from "react";
import { Flag } from "lucide-react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { ipipAcknowledgement, stage4Sections, type Stage4Report, type Stage4ReviewView, type Stage4Score, type Stage4View } from "@bfsi/validation";
import { InstitutionalHeader } from "../components";
import { apiUrl, assessmentKey, studentHeaders } from "../api";
import { Modal } from "./Exam";
import "./exam.css";
import { useProctoring, type Proctor } from "../proctoring/useProctoring";
import { ProctoringConsent, ProctoringMonitor } from "../proctoring/Proctoring";
import "../admin/admin.css";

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
      ...studentHeaders(token, !!body),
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

export function IpipAcknowledgement() {
  return (
    <section className="ipip-acknowledgement" aria-label="Personality item source">
      <p>{ipipAcknowledgement.text}</p>
      <p>Source: <a href={ipipAcknowledgement.sourceUrl} target="_blank" rel="noopener noreferrer">{ipipAcknowledgement.sourceLabel}</a></p>
    </section>
  );
}

function Profile({ view, report }: { view: Stage4View; report: Stage4Report }) {
  const { confidence, judgement } = report;
  const overall = judgement.score === null
    ? "Unavailable"
    : `${judgement.score} / ${judgement.maximum} · ${(judgement.score / judgement.maximum * 100).toFixed(1)}%`;
  return (
    <article className="stage4-profile">
      <h1>Stage 4 Candidate Profile</h1>
      <p>{view.candidate.fullName} · {view.candidate.rollNumber}<br />
        {new Date(view.attempt!.submittedAt!).toLocaleDateString()} · {report.answered >= report.required ? "Complete" : "Incomplete"} · {report.answered}/{report.required} answered
        {!view.internal && " · Synthetic demo"}
      </p>
      <p>This descriptive profile has no pass mark. Competency, category and classification results are produced in the final
        report after all four stages are complete and Stage 3 has been evaluated.</p>
      <section>
        <h2>Overall situational judgement score</h2>
        <p><strong>{overall}</strong> · {judgement.band}
          {judgement.answered < judgement.questions && ` · ${judgement.answered}/${judgement.questions} answered`}
        </p>
      </section>
      <div className="stage4-profile-grid">
        <section>
          <h2>Personality profile</h2>
          <ScoreList scores={report.personality} bars />
          <p>Descriptive self-reported tendencies (trait averages out of 5). Higher is not always better.</p>
        </section>
        <section>
          <h2>Response quality</h2>
          <p>{confidence.score === null ? "Unavailable" : `${confidence.score} / 100 · ${confidence.band}`}</p>
          {confidence.answered < 68 && <p>Partial confidence assessment · {confidence.answered}/68 answered.</p>}
          <p>Confidence indicators are informational and cannot establish cheating.</p>
          {confidence.deductions.length > 0 && <p>
            <strong>Deductions </strong>{confidence.deductions.map(d => `${d.check} (−${d.points})`).join(", ")}
          </p>}
          {confidence.unavailable.length > 0 && <p>
            <strong>Unavailable checks </strong>{confidence.unavailable.join(", ")}
          </p>}
        </section>
        <section>
          <h2>Professional judgement</h2>
          <ScoreList scores={report.competencies} />
          <p>Ethics and Compliance red flags: {report.redFlags}</p>
        </section>
        <section>
          <h2>Career &amp; professional behaviour</h2>
          <ScoreList scores={report.behaviour} />
          <p>Averages on a 1–4 scale of self-described behaviour.</p>
        </section>
      </div>
      {view.internal && <IpipAcknowledgement />}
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
        <h1>Stage 4 Developer Review</h1>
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
  const [params, setParams] = useSearchParams();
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
  const reviewing = !!a && !a.submittedAt && params.get("check") === stage4Sections[a.section].code;
  const checkpoint = a && !a.submittedAt ? `stage4-time:${a.id}:${a.revision}` : null;
  const proctor = useProctoring({ stage: 4, attemptId: a?.id, active: !!a && !a.submittedAt });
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
    if (reviewing) track.visibleSince = null;
    const stored = sessionStorage.getItem(checkpoint);
    if (stored !== null) track.elapsed = Number(stored);
    activeTime.current = track;
    const save = () => sessionStorage.setItem(checkpoint, String(elapsed(track)));
    const changeVisibility = () => {
      track.elapsed = elapsed(track);
      track.visibleSince = document.hidden || reviewing ? null : performance.now();
      save();
    };
    document.addEventListener("visibilitychange", changeVisibility);
    window.addEventListener("pagehide", save);
    return () => {
      document.removeEventListener("visibilitychange", changeVisibility);
      window.removeEventListener("pagehide", save);
    };
  }, [checkpoint, reviewing]);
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
        <p>Your competency profile appears on the results page once your Stage 3 answers have been evaluated.</p>
        <div className="submission-actions">
          <Link className="dark-btn" to="/results">View your results</Link>
          <Link className="back-to-home" to="/stage-4/review">Developer review</Link>
        </div>
      </Stage4Frame>
    );
  if (!a) return (
    <Stage4Frame saving={busy}>
      <h1>{title}</h1>
      {feedback}
      <p>One question set · 93 questions · 35 minutes</p>
      {!view.internal && <p>This demo uses synthetic questions. Use fictional candidate details.</p>}
      <h2>Sections and timing</h2>
      <ol className="rules">
        {stage4Sections.map(s => <li key={s.code}>Section {s.code} · {!view.internal && s.code === "A" ? "Practice Personality Questionnaire" : s.name} · {s.questions} questions · {s.minutes} minutes</li>)}
      </ol>
      <p>Responses save when selected. Each section submits when its own timer expires. You may submit early. Submitted sections are closed, and unused time does not carry forward.</p>
      <h2>How to respond</h2>
      <ul className="rules">
        <li><strong>Section A.</strong> Each statement describes a way people behave. Read it as beginning with “I” and choose how accurately it describes you as you generally are now: Strongly disagree, Disagree, Neutral, Agree or Strongly agree. There are no right or wrong answers.</li>
        <li><strong>Section B.</strong> Statements on the same five-point scale. Follow any instruction in a statement. These checks affect only the assessment-confidence indicator, not your scores.</li>
        <li><strong>Section C.</strong> Workplace scenarios. Choose the most effective response.</li>
        <li><strong>Section D.</strong> Questions about your career goals and how you usually work. Choose the option that best describes what you actually do.</li>
      </ul>
      <h2>How responses are scored</h2>
      <p>Personality statements are scored 1 to 5; some are reverse-scored (5 to 1). Each of the six personality traits is the average of its ten statements. Scenario and behaviour answers contribute to specific competency parameters. Stage 4 results are combined with Stages 2 and 3 in the final report; Stage 4 has no pass mark of its own.</p>
      {view.internal && <IpipAcknowledgement />}
      <h2>Privacy and consent</h2>
      <p>The assessment stores your candidate details, answers and timing to produce an assessment profile and support authorised review.</p>
      <label className="check stage4-consent"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
        I consent to storing and using this assessment data for the purposes described above.
      </label>
      <ProctoringConsent proctor={proctor} />
      <button className="dark-btn" disabled={!consent || busy || !proctor.ready} onClick={() => { proctor.enterFullscreen(); void send("/start", "POST", { consent }); }}>Start Stage 4</button>
    </Stage4Frame>
  );

  const section = stage4Sections[a.section];
  const questions = a.questions!;
  const question = questions[a.index];
  const answers = a.answers!;
  const count = Object.keys(answers).length;
  const left = remaining ?? 0;
  const disabled = busy || left === 0 || error?.status === 409;
  async function update(index: number, optionId?: string, marked?: boolean) {
    if (processing.current) return;
    if (optionId) setPendingAnswer({ questionId: question.id, optionId });
    const activeMs = activeTime.current ? Math.min(720_000, elapsed(activeTime.current)) : null;
    const saved = await send("/session", "PATCH", { revision: a!.revision, index, optionId, marked, activeMs });
    if (saved && checkpoint)
      sessionStorage.removeItem(checkpoint);
    setPendingAnswer(undefined);
    return saved;
  }
  return (
    <Stage4Frame saving={busy} beforeHome={() => {
      if (checkpoint && activeTime.current)
        sessionStorage.setItem(checkpoint, String(elapsed(activeTime.current)));
      return true;
    }}>
      <ProctoringMonitor proctor={proctor} placement="header" />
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
        {reviewing ? <section className="section-check" aria-label="Check your work">
          <h2>Check your work</h2>
          <p>{count} answered · {questions.length - count} unanswered · {a.marked?.length ?? 0} marked for review</p>
          <nav aria-label="Section questions" className="stage4-grid question-grid">
            {questions.map((q, i) => {
              const flagged = a.marked?.includes(q.id);
              return <button key={q.id} disabled={disabled} className={answers[q.id] ? "answered" : ""}
                aria-label={`Question ${i + 1}, ${answers[q.id] ? "answered" : "unanswered"}${flagged ? ", marked for review" : ""}`}
                onClick={async () => { if (await update(i)) setParams({}, { replace: true }); }}>
                {i + 1}{flagged && <Flag aria-hidden="true" size={12} className="grid-flag" />}
              </button>;
            })}
          </nav>
          <p className="grid-legend">Filled squares are answered. Dashed squares are unanswered. A flag marks a question for review.</p>
          <div className="stage4-actions section-navigation">
            <button disabled={disabled} onClick={() => setParams({}, { replace: true })}>Back to question</button>
            <button className="dark-btn" disabled={disabled} onClick={() => setConfirm(true)}>Submit section</button>
          </div>
        </section> : <>
        {section.code === "A" && <p>Describe yourself as you generally are now. Each statement begins with “I”.</p>}
        {section.code === "C" && <p>Choose the most effective response.</p>}
        {section.code === "D" && <p>Choose the option that best describes what you actually do.</p>}
        <fieldset className="stage4-question" disabled={disabled} key={question.id}>
          <legend>Question {a.index + 1} of {questions.length} · {question.text}</legend>
          {question.options.map(o => (
            <label key={o.id} className="check">
              <input type="radio" name={question.id} checked={(pendingAnswer?.questionId === question.id ? pendingAnswer.optionId : answers[question.id]) === o.id} onChange={() => void update(a.index, o.id)} />
              {o.text}
            </label>
          ))}
        </fieldset>
        <div className="section-tools">
          <button className="flag-toggle" disabled={disabled} aria-pressed={a.marked?.includes(question.id) ?? false}
            onClick={() => void update(a.index, undefined, !a.marked?.includes(question.id))}>
            <Flag size={16} aria-hidden="true" />Mark for review
          </button>
          <AutofillButton disabled={disabled} onFill={mode => send("/autofill", "POST", { revision: a.revision, mode })} modes={[
            { value: "sample", label: "Fill sample responses" }, { value: "high", label: "Fill highest-rated" },
            { value: "low", label: "Fill lowest-rated" },
          ]} />
        </div>
        <div className="stage4-actions section-navigation">
          <button disabled={disabled || a.index === 0} onClick={() => void update(a.index - 1)}>Previous</button>
          {a.index < questions.length - 1 && <button className="dark-btn" disabled={disabled}
            onClick={() => void update(a.index + 1)}>Next</button>}
          <button className={a.index === questions.length - 1 ? "dark-btn" : undefined} disabled={disabled}
            onClick={() => setParams({ check: section.code }, { replace: true })}>Check your work</button>
        </div>
        </>}
        {confirm && <Modal title="Submit this section?" close={() => setConfirm(false)}>
          <p>{count} answered · {questions.length - count} unanswered. You can no longer edit this section after submission.</p>
          {count < questions.length && <p className="unanswered-warning" role="alert">{unansweredMessage(questions.length - count)}</p>}
          {feedback}
          <button className="dark-btn" disabled={disabled} onClick={async () => {
            if (await send("/submit", "POST", { revision: a.revision })) setConfirm(false);
          }}>{count < questions.length ? "Submit anyway" : "Confirm submission"}</button>
          <button type="button" disabled={busy} onClick={() => setConfirm(false)}>Return to the assessment</button>
        </Modal>}
      </section>
    </Stage4Frame>
  );
}
