import { AutofillButton } from "../AutofillButton";
import { AccessCodeEntry, codeProblem, unansweredMessage, type StartChoice } from "./AccessCode";
import { useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Bookmark, ChevronUp } from "lucide-react";
import {
  minimumWords,
  type CaseQuestion,
  type SetId,
  type WrittenReview,
  type WrittenResponse,
} from "@bfsi/validation";
import { BackToHome, InstitutionalHeader } from "../components";
import { Modal } from "./Exam";
import { SubmissionConfirmation } from "./DeveloperReview";
import { useWritten } from "./useWritten";
import "./exam.css";
import { useProctoring, type Proctor } from "../proctoring/useProctoring";
import { ProctoringConsent, ProctoringMonitor } from "../proctoring/Proctoring";

const title = "Stage 3: Applied Financial Learning Assessment";
const empty: WrittenResponse = { text: "", words: 0, marked: false };
function Guidance() {
  return (
    <ul className="rules">
      <li>
        You will be provided with financial concepts and a practical case study
        for each question. Read the learning material carefully and write a
        structured response recommending an appropriate solution. Explain what
        you recommend, why you recommend it and how it should be implemented.
        Consider relevant risks and alternative solutions.
      </li>
      <li>
        The learning material stays available while you write. You may revisit
        questions and edit responses until the timer expires.
      </li>
      <li>
        Aim for at least {minimumWords} words per response. Short and unanswered
        responses are permitted. There is no negative marking.
      </li>
      <li>
        The timer runs for 20 minutes and cannot be paused. Your saved responses
        submit automatically at zero. You can also submit early from Check Your
        Work.
      </li>
    </ul>
  );
}
function Reference({ q }: { q: CaseQuestion }) {
  if (!q.reference) return null;
  return (
    <details className="answer-info">
      <summary>Model answer and explanation</summary>
      <p>
        <strong>Expected answer</strong> {q.reference.expected}
      </p>
      <p>
        <strong>Model answer</strong> {q.reference.model}
      </p>
      <p>
        <strong>Expected response elements</strong> {q.reference.elements}
      </p>
      <p>
        <em>{q.reference.explanation}</em>
      </p>
    </details>
  );
}
function Completion({ report }: { report: WrittenReview }) {
  return (
    <article className="report">
      <h1>Stage 3 Assessment Report</h1>
      <p>{report.student.fullName} · {report.student.rollNumber}</p>
      <h2>{report.score10 === null ? "Evaluation Pending" : `Stage 3 score ${report.score10.display} / 10`}</h2>
      {report.learningAbility && report.criticalThinking && <p>
        Learning ability {report.learningAbility.display} / 10 · Critical thinking (Stage 3 component) {report.criticalThinking.display} / 10
      </p>}
      <p>{report.answered} of 3 answered · {report.words} words</p>
      {report.strengths && <p><strong>Strengths </strong>{report.strengths}</p>}
      {report.improvements && <p><strong>Areas for improvement </strong>{report.improvements}</p>}
      {report.feedback && <p>{report.feedback}</p>}
    </article>
  );
}
export default function Stage3() {
  const exam = useWritten(),
    v = exam.view,
    a = v?.attempt;
  const [params, setParams] = useSearchParams();
  const review = params.get("view") === "review";
  function showPage(review = false) {
    const next = new URLSearchParams(params);
    if (review) next.set("view", "review");
    else next.delete("view");
    setParams(next);
  }
  const [checking, setChecking] = useState(false);
  const [codeError, setCodeError] = useState("");
  const [choice, setChoice] = useState<StartChoice>(),
    [dialog, setDialog] = useState<
      "confirm" | "directions" | "questions" | "submit" | null
    >(null);
  const [hidden, setHidden] = useState(
    () => sessionStorage.getItem("stage3-hide") === "yes",
  );
  const [split, setSplit] = useState(
    () => Number(sessionStorage.getItem("stage3-split")) || 50,
  );
  const area = useRef<HTMLElement>(null);
  const deadline = useMemo(
    () => (a && v ? Date.now() + a.expiresAt - v.serverNow : undefined),
    [a?.expiresAt, v?.serverNow],
  );
  const proctor = useProctoring({ stage: 3, attemptId: a?.id, active: !!a && !a.submittedAt, deadline });
  function resize(n: number) {
    n = Math.min(68, Math.max(32, n));
    setSplit(n);
    sessionStorage.setItem("stage3-split", String(n));
  }
  const feedback = exam.error && (
    <div role="alert" className="exam-feedback">
      {exam.error} <button onClick={() => void exam.retry()}>Retry</button>
    </div>
  );
  if (exam.denied)
    return (
      <div className="exam">
        <InstitutionalHeader home />
        <main className="exam-document">
          <h1>{title}</h1>
          <p>Submit Stage 2 to open Stage 3.</p>
          <Link className="dark-btn" to="/stage-2">
            Return to Stage 2
          </Link>
        </main>
      </div>
    );
  if (!v)
    return (
      <main className="exam exam-document">
        <BackToHome />
        {feedback || "Checking Stage 3 access…"}
      </main>
    );
  if (a?.submittedAt)
    return (
      <SubmissionConfirmation<WrittenReview> stage={3} nextStagePath="/stage-4" path="/stage3/review"
        render={report => <Completion report={report} />} />
    );
  if (!a)
    return (
      <div className="exam">
        <InstitutionalHeader home />
        {feedback}
        <main className="exam-document">
          <h1>{title}</h1>
          <p>
            {v.student.fullName} · Roll number {v.student.rollNumber}
          </p>
          {v.progression.prototypeDirect && <p className="exam-note">Prototype access · Start Stage 3 directly.</p>}
          {!v.progression.prototypeDirect && v.progression.simulated && (
            <p className="exam-note">
              You completed a demonstration attempt in Stage 2.
            </p>
          )}
          <div className="intro-columns">
            <section>
              <h2>Before you begin</h2>
              <Guidance />
            </section>
            <section>
              <h2>Marking scheme</h2>
              <p>3 case studies · 20 minutes · evaluated manually and reported out of 10</p>
              <table>
                <thead>
                  <tr>
                    <th>Question</th>
                    <th>Difficulty</th>
                    <th>Weight</th>
                  </tr>
                </thead>
                <tbody>
                  {[["Easy", "20%"], ["Medium", "33.33%"], ["Difficult", "46.67%"]].map(([level, weight], i) => (
                    <tr key={level}>
                      <td>{i + 1}</td>
                      <td>{level}</td>
                      <td>{weight}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p>Each answer is judged on solution selection (30%), understanding of the concepts (20%), reasoning (20%), practical implementation (20%) and risk awareness (10%).</p>
            </section>
          </div>
          <ProctoringConsent proctor={proctor} />
          <AccessCodeEntry stage={3} disabled={exam.busy || checking} error={codeError} onReady={c => { setChoice(c); setCodeError(""); }} />
          <button
            className="dark-btn"
            disabled={exam.busy || checking || !choice || !proctor.ready}
            onClick={async () => {
              setChecking(true);
              const problem = await codeProblem(3, choice);
              setChecking(false);
              setCodeError(problem);
              if (!problem) setDialog("confirm");
            }}
          >
            {checking ? "Checking code…" : "Start Assessment"}
          </button>
          {dialog === "confirm" && (
            <Modal
              title={choice?.setId ? `Start Set ${choice.setId}? (tester)` : "Start the assessment?"}
              close={() => {
                if (!exam.busy) setDialog(null);
              }}
            >
              <p>
                Your assessment code determines your questions. The 20-minute
                countdown starts immediately.
              </p>
              {feedback}
              <button
                className="dark-btn"
                disabled={exam.busy}
                onClick={async () => {
                  proctor.enterFullscreen();
                  await exam.start({ code: choice?.code, setId: choice?.setId });
                  setDialog(null);
                }}
              >
                Start assessment
              </button>
            </Modal>
          )}
        </main>
      </div>
    );
  const q = a.questions[a.index],
    all = {
      ...a.responses,
      ...(exam.draft ? { [exam.draft.id]: exam.draft.response } : {}),
    },
    r = all[q.id] ?? empty,
    disabled = exam.busy || exam.remaining <= 0;
  const time = [Math.floor(exam.remaining / 60), exam.remaining % 60]
    .map((x) => String(x).padStart(2, "0"))
    .join(":");
  async function go(index: number) {
    setDialog(null);
    await exam.go(index);
    showPage();
  }
  async function showReview() {
    if (await exam.flush()) {
      setDialog(null);
      showPage(true);
    }
  }
  const navigator = (
    <div className="question-grid stage3-grid">
      {a.questions.map((item, i) => (
        <button
          key={item.id}
          disabled={disabled}
          className={all[item.id]?.words ? "answered" : ""}
          aria-current={a.index === i ? "step" : undefined}
          aria-label={`Question ${i + 1}${all[item.id]?.marked ? ", marked for review" : ""}`}
          onClick={() => void go(i)}
        >
          {i + 1}
          {all[item.id]?.marked && (
            <Bookmark className="grid-flag" size={12} fill="currentColor" />
          )}
        </button>
      ))}
    </div>
  );
  return (
    <div className="exam workspace">
      <header className="exam-top">
        <div>
          <strong>{title}</strong>
          <div className="top-links">
            <AutofillButton disabled={disabled} onFill={exam.autofill} modes={[
              { value: "sample", label: "Fill sample answers" }, { value: "incomplete", label: "Fill first case only" },
              { value: "blank", label: "Clear all answers" },
            ]} />
            <BackToHome beforeLeave={exam.flush} disabled={exam.busy} />
            <button onClick={() => setDialog("directions")}>Directions</button>
          </div>
        </div>
        <div className="clock">
          {!hidden && <time aria-label="Remaining time">{time}</time>}
          <button
            onClick={() => {
              setHidden(!hidden);
              sessionStorage.setItem("stage3-hide", hidden ? "no" : "yes");
            }}
          >
            {hidden ? "Show" : "Hide"}
          </button>
        </div>
        <div className="exam-top-end">
          <ProctoringMonitor proctor={proctor} placement="header" />
          <div className="save-status" role="status">
            {exam.remaining === 0
              ? "Time expired · submitting"
              : exam.draft
                ? exam.error
                  ? "Response not yet saved"
                  : "Saving…"
                : a.showAnswers
                  ? "Prototype · Saved"
                  : "Saved"}
          </div>
        </div>
      </header>
      <div className="institution-strip">KUNAL SIR'S EDUCATIONAL PLATFORM</div>
      {feedback}
      {review ? (
        <main className="review-body">
          <section>
            <h1>Check Your Work</h1>
            <p>
              You can revise your responses until you submit or time expires. If
              you wait, submission is automatic.
            </p>
            {a.questions.some(
              (item) => (all[item.id]?.words ?? 0) < minimumWords,
            ) && (
              <p className="exam-note">
                One or more responses are below 100 words. You can still finish
                the assessment.
              </p>
            )}
            <ol className="stage3-review">
              {a.questions.map((item, i) => {
                const response = all[item.id] ?? empty;
                return (
                  <li key={item.id}>
                    <button disabled={disabled} onClick={() => void go(i)}>
                      Question {i + 1} · {item.title}
                    </button>
                    <p>
                      {response.words} words ·{" "}
                      {response.words >= minimumWords
                        ? "Minimum met"
                        : response.words
                          ? "Below minimum"
                          : "Unanswered"}
                      {response.marked ? " · Marked for review" : ""}
                    </p>
                  </li>
                );
              })}
            </ol>
            <div className="review-actions">
              <button onClick={() => showPage()}>Return to assessment</button>
              <button
                className="dark-btn"
                disabled={disabled}
                onClick={() => setDialog("submit")}
              >
                Submit Test
              </button>
            </div>
          </section>
        </main>
      ) : (
        <main
          ref={area}
          className="exam-panes"
          style={{
            gridTemplateColumns: `minmax(0,${split}fr) 12px minmax(0,${100 - split}fr)`,
          }}
        >
          <section className="question-material stage3-theory" key={q.id}>
            <h2>Financial learning material</h2>
            {q.concepts.map((c, i) => (
              <article key={c.title}>
                <h3>
                  Concept {i + 1} · {c.title}
                </h3>
                <p>{c.text}</p>
              </article>
            ))}
          </section>
          <div
            className="divider"
            role="separator"
            aria-orientation="vertical"
            aria-label="Adjust panel widths"
            aria-valuemin={32}
            aria-valuemax={68}
            aria-valuenow={Math.round(split)}
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                e.preventDefault();
                resize(split + (e.key === "ArrowLeft" ? -2 : 2));
              }
            }}
            onPointerDown={(e) =>
              e.currentTarget.setPointerCapture(e.pointerId)
            }
            onPointerMove={(e) => {
              if (
                e.currentTarget.hasPointerCapture(e.pointerId) &&
                area.current
              ) {
                const b = area.current.getBoundingClientRect();
                resize((100 * (e.clientX - b.left)) / b.width);
              }
            }}
          >
            <span>⋮</span>
          </div>
          <section
            className="response-panel stage3-response"
            key={"response-" + q.id}
          >
            <header>
              <b>{a.index + 1}</b>
              <button
                disabled={disabled}
                aria-pressed={r.marked}
                onClick={() => exam.edit(r.text, !r.marked, true)}
              >
                <Bookmark size={16} fill={r.marked ? "currentColor" : "none"} />
                Mark for Review
              </button>
            </header>
            <h2>{q.title}</h2>
            <p>{q.question}</p>
            <label className="typed">
              Your written response
              <textarea
                disabled={disabled}
                value={r.text}
                onChange={(e) => exam.edit(e.target.value, r.marked)}
                onBlur={() => void exam.flush()}
                autoComplete="off"
                spellCheck={false}
                aria-describedby="written-count"
              />
            </label>
            <p id="written-count" className="written-count">
              {r.words} words /{" "}
              {r.words >= minimumWords ? "Minimum met" : "Minimum 100"}
              {r.words > 0 && r.words < minimumWords
                ? " · Below expected length"
                : ""}
            </p>
            <p className="written-count">Category: {q.category}</p>
            <Reference q={q} />
          </section>
        </main>
      )}
      <footer className="exam-footer">
        <span>
          {v.student.fullName}
          <small>{v.student.rollNumber}</small>
        </span>
        <button
          className="dark-btn"
          disabled={disabled}
          onClick={() => setDialog("questions")}
        >
          Question {a.index + 1} of 3 <ChevronUp size={15} />
        </button>
        <div>
          {review ? (
            <button onClick={() => showPage()}>Back</button>
          ) : (
            <>
              <button
                disabled={disabled || a.index === 0}
                onClick={() => void go(a.index - 1)}
              >
                Back
              </button>
              <button
                className="dark-btn"
                disabled={disabled}
                onClick={() =>
                  a.index === 2 ? void showReview() : void go(a.index + 1)
                }
              >
                {a.index === 2 ? "Review" : "Next"}
              </button>
            </>
          )}
        </div>
      </footer>
      {dialog === "submit" && (
        <Modal
          title="Submit your Stage 3 test?"
          close={() => {
            if (!exam.busy) setDialog(null);
          }}
        >
          <p>
            Submitting ends the assessment immediately. You won’t be able to
            edit your responses afterwards.
          </p>
          {a.questions.some((item) => !all[item.id]?.words) && (
            <p className="unanswered-warning" role="alert">
              {unansweredMessage(a.questions.filter((item) => !all[item.id]?.words).length)}
            </p>
          )}
          {exam.error && <p role="alert">{exam.error}</p>}
          <button
            className="dark-btn"
            disabled={disabled}
            onClick={async () => {
              if (await exam.submitTest()) setDialog(null);
            }}
          >
            {exam.busy ? "Submitting…" : a.questions.some((item) => !all[item.id]?.words) ? "Submit anyway" : "Submit Test"}
          </button>
          <button type="button" className="back-to-home" disabled={exam.busy} onClick={() => setDialog(null)}>
            Return to the assessment
          </button>
        </Modal>
      )}
      {dialog === "directions" && (
        <Modal title="Assessment directions" close={() => setDialog(null)}>
          <Guidance />
        </Modal>
      )}
      {dialog === "questions" && (
        <Modal title="Questions" close={() => setDialog(null)} navigator>
          {navigator}
          <button onClick={() => void showReview()}>Go to Review Page</button>
        </Modal>
      )}
    </div>
  );
}
