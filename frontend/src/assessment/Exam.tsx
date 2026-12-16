import { AutofillButton, RandomFillButton } from "../AutofillButton";
import { AccessCodeEntry, codeProblem, unansweredMessage, type StartChoice } from "./AccessCode";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Bookmark, ChevronUp, LockKeyhole } from "lucide-react";
import {
  blankResponse,
  blueprint,
  type ExamView,
  type SetId,
} from "@bfsi/validation";
import { BackToHome, InstitutionalHeader } from "../components";
import { useExam } from "./useExam";
import { SubmissionConfirmation } from "./Submitted";
import { Diagram, diagramSrc, hasOptionDiagrams } from "./Report";
import "./exam.css";
import { useProctoring, type Proctor } from "../proctoring/useProctoring";
import { ProctoringConsent, ProctoringMonitor } from "../proctoring/Proctoring";

export function Modal({
  title,
  children,
  close,
  navigator = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  navigator?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      className={navigator ? "exam-modal floating" : "exam-modal"}
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div>
        <header>
          <h2>{title}</h2>
          <button aria-label="Close dialog" onClick={close}>
            Close
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
function MemoryDisplay({ type, value }: { type: string; value?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      className="memory-cover"
      ref={ref}
      aria-label="Memory display"
      onCancel={(e) => e.preventDefault()}
    >
      <div role="status">
        {value ? (
          <>
            <strong className={"memory-value " + type} aria-label={`${type}: ${value}`}>{value}</strong>
          </>
        ) : (
          <h1>Returning to your question…</h1>
        )}
      </div>
    </dialog>
  );
}
function Rules() {
  return (
    <ul className="rules">
      <li>Choose one set of 50 questions. Easy, medium and difficult questions carry different weights in your competency scores.</li>
      <li>
        The server randomises your questions. You have 35 minutes, including two
        three-second memory displays. The timer cannot be paused or restarted.
      </li>
      <li>
        You may skip, revisit or change answers, eliminate options and bookmark
        questions. There is no negative marking.
      </li>
      <li>
        After each memory display, visit at least 20 distinct intervening
        questions to unlock its recall question.
      </li>
      <li>
        Work independently. Stay in this tab and avoid external assistance.
      </li>
      <li>
        Submit from Check Your Work when ready or wait for automatic submission
        at zero. Only responses saved before the deadline count.
      </li>
    </ul>
  );
}
function Intro({
  view,
  start,
  busy,
  proctor,
}: {
  view: ExamView;
  start: (choice: { code?: string; setId?: SetId }) => Promise<void>;
  busy: boolean;
  proctor: Proctor;
}) {
  const [choice, setChoice] = useState<StartChoice>(),
    [confirm, setConfirm] = useState(false);
  const [checking, setChecking] = useState(false);
  const [codeError, setCodeError] = useState("");
  return (
    <>
      <InstitutionalHeader home />
      <main className="exam-document">
        <p className="eyebrow">Stage 2 · Assessment instructions</p>
        <h1>Aptitude and Behavioural Assessment</h1>
        <p>
          {view.student.fullName} · Roll number {view.student.rollNumber}
        </p>
        <div className="intro-columns">
          <section>
            <h2>Before you begin</h2>
            <Rules />
          </section>
          <section>
            <h2>Question blueprint</h2>
            <table>
              <thead>
                <tr>
                  <th>Competency</th>
                  <th>Questions</th>
                </tr>
              </thead>
              <tbody>
                {blueprint.map(([name, count]) => (
                  <tr key={name}>
                    <td>{name}</td>
                    <td>{count}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th>Total</th>
                  <td>50</td>
                </tr>
              </tfoot>
            </table>
          </section>
        </div>
        <ProctoringConsent proctor={proctor} />
        <AccessCodeEntry stage={2} disabled={busy || checking} error={codeError} onReady={c => { setChoice(c); setCodeError(""); }} />
        <button
          className="dark-btn"
          disabled={!choice || busy || checking || !proctor.ready}
          onClick={async () => {
            setChecking(true);
            const problem = await codeProblem(2, choice);
            setChecking(false);
            setCodeError(problem);
            if (!problem) setConfirm(true);
          }}
        >
          {checking ? "Checking code…" : "Start Assessment"}
        </button>
        {confirm && (
          <Modal
            title={choice?.setId ? `Start Set ${choice.setId}? (tester)` : "Start the assessment?"}
            close={() => {
              if (!busy) setConfirm(false);
            }}
          >
            <p>
              Your assessment code determines your questions. The 35-minute
              assessment timer will begin. The timer cannot be paused or
              restarted.
            </p>
            <button
              className="dark-btn"
              disabled={busy}
              onClick={async () => {
                proctor.enterFullscreen();
                await start({ code: choice?.code, setId: choice?.setId });
                setConfirm(false);
              }}
            >
              {busy ? "Starting…" : "Start assessment"}
            </button>
          </Modal>
        )}
      </main>
    </>
  );
}
export default function Exam() {
  const exam = useExam(),
    { view, busy, remaining, draft } = exam;
  const nav = useNavigate(),
    location = useLocation(),
    a = view?.attempt;
  const review = location.pathname.includes("/review/");
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [modal, setModal] = useState<"directions" | "questions" | null>(null);
  const [hidden, setHidden] = useState(
      () => sessionStorage.getItem("exam-hide-time") === "yes",
    ),
    [elimination, setElimination] = useState(false);
  const [split, setSplit] = useState(
    () => Number(sessionStorage.getItem("exam-split")) || 50,
  );
  const [zoom, setZoom] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  function resize(percent: number) {
    const value = Math.max(32, Math.min(68, percent));
    setSplit(value);
    sessionStorage.setItem("exam-split", String(value));
  }
  useEffect(() => {
    if (!view) return;
    const path =
      view.stage === "instructions"
        ? "/stage-2/instructions"
        : "/stage-2/" +
          (view.stage === "result"
            ? "result"
            : review
              ? "review"
              : "assessment") +
          "/" +
          a!.id;
    if (location.pathname !== path) nav(path, { replace: true });
  }, [view?.stage, a?.id, location.pathname]);
  const deadline = useMemo(
    () => (a && view ? Date.now() + a.expiresAt - view.serverNow : undefined),
    [a?.expiresAt, view?.serverNow],
  );
  const proctor = useProctoring({ stage: 2, attemptId: a?.id, active: view?.stage === "exam", deadline });
  if (exam.denied) return (
    <div className="exam">
      <InstitutionalHeader home />
      <main className="exam-document">
        <h1>Stage 2: Aptitude Assessment</h1>
        <p>Complete registration before starting Stage 2.</p>
        <Link className="dark-btn" to="/stage-1">Open registration</Link>
      </main>
    </div>
  );
  const feedback = exam.error && (
    <div className="exam-feedback" role="alert">
      {exam.error} <button onClick={() => void exam.retry()}>Retry</button>
    </div>
  );
  if (!view)
    return (
      <main className="exam exam-document">
        <BackToHome />
        {feedback || "Checking assessment access…"}
      </main>
    );
  if (view.stage === "instructions")
    return (
      <div className="exam">
        {feedback}
        <Intro view={view} start={exam.start} busy={busy} proctor={proctor} />
      </div>
    );
  if (view.stage === "result")
    return (
      <SubmissionConfirmation stage={2} nextStagePath="/stage3" />
    );
  if (!a) return null;
  const q = a.questions[a.index],
    r = draft?.id === q.id ? draft.value : a.responses[q.id] || blankResponse();
  const responses = {
    ...a.responses,
    ...(draft ? { [draft.id]: draft.value } : {}),
  };
  const answered = Object.values(responses).filter((x) =>
      x.answer.trim(),
    ).length,
    marked = Object.values(responses).filter((x) => x.marked).length;
  const disabled = busy || remaining <= 0 || !!a.exposure;
  const time = [Math.floor(remaining / 60), remaining % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
  const showReview = async () => {
    if (await exam.flush()) {
      setModal(null);
      nav("/stage-2/review/" + a.id);
    }
  };
  const visit = async (i: number) => {
    setModal(null);
    setZoom(false);
    await exam.go(i);
    nav("/stage-2/assessment/" + a.id);
  };
  function next(step: number) {
    let i = a!.index + step;
    while (a!.locked.includes(i)) i += step;
    void visit(Math.max(0, Math.min(49, i)));
  }
  const grid = (
    <>
      <p className="grid-legend">
        <span>◎ Current</span>
        <span>■ Answered</span>
        <span>□ Unanswered</span>
        <span>⚑ For review</span>
        <span>▣ Locked recall</span>
      </p>
      <div className="question-grid">
        {a.questions.map((item, i) => {
          const res = responses[item.id],
            locked = a.locked.includes(i),
            current = i === a.index;
          return (
            <button
              key={item.id}
              disabled={locked || disabled}
              aria-current={current ? "step" : undefined}
              aria-label={`Question ${i + 1}, ${res?.answer ? "answered" : "unanswered"}${res?.marked ? ", for review" : ""}${locked ? ", locked" : ""}`}
              className={res?.answer ? "answered" : ""}
              onClick={() => void visit(i)}
            >
              {i + 1}
              {res?.marked && (
                <Bookmark className="grid-flag" size={12} fill="currentColor" />
              )}
              {locked && <LockKeyhole size={10} />}
            </button>
          );
        })}
      </div>
    </>
  );
  return (
    <div className="exam workspace">
      <header className="exam-top">
        <div>
          <strong>Stage 2: Aptitude and Behavioural Assessment</strong>
          <div className="top-links">
            <AutofillButton disabled={disabled} onFill={exam.autofill} modes={[
              { value: "correct", label: "Fill all correct" }, { value: "partial", label: "Fill half correct" },
              { value: "sample", label: "Fill sample pattern" }, { value: "blank", label: "Clear all answers" },
            ]} />
            <RandomFillButton disabled={disabled} onFill={() => exam.autofill("random")} />
            <BackToHome beforeLeave={exam.flush} disabled={busy} />
            <button onClick={() => setModal("directions")}>Directions</button>
          </div>
        </div>
        <div className="clock">
          {!hidden && <time aria-label="Remaining time">{time}</time>}
          <button
            onClick={() => {
              setHidden(!hidden);
              sessionStorage.setItem("exam-hide-time", hidden ? "no" : "yes");
            }}
          >
            {hidden ? "Show" : "Hide"}
          </button>
        </div>
        <div className="exam-top-end">
          <ProctoringMonitor proctor={proctor} placement="header" />
          <div className="save-status" role="status">
            {remaining === 0
              ? "Time expired · submitting"
              : draft
                ? "Changes pending"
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
            <p className="eyebrow">Stage 2</p>
            <h1>Check Your Work</h1>
            <p>
              You may review your answers and return to any available question
              before the assessment time expires. Unanswered questions are
              permitted. You can submit now or let the timer submit
              automatically.
            </p>
            <p>
              <strong>50 questions</strong> · {answered} answered ·{" "}
              {50 - answered} unanswered · {marked} marked for review
            </p>
            {grid}
            <div className="review-actions">
              <button
                disabled={busy}
                onClick={() => nav("/stage-2/assessment/" + a.id)}
              >
                Return to assessment
              </button>
              <button
                className="dark-btn"
                disabled={disabled}
                onClick={() => setConfirmSubmit(true)}
              >
                Submit Test
              </button>
            </div>
            {confirmSubmit && (
              <Modal
                title="Submit your test?"
                close={() => {
                  if (!busy) setConfirmSubmit(false);
                }}
              >
                <p>
                  Your attempt will end immediately and your answers will be
                  scored. You won’t be able to make any more changes.
                </p>
                {answered < 50 && <p className="unanswered-warning" role="alert">{unansweredMessage(50 - answered)}</p>}
                {exam.error && <p role="alert">{exam.error}</p>}
                <button
                  className="dark-btn"
                  disabled={busy || remaining === 0}
                  onClick={async () => {
                    if (await exam.submitTest()) setConfirmSubmit(false);
                  }}
                >
                  {busy ? "Submitting…" : answered < 50 ? "Submit anyway" : "Submit Test"}
                </button>
                <button type="button" className="back-to-home" disabled={busy} onClick={() => setConfirmSubmit(false)}>
                  Return to the assessment
                </button>
              </Modal>
            )}
          </section>
        </main>
      ) : (
        <main
          className="exam-panes"
          ref={area}
          style={{
            gridTemplateColumns: `minmax(0,${split}fr) 12px minmax(0,${100 - split}fr)`,
          }}
        >
          <section className="question-material" key={q.id}>
            <p className="eyebrow">Question {a.index + 1} · Material</p>
            <p className="stem">{q.stem}</p>
            {q.visual && (
              <figure>
                <img
                  className="stem-diagram"
                  src={diagramSrc(q)}
                  alt="Reasoning diagram"
                />
                <button onClick={() => setZoom(true)}>Enlarge diagram</button>
              </figure>
            )}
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
                const rect = area.current.getBoundingClientRect();
                resize((100 * (e.clientX - rect.left)) / rect.width);
              }
            }}
          >
            <span>⋮</span>
          </div>
          <section className="response-panel" key={"response-" + q.id}>
            <header>
              <b>{a.index + 1}</b>
              <button
                disabled={disabled}
                aria-pressed={r.marked}
                onClick={() => exam.edit({ ...r, marked: !r.marked })}
              >
                <Bookmark size={16} fill={r.marked ? "currentColor" : "none"} />
                Mark for Review
              </button>
              {q.kind === "mcq" && (
                <button
                  className="abc"
                  aria-label="Toggle answer elimination"
                  aria-pressed={elimination}
                  onClick={() => setElimination(!elimination)}
                >
                  ABC
                </button>
              )}
            </header>
            <p>
              {q.kind === "mcq"
                ? "Select one answer."
                : q.memory === "number"
                  ? "Enter the six digits in their original order."
                  : q.memory === "word"
                    ? "Enter the word you remember."
                    : "Enter your numerical answer."}
            </p>
            {q.kind === "mcq" ? (
              <div className="options">
                {q.options.map((o, i) => {
                  const gone = r.eliminated.includes(o.id),
                    sel = r.answer === o.id,
                    letter = String.fromCharCode(65 + i);
                  return (
                    <div className="option-line" key={o.id}>
                      <button
                        className={"option " + (gone ? "eliminated" : "")}
                        disabled={disabled || gone}
                        aria-pressed={sel}
                        onClick={() =>
                          exam.edit({ ...r, answer: sel ? "" : o.id })
                        }
                      >
                        <b>{letter}</b>
                        {q.visual && hasOptionDiagrams(q) ? (
                          <Diagram item={q} option={o.id} />
                        ) : (
                          <span>{o.text}</span>
                        )}
                      </button>
                      {elimination && (
                        <button
                          disabled={disabled}
                          className="strike"
                          aria-label={
                            (gone ? "Restore " : "Eliminate ") + letter
                          }
                          onClick={() =>
                            exam.edit({
                              ...r,
                              answer: sel ? "" : r.answer,
                              eliminated: gone
                                ? r.eliminated.filter((v) => v !== o.id)
                                : [...r.eliminated, o.id],
                            })
                          }
                        >
                          {gone ? "Undo" : letter}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <label className="typed">
                Your response
                <input
                  autoComplete="off"
                  spellCheck={false}
                  disabled={disabled}
                  value={r.answer}
                  maxLength={300}
                  inputMode={
                    q.memory === "word"
                      ? "text"
                      : q.memory === "number"
                        ? "numeric"
                        : "decimal"
                  }
                  onChange={(e) =>
                    exam.edit({ ...r, answer: e.target.value }, true)
                  }
                />
              </label>
            )}
            <div className="answer-info">
              Category: {q.category}
              {q.memory ? (
                <p>
                  Answer and explanation will be available after submission.
                </p>
              ) : (
                q.hint && (
                  <>
                    <strong>Answer: {q.hint.answer}</strong>
                    <em>Explanation: {q.hint.explanation}</em>
                  </>
                )
              )}
            </div>
          </section>
        </main>
      )}
      <footer className="exam-footer">
        <span>
          {view.student.fullName}
          <small>{view.student.rollNumber}</small>
        </span>
        <button
          className="dark-btn"
          disabled={disabled}
          onClick={() => setModal("questions")}
        >
          Question {a.index + 1} of 50 <ChevronUp size={15} />
        </button>
        <div>
          {review ? (
            <button onClick={() => nav("/stage-2/assessment/" + a.id)}>
              Back
            </button>
          ) : (
            <>
              <button
                disabled={disabled || a.index === 0}
                onClick={() => next(-1)}
              >
                Back
              </button>
              <button
                className="dark-btn"
                disabled={disabled}
                onClick={() => (a.index === 49 ? void showReview() : next(1))}
              >
                {a.index === 49 ? "Review" : "Next"}
              </button>
            </>
          )}
        </div>
      </footer>
      {modal && (
        <Modal
          title={modal === "questions" ? "Questions" : "Assessment directions"}
          navigator={modal === "questions"}
          close={() => setModal(null)}
        >
          {modal === "questions" ? (
            <>
              {grid}
              <button onClick={() => void showReview()}>
                Go to Review Page
              </button>
            </>
          ) : (
            <Rules />
          )}
        </Modal>
      )}
      {zoom && (
        <Modal title="Question diagram" close={() => setZoom(false)}>
          <img
            src={diagramSrc(q)}
            alt="Enlarged reasoning diagram"
          />
        </Modal>
      )}
      {a.exposure && (
        <MemoryDisplay
          type={a.exposure.type}
          value={exam.exposureLeft > 0 ? a.exposure.value : undefined}
        />
      )}
    </div>
  );
}
